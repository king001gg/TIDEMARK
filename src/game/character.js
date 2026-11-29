// TIDEMARK — 鱿鱼崽角色：带骨骼蒙皮的程序化模型 + 全程序化、分层动画。
// API：docs/CONTRACTS.md §1（constructor、root、setColor、setWeapon、update(dt, AnimState)、trigger、setDance、setHurt、
// setVisible、getMuzzle、getHeadPosition、dispose）。引擎负责 root.position / root.rotation.y；这里的一切
// 只驱动子节点动画。update() 零分配（每帧 8 个角色）。
//
// 动画架构（全程序化、分层、弹簧平滑——没有任何预制片段）：
//   根节点跟踪 → 由根节点自身运动推算世界速度 / 加速度 / 转向速率
//   踏地        → 世界锁定的落脚点（构造上零滑动），相位驱动步态，其步频、支撑
//                   占空比与抬脚高度随速度变化，预测落点（转向/横移/后退），稳定步
//                   （停顿、原地转身、姿态切换），追赶步，地面射线检测（斜坡/台阶），脚步声
//   姿态层      → 待机（呼吸、重心转移、小动作）· 移动（骨盆起伏/侧倾/扭转，脊柱反向
//                   旋转，手臂摆动与随动）· 倾斜弹簧（加速、转向侧倾、刹车）·
//                   空中（起跳/收腿/顶点/下落伸展）· 持枪 + 瞄准 + 后坐力弹簧 · 单次动作（甩动、投掷、
//                   受击、跳跃、落地、出生、特殊武器）· 面部动画 · 舞蹈
//   应用        → 小孩挤压/拉伸 → 骨盆可达性求解 → 躯干 FK → 稳定头部朝向 → 两骨 IK 腿/臂
//                   → 面部 → 头发弹簧链 → 墨罐晃动 → 武器附加件
import * as THREE from 'three';
import { PLAYER } from '../config.js';
import { G } from '../core/ctx.js';
import {
  BONE_NAMES, BONE_PARENT, BONE_INDEX, HAIR_MAX, HAIR_SEGS, REST,
  getKidShared, getHairStyle, getRestPositions, getBoneInverses, getClothGeo,
} from './character-geo.js';
import {
  makeCharUniforms, makeSkinMaterial, makeClothMaterial, makeHairMaterial, getDarkMaterial, makeEyeMaterial,
  getGlassMaterial, makeInkFillMaterial, makeSquidMaterial, getPlasticMaterial, getInkMaterial, makeGlowMaterial,
} from './character-mats.js';
import { getWeaponDef, getSubDef, FIST_OFFSET, GRIP_HOLE_L, WEAPON_KINDS, makeLampMaterial, makeCoilMaterial, animateWeapon } from './character-weapons.js';

// ------------------------------------------------------------------------------------------------
// 风格表
// ------------------------------------------------------------------------------------------------
// （目录位于 character-style.js——由外观模块负责；此处为旧导入方重新导出）
import * as STYLE from './character-style.js';
const { SKIN_TONES, OUTFITS, IRIS, HAIR_STYLES, resolveStyle } = STYLE;
export { SKIN_TONES, OUTFITS, IRIS, HAIR_STYLES };

// ------------------------------------------------------------------------------------------------
// 数学辅助函数（零分配）
// ------------------------------------------------------------------------------------------------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, l, dt) => a + (b - a) * (1 - Math.exp(-l * dt));
const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const easeOut = (t) => { t = clamp(t, 0, 1); return 1 - (1 - t) * (1 - t); };
const easeIn = (t) => { t = clamp(t, 0, 1); return t * t; };
const mj = (t) => { t = clamp(t, 0, 1); return t * t * t * (10 + t * (6 * t - 15)); }; // 最小加加速度
const backOut = (t, s = 2.2) => { t = clamp(t, 0, 1) - 1; return t * t * ((s + 1) * t + s) + 1; };
const frac = (x) => x - Math.floor(x);
const TAU = Math.PI * 2;
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// 冲量包络：快速起振，指数衰减
const pulse = (t, atk, dec) => (t < 0 ? 0 : t < atk ? t / atk : Math.exp(-(t - atk) * dec));
// 窗口：在 [a,d] 外为 0，a..b 渐升，保持，c..d 渐降
const win = (t, a, b, c, d) => (t <= a || t >= d ? 0 : t < b ? ease((t - a) / (b - a)) : t > c ? 1 - ease((t - c) / (d - c)) : 1);
/** 手型关键值：h = -1 握拳，0 握持，1 放松，2 张开 */
function hk(h, fist, grip, relaxed, open) { return h < 0 ? grip + (fist - grip) * Math.min(1, -h) : h < 1 ? grip + (relaxed - grip) * h : relaxed + (open - relaxed) * Math.min(1, h - 1); }
function wrapA(a) { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; }
function dampAngle(a, b, l, dt) { return a + wrapA(b - a) * (1 - Math.exp(-l * dt)); }
/** 带缓动（保持）关键帧的关键曲线：T 为递增时间，V 为数值。 */
function kf(t, T, V) {
  const n = T.length; if (t <= T[0]) return V[0]; if (t >= T[n - 1]) return V[n - 1];
  let i = 1; while (T[i] < t) i++;
  const u = (t - T[i - 1]) / (T[i] - T[i - 1]);
  return V[i - 1] + (V[i] - V[i - 1]) * (u * u * (3 - 2 * u));
}
/** 采用 Catmull-Rom 切线穿过关键点的关键曲线（流畅，关键点处不停顿；两端平直）。 */
function kc(t, T, V) {
  const n = T.length; if (t <= T[0]) return V[0]; if (t >= T[n - 1]) return V[n - 1];
  let i = 1; while (T[i] < t) i++;
  const t0 = T[i - 1], h = T[i] - t0, u = (t - t0) / h;
  const m0 = i > 1 ? (V[i] - V[i - 2]) / (T[i] - T[i - 2]) : 0;
  const m1 = i < n - 1 ? (V[i + 1] - V[i - 1]) / (T[i + 1] - T[i - 1]) : 0;
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * V[i - 1] + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * V[i] + (u3 - u2) * h * m1;
}
/** 阻尼弹簧（半隐式欧拉，分步积分）。S[i] = x，S[i+1] = v。返回 x。 */
function spr(S, i, target, hz, zeta, dt) {
  const w = TAU * hz, k = w * w, c = 2 * zeta * w;
  let x = S[i], v = S[i + 1];
  const n = Math.max(1, Math.ceil(dt * w * 1.1)), h = dt / n;
  for (let j = 0; j < n; j++) { v += (k * (target - x) - c * v) * h; x += v * h; }
  S[i] = x; S[i + 1] = v; return x;
}

/** 使用精确（解析）解推进的阻尼弹簧——对任意阻尼比 / 步长都稳定，因此强阻尼的
 *  武器后坐能保持形状（当 2ζω·h > 1 时，spr 的欧拉子步会翻转速度）。S 布局与 spr 相同。 */
function sprA(S, i, target, hz, zeta, dt) {
  const w = TAU * hz, x0 = S[i] - target, v0 = S[i + 1];
  let x, v;
  if (zeta < 0.999) {
    const wd = w * Math.sqrt(1 - zeta * zeta), e = Math.exp(-zeta * w * dt), c = Math.cos(wd * dt), sn = Math.sin(wd * dt);
    const B = (v0 + zeta * w * x0) / wd;
    x = e * (x0 * c + B * sn);
    v = e * ((-zeta * w * x0 + wd * B) * c + (-zeta * w * B - wd * x0) * sn);
  } else {
    const e = Math.exp(-w * dt), B = v0 + w * x0;
    x = e * (x0 + B * dt); v = e * (v0 - w * B * dt);
  }
  S[i] = x + target; S[i + 1] = v; return S[i];
}

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3(), _v6 = new THREE.Vector3(), _v7 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _q4 = new THREE.Quaternion(), _q5 = new THREE.Quaternion(), _q6 = new THREE.Quaternion();
const _e1 = new THREE.Euler(0, 0, 0, 'YXZ');
const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const _pA = new THREE.Vector3(), _pT = new THREE.Vector3(), _pE = new THREE.Vector3(), _pN = new THREE.Vector3(), _pH = new THREE.Vector3(), _pD = new THREE.Vector3();
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3();
const _cP = new THREE.Vector3(), _cQ = new THREE.Quaternion(), _aP = new THREE.Vector3(), _aQ = new THREE.Quaternion();
const _gO = new THREE.Vector3(), _gHit = { hit: false, dist: 0, point: new THREE.Vector3(), normal: new THREE.Vector3(), block: -1, face: -1, u: 0, v: 0 };
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0), XAX = new THREE.Vector3(1, 0, 0), YAX = new THREE.Vector3(0, 1, 0);
const _sEnd = new THREE.Quaternion(), _sQp = new THREE.Quaternion(), _sQa = new THREE.Quaternion(), _sQb = new THREE.Quaternion(), _sP = new THREE.Vector3(), _sT = new THREE.Vector3(), _sPole = new THREE.Vector3();
const IDENT = new THREE.Matrix4();
const _cW = new THREE.Color(1, 1, 1);
const EMPTY_STATE = { localMove: { x: 0, z: 0 } };
// 小型运动武器部件跳过覆盖通道（GTAO 法线）：其 AO 不可见，还能省下绘制。
function partGate(renderer, scene, camera, geometry) { geometry.drawRange.count = scene.overrideMaterial ? 0 : Infinity; }

// 骨骼常量（从骨骼读取，使建模调整能自动传导）
const ANKLE_H = REST.footL.y;            // 脚踝高于鞋底的高度
const HIPW = Math.abs(REST.footL.x) + 0.008;
const BALL_Z = 0.11, HEEL_Z = 0.065;     // 相对脚踝投影的脚尖翻滚 / 脚跟翻滚支点
const HEAD_CTR = new THREE.Vector3(0, 0.164, 0.014); // 相对头部骨骼的头部中心

// ------------------------------------------------------------------------------------------------
// 姿态缓冲区布局（每层一个 Float32Array；按通道混合）
// ------------------------------------------------------------------------------------------------
let _k = 0; const S = (n = 1) => { const i = _k; _k += n; return i; };
const HIPS_P = S(3), HIPS = S(3), SPINE = S(3), CHEST = S(3), NECK = S(3), HEAD = S(3), CLAVL = S(3), CLAVR = S(3);
const UARML = S(3), UARMR = S(3), FARML = S(3), FARMR = S(3), HANDL = S(3), HANDR = S(3);
const FOOTL = S(3), FOOTLR = S(3), FOOTR = S(3), FOOTRR = S(3);          // 小孩空间的脚踝目标 +（俯仰、偏航、翻滚）
const ANC = S(3), ANCR = S(3), POLER = S(3), POLEL = S(3), LTGT = S(3), LTGTR = S(3), KNEEL = S(3), KNEER = S(3);
const IKR = S(), IKL = S(), LTW = S(), LTROT = S(), SPIN = S(), WPL = S(), WPR = S(), STAB = S(), AFOLT = S(), AFOLR = S();
const BROW = S(), BROWY = S(), MCURVE = S(), MWIDTH = S(), MOPEN = S(), MTILT = S(), EYE = S(), WINK = S(), SQUINT = S(), LOOKX = S(), LOOKY = S();
const MODEL = S(3), MODELR = S(3), SQY = S(), SQXZ = S(), HLY = S(), HLP = S(), CROUCH = S();
// 手型：-1 握拳 · 0 握持（静止）· 1 放松 · 2 张开手掌；耳朵：-1 下垂 … +1 竖起
const HANDPL = S(), HANDPR = S(), EARS = S();
// 双持：左手武器的锚点（小孩空间，同 ANC/ANCR）· 踮脚：双脚着地时脚跟抬起（0..1）
const ANL = S(3), ANLR = S(3), TIPTOE = S();
const PN = _k;

function poseNeutral(P) {
  P.fill(0);
  P[FOOTL] = HIPW; P[FOOTL + 1] = ANKLE_H; P[FOOTL + 2] = -0.004; P[FOOTLR + 1] = 0.1;
  P[FOOTR] = -HIPW; P[FOOTR + 1] = ANKLE_H; P[FOOTR + 2] = -0.004; P[FOOTRR + 1] = -0.1;
  P[POLER] = -0.7; P[POLER + 1] = -0.55; P[POLER + 2] = -0.45;
  P[POLEL] = 0.7; P[POLEL + 1] = -0.55; P[POLEL + 2] = -0.45;
  P[IKR] = 1; P[WPL] = 1; P[WPR] = 1; P[STAB] = 0.82; P[AFOLT] = 1; P[AFOLR] = 1;
  P[MCURVE] = 0.75; P[MWIDTH] = 1; P[EYE] = 1; P[SQY] = 1; P[SQXZ] = 1; P[HANDPL] = 1;
  P[UARML + 2] = 0.1; P[UARMR + 2] = -0.1; P[FARML] = -0.3; P[FARMR] = -0.3;
  P[HANDL + 2] = -0.1; P[HANDR + 2] = 0.1;
}
function poseLerp(out, a, b, t) { for (let i = 0; i < PN; i++) out[i] = a[i] + (b[i] - a[i]) * t; }
function setE(P, i, x, y, z) { P[i] = x; P[i + 1] = y; P[i + 2] = z; }
function lerpE(P, i, x, y, z, w) { P[i] += (x - P[i]) * w; P[i + 1] += (y - P[i + 1]) * w; P[i + 2] += (z - P[i + 2]) * w; }

// 弹簧（索引到弹簧池；每个弹簧占 2 个 float）
let _sk = 0; const SPG = () => (_sk++) * 2;
const S_LEANP = SPG(), S_LEANR = SPG(), S_PELY = SPG(), S_SQ = SPG(), S_ARML = SPG(), S_ARMR = SPG(), S_ELBL = SPG();
const S_WPX = SPG(), S_WPY = SPG(), S_WPZ = SPG(), S_WRX = SPG(), S_WRY = SPG();
const S_RCP = SPG(), S_RCZ = SPG(), S_RCY = SPG(), S_RCR = SPG();
const S_HITP = SPG(), S_HITR = SPG(), S_HITY = SPG(), S_HEADP = SPG(), S_HEADR = SPG();
const S_HLY = SPG(), S_HLP = SPG(), S_SHIFT = SPG(), S_TANKX = SPG(), S_TANKZ = SPG(), S_TANKL = SPG();
const S_SQY = SPG(), S_SQP = SPG(), S_SQR = SPG(), S_SQH = SPG(), S_CLAV = SPG(), S_STAG = SPG(), S_LAGX = SPG(), S_LAGZ = SPG(), S_HEMP = SPG(), S_HEMR = SPG(), S_TKY = SPG(), S_TKZ = SPG(), S_TKX = SPG(), S_EARL = SPG(), S_EARR = SPG(), S_HEMV = SPG();
const S_RCP2 = SPG(), S_RCZ2 = SPG(), S_RCY2 = SPG();   // 左手后坐力（双持）
const SPN = _sk * 2;

// 单次动作计时器（自触发起的秒数）
let _tk = 0; const TK = () => _tk++;
const T_SHOOT = TK(), T_FLICK = TK(), T_THROW = TK(), T_LAND = TK(), T_JUMP = TK(), T_HIT = TK(), T_LEAP = TK(), T_SLAM = TK(), T_SPAWN = TK(), T_REL = TK(), T_IMPACT = TK(), T_BRAKE = TK(), T_FORM = TK(), T_STAG = TK();
const T_SHOOTL = TK(), T_DODGE = TK(), T_SLOSH = TK(), T_ADMIRE = TK(), T_FLIP = TK(), T_WINK = TK();
const TN = _tk;

// 步进模式
const M_GAIT = 0, M_CATCH = 1, M_SETTLE = 2;

// ------------------------------------------------------------------------------------------------
// 持枪姿态。Anchor = 小孩空间中武器握把坐标系（静止躯干）：p = 位置，r = YXZ 欧拉角 [俯仰(+向下)、
// 偏航(+向左)、翻滚]。aim.p 相对 AIM_PIVOT，并随瞄准俯仰旋转。stance = 瞄准姿态的脚位
// [lx, lz, lyaw, rx, rz, ryaw]（小孩空间）；hip/chest = 瞄准姿态的偏航分配。
// ------------------------------------------------------------------------------------------------
const AIM_PIVOT = new THREE.Vector3(-0.03, 0.93, 0.05);
const HOLD = {
  shooter: {
    carry: { p: [-0.19, 0.76, 0.14], r: [0.62, 0.12, -0.16] }, twoCarry: 0,
    run: { p: [-0.175, 0.8, 0.2], r: [0.12, 0.06, -0.3] },
    aim: { p: [-0.04, -0.075, 0.27], r: [0, 0.035, 0] }, twoAim: 1,
    poleR: [-0.8, -0.55, -0.3], poleL: [0.75, -0.65, -0.25],
    rc: { kick: 0.09, back: 0.04, hz: 6.5, z: 0.78, jit: 0.028, torso: 0.34, head: 0.12, crouch: 0.006, brace: 1 },
    hip: -0.12, chest: 0.05, crouch: 0.012,
    stance: [0.105, 0.03, 0.16, -0.098, -0.035, -0.34],
    raise: { p: [-0.2, 1.24, 0.12], r: [-1.15, 0.25, -0.3] },
    lobby: { p: [-0.17, 0.99, 0.19], r: [-1.0, 0.55, -0.45] }, lobbyTwo: 0,
  },
  blaster: {
    carry: { p: [-0.13, 0.78, 0.17], r: [0.38, 0.34, 0.24] }, twoCarry: 1,
    aim: { p: [-0.035, -0.09, 0.2], r: [0, 0.04, 0] }, twoAim: 1,
    poleR: [-0.85, -0.5, -0.25], poleL: [0.8, -0.6, -0.2],
    rc: { kick: 0.42, back: 0.075, hz: 3.4, z: 0.7, jit: 0.035, torso: 0.42, head: 0.3, crouch: 0.03, brace: 0.6 },
    hip: -0.16, chest: 0.08, crouch: 0.018,
    stance: [0.118, 0.045, 0.22, -0.112, -0.05, -0.38],
    raise: { p: [-0.18, 1.22, 0.14], r: [-1.1, 0.3, -0.3] },
    lobby: { p: [-0.16, 0.97, 0.2], r: [-0.95, 0.5, -0.4] }, lobbyTwo: 0,
  },
  charger: {
    carry: { p: [-0.12, 0.8, 0.17], r: [-0.25, 0.85, 0.6] }, twoCarry: 1,
    aim: { p: [-0.05, -0.02, 0.12], r: [0, 0.08, 0] }, twoAim: 1,
    poleR: [-0.95, -0.35, -0.1], poleL: [0.6, -0.75, -0.3],
    rc: { kick: 0.22, back: 0.06, hz: 4.2, z: 0.62, jit: 0.012, torso: 0.36, head: 0.28, crouch: 0.02, brace: 0 },
    hip: -0.42, chest: 0.3, crouch: 0.024,
    stance: [0.112, 0.085, 0.3, -0.098, -0.085, -0.78],
    raise: { p: [-0.17, 1.22, 0.1], r: [-1.05, 0.3, -0.3] },
    lobby: { p: [-0.13, 0.8, 0.2], r: [-0.3, 0.78, 0.55] }, lobbyTwo: 1,
  },
  roller: {
    carry: { p: [-0.12, 0.83, 0.16], r: [0.8, 0.1, 0.0] }, twoCarry: 1,
    roll: { p: [-0.07, 0.79, 0.24], r: [0.9, 0.06, 0] },
    aim: { p: [-0.07, -0.13, 0.2], r: [0.9, 0.08, 0] }, twoAim: 1,
    poleR: [-0.7, -0.4, -0.6], poleL: [0.7, -0.4, -0.6],
    rc: { kick: 0.04, back: 0.012, hz: 9, z: 0.45, jit: 0.01, torso: 0.1, head: 0.05, crouch: 0 },
    hip: -0.1, chest: 0.04, crouch: 0.035,
    stance: [0.12, 0.06, 0.16, -0.11, -0.08, -0.32],
    raise: { p: [-0.16, 1.25, 0.08], r: [-1.25, 0.25, -0.2] },
    lobby: { p: [-0.21, 0.86, 0.14], r: [1.2, 0.25, 0] }, lobbyTwo: 0,
  },
};
// ---- 武器种类（握把坐标系在 character-weapons.js 中；这里的姿态是纯数据 + 通用
// 层，位于 _poseWeapon：双持将锚点镜像到左拳，`fire` 指定该种类播放的单次动作）
HOLD.dualies = {
  dual: true,   // 左拳中的第二把手枪：左锚点是右锚点沿小孩身体中线镜像
  carry: { p: [-0.165, 0.745, 0.12], r: [0.95, 0.12, -0.18] }, twoCarry: 0,
  run: { p: [-0.16, 0.79, 0.18], r: [0.3, 0.06, -0.22] },
  aim: { p: [-0.055, -0.07, 0.27], r: [0, 0.03, 0] }, twoAim: 0,
  lock: { p: [-0.07, -0.05, 0.31], r: [0, 0.02, -0.06] },          // 翻滚后的炮台式姿态（相对 AIM_PIVOT）
  poleR: [-0.85, -0.55, -0.25], poleL: [0.85, -0.55, -0.25],
  rc: { kick: 0.07, back: 0.03, hz: 7, z: 0.8, jit: 0.03, torso: 0.25, head: 0.1, crouch: 0.004, brace: 1 },
  hip: -0.05, chest: 0.02, crouch: 0.016,
  stance: [0.12, 0.02, 0.2, -0.12, -0.02, -0.2],
  raise: { p: [-0.2, 1.24, 0.12], r: [-1.15, 0.25, -0.3] },
  lobby: { p: [-0.2, 0.84, 0.16], r: [0.2, 0.35, -0.5] }, lobbyTwo: 0,
};
HOLD.slosher = {
  fire: 'slosh',
  carry: { p: [-0.2, 0.62, 0.1], r: [0, 0.2, 0] }, twoCarry: 0,
  run: { p: [-0.215, 0.64, 0.08], r: [0.12, 0.28, 0.06] },
  aim: { p: [-0.04, -0.2, 0.26], r: [0, 0.05, 0] }, twoAim: 1,
  poleR: [-0.85, -0.5, -0.25], poleL: [0.8, -0.6, -0.2],
  rc: { kick: 0.02, back: 0.01, hz: 5, z: 0.7, jit: 0.005, torso: 0.1, head: 0.05, crouch: 0.004, brace: 0 },
  hip: -0.16, chest: 0.08, crouch: 0.018,
  stance: [0.118, 0.045, 0.22, -0.112, -0.05, -0.38],
  raise: { p: [-0.2, 1.08, 0.16], r: [-0.6, 0.3, -0.25] },
  lobby: { p: [-0.21, 0.63, 0.12], r: [0.05, 0.4, -0.05] }, lobbyTwo: 0,
};
HOLD.splatling = {
  fire: 'spin',
  carry: { p: [-0.16, 0.74, 0.16], r: [0.45, 0.2, -0.1] }, twoCarry: 1,
  aim: { p: [-0.07, -0.16, 0.2], r: [0.05, 0.06, 0] }, twoAim: 1,
  poleR: [-0.85, -0.6, -0.2], poleL: [0.75, -0.7, -0.2],
  rc: { kick: 0.035, back: 0.02, hz: 8, z: 0.8, jit: 0.012, torso: 0.2, head: 0.06, crouch: 0.004, brace: 1 },
  hip: -0.24, chest: 0.12, crouch: 0.03,
  stance: [0.125, 0.07, 0.24, -0.11, -0.07, -0.42],
  raise: { p: [-0.17, 1.2, 0.1], r: [-1.0, 0.3, -0.3] },
  lobby: { p: [-0.15, 0.8, 0.2], r: [0.25, 0.4, -0.15] }, lobbyTwo: 1,
};
HOLD.shooter.fire = 'recoil'; HOLD.blaster.fire = 'pump'; HOLD.charger.fire = 'charge'; HOLD.roller.fire = 'flick';
const STANCE_IDLE = [HIPW + 0.012, 0.014, 0.19, -HIPW - 0.008, -0.01, -0.2];   // 预备姿态：略宽，脚尖外八，左脚稍前
const STANCE_LOCK = [0.165, 0.035, 0.42, -0.165, -0.035, -0.42];   // 双枪翻滚后的炮台：宽站姿且稳固

// 面部表情：[BROW, BROWY, EYE, MCURVE, MWIDTH, MOPEN, MTILT, SQUINT] 相对中性的增量
const X_FOCUS = [-0.38, -0.25, -0.08, -0.5, -0.18, 0, 0, 0.25];
const X_GRIN = [-0.2, 0, -0.05, 0.3, 0.12, 0.22, 0, 0.2];
const X_EFFORT = [-0.62, -0.35, -0.22, -0.35, 0.22, 0.14, 0, 0.45];
const X_WINCE = [0.85, 0.1, -0.62, -1.9, -0.1, 0.42, 0.18, 0.7];
const X_WORRY = [0.62, 0.45, 0.08, -1.1, -0.28, 0.1, 0, 0];
const X_DETERM = [-0.45, -0.1, -0.06, 0.2, 0.05, 0.05, 0.16, 0.2];
const X_SURPRISE = [0.25, 0.9, 0.18, -0.75, -0.42, 0.55, 0, 0];
const X_TIRED = [0.5, -0.1, -0.2, -0.9, -0.2, 0.22, 0, 0.1];
const X_JOY = [0.1, 0.7, -0.12, 0.25, 0.12, 0.72, 0, 0.35];
const X_POUT = [0.75, -0.3, -0.45, -1.65, -0.35, 0, 0.12, 0.2];
const XCH = [BROW, BROWY, EYE, MCURVE, MWIDTH, MOPEN, MTILT, SQUINT];
function addExpr(P, X, w) { if (w <= 0.001) return; for (let i = 0; i < 8; i++) P[XCH[i]] += X[i] * w; }

const FIDGETS = ['goggles', 'twirl', 'look', 'stretch', 'tank', 'bounce', 'shake'];
const K_GOG_T = [0, 0.3, 0.45, 0.62, 0.8, 1.0, 1.35], K_GOG_V = [0, 1, 1, 1, 1, 1, 0];
const K_LOOK_T = [0, 0.35, 0.9, 1.25, 1.8, 2.3], K_LOOK_V = [0, 0.75, 0.75, -0.7, -0.7, 0];
const K_TANK_T = [0, 0.3, 1.0, 1.3], K_TANK_V = [0, 1, 1, 0];
const K_MENU_T = [0, 1.2, 1.8, 3.0, 3.5, 5.0, 5.6, 8], K_MENU_V = [0, 0, 0.5, 0.5, -0.4, -0.4, 0.05, 0];
// 小孩 ⇄ 鱿鱼手势关键帧（见 _updateFormScales）：EM = 鱿鱼 → 小孩（浮现），DV = 小孩 → 鱿鱼（下潜）
const K_EM_ST = [0, 0.03, 0.07, 0.095], K_EM_SY = [1, 0.72, 1.42, 1.6], K_EM_SX = [1, 1.18, 0.78, 0.62];
const K_EM_KT = [0.045, 0.1, 0.16, 0.24, 0.32, 0.42], K_EM_KY = [1.36, 1.13, 0.88, 1.05, 0.985, 1], K_EM_KX = [0.68, 0.9, 1.09, 0.975, 1.008, 1];
const K_DV_KT = [0, 0.03, 0.07, 0.095], K_DV_KY = [1, 0.82, 0.34, 0.16], K_DV_KX = [1, 1.1, 1.4, 1.2];
const K_DV_ST = [0.045, 0.08, 0.13, 0.2, 0.28, 0.38], K_DV_SY = [0.3, 0.72, 1.3, 0.9, 1.045, 1], K_DV_SX = [1.5, 1.2, 0.83, 1.07, 0.98, 1];
const HOLD_HERO = { p: [-0.14, 1.05, 0.25], r: [-0.35, 0.35, -0.2] };
const K_SL_T = [0, 0.13, 0.25, 0.4, 0.62];
const K_SL_X = [0, -0.08, 0.02, 0.025, 0], K_SL_Y = [0, -0.22, 0.24, 0.33, 0], K_SL_Z = [0, -0.34, 0.04, -0.04, 0];
const K_SL_P = [0, -0.55, 1.5, 1.95, 0], K_SL_W = [0, 0.32, -0.08, -0.14, 0];

function setAnc(D, h) { setE(D, ANC, h.p[0], h.p[1], h.p[2]); setE(D, ANCR, h.r[0], h.r[1], h.r[2]); }
const FIDGET_LEN = [1.35, 1.2, 2.3, 1.9, 1.3, 1.25, 0.95];
const DANCE_VARIANTS = { victory: 3, defeat: 3 };
const FINGER_SPREAD = [-0.1, -0.03, 0.04, 0.11]; // 食指 … 小指，绕局部 X（朝拇指 / 反向张开）

// ------------------------------------------------------------------------------------------------
// 角色
// ------------------------------------------------------------------------------------------------
export class Character {
  /**
   * @param {{color?: THREE.Color|string, weapon?: string, style?: {hair?: number, skin?: number, outfit?: number, eyes?: number}, name?: string, isLocal?: boolean}} opts
   */
  constructor(opts = {}) {
    this.name = opts.name || 'Squidkid';
    this.isLocal = !!opts.isLocal;
    const st = opts.style || {};
    const seed = hashStr(this.name);
    this.seed = seed;
    this.style = resolveStyle(st, seed);
    this.rng = mulberry(seed);
    this.color = new THREE.Color();
    this.enemyColor = new THREE.Color('#2f5bff');
    /** 攀爬时根节点到墙面的距离（引擎让玩家中心与墙壁保持此距离）。 */
    this.climbInset = PLAYER.radius;

    this.root = new THREE.Group(); this.root.name = 'squidkid:' + this.name;
    this.model = new THREE.Group(); this.root.add(this.model);
    this.kid = new THREE.Group(); this.model.add(this.kid);
    this.squidRoot = new THREE.Group(); this.model.add(this.squidRoot);

    // 材质
    const u = this.u = makeCharUniforms();
    // 服装配色 / 图案 / 虹膜（+ 任何面部 uniform）来自风格目录（character-style.js）
    if (typeof STYLE.applyStyleUniforms === 'function') STYLE.applyStyleUniforms(u, this.style);
    else {
      const outfit = OUTFITS[this.style.outfit];
      u.uShirt.value.set(outfit.shirt); u.uShorts.value.set(outfit.shorts); u.uShoe.value.set(outfit.shoe);
      u.uSole.value.set(outfit.sole); u.uSock.value.set(outfit.sock); u.uStrap.value.set(outfit.strap); u.uPattern.value = outfit.pattern;
      u.uIris.value.set(IRIS[this.style.eyes][0]); u.uIris2.value.set(IRIS[this.style.eyes][1]);
    }
    u.uHurtSeed.value = (seed % 997) * 0.37;
    this.mats = {
      skin: makeSkinMaterial(u, SKIN_TONES[this.style.skin]),
      cloth: makeClothMaterial(u),
      hair: makeHairMaterial(u),
      dark: getDarkMaterial(),
      eye: makeEyeMaterial(u),
      fill: makeInkFillMaterial(),
      squid: makeSquidMaterial(u),
      squidGhost: makeSquidMaterial(u, true),
      glow: makeGlowMaterial(),
    };

    this._buildRig();
    this._buildTank();
    this._buildBomb();
    this._buildSquid();
    this.weapons = {};
    this.weaponKind = null;

    // ---- 动画状态 ----
    this.P = new Float32Array(PN); this.PD = new Float32Array(PN); this.PX = new Float32Array(PN); this.PY = new Float32Array(PN);
    this.sp = new Float32Array(SPN);
    this.tr = new Float32Array(TN).fill(99);
    this.t = 0;
    // 根运动
    this.rp = new THREE.Vector3(); this.rv = new THREE.Vector3(); this.ra = new THREE.Vector3(); this.rootInit = false;
    this.yaw = 0; this.prevYaw = 0; this.yawRate = 0; this.kvx = 0; this.kvz = 0; this.kax = 0; this.kaz = 0;
    this.hs = 0; this.gv = 0; this.gs = 0; this.gvx = 0; this.gvz = 0; this.tread = false; this.tvx = 0; this.tvz = 0;
    this.mdx = 0; this.mdz = 1; this.hipTwist = 0; this.vyS = 0; this.gnd = 9; this.airT = 0; this.grounded = true;
    // 步态
    this.phase = 0; this.moving = false; this.gaitW = 0; this.runW = 0; this.duty = 0.6; this.cad = 1.5; this.liftH = 0.06;
    this.feet = [this._mkFoot(0), this._mkFoot(1)]; this.feetValid = false; this.replant = true; this.settleCd = 0; this.plantW = 1;
    this.stance = Float32Array.from(STANCE_IDLE); this.footTwist = 0; this.hipDrop = 0;
    this.stepOfsX = 0; this.stepOfsZ = 0;
    // 权重
    this.wSub = 0; this.wAim = 0; this.wRoll = 0; this.wAir = 0; this.wDance = 0; this.wTwo = 0; this.wGlow = 0; this.wLow = 0; this.wTired = 0; this.wGoo = 0;
    this.exert = 0; this.brPh = 0; this.idleT = 0; this.shiftT = 2 + this.rng() * 3; this.shiftTgt = 1;
    this.fidget = -1; this.fidgetT = 0; this.nextFidget = 3 + this.rng() * 3;
    this.lastShot = 99; this.lastRelease = 99; this.charge = 0; this.chargeFlash = 0; this.fullT = 0; this.fireHold = 0; this._fireWant = 0;
    this.lReach = 0; this.ikErrPre = 0; this.leapEnd = -1; this.landAmp = 0; this.hitX = 0; this.hitZ = 1; this.hitAmp = 1; this.hitAcc = 0; this.slamGround = false;
    this.dance = null; this.danceT = 0; this.prevDance = null; this.prevDanceT = 0; this.danceFade = 1; this.lastDance = null;
    this.danceVar = 0; this.danceOfs = frac(seed * 0.61803) * 2.3;
    this.form = 'kid'; this.formPrev = 'kid'; this.formT = 99;
    this.kidScale = 1; this.sqScale = 0; this.kidPop = 1;
    // 面部
    this.blinkT = 1 + this.rng() * 2; this.blinkPh = -1; this.blinkDbl = false; this.blinkK = 0;
    this.saccT = 0.5; this.saccX = 0; this.saccY = 0; this.eyeX = 0; this.eyeY = 0;
    this.lookT = 0.5 + this.rng(); this.lookActor = null; this.lookYaw = 0; this.lookPitch = 0; this.glanceYaw = 0; this.glancePitch = 0;
    this.actor = null; this.team = -1; this._ownT = 0;
    this.xw = new Float32Array(12); // 平滑后的表情权重
    this.inkS = 1; this.hurt = 0; this.slosh = 0;
    // 鱿鱼
    this.hopPhase = 0; this.hopAir = false; this.sqYaw = 0; this.sqPos = new THREE.Vector3(); this.sqQuat = new THREE.Quaternion(); this.sqInit = false;
    this.sqBlink = 0; this.sqRoll = 0;
    this.drumAngle = 0; this.visible = true; this.ikErr = [0, 0, 0, 0];
    // 头发弹簧
    const n = HAIR_MAX * HAIR_SEGS * 3;
    this.hx = new Float32Array(n); this.hv = new Float32Array(n);
    this.tipX = new Float32Array(HAIR_MAX * 3); this.tipV = new Float32Array(HAIR_MAX * 3);
    this.headRY = 0; this.headRZ = 0; this.earT = 3 + this.rng() * 4; this.bombHeld = false; this.bombT = 0; this._subPrev = false;
    this.headPrevPos = new THREE.Vector3(); this.headPrevVel = new THREE.Vector3(); this.headAcc = new THREE.Vector3(); this.headVel = new THREE.Vector3(); this.headPrevQuat = new THREE.Quaternion(); this.headInit = false;
    // 事件
    this._fsPos = new THREE.Vector3(); this._fsData = { foot: 'L', pos: this._fsPos, speed: 0 };
    this._fL = new THREE.Vector3(); this._fR = new THREE.Vector3(); this._fLq = new THREE.Quaternion(); this._fRq = new THREE.Quaternion();
    this.kgx = 0; this.kgz = 0; this.shiftS = 0; this.armR = 0; this.aimP = 0; this.rcP = 0; this.rcZ = 0; this._effort = 0; this._toeUp = 0; this._tapped = false; this.lastFidget = -1; this.inWorld = false; this.phys = null; this.kidForm = true;
    this._hpPos = new THREE.Vector3(); this._hpData = { pos: this._hpPos };
    // 武器种类（军械库）：双持、闪避翻滚 + 锁定姿态、泼桶、旋转枪蓄力
    this.jumpRun = 0; this.jumpLead = 0;
    this.kidSY = 1; this.kidSXZ = 1; this.sqSY = 1; this.sqSXZ = 1; this.kidLift = 0;
    this.tumble = 0; this.tumbleX = 1; this.tumbleZ = 0; this.tumbleDrop = 0; this._dt = 0;
    this.dual = false; this.armL = 0; this.rcP2 = 0; this.rcZ2 = 0; this.dodgeX = 0; this.dodgeZ = 1; this.dodgeDur = 0.3; this.lockW = 0; this.spinW = 0; this.streamW = 0; this.bombSwap = 0;
    this._wst = { t: 0, dt: 0, color: this.color, near: true, hand: 0, runner: null, sinceShoot: 99, sinceFlick: 99, sinceRelease: 99,
      charge: 0, full: false, chargeFlash: 0, lowInk: 0, firing: false, rolling: 0, grounded: true, groundSpeed: 0, worldQuat: null };
    this._wq = new THREE.Quaternion();

    this.setColor(opts.color ?? '#ff8a14');
    this.setWeapon(opts.weapon || 'shooter');
    poseNeutral(this.P);
  }

  _mkFoot(i) {
    return {
      i, side: i === 0 ? 1 : -1, name: i === 0 ? 'L' : 'R',
      pw: new THREE.Vector3(), yaw: 0, n: new THREE.Vector3(0, 1, 0), planted: true, inSt: true, stU: 0.5, stT: 1,
      sw: false, mode: M_SETTLE, su: 0, dur: 0.2, from: new THREE.Vector3(), to: new THREE.Vector3(), fromYaw: 0, toYaw: 0,
      lift: 0.06, toe: 0, land: 0, tn: new THREE.Vector3(0, 1, 0),
      cw: new THREE.Vector3(), cyaw: 0, pitch: 0, cn: new THREE.Vector3(0, 1, 0),
      disp: new THREE.Vector3(), dispYaw: 0, dispOK: false,
    };
  }

  // ---------------------------------------------------------------------------------------------
  _buildRig() {
    const hair = getHairStyle(this.style);   // 以样式对象为键（头发 + 帽子 + 眉毛）
    this.hairMeta = hair.meta;
    const rest = getRestPositions(this.style);
    const bones = []; const byName = {};
    const yxz = new Set(['hips', 'spine', 'chest', 'neck', 'head', 'clavL', 'clavR']);
    for (const n of BONE_NAMES) {
      const b = new THREE.Bone(); b.name = n; byName[n] = b; bones.push(b);
      if (yxz.has(n)) b.rotation.order = 'YXZ';
    }
    for (const n of BONE_NAMES) {
      const p = BONE_PARENT[n]; const b = byName[n];
      if (p) { byName[p].add(b); b.position.copy(rest[n]).sub(rest[p]); } else { this.kid.add(b); b.position.copy(rest[n]); }
    }
    this.bones = byName; this.boneList = bones;
    this.rest = rest;
    this.skeleton = new THREE.Skeleton(bones, getBoneInverses(this.style));
    const sh = getKidShared();
    const mk = (geo, mat, shadow = true) => {
      const m = new THREE.SkinnedMesh(geo, mat);
      m.bind(this.skeleton, IDENT);
      m.castShadow = shadow; m.receiveShadow = true;
      m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.75, 0), 1.3);
      m.frustumCulled = true;
      this.kid.add(m);
      return m;
    };
    this.meshes = {
      skin: mk(sh.skin, this.mats.skin),
      cloth: mk(getClothGeo ? getClothGeo(this.style) : sh.cloth, this.mats.cloth),
      hair: mk(hair.geo, this.mats.hair),
      eyes: mk(sh.eyes, this.mats.eye, false),
    };
    // IK 用的肢体常量（静止方向 / 长度）
    const lim = (up, lo, end, h0) => {
      const a = this.bones[lo].position.length(), b = this.bones[end].position.length();
      const ru = this.bones[lo].position.clone().normalize(), rf = this.bones[end].position.clone().normalize();
      const mk0 = (r) => { const h = h0.clone().addScaledVector(r, -h0.dot(r)).normalize(); const c = new THREE.Vector3().crossVectors(r, h); return new THREE.Matrix4().makeBasis(r, h, c).transpose(); };
      return { up: this.bones[up], lo: this.bones[lo], end: this.bones[end], a, b, Mu0T: mk0(ru), Mf0T: mk0(rf) };
    };
    this.limbs = {
      armL: lim('uArmL', 'fArmL', 'handL', new THREE.Vector3(-1, 0, 0)),
      armR: lim('uArmR', 'fArmR', 'handR', new THREE.Vector3(-1, 0, 0)),
      legL: lim('thighL', 'shinL', 'footL', new THREE.Vector3(1, 0, 0)),
      legR: lim('thighR', 'shinR', 'footR', new THREE.Vector3(1, 0, 0)),
    };
    this.legReach = (this.limbs.legL.a + this.limbs.legL.b) * 0.985;
    this.faceRest = { browL: this.bones.browL.position.clone(), browR: this.bones.browR.position.clone() };
    // 头发：骨骼引用 + 每缕“朝向头部内部”的方向（头部骨骼空间），使弹簧永不穿入头部
    this.hairBones = [];
    for (let s = 0; s < HAIR_MAX; s++) for (let k = 0; k < HAIR_SEGS; k++) this.hairBones.push(this.bones[`hair${s}_${k}`]);
    this.hairIn = new Float32Array(HAIR_MAX * 3);
    const hc = rest.head.clone().add(HEAD_CTR);
    for (let s = 0; s < this.hairMeta.length; s++) {
      const r0 = rest[`hair${s}_0`]; if (!r0) continue;
      _v1.subVectors(hc, r0).normalize();
      this.hairIn[s * 3] = _v1.x; this.hairIn[s * 3 + 1] = _v1.y; this.hairIn[s * 3 + 2] = _v1.z;
    }
    // 可选骨骼（docs/RIG.md）——存在时才做动画
    const opt = (n) => this.bones[n] || null;
    this.xb = {
      jaw: opt('jaw'), lidL: opt('lidL'), lidR: opt('lidR'), tank: opt('tank'), hem: opt('hem'), hemF: opt('hemF'), hemB: opt('hemB'),
      toeL: opt('toeL'), toeR: opt('toeR'), earL: opt('earL'), earR: opt('earR'), cheekL: opt('cheekL'), cheekR: opt('cheekR'),
    };
    this.cheekRest = [this.xb.cheekL ? this.xb.cheekL.position.clone() : null, this.xb.cheekR ? this.xb.cheekR.position.clone() : null];
    // 可动手指（docs/RIG.md → Fingers）：静止 = 握持，绕局部 Z 卷曲（符号按左右侧翻转）
    this.fing = [null, null];
    for (let sd = 0; sd < 2; sd++) {
      const sn = sd === 0 ? 'L' : 'R';
      const t1 = this.bones[`hand${sn}_thumb1`], t2 = this.bones[`hand${sn}_thumb2`];
      const f1 = [], f2 = [];
      for (const fn of ['index', 'middle', 'ring', 'pinky']) { const b1 = this.bones[`hand${sn}_${fn}1`], b2 = this.bones[`hand${sn}_${fn}2`]; if (b1 && b2) { f1.push(b1); f2.push(b2); } }
      this.fing[sd] = t1 && t2 && f1.length === 4 ? { t1, t2, f1, f2 } : null;
    }
    this.handS = new Float32Array([1, 0]); // 平滑后的手型（左、右）
    // 触手尖端：在 hair{s}_2 之后再多一级弹簧
    this.hairTips = [];
    for (let s = 0; s < HAIR_MAX; s++) this.hairTips.push(this.bones[`hairTip${s}`] || null);
  }

  _buildBomb() {
    const d = getSubDef('bomb');
    const g = new THREE.Group(); g.position.copy(d.inHandL.pos); g.quaternion.copy(d.inHandL.quat);
    const body = new THREE.Mesh(d.body, getPlasticMaterial()); body.castShadow = true;
    const ink = new THREE.Mesh(d.ink, getInkMaterial(this.color)); ink.castShadow = true;
    g.add(body, ink); g.visible = false;
    this.bones.handL.add(g);
    this.bomb = { group: g, ink };
  }

  _buildTank() {
    const sh = getKidShared(); const T = sh.tank;
    const g = new THREE.Group(); g.position.copy(T.offset); g.rotation.x = T.tilt;
    (this.xb.tank || this.bones.chest).add(g);
    if (this.xb.tank) g.position.sub(this.xb.tank.position);
    const glass = new THREE.Mesh(T.glass, getGlassMaterial()); glass.renderOrder = 2;
    const fill = new THREE.Mesh(T.fill, this.mats.fill); fill.position.y = T.fillBottom; fill.castShadow = false;
    g.add(fill); g.add(glass);
    this.tank = { group: g, glass, fill, h: T.fillHeight, bottom: T.fillBottom, tilt: T.tilt };
  }

  _buildSquid() {
    const sh = getKidShared().squid;
    const pivot = new THREE.Group(); this.squidRoot.add(pivot);
    const body = new THREE.Mesh(sh.body, this.mats.squid); body.castShadow = true; body.receiveShadow = true;
    const ghost = new THREE.Mesh(sh.body, this.mats.squidGhost); ghost.renderOrder = 3; ghost.visible = false;
    const dark = new THREE.Mesh(sh.dark, this.mats.dark);
    const eyes = new THREE.Mesh(sh.eyes, this.mats.eye);
    pivot.add(body, ghost, dark, eyes);
    this.squid = { pivot, body, ghost, dark, eyes };
    this.squidRoot.visible = false;
  }

  _getWeapon(kind) {
    if (this.weapons[kind]) return this.weapons[kind];
    const d = getWeaponDef(kind);
    const w = this._weaponInstance(d, false);
    // 双持：左拳中同一武器的第二个实例（见 character-weapons.js getWeaponDef）
    if (d.dual && d.inHandL) w.left = this._weaponInstance(d, true);
    this.weapons[kind] = w;
    return w;
  }

  /** 一把手持武器：支点在拳头的握把轴上（旋转绕手柄转动）→ off = 武器空间。 */
  _weaponInstance(d, left) {
    const hole = left ? GRIP_HOLE_L : FIST_OFFSET, inHand = left ? d.inHandL : d.inHand;
    const pivot = new THREE.Group(); pivot.position.copy(hole);
    const off = new THREE.Group(); off.position.copy(inHand.pos).sub(hole); off.quaternion.copy(inHand.quat);
    // 注意：inHand.pos 相对手部原点；支点位于拳头处，twirl 为 0 时无旋转。
    pivot.add(off);
    // 两级 LOD：近 = 静态外壳 + 动画部件（扳机、枪栓、泵、仪表、灯…）；远 = 完整武器
    // 静止时合并（2 次绘制，与之前相同）——由 _animWeapon 按相机距离切换
    const body = new THREE.Mesh(d.bodyStatic || d.body, getPlasticMaterial()); body.castShadow = true;
    const ink = new THREE.Mesh(d.inkStatic || d.ink, getInkMaterial(this.color)); ink.castShadow = true;
    const bodyFar = new THREE.Mesh(d.body, getPlasticMaterial()); bodyFar.castShadow = true; bodyFar.visible = false;
    const inkFar = new THREE.Mesh(d.ink, getInkMaterial(this.color)); inkFar.castShadow = true; inkFar.visible = false;
    off.add(body, ink, bodyFar, inkFar);
    const parts = {}, partList = [], lamps = [];
    for (const k in d.parts || {}) {
      const pd = d.parts[k];
      const g = new THREE.Group(); g.position.copy(pd.pivot);
      const mat = pd.mat === 'ink' ? getInkMaterial(this.color) : pd.mat === 'lamp' ? makeLampMaterial(pd.lamp) : getPlasticMaterial();
      const m = new THREE.Mesh(pd.geo, mat); m.onBeforeRender = partGate;
      g.add(m); off.add(g);
      g.userData = { mesh: m, rest: pd.pivot, mat: pd.mat };
      parts[k] = g; partList.push(g);
      if (pd.mat === 'lamp') lamps.push(mat);
    }
    let glow = null, drum = null, coil = null;
    if (d.glow) { coil = makeCoilMaterial(); coil.emissive.copy(this.color); glow = new THREE.Mesh(d.glow, coil); off.add(glow); }
    if (d.drum) {
      drum = new THREE.Group(); drum.position.copy(d.drumAt);
      const dm = new THREE.Mesh(d.drum, getInkMaterial(this.color)); dm.castShadow = true;
      const dc = new THREE.Mesh(d.drumCaps, getPlasticMaterial());
      drum.add(dm, dc); off.add(drum); drum.userData.ink = dm;
    }
    const muzzle = new THREE.Object3D(); muzzle.position.copy(d.muzzle); off.add(muzzle);
    // 部件状态（pump、trig、ps、drum、spin…）由 animateWeapon（character-weapons.js）负责；此处只读取 pump/trig
    return { def: d, pivot, off, body, ink, bodyFar, inkFar, glow, drum, muzzle, parts, partList, lamps, coil, near: true, pump: 0, trig: 0, left: null, hidden: 0 };
  }

  // ---------------------------------------------------------------------------------------------
  // 公共 API
  // ---------------------------------------------------------------------------------------------
  setColor(color) {
    this.color.set(color);
    this.u.uTeam.value.copy(this.color);
    this.mats.fill.color.copy(this.color);
    this.mats.glow.emissive.copy(this.color);
    this.mats.glow.color.copy(this.color).multiplyScalar(0.3);
    if (this.bomb) this.bomb.ink.material = getInkMaterial(this.color);
    for (const k in this.weapons) {
      for (let w = this.weapons[k]; w; w = w.left) {
        w.ink.material = getInkMaterial(this.color); w.inkFar.material = w.ink.material;
        if (w.drum) w.drum.userData.ink.material = getInkMaterial(this.color);
        for (const g of w.partList) if (g.userData.mat === 'ink') g.userData.mesh.material = w.ink.material;
        if (w.coil) w.coil.emissive.copy(this.color);
      }
    }
  }

  setWeapon(kind) {
    if (!HOLD[kind]) kind = 'shooter';
    if (kind === this.weaponKind) return;
    const old = this.weaponKind && this.weapons[this.weaponKind];
    if (old) { this.bones.handR.remove(old.pivot); if (old.left) this.bones.handL.remove(old.left.pivot); }
    const w = this._getWeapon(kind);
    this.bones.handR.add(w.pivot);
    if (w.left) this.bones.handL.add(w.left.pivot);
    this.weaponKind = kind; this.weapon = w; this.hold = HOLD[kind];
    this.dual = !!w.left;
  }

  trigger(name, arg) {
    const tr = this.tr, sp = this.sp;
    switch (name) {
      case 'shoot': {
        if (this.weaponKind === 'roller') { tr[T_FLICK] = 0; break; }
        if (this.weaponKind === 'slosher') { if (tr[T_SLOSH] > 0.3) tr[T_SLOSH] = 0; this.lastShot = 0; break; }
        const hand = arg && typeof arg === 'object' ? (arg.hand | 0) : 0;   // 双枪左右手交替：{ hand: 0|1 }
        if (this.dual && hand === 1) { tr[T_SHOOTL] = 0; this._recoil(1, 1); } else { tr[T_SHOOT] = 0; this._recoil(1, 0); }
        this.lastShot = 0;
        break;
      }
      case 'slosh': tr[T_SLOSH] = 0; this.lastShot = 0; break;
      // 更衣室 / 展示用单次动作（在外观切换后立即播放）
      case 'admire': tr[T_ADMIRE] = 0; break;
      case 'hairflip': tr[T_FLIP] = 0; break;
      case 'wink': tr[T_WINK] = 0; break;
      case 'dodge': {
        // 双枪翻滚：参数 { x, z, t } = 根空间中的单位翻滚方向（+z 向前，+x = 角色左侧），持续时间
        let x = 0, z = 1, d = 0.3;
        if (arg && typeof arg === 'object') { x = +arg.x || 0; z = +arg.z || 0; d = clamp(+arg.t || 0.3, 0.15, 0.8); }
        const l = Math.hypot(x, z); if (l > 1e-4) { x /= l; z /= l; } else { x = 0; z = 1; }
        tr[T_DODGE] = 0; this.dodgeX = x; this.dodgeZ = z; this.dodgeDur = d; this.lockW = Math.max(this.lockW, 0.001);
        sp[S_SQ + 1] -= 1.6; sp[S_TANKL + 1] += 1.5; this._hairKick(-x * 2, 1.2, -z * 2);
        break;
      }
      case 'flick': tr[T_FLICK] = 0; this.lastShot = 0; break;
      case 'throw': tr[T_THROW] = 0; this.bombHeld = false; break;
      case 'land': {
        const a = clamp(((arg ?? 8) - 2.5) / 13, 0.12, 1);
        this.landAmp = tr[T_LAND] < 0.25 ? Math.max(this.landAmp, a) : a; tr[T_LAND] = 0;
        sp[S_PELY + 1] -= 3.0 * a; sp[S_SQ + 1] -= 3.6 * a; sp[S_LEANP + 1] += 2.2 * a; sp[S_HEADP + 1] += 3.5 * a;
        sp[S_ARML + 1] -= 4 * a; sp[S_ARMR + 1] -= 4 * a; sp[S_WPY + 1] -= 0.9 * a; sp[S_WRX + 1] += 4 * a; sp[S_TANKL + 1] -= 3 * a;
        this._hairKick(0, -3.2 * a, 0);
        sp[S_EARL + 1] -= 5 * a; sp[S_EARR + 1] -= 5 * a;
        if (a > 0.55) this._blink();
        break;
      }
      case 'jump': {
        tr[T_JUMP] = 0; sp[S_SQ + 1] += 2.6; sp[S_TANKL + 1] += 2; this._hairKick(0, 2.4, 0);
        // 助跑跳从着地脚起跳：正在摆动（或最靠后）的腿向前上方驱动
        const F = this.feet;
        this.jumpRun = this.kidForm ? sstep(1.5, 4.5, this.gs) : 0;
        this.jumpLead = F[0].sw && !F[1].sw ? 0 : F[1].sw && !F[0].sw ? 1 : (F[0].su > F[1].su ? 0 : 1);
        break;
      }
      case 'hit': {
        tr[T_HIT] = 0;
        let hx = 0, hz = 1, amp = 1;
        if (arg && typeof arg === 'object') { hx = +arg.x || 0; hz = +arg.z || 0; const l = Math.hypot(hx, hz); if (l > 1e-4) { hx /= l; hz /= l; } else { hz = 1; } amp = clamp(arg.amount ?? arg.amp ?? 1, 0.3, 1.6); }
        else { hx = (this.rng() - 0.5) * 1.2; hz = 1; if (typeof arg === 'number') amp = clamp(arg, 0.3, 1.4); }
        this.hitX = hx; this.hitZ = hz; this.hitAmp = amp;
        this.hitAcc += amp;
        // 参数 {x, z} = 根空间中指向攻击者的单位方向（+z 向前，+x = 角色左侧）。
        // 躯干朝反方向被击开：正面受击后仰，侧面受击侧倾，并向受击侧扭转。
        sp[S_HITP + 1] -= hz * 6.5 * amp; sp[S_HITR + 1] += hx * 6.5 * amp; sp[S_HITY + 1] += hx * 5 * amp; sp[S_PELY + 1] -= 0.5 * amp;
        sp[S_HEADP + 1] -= hz * 7.5 * amp; sp[S_HEADR + 1] += hx * 7 * amp;
        sp[S_CLAV + 1] += 3.5 * amp; sp[S_WRX + 1] -= 2 * amp;
        this._hairKick(hx * 1.5, 1.2, -hz * 1.8);
        sp[S_EARL + 1] += (4 + 3 * hx) * amp; sp[S_EARR + 1] += (4 - 3 * hx) * amp;
        this._blink();
        if (this.hitAcc > 2.6 && tr[T_STAG] > 0.9) { tr[T_STAG] = 0; this.hitAcc = 0; this.stepOfsZ = -0.16 * hz; this.stepOfsX = -0.1 * hx; sp[S_STAG + 1] -= 2.5; }
        if (this.form !== 'kid') { sp[S_SQP + 1] += 5 * amp; sp[S_SQY + 1] -= 3 * amp; }
        break;
      }
      case 'special_leap': tr[T_LEAP] = 0; tr[T_SLAM] = 99; tr[T_IMPACT] = 99; this.slamGround = false; this.leapEnd = -1; this._hairKick(0, -2, 0); break;
      case 'special_slam': tr[T_SLAM] = 0; this.leapEnd = tr[T_LEAP] < 1.9 ? tr[T_LEAP] : -1; tr[T_IMPACT] = 99; this.slamGround = false; break;
      case 'spawn':
        tr[T_SPAWN] = 0; this.form = 'kid'; this.formPrev = 'kid'; this.formT = 99; this.kidScale = 1; this.sqScale = 0;
        this.feetValid = false; this.replant = true; this.headInit = false; this.rootInit = false;
        break;
      case 'charge_release': tr[T_REL] = 0; this.lastRelease = 0; this.lastShot = 0; this.chargeFlash = 1; this._recoil(0.5 + 0.7 * this.charge); break;
      default: break;
    }
  }

  setDance(name) {
    name = name || null;
    if (name === this.dance) return;
    if (this.dance && name) { this.prevDance = this.dance; this.prevDanceT = this.danceT; this.danceFade = 0; }
    this.dance = name; this.danceT = 0;
    const nv = DANCE_VARIANTS[name] || 1;
    this.danceVar = (this.seed >>> 5) % nv;
  }

  setHurt(amount, enemyColor) {
    this.hurt = clamp(amount || 0, 0, 1);
    if (enemyColor) this.enemyColor.set(enemyColor);
    const h = this.u.uHurt.value; h.set(this.enemyColor.r, this.enemyColor.g, this.enemyColor.b, this.hurt);
  }

  setVisible(v) { this.visible = !!v; this.root.visible = this.visible; if (!this.visible) { this.feetValid = false; this.rootInit = false; } }

  getMuzzle(out) {
    if (this.form !== 'kid' || !this.weapon) return this.getHeadPosition(out);
    return this.weapon.muzzle.getWorldPosition(out);
  }

  /** 某只手武器的世界枪口：hand 0 = 主手（右手），hand 1 = 双持时的左手手枪。 */
  getMuzzleHand(out, hand = 0) {
    if (hand === 1 && this.form === 'kid' && this.weapon && this.weapon.left) return this.weapon.left.muzzle.getWorldPosition(out);
    return this.getMuzzle(out);
  }

  /** 0..1——手持武器进入瞄准姿态的程度（1 = 举起并瞄准；滚筒永不“瞄准”）。 */
  aimReady() { return this.form !== 'kid' || !this.weapon || this.weaponKind === 'roller' ? 1 : this.wAim; }

  /** `pitch` 下完整瞄准姿态的世界空间枪口——从携带姿态扣下扳机时枪正弹向的位置
   *  （weapons.js 在那里生成连发的第一发，而不是在腰侧）。不适用时返回 false。 */
  getAimMuzzle(out, pitch) {
    if (this.form !== 'kid' || !this.weapon || this.weaponKind === 'roller') return false;
    const a = this.hold.aim;
    const aimP = clamp(pitch ?? 0, -1.0, 1.15), aimPose = clamp(aimP, -0.8, 1.0);
    _v1.set(a.p[0], a.p[1], a.p[2]).applyAxisAngle(XAX, -aimPose).add(AIM_PIVOT);
    _e1.set(a.r[0] - aimP, a.r[1], a.r[2], 'YXZ'); _q1.setFromEuler(_e1);
    out.copy(this.weapon.def.muzzle).applyQuaternion(_q1).add(_v1);
    this.kid.updateWorldMatrix(true, false);
    return out.applyMatrix4(this.kid.matrixWorld), true;
  }

  /** 头部中心的世界坐标（用于名牌、相机）。 */
  getHeadPosition(out) {
    if (this.form !== 'kid') return this.squid.pivot.getWorldPosition(out);
    this.bones.head.updateWorldMatrix(true, false);
    return out.copy(HEAD_CTR).applyMatrix4(this.bones.head.matrixWorld);
  }

  dispose() {
    this.root.parent?.remove(this.root);
    for (const k of ['skin', 'cloth', 'hair', 'eye', 'fill', 'squid', 'squidGhost', 'glow']) this.mats[k].dispose();
    for (const k in this.weapons) for (let w = this.weapons[k]; w; w = w.left) { for (const m of w.lamps) m.dispose(); w.coil?.dispose(); }
    this.skeleton.dispose();
  }

  /** 供实验室使用的调试快照（脚部着地状态等）。 */
  get dbg() {
    const f = this.feet;
    return { hipDrop: +this.hipDrop.toFixed(3), moving: this.moving, phase: this.phase, duty: this.duty, cad: this.cad, gv: this.gv, gs: this.gs,
      feet: f.map((x) => ({ planted: x.planted, mode: x.mode, su: +x.su.toFixed(3), cw: x.cw.toArray().map((v) => +v.toFixed(4)), disp: x.disp.toArray().map((v) => +v.toFixed(4)), yaw: +x.cyaw.toFixed(3), pitch: +x.pitch.toFixed(3) })) };
  }

  // ---------------------------------------------------------------------------------------------
  // 内部事件辅助函数
  // ---------------------------------------------------------------------------------------------
  _recoil(k, hand = 0) {
    const rc = this.hold.rc, sp = this.sp, w = TAU * rc.hz;
    if (hand === 1) {
      sp[S_RCP2 + 1] += rc.kick * w * 1.35 * k; sp[S_RCZ2 + 1] += rc.back * w * 1.35 * k;
      sp[S_RCY2 + 1] += (this.rng() - 0.5) * 2 * rc.jit * w * k;
    } else {
      sp[S_RCP + 1] += rc.kick * w * 1.35 * k;
      sp[S_RCZ + 1] += rc.back * w * 1.35 * k;
      sp[S_RCY + 1] += (this.rng() - 0.5) * 2 * rc.jit * w * k;
      sp[S_RCR + 1] += (this.rng() - 0.5) * 2 * rc.jit * w * k;
    }
    sp[S_TANKX + 1] += (this.rng() - 0.5) * 0.4 * k; sp[S_TANKL + 1] -= 0.4 * k;
  }
  _hairKick(x, y, z) { for (let i = 0; i < this.hv.length; i += 3) { this.hv[i] += z * 0.6 + x * 0.3; this.hv[i + 1] += x * 0.4; this.hv[i + 2] += y * 0.5 - x * 0.2; } }
  _blink() { if (this.blinkPh < 0) this.blinkPh = 0; }

  // ---------------------------------------------------------------------------------------------
  // 更新
  // ---------------------------------------------------------------------------------------------
  update(dt, s) {
    dt = clamp(dt || 0, 0, 0.1);
    s = s || EMPTY_STATE;
    this._dt = dt;
    this.t += dt;
    const tr = this.tr;
    for (let i = 0; i < TN; i++) tr[i] += dt;
    this.lastShot += dt; this.lastRelease += dt;
    if (this.dance) this.danceT += dt;
    this.prevDanceT += dt; this.danceFade = Math.min(1, this.danceFade + dt / 0.45);
    this.inWorld = !!(G.scene && this.root.parent === G.scene && G.physics);
    this.phys = this.inWorld ? G.physics : null;

    // ---- 输入 ----
    const form = s.form || 'kid';
    this.grounded = s.grounded ?? true;
    if (form !== this.form) {
      const k0 = this.form === 'kid', k1 = form === 'kid';
      if (k0 !== k1) this._formEnter(form); else { this.form = form; }   // 鱿鱼 ⇄ 游泳 ⇄ 攀爬：同一身体，无跳变
      if (form === 'kid') this.feetValid = false;
    }
    this.formT += dt;
    this.kidForm = this.form === 'kid';

    this._trackRoot(dt, s);
    this._updateStates(dt, s);
    this._updateFormScales(dt);

    if (this.kidScale > 0.001) {
      this._updateFeet(dt, s);
      this._buildPose(dt, s);
      this._applyPose(dt, s);
    } else { this.feetValid = false; this.headInit = false; }
    this._updateSquid(dt, s);
    this._updateMaterials(dt, s);
  }

  // 根运动 → 世界速度/加速度（+ 小孩空间版本）、转向速率、空中时距地距离。
  _trackRoot(dt, s) {
    const r = this.root.position;
    const yaw = this.root.rotation.y;
    if (!this.rootInit || r.distanceToSquared(this.rp) > 9) {
      this.rp.copy(r); this.rv.set(0, 0, 0); this.ra.set(0, 0, 0); this.prevYaw = yaw; this.rootInit = true; this.feetValid = false; this.yawRate = 0;
    }
    this.yaw = yaw;
    if (dt > 0) {
      _v1.subVectors(r, this.rp).divideScalar(dt);
      _v2.copy(this.rv);
      this.rv.lerp(_v1, 1 - Math.exp(-dt * 32));
      _v3.subVectors(this.rv, _v2).divideScalar(dt);
      this.ra.lerp(_v3, 1 - Math.exp(-dt * 16));
      const dy = wrapA(yaw - this.prevYaw);
      this.yawRate = damp(this.yawRate, clamp(s.turnRate !== undefined ? s.turnRate : dy / dt, -14, 14), s.turnRate !== undefined ? 30 : 14, dt);
    }
    this.rp.copy(r); this.prevYaw = yaw;
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    this.kvx = this.rv.x * c - this.rv.z * sn; this.kvz = this.rv.x * sn + this.rv.z * c;
    this.kax = this.ra.x * c - this.ra.z * sn; this.kaz = this.ra.x * sn + this.ra.z * c;
    this.hs = Math.hypot(this.kvx, this.kvz);
    // 跑步机模式：引擎说我们在移动，但根节点原地不动（实验室 / 预览）→ 改为地面在脚下滑动
    const sv = s.speed ?? 0;
    const lm = s.localMove || EMPTY_STATE.localMove;
    const lml = Math.hypot(lm.x, lm.z);
    this.tread = this.hs < 0.12 && sv > 0.4 && lml > 0.05 && this.grounded;
    if (this.tread) {
      const kx = (-lm.x / lml) * sv, kz = (lm.z / lml) * sv; // 小孩空间（+x 向左）
      this.tvx = kx * c + kz * sn; this.tvz = -kx * sn + kz * c;
      this.gvx = this.tvx; this.gvz = this.tvz; this.kgx = kx; this.kgz = kz;
    } else {
      this.tvx = 0; this.tvz = 0; this.gvx = this.rv.x; this.gvz = this.rv.z; this.kgx = this.kvx; this.kgz = this.kvz;
    }
    this.gv = Math.hypot(this.gvx, this.gvz);
    this.gs = damp(this.gs, this.grounded ? this.gv : this.gs, this.gv > this.gs ? 16 : 7, dt);
    if (this.gv > 0.35) {
      const il = 1 / this.gv;
      this.mdx = damp(this.mdx, this.kgx * il, 10, dt); this.mdz = damp(this.mdz, this.kgz * il, 10, dt);
      const ml = Math.hypot(this.mdx, this.mdz) || 1; this.mdx /= ml; this.mdz /= ml;
    }
    this.vyS = damp(this.vyS, s.vy ?? this.rv.y, 14, dt);
    this.airT = this.grounded ? 0 : this.airT + dt;
    // 空中时到下方地面的距离（下落伸展 + 落地预备）
    if (!this.grounded && this.phys) {
      _gO.set(r.x, r.y + 0.3, r.z);
      const h = this.phys.raycast(_gO, DOWN, 4, _gHit, false);
      this.gnd = h.hit ? Math.max(0, h.dist - 0.3) : 9;
    } else this.gnd = this.grounded ? 0 : 9;
  }

  // 混合权重与慢变状态（瞄准、翻滚、空中、用力、疲惫、姿态预设、胯部扭转）。
  _updateStates(dt, s) {
    const kid = this.kidForm, dance = this.dance, H = this.hold;
    const ch = s.charge ?? 0;
    let sub = s.subAim;
    if (sub === undefined) { const a = this._owner(); sub = !!(a && a.weaponRunner && a.weaponRunner.aimingSub); }
    this.wSub = damp(this.wSub, sub && kid && !dance ? 1 : 0, sub ? 14 : 9, dt);
    if (sub && !this._subPrev && kid) { this.bombHeld = true; this.bombT = 0; }
    if (!sub && this.wSub < 0.3) this.bombHeld = false;
    this._subPrev = !!sub; this.bombT += dt;
    // 双持：左手手枪为炸弹让位（持握 + 投掷），然后弹回拳中
    this.bombSwap = damp(this.bombSwap, this.dual && kid && (this.bombHeld || this.tr[T_THROW] < 0.32) ? 1 : 0, 16, dt);
    // 双枪：翻滚 → 在 runner 的 lockT 运行期间锁定炮台姿态（实验室：翻滚后 0.5 s）
    {
      const R = this._runner(s), dk = this.tr[T_DODGE] / this.dodgeDur;
      const lock = kid && !dance && this.dual && ((R ? (R.lockT || 0) > 0 || (!!R.dodge && dk > 0.55) : this.tr[T_DODGE] < this.dodgeDur + 0.5) || (dk > 0.55 && dk < 1));
      this.lockW = damp(this.lockW, lock ? 1 : 0, lock ? 18 : 7, dt);
    }
    const aiming = kid && !dance && this.weaponKind !== 'roller' && (!!s.firing || ch > 0.01 || this.lastShot < 0.5 || this.lastRelease < 0.35 || this.lockW > 0.5);
    this.wAim = damp(this.wAim, aiming ? 1 : 0, aiming ? 22 : 4.5, dt);
    const rolling = kid && !dance && !!s.rolling && this.weaponKind === 'roller' && this.tr[T_FLICK] > 0.6;
    this.wRoll = damp(this.wRoll, rolling ? 1 : 0, rolling ? 11 : 6, dt);
    this.wAir = damp(this.wAir, this.grounded ? 0 : 1, this.grounded ? 24 : 12, dt);
    this.wDance = damp(this.wDance, dance ? 1 : 0, 5, dt);
    this.charge = damp(this.charge, ch, 25, dt);
    this.fullT = ch >= 0.995 ? this.fullT + dt : 0;
    this.chargeFlash = Math.max(0, this.chargeFlash - dt * 3.5);
    this.wGlow = damp(this.wGlow, (s.special ?? 0) >= 0.999 ? 1 : 0, 6, dt);
    this.wLow = damp(this.wLow, s.lowInk ? 1 : 0, 8, dt);
    this.inkS = damp(this.inkS, clamp(s.ink ?? 1, 0, 1), 8, dt);
    let hp = s.hp; if (hp !== undefined && hp > 1.001) hp /= PLAYER.hp;
    this.wTired = damp(this.wTired, hp !== undefined ? sstep(0.45, 0.12, hp) : sstep(0.55, 0.9, this.hurt) * 0.6, 3, dt);
    this.wGoo = damp(this.wGoo, s.inEnemyInk && this.grounded && kid ? 1 : 0, 6, dt);
    this.hitAcc = Math.max(0, this.hitAcc - dt * 1.4);
    this.stepOfsX = damp(this.stepOfsX, 0, 2.2, dt); this.stepOfsZ = damp(this.stepOfsZ, 0, 2.2, dt);
    // 用力：冲刺时累积，静止时衰减（驱动呼吸频率/幅度）
    this.exert = clamp(this.exert + (this.gs > 3.5 ? dt * 0.12 : -dt * 0.06) + (this.tr[T_LAND] < dt * 1.5 ? 0.05 * this.landAmp : 0), 0, 1);
    this.brPh += dt * lerp(0.27, 0.72, Math.max(this.exert, this.wTired * 0.8));
    // 由平滑速度得出步态参数
    const v = this.moving ? Math.max(this.gv, 0.6) : this.gs;   // 步态参数跟随真实地面速度（无延迟）
    const rw = this.runW = sstep(1.7, 4.3, v);
    this.duty = lerp(0.62, 0.3, rw) + 0.06 * this.wGoo;
    const half = lerp(0.19, 0.265, sstep(0.4, 5, v)) * (1 - 0.18 * this.wGoo);
    this.cad = clamp(Math.max(v, 0.6) * this.duty / (2 * half), 1.1, 4.4) * (1 - 0.1 * this.wGoo);
    this.liftH = lerp(0.05, 0.2, sstep(1.2, 5.5, v)) * (1 + 0.9 * this.wGoo);
    this.gaitW = damp(this.gaitW, this.moving ? 1 : 0, this.moving ? 7 : 4.5, dt);
    // 横移时胯部朝移动方向扭转（双腿“斜向”跑），上半身反向旋转
    let tw = 0;
    if (this.moving) {
      tw = Math.atan2(this.mdx, Math.abs(this.mdz) + 0.3) * 0.78;
      if (this.mdz < -0.25) tw = -tw * 0.8;
      tw = clamp(tw, -0.8, 0.8) * sstep(0.5, 2.2, v);
    }
    this.hipTwist = damp(this.hipTwist, tw, 7, dt);
    // 姿态预设（站立时的脚部目标）：待机，或武器的瞄准 / 翻滚姿态
    const aimSt = Math.max(this.wAim, this.wRoll) * (1 - this.gaitW);
    const st = this.stance, A = H.stance, lk = this.lockW;
    for (let i = 0; i < 6; i++) st[i] = damp(st[i], lerp(STANCE_IDLE[i], lerp(A[i], STANCE_LOCK[i], lk), Math.max(aimSt, lk)), lk > 0.5 ? 16 : 9, dt);
    // 待机时钟（小动作 + 重心转移）
    const idleNow = kid && !dance && !this.moving && this.grounded && this.wAim < 0.05 && this.wRoll < 0.05 && this.tr[T_LAND] > 0.5 && this.tr[T_SPAWN] > 1.2;
    this.idleT = idleNow ? this.idleT + dt : 0;
    if (this.fidget >= 0) { this.fidgetT += dt; if (this.fidgetT > FIDGET_LEN[this.fidget] || !idleNow) { this.fidget = -1; this.nextFidget = 4 + this.rng() * 5; this.idleT = Math.min(this.idleT, 1.5); } }
    else if (idleNow && this.idleT > this.nextFidget) { this._startFidget(); }
    this.shiftT -= dt;
    if (this.shiftT <= 0) { this.shiftTgt = -this.shiftTgt; this.shiftT = 3.2 + this.rng() * 4; }
  }

  _startFidget() {
    let id = (this.rng() * FIDGETS.length) | 0;
    if (id === this.lastFidget) id = (id + 1 + ((this.rng() * 3) | 0)) % FIDGETS.length;
    // 每只手一把手枪：没有空手去推护目镜 / 敲墨罐
    if (this.dual && (FIDGETS[id] === 'goggles' || FIDGETS[id] === 'tank')) id = FIDGETS.indexOf(this.rng() < 0.5 ? 'twirl' : 'look');
    this.fidget = id; this.lastFidget = id; this.fidgetT = 0;
  }

  // 小孩 ⇄ 鱿鱼是一个连续的弹性手势（墨水飞溅本身由 FX 负责）：
  //   小孩 → 鱿鱼：小孩下沉（预备），摊平成一滩墨水而消失；鱿鱼从那
  //                滩墨水中升起，拉高超过静止高度后摇晃着停下。
  //   鱿鱼 → 小孩：鱿鱼下蹲，细长地向上窜出并炸开；小孩又高又细地弹出（就像从
  //                游泳时的墨水中升起），挤压落地后摇晃着静止。
  // 快速切换时从当前形态位置开始新手势，因此永不跳变。
  _updateFormScales(dt) {
    const toKid = this.form === 'kid', fromKid = this.formPrev === 'kid';
    const t = this.formT;
    let kU = toKid ? 1 : 0, kY = 1, kXZ = 1, sU = toKid ? 0 : 1, sY = 1, sXZ = 1, lift = 0;
    if (toKid && !fromKid && t < 0.45) {
      sU = t < 0.06 ? 1 : 1 - easeIn((t - 0.06) / 0.035);
      sY = kc(t, K_EM_ST, K_EM_SY); sXZ = kc(t, K_EM_ST, K_EM_SX);
      kU = t < 0.045 ? 0 : easeOut((t - 0.045) / 0.055);
      kY = kc(t, K_EM_KT, K_EM_KY); kXZ = kc(t, K_EM_KT, K_EM_KX);
      lift = (this.formPrev === 'swim' ? -0.3 : this.formPrev === 'climb' ? -0.05 : -0.12) * (1 - easeOut((t - 0.045) / 0.1));
    } else if (!toKid && fromKid && t < 0.45) {
      kY = kc(t, K_DV_KT, K_DV_KY); kXZ = kc(t, K_DV_KT, K_DV_KX);
      kU = t < 0.07 ? 1 : 1 - easeIn((t - 0.07) / 0.03);
      sU = t < 0.045 ? 0 : easeOut((t - 0.045) / 0.035);
      sY = kc(t, K_DV_ST, K_DV_SY); sXZ = kc(t, K_DV_ST, K_DV_SX);
    }
    this.kidScale = kU; this.sqScale = sU; this.kidSY = kY; this.kidSXZ = kXZ; this.sqSY = sY; this.sqSXZ = sXZ; this.kidLift = lift;
    this.kidPop = toKid ? kU : 0;
    this.kid.visible = kU > 0.001;
    this.squidRoot.visible = sU > 0.001;
  }

  /** 手势进行中到来的形态切换：在与当前屏幕形态匹配的时间点进入新时间线。 */
  _formEnter(newForm) {
    const wasKidT = this.formT, prev = this.form;
    this.formPrev = prev; this.form = newForm; this.formT = 0; this.tr[T_FORM] = 0;
    if (wasKidT < 0.1) {
      if (newForm === 'kid' && prev !== 'kid') this.formT = clamp(0.06 + 0.035 * (1 - this.sqScale), 0, 0.095) * (this.sqScale < 0.999 ? 1 : 0);
      else if (newForm !== 'kid' && prev === 'kid') this.formT = this.kidScale < 0.999 ? clamp(0.07 + 0.03 * (1 - this.kidScale), 0, 0.1) : 0;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 步进：世界锁定落脚点、相位驱动步态、稳定 / 追赶步
  // ---------------------------------------------------------------------------------------------
  _ground(x, z, n) {
    const ry = this.root.position.y;
    if (this.phys) {
      _gO.set(x, ry + 0.55, z);
      const h = this.phys.raycast(_gO, DOWN, 1.25, _gHit, false);
      if (h.hit && h.normal.y > 0.55) {
        const y = h.point.y;
        if (y > ry - 0.55 && y < ry + 0.52) { if (n) n.copy(h.normal); return y; }
      }
    }
    if (n) n.set(0, 1, 0);
    return ry;
  }

  /** 当前身体下方某只脚的理想站立落脚点（世界坐标）；返回脚的世界偏航角。 */
  _idealFoot(f, out) {
    const st = this.stance, R = this.root.position;
    const kx = (f.side > 0 ? st[0] : st[3]) + this.stepOfsX, kz = (f.side > 0 ? st[1] : st[4]) + this.stepOfsZ;
    const c = Math.cos(this.yaw), sn = Math.sin(this.yaw);
    out.x = R.x + kx * c + kz * sn; out.z = R.z - kx * sn + kz * c; out.y = R.y;
    return this.yaw + (f.side > 0 ? st[2] : st[5]);
  }

  /** 摆动脚在 tRem 秒后落地时的预测落点（世界坐标）。 */
  _gaitTarget(f, tRem, out) {
    const R = this.root.position;
    const stHalf = (this.duty / this.cad) * 0.5;
    const yawP = this.yaw + this.yawRate * Math.min(tRem, 0.25) * 0.8;
    const hy = yawP + this.hipTwist;
    const w = lerp(Math.abs(this.stance[f.side > 0 ? 0 : 3]), 0.068, this.runW) * f.side;
    const c = Math.cos(hy), sn = Math.sin(hy);
    const ta = Math.min(tRem, 0.15), ax = this.tread ? 0 : clamp(this.ra.x, -40, 40), az = this.tread ? 0 : clamp(this.ra.z, -40, 40);
    const px = R.x + this.gvx * tRem + 0.5 * ax * ta * ta, pz = R.z + this.gvz * tRem + 0.5 * az * ta * ta;
    let dx = this.gvx * stHalf + w * c, dz = this.gvz * stHalf - w * sn;
    const dl = Math.hypot(dx, dz), mx = 0.3;
    if (dl > mx) { dx *= mx / dl; dz *= mx / dl; }
    out.x = px + dx; out.z = pz + dz;
    out.y = this._ground(out.x, out.z, f.tn);
    // 脚朝向跟随胯部（行走时外八略微增大）
    return hy + f.side * lerp(0.1, 0.04, this.runW);
  }

  _liftOff(f, mode) {
    f.planted = false; f.sw = true; f.mode = mode; f.su = 0;
    f.from.copy(f.pw); f.fromYaw = f.yaw; f.to.copy(f.pw); f.toYaw = f.yaw;
    const fwd = clamp(this.mdz * Math.cos(this.hipTwist) + this.mdx * Math.sin(this.hipTwist), -1, 1);
    f.lift = this.liftH * (mode === M_CATCH ? 0.7 : 1);
    f.toe = lerp(0.3, 0.95, this.runW) * (fwd >= 0 ? fwd : fwd * 0.55);
    f.land = lerp(0.3, 0.1, this.runW) * (fwd >= 0 ? fwd : fwd * 0.6);
    f.dur = mode === M_CATCH ? 0.13 : (1 - this.duty) / this.cad;
  }

  _touchDown(f, loud) {
    f.pw.copy(f.to); f.n.copy(f.tn); f.yaw = f.toYaw;
    f.planted = true; f.sw = false; f.stU = 0; f.su = 0; f.stT = 0;
    // 非节拍落地（第一步、追赶）：将步态时钟重新同步到这只脚，使另一只脚按节奏跟上
    if (this.moving && f.mode === M_CATCH) {
      this.phase = -f.i * 0.5; f.inSt = true;
      const o = this.feet[1 - f.i]; o.inSt = 0.5 < this.duty;
    }
    this.settleCd = 0.045;
    if (this.onEvent && this.kidForm && this.visible && this.kidScale > 0.5) {
      this._fsPos.copy(f.pw); this._fsData.foot = f.name; this._fsData.speed = loud * Math.max(this.gv, 0.6);
      this.onEvent('footstep', this._fsData);
    }
  }

  _startSettle(f, err) {
    f.planted = false; f.sw = true; f.mode = M_SETTLE; f.su = 0;
    f.from.copy(f.pw); f.fromYaw = f.yaw;
    f.toYaw = this._idealFoot(f, f.to); f.to.y = this._ground(f.to.x, f.to.z, f.tn);
    f.dur = clamp(0.15 + err * 0.42, 0.15, 0.3);
    f.lift = clamp(0.028 + err * 0.22, 0.03, 0.085) + Math.max(0, f.to.y - f.from.y);
    f.toe = 0.25; f.land = 0.12;
  }

  _footErr(f) {
    const yawI = this._idealFoot(f, _v6);
    return Math.hypot(f.pw.x - _v6.x, f.pw.z - _v6.z) + 0.11 * Math.abs(wrapA(f.yaw - yawI));
  }

  _updateFeet(dt, s) {
    const F = this.feet, R = this.root.position;
    const plantOK = this.kidForm && this.grounded && !this.dance && this.tr[T_LEAP] > 1.9 && this.tr[T_SLAM] > 1.4 && this.tr[T_DODGE] > this.dodgeDur * 0.86;
    // 跑步机模式：地面（及其上所有着地物）在静止根节点下滑动
    if (this.tread) for (let i = 0; i < 2; i++) { const f = F[i]; f.pw.x -= this.tvx * dt; f.pw.z -= this.tvz * dt; f.from.x -= this.tvx * dt; f.from.z -= this.tvz * dt; f.disp.x -= this.tvx * dt; f.disp.z -= this.tvz * dt; }
    if (!plantOK) {
      this.moving = false; this.replant = true;
      for (let i = 0; i < 2; i++) F[i].sw = false;
      this.plantW = damp(this.plantW, 0, 30, dt);
      this._footPose(F[0]); this._footPose(F[1]);
      return;
    }
    this.plantW = damp(this.plantW, 1, 14, dt);
    if (this.replant || !this.feetValid) {
      for (let i = 0; i < 2; i++) {
        const f = F[i];
        let yaw;
        if (this.feetValid && f.dispOK) { f.pw.copy(f.disp); yaw = f.dispYaw; } else { yaw = this._idealFoot(f, f.pw); }
        f.pw.y = this._ground(f.pw.x, f.pw.z, f.n);
        f.yaw = yaw; f.planted = true; f.sw = false; f.su = 0; f.stU = 0.5; f.inSt = true;
      }
      if (!this.feetValid) this.plantW = 1;
      this.replant = false; this.feetValid = true; this.settleCd = 0.06; this.moving = false;
    }
    const was = this.moving;
    this.moving = was ? this.gv > 0.3 : this.gv > 0.62;
    if (this.moving) {
      if (!was) {
        // 起步：最“靠后”于移动方向的脚快速迈出短促的第一步，另一只脚负责蹬地
        // 蹬地；步态时钟重新同步到那次首次落地（见 _touchDown），随后蹬地脚再摆过
        const dx = this.gvx / (this.gv || 1), dz = this.gvz / (this.gv || 1);
        const bL = (F[0].pw.x - R.x) * dx + (F[0].pw.z - R.z) * dz, bR = (F[1].pw.x - R.x) * dx + (F[1].pw.z - R.z) * dz;
        const first = bL <= bR ? 0 : 1;
        this.phase = this.duty + 1e-3 - first * 0.5;
        if (!F[first].sw) { this._liftOff(F[first], M_CATCH); F[first].dur = 0.15; F[first].lift *= 0.8; }
        F[first].inSt = false; F[1 - first].inSt = frac(this.phase + (1 - first) * 0.5) < this.duty;
      }
      this.phase += this.cad * dt;
      for (let i = 0; i < 2; i++) {
        const f = F[i], o = F[1 - i];
        const p = frac(this.phase + i * 0.5);
        const inSt = p < this.duty;
        const wasSt = f.inSt; f.inSt = inSt;
        if (f.planted) {
          f.stU = inSt ? p / this.duty : 1;
          // 在支撑→摆动切换边沿抬起；当另一只脚承载身体而时钟宣告“摆动”时重新同步；
          // 当身体跑离这只脚时进行追赶
          const hx = f.pw.x - R.x, hz = f.pw.z - R.z;
          const far = hx * hx + hz * hz > 0.37 * 0.37;
          if (wasSt && !inSt) this._liftOff(f, M_GAIT);
          else if (!inSt && o.planted && f.stT > 0.06) { this._liftOff(f, M_CATCH); f.dur = clamp((1 - p) / this.cad, 0.09, 0.24); }
          else if (far) this._liftOff(f, M_CATCH);
          f.stT += dt;
        }
        if (f.sw) {
          if (f.mode === M_GAIT) {
            const u = inSt ? 1 : (p - this.duty) / (1 - this.duty);
            f.su = Math.max(f.su, Math.min(1, u));
            const tRem = inSt ? 0 : (1 - p) / this.cad;
            const yawT = this._gaitTarget(f, tRem, _v1);
            const k = f.su > 0.82 ? 1 : 1 - Math.exp(-dt * 28);
            f.to.lerp(_v1, k); f.toYaw = yawT;
            if (f.su >= 1) this._touchDown(f, 1);
          } else {
            f.su = Math.min(1, f.su + dt / f.dur);
            f.toYaw = this._gaitTarget(f, (1 - f.su) * f.dur, f.to);
            if (f.su >= 1) this._touchDown(f, 0.8);
          }
        }
      }
    } else {
      // 站立：把任何在途步伐落到站姿上，再稳定偏差最大的脚（停止、原地转身）
      let swinging = 0;
      for (let i = 0; i < 2; i++) {
        const f = F[i];
        if (!f.sw) continue;
        if (f.mode !== M_SETTLE) {
          const rem = clamp((1 - f.su) * (f.mode === M_GAIT ? (1 - this.duty) / Math.max(this.cad, 1.5) : f.dur), 0.09, 0.22);
          f.mode = M_SETTLE; f.dur = rem / Math.max(0.05, 1 - f.su);
          f.lift = Math.max(f.lift * 0.8, 0.04);
        }
        f.su = Math.min(1, f.su + dt / f.dur);
        f.toYaw = this._idealFoot(f, f.to); f.to.y = this._ground(f.to.x, f.to.z, f.tn);
        if (f.su >= 1) this._touchDown(f, 0.45); else swinging++;
      }
      this.settleCd -= dt;
      if (!swinging && this.settleCd <= 0) {
        const eL = this._footErr(F[0]), eR = this._footErr(F[1]);
        const b = eL >= eR ? 0 : 1, e = Math.max(eL, eR);
        if (e > 0.068) this._startSettle(F[b], e);
      }
    }
    this._footPose(F[0]); this._footPose(F[1]);
    // 着地脚相对身体的转动量（驱动原地转身时的胯部反向扭转）
    const tL = wrapA(F[0].cyaw - (this.yaw + this.stance[2])), tR = wrapA(F[1].cyaw - (this.yaw + this.stance[5]));
    this.footTwist = damp(this.footTwist, clamp((tL + tR) * 0.5, -1.2, 1.2), 20, dt);
  }

  /** 脚当前的世界接触点、偏航与俯仰（着地或摆动中）。 */
  _footPose(f) {
    if (f.planted || !f.sw) {
      f.cw.copy(f.pw); f.cyaw = f.yaw; f.cn.copy(f.n);
      if (this.moving) {
        const st = f.stU;
        f.pitch = -f.land * (1 - sstep(0, 0.28, st)) + f.toe * sstep(0.42, 1, st);
      } else {
        f.pitch = damp(f.pitch, 0, 12, 1 / 60);
      }
      return;
    }
    const u = f.su;
    const e = lerp(u, mj(u), 0.8);
    f.cw.x = lerp(f.from.x, f.to.x, e); f.cw.z = lerp(f.from.z, f.to.z, e);
    const rise = Math.max(0, f.to.y - f.from.y);
    const gy = lerp(f.from.y, f.to.y, sstep(0.15, 0.7, u));
    const peak = lerp(0.5, 0.4, this.runW);
    const lc = u < peak ? Math.sin((u / peak) * Math.PI * 0.5) : Math.cos(((u - peak) / (1 - peak)) * Math.PI * 0.5);
    f.cw.y = gy + (f.lift + rise * 0.6) * Math.pow(Math.max(0, lc), 1.15);
    f.cyaw = f.fromYaw + wrapA(f.toYaw - f.fromYaw) * e;
    f.cn.copy(f.n).lerp(f.tn, e);
    f.pitch = f.toe * (1 - sstep(0, 0.5, u)) - f.land * sstep(0.55, 0.96, u) + 0.12 * Math.sin(Math.PI * u) * this.runW;
  }

  // ---------------------------------------------------------------------------------------------
  // 姿态构建（玩法层 → P）
  // ---------------------------------------------------------------------------------------------
  _buildPose(dt, s) {
    const P = this.P, sp = this.sp, H = this.hold, tr = this.tr;
    const t = this.t;
    poseNeutral(P);
    const gw = this.gaitW, v = this.gs, rw = this.runW * gw;
    const ph = this.phase, duty = this.duty;
    const pL = frac(ph);
    const air = this.wAir;
    const idleW = (1 - gw) * (1 - air);

    // ---------------- 预备姿态（待机）：膝盖微屈，骨盆前倾，挺胸略带自信，手臂自然下垂
    // 松弛且肘部弯曲——像蓄势待发的小运动员，而不是假人
    const rdy = idleW * (1 - 0.35 * this.wTired);
    P[HIPS_P + 1] -= 0.036 * idleW;
    P[HIPS] += 0.07 * rdy; P[SPINE] -= 0.03 * rdy; P[CHEST] -= 0.012 * rdy; P[NECK] -= 0.02 * rdy;
    P[UARML] -= 0.1 * rdy; P[UARML + 2] += 0.07 * rdy; P[FARML] -= 0.32 * rdy; P[HANDL + 2] -= 0.12 * rdy;
    P[CLAVL + 2] -= 0.02 * rdy; P[CLAVR + 2] += 0.02 * rdy;

    // ---------------- 呼吸 + 重心转移（对立式平衡）+ 微幅摇摆（待机）
    const brA = lerp(1, 2.3, Math.max(this.exert, this.wTired));
    const br = Math.sin(TAU * this.brPh);
    P[CHEST] -= 0.03 * br * brA; P[SPINE] -= 0.01 * br * brA;
    P[CLAVL + 2] += 0.028 * br * brA; P[CLAVR + 2] -= 0.028 * br * brA;
    P[HIPS_P + 1] -= 0.003 * br * brA * idleW;
    P[HEAD] += 0.014 * br * brA;
    const shift = spr(sp, S_SHIFT, this.shiftTgt * idleW * (1 - this.wAim * 0.8) * (1 - this.wTired * 0.3), 0.7, 0.85, dt);
    // 重心压在一腿：骨盆滑到该腿上方、同侧胯抬起，肩膀向反方向倾斜，头部随之侧倾
    P[HIPS_P] += 0.03 * shift; P[HIPS + 2] += 0.08 * shift; P[SPINE + 2] -= 0.05 * shift; P[CHEST + 2] -= 0.035 * shift;
    P[HIPS + 1] += 0.04 * shift; P[CHEST + 1] -= 0.025 * shift; P[HEAD + 2] += 0.035 * shift;
    P[HIPS_P + 1] -= 0.008 * Math.abs(shift);
    this.shiftS = shift;
    const ms = idleW * (1 - this.wAim);
    P[HIPS + 1] += 0.018 * Math.sin(t * 0.41 + 1.3) * ms; P[SPINE + 2] += 0.012 * Math.sin(t * 0.53) * ms; P[CHEST + 1] += 0.02 * Math.sin(t * 0.29 + 2) * ms;
    // 原地转身时胯部跟随着地脚；胸部保持朝向瞄准方向
    const ft = this.footTwist * (1 - gw);
    P[HIPS + 1] += ft * 0.55; P[SPINE + 1] -= ft * 0.3; P[CHEST + 1] -= ft * 0.25;

    // ---------------- 移动
    if (gw > 0.001) {
      const bk = sstep(0.1, -0.7, this.mdz), rn = this.runW;
      const yawOsc = -lerp(0.11, 0.2, rn) * Math.cos(TAU * pL) * gw * (1 - bk * 0.5);
      const rollOsc = lerp(0.06, 0.075, rn) * Math.cos(TAU * (pL - duty * 0.5)) * gw;
      const swayX = lerp(0.022, 0.013, rn) * Math.cos(TAU * (pL - duty * 0.5 - 0.06)) * gw;
      // 垂直方向：跑步在每个支撑相压缩（进入约 45 % 时最低）并在腾空中浮起；步行则
      // 跨过支撑腿（支撑中期最高）
      const c2 = Math.cos(TAU * 2 * (ph - duty * 0.45));
      const bob = lerp(0.014, -0.036, rn) * c2 * gw * sstep(0.3, 2.0, v);
      P[HIPS_P + 1] += gw * lerp(-0.024, -0.064, rn) * (1 + 0.5 * this.wGoo) + bob;
      P[HIPS_P] += swayX;
      P[HIPS + 1] += this.hipTwist + yawOsc;
      P[HIPS + 2] += rollOsc;
      P[SPINE + 1] -= this.hipTwist * 0.45 + yawOsc * 0.65;
      P[CHEST + 1] -= this.hipTwist * 0.55 + yawOsc * 0.8;
      P[SPINE + 2] -= rollOsc * 0.6; P[CHEST + 2] -= rollOsc * 0.35;
      // 跑步体态：真正前倾进入步伐（瞄准时更小，后退时向后）；在胶状墨水中涉行则
      // 身体前弓。稳定的头部保持水平，因此前倾读作冲劲，而不是要摔倒。
      const lean = gw * (lerp(0.05, 0.3, rn) * (1 - bk * 1.3) * (1 - 0.55 * this.wAim) + 0.14 * this.wGoo);
      P[HIPS] += lean * 0.3; P[SPINE] += lean * 0.45; P[CHEST] += lean * 0.25;
      // 横移时朝移动方向倾斜（侧向碎步跑会侧倾，不会笔直站立）
      const lat = clamp(this.kgx / 6, -1, 1) * gw * (1 - 0.3 * this.wGoo);
      P[SPINE + 2] -= 0.07 * lat; P[CHEST + 2] -= 0.04 * lat; P[HIPS + 2] -= 0.03 * lat;
      // 每次落脚：压缩时轻微挤压，腾空时拉伸；一次点头，主要由稳定的
      // 头部吸收掉
      const sq2 = 0.024 * c2 * rn * gw;
      P[SQY] *= 1 - sq2; P[SQXZ] *= 1 + sq2 * 0.45;
      P[HEAD] -= 0.03 * c2 * rn * gw; P[NECK] += 0.02 * c2 * rn * gw;
    }

    // ---------------- 倾斜弹簧：加速、刹车、转向侧倾
    {
      const af = clamp(this.kaz, -48, 48), al = clamp(this.kax, -48, 48);
      const g = 1 - air * 0.75;
      const lp = spr(sp, S_LEANP, clamp(af * 0.0075, -0.36, 0.3) * g, 2.2, 0.4, dt);
      const lr = spr(sp, S_LEANR, clamp(-al * 0.0068, -0.34, 0.34) * g, 2.0, 0.48, dt);
      P[HIPS] += lp * 0.3; P[SPINE] += lp * 0.42; P[CHEST] += lp * 0.28;
      P[HIPS + 2] += lr * 0.4; P[SPINE + 2] += lr * 0.35; P[CHEST + 2] += lr * 0.25;
      // 动量：爆发起步时身体滞后于根节点，刹车时又冲过根节点，然后弹回
      const lagZ = spr(sp, S_LAGZ, clamp(-this.kaz * 0.0012, -0.055, 0.07) * g, 2.3, 0.6, dt);
      const lagX = spr(sp, S_LAGX, clamp(-this.kax * 0.0012, -0.05, 0.05) * g, 2.3, 0.6, dt);
      P[HIPS_P + 2] += lagZ; P[HIPS_P] += lagX;
      P[HIPS_P + 1] -= Math.abs(lp) * 0.06 + Math.abs(lr) * 0.03;
      // 从奔跑急刹：滑行下蹲 + 双臂向前甩（身体由倾斜弹簧处理）
      if (this.kaz < -26 && this.gs > 3 && tr[T_BRAKE] > 0.5) { tr[T_BRAKE] = 0; sp[S_PELY + 1] -= 0.55; sp[S_ARML + 1] -= 5; sp[S_ARMR + 1] -= 1.5; this._hairKick(0, 0, 3); sp[S_TANKZ + 1] += 1.8; }
    }

    // ---------------- 弹簧：骨盆下沉、挤压、受击反应、踉跄
    const pelY = spr(sp, S_PELY, 0, 3.4, 0.42, dt);
    P[HIPS_P + 1] += clamp(pelY, -0.2, 0.08);
    const sq = spr(sp, S_SQ, 0, 4.8, 0.34, dt);
    P[SQY] *= 1 + clamp(sq, -0.22, 0.16); P[SQXZ] *= 1 - clamp(sq, -0.22, 0.16) * 0.5;
    const hp = spr(sp, S_HITP, 0, 3.4, 0.38, dt), hrl = spr(sp, S_HITR, 0, 3.4, 0.38, dt), hy = spr(sp, S_HITY, 0, 3.4, 0.42, dt);
    P[SPINE] += hp * 0.5; P[CHEST] += hp * 0.6; P[HIPS] += hp * 0.2;
    P[SPINE + 2] += hrl * 0.5; P[CHEST + 2] += hrl * 0.5;
    P[SPINE + 1] += hy * 0.5; P[CHEST + 1] += hy * 0.6;
    P[HIPS_P + 2] += hp * 0.04 + spr(sp, S_STAG, 0, 2.2, 0.5, dt) * 0.05;
    const clv = spr(sp, S_CLAV, 0, 3.5, 0.45, dt);
    P[CLAVL + 2] += clv * 0.12; P[CLAVR + 2] -= clv * 0.12; P[UARML + 2] -= clv * 0.08; P[UARMR + 2] += clv * 0.08;
    P[HIPS_P + 1] -= Math.abs(hp) * 0.08;

    // ---------------- 疲惫 / 胶状姿态
    if (this.wTired > 0.01) { const w = this.wTired; P[SPINE] += 0.1 * w; P[CHEST] += 0.08 * w; P[NECK] += 0.05 * w; P[HIPS_P + 1] -= 0.02 * w; P[CLAVL + 2] -= 0.05 * w; P[CLAVR + 2] += 0.05 * w; }

    // ---------------- 手臂：带随动的步态摆动（弹簧）。跑者手臂：肘部弯曲近 90°，拳头
    // 向前内侧摆至下巴高度，再向后外侧摆过胯部；步行则只是松散摆动。
    {
      const two = this.wTwo, rn = this.runW;
      const armA = gw * lerp(0.3, 0.95, rn) * (1 - 0.35 * this.wGoo);
      const tgt = armA * Math.cos(TAU * (pL - 0.03));
      const aL = spr(sp, S_ARML, tgt, lerp(3.2, 4.8, rn), 0.5, dt);
      const aR = spr(sp, S_ARMR, -tgt, lerp(3.2, 4.8, rn), 0.5, dt);
      const fw = 1 - two;
      P[UARML] += aL * fw; P[UARMR] += aR;
      P[FARML] -= (gw * lerp(0.3, 1.45, rn) + 0.4 * Math.max(0, -aL) * rn) * fw;
      P[UARML + 2] += (0.05 + 0.13 * rw + 0.08 * Math.max(0, aL) * rn + 0.35 * this.wGoo * gw) * fw;
      P[UARML + 1] += 0.18 * Math.max(0, -aL) * rn * fw;                 // 前摆时略微内收交叉
      P[CLAVL + 1] += 0.09 * aL * fw; P[CLAVR + 1] -= 0.07 * aR;
      P[CLAVL] -= 0.05 * Math.max(0, -aL) * rn * fw;                     // 前摆泵动时肩膀抬起
      P[HANDL] -= 0.15 * rw * fw;
      P[HANDPL] = 1 - 0.45 * rw;
      this.armR = aR; this.armL = aL;
    }

    // ---------------- 空中
    if (air > 0.001) this._poseAir(P, dt, air);

    // ---------------- 持枪 + 瞄准
    this._poseWeapon(dt, s);

    // ---------------- 单次动作
    if (tr[T_FLICK] < 0.7 && this.weaponKind === 'roller') this._poseFlick(P, tr[T_FLICK]);
    if (this.wSub > 0.001 && tr[T_THROW] > 0.05) this._poseSubAim(P, this.wSub);
    if (tr[T_THROW] < 0.62) this._poseThrow(P, tr[T_THROW]);
    if (tr[T_SPAWN] < 1.4) this._poseSpawn(P, tr[T_SPAWN]);
    if (tr[T_LEAP] < 1.9) this._poseLeap(P, tr[T_LEAP]);
    if (tr[T_SLAM] < 1.4) this._poseSlam(P, tr[T_SLAM]);
    if (this.fidget >= 0) this._poseFidget(P, this.fidget, this.fidgetT);
    if (tr[T_LAND] < 0.8 && this.landAmp > 0.3 && this.kidForm && this.grounded && tr[T_SPAWN] > 1.4) this._poseLand(P, tr[T_LAND]);
    if (this.formT < 0.5) this._poseForm(P);
    if (tr[T_ADMIRE] < 1.6 || tr[T_FLIP] < 1.0 || tr[T_WINK] < 0.8) this._poseLocker(P);
    if (tr[T_SLOSH] < 0.66 && this.hold.fire === 'slosh') this._poseSlosh(P, tr[T_SLOSH]);
    if (tr[T_DODGE] < this.dodgeDur + 0.3) this._poseDodge(P, tr[T_DODGE]);
    else { this.tumble = 0; this.tumbleDrop = 0; }

    // ---------------- 头部朝向 + 面部
    this._poseLook(dt, s);
    this._poseFace(dt, s);

    // ---------------- 舞蹈（覆盖一切，带混合）
    if (this.wDance > 0.001 || this.dance) {
      const D = this.PD;
      if (this.dance) {
        poseNeutral(D); this._poseDance(D, this.dance, this.danceT + this.danceOfs, dt);
        if (this.danceFade < 1 && this.prevDance) {
          const X = this.PY; poseNeutral(X); this._poseDance(X, this.prevDance, this.prevDanceT + this.danceOfs, 0);
          poseLerp(D, X, D, ease(this.danceFade));
        }
        this.lastDance = this.dance;
      } else if (this.lastDance) { poseNeutral(D); this._poseDance(D, this.lastDance, this.danceT + this.danceOfs, dt); }
      poseLerp(P, P, D, ease(this.wDance));
    }
  }

  // 空中：蹬地伸展 → 上升时收膝（助跑跳是跳跃：摆动腿膝盖上提，蹬地
  // 腿拖后）→ 漂浮顶点 → 下落时双腿穿过并伸向地面（手臂上举保持平衡，
  // 长距离下落时风车式摆动）。起跳速度与领先腿由 trigger('jump') 捕获。
  _poseAir(P, dt, air) {
    const X = this.PX; X.set(P);
    const vy = this.vyS, jt = this.tr[T_JUMP];
    const up = sstep(-1.5, 4, vy);                                  // 1 上升 … 0 下落
    const launch = jt < 0.3 ? 1 - sstep(0.03, 0.2, jt) : 0;        // 双腿仍因蹬地而伸展
    const apex = 1 - sstep(0.6, 3.2, Math.abs(vy));                 // 顶点滞空
    const reach = (1 - up) * sstep(0.95, 0.15, this.gnd);            // 地面逼近：双腿伸展，膝盖放松
    const fallLong = sstep(0.4, 1.0, this.airT) * (1 - up) * (1 - reach);
    const lp = jt < 1.2 ? this.jumpRun : 0;                           // 助跑跳 vs 原地跳
    const ld = this.jumpLead === 1 ? -1 : 1;                          // 领先腿侧：+1 左，−1 右
    // 原地跳：双膝一起上收，然后向下伸展并略微分开
    const tk = (1 - launch) * Math.max(apex, up * 0.85) * (1 - reach);
    setE(X, FOOTL, 0.1, lerp(0.16, 0.34, tk), lerp(0.0, 0.07, tk)); setE(X, FOOTLR, lerp(0.15, 0.55, tk), 0.16, 0);
    setE(X, FOOTR, -0.1, lerp(0.16, 0.31, tk), lerp(-0.03, 0.04, tk)); setE(X, FOOTRR, lerp(0.25, 0.6, tk), -0.16, 0);
    // 助跑跳：领先膝向前上方驱动，后腿向后拉伸、脚尖绷直；下落途中
    // 双腿交替（交错）
    if (lp > 0.001) {
      const pass = sstep(0.1, -3.5, vy);                            // 上升途中为 0 … 下落为 1：双腿互换
      const lf = ld > 0 ? FOOTL : FOOTR, lr = ld > 0 ? FOOTLR : FOOTRR, tf = ld > 0 ? FOOTR : FOOTL, tr2 = ld > 0 ? FOOTRR : FOOTLR;
      const w = lp * (1 - reach * 0.7);
      lerpE(X, lf, 0.09 * ld, lerp(0.36, 0.16, pass), lerp(0.2, -0.12, pass), w); lerpE(X, lr, lerp(0.25, 0.9, pass), 0.12 * ld, 0, w);
      lerpE(X, tf, -0.09 * ld, lerp(0.15, 0.33, pass), lerp(-0.27, 0.14, pass), w); lerpE(X, tr2, lerp(1.15, 0.3, pass), -0.12 * ld, 0, w);
      X[HIPS + 1] += 0.12 * ld * (1 - 2 * pass) * w; X[CHEST + 1] -= 0.1 * ld * (1 - 2 * pass) * w;
    }
    // 蹬地：双腿伸直，脚尖绷直（身体已离地，双脚拖后）
    lerpE(X, FOOTL, 0.09, 0.07, -0.06 - 0.06 * lp, launch); lerpE(X, FOOTLR, 1.0, 0.08, 0, launch);
    lerpE(X, FOOTR, -0.09, 0.09, -0.1 - 0.06 * lp, launch); lerpE(X, FOOTRR, 1.1, -0.08, 0, launch);
    // 落地伸展：双腿伸直并在身体下方略微分开，双脚放平，准备缓冲
    lerpE(X, FOOTL, 0.11, 0.1, 0.07, reach); lerpE(X, FOOTLR, -0.08, 0.14, 0, reach);
    lerpE(X, FOOTR, -0.11, 0.12, -0.03, reach); lerpE(X, FOOTRR, 0.05, -0.14, 0, reach);
    X[WPL] = 0; X[WPR] = 0;
    X[KNEEL] = 0.12; X[KNEER] = -0.12;
    X[HIPS_P + 1] = -0.03 + 0.03 * up - 0.02 * tk - 0.03 * reach;
    X[HIPS] += 0.1 * tk - 0.06 * launch; X[SPINE] += 0.12 * tk - 0.1 * launch + 0.04 * reach; X[CHEST] += 0.05 * tk - 0.05 * launch;
    X[HLP] += -0.1 * launch + 0.12 * reach + 0.05 * tk;
    // 空手：蹬地时上甩，顶点时张开，下落时上举外展保持平衡，长距离下落
    // 时风车式摆动；持武器的手臂跟随其锚点（IK），但携带姿态略微抬起
    const wm = Math.sin(this.t * 10) * 0.5 * fallLong;
    X[UARML] = lerp(lerp(-1.0, -0.5, up), -2.3, launch) + wm; X[UARML + 2] = lerp(lerp(1.25, 0.95, up), 0.4, launch) + 0.2 * apex; X[FARML] = lerp(-0.7, -0.45, up) - 0.4 * launch;
    X[UARMR] = lerp(lerp(-0.8, -0.35, up), -1.9, launch) - wm; X[UARMR + 2] = -lerp(lerp(1.15, 0.75, up), 0.3, launch); X[FARMR] = lerp(-0.6, -0.4, up);
    X[CLAVL + 2] += 0.1 * (1 - up) + 0.06 * launch; X[CLAVR + 2] -= 0.1 * (1 - up);
    X[ANC + 1] += 0.03 * (1 - this.wAim) * (apex + launch); X[ANCR] -= 0.2 * (1 - this.wAim) * launch;
    X[HANDPL] = 1.4 + 0.5 * (1 - up) + 0.1 * fallLong; X[EARS] += 0.7 * fallLong - 0.4 * launch + 0.4 * apex;
    X[SQY] *= 1 + 0.09 * launch + 0.035 * sstep(-4, -12, vy) - 0.02 * apex; X[SQXZ] *= 1 - 0.045 * launch;
    X[MOPEN] = Math.max(X[MOPEN], 0.25 * apex + 0.45 * fallLong); X[MCURVE] += 0.25 * apex - 0.8 * fallLong;
    X[EYE] += 0.12 * apex + 0.15 * fallLong; X[BROWY] += 0.3 * apex + 0.6 * fallLong;
    X[LOOKY] -= 0.15 * reach;
    poseLerp(P, P, X, air);
  }

  // 武器锚点（静止躯干的小孩空间）按携带 / 瞄准 / 翻滚 + 跟随权重、站姿偏航、后坐、蓄力混合。
  // 种类是数据（HOLD）：双持把锚点镜像到左拳；lock / spin / slosh 是通用层。
  _poseWeapon(dt, s) {
    const P = this.P, H = this.hold, sp = this.sp, t = this.t;
    const aimP = clamp(s.aimPitch ?? 0, -1.0, 1.15);
    const aimPose = clamp(aimP, -0.8, 1.0);
    const wAim = this.wAim, wRoll = this.wRoll, gw = this.gaitW;
    const dual = this.dual;
    this.aimP = aimP;
    // 携带（单手携带随手臂略微摆动；双持携带时每把手枪随各自手臂摆动）
    const c = H.carry;
    const one = 1 - H.twoCarry;
    const swR = clamp(this.armR || 0, -0.45, 0.45) * one, swL = dual ? clamp(this.armL || 0, -0.45, 0.45) : 0;
    const swA = dual ? 0 : swR;
    setE(P, ANC, c.p[0], c.p[1] + 0.012 * Math.sin(TAU * 2 * this.phase) * gw, c.p[2] - swA * 0.1);
    setE(P, ANCR, c.r[0] + swA * 0.55, c.r[1], c.r[2]);
    // 奔跑携带：武器抬起并前送待命（HOLD.run，或把携带姿态抬向水平）
    const rk = gw * this.runW;
    if (rk > 0.001) {
      if (H.run) { lerpE(P, ANC, H.run.p[0], H.run.p[1] + 0.012 * Math.sin(TAU * 2 * this.phase), H.run.p[2] - swA * 0.08, rk); lerpE(P, ANCR, H.run.r[0] + swA * 0.4, H.run.r[1], H.run.r[2], rk); }
      else { P[ANC + 1] += 0.025 * rk; P[ANC + 2] += 0.04 * rk; P[ANCR] -= 0.18 * rk; }
    }
    // 瞄准：绕瞄准支点随相机俯仰旋转（双枪翻滚后的锁定是更低更宽的变体）
    if (wAim > 0.001) {
      const a = H.aim, lk = H.lock ? this.lockW : 0;
      const ax = lerp(a.p[0], lk ? H.lock.p[0] : 0, lk), ay = lerp(a.p[1], lk ? H.lock.p[1] : 0, lk), az = lerp(a.p[2], lk ? H.lock.p[2] : 0, lk);
      _v1.set(ax, ay, az).applyAxisAngle(XAX, -aimPose).add(AIM_PIVOT);
      lerpE(P, ANC, _v1.x, _v1.y, _v1.z, wAim);
      lerpE(P, ANCR, a.r[0] - aimP, lerp(a.r[1], lk ? H.lock.r[1] : 0, lk), lerp(a.r[2], lk ? H.lock.r[2] : 0, lk), wAim);
      lerpE(P, POLER, H.poleR[0], H.poleR[1], H.poleR[2], wAim);
      lerpE(P, POLEL, H.poleL[0], H.poleL[1], H.poleL[2], wAim);
      P[AFOLR] = lerp(P[AFOLR], 0, wAim);
      // 瞄准站姿：胯部随脚转动，胸部转回目标，脊柱随瞄准俯仰
      const st = wAim * (1 - 0.6 * gw);
      P[HIPS + 1] += H.hip * st; P[SPINE + 1] -= H.hip * 0.35 * st; P[CHEST + 1] += (H.chest - H.hip * 0.65) * st;
      P[SPINE] -= aimPose * 0.1 * wAim; P[CHEST] -= aimPose * 0.18 * wAim;
      P[HIPS_P + 1] -= H.crouch * st;
      P[NECK] -= aimP * 0.08 * wAim;
      // 蓄能枪：蓄力呼吸——随蓄力增加摇摆收窄，满蓄力时颤抖，脸颊贴镜
      if (this.weaponKind === 'charger') {
        const ch = this.charge;
        const bw = (1 - ch) * 0.012 * wAim;
        P[ANC + 1] += Math.sin(TAU * this.brPh) * bw; P[ANC] += Math.sin(TAU * this.brPh * 0.5 + 1) * bw * 0.6;
        const tremble = ch >= 0.99 ? 0.0025 * Math.sin(t * 71) + 0.0018 * Math.sin(t * 53 + 1) : 0;
        P[ANC + 1] += tremble; P[ANCR] += tremble * 3;
        P[HEAD + 2] -= 0.12 * ch * wAim; P[NECK + 2] -= 0.05 * ch * wAim; P[HLY] -= 0.05 * ch * wAim;
        P[HIPS_P + 1] -= 0.02 * ch * wAim; P[CHEST] += 0.04 * ch * wAim;
      }
      // 双枪锁定（翻滚后）：固定炮台——宽而低的站姿，双臂锁定向前，无携带摆动
      if (lk > 0.001) {
        P[HIPS_P + 1] -= 0.05 * lk; P[HIPS] += 0.1 * lk; P[SPINE] += 0.04 * lk; P[CHEST] -= 0.02 * lk;
        P[HLP] += 0.04 * lk; P[KNEEL] += 0.12 * lk; P[KNEER] -= 0.12 * lk;
        P[CLAVL + 1] -= 0.08 * lk; P[CLAVR + 1] += 0.08 * lk;
      }
    }
    // 旋转枪：旋转蓄力时后仰压到后脚，枪口由低抬至水平（满
    // 蓄力时颤抖）；喷射时小孩前倾抵抗持续后推（15 Hz 的脉冲由后坐弹簧承载）
    if (H.fire === 'spin') {
      const R = this._runner(s);
      const charging = R ? !!R.charging : !!s.firing && (s.charge ?? 0) > 0.001 && !this._labStream;
      const streaming = R ? !!R.streaming : !!this._labStream;
      const chg = R ? clamp(R.charge || 0, 0, 1) : clamp(s.charge ?? 0, 0, 1);
      this.spinW = damp(this.spinW, charging ? 1 : 0, charging ? 12 : 7, dt);
      this.streamW = damp(this.streamW, streaming ? 1 : 0, streaming ? 16 : 5, dt);
      const cw = this.spinW * wAim, sw2 = this.streamW * wAim;
      if (cw > 0.001) {
        P[ANCR] += 0.42 * (1 - ease(chg)) * cw;                                  // 蓄力时枪口由低 → 水平
        P[ANC + 1] -= 0.03 * (1 - chg) * cw; P[ANC + 2] -= 0.02 * cw;
        P[SPINE] -= 0.07 * cw; P[CHEST] -= 0.05 * cw; P[HIPS_P + 2] -= 0.025 * cw; P[HIPS_P] -= 0.012 * cw;
        P[HIPS_P + 1] -= 0.012 * cw; P[HLP] += 0.03 * cw;
        const full = sstep(0.9, 1, chg) * cw;
        if (full > 0.001) {
          const tr1 = 0.0035 * Math.sin(t * 67) + 0.0024 * Math.sin(t * 91 + 1.7), tr2 = 0.0028 * Math.sin(t * 59 + 0.6);
          P[ANC + 1] += tr1 * full; P[ANC] += tr2 * full; P[ANCR] += tr1 * 3 * full; P[CHEST + 2] += tr2 * 2 * full;
        }
        this._effort = Math.max(this._effort || 0, 0.35 + 0.5 * chg * cw);
      }
      if (sw2 > 0.001) {
        P[SPINE] += 0.075 * sw2; P[CHEST] += 0.045 * sw2; P[HIPS_P + 2] -= 0.018 * sw2; P[HIPS_P + 1] -= 0.018 * sw2;
        P[ANC + 2] -= 0.012 * sw2; P[NECK] += 0.02 * sw2; P[KNEEL] += 0.08 * sw2; P[KNEER] -= 0.08 * sw2;
        const bf = R ? clamp(R.burstFrac ?? 1, 0, 1) : 1;
        P[ANCR] += (0.008 * Math.sin(t * 5.3) + 0.004 * Math.sin(t * 11.1)) * sw2 * bf;   // 对抗喷射后推力
        this._effort = Math.max(this._effort || 0, 0.7 * sw2);
      }
    }
    // 滚筒推进：双臂伸展，身体压向把手，滚筒压向地面
    if (wRoll > 0.001 && H.roll) {
      const a = H.roll;
      lerpE(P, ANC, a.p[0], a.p[1], a.p[2], wRoll);
      lerpE(P, ANCR, a.r[0], a.r[1], a.r[2], wRoll);
      P[AFOLT] = lerp(P[AFOLT], 0.45, wRoll); P[AFOLR] = lerp(P[AFOLR], 0.15, wRoll);
      P[SPINE] += 0.17 * wRoll; P[CHEST] += 0.1 * wRoll; P[HIPS] += 0.08 * wRoll;
      P[HIPS_P + 1] -= H.crouch * wRoll; P[HIPS_P + 2] -= 0.02 * wRoll;
      P[HLP] += 0.05 * wRoll;
      lerpE(P, POLER, -0.7, -0.35, -0.7, wRoll); lerpE(P, POLEL, 0.7, -0.35, -0.7, wRoll);
      P[HIPS + 1] += H.hip * wRoll * (1 - gw);
    }
    // 双手持一把武器（前握把 IK）——双持从不是“双手”：每只拳头握自己的手枪
    this.wTwo = dual ? 0 : Math.max(lerp(H.twoCarry, H.twoAim, wAim), H.roll ? 1 : 0);
    P[IKL] = dual ? 1 : this.wTwo;
    P[CLAVL + 1] -= 0.28 * this.wTwo; P[CLAVR + 1] += 0.1 * this.wTwo; P[CLAVL + 2] += 0.04 * this.wTwo;
    // 支撑手够不到前握把时（陡角瞄准、长枪）：前伸肩部并把胸部转向
    // 枪，直到够到（基于上一帧的 IK 误差积分——握持处永不明显分离）
    const le = this.ikErrPre * (this.wTwo > 0.5 ? 1 : 0);
    this.lReach = clamp(this.lReach + (le > 0.004 ? le * 30 : -0.5) * dt, 0, 0.55);
    P[CLAVL + 1] -= this.lReach; P[CHEST + 1] -= this.lReach * 0.35; P[CLAVL] -= this.lReach * 0.3;
    if (this.wTwo > 0) P[UARML] *= 1 - this.wTwo;
    // 持续射击：身体压向枪，膝盖放松，缓慢对抗枪口的游走；松手时小幅下沉 +
    // 稳定（随动）。爆破枪：拉动枪泵时枪口下压并把胸部转向前拉方向。
    {
      const kind = this.weaponKind, br = H.rc.brace || 0;
      const want = br > 0 && s.firing && this.lastShot < 0.22 && kind !== 'roller' ? 1 : 0;
      if (!want && this._fireWant) sp[S_RCP + 1] -= 1.1 * br * this.fireHold;
      this._fireWant = want;
      this.fireHold = damp(this.fireHold || 0, want, want ? 9 : 4, dt);
      const fh = this.fireHold * wAim * br;
      if (fh > 0.001) {
        P[CHEST] += 0.055 * fh; P[SPINE] += 0.02 * fh; P[HIPS_P + 1] -= 0.012 * fh; P[NECK] += 0.02 * fh;
        P[ANCR] += (0.012 * Math.sin(t * 4.1 + 1) + 0.006 * Math.sin(t * 9.7)) * fh; P[ANCR + 1] += 0.01 * Math.sin(t * 3.3) * fh;
        P[ANC + 2] -= 0.012 * fh;
      }
      const pk = this.weapon && this.weapon.pump ? this.weapon.pump : 0;
      if (pk) { P[ANCR] += 0.06 * pk; P[CHEST + 1] += 0.05 * pk * wAim; P[SPINE + 1] += 0.02 * pk * wAim; P[ANC + 2] -= 0.01 * pk; }
    }
    // 双持：左手手枪的锚点是右锚点沿小孩身体中线镜像（+ 自己的手臂摆动）
    if (dual) {
      P[ANL] = -P[ANC]; P[ANL + 1] = P[ANC + 1]; P[ANL + 2] = P[ANC + 2];
      P[ANLR] = P[ANCR]; P[ANLR + 1] = -P[ANCR + 1]; P[ANLR + 2] = -P[ANCR + 2];
      const cw = 1 - wAim;
      P[ANC + 2] -= swR * 0.1 * cw; P[ANCR] += swR * 0.55 * cw;
      P[ANL + 2] -= swL * 0.1 * cw; P[ANLR] += swL * 0.55 * cw;
    }
    // 后坐力弹簧（冲量来自 trigger('shoot' / 'charge_release')；双持：每手一组）
    const rc = H.rc;
    const rp = sprA(sp, S_RCP, 0, rc.hz, rc.z, dt), rz = sprA(sp, S_RCZ, 0, rc.hz, rc.z, dt);
    sprA(sp, S_RCY, 0, rc.hz * 1.3, 0.5, dt); sprA(sp, S_RCR, 0, rc.hz * 1.3, 0.5, dt);
    P[CHEST] -= rp * rc.torso; P[SPINE] -= rp * rc.torso * 0.4; P[HEAD] -= rp * rc.head;
    P[HIPS_P + 2] -= rz * 0.35; P[HIPS_P + 1] -= Math.abs(rz) * rc.crouch * 8;
    P[CLAVR + 1] -= rz * 1.5;
    this.rcP = rp; this.rcZ = rz;
    if (dual) {
      const rp2 = sprA(sp, S_RCP2, 0, rc.hz, rc.z, dt), rz2 = sprA(sp, S_RCZ2, 0, rc.hz, rc.z, dt);
      sprA(sp, S_RCY2, 0, rc.hz * 1.3, 0.5, dt);
      P[CHEST] -= rp2 * rc.torso; P[SPINE] -= rp2 * rc.torso * 0.4; P[HEAD] -= rp2 * rc.head;
      P[HIPS_P + 2] -= rz2 * 0.35; P[CLAVL + 1] += rz2 * 1.5;
      // 交替射击时胸部朝开火侧略微扭转
      P[CHEST + 1] += (rz2 - rz) * 0.6;
      this.rcP2 = rp2; this.rcZ2 = rz2;
    }
  }

  // 运动武器部件由 animateWeapon(w, st)（character-weapons.js）驱动，每帧对每个持
  // 有实例运行一次，复用一个状态对象。按相机距离切换近/远 LOD（远 = 合并的静态武器）。
  _animWeapon(dt, s, w) {
    let near = true;
    if (this.inWorld && !this.isLocal && G.camera) near = G.camera.position.distanceToSquared(this.root.position) < 15 * 15;
    const st = this._wst;
    st.t = this.t; st.dt = dt; st.color = this.color; st.near = near; st.hand = 0;
    st.runner = this._runner(s); st.sinceShoot = this.tr[T_SHOOT]; st.sinceFlick = this.tr[T_FLICK]; st.sinceRelease = this.lastRelease;
    st.charge = this.charge; st.full = this.fullT > 0; st.chargeFlash = this.chargeFlash; st.lowInk = this.wLow; st.firing = !!s.firing;
    st.rolling = this.wRoll; st.grounded = this.grounded; st.groundSpeed = this.gv;
    st.worldQuat = w.def.kind === 'slosher' && near ? w.off.getWorldQuaternion(this._wq) : null;
    animateWeapon(w, st);
    if (w.left) {
      st.hand = 1; st.sinceShoot = this.tr[T_SHOOTL];
      animateWeapon(w.left, st);
    }
  }

  /** 角色的 WeaponRunner（只读：charging / streaming / dodge / lockT …）；实验室可传入 s.runner。 */
  _runner(s) {
    if (s && s.runner !== undefined) return s.runner;
    const a = this._owner();
    return a ? a.weaponRunner || null : null;
  }

  // 滚筒甩击：蓄势过肩 → 甩出（在武器的蓄势时间点释放）→ 随动。
  _poseFlick(P, ft) {
    const X = this.PX; X.set(P);
    const kUp = ease(ft / 0.15);                 // 蓄势
    const kWhip = ease((ft - 0.15) / 0.08);      // 甩出至释放（约 0.22 s）
    const kFol = easeOut((ft - 0.23) / 0.14);    // 随挥
    const kRec = ease((ft - 0.42) / 0.26);       // 恢复
    let ax = -0.11, ay = 0.84, az = 0.18, rx = 0.8, ry = 0.1;
    ax = lerp(ax, -0.13, kUp); ay = lerp(ay, 1.22, kUp); az = lerp(az, -0.02, kUp); rx = lerp(rx, -2.3, kUp); ry = lerp(ry, 0.3, kUp);
    ax = lerp(ax, -0.07, kWhip); ay = lerp(ay, 0.98, kWhip); az = lerp(az, 0.3, kWhip); rx = lerp(rx, -0.1, kWhip); ry = lerp(ry, 0.05, kWhip);
    ax = lerp(ax, -0.06, kFol); ay = lerp(ay, 0.74, kFol); az = lerp(az, 0.3, kFol); rx = lerp(rx, 0.75, kFol);
    const w = 1 - kRec;
    lerpE(X, ANC, ax, ay, az, w); lerpE(X, ANCR, rx, ry, 0, w);
    X[AFOLT] = lerp(X[AFOLT], 0.6, w); X[AFOLR] = lerp(X[AFOLR], 0.25, w);
    const coil = kUp * (1 - kWhip), whip = kWhip * (1 - kRec);
    X[SPINE] += (-0.22 * coil + 0.34 * whip) ; X[CHEST] += (-0.14 * coil + 0.2 * whip);
    X[SPINE + 1] += 0.2 * coil - 0.12 * whip; X[CHEST + 1] += 0.18 * coil - 0.1 * whip;
    X[HIPS_P + 1] -= 0.03 * coil + 0.05 * whip; X[HIPS_P + 2] += -0.02 * coil + 0.03 * whip;
    X[HLP] += 0.06 * coil - 0.1 * whip;
    lerpE(X, POLER, -0.8, 0.1, -0.3, coil); lerpE(X, POLEL, 0.8, 0.1, -0.3, coil);
    this._effort = Math.max(this._effort || 0, coil + whip * 0.7);
    poseLerp(P, P, X, 1);
  }

  // 重落地（高处坠落）：挤压由弹簧提供；这里增加缓冲——深蹲，胸部
  // 压向膝盖，空手向下外甩（最大坠落时单手触地），头部下沉，
  // 然后推起。按冲击强度缩放；小跳只使用弹簧。
  _poseLand(P, lt) {
    const a = this.landAmp, X = this.PX; X.set(P);
    const k = win(lt, 0, 0.035, 0.07 + 0.13 * a, 0.3 + 0.38 * a) * sstep(0.3, 0.75, a);
    if (k <= 0.001) return;
    const big = sstep(0.7, 0.95, a) * (1 - this.wAim) * (1 - this.wTwo);
    X[HIPS_P + 1] -= 0.11 * a; X[HIPS_P + 2] -= 0.02 * a; X[HIPS] += 0.14 * a; X[SPINE] += 0.26 * a; X[CHEST] += 0.1 * a;
    X[HLP] += 0.12 * a; X[NECK] += 0.08 * a; X[KNEEL] += 0.16 * a; X[KNEER] -= 0.16 * a;
    X[UARML] = lerp(X[UARML], -0.35, 0.8); X[UARML + 2] = lerp(X[UARML + 2], 0.95, 0.8); X[FARML] = lerp(X[FARML], -0.25, 0.8);
    X[HANDPL] = lerp(X[HANDPL], 2, 0.8);
    // 最大坠落：空手拍在前脚旁的地面
    X[LTW] = Math.max(X[LTW], big); setE(X, LTGT, 0.24, 0.1, 0.2); X[IKL] *= 1 - big;
    lerpE(X, POLEL, 1, 0.2, 0, big); X[HIPS_P + 1] -= 0.05 * big; X[SPINE] += 0.12 * big;
    X[SQUINT] += 0.5 * a; X[MCURVE] -= 0.3 * a; X[EARS] -= 0.7 * a;
    this._effort = Math.max(this._effort || 0, 0.5 * a * k);
    poseLerp(P, P, X, k);
  }

  // 更衣室单次动作：'admire'（低头看新服装，拉一下 T 恤下摆，满意地点头）、'hairflip'（一次
  // 甩头把触手甩开，空手拂过）、'wink'（歪头、眨眼、咧嘴笑）。
  _poseLocker(P) {
    const tr = this.tr, X = this.PX; X.set(P);
    let w = 0;
    if (tr[T_ADMIRE] < 1.6) {
      const t = tr[T_ADMIRE], k = win(t, 0, 0.25, 1.05, 1.5), tug = win(t, 0.35, 0.5, 0.75, 0.95);
      w = Math.max(w, k);
      X[HLP] += 0.42 * k; X[HLY] += 0.22 * k; X[SPINE] += 0.06 * k; X[CHEST + 1] += 0.12 * k; X[LOOKY] -= 0.25 * k;
      X[LTW] = k; setE(X, LTGT, 0.08, 0.735 - 0.035 * tug, 0.13); X[IKL] *= 1 - k;
      lerpE(X, POLEL, 0.8, -0.4, 0.2, k); X[HANDPL] = lerp(X[HANDPL], -0.6, k);
      X[MCURVE] += 0.45 * k; X[BROWY] += 0.3 * k; X[EARS] += 0.3 * k;
      const nod = win(t, 1.0, 1.12, 1.2, 1.4); X[HLP] += 0.12 * nod; X[HEAD] += 0.06 * nod;
      if (tug > 0.9 && !this._tugged) { this._tugged = true; this.sp[S_HEMP + 1] -= 2; } else if (tug < 0.2) this._tugged = false;
    }
    if (tr[T_FLIP] < 1.0) {
      const t = tr[T_FLIP], k = win(t, 0, 0.12, 0.55, 0.95), toss = win(t, 0.1, 0.22, 0.3, 0.5);
      w = Math.max(w, k);
      X[HEAD + 2] += -0.25 * k + 0.4 * toss; X[HLP] -= 0.15 * toss; X[HLY] += 0.15 * k;
      X[LTW] = Math.max(X[LTW], win(t, 0.02, 0.15, 0.3, 0.55)); setE(X, LTGT, 0.2, 1.22, 0.02); X[IKL] *= 1 - k;
      lerpE(X, POLEL, 1, 0.3, -0.2, k); X[HANDPL] = lerp(X[HANDPL], 1.9, k);
      X[MCURVE] += 0.6 * k; X[MTILT] += 0.2 * k; X[EYE] -= 0.35 * toss; X[EARS] += 0.6 * toss;
      if (t >= 0.2 && t - this._dt < 0.2) { this._hairKick(-2.5, 3, 1); this.sp[S_EARL + 1] += 4; this.sp[S_EARR + 1] += 4; }
    }
    if (tr[T_WINK] < 0.8) {
      const t = tr[T_WINK], k = win(t, 0, 0.1, 0.45, 0.75);
      w = Math.max(w, k);
      X[WINK] = Math.max(X[WINK], win(t, 0.08, 0.14, 0.4, 0.5)); X[HEAD + 2] -= 0.16 * k; X[HLY] += 0.08 * k;
      X[MCURVE] += 0.7 * k; X[MTILT] += 0.25 * k; X[MOPEN] = Math.max(X[MOPEN], 0.15 * k); X[BROW] -= 0.2 * k; X[EARS] += 0.5 * k;
    }
    poseLerp(P, P, X, clamp(w * 4, 0, 1));
  }

  // 变形的小孩侧表演：下潜时下沉并把空手上甩（像跳入水中）；弹出时
  // 空手上扬外展，耳朵竖起，快速一笑——小孩是华丽登场，而不是淡入。
  _poseForm(P) {
    const t = this.formT;
    if (this.form !== 'kid' && this.formPrev === 'kid') {
      if (t > 0.1) return;
      const k = ease(t / 0.05), fw = 1 - this.wTwo;
      P[UARML] = lerp(P[UARML], -2.4, k * fw); P[UARML + 2] = lerp(P[UARML + 2], 0.35, k * fw); P[FARML] = lerp(P[FARML], -0.2, k * fw);
      P[SPINE] += 0.2 * k; P[CHEST] += 0.08 * k; P[HLP] += 0.22 * k; P[HIPS_P + 1] -= 0.05 * k; P[EARS] -= 0.8 * k;
      P[HANDPL] = lerp(P[HANDPL], 2, k); P[EYE] -= 0.45 * k; P[MCURVE] += 0.35 * k;
    } else if (this.form === 'kid' && this.formPrev !== 'kid') {
      if (t >= 0.045 && t - this._dt < 0.045) {
        // 从墨水中出来：触手从静止开始，随身体被甩起
        this.hx.fill(0); this.hv.fill(0); this.tipX.fill(0); this.tipV.fill(0);
        this._hairKick(0, 4.2, 0.6); this.sp[S_TANKL + 1] += 2.2; this.sp[S_EARL + 1] += 5; this.sp[S_EARR + 1] += 5;
      }
      const fl = win(t, 0.045, 0.1, 0.17, 0.42), fw = 1 - this.wTwo, na = 1 - this.wAim;
      P[UARML] = lerp(P[UARML], -1.75, fl * fw); P[UARML + 2] = lerp(P[UARML + 2], 1.0, fl * fw); P[FARML] = lerp(P[FARML], -0.35, fl * fw);
      P[HANDPL] = lerp(P[HANDPL], 2, fl); P[EARS] += 1.0 * fl; P[SPINE] -= 0.08 * fl; P[CHEST] -= 0.05 * fl; P[HLP] -= 0.12 * fl;
      P[ANC + 1] += 0.04 * fl * na; P[ANCR] -= 0.3 * fl * na;
      P[MCURVE] += 0.5 * fl; P[MOPEN] = Math.max(P[MOPEN], 0.35 * fl); P[BROWY] += 0.6 * fl;
    }
  }

  // 泼溅桶抡掷（在蓄势开始时触发 'slosh'；墨水在 +0.13 s 离开）：把桶向后下方沉，
  // 一次大幅向上向前的抡掷，让开口越过桶沿转向目标，随动，约 0.6 s 时稳定。
  // 支撑手在投掷时松开携带横杆，向后摆动保持平衡。
  _poseSlosh(P, st) {
    const X = this.PX; X.set(P);
    const dx = kc(st, K_SL_T, K_SL_X), dy = kc(st, K_SL_T, K_SL_Y), dz = kc(st, K_SL_T, K_SL_Z);
    const rp = kc(st, K_SL_T, K_SL_P), ry = kc(st, K_SL_T, K_SL_W);
    X[ANC] += dx; X[ANC + 1] += dy; X[ANC + 2] += dz; X[ANCR] += rp; X[ANCR + 1] += ry;
    X[AFOLR] = Math.max(X[AFOLR], 0.35);
    const wu = win(st, 0, 0.1, 0.12, 0.2);          // 蓄力
    const hv = win(st, 0.12, 0.2, 0.3, 0.46);       // 抡掷 + 随动
    X[HIPS_P + 1] += -0.045 * wu + 0.022 * hv; X[HIPS_P + 2] += -0.02 * wu + 0.025 * hv;
    X[SPINE] += 0.14 * wu - 0.13 * hv; X[CHEST] += 0.06 * wu - 0.1 * hv; X[HIPS] += 0.06 * wu;
    X[SPINE + 1] += 0.12 * wu - 0.1 * hv; X[CHEST + 1] += 0.22 * wu - 0.18 * hv;
    X[HLP] += -0.08 * wu + 0.1 * hv; X[TIPTOE] = Math.max(X[TIPTOE], 0.85 * hv);
    X[KNEEL] += 0.1 * wu; X[KNEER] -= 0.1 * wu;
    // 支撑手：离开携带横杆，向后摆动保持平衡，稳定前回到横杆
    const rel = win(st, 0.06, 0.13, 0.36, 0.56);
    X[IKL] *= 1 - rel;
    X[UARML] = lerp(X[UARML], 0.15 + 0.75 * hv - 0.2 * wu, rel); X[UARML + 2] = lerp(X[UARML + 2], 0.25 + 0.2 * hv, rel);
    X[FARML] = lerp(X[FARML], -0.5 - 0.3 * hv, rel); X[HANDPL] = lerp(X[HANDPL], 1.6, rel);
    X[SQY] *= 1 - 0.03 * wu + 0.045 * hv; X[SQXZ] *= 1 + 0.015 * wu - 0.02 * hv;
    X[EARS] += 0.5 * hv - 0.3 * wu;
    this._effort = Math.max(this._effort || 0, 0.6 * wu + hv);
    if (st >= 0.12 && st - this._dt < 0.12) { this.sp[S_TANKL + 1] += 2.2; this._hairKick(0, 2.4, 1.6); this.sp[S_PELY + 1] += 0.35; }
    poseLerp(P, P, X, win(st, 0, 0.015, 0.5, 0.66));
  }

  // 双枪闪避翻滚（触发 'dodge' { x, z, t }；根运动来自引擎）：挤压 → 收身沿翻滚方向越过
  // 肩部翻滚，手枪紧贴胸前 → 展开，双脚宽距落地，直接进入
  // 锁定姿态。翻滚本身是小孩组的旋转（this.tumble 绕 this.tumbleX/Z），在 _applyPose 中应用。
  _poseDodge(P, tt) {
    const X = this.PX; X.set(P);
    const D = this.dodgeDur, u = clamp(tt / D, 0, 1);
    const tuck = win(u, 0, 0.1, 0.62, 0.96), out = sstep(0.6, 1, u);
    X[WPL] = lerp(X[WPL], 0, tuck); X[WPR] = lerp(X[WPR], 0, tuck);
    lerpE(X, FOOTL, 0.1, 0.38, 0.12, tuck); lerpE(X, FOOTLR, 1.15, 0.25, 0, tuck);
    lerpE(X, FOOTR, -0.1, 0.35, 0.08, tuck); lerpE(X, FOOTRR, 1.25, -0.25, 0, tuck);
    lerpE(X, FOOTL, STANCE_LOCK[0], ANKLE_H, STANCE_LOCK[1], out * (1 - tuck)); lerpE(X, FOOTR, STANCE_LOCK[3], ANKLE_H, STANCE_LOCK[4], out * (1 - tuck));
    X[FOOTLR + 1] = lerp(X[FOOTLR + 1], STANCE_LOCK[2], out); X[FOOTRR + 1] = lerp(X[FOOTRR + 1], STANCE_LOCK[5], out);
    X[KNEEL] += 0.25 * tuck; X[KNEER] -= 0.25 * tuck;
    X[HIPS_P + 1] -= 0.05 * tuck + 0.05 * out * (1 - tuck);
    X[SPINE] += 0.6 * tuck; X[CHEST] += 0.35 * tuck; X[NECK] += 0.25 * tuck; X[HLP] += 0.4 * tuck; X[STAB] *= 1 - 0.85 * tuck;
    // 翻滚全程手枪抱在胸前（双拳），然后向前弹出进入锁定
    lerpE(X, ANC, -0.09, 0.93, 0.17, tuck); lerpE(X, ANCR, -0.5, 0.35, 0.4, tuck);
    lerpE(X, ANL, 0.09, 0.93, 0.17, tuck); lerpE(X, ANLR, -0.5, -0.35, -0.4, tuck);
    X[AFOLT] = lerp(X[AFOLT], 1, tuck); X[AFOLR] = lerp(X[AFOLR], 1, tuck);
    lerpE(X, POLER, -0.9, -0.2, -0.3, tuck); lerpE(X, POLEL, 0.9, -0.2, -0.3, tuck);
    X[SQY] *= 1 - 0.07 * tuck + 0.05 * out * (1 - out); X[SQXZ] *= 1 + 0.035 * tuck;
    X[EARS] -= 0.7 * tuck; X[SQUINT] += 0.7 * tuck; X[MCURVE] -= 0.5 * tuck; X[BROW] -= 0.3 * tuck;
    this._effort = Math.max(this._effort || 0, tuck);
    // 绕（up × dir）完整转一圈：蹬地后快速转出，落地时缓入
    this.tumble = u < 1 ? TAU * (1 - Math.pow(1 - u, 2.4)) : 0;
    this.tumbleX = this.dodgeZ; this.tumbleZ = -this.dodgeX;
    this.tumbleDrop = 0.26 * tuck;
    poseLerp(P, P, X, win(tt, 0, 0.015, D, D + 0.28));
  }

  // 用空着的（左）臂投掷炸弹 / 风暴：蓄势 → 甩出 → 随动（投射物在 t≈0 离开）。
  _poseThrow(P, tt) {
    const X = this.PX; X.set(P);
    const w = win(tt, 0, 0.03, 0.4, 0.62);
    const cock = 1 - ease(tt / 0.06), whip = ease(tt / 0.1) * (1 - ease((tt - 0.1) / 0.16)), fol = ease((tt - 0.08) / 0.14);
    X[IKL] = 0; X[LTW] = 0;
    X[UARML] = -2.6 * cock + -1.35 * whip + -0.55 * fol * (1 - whip); X[UARML + 2] = 0.45 * cock + 0.1 * whip - 0.1 * fol;
    X[FARML] = -1.9 * cock - 0.3 * whip - 0.4 * fol; X[HANDL] = 0.4 * whip;
    X[CLAVL + 2] += 0.16 * cock; X[CLAVL + 1] += -0.1 * cock + 0.12 * whip;
    X[CHEST + 1] += 0.4 * cock - 0.42 * whip - 0.18 * fol; X[SPINE + 1] += 0.16 * cock - 0.18 * whip;
    X[SPINE] += -0.1 * cock + 0.22 * whip + 0.08 * fol; X[CHEST] += 0.1 * whip;
    X[HIPS_P + 2] += 0.03 * whip; X[HIPS_P + 1] -= 0.025 * whip;
    X[HANDPL] = lerp(1.95, 1.05, ease((tt - 0.12) / 0.35));
    this._effort = Math.max(this._effort || 0, whip);
    poseLerp(P, P, X, w);
  }

  // 把墨斑炸弹举在脑后（空手蓄势，胸部转开），准备投掷。
  _poseSubAim(P, w) {
    const X = this.PX; X.set(P);
    X[IKL] = 0; X[LTW] = 0;
    X[UARML] = -2.55; X[UARML + 2] = 0.48; X[FARML] = -1.85; X[HANDL] = 0.2;
    X[CLAVL + 2] += 0.15; X[CLAVL + 1] -= 0.08;
    X[CHEST + 1] += 0.34; X[SPINE + 1] += 0.12; X[SPINE] -= 0.06;
    X[HLY] -= 0.25; X[HANDPL] = 0;
    this._effort = Math.max(this._effort || 0, 0.35 * w);
    poseLerp(P, P, X, w);
  }

  // 复活空降：超级英雄俯冲 → 三点落地 → 弹起。
  _poseSpawn(P, st) {
    const X = this.PX; X.set(P);
    const landed = this.tr[T_LAND] < st; // 本次出生期间已落地
    const lt = landed ? this.tr[T_LAND] : -1;
    if (!landed) {
      // 下落：双腿并拢向下绷直，手臂上举/外展，俯视出生台
      const k = ease(st / 0.12);
      setE(X, FOOTL, 0.07, 0.07, -0.02); setE(X, FOOTLR, 0.9, 0.05, 0); setE(X, FOOTR, -0.07, 0.09, -0.06); setE(X, FOOTRR, 1.0, -0.05, 0);
      X[WPL] = 0; X[WPR] = 0;
      X[UARML] = -2.3; X[UARML + 2] = 0.55; X[FARML] = -0.2;
      X[SPINE] -= 0.08; X[HLP] -= 0.2; X[HANDPL] = 1.7; X[EARS] += 0.8;
      X[SQY] *= 1.1; X[SQXZ] *= 0.95;
      poseLerp(P, P, X, k);
      return;
    }
    // 落地：三点蹲姿（左手触地），保持，然后华丽弹起
    const crouch = win(lt, 0, 0.05, 0.3, 0.55);
    const pop = win(lt, 0.3, 0.42, 0.5, 0.8);
    X[HIPS_P + 1] -= 0.24 * crouch; X[HIPS_P + 2] -= 0.02 * crouch;
    X[SPINE] += 0.42 * crouch; X[CHEST] += 0.18 * crouch; X[HLP] += 0.25 * crouch; X[NECK] -= 0.2 * crouch;
    X[LTW] = crouch; setE(X, LTGT, 0.2, 0.08, 0.2); X[IKL] *= 1 - crouch;
    lerpE(X, POLEL, 1, 0.2, 0, crouch);
    X[KNEEL] += 0.25 * crouch; X[KNEER] -= 0.25 * crouch;
    X[UARMR] -= 0.4 * crouch;
    // 弹起：向上拉伸，双臂甩开，然后稳定
    X[SQY] *= 1 + 0.08 * pop; X[SQXZ] *= 1 - 0.04 * pop;
    X[UARML] = lerp(X[UARML], -1.2, pop); X[UARML + 2] = lerp(X[UARML + 2], 1.2, pop); X[FARML] = lerp(X[FARML], -0.3, pop);
    X[SPINE] -= 0.08 * pop; X[HLP] += 0.08 * pop;
    X[HANDPL] = lerp(X[HANDPL], 2, crouch); X[HANDPL] = lerp(X[HANDPL], 1.8, pop); X[EARS] += 0.9 * pop - 0.4 * crouch;
    const w = 1 - ease((lt - 0.75) / 0.3);
    poseLerp(P, P, X, w);
  }

  // 潮汐重砸：下蹲 → 起跳伸展 → 前空翻 → 头顶悬停（引擎：上升 0.55 s，悬停 0.25 s）。
  _poseLeap(P, lt) {
    const X = this.PX; X.set(P);
    const launch = win(lt, 0, 0.04, 0.12, 0.24);
    const tuck = win(lt, 0.12, 0.26, 0.42, 0.56);
    const hang = win(lt, 0.44, 0.58, 1.6, 1.9);
    X[WPL] = 0; X[WPR] = 0;
    // 腿部
    lerpE(X, FOOTL, 0.08, 0.08, -0.05, launch); lerpE(X, FOOTLR, 1.0, 0.1, 0, launch);
    lerpE(X, FOOTR, -0.08, 0.1, -0.1, launch); lerpE(X, FOOTRR, 1.1, -0.1, 0, launch);
    lerpE(X, FOOTL, 0.1, 0.4, 0.14, tuck); lerpE(X, FOOTLR, 0.7, 0.1, 0, tuck);
    lerpE(X, FOOTR, -0.1, 0.36, 0.1, tuck); lerpE(X, FOOTRR, 0.8, -0.1, 0, tuck);
    lerpE(X, FOOTL, 0.12, 0.3, 0.1, hang); lerpE(X, FOOTLR, 0.4, 0.15, 0, hang);
    lerpE(X, FOOTR, -0.12, 0.2, -0.12, hang); lerpE(X, FOOTRR, 0.9, -0.15, 0, hang);
    X[HIPS_P + 1] = -0.03 * tuck;
    // 主体
    X[SPINE] += -0.14 * launch + 0.5 * tuck - 0.22 * hang; X[CHEST] += -0.08 * launch + 0.25 * tuck - 0.16 * hang;
    X[HLP] += 0.2 * launch - 0.1 * tuck - 0.35 * hang; X[NECK] += 0.12 * hang;
    X[SQY] *= 1 + 0.12 * launch; X[SQXZ] *= 1 - 0.06 * launch;
    // 收身过程中完成一次前空翻
    const flip = ease((lt - 0.14) / 0.36);
    X[MODELR] += lt > 0.14 ? wrapA(flip * TAU) : 0;
    // 武器：起跳时上刺，收于胸前，悬停时双手举过头顶
    const up = Math.max(launch, hang);
    lerpE(X, ANC, -0.06, 1.34, 0.06, up); lerpE(X, ANCR, -1.85, 0.05, 0, up);
    lerpE(X, ANC, -0.1, 0.86, 0.2, tuck); lerpE(X, ANCR, -0.6, 0.1, 0, tuck);
    X[AFOLT] = 1; X[AFOLR] = 0.5 + 0.5 * tuck;
    X[IKL] = lerp(X[IKL], 1, Math.max(hang, tuck)); X[IKL] = lerp(X[IKL], 0, launch);
    X[UARML] = lerp(X[UARML], -2.7, launch); X[UARML + 2] = lerp(X[UARML + 2], 0.25, launch);
    lerpE(X, POLER, -0.9, 0.3, -0.2, up); lerpE(X, POLEL, 0.9, 0.3, -0.2, up);
    X[STAB] = 0.3; X[HANDPL] = lerp(X[HANDPL], -1, launch); X[EARS] += 0.8 * (launch + hang);
    this._effort = Math.max(this._effort || 0, launch + hang);
    let w = win(lt, 0, 0.04, 1.55, 1.9);
    if (this.leapEnd >= 0) w *= 1 - ease((lt - this.leapEnd) / 0.1); // 重砸平滑接管
    poseLerp(P, P, X, w);
  }

  // 重砸：俯冲时把武器向下甩，然后蹲姿冲击，将武器砸入地面。
  _poseSlam(P, st) {
    const X = this.PX; X.set(P);
    if (!this.slamGround && this.grounded && st > 0.02) { this.slamGround = true; this.tr[T_IMPACT] = 0; this.sp[S_SQ + 1] -= 3.2; this.sp[S_PELY + 1] -= 0.8; this._hairKick(0, -3, 0); }
    const it = this.slamGround ? this.tr[T_IMPACT] : -1;
    const dive = this.slamGround ? 0 : ease(st / 0.07);
    const imp = it >= 0 ? win(it, 0, 0.02, 0.35, 0.8) : 0;
    X[WPL] = 0; X[WPR] = 0;
    // 俯冲：双腿向下伸展，武器从头顶甩到身前
    lerpE(X, FOOTL, 0.1, 0.1, 0.06, dive); lerpE(X, FOOTLR, 0.5, 0.1, 0, dive);
    lerpE(X, FOOTR, -0.1, 0.12, -0.08, dive); lerpE(X, FOOTRR, 0.7, -0.1, 0, dive);
    lerpE(X, ANC, -0.06, 1.3, 0.12, dive * (1 - ease(st / 0.12))); lerpE(X, ANCR, -1.9, 0.05, 0, dive * (1 - ease(st / 0.12)));
    lerpE(X, ANC, -0.05, 0.62, 0.36, ease((st - 0.04) / 0.1) * (1 - imp)); lerpE(X, ANCR, 0.9, 0.05, 0, ease((st - 0.04) / 0.1) * (1 - imp));
    X[SPINE] += 0.3 * dive; X[CHEST] += 0.15 * dive;
    // 冲击：宽而低的蹲姿，武器插在身前，低头
    lerpE(X, FOOTL, 0.2, ANKLE_H, 0.06, imp); lerpE(X, FOOTLR, 0, 0.35, 0, imp);
    lerpE(X, FOOTR, -0.2, ANKLE_H, -0.1, imp); lerpE(X, FOOTRR, 0, -0.5, 0, imp);
    X[HIPS_P + 1] -= 0.25 * imp; X[SPINE] += 0.45 * imp; X[CHEST] += 0.25 * imp; X[HLP] += 0.2 * imp;
    lerpE(X, ANC, -0.05, this.weaponKind === 'roller' ? 0.5 : 0.36, 0.4, imp); lerpE(X, ANCR, this.weaponKind === 'roller' ? 1.2 : 1.35, 0.05, 0, imp);
    X[KNEEL] += 0.3 * imp; X[KNEER] -= 0.3 * imp;
    X[IKL] = 1; X[AFOLT] = 1; X[AFOLR] = 0.6; X[EARS] -= 0.6 * dive; X[HANDPL] = -1;
    lerpE(X, POLER, -0.9, -0.2, -0.3, imp); lerpE(X, POLEL, 0.9, -0.2, -0.3, imp);
    this._effort = Math.max(this._effort || 0, dive + imp);
    const w = win(st, 0, 0.03, 1.0, 1.4);
    poseLerp(P, P, X, w);
  }

  // 待机小动作（站立时手动关键帧式的单次动作）。
  _poseFidget(P, id, ft) {
    const X = this.PX; X.set(P);
    const L = FIDGET_LEN[id];
    const w = win(ft, 0, 0.22, L - 0.28, L);
    const kind = this.weaponKind;
    switch (FIDGETS[id]) {
      case 'goggles': { // 把护目镜推上鼻梁，调整两次
        const a = kf(ft, K_GOG_T, K_GOG_V);
        const jig = Math.sin(Math.max(0, ft - 0.4) * 22) * win(ft, 0.4, 0.5, 0.85, 0.95);
        X[LTW] = a; setE(X, LTGT, 0.075, 1.18 + 0.008 * jig, 0.2); X[IKL] *= 1 - a;
        lerpE(X, POLEL, 0.9, -0.6, -0.3, a);
        X[HLP] += 0.08 * a; X[HEAD + 2] += 0.08 * a; X[SQUINT] += 0.5 * a; X[MCURVE] -= 0.3 * a;
        X[HANDPL] = lerp(X[HANDPL], 0.3, a);
        break;
      }
      case 'twirl': {
        if (kind === 'shooter' || kind === 'blaster' || kind === 'dualies') {
          const k = ease((ft - 0.2) / 0.6), lift = win(ft, 0.1, 0.3, 0.75, 1.0);
          X[SPIN] = wrapA(TAU * 2 * k); if (!this.dual) X[IKL] = 0;
          X[ANC + 1] += 0.08 * lift; X[ANC + 2] += 0.08 * lift; X[ANC] -= 0.03 * lift; X[ANCR] -= 0.7 * lift;
          X[HLY] -= 0.15 * lift; X[HLP] -= 0.1 * lift; X[MCURVE] += 0.3 * lift; X[MTILT] += 0.15 * lift;
        } else if (kind === 'slosher') { // 举起桶，往里看，晃一圈
          const k = win(ft, 0.1, 0.35, 0.8, 1.15), sw = Math.sin((ft - 0.35) * 14) * win(ft, 0.35, 0.45, 0.7, 0.8);
          lerpE(X, ANC, -0.1, 0.8, 0.24, k); lerpE(X, ANCR, 0.25, 0.25 + 0.25 * sw, 0.12 * sw, k);
          X[HLP] += 0.28 * k; X[HLY] -= 0.1 * k; X[SPINE] += 0.05 * k; X[LOOKY] -= 0.2 * k; X[MCURVE] += 0.25 * k; X[BROWY] += 0.4 * k;
        } else if (kind === 'splatling') { // 掂一掂，颠一下重新握好
          const k = win(ft, 0.1, 0.3, 0.75, 1.1), b = Math.max(0, Math.sin((ft - 0.3) * 17)) * win(ft, 0.3, 0.35, 0.6, 0.7);
          X[ANC + 1] += 0.07 * k + 0.02 * b; X[ANCR] -= 0.35 * k; X[HIPS_P + 1] -= 0.02 * b; X[SPINE] -= 0.06 * k;
          X[HLP] -= 0.08 * k; X[MCURVE] += 0.3 * k; X[MTILT] -= 0.15 * k;
        } else if (kind === 'charger') { // 举起，从瞄准镜里窥视
          const k = win(ft, 0.1, 0.4, 0.85, 1.15);
          lerpE(X, ANC, -0.05, 1.1, 0.1, k); lerpE(X, ANCR, -0.05, 0.06, 0, k); X[IKL] = 1;
          X[HEAD + 2] -= 0.15 * k; X[SQUINT] += 0.6 * k; X[HLY] -= 0.08 * k;
        } else { // 滚筒：把把手提上肩再放下
          const k = win(ft, 0.1, 0.35, 0.8, 1.15);
          lerpE(X, ANC, -0.14, 1.06, 0.02, k); lerpE(X, ANCR, -2.3, 0.3, 0.15, k); X[IKL] = lerp(X[IKL], 0, k);
          X[HIPS_P + 1] -= 0.03 * win(ft, 0.3, 0.4, 0.45, 0.6);
        }
        break;
      }
      case 'look': { // 左右回头看
        const y = kc(ft, K_LOOK_T, K_LOOK_V);
        X[HLY] += y; X[SPINE + 1] += y * 0.18; X[CHEST + 1] += y * 0.22; X[LOOKX] += y * 0.25;
        X[HLP] += 0.06 * Math.abs(y);
        break;
      }
      case 'stretch': { // 举臂，后仰，打哈欠
        const k = win(ft, 0.1, 0.55, 1.2, 1.7);
        X[UARML] = lerp(X[UARML], -2.85, k); X[UARML + 2] = lerp(X[UARML + 2], 0.25, k); X[FARML] = lerp(X[FARML], -0.15, k); X[IKL] *= 1 - k;
        lerpE(X, ANC, -0.12, 1.25, -0.02, k * 0.8); lerpE(X, ANCR, -2.6, 0.2, 0.2, k * 0.8);
        X[SPINE] -= 0.14 * k; X[CHEST] -= 0.12 * k; X[HLP] += 0.22 * k; X[HIPS_P + 2] += 0.02 * k;
        X[MOPEN] = Math.max(X[MOPEN], 0.85 * win(ft, 0.35, 0.6, 1.05, 1.3)); X[MCURVE] -= 0.7 * k; X[EYE] -= 0.85 * k; X[BROW] += 0.3 * k;
        X[SQY] *= 1 + 0.02 * k; X[HANDPL] = lerp(X[HANDPL], 2, k); X[EARS] -= 0.5 * k;
        break;
      }
      case 'tank': { // 向后伸手敲墨罐两次
        const a = kf(ft, K_TANK_T, K_TANK_V);
        const tap = Math.max(0, Math.sin((ft - 0.35) * 18)) * win(ft, 0.35, 0.4, 0.8, 0.9);
        X[LTW] = a; setE(X, LTGT, 0.165, 0.83 + 0.012 * tap, -0.125 - 0.012 * tap); X[IKL] *= 1 - a;
        lerpE(X, POLEL, 0.7, -0.5, -0.5, a);
        X[CHEST + 1] += 0.2 * a; X[HLY] += 0.35 * a; X[HLP] -= 0.1 * a; X[LOOKX] += 0.3 * a; X[HANDPL] = lerp(X[HANDPL], 1.6, a);
        if (tap > 0.9 && !this._tapped) { this._tapped = true; this.sp[S_TANKX + 1] += 0.8; this.sp[S_TANKL + 1] += 1.2; } else if (tap < 0.2) this._tapped = false;
        break;
      }
      case 'bounce': { // 脚尖弹跳
        const b = Math.max(0, Math.sin((ft - 0.15) * TAU * 2.6)) * win(ft, 0.1, 0.2, 1.0, 1.2);
        X[HIPS_P + 1] += 0.035 * b - 0.02 * win(ft, 0.1, 0.2, 1.0, 1.2); this._toeUp = b;
        X[UARML + 2] += 0.12 * b; X[CLAVL + 2] += 0.05 * b; X[CLAVR + 2] -= 0.05 * b;
        X[MCURVE] += 0.2;
        break;
      }
      case 'shake': { // 甩掉墨水
        const k = win(ft, 0.05, 0.15, 0.7, 0.95);
        const s1 = Math.sin(ft * 42) * k;
        X[HIPS + 2] += 0.06 * s1; X[CHEST + 2] -= 0.1 * s1; X[HEAD + 2] += 0.14 * s1; X[HLY] += 0.2 * Math.sin(ft * 38 + 1) * k;
        X[UARML + 2] += 0.15 * k + 0.1 * s1; X[SQUINT] += 0.8 * k; X[MCURVE] -= 0.3 * k; X[HANDPL] = lerp(X[HANDPL], 1.85, k); X[EARS] += 0.6 * s1;
        if (k > 0.3 && Math.abs(s1) > 0.95) this._hairKick(s1 * 0.8, 0.3, 0);
        break;
      }
    }
    poseLerp(P, P, X, w);
  }

  // 头部朝向（稳定头部的小孩空间偏航/俯仰）+ 视线 + 扫视。
  _poseLook(dt, s) {
    const P = this.P, sp = this.sp;
    // 每隔一会儿挑个有趣的目标看（敌人 > 队友 > 移动方向 > 待机瞥视）
    this.lookT -= dt;
    if (this.lookT <= 0) {
      this.lookT = 0.9 + this.rng() * 2.2;
      this.lookActor = null;
      if (this.inWorld && G.actors && G.actors.length) this._pickLook();
      this.glanceYaw = (this.rng() - 0.5) * (this.idleT > 1 ? 1.1 : 0.4);
      this.glancePitch = (this.rng() - 0.5) * 0.25;
    }
    let ty = 0, tp = 0;
    if (this.wAim > 0.5) { ty = 0; tp = this.aimP * 0.85; }
    else {
      const la = this.lookActor;
      if (la && la.alive && la.pos) {
        const R = this.root.position;
        const dx = la.pos.x - R.x, dz = la.pos.z - R.z, dy = (la.pos.y + (la.form === 'squid' ? 0.3 : 1.15)) - (R.y + 1.2);
        const c = Math.cos(this.yaw), sn = Math.sin(this.yaw);
        const kx = dx * c - dz * sn, kz = dx * sn + dz * c;
        ty = Math.atan2(kx, kz); tp = Math.atan2(dy, Math.hypot(kx, kz));
        if (Math.abs(ty) > 1.9) { ty = this.glanceYaw; tp = this.glancePitch; }
      } else { ty = this.glanceYaw * (1 - this.gaitW * 0.7); tp = this.glancePitch; }
      // 移动时看向转弯内侧 / 沿移动方向
      ty = lerp(ty, clamp(Math.atan2(this.mdx, Math.max(this.mdz, 0.2)) * 0.5, -0.6, 0.6), this.gaitW * 0.6);
      ty += clamp(this.yawRate * 0.1, -0.35, 0.35) * this.gaitW;
      tp = lerp(tp, this.aimP * 0.6, 0.5);
    }
    ty = clamp(ty, -1.1, 1.1); tp = clamp(tp, -0.6, 0.55);
    // 眼睛先行（快），头部跟随并略微过冲
    this.eyeX = damp(this.eyeX, ty, 22, dt); this.eyeY = damp(this.eyeY, tp, 22, dt);
    const hy = spr(sp, S_HLY, clamp(ty, -0.85, 0.85), 2.4, 0.62, dt);
    const hpp = spr(sp, S_HLP, clamp(tp, -0.5, 0.45), 2.6, 0.62, dt);
    P[HLY] += hy; P[HLP] += hpp;
    P[NECK + 1] += hy * 0.3; P[NECK] -= hpp * 0.2;
    // 扫视：在注视目标周围的小幅快速视线偏移
    this.saccT -= dt;
    if (this.saccT <= 0) { this.saccT = 0.25 + this.rng() * 1.4; this.saccX = (this.rng() - 0.5) * 0.14; this.saccY = (this.rng() - 0.5) * 0.08; }
    P[LOOKX] += clamp((this.eyeX - hy) * 0.9, -0.36, 0.36) + this.saccX * (1 - this.wAim * 0.7);
    P[LOOKY] += clamp((this.eyeY - hpp) * 0.8 + 0.02, -0.3, 0.3) + this.saccY * (1 - this.wAim * 0.7);
    // 头部反应（受击 / 落地）叠加在稳定朝向之上
    const hp = spr(sp, S_HEADP, 0, 3.2, 0.4, dt), hr = spr(sp, S_HEADR, 0, 3.2, 0.4, dt);
    P[HEAD] += hp * 0.5; P[HEAD + 2] += hr * 0.4; P[HLP] -= hp * 0.4;
    // 转向 / 倾斜补偿：头部侧倾小于身体（稳定器），略微偏向转向内侧
    P[HEAD + 2] -= clamp(this.yawRate * this.gs * 0.006, -0.12, 0.12);
  }

  /** 拥有此角色的 actor（只读：队伍、副武器瞄准），每场比赛查找一次。 */
  _owner() {
    if (this.actor && this.actor.character === this) return this.actor;
    if (!this.inWorld || !G.actors) return null;
    if (this._ownT > this.t) return null;
    this._ownT = this.t + 1; this.actor = null;
    const acts = G.actors;
    for (let i = 0; i < acts.length; i++) if (acts[i].character === this) { this.actor = acts[i]; break; }
    return this.actor;
  }

  _pickLook() {
    const acts = G.actors;
    const me = this._owner();
    const R = this.root.position;
    const c = Math.cos(this.yaw), sn = Math.sin(this.yaw);
    let best = null, bestS = 0;
    for (let i = 0; i < acts.length; i++) {
      const a = acts[i];
      if (a === me || !a.alive || !a.pos) continue;
      const dx = a.pos.x - R.x, dz = a.pos.z - R.z, d = Math.hypot(dx, dz);
      if (d < 0.5 || d > 18) continue;
      const fz = (dx * sn + dz * c) / d;
      if (fz < -0.15) continue;
      const enemy = me ? a.team !== me.team : false;
      const sc = (enemy ? 2.2 : 1) * (0.6 + fz) / (1 + d * 0.25) * (0.7 + this.rng() * 0.6);
      if (sc > bestS) { bestS = sc; best = a; }
    }
    if (best && this.rng() < 0.85) this.lookActor = best;
  }

  // 面部动画：眨眼，由状态混合表情。
  _poseFace(dt, s) {
    const P = this.P, tr = this.tr;
    // 眨眼（随机，偶尔连眨两下）
    this.blinkT -= dt;
    if (this.blinkPh < 0 && this.blinkT <= 0) { this.blinkPh = 0; this.blinkT = 1.6 + this.rng() * 3.8; this.blinkDbl = this.rng() < 0.2; }
    if (this.blinkPh >= 0) {
      this.blinkPh += dt / 0.15;
      if (this.blinkPh >= 1) { this.blinkPh = -1; if (this.blinkDbl) { this.blinkDbl = false; this.blinkT = 0.06; } }
    }
    const bp = this.blinkPh;
    this.blinkK = bp < 0 ? 0 : bp < 0.32 ? easeIn(bp / 0.32) : bp < 0.45 ? 1 : 1 - easeOut((bp - 0.45) / 0.55);
    // 表情权重（平滑）
    const xw = this.xw;
    const eff = this._effort || 0; this._effort = 0;
    const hitK = tr[T_HIT] < 0.7 ? pulse(tr[T_HIT], 0.03, 4.5) * clamp(this.hitAmp, 0.5, 1.2) : 0;
    const firing = this.lastShot < 0.25 ? 1 : 0;
    const tgt0 = this.wAim * (1 - firing * 0.5) * (this.weaponKind === 'charger' ? 1 : 0.8);
    const tgt1 = firing * (this.weaponKind === 'shooter' ? 1 : 0.4);
    const tgt2 = Math.max(eff, this.weaponKind === 'charger' ? this.charge * this.wAim : 0);
    const tgt3 = hitK;
    const tgt4 = this.wLow * (1 - hitK);
    const tgt5 = this.wGlow * (1 - this.wLow) * 0.9;
    const tgt6 = tr[T_SPAWN] < 1.3 ? win(tr[T_SPAWN], 0, 0.05, 0.5, 0.9) : 0;
    const tgt7 = Math.max(this.wTired, this.wGoo * 0.7);
    const tgt8 = tr[T_SPAWN] < 1.6 ? win(tr[T_SPAWN], 0.75, 0.9, 1.2, 1.6) : 0;
    const rate = 12;
    xw[0] = damp(xw[0], tgt0, rate, dt); xw[1] = damp(xw[1], tgt1, rate, dt); xw[2] = damp(xw[2], tgt2, rate * 1.5, dt);
    xw[3] = Math.max(tgt3, damp(xw[3], tgt3, 10, dt)); xw[4] = damp(xw[4], tgt4, 6, dt); xw[5] = damp(xw[5], tgt5, 5, dt);
    xw[6] = damp(xw[6], tgt6, 20, dt); xw[7] = damp(xw[7], tgt7, 4, dt); xw[8] = damp(xw[8], tgt8, 8, dt);
    addExpr(P, X_FOCUS, xw[0] * (1 - xw[3])); addExpr(P, X_GRIN, xw[1] * (1 - xw[3])); addExpr(P, X_EFFORT, xw[2] * (1 - xw[3]));
    addExpr(P, X_WINCE, xw[3]); addExpr(P, X_WORRY, xw[4]); addExpr(P, X_DETERM, xw[5] * (1 - xw[0] * 0.5));
    addExpr(P, X_SURPRISE, xw[6]); addExpr(P, X_TIRED, xw[7] * (1 - xw[3])); addExpr(P, X_JOY, xw[8] * 0.6);
    P[EARS] += 0.25 * xw[0] + 0.1 * xw[1] + 0.15 * xw[2] - 0.6 * xw[3] - 0.9 * xw[4] + 0.5 * xw[5] + 0.8 * xw[6] - 0.8 * xw[7] + 0.8 * xw[8] - 0.3 * this.runW * this.gaitW;
    P[HANDPL] = Math.min(2, P[HANDPL] + 0.9 * hitK);
    // 用力时用嘴呼吸，大腾空时张嘴喘气
    P[MOPEN] = Math.max(P[MOPEN], (0.08 + 0.14 * Math.max(this.exert, this.wTired)) * (0.5 + 0.5 * Math.sin(TAU * this.brPh)) * Math.max(this.exert, this.wTired));
    if (this.runW * this.gaitW > 0.5) P[MOPEN] = Math.max(P[MOPEN], 0.12 * this.runW);
    if (hitK > 0.5 && this.blinkPh < 0) this.blinkK = Math.max(this.blinkK, 0.6 * hitK);
  }

  // ---------------------------------------------------------------------------------------------
  // 舞蹈 / 展示姿态（小孩空间脚位；按角色选择变体）
  // ---------------------------------------------------------------------------------------------
  _poseDance(D, name, t, dt) {
    D[WPL] = 0; D[WPR] = 0; D[STAB] = 0; D[AFOLT] = 0; D[AFOLR] = 0;
    if (name === 'victory') {
      if (this.danceVar === 0) this._dVictoryPump(D, t);
      else if (this.danceVar === 1) this._dVictoryFlourish(D, t);
      else this._dVictoryHops(D, t);
    } else if (name === 'defeat') {
      if (this.danceVar === 0) this._dDefeatSlump(D, t);
      else if (this.danceVar === 1) this._dDefeatSulk(D, t);
      else this._dDefeatKick(D, t);
    } else if (name === 'menu_idle') {
      this._dMenuIdle(D, t);
    } else if (name === 'lobby_pose') {
      this._dLobby(D, t);
    } else if (name === 'locker_idle') {
      this._dLocker(D, t);
    }
  }

  // 胜利 A：弹跳挥拳 → 跳转 → 英雄姿势 + 眨眼（8 拍 @ 126 bpm）
  _dVictoryPump(D, t) {
    const H = this.hold;
    const b = (t * 2.1) % 8, bf = frac(b);
    const pump = Math.pow(Math.abs(Math.sin(Math.PI * b)), 0.6);
    const hit = Math.exp(-bf * 7);
    D[HIPS_P + 1] = -0.055 + 0.045 * pump;
    D[SPINE] = 0.05 - 0.05 * pump; D[CHEST] = -0.08 * pump;
    D[HEAD] = 0.12 * hit - 0.1; D[HEAD + 2] = 0.1 * Math.sin(Math.PI * b * 0.5);
    D[SQY] = 1 - 0.05 * hit; D[SQXZ] = 1 + 0.03 * hit;
    setAnc(D, H.raise);
    D[IKL] = 0; D[POLER] = -0.8; D[POLER + 1] = 0.1; D[POLER + 2] = -0.5;
    setE(D, FOOTL, 0.11, ANKLE_H, 0.01); setE(D, FOOTR, -0.11, ANKLE_H, -0.01); D[FOOTLR + 1] = 0.2; D[FOOTRR + 1] = -0.2;
    D[FOOTLR] = 0.25 * pump * (b < 4 ? 1 : 0);
    if (b < 4) {
      D[UARML] = -2.6 - 0.35 * pump; D[UARML + 2] = 0.35; D[FARML] = -0.2 - 1.3 * (1 - pump); D[HANDL] = 0; D[HANDPL] = -1;
      D[ANC + 1] += 0.05 * pump;
      D[CHEST + 1] = 0.12 * Math.sin(Math.PI * b);
      // 旋转前的预备下蹲
      const pre = win(b, 3.4, 3.8, 3.9, 4.0);
      D[HIPS_P + 1] -= 0.07 * pre; D[SPINE] += 0.15 * pre; D[UARML] = lerp(D[UARML], -0.6, pre);
    } else if (b < 6) {
      const k = (b - 4) / 2;
      D[MODELR + 1] = wrapA(TAU * ease(k));
      const air = Math.sin(Math.PI * clamp(k * 1.15, 0, 1));
      D[MODEL + 1] = 0.2 * air;
      D[FOOTL + 1] += 0.14 * air; D[FOOTR + 1] += 0.14 * air; D[FOOTLR] = 0.45 * air; D[FOOTRR] = 0.45 * air;
      D[UARML] = -1.4; D[UARML + 2] = 1.1; D[FARML] = -0.6; D[HANDPL] = 1.8;
      D[HEAD + 1] = -0.3 * Math.sin(TAU * k);
      const land = k > 0.87 ? Math.exp(-(k - 0.87) * 18) : 0;
      D[SQY] *= 1 - 0.1 * land; D[HIPS_P + 1] -= 0.06 * land;
    } else {
      const k = backOut((b - 6) / 0.4, 2);
      D[FOOTL] = lerp(0.11, 0.16, k); D[FOOTR] = lerp(-0.11, -0.16, k); D[FOOTLR + 1] = 0.3; D[FOOTRR + 1] = -0.3;
      D[HIPS_P + 1] = -0.07; D[HIPS + 2] = 0.06 * k; D[CHEST] = -0.12;
      D[UARML] = -2.0; D[UARML + 2] = 1.0 * k; D[FARML] = -0.9; D[HANDL + 2] = 0.3; D[HANDPL] = 1.9;
      D[HEAD + 2] = -0.18 * k; D[HEAD] = -0.1;
      D[WINK] = ease((b - 6.3) / 0.12) * (1 - ease((b - 7.6) / 0.15));
      setAnc(D, HOLD_HERO);
    }
    D[MOPEN] = 0.75; D[MCURVE] = 1; D[BROW] = -0.1; D[BROWY] = 0.8; D[EYE] = 0.92; D[LOOKY] = 0.1; D[EARS] = 0.9 + 0.1 * hit;
  }

  // 胜利 B：预备下沉 → 踮脚在头顶旋转武器 → 指向相机，手叉腰，眨眼
  _dVictoryFlourish(D, t) {
    const H = this.hold;
    const c = t % 4.6;
    const dip = win(c, 0, 0.3, 0.42, 0.62), rise = win(c, 0.45, 0.7, 1.4, 1.7), strike = win(c, 1.45, 1.62, 3.9, 4.45);
    const bounce = strike * Math.max(0, Math.sin((c - 1.7) * TAU * 1.05)) ;
    setE(D, FOOTL, 0.1, ANKLE_H, 0.03); setE(D, FOOTR, -0.12, ANKLE_H, -0.04); D[FOOTLR + 1] = 0.25; D[FOOTRR + 1] = -0.35;
    D[HIPS_P + 1] = -0.03 - 0.08 * dip + 0.03 * rise - 0.04 * strike + 0.015 * bounce;
    D[SPINE] = 0.2 * dip - 0.12 * rise - 0.02 * strike; D[CHEST] = 0.1 * dip - 0.1 * rise;
    D[FOOTLR] = 0.45 * rise; D[FOOTRR] = 0.45 * rise; D[FOOTL + 1] += 0.03 * rise; D[FOOTR + 1] += 0.03 * rise;
    // 武器：后拉 → 头顶旋转 → 向前刺向相机
    setAnc(D, H.carry);
    lerpE(D, ANC, -0.16, 0.8, -0.02, dip); lerpE(D, ANCR, 0.9, 0.3, 0.2, dip);
    lerpE(D, ANC, -0.15, 1.36, 0.06, rise); lerpE(D, ANCR, -1.6, 0.2, 0, rise);
    D[SPIN] = wrapA(TAU * 2 * ease((c - 0.55) / 0.85)) * (this.weaponKind === 'roller' || this.weaponKind === 'charger' ? 0 : 1);
    lerpE(D, ANC, -0.1, 1.02, 0.32, strike); lerpE(D, ANCR, -0.12, -0.05, 0.25, strike);
    D[IKL] = 0; D[POLER] = -0.9; D[POLER + 1] = 0.05; D[POLER + 2] = -0.3;
    // 空手：随旋转上举，然后叉腰
    D[UARML] = -2.4 * rise - 0.4 * dip; D[UARML + 2] = 0.3 + 0.2 * dip; D[FARML] = -0.3 - 0.8 * dip;
    D[LTW] = strike; setE(D, LTGT, 0.19, 0.735, -0.01); lerpE(D, POLEL, 1, 0.1, -0.35, strike);
    D[HANDPL] = lerp(lerp(1, 1.9, rise), 1.5, strike); D[EARS] = 0.4 + 0.5 * rise + 0.4 * strike;
    D[HIPS + 2] = 0.08 * strike; D[HIPS_P] = 0.02 * strike; D[HIPS + 1] = 0.12 * strike; D[CHEST + 1] = -0.15 * strike;
    D[HEAD + 2] = -0.16 * strike + 0.04 * bounce; D[HEAD] = -0.06 * strike - 0.1 * rise; D[HEAD + 1] = 0.08 * strike;
    D[WINK] = win(c, 1.75, 1.85, 2.4, 2.55);
    D[MCURVE] = 1; D[MOPEN] = 0.3 + 0.45 * rise + 0.2 * bounce; D[MTILT] = 0.2 * strike; D[BROW] = -0.2 * strike; D[BROWY] = 0.6 * rise;
    D[LOOKX] = -0.05; D[LOOKY] = 0.05 + 0.2 * rise; D[EYE] = 1 - 0.1 * strike;
  }

  // 胜利 C：左右欢快小跳并交替挥手 → 大 V 字跳（8 拍 @ 150 bpm）
  _dVictoryHops(D, t) {
    const H = this.hold;
    const b = (t * 2.5) % 8, bf = frac(b), bi = Math.floor(b);
    const sd = bi % 2 ? -1 : 1;
    setAnc(D, H.raise);
    D[IKL] = 0;
    if (b < 6) {
      const hop = Math.sin(Math.PI * clamp(bf / 0.62, 0, 1));
      const squash = bf > 0.62 ? Math.exp(-(bf - 0.62) * 14) : 0;
      const x = 0.07 * sd * ease(bf / 0.6);
      D[MODEL] = lerp(-0.07 * sd, 0.07 * sd, ease(bf / 0.62)); D[MODEL + 1] = 0.09 * hop;
      D[HIPS + 2] = -0.1 * sd * hop; D[CHEST + 2] = 0.08 * sd * hop; D[HEAD + 2] = 0.12 * sd * hop;
      setE(D, FOOTL, 0.11, ANKLE_H + 0.06 * hop * (sd > 0 ? 1 : 0.4), 0); setE(D, FOOTR, -0.11, ANKLE_H + 0.06 * hop * (sd < 0 ? 1 : 0.4), 0);
      D[FOOTLR] = 0.4 * hop; D[FOOTRR] = 0.4 * hop; D[FOOTLR + 1] = 0.15; D[FOOTRR + 1] = -0.15;
      D[HIPS_P + 1] = -0.04 - 0.06 * squash + 0.01 * hop; D[SQY] = 1 - 0.06 * squash + 0.03 * hop;
      // 左臂大幅弧线挥动；持武器臂上下泵动
      D[UARML] = -2.5; D[UARML + 2] = 0.3 + 0.45 * Math.sin(Math.PI * b); D[FARML] = -0.3 - 0.3 * Math.sin(Math.PI * b * 2);
      D[ANC + 1] += 0.06 * hop; D[ANC] += 0.03 * sd; D[HANDPL] = 2; D[EARS] = 0.7 + 0.3 * hop;
      void x;
    } else {
      const k = (b - 6) / 2;
      const crouch = win(k, 0, 0.12, 0.18, 0.26), air = Math.sin(Math.PI * clamp((k - 0.2) / 0.62, 0, 1)), land = k > 0.82 ? Math.exp(-(k - 0.82) * 16) : 0;
      D[MODEL + 1] = 0.28 * air;
      D[HIPS_P + 1] = -0.03 - 0.1 * crouch - 0.07 * land;
      D[SPINE] = 0.2 * crouch - 0.1 * air; D[SQY] = 1 - 0.08 * crouch + 0.08 * air - 0.08 * land;
      setE(D, FOOTL, 0.12, ANKLE_H + 0.18 * air, 0.02 * air); setE(D, FOOTR, -0.12, ANKLE_H + 0.18 * air, 0.02 * air);
      D[FOOTLR] = 0.6 * air; D[FOOTRR] = 0.6 * air;
      D[UARML] = lerp(-0.5, -2.7, air); D[UARML + 2] = lerp(0.2, 0.75, air); D[FARML] = -0.2;
      lerpE(D, ANC, -0.18, 1.4, 0.05, air); lerpE(D, ANCR, -1.9, 0.3, -0.5, air);
      D[HEAD] = -0.2 * air; D[MOPEN] = 0.9 * air; D[HANDPL] = 2; D[EARS] = 1;
    }
    D[MOPEN] = Math.max(D[MOPEN], 0.65); D[MCURVE] = 1; D[BROWY] = 0.9; D[EYE] = 0.88; D[LOOKY] = 0.12;
  }

  // 失败 A：垂肩摇晃，长叹一口气，垂头
  _dDefeatSlump(D, t) {
    const H = this.hold;
    const cyc = t % 6;
    const sw = Math.sin(t * TAU * 0.28);
    const sigh = win(cyc, 3.0, 3.7, 3.9, 4.8);
    const drop = win(cyc, 4.3, 4.6, 4.7, 5.6);
    D[HIPS_P + 1] = -0.045 - 0.02 * drop; D[HIPS_P] = 0.01 * sw; D[HIPS + 2] = -0.03 * sw;
    D[SPINE] = 0.2 - 0.1 * sigh + 0.05 * drop; D[CHEST] = 0.16 - 0.12 * sigh + 0.05 * drop; D[NECK] = 0.1; D[HEAD] = 0.2 - 0.16 * sigh + 0.1 * drop + 0.03 * sw;
    D[HEAD + 2] = 0.06 * sw; D[HEAD + 1] = 0.05 * Math.sin(t * 0.7);
    D[CLAVL + 2] = -0.12 + 0.2 * sigh; D[CLAVR + 2] = 0.12 - 0.2 * sigh; D[CLAVL + 1] = -0.1; D[CLAVR + 1] = 0.1;
    D[UARML] = 0.1 + 0.03 * sw; D[UARML + 2] = 0.05; D[FARML] = -0.12;
    D[UARMR] = 0.1 - 0.03 * sw; D[UARMR + 2] = -0.05; D[FARMR] = -0.12;
    D[IKR] = 0; D[IKL] = 0;
    D[FOOTL] = 0.075; D[FOOTR] = -0.075; D[FOOTLR + 1] = -0.18; D[FOOTRR + 1] = 0.18;
    D[FOOTLR] = 0.12; D[FOOTL + 2] = 0.02; D[KNEEL] = -0.2; D[KNEER] = 0.2;
    D[MCURVE] = -0.9; D[MWIDTH] = 0.8; D[BROW] = 0.75; D[BROWY] = -0.3; D[EYE] = 0.45 + 0.25 * sigh; D[LOOKY] = -0.4; D[LOOKX] = 0.1 * sw;
    D[MOPEN] = 0.3 * sigh; D[HANDPL] = 1.15; D[EARS] = -1 + 0.2 * sigh;
  }

  // 失败 B：恼怒地跺两脚 → 转身，抱臂，撅嘴，偷偷回瞥
  _dDefeatSulk(D, t) {
    const c = t % 6.5;
    const st1 = win(c, 0.1, 0.25, 0.3, 0.42), st2 = win(c, 0.55, 0.7, 0.75, 0.87);
    const stomp = Math.max(st1, st2);
    const imp = (c > 0.42 && c < 0.6 ? Math.exp(-(c - 0.42) * 16) : 0) + (c > 0.87 && c < 1.05 ? Math.exp(-(c - 0.87) * 16) : 0);
    const turn = win(c, 1.0, 1.5, 5.7, 6.4);
    const glance = win(c, 3.2, 3.45, 3.9, 4.15);
    setE(D, FOOTL, 0.095, ANKLE_H, 0.01); setE(D, FOOTR, -0.1, ANKLE_H + 0.14 * stomp, 0.03 * stomp); D[FOOTLR + 1] = 0.12; D[FOOTRR + 1] = -0.2; D[FOOTRR] = -0.2 * stomp;
    D[HIPS_P + 1] = -0.035 - 0.05 * imp - 0.02 * stomp; D[SPINE] = 0.1 + 0.15 * imp; D[CHEST] = 0.05;
    D[HIPS + 2] = -0.06 * stomp;
    // 跺脚时双拳紧握在身侧
    D[UARML] = 0.15; D[UARML + 2] = 0.2; D[FARML] = -0.5; D[CLAVL + 2] = 0.12 * stomp; D[CLAVR + 2] = -0.12 * stomp;
    setAnc(D, this.hold.carry); D[ANC + 1] -= 0.05 * stomp; D[ANCR] += 0.4;
    // 转身，空手横在胸前
    D[MODELR + 1] = -0.9 * ease(turn);
    D[LTW] = turn; setE(D, LTGT, -0.06, 0.9, 0.13); lerpE(D, POLEL, 1, -0.3, 0.2, turn); D[IKL] = 0;
    lerpE(D, ANC, -0.16, 0.86, 0.1, turn); lerpE(D, ANCR, 1.1, 0.8, 0.4, turn);
    D[CHEST] -= 0.08 * turn; D[HEAD] = -0.12 * turn + 0.2 * imp; D[HEAD + 2] = 0.1 * turn;
    D[HEAD + 1] = 0.8 * glance * turn - 0.15 * turn; D[NECK + 1] = 0.3 * glance * turn;
    D[LOOKX] = 0.35 * glance - 0.2 * turn * (1 - glance);
    D[MCURVE] = -1.4; D[MWIDTH] = 0.55; D[MTILT] = 0.15; D[BROW] = -0.5 + 1.1 * turn * (1 - glance); D[BROWY] = -0.2;
    D[EYE] = 0.75 - 0.3 * imp; D[SQUINT] = 0.6 * stomp; D[MOPEN] = 0.25 * stomp;
    D[HANDPL] = lerp(-1, 0.6, ease(turn)); D[EARS] = -0.6 - 0.4 * turn + 0.5 * glance;
  }

  // 失败 C：垂头丧气，用脚蹭地，叹气，抽鼻子
  _dDefeatKick(D, t) {
    const c = t % 5.2;
    const k1 = win(c, 0.6, 0.85, 0.95, 1.2), k2 = win(c, 1.4, 1.65, 1.75, 2.05);
    const scuff = Math.max(k1, k2);
    const sigh = win(c, 2.6, 3.2, 3.4, 4.2), sniff = win(c, 4.4, 4.5, 4.55, 4.75);
    setE(D, FOOTL, 0.085, ANKLE_H, 0.0); D[FOOTLR + 1] = -0.1; D[FOOTRR + 1] = -0.25;
    setE(D, FOOTR, -0.08, ANKLE_H + 0.03 * scuff, -0.02 + 0.12 * Math.sin(Math.PI * clamp((c - (k2 > k1 ? 1.4 : 0.6)) / 0.65, 0, 1)) * scuff);
    D[FOOTRR] = -0.3 * scuff;
    D[HIPS_P + 1] = -0.05; D[HIPS_P] = 0.02; D[HIPS + 2] = 0.05;
    D[SPINE] = 0.18 - 0.08 * sigh; D[CHEST] = 0.13 - 0.1 * sigh; D[NECK] = 0.1; D[HEAD] = 0.2 - 0.16 * sigh - 0.2 * sniff;
    D[CLAVL + 2] = -0.1 + 0.18 * sigh; D[CLAVR + 2] = 0.1 - 0.18 * sigh;
    D[UARML] = 0.05; D[UARML + 2] = 0.04; D[FARML] = -0.15; D[IKL] = 0;
    setAnc(D, this.hold.carry); D[ANC + 1] -= 0.12; D[ANCR] += 0.55; D[ANC + 2] -= 0.04;
    D[MCURVE] = -1.0; D[MWIDTH] = 0.7; D[BROW] = 0.85; D[BROWY] = -0.2; D[EYE] = 0.5 + 0.3 * sniff; D[LOOKY] = -0.35; D[LOOKX] = -0.1 * scuff;
    D[MOPEN] = 0.35 * sigh; D[HANDPL] = 1.1; D[EARS] = -0.9 + 0.3 * sniff;
  }

  // 菜单待机：放松的重心转移 + 小动作 + 环顾（与玩法待机同一套系统，脚位在小孩空间）
  _dMenuIdle(D, t) {
    const H = this.hold;
    const cyc = t % 8;
    const w = Math.sin(t * TAU / 8);
    D[HIPS_P] = 0.028 * w; D[HIPS + 2] = -0.05 * w; D[SPINE + 2] = 0.03 * w; D[CHEST + 2] = 0.015 * w;
    D[HIPS_P + 1] = -0.024 - 0.01 * Math.abs(w);
    setE(D, FOOTL, HIPW + 0.005, ANKLE_H, -0.004); setE(D, FOOTR, -HIPW - 0.005, ANKLE_H, -0.004); D[FOOTLR + 1] = 0.14; D[FOOTRR + 1] = -0.14;
    if (w > 0) { D[FOOTRR] = 0.25 * w; D[FOOTR + 2] += 0.03 * w; D[FOOTR] -= 0.01 * w; } else { D[FOOTLR] = -0.25 * w; D[FOOTL + 2] -= 0.03 * w; D[FOOTL] += 0.01 * w; }
    const br = Math.sin(t * TAU * 0.25); D[CHEST] = -0.02 * br; D[CLAVL + 2] = 0.02 * br; D[CLAVR + 2] = -0.02 * br;
    const yaw = kc(cyc, K_MENU_T, K_MENU_V);
    const pitch = -0.08 * Math.sin(cyc * 0.9);
    D[HEAD + 1] = yaw * 0.7; D[NECK + 1] = yaw * 0.3; D[HEAD] = pitch; D[HEAD + 2] = -0.05 * w;
    const yawL = kc(cyc + 0.25, K_MENU_T, K_MENU_V);
    D[LOOKX] = clamp(yawL * 0.9, -0.35, 0.35); D[LOOKY] = -pitch * 0.5;
    setAnc(D, H.carry);
    D[IKL] = H.twoCarry ? 1 : 0;
    const tw = cyc >= 6.1 && cyc < 7.1 ? (cyc - 6.1) / 1.0 : -1;
    if (tw >= 0 && this.weaponKind !== 'roller' && this.weaponKind !== 'charger') {
      const k = ease(clamp(tw / 0.8, 0, 1));
      const lift = Math.sin(Math.PI * clamp(tw, 0, 1));
      D[SPIN] = wrapA(TAU * 2 * k); D[IKL] = 0;
      D[ANC + 1] += 0.1 * lift; D[ANC + 2] += 0.08 * lift; D[ANC] -= 0.03 * lift; D[ANCR] -= 0.5 * lift;
      D[MCURVE] = 1; D[MOPEN] = 0.25 * lift;
    } else if (tw >= 0) {
      const lift = Math.sin(Math.PI * clamp(tw, 0, 1));
      D[ANC + 1] += 0.06 * lift; D[ANCR] -= 0.25 * lift;
    }
    D[UARML] = -0.05 + 0.03 * br; D[UARML + 2] = 0.12; D[FARML] = -0.35;
    D[MCURVE] = Math.max(D[MCURVE], 0.8); D[EARS] = 0.15 + 0.2 * Math.abs(yaw);
  }

  // 更衣室：放松的手叉腰重心转移，看向相机（观看者），偶尔歪头
  _dLocker(D, t) {
    const H = this.hold;
    const w = Math.sin(t * TAU / 6.5), br = Math.sin(t * TAU * 0.27), cyc = t % 9;
    setE(D, FOOTL, 0.12, ANKLE_H, 0.02); setE(D, FOOTR, -0.115, ANKLE_H, -0.02); D[FOOTLR + 1] = 0.26; D[FOOTRR + 1] = -0.24;
    if (w > 0) { D[FOOTRR] = 0.22 * w; D[FOOTR + 2] += 0.02 * w; } else { D[FOOTLR] = -0.22 * w; D[FOOTL + 2] -= 0.02 * w; }
    D[HIPS_P] = 0.03 * w; D[HIPS_P + 1] = -0.035 - 0.012 * Math.abs(w); D[HIPS + 2] = 0.075 * w; D[HIPS + 1] = 0.05 * w;
    D[SPINE + 2] = -0.045 * w; D[CHEST + 2] = -0.03 * w; D[CHEST] = -0.03 - 0.02 * br; D[CLAVL + 2] = 0.02 * br; D[CLAVR + 2] = -0.02 * br;
    const tilt = win(cyc, 3.2, 3.6, 4.6, 5.1), look = win(cyc, 6.2, 6.6, 7.2, 7.7);
    D[HEAD + 2] = -0.04 * w - 0.14 * tilt; D[HEAD] = -0.04 + 0.02 * br; D[HEAD + 1] = 0.25 * look;
    D[LOOKX] = 0.28 * look; D[LOOKY] = 0.05;
    // 空手叉腰，持武器的手放松垂在身侧
    D[LTW] = 1; setE(D, LTGT, 0.17, 0.745, -0.005); D[IKL] = 0;
    D[UARML + 2] = 0.9; D[FARML] = -1.6; D[HANDL] = 0.3; D[HANDL + 2] = 0.6; D[POLEL] = 1; D[POLEL + 1] = 0.1; D[POLEL + 2] = -0.35;
    setAnc(D, H.carry); D[ANC + 1] += 0.005 * br;
    if (H.twoCarry) { D[IKL] = 0; lerpE(D, ANC, -0.19, 0.74, 0.12, 1); }
    D[MCURVE] = 0.95; D[MTILT] = 0.12 * tilt; D[BROWY] = 0.2 * tilt; D[EYE] = 0.95; D[HANDPL] = 1.4; D[EARS] = 0.3 + 0.3 * tilt;
  }

  // 配装 / 大厅：自信展示武器的站姿，带呼吸和周期性花式动作
  _dLobby(D, t) {
    const H = this.hold;
    const br = Math.sin(t * TAU * 0.3);
    const cyc = t % 7;
    const fl = win(cyc, 4.6, 4.9, 5.6, 6.1);
    setE(D, FOOTL, 0.15, ANKLE_H, 0.02); setE(D, FOOTR, -0.15, ANKLE_H, -0.02); D[FOOTLR + 1] = 0.3; D[FOOTRR + 1] = -0.28;
    D[HIPS_P + 1] = -0.05 - 0.004 * br; D[HIPS_P] = 0.012; D[HIPS + 2] = -0.05; D[HIPS + 1] = 0.08;
    D[SPINE + 1] = -0.05; D[SPINE + 2] = 0.03; D[CHEST] = -0.1 - 0.015 * br; D[CHEST + 1] = -0.08;
    D[HEAD] = -0.1; D[HEAD + 2] = -0.1; D[HEAD + 1] = 0.12; D[NECK + 1] = 0.05;
    setAnc(D, H.lobby);
    D[ANC + 1] += 0.006 * br;
    D[POLER] = -0.9; D[POLER + 1] = -0.4; D[POLER + 2] = -0.1;
    if (H.lobbyTwo) { D[IKL] = 1; D[LTW] = 0; D[CHEST + 1] = 0.05; }
    else {
      D[LTW] = 1; setE(D, LTGT, 0.17, 0.745, -0.005); D[IKL] = 0;
      D[UARML + 2] = 0.9; D[FARML] = -1.6; D[HANDL] = 0.3; D[HANDL + 2] = 0.6;
      D[POLEL] = 1; D[POLEL + 1] = 0.1; D[POLEL + 2] = -0.35;
    }
    // 花式动作：快速重新握持 / 旋转并自豪地抬下巴
    if (this.weaponKind === 'shooter' || this.weaponKind === 'blaster') { D[SPIN] = wrapA(TAU * ease((cyc - 4.8) / 0.55)) * (cyc > 4.8 && cyc < 5.5 ? 1 : 0); D[ANC + 1] += 0.05 * fl; }
    else D[ANCR] -= 0.2 * fl;
    D[HEAD] -= 0.08 * fl; D[HIPS_P + 1] -= 0.015 * fl;
    D[MCURVE] = 1; D[MTILT] = 0.22; D[BROW] = -0.25; D[EYE] = 0.92; D[LOOKX] = -0.12; D[LOOKY] = 0.04;
    D[MOPEN] = 0.2 * fl; D[HANDPL] = H.lobbyTwo ? 0 : 1.5; D[EARS] = 0.45 + 0.4 * fl;
  }

  // ---------------------------------------------------------------------------------------------
  // 姿态应用：小孩变换 → 骨盆可达性 → 躯干 FK → 头 → 腿 IK → 臂 IK → 脸 → 头发 → 墨罐
  // ---------------------------------------------------------------------------------------------
  _applyPose(dt, s) {
    const P = this.P, B = this.bones, R = this.root.position, sp = this.sp;
    // ---- 手持墨斑炸弹：瞄准副武器时出现（弹入），'throw' 时离手
    if (this.bomb) {
      const on = this.bombHeld && this.kidForm && this.wSub > 0.2;
      this.bomb.group.visible = on;
      if (on) this.bomb.group.scale.setScalar(Math.max(0.05, backOut(clamp(this.bombT / 0.14, 0, 1), 2.6)));
    }
    // ---- 小孩组变换：挤压/拉伸、模型偏移、绕胯部旋转、形态切换弹跳
    const sq = this.kidScale;
    let sqY = P[SQY] * this.kidSY * sq, sqX = P[SQXZ] * this.kidSXZ * sq;
    sqX = Math.max(1e-3, sqX); sqY = Math.max(1e-3, sqY);
    this.kid.scale.set(sqX, sqY, sqX);
    _e1.set(P[MODELR], P[MODELR + 1], P[MODELR + 2], 'YXZ'); this.kid.quaternion.setFromEuler(_e1);
    // 闪避翻滚：收起的身体绕（up × 翻滚方向）通过其中心翻转，并降低到地面
    if (this.tumble) { _q1.setFromAxisAngle(_v3.set(this.tumbleX, 0, this.tumbleZ), this.tumble); this.kid.quaternion.premultiply(_q1); }
    _v1.set(0, this.tumble ? 0.56 : 0.62, 0); _v2.copy(_v1).applyQuaternion(this.kid.quaternion);
    this.kid.position.set(P[MODEL], P[MODEL + 1] - this.tumbleDrop, P[MODEL + 2]).add(_v1).sub(_v2);
    this.kid.position.y += this.kidLift;
    // 逆小孩变换（根空间 → 小孩空间）
    _q6.copy(this.kid.quaternion).invert();
    const isx = 1 / sqX, isy = 1 / sqY;

    // ---- 小孩空间中的脚部目标（世界着地脚与姿态脚混合）
    const c = Math.cos(this.yaw), sn = Math.sin(this.yaw);
    const plant = this.plantW;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const FO = i === 0 ? FOOTL : FOOTR, FR = i === 0 ? FOOTLR : FOOTRR;
      const wp = (i === 0 ? P[WPL] : P[WPR]) * plant * (this.feetValid ? 1 : 0);
      // 姿态目标
      _e1.set(P[FR], P[FR + 1], P[FR + 2], 'YXZ'); _q1.setFromEuler(_e1);
      _v3.set(P[FO], P[FO + 1], P[FO + 2]);
      if (wp > 0.001) {
        // 世界接触点 → 根空间
        const dx = f.cw.x - R.x, dy = f.cw.y - R.y, dz = f.cw.z - R.z;
        _v4.set(dx * c - dz * sn, dy, dx * sn + dz * c);
        const fy = f.cyaw - this.yaw;
        let pitch = f.pitch;
        if (!this.moving && i === (this.shiftS > 0 ? 1 : 0)) pitch += 0.1 * Math.abs(this.shiftS || 0) * (1 - this.gaitW);
        const tip = Math.max(P[TIPTOE], this._toeUp || 0);
        if (tip > 0.001) pitch += 0.55 * tip;
        // 根空间中的地面法线 → 脚朝向 = align(up→n) · yaw · pitch
        _v5.set(f.cn.x * c - f.cn.z * sn, f.cn.y, f.cn.x * sn + f.cn.z * c);
        _q2.setFromUnitVectors(UP, _v5);
        _q3.setFromAxisAngle(YAX, fy); _q2.multiply(_q3);
        // 脚踝在接触点上方，绕前掌（脚跟抬起）或绕脚跟（脚尖抬起）翻滚
        let az, ay;
        if (pitch >= 0) { ay = ANKLE_H * Math.cos(pitch) + BALL_Z * Math.sin(pitch); az = BALL_Z + ANKLE_H * Math.sin(pitch) - BALL_Z * Math.cos(pitch); }
        else { ay = ANKLE_H * Math.cos(pitch) - HEEL_Z * Math.sin(pitch); az = -HEEL_Z + ANKLE_H * Math.sin(pitch) + HEEL_Z * Math.cos(pitch); }
        _v6.set(0, ay, az).applyQuaternion(_q2).add(_v4);
        _q3.setFromAxisAngle(XAX, pitch); _q2.multiply(_q3);
        // 根空间 → 小孩空间
        _v6.sub(this.kid.position).applyQuaternion(_q6); _v6.x *= isx; _v6.y *= isy; _v6.z *= isx;
        _q2.premultiply(_q6);
        _v3.lerp(_v6, wp); _q1.slerp(_q2, wp);
      }
      if (i === 0) { this._fL.copy(_v3); this._fLq.copy(_q1); } else { this._fR.copy(_v3); this._fRq.copy(_q1); }
    }
    this._toeUp = 0;

    // ---- 骨盆：姿态偏移，然后下移到刚好两脚踝都可达
    B.hips.position.copy(this.rest.hips); B.hips.position.x += P[HIPS_P]; B.hips.position.y += P[HIPS_P + 1]; B.hips.position.z += P[HIPS_P + 2];
    B.hips.rotation.set(P[HIPS], P[HIPS + 1], P[HIPS + 2]);
    {
      let drop = 0;
      for (let i = 0; i < 2; i++) {
        const leg = i === 0 ? this.limbs.legL : this.limbs.legR, ft = i === 0 ? this._fL : this._fR;
        // 只有承重的脚会把骨盆下拉；摆动脚只是伸展（在下方钳制）
        const f = this.feet[i];
        if (this.plantW > 0.5 && (i === 0 ? P[WPL] : P[WPR]) > 0.5 && f.sw && f.su > 0.02 && f.su < 0.9) continue;
        _v4.copy(leg.up.position).applyQuaternion(B.hips.quaternion).add(B.hips.position);
        const hx = ft.x - _v4.x, hz = ft.z - _v4.z;
        const reach = this.legReach;
        const h2 = hx * hx + hz * hz;
        const vmax = Math.sqrt(Math.max(0, reach * reach - h2));
        const need = _v4.y - (ft.y + vmax);
        if (need > drop) drop = need;
      }
      drop = Math.min(drop, 0.26);
      this.hipDrop = drop > this.hipDrop ? damp(this.hipDrop, drop, 40, dt) : damp(this.hipDrop, drop, 16, dt);
      B.hips.position.y -= Math.max(drop * 0.85, this.hipDrop);
      // 让摆动脚目标保持在腿的可达范围内（膝盖柔软，绝不锁死弹跳）
      for (let i = 0; i < 2; i++) {
        const leg = i === 0 ? this.limbs.legL : this.limbs.legR, ft = i === 0 ? this._fL : this._fR;
        _v4.copy(leg.up.position).applyQuaternion(B.hips.quaternion).add(B.hips.position);
        _v5.subVectors(ft, _v4); const d = _v5.length(), mxr = this.legReach * 0.97;
        if (d > mxr) ft.copy(_v4).addScaledVector(_v5, mxr / d);
      }
    }

    // ---- 躯干 FK
    B.spine.rotation.set(P[SPINE], P[SPINE + 1], P[SPINE + 2]);
    B.chest.rotation.set(P[CHEST], P[CHEST + 1], P[CHEST + 2]);
    B.neck.rotation.set(P[NECK], P[NECK + 1], P[NECK + 2]);
    B.clavL.rotation.set(P[CLAVL], P[CLAVL + 1], P[CLAVL + 2]);
    B.clavR.rotation.set(P[CLAVR], P[CLAVR + 1], P[CLAVR + 2]);
    B.uArmL.rotation.set(P[UARML], P[UARML + 1], P[UARML + 2]);
    B.uArmR.rotation.set(P[UARMR], P[UARMR + 1], P[UARMR + 2]);
    B.fArmL.rotation.set(P[FARML], P[FARML + 1], P[FARML + 2]);
    B.fArmR.rotation.set(P[FARMR], P[FARMR + 1], P[FARMR + 2]);
    B.handL.rotation.set(P[HANDL], P[HANDL + 1], P[HANDL + 2]);
    B.handR.rotation.set(P[HANDR], P[HANDR + 1], P[HANDR + 2]);

    // ---- 头部：稳定朝向（小孩空间偏航/俯仰）与 FK 头部混合
    _e1.set(P[HEAD], P[HEAD + 1], P[HEAD + 2], 'YXZ'); _q1.setFromEuler(_e1);
    if (P[STAB] > 0.001) {
      this._kidXform(B.neck, _v1, _q2);
      const tp = P[HIPS] + P[SPINE] + P[CHEST] + P[NECK], trl = P[HIPS + 2] + P[SPINE + 2] + P[CHEST + 2];
      _e1.set(-P[HLP] + P[HEAD] * 0.5 + tp * 0.4, P[HLY], P[HEAD + 2] + trl * 0.35, 'YXZ'); _q3.setFromEuler(_e1);
      _q2.invert().multiply(_q3);
      _q1.slerp(_q2, P[STAB]);
    } else if (Math.abs(P[HLY]) + Math.abs(P[HLP]) > 1e-4) {
      _e1.set(-P[HLP], P[HLY], 0, 'YXZ'); _q2.setFromEuler(_e1); _q1.premultiply(_q2);
    }
    B.head.quaternion.copy(_q1);

    // ---- 双腿：IK 到目标，膝盖朝向脚
    const hyw = P[HIPS + 1];
    for (let i = 0; i < 2; i++) {
      const leg = i === 0 ? this.limbs.legL : this.limbs.legR, sd = i === 0 ? 1 : -1;
      const ft = i === 0 ? this._fL : this._fR, fq = i === 0 ? this._fLq : this._fRq;
      _v1.set(0, 0, 1).applyQuaternion(fq); // 脚向前
      const kn = i === 0 ? KNEEL : KNEER;
      _pN.set(_v1.x * 0.7 + Math.sin(hyw) * 0.3 + 0.1 * sd + P[kn], 0.05 + P[kn + 1], _v1.z * 0.7 + Math.cos(hyw) * 0.3 + P[kn + 2]);
      _pT.copy(ft);
      this._solveLimb(leg, _pT, _pN, fq, 1, sd > 0 ? 2 : 3);
    }

    // ---- 先处理武器部件（军械库：animateWeapon），使手部跟随本帧的泵动 / 扳机
    const w = this.weapon; const d = w.def;
    this._animWeapon(dt, s, w);
    // ---- 武器锚点 → 右臂 IK
    _e1.set(P[ANCR], P[ANCR + 1], P[ANCR + 2], 'YXZ'); _aQ.setFromEuler(_e1);
    _aP.set(P[ANC], P[ANC + 1], P[ANC + 2]);
    // 跟随胸部（平移 / 旋转权重），使武器随躯干移动
    const fol = P[AFOLT] > 0.001 || P[AFOLR] > 0.001;
    if (fol) {
      this._kidXform(B.chest, _cP, _cQ);
      _q2.identity().slerp(_cQ, P[AFOLR]);
      _v1.subVectors(_aP, this.rest.chest).applyQuaternion(_q2).add(_cP);
      _aP.lerp(_v1, P[AFOLT]);
      _aQ.premultiply(_q2);
    }
    // 摆动（滞后于身体加速度 / 转向）——瞄准时抑制，使枪管保持准确；双枪锁定时无摆动
    const swW = lerp(1, 0.3, this.wAim) * (1 - this.lockW);
    const sx = spr(sp, S_WPX, clamp(-this.kax * 0.0011, -0.035, 0.035), 3.0, 0.34, dt);
    const sy = spr(sp, S_WPY, clamp(-this.vyS * 0.002, -0.03, 0.03), 3.4, 0.34, dt);
    const sz = spr(sp, S_WPZ, clamp(-this.kaz * 0.0011, -0.035, 0.035), 3.0, 0.34, dt);
    const rx = spr(sp, S_WRX, clamp(this.vyS * 0.01, -0.12, 0.12), 2.6, 0.32, dt);
    const ry = spr(sp, S_WRY, clamp(-this.yawRate * 0.035, -0.22, 0.22), 2.6, 0.38, dt);
    _aP.x += sx * swW; _aP.y += sy * swW; _aP.z += sz * swW;
    _e1.set(rx * swW, ry * swW, 0, 'YXZ'); _q2.setFromEuler(_e1); _aQ.premultiply(_q2);
    // 后坐力：沿枪管后踢 + 枪口上跳 + 抖动
    _v1.set(0, 0, -this.rcZ).applyQuaternion(_aQ); _aP.add(_v1);
    _e1.set(-this.rcP, sp[S_RCY], sp[S_RCR], 'YXZ'); _q2.setFromEuler(_e1); _aQ.multiply(_q2);
    _q2.copy(_aQ).multiply(d.handR.quat);
    _pT.copy(d.handR.pos).applyQuaternion(_aQ).add(_aP);
    _pN.set(P[POLER], P[POLER + 1], P[POLER + 2]);
    if (P[IKR] > 0.001) this._solveLimb(this.limbs.armR, _pT, _pN, _q2, P[IKR], 1);
    w.pivot.rotation.set(P[SPIN], 0, 0);
    if (this.dual) {
      // ---- 双持：左拳在镜像锚点处握自己的手枪（自己的镜像摆动 + 自己的后坐）
      const wl = w.left;
      _e1.set(P[ANLR], P[ANLR + 1], P[ANLR + 2], 'YXZ'); _aQ.setFromEuler(_e1);
      _aP.set(P[ANL], P[ANL + 1], P[ANL + 2]);
      if (fol) {
        _q2.identity().slerp(_cQ, P[AFOLR]);
        _v1.subVectors(_aP, this.rest.chest).applyQuaternion(_q2).add(_cP);
        _aP.lerp(_v1, P[AFOLT]);
        _aQ.premultiply(_q2);
      }
      _aP.x += sx * swW; _aP.y += sy * swW; _aP.z += sz * swW;
      _e1.set(rx * swW, ry * swW, 0, 'YXZ'); _q2.setFromEuler(_e1); _aQ.premultiply(_q2);
      _v1.set(0, 0, -this.rcZ2).applyQuaternion(_aQ); _aP.add(_v1);
      _e1.set(-this.rcP2, -sp[S_RCY2], 0, 'YXZ'); _q2.setFromEuler(_e1); _aQ.multiply(_q2);
      _q2.copy(_aQ).multiply(d.handL.quat);
      _pT.copy(d.handL.pos).applyQuaternion(_aQ).add(_aP);
      if (P[LTW] > 0.001) _pT.lerp(_v6.set(P[LTGT], P[LTGT + 1], P[LTGT + 2]), P[LTW]);
      _pN.set(P[POLEL], P[POLEL + 1], P[POLEL + 2]);
      const wgt = clamp(Math.max(P[IKL], P[LTW]), 0, 1) * (1 - this.bombSwap);
      if (wgt > 0.001) this._solveLimb(this.limbs.armL, _pT, _pN, P[LTW] > 0.5 ? null : _q2, wgt, 0);
      wl.pivot.rotation.set(-P[SPIN], 0, 0);
      // 墨斑炸弹需要左拳：持握期间手枪缩小让位，投掷后弹回
      const k = 1 - this.bombSwap;
      wl.pivot.scale.setScalar(Math.max(0.001, k < 1 ? backOut(k, 2) : 1));
      wl.pivot.visible = k > 0.01;
    } else if (P[IKL] > 0.001 || P[LTW] > 0.001) {
      // 左臂 → 前握把、显式目标（胯 / 护目镜 / 墨罐），或自由 FK
      this._kidXform(B.handR, _v3, _q3);
      _v4.copy(w.pivot.position).applyQuaternion(_q3).add(_v3); _q4.copy(_q3).multiply(w.pivot.quaternion);
      _v5.copy(w.off.position).applyQuaternion(_q4).add(_v4); _q5.copy(_q4).multiply(w.off.quaternion);
      _pT.copy(d.handL.pos); if (w.pump) _pT.z -= 0.036 * w.pump;   // 爆破枪：支撑手拉动枪泵
      _pT.applyQuaternion(_q5).add(_v5);
      _q2.copy(_q5).multiply(d.handL.quat);
      if (P[LTW] > 0.001) {
        _pT.lerp(_v6.set(P[LTGT], P[LTGT + 1], P[LTGT + 2]), P[LTW]);
        const wgt = Math.max(P[IKL], P[LTW]);
        _pN.set(P[POLEL], P[POLEL + 1], P[POLEL + 2]);
        this._solveLimb(this.limbs.armL, _pT, _pN, P[IKL] > P[LTW] ? _q2 : null, wgt, 0);
      } else {
        _pN.set(P[POLEL], P[POLEL + 1], P[POLEL + 2]);
        this._solveLimb(this.limbs.armL, _pT, _pN, _q2, P[IKL], 0);
        // 仍然够不到前握把时（陡角瞄准、俯仰快速变化）：向握把前伸肩部并
        // 在同一帧重新求解，使支撑手永不明显脱离枪身
        this.ikErrPre = this.ikErr[0];
        if (P[IKL] > 0.5 && this.ikErr[0] > 0.0005) {
          const cy = B.clavL.rotation.y;
          for (let it = 0; it < 3 && this.ikErr[0] > 0.0005 && B.clavL.rotation.y > cy - 0.55; it++) {
            const extra = clamp(this.ikErr[0] * 12, 0, 0.3);
            B.clavL.rotation.y -= extra; B.clavL.rotation.x -= extra * 0.35;
            _pN.set(P[POLEL], P[POLEL + 1], P[POLEL + 2]);
            this._solveLimb(this.limbs.armL, _pT, _pN, _q2, P[IKL], 0);
          }
        }
      }
    }

    // ---- 面部
    this._applyFace(P, dt);
    // ---- 头发次级运动
    this._updateHair(dt);
    // ---- 墨罐晃动（墨水液面晃动 + 玻璃内液面倾斜）
    this._updateTank(dt);
    // ---- 抖动骨骼（docs/RIG.md）：脚趾、T 恤下摆、背包摆动、耳朵
    this._applyJiggle(P, dt);
    // ---- 手部：握住武器 / 炸弹，空闲时放松，由姿态层给出拳头与张开手掌
    this._applyFingers(P, dt);
    // ---- 记录脚实际所在位置（世界坐标），以便空中 / 舞蹈后无缝重新落脚
    this.kid.updateMatrix();
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i], bone = i === 0 ? B.footL : B.footR;
      this._kidXform(bone, _v1, _q1);
      _v1.applyMatrix4(this.kid.matrix); // 根空间
      f.disp.set(R.x + _v1.x * c + _v1.z * sn, R.y + Math.max(0, _v1.y - ANKLE_H), R.z - _v1.x * sn + _v1.z * c);
      _v2.set(0, 0, 1).applyQuaternion(_q1).applyQuaternion(this.kid.quaternion);
      f.dispYaw = this.yaw + Math.atan2(_v2.x, _v2.z); f.dispOK = true;
    }
  }

  _applyFace(P, dt) {
    const B = this.bones;
    const sqz = clamp(P[SQUINT], 0, 1);
    const open = Math.max(0.07, (P[EYE] - 0.22 * sqz) * (1 - 0.94 * this.blinkK));
    const openR = Math.max(0.07, open * (1 - 0.93 * clamp(P[WINK], 0, 1)));
    B.eyeL.scale.set(1 + 0.06 * (1 - open), open, 1);
    B.eyeR.scale.set(1 + 0.06 * (1 - openR), openR, 1);
    B.browL.rotation.z = -P[BROW] * 0.42; B.browR.rotation.z = P[BROW] * 0.42;
    B.browL.position.y = this.faceRest.browL.y + P[BROWY] * 0.008 - 0.004 * sqz + (1 - open) * -0.004;
    B.browR.position.y = this.faceRest.browR.y + P[BROWY] * 0.008 - 0.004 * sqz + (1 - openR) * -0.004;
    const mo = clamp(P[MOPEN], 0, 1);
    this.u.uMouth.value.set(clamp(P[MCURVE], -1.2, 1.2), clamp(P[MWIDTH], 0.2, 1.4), mo, P[MTILT]);
    this.u.uLook.value.set(clamp(P[LOOKX], -0.4, 0.4) * 0.55, clamp(P[LOOKY], -0.4, 0.4) * 0.5);
    // 可选骨骼
    const xb = this.xb;
    if (xb.jaw) xb.jaw.rotation.x = mo * 0.35;
    if (xb.cheekL || xb.cheekR) {
      const mc = P[MCURVE];
      const smile = clamp(clamp((mc - 0.3) / 0.6, 0, 1) * (1 - 0.4 * mo) + (mc > 0.3 ? clamp(mo - 0.35, 0, 1) * 0.9 : 0), 0, 1);
      const pout = clamp((-mc - 1.2) / 0.4, 0, 1);
      const puff = clamp(Math.max(smile, pout * 0.85) + 0.3 * sqz, 0, 1);
      for (let c = 0; c < 2; c++) {
        const b = c === 0 ? xb.cheekL : xb.cheekR, r = this.cheekRest[c]; if (!b) continue;
        b.position.set(r.x, r.y + 0.0035 * smile + 0.001 * pout, r.z); b.scale.setScalar(1 + 0.06 * puff);
      }
    }
    if (xb.lidL) xb.lidL.rotation.x = (1 - open) * 1.2;
    if (xb.lidR) xb.lidR.rotation.x = (1 - openR) * 1.2;
  }

  _applyJiggle(P, dt) {
    const xb = this.xb, sp = this.sp;
    // 脚跟抬起时脚趾保持贴地（着地脚；姿态脚仅在触地时如此）
    for (let i = 0; i < 2; i++) {
      const toe = i === 0 ? xb.toeL : xb.toeR; if (!toe) continue;
      const f = this.feet[i];
      const wp = (i === 0 ? P[WPL] : P[WPR]) * this.plantW * (this.feetValid ? 1 : 0);
      const onGnd = f.planted || !f.sw ? 1 : Math.max(0, 1 - f.su * 5);
      const FO = i === 0 ? FOOTL : FOOTR, FR = i === 0 ? FOOTLR : FOOTRR;
      const posed = P[FR] * sstep(0.05, 0.005, P[FO + 1] - ANKLE_H);
      toe.rotation.x = -clamp(lerp(posed, f.pitch * onGnd, wp), 0, 0.5);
    }
    // T 恤下摆：随速度 / 加速度向后拖，刹车时向前摆，下落时张开，向侧摆动
    if (xb.hemF || xb.hemB || xb.hem) {
      const fl = spr(sp, S_HEMP, clamp(this.kaz * 0.005 + this.gs * 0.022 * this.gaitW, -0.3, 0.3), 3.0, 0.2, dt);
      const lift = spr(sp, S_HEMV, clamp(-this.vyS * 0.018, -0.1, 0.25), 3.4, 0.25, dt);
      const lat = spr(sp, S_HEMR, clamp(-this.kax * 0.005, -0.15, 0.15), 3.0, 0.25, dt);
      const flut = 0.05 * Math.sin(TAU * 2 * this.phase + 0.7) * this.gaitW * this.runW;
      if (xb.hemF) xb.hemF.rotation.set(clamp(Math.min(0, fl) - Math.max(0, lift) - Math.max(0, flut), -0.25, 0), 0, lat);
      if (xb.hemB) xb.hemB.rotation.set(clamp(Math.max(0, fl) + Math.max(0, lift) + Math.max(0, -flut), 0, 0.25), 0, lat);
      if (xb.hem) xb.hem.rotation.set(clamp(fl, -0.25, 0.25), 0, lat);
    }
    // 背包：挂在肩带上——加速时底部向后摆，向侧摇摆，随步伐弹动
    if (xb.tank) {
      if (!this._tankRest) this._tankRest = xb.tank.position.clone();
      const bob = this.gaitW * this.runW * Math.cos(TAU * 2 * (this.phase - this.duty * 0.5));
      const ty = spr(sp, S_TKY, clamp(-this.headAcc.y * 0.001, -0.012, 0.012), 4.5, 0.22, dt);
      const rx = spr(sp, S_TKX, clamp(this.kaz * 0.0022 + 0.035 * bob - this.vyS * 0.004, -0.12, 0.12), 3.0, 0.26, dt);
      const rz = spr(sp, S_TKZ, clamp(-this.kax * 0.002 + 0.02 * Math.sin(TAU * this.phase) * this.gaitW, -0.1, 0.1), 3.0, 0.26, dt);
      xb.tank.position.set(this._tankRest.x, this._tankRest.y + ty, this._tankRest.z);
      xb.tank.rotation.set(rx, 0, rz);
    }
    // 耳朵：随情绪竖起 / 下垂，滞后于转头，受击和落地时弹动，偶尔抽动
    if (xb.earL || xb.earR) {
      this.earT -= dt;
      if (this.earT <= 0) { this.earT = 3 + this.rng() * 6; const e = this.rng() < 0.5 ? S_EARL : S_EARR; sp[e + 1] += this.rng() < 0.7 ? 5 : -4; }
      const e = clamp(P[EARS], -1, 1), base = e >= 0 ? 0.2 * e : 0.3 * e; // 左耳约定：+ 竖起，− 下垂
      sp[S_EARL + 1] += (this.headRY * 1.2 - this.headRZ * 1.6) * 60 * dt; sp[S_EARR + 1] += (-this.headRY * 1.2 - this.headRZ * 1.6) * 60 * dt;
      const aL = spr(sp, S_EARL, base, 3.6, 0.2, dt), aR = spr(sp, S_EARR, base, 3.6, 0.2, dt);
      if (xb.earL) xb.earL.rotation.z = clamp(aL, -0.45, 0.35);
      if (xb.earR) xb.earR.rotation.z = -clamp(aR, -0.45, 0.35);
    }
  }

  // 可动手指（docs/RIG.md → Fingers）。h：−1 握拳 · 0 握持（静止）· 1 放松 · 2 张开。卷曲绕局部 Z
  // （左侧 + 为张开，右侧镜像）；展开绕局部 X（两侧符号相同）。握住的武器或炸弹强制为 0。
  _applyFingers(P, dt) {
    const bombOn = this.bomb && this.bomb.group.visible;
    const gL = Math.max(clamp(P[IKL], 0, 1) * (1 - clamp(P[LTW], 0, 1)), bombOn ? 1 : 0);
    this.handS[0] = damp(this.handS[0], clamp(lerp(P[HANDPL], 0, gL), -1, 2), 20, dt);
    this.handS[1] = damp(this.handS[1], clamp(P[HANDPR], -1, 2), 20, dt);
    for (let sd = 0; sd < 2; sd++) {
      const F = this.fing[sd]; if (!F) continue;
      const side = sd === 0 ? 1 : -1, h = this.handS[sd];
      const f1 = hk(h, -0.35, 0, 0.45, 0.9), f2 = hk(h, -0.5, 0, 0.35, 0.75);
      const relaxW = clamp(h, 0, 1) * clamp(2 - h, 0, 1), openW = clamp(h - 1, 0, 1);
      const life = 0.025 * Math.sin(this.t * 0.9 + sd * 2.1) * relaxW;
      // 扣扳机的手指：右手食指随武器扳机片收紧（仅握持时）
      const trig = sd === 1 && this.weapon ? (this.weapon.trig || 0) * clamp(1 - Math.abs(h), 0, 1) : 0;
      for (let k = 0; k < 4; k++) {
        const casc = (k - 1.5) * 0.07 * relaxW; // 小指侧比食指侧略微多卷
        const sq = k === 0 ? trig : 0;
        F.f1[k].rotation.set(FINGER_SPREAD[k] * (openW + 0.35 * relaxW), 0, side * (f1 - casc + life - 0.3 * sq));
        F.f2[k].rotation.set(0, 0, side * (f2 - casc * 0.8 + life * 0.5 - 0.35 * sq));
      }
      F.t1.rotation.set(hk(h, 0, 0, 0.35, 0.55), side * hk(h, -0.1, 0, 0, 0), side * hk(h, 0.12, 0, 0, 0));
      F.t2.rotation.set(0, 0, side * hk(h, 0.3, 0, -0.25, -0.5));
    }
  }

  _updateTank(dt) {
    const sp = this.sp, T = this.tank;
    // 晃动由身体加速度（小孩空间）驱动，像液体一样滞后并振荡
    const tx = spr(sp, S_TANKX, clamp(this.kax * 0.004, -0.1, 0.1), 1.6, 0.14, dt);
    const tz = spr(sp, S_TANKZ, clamp(-this.kaz * 0.004, -0.1, 0.1), 1.6, 0.14, dt);
    const tl = spr(sp, S_TANKL, 0, 2.4, 0.18, dt);
    this.slosh = Math.hypot(tx, tz);
    const f = T.fill;
    f.rotation.set(clamp(tz, -0.06, 0.06), 0, clamp(tx, -0.06, 0.06));
    const lvl = Math.max(0.004, this.inkS * (1 + clamp(tl * 0.06, -0.08, 0.08)));
    f.scale.set(1 - this.slosh * 0.03, lvl * T.h, 1 - this.slosh * 0.03);
    f.visible = this.inkS > 0.005;
  }

  /** 骨骼的小孩空间变换（向上遍历到 this.kid；忽略骨骼缩放）。 */
  _kidXform(bone, pos, quat) {
    pos.set(0, 0, 0); quat.identity();
    let o = bone;
    while (o && o !== this.kid) { pos.applyQuaternion(o.quaternion).add(o.position); quat.premultiply(o.quaternion); o = o.parent; }
    return pos;
  }

  /** 小孩空间中的解析两骨 IK。target = 末端骨骼原点，pole = 弯曲方向，endQuat = 小孩空间末端朝向。 */
  _solveLimb(L, target, pole, endQuat, weight, errSlot) {
    if (endQuat) _sEnd.copy(endQuat);
    _sT.copy(target); _sPole.copy(pole);
    this._kidXform(L.up.parent, _sP, _sQp);
    _pA.copy(L.up.position).applyQuaternion(_sQp).add(_sP);
    const a = L.a, b = L.b;
    _pD.subVectors(_sT, _pA);
    let dist = _pD.length();
    const dmin = Math.abs(a - b) + 1e-3, dmax = (a + b) * 0.9995;
    this.ikErr[errSlot] = Math.max(0, dist - dmax);
    dist = clamp(dist, dmin, dmax);
    _pD.normalize();
    const cosA = clamp((a * a + dist * dist - b * b) / (2 * a * dist), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
    _pN.copy(_sPole).addScaledVector(_pD, -_sPole.dot(_pD));
    if (_pN.lengthSq() < 1e-8) { _pN.set(0, 0, 1).addScaledVector(_pD, -_pD.z); }
    _pN.normalize();
    _pE.copy(_pA).addScaledVector(_pD, a * cosA).addScaledVector(_pN, a * sinA);
    _sT.copy(_pA).addScaledVector(_pD, dist);
    _pH.crossVectors(_pN, _pD).normalize();
    _by.copy(_pE).sub(_pA).normalize();
    _bz.crossVectors(_by, _pH);
    _m1.makeBasis(_by, _pH, _bz).multiply(L.Mu0T);
    _sQa.setFromRotationMatrix(_m1);
    _sQb.copy(_sQp).invert().multiply(_sQa);
    L.up.quaternion.slerp(_sQb, weight);
    _by.copy(_sT).sub(_pE).normalize();
    _bz.crossVectors(_by, _pH);
    _m2.makeBasis(_by, _pH, _bz).multiply(L.Mf0T);
    _sQa.setFromRotationMatrix(_m2);
    _sQp.multiply(L.up.quaternion);
    _sQb.copy(_sQp).invert().multiply(_sQa);
    L.lo.quaternion.slerp(_sQb, weight);
    if (endQuat) {
      _sQp.multiply(L.lo.quaternion);
      _sQb.copy(_sQp).invert().multiply(_sEnd);
      L.end.quaternion.slerp(_sQb, weight);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 头发：每缕弹簧链，由头部惯性（线性 + 角向）、阻力和重力驱动；“朝向头部内部”的
  // 弯曲分量会被去除，使发丝永不穿过头骨摆动。
  // ---------------------------------------------------------------------------------------------
  _updateHair(dt) {
    const B = this.bones;
    this.model.updateWorldMatrix(true, false);
    this.kid.updateMatrix(); this.kid.matrixWorld.multiplyMatrices(this.model.matrixWorld, this.kid.matrix);
    this._kidXform(B.head, _v2, _q1);
    _v1.copy(HEAD_CTR).applyQuaternion(_q1).add(_v2);
    _v1.applyMatrix4(this.kid.matrixWorld); // 头部中心，世界坐标
    this.kid.matrixWorld.decompose(_v3, _q3, _v4);
    _q2.copy(_q3).multiply(_q1); // 头部世界四元数
    if (!this.headInit || dt <= 0) {
      this.headPrevPos.copy(_v1); this.headPrevVel.set(0, 0, 0); this.headVel.set(0, 0, 0); this.headPrevQuat.copy(_q2); this.headInit = true;
      if (dt <= 0) return;
    }
    _v3.subVectors(_v1, this.headPrevPos).divideScalar(dt);
    if (_v3.lengthSq() > 900) _v3.setLength(30);
    _v4.subVectors(_v3, this.headPrevVel).divideScalar(dt);
    if (_v4.length() > 34) _v4.setLength(34); // 引擎的瞬时加速度（58 m/s²）会把发丝甩平
    this.headAcc.lerp(_v4, 1 - Math.exp(-dt * 24));
    this.headVel.lerp(_v3, 1 - Math.exp(-dt * 12));
    this.headPrevPos.copy(_v1); this.headPrevVel.copy(_v3);
    // 表观重力 + 空气阻力，在头部空间（相对静止的增量）
    const g = 9.8;
    _v5.set(0, -g, 0).sub(this.headAcc).addScaledVector(this.headVel, -0.55);
    _q4.copy(_q2).invert();
    _v5.applyQuaternion(_q4);
    _v5.y += g;
    // 头部旋转增量（局部）
    _q5.copy(this.headPrevQuat).invert().multiply(_q2);
    if (_q5.w < 0) { _q5.x = -_q5.x; _q5.y = -_q5.y; _q5.z = -_q5.z; _q5.w = -_q5.w; }
    const sAng = 2 * Math.acos(clamp(_q5.w, -1, 1));
    const sn = Math.sqrt(Math.max(1e-12, 1 - _q5.w * _q5.w));
    const rx = (_q5.x / sn) * sAng, ry = (_q5.y / sn) * sAng, rz = (_q5.z / sn) * sAng;
    this.headRY = clamp(ry, -0.2, 0.2); this.headRZ = clamp(rz, -0.2, 0.2);
    this.headPrevQuat.copy(_q2);
    const t = this.t;
    const steps = dt > 1 / 45 ? 2 : 1; const h = dt / steps;
    const GAIN = 0.5, GAIN1 = 0.3, GAIN2 = 0.2;
    const hx = this.hx, hv = this.hv, hin = this.hairIn;
    for (let si = 0; si < this.hairMeta.length; si++) {
      const m = this.hairMeta[si];
      const ux = m.dir.x, uy = m.dir.y, uz = m.dir.z;
      let tx = uy * _v5.z - uz * _v5.y, ty = uz * _v5.x - ux * _v5.z, tz = ux * _v5.y - uy * _v5.x;
      const gk = (m.G * 0.075) * clamp(m.len / 0.22, 0.4, 1.6);
      tx *= gk; ty *= gk * 0.3; tz *= gk;
      const tl = Math.hypot(tx, ty, tz); if (tl > 0.72) { tx *= 0.72 / tl; ty *= 0.72 / tl; tz *= 0.72 / tl; }
      // 免碰撞：去除会使发丝移入头部的弯曲分量（w = dir × in）
      const ix = hin[si * 3], iy = hin[si * 3 + 1], iz = hin[si * 3 + 2];
      const wx = uy * iz - uz * iy, wy = uz * ix - ux * iz, wz = ux * iy - uy * ix;
      const ww = wx * wx + wy * wy + wz * wz;
      const breeze = 0.03 * Math.sin(t * 1.7 + si * 1.3) + 0.012 * Math.sin(t * 4.3 + si * 2.1);
      for (let k = 0; k < HAIR_SEGS; k++) {
        const i = (si * HAIR_SEGS + k) * 3;
        const gain = k === 0 ? GAIN : k === 1 ? GAIN1 : GAIN2;
        const ine = (k === 0 ? 0.55 : k === 1 ? 0.3 : 0.15) * clamp(1.2 - m.K * 0.3, 0.3, 1);
        hx[i] -= rx * ine; hx[i + 1] -= ry * ine * 0.5; hx[i + 2] -= rz * ine;
        const K = 170 * m.K * (k === 0 ? 1 : k === 1 ? 0.75 : 0.55) / clamp(m.len / 0.22, 0.6, 1.6); const D = 2 * 0.28 * Math.sqrt(K);
        let gx = tx * gain + breeze * 0.3, gy = ty * gain, gz = tz * gain + breeze * 0.5;
        for (let n = 0; n < steps; n++) {
          hv[i] += (K * (gx - hx[i]) - D * hv[i]) * h;
          hv[i + 1] += (K * (gy - hx[i + 1]) - D * hv[i + 1]) * h;
          hv[i + 2] += (K * (gz - hx[i + 2]) - D * hv[i + 2]) * h;
          hx[i] += hv[i] * h; hx[i + 1] += hv[i + 1] * h; hx[i + 2] += hv[i + 2] * h;
        }
        if (ww > 1e-6) {
          const into = (hx[i] * wx + hx[i + 1] * wy + hx[i + 2] * wz) / ww;
          if (into > 0.05) { const e = into - 0.05; hx[i] -= wx * e; hx[i + 1] -= wy * e; hx[i + 2] -= wz * e; const vi = (hv[i] * wx + hv[i + 1] * wy + hv[i + 2] * wz) / ww; if (vi > 0) { hv[i] -= wx * vi; hv[i + 1] -= wy * vi; hv[i + 2] -= wz * vi; } }
        }
        hx[i] = clamp(hx[i], -0.75, 0.75); hx[i + 1] = clamp(hx[i + 1], -0.75, 0.75); hx[i + 2] = clamp(hx[i + 2], -0.75, 0.75);
        const bone = this.hairBones[si * HAIR_SEGS + k];
        const ax = hx[i], ay = hx[i + 1], az = hx[i + 2];
        const ang = Math.hypot(ax, ay, az);
        if (ang > 1e-6) bone.quaternion.setFromAxisAngle(_v6.set(ax / ang, ay / ang, az / ang), ang); else bone.quaternion.identity();
      }
      // 棒状尖端：再增加一级更柔软的段，沿最后一段的弯曲方向继续弯（鞭状随动）
      const tip = this.hairTips[si];
      if (tip) {
        const j = si * 3, i2 = (si * HAIR_SEGS + 2) * 3, px = this.tipX, pv = this.tipV;
        px[j] -= rx * 0.12; px[j + 1] -= ry * 0.06; px[j + 2] -= rz * 0.12;
        const K = 95 * m.K / clamp(m.len / 0.22, 0.6, 1.6), D = 2 * 0.2 * Math.sqrt(K);
        const gx = hx[i2] * 0.45 + tx * 0.12 + breeze * 0.25, gy = hx[i2 + 1] * 0.3 + ty * 0.1, gz = hx[i2 + 2] * 0.45 + tz * 0.12 + breeze * 0.35;
        for (let n = 0; n < steps; n++) {
          pv[j] += (K * (gx - px[j]) - D * pv[j]) * h; pv[j + 1] += (K * (gy - px[j + 1]) - D * pv[j + 1]) * h; pv[j + 2] += (K * (gz - px[j + 2]) - D * pv[j + 2]) * h;
          px[j] += pv[j] * h; px[j + 1] += pv[j + 1] * h; px[j + 2] += pv[j + 2] * h;
        }
        px[j] = clamp(px[j], -0.4, 0.4); px[j + 1] = clamp(px[j + 1], -0.4, 0.4); px[j + 2] = clamp(px[j + 2], -0.4, 0.4);
        const ang = Math.hypot(px[j], px[j + 1], px[j + 2]);
        if (ang > 1e-6) tip.quaternion.setFromAxisAngle(_v6.set(px[j] / ang, px[j + 1] / ang, px[j + 2] / ang), ang); else tip.quaternion.identity();
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 鱿鱼形态：变形弹跳、带预备的干地小跳、海豚式弧线、游泳波动、攀爬扭动、眨眼。
  // ---------------------------------------------------------------------------------------------
  _updateSquid(dt, s) {
    const sq = this.squid, sp = this.sp;
    if (this.sqScale <= 0.001) { this.sqInit = false; return; }
    const form = this.form === 'kid' ? (this.formPrev === 'kid' ? 'squid' : this.formPrev) : this.form;
    const t = this.t; const v = this.hs;
    this.u.uTime.value = t;
    const p = _v1, q = _q1;
    let wigAmp = 0.012, wigFreq = 9;
    let local = false;
    let sy = 1, sxz = 1;
    const airborne = !this.grounded;
    if (form === 'climb' && s.wallNormal) {
      // 腹部（+Z）贴墙，外套膜（+Y）沿墙向上，攀爬时左右扭动
      const n = _v2.copy(s.wallNormal).normalize();
      _by.copy(UP).addScaledVector(n, -UP.dot(n));
      if (_by.lengthSq() < 1e-4) _by.set(0, 0, 1);
      _by.normalize(); _bz.copy(n).negate(); _bx.crossVectors(_by, _bz).normalize();
      _m1.makeBasis(_bx, _by, _bz); _q2.setFromRotationMatrix(_m1);
      const climbV = Math.min(1, Math.abs(this.vyS) / 5 + v / 6);
      _q3.setFromAxisAngle(_bz, Math.sin(t * 11) * 0.16 * climbV);
      _q2.premultiply(_q3);
      this.root.updateWorldMatrix(true, false);
      this.model.updateWorldMatrix(false, false);
      this.model.matrixWorld.decompose(_v3, _q3, _v4);
      q.copy(_q3).invert().multiply(_q2);
      _v5.copy(this.root.getWorldPosition(_v5)).addScaledVector(UP, 0.26 + 0.025 * Math.sin(t * 14) * climbV).addScaledVector(n, -this.climbInset - 0.07);
      _v5.addScaledVector(_bx, 0.022 * Math.sin(t * 5.5) * climbV);
      this.model.worldToLocal(p.copy(_v5));
      sy = 1 + 0.1 * climbV + 0.05 * Math.sin(t * 14) * climbV; sxz = 1 / Math.sqrt(sy);
      wigAmp = 0.014 + 0.022 * climbV; wigFreq = 10 + 8 * climbV;
      local = true;
    } else if (form === 'swim' && !airborne) {
      if (v > 0.3) this.sqYaw = dampAngle(this.sqYaw, Math.atan2(this.mdx, this.mdz), 10, dt);
      const sv = Math.min(1, v / 11);
      const und = Math.sin(t * lerp(5, 14, sv));
      this.sqRoll = damp(this.sqRoll, clamp(-this.yawRate * 0.08, -0.5, 0.5), 6, dt);
      _e1.set(Math.PI / 2 + 0.06 * und * sv, this.sqYaw + 0.1 * Math.sin(t * lerp(4, 11, sv) + 1) * sv, this.sqRoll + und * 0.12 * Math.min(1, v / 4), 'YXZ'); q.setFromEuler(_e1);
      p.set(0, -0.085 + 0.012 * Math.sin(t * 5), 0);
      _v2.set(0, -0.12, 0).applyQuaternion(q); p.add(_v2);
      sy = 1 + 0.2 * sv + 0.03 * und * sv; sxz = 1 / Math.sqrt(sy);
      wigAmp = 0.02 + 0.03 * sv; wigFreq = 12 + 8 * sv;
      local = true;
    } else if (airborne && (this.hs > 3 || form === 'swim' || this.formPrev === 'climb')) {
      // 海豚弧线：外套膜跟随飞行轨迹（上升鼻朝上，下落鼻朝下），沿轨迹拉伸
      const pit = Math.atan2(this.vyS, Math.max(this.hs, 0.5));
      if (v > 0.3) this.sqYaw = dampAngle(this.sqYaw, Math.atan2(this.mdx, this.mdz), 8, dt);
      _e1.set(Math.PI / 2 - pit, this.sqYaw, 0, 'YXZ'); q.setFromEuler(_e1);
      p.set(0, 0.22, 0);
      const sv = Math.min(1, Math.hypot(this.hs, this.vyS) / 10);
      sy = 1 + 0.22 * sv; sxz = 1 / Math.sqrt(sy);
      wigAmp = 0.03; wigFreq = 16;
    } else {
      // 干地鱿鱼：小跳（预备挤压 → 空中拉伸 → 啪地落地），或待机上下浮动
      let hop = 0, tilt = 0;
      if (!airborne && v > 0.25) {
        this.hopPhase += dt * (v / 0.72);
        const hp = frac(this.hopPhase);
        const k = Math.min(1, v / 1.5);
        const airU = clamp((hp - 0.14) / 0.72, 0, 1);
        hop = 0.14 * Math.sin(Math.PI * airU) * k;
        tilt = (0.3 * Math.cos(Math.PI * airU) - 0.1) * k;
        const anti = hp < 0.14 ? Math.sin(Math.PI * hp / 0.14) : 0;
        const land = hp > 0.86 ? Math.sin(Math.PI * (hp - 0.86) / 0.14) : 0;
        sy = 1 - 0.2 * anti * k + 0.16 * Math.sin(Math.PI * airU) * k - 0.16 * land * k;
        if (v > 0.3) this.sqYaw = dampAngle(this.sqYaw, Math.atan2(this.mdx, this.mdz), 10, dt);
      } else if (airborne) {
        this.hopPhase = 0;
        sy = 1 + clamp(Math.abs(this.vyS) * 0.022, 0, 0.24);
        tilt = clamp(-this.vyS * 0.03, -0.3, 0.3);
      } else {
        this.hopPhase = 0;
        sy = 1 + 0.035 * Math.sin(t * 3.1) + 0.012 * Math.sin(t * 7.3);
        this.sqYaw = dampAngle(this.sqYaw, 0, 3, dt);
      }
      const sqy = spr(sp, S_SQY, 0, 5, 0.3, dt), sqp = spr(sp, S_SQP, 0, 4, 0.35, dt);
      sy *= 1 + clamp(sqy, -0.3, 0.3);
      tilt += sqp * 0.3;
      _e1.set(tilt, this.sqYaw, 0.05 * Math.sin(t * 2.3), 'YXZ'); q.setFromEuler(_e1);
      p.set(0, 0.165 + hop, 0);
      sxz = 1 / Math.sqrt(sy);
      wigAmp = 0.014 + 0.014 * Math.min(1, v); wigFreq = 7 + 6 * Math.min(1, v);
    }
    // 变形手势（见 _updateFormScales）：进入时墨滩 → 拉伸 → 摇晃，退出时下蹲 → 上窜
    sy *= this.sqSY; sxz *= this.sqSXZ;
    sq.pivot.scale.set(sxz, sy, sxz);
    if (!this.sqInit) { this.sqPos.copy(p); this.sqQuat.copy(q); this.sqInit = true; }
    const k = 1 - Math.exp(-dt * 26);
    this.sqPos.lerp(p, k); this.sqQuat.slerp(q, k);
    sq.pivot.position.copy(this.sqPos); sq.pivot.quaternion.copy(this.sqQuat);
    const pop = this.sqScale;
    this.squidRoot.scale.setScalar(Math.max(0.001, pop));
    this.squidRoot.position.set(0, 0, 0);
    this.u.uWig.value.set(wigAmp, wigFreq, clamp(v / 11, 0, 1));
    // 眨眼（眼睛绕其中心压扁）
    const bk = this.blinkK;
    sq.eyes.scale.set(1, Math.max(0.08, 1 - 0.92 * bk), 1); sq.eyes.position.y = 0.09 * (1 - sq.eyes.scale.y);
    const ghost = local && this.isLocal;
    sq.ghost.visible = ghost;
    this.mats.squid.transparent = false;
    sq.eyes.visible = !(local && !this.isLocal);
    sq.dark.visible = sq.eyes.visible;
    if (!this.kidForm) this._squidBlink(dt);
  }

  _squidBlink(dt) {
    this.blinkT -= dt;
    if (this.blinkPh < 0 && this.blinkT <= 0) { this.blinkPh = 0; this.blinkT = 1.5 + this.rng() * 3.5; }
    if (this.blinkPh >= 0) { this.blinkPh += dt / 0.15; if (this.blinkPh >= 1) this.blinkPh = -1; }
    const bp = this.blinkPh;
    this.blinkK = bp < 0 ? 0 : bp < 0.32 ? easeIn(bp / 0.32) : bp < 0.45 ? 1 : 1 - easeOut((bp - 0.45) / 0.55);
  }

  // ---------------------------------------------------------------------------------------------
  _updateMaterials(dt, s) {
    const t = this.t; const u = this.u;
    const fl = s.invuln ? 0.22 * (0.5 + 0.5 * Math.sin(t * TAU * 6)) : 0;
    u.uFlash.value.setRGB(fl, fl, fl);
    const pul = 0.5 + 0.5 * Math.sin(t * TAU * 1.6);
    const gl = this.wGlow * (0.35 + 0.45 * pul);
    u.uGlow.value.copy(this.color).multiplyScalar(gl);
    const blink = this.wLow * (0.5 + 0.5 * Math.sin(t * TAU * 3.2));
    this.mats.fill.emissive.copy(this.color).multiplyScalar(0.12 + 0.9 * blink + 0.3 * this.wGlow * pul);
    if (!this.kid.visible) { const f = this.tank.fill; f.scale.y = Math.max(0.004, this.inkS) * this.tank.h; f.visible = this.inkS > 0.005; }
    const ch = this.weaponKind === 'charger' ? this.charge : 0;
    const full = ch >= 0.995 ? 0.5 + 0.5 * Math.sin(t * TAU * 8) : 0;
    this.mats.glow.emissiveIntensity = 0.15 + 2.6 * ch * ch + 1.5 * full + 3 * this.chargeFlash;
  }
}

export { WEAPON_KINDS };
