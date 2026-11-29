// 本地玩家控制器：输入 → 角色意图 + 相机 yaw/pitch + 瞄准点。
//
// 视角：鼠标为原始 1:1（指针锁定、未调整移动——无平滑、无加速）。手柄则使用径向
// 死区、两段式响应曲线（中心附近精细控制，边缘快速）以及短促的边缘加速，便于快速
// 转身。瞄准辅助（默认仅手柄；settings.aimAssistMouse 让鼠标加入，且更温和）：摩擦会减慢
// 准星下靠近敌人时的视角移动；追踪辅助会在你主动瞄准或移动时携带目标角运动的一部分
// ——绝不会自动吸附。子弹磁性会将子弹拉向准星实际接触到的敌人身体轴线
// （按你瞄准的高度），因此命中表现与视觉完全一致。
import * as THREE from 'three';
import { G, clamp, lerp, angleDiff } from '../core/ctx.js';
import { PLAYER } from '../config.js';
import { Physics, Hit } from './physics.js';

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _fwd = new THREE.Vector3(), _c = new THREE.Vector3();
const _hit = new Hit();
const _res = { t: 0, dist: 0 };
const _stick = { x: 0, y: 0, mag: 0 };
const DEG = Math.PI / 180;

// 中心附近精细，边缘快速（连续，在拐点处斜率匹配）
function lookCurve(m) { return m < 0.75 ? 0.62 * Math.pow(m / 0.75, 1.6) : 0.62 + ((m - 0.75) / 0.25) * 0.38; }

export class PlayerController {
  constructor(actor, rig, input) {
    this.a = actor; this.rig = rig; this.input = input;
    this.mapHeld = false;
    this.onTarget = null;
    this.inRange = false;
    this.padLook = { x: 0, y: 0 };
    this.enabled = true;
    this.edgeT = 0;
    this.assist = { target: null, yaw: 0, pitch: 0, has: false, strength: 0 };
  }

  update(dt) {
    const a = this.a, rig = this.rig, inp = this.input, s = G.settings;
    const it = a.intent;
    if (!this.enabled) {
      it.move.set(0, 0, 0); it.fire = it.jump = it.squid = it.sub = it.special = false;
      this.assist.has = false;
      return;
    }
    const usingPad = !!inp.pad && inp.lastDevice === 'pad';
    // ---- 瞄准辅助目标（由上一帧相机计算；开销低）
    const as = this._assistTarget(usingPad ? (s.aimAssist ?? 1) : (s.aimAssistMouse ? 0.5 : 0));
    // ---- 视角
    const inv = s.invertY ? -1 : 1;
    const friction = as ? lerp(1, 0.58, as.closeness * as.strength) : 1;
    let lookActive = false;
    // 地图立体视图开启时，鼠标 / 右摇杆操控地图光标，而不是你的相机
    const mapUp = (G.rig?.mapK ?? 0) > 0.05 || inp.down('Tab') || inp.down('KeyM') || inp.padButton(8);
    const mdx = mapUp ? 0 : inp.mouse.dx, mdy = mapUp ? 0 : inp.mouse.dy;
    if (mdx || mdy) {
      const sens = 0.0021 * (s.sensitivity ?? 1) * (s.aimAssistMouse ? friction : 1);
      rig.yaw -= mdx * sens;
      rig.pitch -= mdy * sens * inv;
      lookActive = true;
    }
    if (inp.pad && !mapUp) {
      inp.padStick(2, 3, _stick, 0.11, 0.96);
      const ps = s.padSensitivity ?? 1;
      // 边缘加速：将摇杆推到边缘保持片刻后，yaw 速度提升（快速 180 度转身）
      if (_stick.mag > 0.93) this.edgeT = Math.min(0.5, this.edgeT + dt); else this.edgeT = Math.max(0, this.edgeT - dt * 3);
      const boost = 1 + 0.55 * clamp((this.edgeT - 0.16) / 0.3, 0, 1);
      const c = _stick.mag > 0 ? lookCurve(_stick.mag) / _stick.mag : 0;
      // 对摇杆做轻微低通，去除传感器噪声且不增加可感知延迟（约 16 ms）
      const k = 1 - Math.exp(-60 * dt);
      this.padLook.x += (_stick.x * c - this.padLook.x) * k; this.padLook.y += (_stick.y * c - this.padLook.y) * k;
      if (_stick.mag > 0) lookActive = true;
      rig.yaw -= this.padLook.x * 3.6 * ps * boost * friction * dt;
      rig.pitch -= this.padLook.y * 2.4 * ps * friction * dt * inv;
    }
    // ---- 移动（相对相机）
    let mx = 0, mz = 0;
    if (inp.down('KeyW') || inp.down('ArrowUp')) mz += 1;
    if (inp.down('KeyS') || inp.down('ArrowDown')) mz -= 1;
    if (inp.down('KeyA') || inp.down('ArrowLeft')) mx -= 1;
    if (inp.down('KeyD') || inp.down('ArrowRight')) mx += 1;
    if (inp.pad) { inp.padStick(0, 1, _stick, 0.14, 0.95); mx += _stick.x; mz -= _stick.y; }
    const ml = Math.hypot(mx, mz);
    if (ml > 1) { mx /= ml; mz /= ml; }
    // 追踪辅助：玩家正在交战（有视角或移动输入）时，携带目标角运动的一部分
    if (as && as.prevValid && (lookActive || ml > 0.2 || it.fire)) {
      const share = 0.42 * as.strength * as.closeness;
      rig.yaw += angleDiff(as.prevYaw, as.yaw) * share;
      rig.pitch += (as.pitch - as.prevPitch) * share * 0.7;
    }
    rig.pitch = clamp(rig.pitch, -1.05, 1.15);
    a.aimYaw = rig.yaw;
    a.aimPitch = rig.pitch;
    const sy = Math.sin(rig.yaw), cy = Math.cos(rig.yaw);
    // forward = (sy, 0, cy); right = (-cy, 0, sy)
    it.move.set(sy * mz - cy * mx, 0, cy * mz + sy * mx);

    it.jump = inp.down('Space') || inp.padButton(0);
    it.squid = inp.down('ShiftLeft') || inp.down('ShiftRight') || inp.padValue(6) > 0.3;
    it.fire = inp.mouse.left || inp.padValue(7) > 0.3;
    it.sub = inp.mouse.right || inp.down('KeyE') || inp.padButton(5);
    it.special = inp.down('KeyF') || inp.down('KeyQ') || inp.padButton(3) || inp.padButton(11);
    this.mapHeld = inp.down('Tab') || inp.down('KeyM') || inp.padButton(8);
    // TAB 地图是瞄准 UI（点击队友信标可超级跳跃）——绝不要透过它开火或投掷
    if (this.mapHeld) { it.fire = false; it.sub = false; }
    // 超级跳跃：地图打开时，1-3（或十字键左/上/右）跳向该队友，4 / 十字键下跳向出生点
    if (this.mapHeld && a.canSuperJump()) {
      const allies = G.actors.filter((o) => o.team === a.team && o !== a);
      const pick = (i) => { const o = allies[i]; if (o && o.alive && !o.superJumpState) a.superJump(o); };
      if (inp.wasPressed('Digit1') || inp.padPressed.has(14)) pick(0);
      if (inp.wasPressed('Digit2') || inp.padPressed.has(12)) pick(1);
      if (inp.wasPressed('Digit3') || inp.padPressed.has(15)) pick(2);
      if (inp.wasPressed('Digit4') || inp.padPressed.has(13)) { const p = G.level.spawnPads[a.team]; a.superJump(p.clone()); }
    }

    // ---- 由相机中心射线得到瞄准点
    this.computeAim();
  }

  // 准星附近最适合瞄准辅助的敌人（角度锥随距离缩放，使任意距离下约覆盖一个身体宽度）。
  _assistTarget(strength) {
    const as = this.assist;
    const a = this.a, cam = G.camera;
    if (!(strength > 0) || !cam) { as.has = false; as.target = null; return null; }
    const fwd = cam.getWorldDirection(_fwd);
    const w = a.weapon;
    const maxR = Math.min(32, (w.kind === 'charger' ? w.rangeMax : w.kind === 'roller' ? 7 : (w.range || 12)) * 1.15 + 2);
    let best = null, bestScore = Infinity, bYaw = 0, bPitch = 0, bClose = 0;
    for (const e of G.actors) {
      if (e.team === a.team || !e.alive || e.anim.form === 'swim' || e.invuln > 0) continue;
      _c.set(e.pos.x, e.pos.y + (e.smoothY || 0) + (e.form === 'squid' ? 0.3 : 0.95), e.pos.z);
      _v.copy(_c).sub(cam.position);
      const d = _v.length();
      if (d > maxR + 4 || d < 0.5) continue;
      if (a.pos.distanceTo(e.pos) > maxR) continue;
      _v.multiplyScalar(1 / d);
      const ang = Math.acos(clamp(_v.dot(fwd), -1, 1));
      const cone = clamp(Math.atan2(1.0, d), 2.5 * DEG, 10 * DEG);
      if (ang > cone) continue;
      if (!G.physics.los(cam.position, _c)) continue;
      const score = ang / cone + d * 0.01;
      if (score < bestScore) { bestScore = score; best = e; bYaw = Math.atan2(_v.x, _v.z); bPitch = Math.asin(clamp(_v.y, -1, 1)); bClose = 1 - ang / cone; }
    }
    if (!best) { as.has = false; as.target = null; return null; }
    as.prevValid = as.has && as.target === best;
    as.prevYaw = as.yaw; as.prevPitch = as.pitch;
    as.target = best; as.yaw = bYaw; as.pitch = bPitch; as.closeness = clamp(bClose * 1.3, 0, 1); as.strength = strength; as.has = true;
    return as;
  }

  computeAim() {
    // 游戏视角——地图立体视图开启时，渲染相机位于俯视位置，瞄准仍跟随玩家
    const a = this.a, cam = G.rig?.gameCam || G.camera;
    const fwd = cam.getWorldDirection(_fwd);
    // 让射线从与玩家等高的位置开始，从而忽略相机与玩家之间的几何体
    _v.copy(a.pos); _v.y += 1.3;
    const along = Math.max(0, _v.sub(cam.position).dot(fwd));
    const start = _v2.copy(cam.position).addScaledVector(fwd, along);
    const hit = G.physics.raycast(start, fwd, 70, _hit, true);
    const dist = hit.hit ? hit.dist : 70;
    a.aimPoint.copy(start).addScaledVector(fwd, dist);
    // 准星下有敌人吗？（按可视身体，宽松 0.2 m）
    this.onTarget = null;
    let best = dist, bestT = 0;
    const reach = Math.min(dist, 34);
    const end = _v.copy(start).addScaledVector(fwd, reach);
    for (const e of G.actors) {
      if (e.team === a.team || !e.alive) continue;
      if (e.anim.form === 'swim') continue;
      _c.set(e.pos.x, e.pos.y + (e.smoothY || 0), e.pos.z);
      Physics.segmentCapsuleDist(start, end, _c, PLAYER.radius, e.form === 'squid' ? PLAYER.squidHeight : PLAYER.height, _res);
      if (_res.dist < PLAYER.radius + 0.2) {
        const d = _res.t * reach;
        if (d < best) { best = d; bestT = _res.t; this.onTarget = e; }
      }
    }
    if (this.onTarget) {
      // 子弹磁性：在准星穿过敌人身体轴线的高度向其汇聚
      const e = this.onTarget;
      const h = e.form === 'squid' ? PLAYER.squidHeight : PLAYER.height;
      const py = start.y + fwd.y * best;
      const baseY = e.pos.y + (e.smoothY || 0);
      a.aimPoint.set(e.pos.x, clamp(py, baseY + 0.2, baseY + h - 0.12), e.pos.z);
    }
    // 准星点是否在武器有效射程内？（HUD 准星状态）
    const w = a.weapon;
    const range = w.kind === 'charger' ? w.rangeMax : w.kind === 'roller' ? 6 : (w.range || 12);
    this.inRange = a.aimPoint.distanceTo(a.pos) <= range + 0.5;
  }
}
