// Actor：一个鱿鱼崽（本地玩家或机器人）。负责移动物理、墨水/生命/特殊武器状态，并驱动其
// Character 视觉表现。控制器（玩家输入 / 机器人 AI）只写 `intent` 和瞄准；其余都在这里，因此
// 机器人和玩家遵循完全相同的规则。
//
// 移动 = 运动学角色控制器：
//  · 脚部：平面足印地面探测（physics.groundProbe）—— 在斜坡上精确，边缘会一直保持直到整个
//    足印离开，≤ stepUp 的路缘可直接走上，在 stepDown 范围内吸附地面（坡道、向下台阶）
//  · 身体：抬到台阶高度之上的胶囊体，着地时水平推出（墙体从不与脚部冲突）
//  · 着地速度沿地平面（上坡不会微跳，站在坡上不会滑动）
//  · 垂直不连续（上台阶、边缘辅助）由临界阻尼的视觉偏移（smoothY）吸收
//  · 水平：S 曲线加速、缓动刹车、朝向回转（转弯保持全速切弯）、驻停反向
//  · 朝向：带速率上限的角度弹簧（turnRate 传入动画）
//  · 跳跃缓冲 + 土狼时间、顶点滞空、重着陆恢复、跨形态切换的射击缓冲
import * as THREE from 'three';
import { G, emit, clamp, damp, angleDiff, smoothstep } from '../core/ctx.js';
import { PLAYER, WEAPONS, SPECIALS } from '../config.js';
import { makeContacts, Hit, GroundHit, WALKABLE } from './physics.js';
import { WeaponRunner } from './weapons.js';

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _fwd = new THREE.Vector3();
const _ZERO_MOVE = Object.freeze(new THREE.Vector3());   // 闪避翻滚后驻停期间的移动输入
const DOWN = new THREE.Vector3(0, -1, 0);
const TAU = Math.PI * 2;

// 本地玩家手柄震动（轻微，按 settings.rumble 缩放，无手柄时不执行）。
export function rumble(actor, strong, weak, ms) {
  if (!actor || !actor.isLocal || actor.isBot) return;
  G.input?.rumble?.(strong, weak, ms);
}

export class Actor {
  constructor({ team, name, weapon = 'shooter', isLocal = false, isBot = false, style = { hair: 0, skin: 0 }, slot = 0, CharacterClass }) {
    this.team = team; this.name = name; this.isLocal = isLocal; this.isBot = isBot; this.slot = slot;
    this.weaponId = weapon;
    this.weapon = WEAPONS[weapon];
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0; this.aimYaw = 0; this.aimPitch = 0;
    this.aimDir = new THREE.Vector3(0, 0, 1);
    this.aimPoint = new THREE.Vector3();
    this.intent = { move: new THREE.Vector3(), jump: false, squid: false, fire: false, sub: false, special: false };
    this._prevIntent = { fire: false, sub: false, jump: false, special: false, squid: false };
    this._squidPressT = -1; this._firePressT = -1;
    this.contacts = makeContacts();
    this.groundHit = new Hit();
    this.wallHit = new Hit();
    this.ground = new GroundHit();
    this.groundN = new THREE.Vector3(0, 1, 0);
    this.wallN = new THREE.Vector3(0, 0, 1);
    this._ledgeHit = new Hit();
    this.character = new CharacterClass({ color: G.teamColors[team], weapon, style, name, isLocal });
    // Character → 游戏事件总线：character.js 调用 this.onEvent(name, data)（例如每次落脚时的 'footstep'），它会被
    // 重新发出为 'actor:<name>'，附带 actor 及其下方表面（0 干燥，1 己方墨水，2 敌方墨水）。见 docs/EVENTS.md。
    this.character.onEvent = (name, data) => emit('actor:' + name, { actor: this, surface: this.groundTeam, ...(data || {}) });
    this.weaponRunner = new WeaponRunner(this);
    this.stats = { turf: 0, splats: 0, deaths: 0, specials: 0 };
    this.anim = {
      time: 0, speed: 0, localMove: { x: 0, z: 0 }, grounded: true, vy: 0, aimPitch: 0, firing: false, charge: 0, rolling: false,
      form: 'kid', wallNormal: new THREE.Vector3(), ink: 1, lowInk: false, special: 0, invuln: false,
      turnRate: 0, hp: 1, inEnemyInk: false, surface: 0, subAim: false,
    };
    this.reset();
  }

  get color() { return G.teamColors[this.team]; }
  get enemyTeam() { return 1 - this.team; }

  reset() {
    this.alive = true;
    this.hp = PLAYER.hp;
    this.ink = PLAYER.inkMax;
    this.special = 0;            // 指向特殊武器
    this.specialActive = null;   // { id, t, phase }
    this.form = 'kid';           // 期望形态
    this.submerged = false;
    this.climbing = false;
    this.grounded = false;
    this.groundTeam = 0;         // 0 无，1 己方，2 敌方
    this.respawnTimer = 0;
    this.invuln = 0;
    this.lastDamage = 99; this.lastFire = 99; this.inkIdle = 0;
    this.damageFromInk = 0;
    this.hurtFlash = 0;
    this.lastAttacker = null;
    this.fireFacing = 0;
    this.airTime = 0;
    this.landSpeed = 0;
    this.landT = 99;             // 距上次着陆的时间
    this.hardLand = 0;           // 重着陆后的 0..1 恢复权重
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.fireBuffer = 0;
    this.kidT = 99;              // 变成人形后的时间（第一枪的出水延迟）
    this.climbExit = 0;
    this.climbV = 0;
    this.inkWarnCd = 0;
    this.superJumpState = null;
    this.yawVel = 0; this._faceTarget = null;
    this.smoothY = 0; this.smoothYV = 0;
    this.onEnemy = false;
    this._evSub = false; this._evEnemy = false; this._evClimb = false; this._evForm = 'kid';
    this.weaponRunner?.reset();
  }

  setWeapon(id) {
    this.weaponId = id; this.weapon = WEAPONS[id];
    this.character.setWeapon(id);
    this.weaponRunner.reset();
  }

  specialCost() { return this.weapon.specialCost; }
  specialFrac() { return clamp(this.special / this.specialCost(), 0, 1); }
  specialReady() { return this.special >= this.specialCost() && !this.specialActive; }

  addTurf(area) {
    if (area <= 0) return;
    this.stats.turf += area;
    emit('turf', { actor: this, area });
    if (!this.specialActive) {
      const was = this.specialReady();
      this.special = Math.min(this.specialCost(), this.special + area);
      if (!was && this.specialReady()) emit('special:ready', { actor: this });
    }
  }

  spawnAt(p, yaw) {
    this.reset();
    this.pos.copy(p);
    this.vel.set(0, 0, 0);
    this.yaw = this.aimYaw = yaw;
    this.aimPitch = 0;
    this.invuln = PLAYER.spawnInvuln;
    this.character.root.position.copy(p);
    this.character.root.rotation.y = yaw;
    this.character.setVisible(true);
    this.character.setHurt(0, G.teamColors[this.enemyTeam]);
    // 沉降到出生点下方的物体上
    const gh = G.physics.groundProbe(p.x, p.y, p.z, 0.3, 0.3, PLAYER.footRadius, this.ground, false);
    if (gh.hit && Math.abs(gh.y - p.y) < 0.3) { this.pos.y = gh.y; this.grounded = true; this.groundN.copy(gh.normal); }
  }

  // 从出生台上方落下（重生），落地溅起水花。
  respawn() {
    const pad = G.level.spawnPads[this.team];
    const a = (this.slot / 4) * Math.PI * 2 + 0.6;
    const p = _v.set(pad.x + Math.cos(a) * 1.1, pad.y + 4.5, pad.z + Math.sin(a) * 1.1);
    const yaw = this.team === 0 ? 0 : Math.PI;
    this.spawnAt(p, yaw);
    this.grounded = false;
    this.vel.set(0, -4, 0);
    this.character.trigger('spawn');
    G.fx?.spawnFlash(_v2.set(p.x, pad.y, p.z), this.color);
    if (this.isLocal) G.audio?.play('respawn');
    emit('respawn', { actor: this });
  }

  // ------------------------------------------------------------------ 伤害
  damage(amount, attacker, source = 'weapon') {
    if (!this.alive || amount <= 0) return false;
    if (this.invuln > 0) return false;
    if (this.specialActive && this.specialActive.armor) amount *= 0.25;
    this.hp -= amount;
    this.lastDamage = 0;
    this.hurtFlash = Math.min(1, this.hurtFlash + amount / 60);
    if (attacker) this.lastAttacker = attacker;
    if (source !== 'ink') {
      // 朝攻击者畏缩：方向在角色局部坐标系中（+z 向前，+x 为角色左侧
      // 在世界坐标中 = root 空间 x）。该对象还能强制转换为旧的数值振幅（valueOf），使较旧的
      // 期望数字的 character.js 仍能工作。
      let dx = 0, dz = 1;
      const src = attacker && attacker !== this ? attacker.pos : null;
      if (src) { dx = src.x - this.pos.x; dz = src.z - this.pos.z; }
      const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
      let lx = dx * cy - dz * sy, lz = dx * sy + dz * cy;
      const l = Math.hypot(lx, lz) || 1; lx /= l; lz /= l;
      const amp = clamp(amount / 60, 0.4, 1.2);
      this.character.trigger('hit', { x: lx, z: lz, amp, valueOf() { return amp; } });
      if (this.isLocal) rumble(this, clamp(amount / 110, 0.18, 0.7), clamp(amount / 80, 0.25, 0.8), 90 + Math.min(120, amount));
    }
    emit('damage', { victim: this, attacker, amount, source });
    if (this.hp <= 0) { this.splat(attacker, source); return true; }
    return false;
  }

  splat(attacker, cause = 'weapon') {
    if (!this.alive) return;
    this.alive = false;
    this.hp = 0;
    this.respawnTimer = PLAYER.respawnTime;
    this.stats.deaths++;
    this.special *= 0.5;
    this.specialActive = null;
    this.climbing = false;
    this.weaponRunner.onDeath();
    const col = attacker ? attacker.color : G.teamColors[this.enemyTeam];
    _v.copy(this.pos); _v.y += 0.6;
    G.fx?.splatted(_v, col);
    if (attacker) {
      attacker.stats.splats++;
      // 爆裂成攻击者的墨水
      _v.copy(this.pos); _v.y += 0.35;
      attacker.addTurf(G.paint.splat(_v, 1.7, attacker.team, { seed: Math.random() }));
    }
    this.character.setVisible(false);
    if (this.isLocal) rumble(this, 0.8, 0.6, 260);
    emit('splatted', { victim: this, attacker, cause });
  }

  // ------------------------------------------------------------------ 更新
  update(dt) {
    this.anim.time = G.time;
    // 安全网：非有限的位置/速度绝不能污染摄像机或物理
    if (!Number.isFinite(this.pos.x + this.pos.y + this.pos.z + this.vel.x + this.vel.y + this.vel.z + this.yaw + this.smoothY)) {
      console.warn('[inkwave] non-finite actor state recovered', this.name);
      this.superJumpState = null; this.specialActive = null; this.yaw = 0; this.yawVel = 0; this.smoothY = 0; this.smoothYV = 0;
      if (this.alive) this.respawn(); else { this.pos.copy(G.level.spawnPads[this.team]); this.vel.set(0, 0, 0); }
    }
    if (!this.alive) {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0 && G.match?.canRespawn()) this.respawn();
      return;
    }
    const P = PLAYER;
    const intent = this.intent;
    const prev = this._prevIntent;
    const firePressed = intent.fire && !prev.fire;
    const jumpPressed = intent.jump && !prev.jump;
    const subReleased = !intent.sub && prev.sub;
    const specialPressed = intent.special && !prev.special;
    if (intent.squid && !prev.squid) this._squidPressT = G.time;
    if (firePressed) this._firePressT = G.time;
    prev.fire = intent.fire; prev.jump = intent.jump; prev.sub = intent.sub; prev.special = intent.special; prev.squid = intent.squid;

    this.invuln = Math.max(0, this.invuln - dt);
    this.lastDamage += dt; this.lastFire += dt; this.landT += dt; this.kidT += dt;
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 0.6);
    this.inkWarnCd -= dt;
    this.jumpBuffer = jumpPressed ? P.jumpBuffer : Math.max(0, this.jumpBuffer - dt);
    this.fireBuffer = firePressed ? P.fireBuffer : Math.max(0, this.fireBuffer - dt);
    this.hardLand = Math.max(0, this.hardLand - dt / P.hardLandTime);

    // 由 yaw/pitch 得到瞄准向量
    const cp = Math.cos(this.aimPitch);
    this.aimDir.set(Math.sin(this.aimYaw) * cp, Math.sin(this.aimPitch), Math.cos(this.aimYaw) * cp);

    // ---- 超级跳跃 / 进行中的特殊武器接管身体
    if (this.superJumpState) { this._updateSuperJump(dt); this._finishFrame(dt); return; }
    if (this.specialActive) { this._updateSpecial(dt); this._finishFrame(dt); return; }
    if (specialPressed && this.specialReady()) { this._startSpecial(); this._finishFrame(dt); return; }

    // ---- 形态：按住游泳键时为鱿鱼。同时按住游泳 + 射击 → 最近按下者优先，因此
    // 喷射中下潜和出水射击都能即时生效（出水射击会缓冲，绝不丢失）。
    const fireWins = (intent.fire || this.fireBuffer > 0) && this._firePressT >= this._squidPressT;
    const wantSquid = intent.squid && !fireWins && !this.weaponRunner.busy();
    if (wantSquid !== (this.form === 'squid')) {
      this.form = wantSquid ? 'squid' : 'kid';
      if (!wantSquid) this.kidT = 0;
      if (this.isLocal || this._nearCamera()) G.audio?.play(wantSquid ? 'squid_in' : 'squid_out', { pos: this.pos, volume: this.isLocal ? 0.8 : 0.5 });
      if (wantSquid && this.groundTeam === 1) G.fx?.burst(_v.copy(this.pos).setY(this.pos.y + 0.1), _v2.set(0, 1, 0), this.color, { count: 8, speed: 2.5, size: 0.07 });
    }
    const isSquid = this.form === 'squid';

    // ---- 脚下表面（来自上一帧的地面探测；此后位置未移动）
    this._surface();
    this.submerged = isSquid && this.grounded && this.groundTeam === 1;
    const onEnemy = this.grounded && this.groundTeam === 2 && !this.submerged;
    this.onEnemy = onEnemy;

    // ---- 爬墙（鱿鱼形态贴己方墨水墙面并向其推入）
    this._updateClimb(dt, isSquid);

    // ---- 水平移动
    if (!this.climbing) this._horizontal(dt, isSquid, onEnemy);

    // ---- 双枪：带移动方向射击时按下跳跃会翻滚而不是跳跃（翻滚由 weapons.js 负责：
    // 它消耗墨水、发出 weapon:dodge 并触发角色翻滚；其速度曲线驱动 _horizontal）
    if (this.jumpBuffer > 0 && !isSquid && this.grounded && this.weaponRunner.tryDodge?.(this.intent.move)) this.jumpBuffer = 0;

    // ---- 跳跃（带缓冲和土狼时间）
    this.coyote = this.grounded ? P.coyoteTime : this.coyote - dt;
    let jumped = false;
    if (this.jumpBuffer > 0 && (this.grounded || this.coyote > 0) && !this.climbing) {
      let jv = this.submerged ? P.swimJumpVel : P.jumpVel;
      if (onEnemy) jv *= 0.72;
      this.vel.y = jv;
      this.grounded = false; this.coyote = 0; this.jumpBuffer = 0;
      jumped = true;
      this.character.trigger('jump');
      if (this.submerged) G.fx?.burst(_v.copy(this.pos), _v2.set(0, 1, 0), this.color, { count: 10, speed: 3.5, size: 0.08 });
      if (this.isLocal || this._nearCamera()) G.audio?.play(this.submerged ? 'swim_splash' : 'jump', { pos: this.pos, volume: 0.6 });
      emit('actor:jump', { actor: this, surface: this.groundTeam, swim: this.submerged });
    }

    // ---- 积分 + 碰撞（脚部 + 身体）
    this._integrate(dt, isSquid, jumped);
    this._spawnBarrier();

    // ---- 墨水 / 生命
    if (onEnemy) {
      if (this.damageFromInk < P.enemyInkDamageCap && this.invuln <= 0) {
        const d = Math.min(P.enemyInkDps * dt, P.enemyInkDamageCap - this.damageFromInk);
        this.damageFromInk += d;
        this.hp = Math.max(1, this.hp - d);
        this.hurtFlash = Math.min(1, this.hurtFlash + dt * 0.5);
      }
      this.lastDamage = Math.min(this.lastDamage, 0.4);
    } else {
      this.damageFromInk = Math.max(0, this.damageFromInk - dt * 30);
    }
    if (this.lastDamage > P.regenDelay && this.hp < P.hp) {
      this.hp = Math.min(P.hp, this.hp + (this.submerged ? P.regenRateSwim : P.regenRate) * dt);
    }
    const wasFull = this.ink >= P.inkMax;
    if (this.submerged || this.climbing) this.ink = Math.min(P.inkMax, this.ink + P.inkRefillSwim * dt);
    else if (!isSquid && this.lastFire > P.inkRefillDelay && !this.weaponRunner.busy()) this.ink = Math.min(P.inkMax, this.ink + P.inkRefillKid * dt);
    else if (isSquid) this.ink = Math.min(P.inkMax, this.ink + P.inkRefillKid * 0.5 * dt);
    if (!wasFull && this.ink >= P.inkMax && this.isLocal) G.audio?.play('refill_full', { volume: 0.5 });

    // ---- 武器（鱿鱼 → 人形出水期间首枪被延迟 emergeDelay；期间的点击会缓冲，不会丢失）
    let fire = false, pressed = false;
    if (!isSquid && this.kidT >= P.emergeDelay) {
      const buffered = this.fireBuffer > 0;
      fire = intent.fire || buffered;
      pressed = firePressed || buffered;
      this.fireBuffer = 0;
    }
    this.weaponRunner.update(dt, { fire, firePressed: pressed, sub: intent.sub && !isSquid, subReleased: subReleased && !isSquid });

    // ---- 掉入海中
    // 海：低于水线且下方没有甲板（干船坞沟槽低于海平面，是安全的）
    if (this.pos.y < P.fallDeathY && G.level.groundHeight(this.pos.x, this.pos.z, this.pos.y + 0.6) === -Infinity) {
      G.fx?.burst(_v.copy(this.pos).setY(P.waterY + 0.05), _v2.set(0, 1, 0), new THREE.Color('#bfe9ff'), { count: 18, speed: 5, size: 0.1 });
      G.audio?.play('splat_big', { pos: this.pos });
      this.splat(this.lastDamage < 4 ? this.lastAttacker : null, 'water');
      return;
    }

    this._finishFrame(dt);
  }

  _nearCamera() {
    const c = G.rig?.gameCam || G.camera; if (!c) return false;
    return c.position.distanceToSquared(this.pos) < 30 * 30;
  }

  // 脚下的涂色：0 干燥，1 己方墨水，2 敌方墨水（仅着地时）。
  _surface() {
    const g = this.ground;
    if (this.grounded && g.hit && g.face >= 0) {
      const t = G.paint.sample(g.face, g.u, g.v);
      this.groundTeam = t === 0 ? 0 : (t - 1 === this.team ? 1 : 2);
    } else this.groundTeam = 0;
  }

  // 旧版探测（超级跳跃蓄力 / 外部调用方）：在当前坐标刷新地面 + 表面。
  _probeGround() {
    const gh = G.physics.groundProbe(this.pos.x, this.pos.y, this.pos.z, 0.4, 0.35, PLAYER.footRadius, this.ground, this.form === 'squid');
    if (gh.hit) { const t = G.paint.sample(gh.face, gh.u, gh.v); this.groundTeam = gh.face < 0 || t === 0 ? 0 : (t - 1 === this.team ? 1 : 2); }
    else this.groundTeam = 0;
  }

  // ------------------------------------------------------------------ 水平移动模型
  _horizontal(dt, isSquid, onEnemy) {
    const P = PLAYER;
    // 闪避翻滚进行时，武器运行器接管水平速度；翻滚后的锁定期你是一座固定的炮台
    if (this.weaponRunner.dodgeVel?.(this.vel)) return;
    const mv = this.grounded && this.weaponRunner.lockT > 0 ? _ZERO_MOVE : this.intent.move;
    const mh = Math.hypot(mv.x, mv.z);
    const mag = Math.min(1, mh);
    const vx = this.vel.x, vz = this.vel.z;
    const sp = Math.hypot(vx, vz);
    // ---- 空中：带轻微空中控制的矢量转向（保留动量）
    if (!this.grounded) {
      let target, accel, decel;
      if (isSquid) { target = Math.max(P.squidDrySpeed, sp); accel = P.squidAirAccel; decel = P.squidAirDecel; }
      else { target = Math.max(this.weaponRunner.moveSpeed(), P.airMinSpeed); accel = P.airAccel; decel = P.airDecel; }
      const tvx = mh > 0.01 ? (mv.x / mh) * target * mag : 0, tvz = mh > 0.01 ? (mv.z / mh) * target * mag : 0;
      const dvx = tvx - vx, dvz = tvz - vz, dl = Math.hypot(dvx, dvz);
      const rate = (mh > 0.01 ? accel : decel) * dt;
      if (dl <= rate) { this.vel.x = tvx; this.vel.z = tvz; } else { this.vel.x += (dvx / dl) * rate; this.vel.z += (dvz / dl) * rate; }
      return;
    }
    // ---- 着地：速度 + 朝向模型
    let vt, A, aIn, inKnee, outKnee, D, dMin, dKnee, W;
    if (isSquid && this.submerged) {
      vt = P.swimSpeed; A = P.swimAccel; aIn = P.swimAccelIn; inKnee = 3; outKnee = P.swimOutKnee; D = P.swimDecel; dMin = 0.5; dKnee = 4; W = P.swimTurn;
    } else if (isSquid) {
      vt = P.squidDrySpeed; A = P.squidAccel; aIn = 0.6; inKnee = 1; outKnee = 0.3; D = P.squidDecel; dMin = 0.5; dKnee = 2; W = P.squidTurn;
    } else {
      vt = this.weaponRunner.moveSpeed(); A = P.runAccel; aIn = P.runAccelIn; inKnee = P.runInKnee; outKnee = P.runOutKnee;
      D = P.runDecel; dMin = P.runDecelMin; dKnee = P.runDecelKnee; W = P.turnRate;
      if (this.hardLand > 0) vt *= 1 - (1 - P.hardLandSlow) * this.hardLand;
    }
    if (onEnemy) { vt = Math.min(vt, P.enemyInkSpeed); A = Math.min(A, P.enemyInkAccel); D = Math.max(P.enemyInkDecel, 0); }
    if (mh < 0.01) {
      // 刹车：高速时强，逐渐缓和至停止
      if (sp < 1e-4) { this.vel.x = 0; this.vel.z = 0; return; }
      const d = D * (dMin + (1 - dMin) * smoothstep(0, dKnee, sp)) * dt;
      const k = Math.max(0, sp - d) / sp;
      this.vel.x *= k; this.vel.z *= k;
      return;
    }
    const tx = mv.x / mh, tz = mv.z / mh, vts = vt * mag;
    let dx = tx, dz = tz;
    if (sp > 0.05) { dx = vx / sp; dz = vz / sp; }
    const cosA = clamp(dx * tx + dz * tz, -1, 1);
    const ang = Math.acos(cosA);
    if (sp > 0.5 && ang > P.reverseAngle) {
      // 驻停反向：刹过零点再朝新方向加速
      const tvx = tx * vts, tvz = tz * vts, ex = tvx - vx, ez = tvz - vz, el = Math.hypot(ex, ez);
      const r = Math.max(P.reverseDecel, D) * dt * (onEnemy ? 0.5 : 1);
      if (el <= r) { this.vel.x = tvx; this.vel.z = tvz; } else { this.vel.x += (ex / el) * r; this.vel.z += (ez / el) * r; }
      return;
    }
    // 朝向朝输入方向回转（低速时更快）—— 转弯保持全速切弯而不会减速下沉
    const wmax = W * (1 + P.turnRateSlow * (1 - smoothstep(0, vt, sp)));
    const rot = Math.min(ang, wmax * dt);
    if (rot > 1e-6) {
      const s = (dz * tx - dx * tz) >= 0 ? 1 : -1;
      const c = Math.cos(rot * s), sn = Math.sin(rot * s);
      const nx = dx * c + dz * sn, nz = -dx * sn + dz * c;
      dx = nx; dz = nz;
    }
    let ns;
    if (sp < vts) {
      const a = A * (aIn + (1 - aIn) * smoothstep(0, inKnee, sp)) * clamp((vts - sp) / (outKnee * vt), P.runOutMin, 1);
      ns = Math.min(vts, sp + a * dt);
    } else {
      // 超速时（游泳出水滑行、进入敌方墨水、开始射击）：按刹车速率削减
      ns = Math.max(vts, sp - D * (dMin + (1 - dMin) * smoothstep(0, dKnee, sp - vts)) * dt);
    }
    this.vel.x = dx * ns; this.vel.z = dz * ns;
  }

  // ------------------------------------------------------------------ 角色控制器
  _integrate(dt, isSquid, jumped) {
    const P = PLAYER;
    if (this.climbing) {
      this.pos.addScaledVector(this.vel, dt);
      G.physics.collideBody(this.pos, P.radius, P.squidBodyLift, P.squidHeight, this.contacts, false, true);
      if (this.contacts.ceiling && this.vel.y > 0) this.vel.y = 0;
      this.grounded = false;
      this.airTime = 0;
      return;
    }
    const wasGrounded = this.grounded && !jumped;
    if (wasGrounded) {
      // 跟随地平面：垂直分量在当前水平速度下让脚保持在表面
      const n = this.groundN;
      this.vel.y = -(this.vel.x * n.x + this.vel.z * n.z) / Math.max(0.35, n.y);
    } else {
      let g = P.gravity;
      if (this.vel.y < 0) g *= P.fallGravityMul;
      if (Math.abs(this.vel.y) < P.apexBand) g *= P.apexGravityMul;
      this.vel.y = Math.max(-P.maxFall, this.vel.y - g * dt);
    }
    const prevY = this.pos.y;
    this.pos.addScaledVector(this.vel, dt);
    this._resolve(isSquid, prevY, wasGrounded);
  }

  // 先身体（墙/天花板）再脚部（地面吸附 / 着陆）。`stick` = 我们原本着地且没有跳跃。
  _resolve(isSquid, prevY, stick) {
    const P = PLAYER;
    const lift = isSquid ? P.squidBodyLift : P.stepUp;
    const height = isSquid ? P.squidHeight : P.height;
    const c = G.physics.collideBody(this.pos, P.radius, lift, height, this.contacts, stick, isSquid);
    if (c.ceiling && this.vel.y > 0) this.vel.y = 0;
    if (c.wall) {
      const n = c.wallNormal;
      const vn = this.vel.x * n.x + this.vel.z * n.z;
      if (vn < 0) { this.vel.x -= n.x * vn; this.vel.z -= n.z * vn; }
    }
    const gh = this.ground;
    const up = isSquid ? P.squidStepUp : P.stepUp;
    const wasGrounded = this.grounded;
    let grounded = false;
    if (stick) {
      G.physics.groundProbe(this.pos.x, this.pos.y, this.pos.z, up, P.stepDown, P.footRadius, gh, isSquid);
      if (gh.hit) {
        const dy = gh.y - this.pos.y;
        this.pos.y = gh.y;
        grounded = true;
        // 不连续（路缘、上/下台阶）在视觉上缓动；斜坡跟随和坡道折角保持精确
        if (Math.abs(dy) > 0.06) this.smoothY -= dy;
      }
    } else if (this.vel.y <= 0.5) {
      // 着陆：从本帧经过的最高点向下探测（永不穿透），带边缘辅助
      const top = Math.max(prevY, this.pos.y);
      const assist = isSquid ? P.squidStepUp : P.ledgeAssist;
      G.physics.groundProbe(this.pos.x, this.pos.y, this.pos.z, (top - this.pos.y) + assist, 0.02, P.footRadius, gh, isSquid);
      if (gh.hit && gh.y >= this.pos.y - 0.02 && (this.vel.y <= 0 || gh.y - this.pos.y < 0.02)) {
        // 从上方接触是连续的；只有边缘辅助弹起（上一帧脚已低于顶部
        // 的情况）才是需要缓动的视觉台阶
        const pop = gh.y - prevY;
        this.pos.y = gh.y;
        grounded = true;
        if (pop > 0.035) this.smoothY -= pop;
      }
    }
    if (grounded) {
      this.groundN.copy(gh.normal);
      if (!wasGrounded) this._onLand(isSquid);
      this.vel.y = 0;
    }
    this.grounded = grounded;
    this.airTime = grounded ? 0 : this.airTime + 1 / 60;
  }

  _onLand(isSquid) {
    const P = PLAYER;
    const speed = Math.max(0, -this.vel.y);
    this.landSpeed = speed;
    this.landT = 0;
    if (speed > P.hardLandSpeed) this.hardLand = clamp((speed - P.hardLandSpeed) / 6 + 0.5, 0, 1);
    if (speed > 3) {
      this.character.trigger('land', speed);
      this.grounded = true; this._surface();
      const swim = isSquid && this.groundTeam === 1;
      if (!this.specialActive && (this.isLocal || this._nearCamera())) G.audio?.play(swim ? 'swim_splash' : 'land', { pos: this.pos, volume: clamp(speed / 14, 0.25, 0.9) });
      emit('actor:land', { actor: this, speed, surface: this.groundTeam, pos: this.pos.clone() });
      if (this.isLocal && speed > 7) rumble(this, clamp((speed - 7) / 14, 0.05, 0.5), clamp(speed / 22, 0.1, 0.55), 70 + Math.min(90, speed * 4));
    }
  }

  _spawnBarrier() {
    const pad = G.level.spawnPads[this.enemyTeam];
    const R = G.level.spawnBarrier;
    const dx = this.pos.x - pad.x, dz = this.pos.z - pad.z;
    const d = Math.hypot(dx, dz);
    if (d < R && this.pos.y > pad.y - 1.0) {
      const k = (R - d) / Math.max(d, 0.01);
      this.pos.x += dx * k; this.pos.z += dz * k;
      const vn = (this.vel.x * dx + this.vel.z * dz) / Math.max(d, 0.01);
      if (vn < 0) { this.vel.x -= (dx / d) * vn * 1.6; this.vel.z -= (dz / d) * vn * 1.6; }
    }
  }

  // ------------------------------------------------------------------ 爬墙
  _updateClimb(dt, isSquid) {
    const P = PLAYER;
    this.climbExit = Math.max(0, this.climbExit - dt);
    if (!isSquid || this.climbExit > 0) { if (this.climbing) this._setClimb(false); return; }
    const mv = this.intent.move;
    const mh = Math.hypot(mv.x, mv.z), mag = Math.min(1, mh);
    const dir = _fwd;
    if (this.climbing) dir.set(-this.wallN.x, 0, -this.wallN.z);
    else { if (mh < 0.2) return; dir.set(mv.x, 0, mv.z); }
    if (dir.lengthSq() < 1e-6) return;
    dir.normalize();
    _v.copy(this.pos); _v.y += 0.3;
    const h = G.physics.raycast(_v, dir, P.radius + 0.35, this.wallHit);
    const isWall = h.hit && Math.abs(h.normal.y) < 0.5;
    const inked = isWall && h.face >= 0 && G.paint.sample(h.face, h.u, h.v) - 1 === this.team;
    const into = isWall && mh > 0.01 ? -(mv.x * h.normal.x + mv.z * h.normal.z) / mh : 0;
    if (!this.climbing) {
      if (!(inked && into > P.climbAttachDot)) return;
      this.wallN.copy(h.normal);
      this.climbV = Math.max(0, this.vel.y);
      this._setClimb(true);
    }
    if (!h.hit) { this._ledgePop(dir); return; }                       // 越过顶部
    if (!inked) {                                                        // 脚下墨水耗尽：松手
      this._setClimb(false); this.vel.y = Math.min(this.vel.y, 1.5);
      this.vel.x += h.normal.x * 1.2; this.vel.z += h.normal.z * 1.2; this.climbExit = 0.2;
      return;
    }
    if (into < P.climbDetachDot) {                                       // 向外推：跳离墙面
      this._setClimb(false);
      this.vel.set(h.normal.x * 3.2, 3.2, h.normal.z * 3.2); this.climbExit = 0.3;
      return;
    }
    this.wallN.copy(h.normal);
    // 上方还有我们的墨水吗？（停在墨水边界而不是飞过去）
    _v.copy(this.pos); _v.y += 0.85;
    const hu = G.physics.raycast(_v, dir, P.radius + 0.45, this._ledgeHit);
    const capped = hu.hit && Math.abs(hu.normal.y) < 0.5 && !(hu.face >= 0 && G.paint.sample(hu.face, hu.u, hu.v) - 1 === this.team);
    // 爬升速度缓入（不会瞬间 0 → 7.5 m/s），摇杆中立时吸附，并逐渐靠近
    // 顶部进入范围时的边缘弹起速度（使弹起不会猛拉鱿鱼的垂直速度）
    let want = capped ? 0 : P.climbSpeed * clamp(into, 0, 1) * mag;
    if (!hu.hit && want > 0) want = Math.min(want, Math.sqrt(2 * P.gravity * P.apexGravityMul * (P.ledgePopClear + 0.3)));
    const a = P.climbAccel * dt * (want > this.climbV ? 1 : 1.6);
    this.climbV = this.climbV < want ? Math.min(want, this.climbV + a) : Math.max(want, this.climbV - a);
    this.vel.y = this.climbV;
    // 贴紧墙面，沿墙侧滑
    const n = h.normal;
    const side = _v2.set(mv.x, 0, mv.z);
    side.addScaledVector(n, -side.dot(n));
    this.vel.x = side.x * P.climbSideSpeed - n.x * 1.2;
    this.vel.z = side.z * P.climbSideSpeed - n.z * 1.2;
    this.anim.wallNormal.copy(n);
  }

  _setClimb(on) {
    if (this.climbing === on) return;
    this.climbing = on;
    if (!on) this.climbV = 0;
    emit('actor:climb', { actor: this, on });
  }

  // 到达墙顶：一次受控跳跃，以 ledgePopClear 越过边缘并落到上面。
  _ledgePop(dir) {
    const P = PLAYER;
    _v.copy(this.pos).addScaledVector(dir, P.radius + 0.32); _v.y = this.pos.y + 1.4;
    const t = G.physics.raycast(_v, DOWN, 2.0, this._ledgeHit, true);
    const top = t.hit && t.normal.y > WALKABLE ? t.point.y : this.pos.y + 0.3;
    const g = P.gravity * P.apexGravityMul;
    const rise = Math.max(0.25, top + P.ledgePopClear - this.pos.y);
    const cv = this.climbV;             // （在 _setClimb 清除它之前读取）—— 保持垂直速度连续
    this._setClimb(false);
    this.vel.y = Math.max(Math.sqrt(2 * g * rise), Math.min(cv, 6.5));
    this.vel.x = dir.x * P.ledgePopCarry; this.vel.z = dir.z * P.ledgePopCarry;
    this.climbExit = 0.3;
    this.grounded = false;
    G.fx?.burst(_v2.copy(this.pos).setY(this.pos.y + 0.3), _v.set(0, 1, 0), this.color, { count: 7, speed: 2.6, size: 0.07 });
    if (this.isLocal || this._nearCamera()) G.audio?.play('swim_splash', { pos: this.pos, volume: 0.45 });
  }

  // ------------------------------------------------------------------ 超级跳跃
  canSuperJump() { return this.alive && !this.superJumpState && !this.specialActive && G.match?.playing(); }

  // 朝队友（或固定点）发射。原地以发光鱿鱼形态蓄力，然后划过天空。
  superJump(target) {
    if (!this.canSuperJump()) return false;
    this.superJumpState = { phase: 'charge', t: 0, target, from: new THREE.Vector3(), to: new THREE.Vector3(), marker: 0 };
    this.form = 'squid';
    this._setClimb(false);
    this.weaponRunner.reset();
    G.audio?.play('super_jump', { pos: this.isLocal ? undefined : this.pos, volume: this.isLocal ? 0.9 : 0.6 });
    emit('superjump', { actor: this, phase: 'charge' });
    return true;
  }

  _updateSuperJump(dt) {
    const s = this.superJumpState;
    s.t += dt;
    if (s.phase === 'charge') {
      this.vel.set(0, 0, 0);
      this.form = 'squid';
      this._probeGround();
      if (s.t > 0.75) {
        const tgt = s.target;
        const isActor = !!(tgt && tgt.pos && tgt.pos.isVector3);
        if (isActor && !tgt.alive) { this.superJumpState = null; return; }
        s.from.copy(this.pos);
        if (isActor) {
          // 落在队友稍前方（在他们面向我们的那一侧），而不是落在他们头上
          s.to.copy(tgt.pos);
          const dx = this.pos.x - tgt.pos.x, dz = this.pos.z - tgt.pos.z, d = Math.hypot(dx, dz) || 1;
          _v2.set(tgt.pos.x + (dx / d) * 1.1, tgt.pos.y + 0.6, tgt.pos.z + (dz / d) * 1.1);
          const g = G.physics.raycast(_v2, DOWN, 2.5, this.groundHit);
          if (g.hit && g.normal.y > 0.6 && !G.level.pointInside(_v.copy(g.point).setY(g.point.y + 0.5), 0.3)) s.to.copy(g.point);
        } else s.to.copy(tgt);
        s.phase = 'flight'; s.t = 0;
        s.dur = 1.15 + Math.min(0.6, s.from.distanceTo(s.to) / 80);
        this.invuln = Math.max(this.invuln, s.dur + 0.2);
        G.fx?.burst(_v.copy(this.pos), _v2.set(0, 1, 0), this.color, { count: 16, speed: 6, size: 0.1 });
        rumble(this, 0.35, 0.5, 140);
        emit('superjump', { actor: this, phase: 'flight', to: s.to.clone() });
      }
      return;
    }
    if (s.phase === 'flight') {
      const k = Math.min(1, s.t / s.dur);
      // 水平：缓入缓出；垂直：快速起跳，再以更陡更快的速度落向目标
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const apex = 11 + s.from.distanceTo(s.to) * 0.08;
      const kv = Math.pow(k, 0.86);
      _v.lerpVectors(s.from, s.to, e);
      _v.y += Math.sin(Math.PI * kv) * apex;
      this.vel.copy(_v).sub(this.pos).multiplyScalar(1 / Math.max(dt, 1e-3));
      this.pos.copy(_v);
      this.form = k > 0.82 ? 'kid' : 'squid';
      s.marker += dt;
      if (s.marker > 0.12) { s.marker = 0; G.fx?.ring(_v2.copy(s.to).setY(s.to.y + 0.05), _v.set(0, 1, 0), this.color, { radius: 1.6, life: 0.5 }); }
      if (k >= 1) {
        this.superJumpState = null;
        this.vel.set(0, -12, 0);          // 通过 _onLand 着陆（压扁、着陆事件、音频）
        this.form = 'kid'; this.kidT = 0.05;
        this.grounded = false;
        this._resolve(false, this.pos.y + 0.4, false);
        if (!this.grounded) { this.grounded = true; this._resolve(false, this.pos.y, true); if (!this.grounded) this.vel.y = -6; }
        this.addTurf(G.paint.splat(_v.copy(this.pos).setY(this.pos.y + 0.3), 1.4, this.team, { seed: Math.random() }));
        G.fx?.burst(this.pos, _v2.set(0, 1, 0), this.color, { count: 14, speed: 5, size: 0.09 });
        if (this.isLocal) emit('shake', { amount: 0.35 });
        rumble(this, 0.55, 0.45, 170);
        emit('superjump:land', { actor: this, pos: this.pos.clone() });
      }
    }
  }

  // ------------------------------------------------------------------ 特殊武器
  _startSpecial() {
    const id = this.weapon.special;
    this.special = 0;
    this.stats.specials++;
    this.form = 'kid';
    this._setClimb(false);
    emit('special:use', { actor: this, id });
    G.audio?.play('special_activate', { pos: this.isLocal ? undefined : this.pos, volume: this.isLocal ? 1 : 0.7 });
    rumble(this, 0.25, 0.45, 120);
    if (id === 'slam') {
      this.specialActive = { id, t: 0, phase: 'rise', armor: true, startY: this.pos.y };
      this.vel.set(this.vel.x * 0.3, 11.5, this.vel.z * 0.3);
      this.grounded = false;
      this.character.trigger('special_leap');
    } else if (id === 'storm') {
      this.specialActive = { id, t: 0, phase: 'throw', armor: false };
      this.character.trigger('throw');
      G.projectiles.throwStorm(this);
    }
  }

  _updateSpecial(dt) {
    const s = this.specialActive;
    s.t += dt;
    const sp = SPECIALS[s.id];
    if (s.id === 'storm') {
      // 短暂的投掷动画，然后恢复控制
      if (s.t > 0.35) this.specialActive = null;
      this.vel.x *= Math.exp(-6 * dt); this.vel.z *= Math.exp(-6 * dt);
      const stick = this.grounded;
      if (!stick) this.vel.y -= PLAYER.gravity * dt; else this.vel.y = 0;
      const py = this.pos.y;
      this.pos.addScaledVector(this.vel, dt);
      this._resolve(false, py, stick);
      return;
    }
    // 猛击
    const mv = this.intent.move;
    if (s.phase === 'rise') {
      this.vel.y -= PLAYER.gravity * 0.9 * dt;
      this.vel.x = damp(this.vel.x, mv.x * 2.5, 6, dt); this.vel.z = damp(this.vel.z, mv.z * 2.5, 6, dt);
      if (s.t > sp.rise) { s.phase = 'hang'; s.t = 0; this.vel.set(0, 0.6, 0); }
    } else if (s.phase === 'hang') {
      this.vel.y = 0.4;
      if (s.t > sp.hang) { s.phase = 'fall'; s.t = 0; this.vel.set(0, -34, 0); this.character.trigger('special_slam'); }
    } else if (s.phase === 'fall') {
      this.vel.y = -34;
    }
    const py = this.pos.y;
    this.pos.addScaledVector(this.vel, dt);
    this.grounded = false;
    this._resolve(false, py, false);
    if (s.phase === 'fall' && (this.grounded || s.t > 1.2)) {
      this._slamImpact(sp);
      this.specialActive = null;
      this.invuln = 0.3;
    }
  }

  _slamImpact(sp) {
    const c = this.pos;
    let area = 0;
    area += G.paint.splat(_v.copy(c).setY(c.y + 0.3), sp.radius * 0.72, this.team, { seed: Math.random() });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + Math.random() * 0.3;
      const r = sp.radius * (0.55 + Math.random() * 0.3);
      _v.set(c.x + Math.cos(a) * r, c.y + 0.6, c.z + Math.sin(a) * r);
      area += G.paint.splat(_v, 1.1 + Math.random() * 0.6, this.team, { seed: Math.random() });
    }
    this.addTurfNoSpecial(area);
    G.fx?.explosion(_v.copy(c).setY(c.y + 0.3), this.color, sp.radius);
    G.audio?.play('special_slam', { pos: c });
    emit('shake', { pos: c.clone(), amount: 1.0 });
    emit('special:slam', { actor: this, pos: c.clone(), radius: sp.radius });
    rumble(this, 0.9, 0.7, 320);
    for (const a of G.actors) {
      if (a.team === this.team || !a.alive) continue;
      const d = a.pos.distanceTo(c);
      if (d > sp.radius) continue;
      const dmg = d < sp.killRadius ? sp.damageMax : sp.damageMin + (sp.damageMax - sp.damageMin) * 0.3 * (1 - (d - sp.killRadius) / (sp.radius - sp.killRadius));
      _v.copy(a.pos); _v.y += 0.8;
      if (G.physics.los(_v2.copy(c).setY(c.y + 0.8), _v)) G.projectiles.applyHit(this, a, dmg, 'slam');
    }
  }

  addTurfNoSpecial(area) { if (area > 0) { this.stats.turf += area; emit('turf', { actor: this, area }); } }

  // ------------------------------------------------------------------ 朝向
  // 带速率上限的临界阻尼角度弹簧：小修正很快，大转向以平滑的
  // 缓入缓出扫过而不是指数突变。yawVel 兼作动画的 turnRate。
  _face(dt, isSquid) {
    const P = PLAYER;
    const a = this.anim;
    const mv = this.intent.move;
    const mh = Math.hypot(mv.x, mv.z);
    const hs = Math.hypot(this.vel.x, this.vel.z);
    this.fireFacing = Math.max(0, this.fireFacing - dt);
    let target = null, omega = P.faceOmega, maxRate = P.faceMaxRate, maxAcc = P.faceMaxAcc;
    if (this.specialActive || this.superJumpState) {
      if (hs > 0.6) target = Math.atan2(this.vel.x, this.vel.z);
    } else if (this.weaponRunner.firingPose() || this.fireFacing > 0 || this.intent.sub) {
      target = this.aimYaw; omega = P.aimFaceOmega; maxRate = P.aimFaceMaxRate; maxAcc = P.aimFaceMaxAcc;
    } else if (this.climbing) {
      target = Math.atan2(-this.wallN.x, -this.wallN.z); omega = 26; maxRate = 18;
    } else {
      if (mh > 0.2) target = Math.atan2(mv.x, mv.z);
      else if (hs > 0.6) target = Math.atan2(this.vel.x, this.vel.z);
      if (isSquid) { omega = P.squidFaceOmega; maxRate = this.submerged ? P.swimFaceMaxRate : P.squidFaceMaxRate; maxAcc = P.squidFaceMaxAcc; }
    }
    // 前馈目标自身的角速度（射击时转鼠标、切弯奔跑），使身体追踪
    // 平滑移动的目标且无稳态滞后；离散跳变（新的摇杆/按键方向）不获得额外推动
    let targetRate = 0;
    if (target !== null && this._faceTarget !== null) {
      const d = angleDiff(this._faceTarget, target);
      if (Math.abs(d) < 0.12) targetRate = clamp(d / Math.max(dt, 1e-4), -maxRate, maxRate);
    }
    this._faceTarget = target;
    let acc;
    if (target === null) acc = -2 * omega * this.yawVel;
    else acc = omega * omega * angleDiff(this.yaw, target) + 2 * omega * (targetRate - this.yawVel);
    // 角加速度也有上限：转向在几帧内加速起来，而不是瞬间达到满速率
    this.yawVel = clamp(this.yawVel + clamp(acc, -maxAcc, maxAcc) * dt, -maxRate, maxRate);
    if (Math.abs(this.yawVel) < 1e-5) this.yawVel = 0;   // 不留非规格化数尾巴
    this.yaw += this.yawVel * dt;
    if (this.yaw > Math.PI) this.yaw -= TAU; else if (this.yaw < -Math.PI) this.yaw += TAU;
    a.turnRate = this.yawVel;
  }

  // ------------------------------------------------------------------ 视觉
  _finishFrame(dt) {
    const a = this.anim;
    const isSquid = this.form === 'squid';
    this._face(dt, isSquid);
    const hs = Math.hypot(this.vel.x, this.vel.z);
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    a.speed = hs;
    const inv = 1 / Math.max(hs, 0.001);
    const lmx = hs > 0.1 ? (this.vel.x * cy - this.vel.z * sy) * inv : 0;
    const lmz = hs > 0.1 ? (this.vel.x * sy + this.vel.z * cy) * inv : 0;
    a.localMove.x = -lmx; a.localMove.z = lmz;
    a.grounded = this.grounded;
    a.vy = this.vel.y;
    a.aimPitch = this.aimPitch;
    a.firing = this.weaponRunner.firingPose();
    a.charge = this.weaponRunner.charge;
    a.rolling = this.weaponRunner.rolling;
    a.subAim = !!this.weaponRunner.aimingSub;      // 炸弹已上膛
    a.form = !isSquid ? 'kid' : this.climbing ? 'climb' : this.submerged ? 'swim' : 'squid';
    if (this.specialActive) a.form = 'kid';
    a.ink = this.ink / PLAYER.inkMax;
    a.lowInk = this.ink < 18;
    a.special = this.specialFrac();
    a.invuln = this.invuln > 0;
    a.hp = clamp(this.hp / PLAYER.hp, 0, 1);
    a.inEnemyInk = !!this.onEnemy;
    a.surface = this.grounded ? this.groundTeam : 0;
    // 视觉台阶平滑（临界阻尼，约 0.12 s）
    const w = 24;
    const acc = -w * w * this.smoothY - 2 * w * this.smoothYV;
    this.smoothYV += acc * dt; this.smoothY += this.smoothYV * dt;
    if (Math.abs(this.smoothY) > 0.7) { this.smoothY = Math.sign(this.smoothY) * 0.7; }
    if (Math.abs(this.smoothY) < 1e-4 && Math.abs(this.smoothYV) < 1e-3) { this.smoothY = 0; this.smoothYV = 0; }
    const ch = this.character;
    ch.root.position.copy(this.pos);
    ch.root.position.y += this.smoothY;
    ch.root.rotation.y = this.yaw;
    ch.setHurt(Math.max(this.hurtFlash, 1 - this.hp / PLAYER.hp) * (this.hp < PLAYER.hp ? 1 : 0), G.teamColors[this.enemyTeam]);
    ch.update(dt, a);
    this._events(a);
    // 游泳尾迹
    if (a.form === 'swim' && hs > 2 && G.fx) {
      this._wakeT = (this._wakeT || 0) + dt;
      if (this._wakeT > 0.05) { this._wakeT = 0; G.fx.wake(this.pos, _v.set(this.vel.x, 0, this.vel.z).normalize(), this.color, hs); }
    }
  }

  // 供 FX / HUD / 音频系统使用的状态变化事件（docs/EVENTS.md）
  _events(a) {
    const kidForm = this.form === 'squid' ? 'squid' : 'kid';
    if (kidForm !== this._evForm) { this._evForm = kidForm; emit('actor:form', { actor: this, form: kidForm, surface: this.groundTeam }); }
    const sub = a.form === 'swim' || a.form === 'climb';
    if (sub !== this._evSub) {
      this._evSub = sub;
      const speed = Math.hypot(this.vel.x, this.vel.z);
      emit(sub ? 'actor:dive' : 'actor:emerge', { actor: this, pos: this.pos.clone(), speed });
    }
    if (!!this.onEnemy !== this._evEnemy) { this._evEnemy = !!this.onEnemy; emit('actor:enemyInk', { actor: this, on: this._evEnemy }); }
  }

  // 脚部的视觉（平滑后）世界坐标 —— 摄像机和名牌应跟随它，而不是原始 pos。
  visualPos(out) { return out.set(this.pos.x, this.pos.y + this.smoothY, this.pos.z); }
}
