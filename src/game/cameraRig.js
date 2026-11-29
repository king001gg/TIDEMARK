// 相机装置：第三人称跟随、死亡观战、电影化路径、环绕、裁判俯瞰。
//
// 跟随：支点通过临界阻尼弹簧朝角色的 *视觉* 位置移动，并带有速度
// 前馈（起步/停止/落地平滑，无持续滞后）、少量横移预看、跳跃时的柔和垂直跟随
// 以及落地下沉。摇臂长度来自柔和的圆柱探针（physics.cameraProbe）：扫向
// 视线的障碍物会提前数帧开始拉近镜头，摇臂快速弹入 / 缓慢退出，
// 绝不会超出硬视线超过一掌宽，也绝不会穿到地板之下。朝向
// 精确等于瞄准（yaw/pitch）加上弹簧驱动的视觉后坐与平滑的创伤抖动 — 瞄准射线取自
// 渲染相机，因此准星永远反映真实情况。模式切换会混合姿态（不硬切、不跳变）。
import * as THREE from 'three';
import { G, clamp, damp, lerp, dampAngle } from '../core/ctx.js';
import { Hit } from './physics.js';

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _fwd = new THREE.Vector3(), _back = new THREE.Vector3();
const _right = new THREE.Vector3(), _q = new THREE.Quaternion(), _m4 = new THREE.Matrix4(), _dT = new THREE.Vector3();
const _UP = new THREE.Vector3(0, 1, 0);
// 地图微缩景框景：从你的基地后方以陡峭长焦俯视场地（你的基地在屏幕底部）
const DIO_PITCH = 1.1, DIO_FOV = 30;
const _gpT = new THREE.Vector3(), _bT = new THREE.Vector3(), _gF = new THREE.Vector3();
const _probe = { hard: 0, soft: 0, floor: false };
const _hit = new Hit();

// 临界阻尼弹簧（精确积分 — 稳定且与帧率无关）。
class Spring {
  constructor(x = 0) { this.x = x; this.v = 0; }
  reset(x) { this.x = x; this.v = 0; }
  step(target, omega, dt) {
    const d = this.x - target, e = Math.exp(-omega * dt), k = (this.v + omega * d) * dt;
    this.x = target + (d + k) * e;
    this.v = (this.v - omega * k) * e;
    return this.x;
  }
}

// 适用于 zeta < 1 的阻尼弹簧，采用子步进使每个显式步长保持极小：在任意 dt 下稳定且与帧率无关。
// （每帧单次显式步进在低于约 27 fps 时会发散为逐帧交替的抖动，看起来像闪烁。）
function stepDamped(o, target, omega, zeta, dt) {
  const n = Math.max(1, Math.ceil((omega * dt) / 0.12)), h = dt / n;
  for (let i = 0; i < n; i++) { o.v += (-omega * omega * (o.x - target) - 2 * zeta * omega * o.v) * h; o.x += o.v * h; }
  return o.x;
}

// [-1, 1] 内的平滑伪噪声：两个低频不可通约正弦，无高频分音（它们会在 30-60 fps 下混叠成闪烁）
const nz = (t, p) => Math.sin(t + p) * 0.62 + Math.sin(t * 1.87 + p * 1.7) * 0.38;
const easeInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'orbit';
    this.yaw = 0; this.pitch = -0.1;
    this.pivot = new THREE.Vector3();
    this.pivotY = 0;
    this.dist = 4.5;
    this.curDist = 4.5;
    this.fovKick = 0;
    this.trauma = 0;
    this.shakeScale = 1;
    this.target = null;           // 跟随的角色
    this.spectate = null;
    this.path = null;             // 电影化路径 { from, to, lookFrom, lookTo, t, dur, ease }
    this.lookAt = new THREE.Vector3();
    this.baseFov = 70;
    this.zoom = 0;
    this.time = 0;
    this.kick = 0;                // 视觉后坐俯仰（弧度）
    // 跟随弹簧
    this.sx = new Spring(); this.sy = new Spring(); this.sz = new Spring();
    this.boom = new Spring(4.5);
    this.hgt = new Spring(1.85);
    this.dipS = { x: 0, v: 0 };  // 落地下沉（轻度欠阻尼、子步进）
    this.side = new Spring(0);    // 横移预看（沿相机右方向的米数）
    this.lensLift = new Spring(0); // 镜头正下方表面的缓动净空
    this.wantDist = 4.5;
    this._lastTY = null;
    this._landSeen = 99;
    this._sjWasFlight = false; this._sjLandT = 99;
    // 后坐：在精确临界阻尼弹簧上的纯俯仰弹跳（任意帧率下稳定）
    this.kickS = new Spring(0);
    this._traumaIn = 0;            // 待处理的创伤量，分几帧注入，使抖动不会在单帧内突然出现
    this.shakeSeed = Math.random() * 100;
    // 模式间混合
    this.blend = null;
    this._prevMode = this.mode;
    this._prevTarget = null;
    this.spectateT = 0;
    // 地图微缩景：按住地图时，渲染视图混合到整个场地的俯视镜头。玩法
    // 视图在底层持续运行（gameCam）— 瞄准、音频和命中检测使用它，因此玩法毫无变化。
    this.mapOpen = false; this.mapK = 0;
    this.gameCam = new THREE.PerspectiveCamera(60, 16 / 9, 0.15, 6500);
    this.dioLook = { x: 0, y: 0 };   // -1…1：地图光标，使微缩景略微朝你指向的位置倾斜
    this._dio = { layout: null, aspect: 0, d: 150, zShift: 0, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), target: new THREE.Vector3(), yaw: 0, pitch: 0 };
  }

  setMap(open) { this.mapOpen = !!open; }

  // 视觉后坐：临界阻尼弹簧上的俯仰冲量（约 45 毫秒平滑上升，约 0.15 秒稳定）— 只有重型
  // 单发会触发。没有横向偏移：yaw 弹跳会被读成相机抖动。瞄准取自渲染
  // 相机，因此这是真实（极小的）后坐。
  recoil(amount) {
    this.kickS.v = Math.min(this.kickS.v + amount * 55, 3);
  }

  // 创伤抖动。噪声基于连续时间运行（不在抖动中途重新播种，那会让视图在单帧内跳动），
  // 新的创伤量分约 2-3 帧注入，而不是一步加上去。
  addShake(amount, pos) {
    let a = amount;
    if (pos) { const d = pos.distanceTo(this.camera.position); a *= clamp(1 - (d - 4) / 22, 0, 1); }
    if (a <= 0) return;
    this._traumaIn = Math.min(1 - this.trauma, this._traumaIn + a * 0.75);
  }

  follow(actor, snap = false) {
    this.mode = 'follow';
    this.target = actor;
    if (snap) {
      const p = actor.visualPos ? actor.visualPos(_v) : _v.copy(actor.pos);
      const h = actor.form === 'squid' ? 1.3 : 1.85;
      this.sx.reset(p.x); this.sy.reset(p.y + h); this.sz.reset(p.z);
      this.pivot.set(p.x, p.y + h, p.z); this.pivotY = p.y + h;
      this.hgt.reset(h);
      this.boom.reset(this.dist); this.curDist = this.dist; this.wantDist = this.dist;
      this.dipS.x = 0; this.dipS.v = 0; this.side.reset(0); this.lensLift.reset(0);
      this.kickS.reset(0);
      this._lastTY = null; this._takeoffY = p.y;
      this._landSeen = actor.landT ?? 99;
    }
  }

  // 电影化：沿平滑弧线从 from->to 移动，同时视线从 lookFrom->lookTo。
  cinematic(from, to, lookFrom, lookTo, dur, onDone) {
    this.mode = 'path';
    this.path = { from: from.clone(), to: to.clone(), lookFrom: lookFrom.clone(), lookTo: lookTo.clone(), t: 0, dur, onDone };
  }

  orbit(center, radius, height, speed = 0.05, phase = 0) {
    this.mode = 'orbit';
    this.orbitP = { center: center.clone(), radius, height, speed, phase };
  }

  overview() {
    this.mode = 'overview';
  }

  // 从当前渲染相机混合到新模式计算出的姿态（缓入缓出）。
  _startBlend(dur) {
    const cam = this.camera;
    if (!this.blend) this.blend = { t: 0, dur, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 0 };
    this.blend.t = 0; this.blend.dur = dur;
    this.blend.pos.copy(cam.position); this.blend.quat.copy(cam.quaternion); this.blend.fov = cam.fov;
    this.blend.active = true;
  }

  _modeChanged(prev, next) {
    this.spectateT = 0;
    if (next === 'overview') this._ovFresh = true;
    if (G.match?.attract || !prev) return;                   // 吸引模式有意在镜头间硬切
    let dur = 0;
    if (next === 'spectate') dur = 0.55;                     // 被击倒 → 死亡镜头
    else if (next === 'follow' && prev === 'spectate') dur = 0.7;   // 重生
    else if (next === 'follow' && prev === 'path') dur = 0.6;       // 开场飞入 → 玩法
    else if (next === 'overview') dur = 1.2;                 // 时间到 → 裁判
    else if (next === 'follow' && prev !== 'follow') dur = 0.45;
    if (dur > 0) this._startBlend(dur);
  }

  update(dt) {
    this.time += dt;
    if (!Number.isFinite(this.pivot.x + this.pivot.y + this.pivot.z + this.pivotY + this.curDist + this.sx.x + this.sy.x + this.sz.x + this.boom.x + this.dipS.x + this.kickS.x + this.trauma)) {
      this.pivot.set(0, 2, 0); this.pivotY = 2; this.curDist = this.dist;
      this.sx.reset(0); this.sy.reset(2); this.sz.reset(0); this.boom.reset(this.dist); this.dipS.x = 0; this.dipS.v = 0;
      this.kickS.reset(0); this.trauma = 0; this._traumaIn = 0;
    }
    if (this.mode !== this._prevMode || (this.mode === 'follow' && this.target !== this._prevTarget)) {
      if (this.mode !== this._prevMode) this._modeChanged(this._prevMode, this.mode);
      this._prevMode = this.mode; this._prevTarget = this.target;
    }
    const cam = this.camera;
    const s = G.settings;
    this.baseFov = s?.fov ?? 82;
    if (this.mode === 'follow' && this.target) this._follow(dt);
    else if (this.mode === 'spectate' && this.spectate) this._spectate(dt);
    else if (this.mode === 'path' && this.path) this._path(dt);
    else if (this.mode === 'orbit' && this.orbitP) this._orbit(dt);
    else if (this.mode === 'overview') this._overview(dt);
    // settings.fov 是 16:9 参考下的水平视野（Hor+：更宽的屏幕看到更多，绝不拉伸
    // 鱼眼）；弹跳/缩放以垂直角度计
    const vBase = 2 * Math.atan(Math.tan((this.baseFov * Math.PI) / 360) / (16 / 9)) * (180 / Math.PI);
    let fov = vBase + (this.fovKick - this.zoom) * 0.8;
    // 姿态混合（模式切换）
    const b = this.blend;
    if (b && b.active) {
      b.t += dt;
      const k = easeInOut(clamp(b.t / b.dur, 0, 1));
      cam.position.lerpVectors(b.pos, cam.position, k);
      _q.copy(cam.quaternion); cam.quaternion.slerpQuaternions(b.quat, _q, k);
      fov = lerp(b.fov, fov, k);
      if (k >= 1) b.active = false;
    }
    // 创伤抖动：平滑低频噪声（≤ 约 4.5 Hz），以旋转为主并带少量平移；缓入缓出
    if (this._traumaIn > 0) { const m = Math.min(this._traumaIn, dt * 14); this.trauma = Math.min(1, this.trauma + m); this._traumaIn -= m; }
    else this.trauma = Math.max(0, this.trauma - dt * 2.1);
    const sh = this.trauma * this.trauma * (s?.cameraShake ?? 1) * this.shakeScale;
    if (sh > 0.0005) {
      const t = this.time * 13, p = this.shakeSeed;
      cam.rotateX(nz(t, p) * 0.014 * sh);
      cam.rotateY(nz(t * 1.13, p + 3.1) * 0.01 * sh);
      cam.rotateZ(nz(t * 0.87, p + 7.7) * 0.008 * sh);
      _right.set(1, 0, 0).applyQuaternion(cam.quaternion);
      cam.position.addScaledVector(_right, nz(t * 1.07, p + 11) * 0.025 * sh);
      cam.position.y += nz(t * 0.93, p + 19) * 0.025 * sh;
    }
    // 玩法视图，在微缩景改动渲染相机之前捕获
    const gc = this.gameCam;
    gc.position.copy(cam.position); gc.quaternion.copy(cam.quaternion);
    gc.fov = fov; gc.aspect = cam.aspect; gc.near = cam.near; gc.far = cam.far;
    gc.updateMatrixWorld();
    // 地图微缩景（双向缓动；若在移动途中松开按键会平滑反向）
    const inPlay = this.mode === 'follow' || this.mode === 'spectate';
    const want = this.mapOpen && inPlay ? 1 : 0;
    this.mapK = want > this.mapK ? Math.min(1, this.mapK + dt / 0.42) : Math.max(0, this.mapK - dt / 0.34);
    if (this.mapK > 1e-4) {
      this._diorama(dt);
      const e = easeInOut(this.mapK);
      const D = this._dio;
      // 升降：在移动前略微抬升，避免上升途中穿插，并全程保持主体入框，
      // 镜头抬升时视点从你原先注视的位置滑向场地中心
      const up = e + 0.35 * e * (1 - e);
      _gF.set(0, 0, -1).applyQuaternion(gc.quaternion);
      _gpT.copy(gc.position).addScaledVector(_gF, 12);
      _bT.lerpVectors(_gpT, D.target, e);
      cam.position.set(lerp(gc.position.x, D.pos.x, e), lerp(gc.position.y, D.pos.y, up), lerp(gc.position.z, D.pos.z, e));
      _m4.lookAt(cam.position, _bT, _UP);
      cam.quaternion.setFromRotationMatrix(_m4);
      // 两端都精确：从玩法朝向出发（含任何抖动侧滚），落到拟合姿态
      if (e < 0.15) { _q.copy(cam.quaternion); cam.quaternion.copy(gc.quaternion).slerp(_q, e / 0.15); }
      if (e > 0.999) cam.quaternion.copy(D.quat); else if (e > 0.85) cam.quaternion.slerp(D.quat, (e - 0.85) / 0.15);
      fov = lerp(fov, DIO_FOV, e);
    }
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    cam.updateMatrixWorld();
  }

  // ---- 地图微缩景姿态 ---------------------------------------------------------------------------------------------
  _diorama(dt) {
    const D = this._dio, L = G.level;
    if (!L) return;
    const B = L.bounds, aspect = this.camera.aspect;
    if (D.layout !== L.layout || Math.abs(D.aspect - aspect) > 1e-3) { D.layout = L.layout; D.aspect = aspect; this._fitDiorama(B, aspect); }
    D.yaw = damp(D.yaw, this.dioLook.x * 0.09, 4, dt);
    D.pitch = damp(D.pitch, -this.dioLook.y * 0.05, 4, dt);
    this._dioPose(D.d, D.zShift, B, D.yaw, DIO_PITCH + D.pitch, D.pos, D.quat);
    D.target.copy(_dT);
  }

  _dioPose(d, zShift, B, yaw, pitch, outPos, outQuat) {
    _dT.set((B.minX + B.maxX) / 2, 0, (B.minZ + B.maxZ) / 2 + zShift);
    const cp = Math.cos(pitch);
    outPos.set(_dT.x - Math.sin(yaw) * cp * d, Math.sin(pitch) * d, _dT.z - Math.cos(yaw) * cp * d);
    _m4.lookAt(outPos, _dT, _UP);
    outQuat.setFromRotationMatrix(_m4);
  }

  // 使整个场地（边界盒，从地板到屋顶）适配空闲屏幕区域的距离 + 视点偏移
  _fitDiorama(B, aspect) {
    const D = this._dio;
    const c = this._fitCam || (this._fitCam = new THREE.PerspectiveCamera());
    c.fov = DIO_FOV; c.aspect = aspect; c.near = 1; c.far = 6000; c.updateProjectionMatrix();
    const pts = [];
    for (const x of [B.minX, B.maxX]) for (const z of [B.minZ, B.maxZ]) for (const y of [-1.2, 6]) pts.push(new THREE.Vector3(x, y, z));
    const yLo = -0.72, yHi = 0.74, xLim = 0.92;
    const place = (d, zs) => { this._dioPose(d, zs, B, 0, DIO_PITCH, c.position, c.quaternion); c.updateMatrixWorld(true); };
    let zShift = 0, d = 150;
    for (let pass = 0; pass < 4; pass++) {
      let lo = 20, hi = 1500;
      for (let it = 0; it < 28; it++) {
        const mid = (lo + hi) / 2;
        place(mid, zShift);
        let ok = true;
        for (const p of pts) { _v.copy(p).project(c); if (_v.x < -xLim || _v.x > xLim || _v.y < yLo || _v.y > yHi) { ok = false; break; } }
        if (ok) hi = mid; else lo = mid;
      }
      d = hi;
      place(d, zShift);
      let ymin = 9, ymax = -9;
      for (const p of pts) { _v.copy(p).project(c); ymin = Math.min(ymin, _v.y); ymax = Math.max(ymax, _v.y); }
      const off = (yLo + yHi) / 2 - (ymin + ymax) / 2;          // + → 场地应在屏幕中更高处
      zShift -= off * d * Math.tan((DIO_FOV * Math.PI) / 360) / Math.sin(DIO_PITCH);
    }
    D.d = d; D.zShift = zShift;
  }

  forward(out) {
    const cp = Math.cos(this.pitch);
    return out.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
  }

  _follow(dt) {
    const a = this.target, cam = this.camera;
    const squid = a.form === 'squid';
    const af = a.anim.form;
    const swim = af === 'swim' || af === 'climb';
    const sj = a.superJumpState;
    const flying = !!(sj && sj.phase === 'flight');
    const special = !!a.specialActive;
    const p = a.visualPos ? a.visualPos(_v3) : _v3.copy(a.pos);
    // ---- 支点高于脚部的高度（形态切换时平滑过渡）
    const hT = swim ? 1.15 : squid ? 1.3 : 1.85;
    const h = this.hgt.step(hT, 11, dt);
    // ---- 水平：临界阻尼 + 72% 速度前馈（流畅，无持续滞后）
    const omegaH = flying ? 20 : 30, lead = 0.72 * 2 / omegaH;
    const fwd = this.forward(_fwd);
    _right.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));   // 地平面上的相机右方向
    // 横移预看：朝侧向移动处多给一点视野
    const lat = a.vel.x * _right.x + a.vel.z * _right.z;
    const sideT = clamp(lat * 0.045, -0.32, 0.32) * (flying ? 0 : 1);
    const so = this.side.step(sideT, 3.2, dt);
    const tx = p.x + a.vel.x * lead + _right.x * so, tz = p.z + a.vel.z * lead + _right.z * so;
    // 目标瞬移时立即对齐（重生、NaN 恢复）
    const ty = p.y + h;
    if (Math.abs(this.sx.x - p.x) + Math.abs(this.sz.x - p.z) > 6 || Math.abs(this.sy.x - ty) > 6) {
      this.sx.reset(p.x); this.sz.reset(p.z); this.sy.reset(ty); this._lastTY = null; this._vyF = 0;
    }
    this.sx.step(tx, omegaH, dt); this.sz.step(tz, omegaH, dt);
    // ---- 垂直：在地面上紧实（坡道、台阶），普通跳跃时柔和，坠落/超级跳跃时恢复紧实
    // 用于前馈的垂直速度，经低通滤波：原始逐帧差值会把微小接触抖动和
    // 不均匀帧时间放大成垂直嗡鸣
    const fresh = this._lastTY === null || dt <= 0;
    const vyRaw = fresh ? 0 : clamp((ty - this._lastTY) / dt, -30, 30);
    this._lastTY = ty;
    this._vyF = fresh ? 0 : damp(this._vyF || 0, vyRaw, 30, dt);
    const vyT = this._vyF;
    let omegaV = 13, leadV = 0.5;
    if (a.grounded || a.climbing) this._takeoffY = p.y;
    if (!a.grounded && !a.climbing) {
      if (flying || special) { omegaV = 16; leadV = 0.85; }
      else if (p.y < (this._takeoffY ?? p.y) - 0.25) { omegaV = 15; leadV = 0.8; }   // 低于离开地面时的高度：跟随坠落
      else { omegaV = 7.5; leadV = 0.25; }                                  // 小跳：保持地平线平稳
    }
    this.sy.step(ty + vyT * leadV * 2 / omegaV, omegaV, dt);
    // ---- 落地下沉（轻度欠阻尼：一次有重量感的柔和沉降，不反复晃动）
    if (a.landT !== undefined) {
      if (a.landT < this._landSeen - 1e-6 && a.landSpeed > 4) this.dipS.v -= clamp((a.landSpeed - 4) * 0.045, 0, 0.45);
      this._landSeen = a.landT;
    }
    const dip = clamp(stepDamped(this.dipS, 0, 13, 0.82, dt), -0.3, 0.12);
    this.pivot.set(this.sx.x, this.sy.x + dip, this.sz.x);
    this.pivotY = this.pivot.y;
    // ---- 超级跳跃：朝落点摆动并在下降过程中俯视它；落地后稳定
    const hs = Math.hypot(a.vel.x, a.vel.z);
    if (flying) {
      const dx = sj.to.x - sj.from.x, dz = sj.to.z - sj.from.z;
      if (dx * dx + dz * dz > 1) this.yaw = dampAngle(this.yaw, Math.atan2(dx, dz), 3.5, dt);
      const k = clamp(sj.t / sj.dur, 0, 1);
      this.pitch = damp(this.pitch, lerp(-0.3, -0.75, clamp((k - 0.35) / 0.5, 0, 1)), 4, dt);
      this._sjWasFlight = true;
    } else if (this._sjWasFlight) { this._sjWasFlight = false; this._sjLandT = 0; }
    if (this._sjLandT < 0.45) { this._sjLandT += dt; if (this.pitch < -0.2) this.pitch = damp(this.pitch, -0.16, 7, dt); }
    // ---- FOV：游泳速度、超级跳跃、起跳时少量；蓄能枪缩放
    let fk = 0;
    if (swim) fk = clamp((hs - 6) * 1.1, 0, 7);
    else if (flying) fk = 6;
    else if (!a.grounded && a.vel.y > 2) fk = 1.2;
    this.fovKick = damp(this.fovKick, fk, 5, dt);
    const charging = a.weaponRunner?.charging ? a.weaponRunner.charge : 0;
    this.zoom = damp(this.zoom, charging > 0.99 ? 14 : charging * 6, 8, dt);
    // ---- 摇臂长度：柔和探针，快进 / 慢出
    let want = (squid ? 4.1 : this.dist) - charging * 0.6;
    if (swim) want += clamp((hs - 6) / 6, 0, 1) * 0.35;
    if (flying) want += 1.2;
    this.wantDist = damp(this.wantDist, want, 6, dt);
    _back.copy(fwd).negate();
    G.physics.cameraProbe(this.pivot, _back, this.wantDist, 0.62, _probe);
    const tgt = _probe.soft;
    // 快进 / 慢出。镜头可能会在几帧内滞后于快速逼近的障碍物（超出视线最多 1.2 米，
    // 有背面剔除和关卡透视抖动遮盖短暂遮挡），而不是突然跳变。
    const deep = clamp((this.boom.x - _probe.hard) / 1.0, 0, 1);   // 超出视线越远，拉近越快
    this.boom.step(tgt, tgt < this.boom.x ? 22 + 26 * deep : 3.6, dt);
    if (this.boom.x > _probe.hard + 1.6) { this.boom.x = _probe.hard + 1.6; this.boom.v = Math.min(this.boom.v, 0); }
    if (_probe.floor && this.boom.x > _probe.hard) { this.boom.x = _probe.hard; this.boom.v = Math.min(this.boom.v, 0); }
    if (this.boom.x < 0.45) { this.boom.x = 0.45; this.boom.v = Math.max(0, this.boom.v); }
    this.curDist = this.boom.x;
    cam.position.copy(this.pivot).addScaledVector(fwd, -this.curDist);
    cam.position.y += 0.15;
    // 让镜头远离其下方地板（仅支点下方足够低的真实地板 — 不是头部高度的墙顶）
    const gy = G.level?.groundHeight(cam.position.x, cam.position.z, cam.position.y + 0.2) ?? -Infinity;
    const liftT = gy > -Infinity && gy < this.pivot.y - 0.6 ? Math.max(0, gy + 0.24 - cam.position.y) : 0;
    this.lensLift.step(liftT, liftT > this.lensLift.x ? 34 : 7, dt);
    cam.position.y += this.lensLift.x;
    // ---- 摇臂被迫缩短时的越肩视角（你正后方有墙）：将镜头缓动到右侧，使你的
    // 头部永远不会压在准星上；绝不将其滑入该侧的墙里
    const closeK = clamp((2.8 - this.curDist) / 1.8, 0, 1);
    let shT = 0.55 * closeK * closeK * (3 - 2 * closeK);
    if (shT > 0.01 && G.physics) {
      const hr = G.physics.raycast(cam.position, _right, shT + 0.25, _hit, true);
      if (hr.hit) shT = Math.max(0, hr.dist - 0.25);
    }
    this.shoulder = damp(this.shoulder || 0, shT, 8, dt);
    if (this.shoulder > 1e-3) cam.position.addScaledVector(_right, this.shoulder);
    // ---- 视觉后坐（俯仰向上弹跳），精确临界阻尼弹簧
    this.kick = clamp(this.kickS.step(0, 22, dt), -0.01, 0.035);
    // ---- 朝向 = 瞄准，完全一致
    _v2.copy(this.pivot).addScaledVector(fwd, 10);
    _v2.y += 0.15;
    if (this.shoulder > 1e-3) _v2.addScaledVector(_right, this.shoulder);   // 平行位移：瞄准方向不变
    cam.up.set(0, 1, 0);
    cam.lookAt(_v2);
    if (Math.abs(this.kick) > 1e-6) cam.rotateX(this.kick);
  }

  _spectate(dt) {
    const s = this.spectate, cam = this.camera;
    this.spectateT += dt;
    // 最初约 0.8 秒：停留在你被击倒的位置；然后转向观察击倒你的人
    const killer = s.actor && s.actor.alive ? s.actor : null;
    const focus = this.spectateT < 0.8 || !killer ? s.pos : killer.pos;
    _v.copy(focus); _v.y += 1.1;
    this.lookAt.lerp(_v, 1 - Math.exp(-(this.spectateT < 0.8 ? 7 : 4.5) * dt));
    // 位于击倒者的受害者一侧，缓慢绕行
    const want = _v2.copy(s.from).sub(this.lookAt); want.y = 0;
    if (want.lengthSq() < 0.01) want.set(0, 0, 1);
    want.normalize();
    const ang = Math.atan2(want.x, want.z) + Math.min(this.spectateT, 6) * 0.07;
    const r = this.spectateT < 0.8 ? 4.2 : 5.5;
    want.set(Math.sin(ang) * r, 2.4, Math.cos(ang) * r);
    _v.copy(this.lookAt).add(want);
    const h = G.physics?.segment(this.lookAt, _v, _hit, true);
    if (h && h.hit) _v.copy(h.point).lerp(this.lookAt, 0.12);
    cam.position.lerp(_v, 1 - Math.exp(-3 * dt));
    cam.up.set(0, 1, 0);
    cam.lookAt(this.lookAt);
    this.fovKick = damp(this.fovKick, -6, 3, dt);
    this.zoom = damp(this.zoom, 0, 6, dt);
  }

  _path(dt) {
    const p = this.path, cam = this.camera;
    p.t += dt;
    const k = clamp(p.t / p.dur, 0, 1);
    const e = easeInOut(k);
    cam.position.lerpVectors(p.from, p.to, e);
    cam.position.y += Math.sin(e * Math.PI) * 1.5;
    _v.lerpVectors(p.lookFrom, p.lookTo, e);
    cam.up.set(0, 1, 0);
    cam.lookAt(_v);
    this.fovKick = 0; this.zoom = 0;
    if (k >= 1 && p.onDone) { const cb = p.onDone; p.onDone = null; cb(); }
  }

  _orbit(dt) {
    const o = this.orbitP, cam = this.camera;
    const a = o.phase + this.time * o.speed;
    _v.set(o.center.x + Math.sin(a) * o.radius, o.center.y + o.height + Math.sin(this.time * 0.13) * 1.2, o.center.z + Math.cos(a) * o.radius);
    cam.position.lerp(_v, 1 - Math.exp(-2 * dt));
    cam.up.set(0, 1, 0);
    cam.lookAt(o.center);
    this.fovKick = 0; this.zoom = 0;
  }

  _overview(dt) {
    const cam = this.camera;
    // 通过临界阻尼弹簧升起到裁判视角（从静止开始 — 无突然顿挫）
    if (!this._ov || this._ovFresh) { this._ov = [new Spring(cam.position.x), new Spring(cam.position.y), new Spring(cam.position.z)]; this._ovFresh = false; }
    _v.set(0, 62, -18);
    cam.position.set(this._ov[0].step(_v.x, 1.9, dt), this._ov[1].step(_v.y, 1.9, dt), this._ov[2].step(_v.z, 1.9, dt));
    cam.up.set(0, 1, 0);
    cam.lookAt(0, 0, 3);
    this.fovKick = damp(this.fovKick, -12, 2, dt);
    this.zoom = 0;
  }
}
