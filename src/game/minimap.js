// 俯视涂地图。HUD 为 `canvas` 加框（角落 + TAB 展开），并在归一化 canvas 空间中
// 于其上绘制玩家圆点 / 超级跳跃信标，因此 `w/h` === canvas 尺寸，`toCanvas` 是唯一的投影。
//
// 图层（全部为 2D canvas，每帧零分配）：
//   base   （按布局 + 观察方）  带涌浪的海面、按各块颜色着色的高度表面、山体阴影的斜坡、
//                                      高块投下的柔和阳光阴影、接触 AO、清晰边缘、格栅、道具
//   ink    （≤ 6 Hz，基于 paint.version）  双线性队伍场 → 平滑抗锯齿团块、光泽浮雕边缘
//   flash  （随墨水）                  新占领的像素，在约 0.4 s 内淡出
//   live   （每帧）               出生点、炸弹（引信闪烁）、风暴云 + 降雨半径、砸地冲击环、
//                                      超级跳跃落点、重生脉冲、墨斑爆发
import { G, on } from '../core/ctx.js';
import { SPECIALS, SUB } from '../config.js';

const TAU = Math.PI * 2;
let CURRENT = null;          // 实时 Minimap（每个关卡布局构建一个新的）
const fxList = [];           // 临时地图特效（共享；布局变化时清除）
const live = () => { const m = G.match; return !!(m && !m.attract); };
function pushFx(fx) { if (!CURRENT || !live()) return; if (fxList.length > 40) fxList.shift(); fxList.push(fx); }
on('special:slam', ({ actor, pos, radius }) => pushFx({ kind: 'slam', x: pos.x, z: pos.z, team: actor ? actor.team : 0, r: radius || SPECIALS.slam.radius, t: 0, life: 0.9 }));
on('bomb:explode', ({ pos, team, radius }) => pushFx({ kind: 'boom', x: pos.x, z: pos.z, team: team | 0, r: radius || SUB.bomb.radius, t: 0, life: 0.7 }));
on('superjump', ({ actor, phase, to }) => { if (phase === 'flight' && to) pushFx({ kind: 'jump', x: to.x, z: to.z, team: actor.team, actor, t: 0, life: 3 }); });
on('superjump:land', ({ actor }) => { for (const f of fxList) if (f.kind === 'jump' && f.actor === actor) f.life = Math.min(f.life, f.t + 0.35); });
on('respawn', ({ actor }) => { const p = G.level?.spawnPads?.[actor.team]; if (p) pushFx({ kind: 'spawn', x: p.x, z: p.z, team: actor.team, t: 0, life: 0.8 }); });
on('splatted', ({ victim, attacker }) => { if (victim && victim.pos) pushFx({ kind: 'splat', x: victim.pos.x, z: victim.pos.z, team: attacker ? attacker.team : 1 - victim.team, t: 0, life: 1.6 }); });

// 线性 → sRGB 0..255
function lin2s(c) { return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)); }
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Minimap {
  constructor(level, paint, pxPerM = 7) {
    this.level = level; this.paint = paint;
    const B = level.bounds;
    this.s = pxPerM;
    this.w = Math.round((B.maxX - B.minX) * pxPerM);
    this.h = Math.round((B.maxZ - B.minZ) * pxPerM);
    const mk = () => { const c = document.createElement('canvas'); c.width = this.w; c.height = this.h; return c; };
    this.canvas = mk();
    this.ctx = this.canvas.getContext('2d');
    this.base = mk(); this.bctx = this.base.getContext('2d', { willReadFrequently: true });
    this.inkC = mk(); this.ictx = this.inkC.getContext('2d');
    this.flashC = mk(); this.fctx = this.flashC.getContext('2d');
    this.inkImg = this.ictx.createImageData(this.w, this.h);
    this.flashImg = this.fctx.createImageData(this.w, this.h);
    this.flip = false;
    this.version = -1;
    this.timer = 0;
    this.time = 0;
    this.flashT = 9;
    this._team = [null, null];
    CURRENT = this;
    fxList.length = 0;
    this._built = false;
    this._band = 0;
    // 光栅化 + 着色阶段（约 0.1–0.3 s）在加载后浏览器空闲时运行；对局则会强制其提前执行
    const idle = typeof requestIdleCallback === 'function' ? (fn) => requestIdleCallback(fn, { timeout: 1500 }) : (fn) => setTimeout(fn, 60);
    idle(() => { if (!this._built && CURRENT === this) this._build(); });
  }

  setViewerTeam(team) {
    const f = team === 1;
    if (f === this.flip && this._built) { this.version = -1; return; }
    this.flip = f;
    this._build();
    this.version = -1;
  }
  ensure() { if (!this._built) this._build(); }

  // 世界 → canvas 像素（浮点）
  toCanvas(x, z, out = { x: 0, y: 0 }) {
    const B = this.level.bounds;
    let cx = (B.maxX - x) * this.s, cy = (B.maxZ - z) * this.s;
    if (this.flip) { cx = this.w - cx; cy = this.h - cy; }
    out.x = cx; out.y = cy;
    return out;
  }
  _worldX(px) { const B = this.level.bounds; const c = this.flip ? this.w - px : px; return B.maxX - c / this.s; }
  _worldZ(py) { const B = this.level.bounds; const c = this.flip ? this.h - py : py; return B.maxZ - c / this.s; }

  // ------------------------------------------------------------------------------------------ 静态图层
  _build() {
    const W = this.w, H = this.h, N = W * H, lvl = this.level, s = this.s;
    const hgt = (this.hgt = new Float32Array(N).fill(-99));
    const top = (this.topBlock = new Int32Array(N).fill(-1));
    const nrm = (this.nrm = new Float32Array(N * 2));
    const tc = { x: 0, y: 0 };
    // 1) 光栅化每个实体块的顶面（含斜坡）→ 高度 + 所属块 + 法线
    for (const b of lvl.blocks) {
      if (!b.solid) continue;
      const n = b.axes[1];
      if (n.y < 0.45) continue;
      const tx = b.center.x + n.x * b.half.y, ty = b.center.y + n.y * b.half.y, tz = b.center.z + n.z * b.half.y;
      this.toCanvas(b.aabbMax.x, b.aabbMax.z, tc); let x0 = tc.x, y0 = tc.y;
      this.toCanvas(b.aabbMin.x, b.aabbMin.z, tc); let x1 = tc.x, y1 = tc.y;
      if (x0 > x1) [x0, x1] = [x1, x0]; if (y0 > y1) [y0, y1] = [y1, y0];
      const px0 = Math.max(0, Math.floor(x0)), px1 = Math.min(W - 1, Math.ceil(x1)), py0 = Math.max(0, Math.floor(y0)), py1 = Math.min(H - 1, Math.ceil(y1));
      const a0 = b.axes[0], a2 = b.axes[2];
      const cnx = this.flip ? n.x : -n.x, cny = this.flip ? n.z : -n.z;   // canvas 空间中的法线
      for (let py = py0; py <= py1; py++) {
        const z = this._worldZ(py + 0.5);
        for (let px = px0; px <= px1; px++) {
          const x = this._worldX(px + 0.5);
          const y = ty - (n.x * (x - tx) + n.z * (z - tz)) / n.y;
          const dx = x - b.center.x, dy = y - 0.01 - b.center.y, dz = z - b.center.z;
          if (Math.abs(dx * a0.x + dy * a0.y + dz * a0.z) > b.half.x || Math.abs(dx * a2.x + dy * a2.y + dz * a2.z) > b.half.z) continue;
          const i = py * W + px;
          if (y > hgt[i]) { hgt[i] = y; top[i] = b.id; nrm[i * 2] = cnx; nrm[i * 2 + 1] = cny; }
        }
      }
    }
    // 2) 涂地像素 → 涂色单元（双线性场：基础单元 + 小数部分 + 邻接步长）
    const P = this.paint;
    const faces = P.paintFaces.filter((f) => f.turf).sort((a, b) => a.origin.y - b.origin.y);
    const cell = (this.pixCell = new Int32Array(N).fill(-1));
    const fx = (this.pixFx = new Uint8Array(N)), fy = (this.pixFy = new Uint8Array(N));
    const sx = (this.pixSx = new Int8Array(N)), sy = (this.pixSy = new Int32Array(N));
    for (const f of faces) {
      if (f.n.y < 0.45) continue;
      const ux = f.u.x, uz = f.u.z, vx = f.v.x, vz = f.v.z;
      const uh = ux * ux + uz * uz, vh = vx * vx + vz * vz;
      if (uh < 1e-4 || vh < 1e-4) continue;
      // 该面的 canvas 包围盒
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (const [a, c] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        this.toCanvas(f.origin.x + ux * f.su * a + vx * f.sv * c, f.origin.z + uz * f.su * a + vz * f.sv * c, tc);
        bx0 = Math.min(bx0, tc.x); bx1 = Math.max(bx1, tc.x); by0 = Math.min(by0, tc.y); by1 = Math.max(by1, tc.y);
      }
      const px0 = Math.max(0, Math.floor(bx0)), px1 = Math.min(W - 1, Math.ceil(bx1)), py0 = Math.max(0, Math.floor(by0)), py1 = Math.min(H - 1, Math.ceil(by1));
      const faceTop = f.origin.y + Math.max(0, f.u.y * f.su) + Math.max(0, f.v.y * f.sv);
      for (let py = py0; py <= py1; py++) {
        const z = this._worldZ(py + 0.5);
        for (let px = px0; px <= px1; px++) {
          const i = py * W + px;
          if (hgt[i] > faceTop + 0.05) continue;             // 此处有更高的东西遮住该面
          const x = this._worldX(px + 0.5);
          const dx = x - f.origin.x, dz = z - f.origin.z;
          const a = (dx * ux + dz * uz) / uh, c = (dx * vx + dz * vz) / vh;   // 沿 u / v 的米数
          if (a < 0 || c < 0 || a >= f.su || c >= f.sv) continue;
          const cu = a / f.cu - 0.5, cv = c / f.cv - 0.5;
          let iu = Math.floor(cu), iv = Math.floor(cv);
          let tu = cu - iu, tv = cv - iv;
          if (iu < 0) { iu = 0; tu = 0; } if (iv < 0) { iv = 0; tv = 0; }
          if (iu >= f.nu - 1) { iu = f.nu - 1; tu = 0; } if (iv >= f.nv - 1) { iv = f.nv - 1; tv = 0; }
          const k = f.grid + iv * f.nu + iu;
          if (P.dead[k]) continue;
          cell[i] = k; fx[i] = Math.round(tu * 255); fy[i] = Math.round(tv * 255);
          sx[i] = iu < f.nu - 1 && !P.dead[k + 1] ? 1 : 0;
          sy[i] = iv < f.nv - 1 && !P.dead[k + f.nu] ? f.nu : 0;
        }
      }
    }
    this._drawBase();
    this.owner = new Uint8Array(N);
    this._built = true;
  }

  _drawBase() {
    const W = this.w, H = this.h, N = W * H, hgt = this.hgt, top = this.topBlock, nrm = this.nrm, lvl = this.level, s = this.s;
    const img = this.bctx.createImageData(W, H), d = img.data;
    const theme = G.game?.theme || G.game?.mapDef?.theme || 'day';
    const dusk = theme === 'sunset';
    // 太阳来自地图左上角；阴影投向右下
    const Lx = -0.62, Ly = -0.78;
    const shadowSlope = 0.11;           // 每像素阴影长度对应的米数
    const blockCol = new Map();
    const colOf = (id) => {
      let c = blockCol.get(id);
      if (c) return c;
      const b = lvl.blocks[id];
      const cr = lin2s(b.color.r), cg = lin2s(b.color.g), cb = lin2s(b.color.b);
      // 地图调色板：块自身的色调，向暖纸色提亮，使墨水始终是最醒目的元素
      const k = b.hidden ? 0.35 : 0.52;
      const paper = dusk ? [236, 214, 196] : [242, 236, 222];
      c = [cr + (paper[0] - cr) * k, cg + (paper[1] - cg) * k, cb + (paper[2] - cb) * k];
      if (b.grate) c = [150, 162, 176];
      if (b.hidden) c = [c[0] * 0.78, c[1] * 0.78, c[2] * 0.84];
      blockCol.set(id, c);
      return c;
    };
    const sea0 = dusk ? [70, 64, 120] : [36, 104, 170], sea1 = dusk ? [104, 86, 150] : [62, 146, 206];
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        const i = py * W + px, o = i * 4, h = hgt[i];
        if (top[i] < 0) {
          // 海面：渐变 + 柔和涌浪带 + 贴合码头的泡沫
          const wave = 0.5 + 0.5 * Math.sin((px * 0.9 + py * 0.55) * 0.13) * Math.sin(py * 0.05 + px * 0.012);
          let near = 0;
          for (let r = 1; r <= 6 && !near; r++) {
            if ((px - r >= 0 && top[i - r] >= 0) || (px + r < W && top[i + r] >= 0) || (py - r >= 0 && top[i - r * W] >= 0) || (py + r < H && top[i + r * W] >= 0)) near = 1 - (r - 1) / 6;
          }
          const k = 0.25 + wave * 0.35;
          d[o] = sea0[0] + (sea1[0] - sea0[0]) * k + near * 60;
          d[o + 1] = sea0[1] + (sea1[1] - sea0[1]) * k + near * 55;
          d[o + 2] = sea0[2] + (sea1[2] - sea0[2]) * k + near * 40;
          d[o + 3] = 255;
          continue;
        }
        const b = lvl.blocks[top[i]];
        const c = colOf(top[i]);
        // 高度着色：沟槽更深，抬高的甲板更亮
        let lum = 0.9 + Math.max(-0.14, Math.min(0.16, h * 0.035));
        // 倾斜表面（斜坡）的山体阴影
        const nx = nrm[i * 2], ny = nrm[i * 2 + 1];
        if (nx * nx + ny * ny > 0.002) lum *= 1 + (nx * Lx + ny * Ly) * 1.6;
        // 较高几何体朝向光照投下的柔和阴影
        let sh = 0;
        for (let k = 3; k <= 27; k += 3) {
          const qx = Math.round(px + Lx * k), qy = Math.round(py + Ly * k);
          if (qx < 0 || qy < 0 || qx >= W || qy >= H) break;
          const dh = hgt[qx + qy * W] - h - k * shadowSlope;
          if (dh > 0) sh = Math.max(sh, Math.min(1, dh / 0.5) * (1 - k / 30));
        }
        lum *= 1 - sh * 0.3;
        // 墙脚的接触 AO + 抬高边缘的清晰描边
        let hi = 0, lo = 0;
        for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) {
          if ((!ox && !oy) || Math.abs(ox) + Math.abs(oy) > 2) continue;
          const qx = px + ox, qy = py + oy;
          if (qx < 0 || qy < 0 || qx >= W || qy >= H) continue;
          const q = qx + qy * W;
          const dh = (top[q] < 0 ? -3 : hgt[q]) - h;
          const wgt = 1 / (Math.abs(ox) + Math.abs(oy));
          if (dh > 0.3) hi += wgt * Math.min(1, dh);
          if (dh < -0.3 && Math.abs(ox) + Math.abs(oy) === 1) lo = 1;
        }
        lum *= 1 - Math.min(0.28, hi * 0.07);
        let r = c[0] * lum, g = c[1] * lum, bl = c[2] * lum;
        if (lo) { r *= 0.42; g *= 0.4; bl *= 0.48; }               // 该表面下落处的深色边缘
        if (b.grate) {
          const hatch = ((px + py) % 4 < 1.5) || ((px - py + 4000) % 4 < 1.5);
          if (hatch) { r *= 0.62; g *= 0.64; bl *= 0.7; }
        }
        d[o] = Math.min(255, r); d[o + 1] = Math.min(255, g); d[o + 2] = Math.min(255, bl); d[o + 3] = 255;
      }
    }
    this.bctx.putImageData(img, 0, 0);
    // 甲板上细微的地图网格（5 m）用于比例参考
    const c = this.bctx;
    c.save();
    c.globalAlpha = 0.07; c.strokeStyle = '#1b1830'; c.lineWidth = 1;
    const step = 5 * s;
    c.beginPath();
    for (let x = (this.w % step) / 2; x < this.w; x += step) { c.moveTo(Math.round(x) + 0.5, 0); c.lineTo(Math.round(x) + 0.5, this.h); }
    for (let y = (this.h % step) / 2; y < this.h; y += step) { c.moveTo(0, Math.round(y) + 0.5); c.lineTo(this.w, Math.round(y) + 0.5); }
    c.stroke();
    c.restore();
  }

  // ------------------------------------------------------------------------------------------ 墨水
  _teamRGB() {
    const ca = G.teamColors?.[0], cb = G.teamColors?.[1];
    if (!ca || !cb) return [[255, 138, 20], [47, 91, 255]];
    return [[lin2s(ca.r), lin2s(ca.g), lin2s(ca.b)], [lin2s(cb.r), lin2s(cb.g), lin2s(cb.b)]];
  }

  // 刷新行 [y0, y1) 的墨水。整张地图在 INK_BANDS 个连续帧内刷新完毕，因此没有单帧
  // 需要承担整个双线性场 + 浮雕（每帧约 1/3 的工作量）。
  _drawInk(y0 = 0, y1 = this.h) {
    const W = this.w, H = this.h, N = W * H;
    const grid = this.paint.grid, cell = this.pixCell, fxA = this.pixFx, fyA = this.pixFy, sxA = this.pixSx, syA = this.pixSy;
    const d = this.inkImg.data, fd = this.flashImg.data, own = this.owner;
    if (y0 === 0) this._rgb = this._teamRGB();
    const [A, Bc] = this._rgb || this._teamRGB();
    const al = this._alpha || (this._alpha = new Float32Array(N));
    const tm = this._tm || (this._tm = new Uint8Array(N));
    const tt = this._tt || (this._tt = new Uint8Array(N));
    const a0 = Math.max(0, y0 - 1) * W, a1 = Math.min(H, y1 + 1) * W;
    for (let i = a0; i < a1; i++) {
      const k = cell[i];
      if (k < 0) { al[i] = 0; continue; }
      const sx = sxA[i], sy = syA[i];
      const g00 = grid[k], g10 = grid[k + sx], g01 = grid[k + sy], g11 = grid[k + sx + sy];
      if (g00 === g10 && g00 === g01 && g00 === g11) {           // 均匀的单元块：此处无边缘（快速路径）
        al[i] = g00 ? 1 : 0; tm[i] = g00; tt[i] = g00 || 1;
        continue;
      }
      const tx = fxA[i] * (1 / 255), ty = fyA[i] * (1 / 255);
      const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
      const fa = (g00 === 1 ? w00 : 0) + (g10 === 1 ? w10 : 0) + (g01 === 1 ? w01 : 0) + (g11 === 1 ? w11 : 0);
      const fb = (g00 === 2 ? w00 : 0) + (g10 === 2 ? w10 : 0) + (g01 === 2 ? w01 : 0) + (g11 === 2 ? w11 : 0);
      const t = fa >= fb ? 1 : 2, f = t === 1 ? fa : fb;
      const a = smooth(0.34, 0.62, f);
      al[i] = a; tm[i] = a > 0.5 ? t : 0; tt[i] = t;
    }
    let flashes = 0;
    for (let py = y0; py < y1; py++) {
      for (let px = 0; px < W; px++) {
        const i = py * W + px, o = i * 4, a = al[i];
        if (a <= 0.003) { d[o + 3] = 0; fd[o + 3] = 0; own[i] = 0; continue; }
        const c = tt[i] === 2 ? Bc : A;
        // 浮雕：受光（左上）边缘高光，远端边缘柔和阴影 → 看起来像厚实有光泽的墨水
        const up = px > 0 && py > 0 ? al[i - W - 1] : a, dn = px < W - 1 && py < H - 1 ? al[i + W + 1] : a;
        const lit = a - up > 0 ? a - up : 0, dark = a - dn > 0 ? a - dn : 0;
        const k = 0.94 - dark * 0.32, add = lit * 150;
        d[o] = c[0] * k + add; d[o + 1] = c[1] * k + add; d[o + 2] = c[2] * k + add;   // Uint8Clamped 会自动钳制
        d[o + 3] = a * 255;
        const now = tm[i];
        if (now && own[i] !== now) { fd[o] = 255; fd[o + 1] = 255; fd[o + 2] = 255; fd[o + 3] = 170; flashes++; }
        else fd[o + 3] = 0;
        own[i] = now;
      }
    }
    this.ictx.putImageData(this.inkImg, 0, 0, 0, y0, W, y1 - y0);
    this.fctx.putImageData(this.flashImg, 0, 0, 0, y0, W, y1 - y0);
    if (flashes && !this._quiet) this.flashT = 0;
  }

  // ------------------------------------------------------------------------------------------ 每帧
  update(dt, force = false) {
    if (!this._built) this._build();
    this.time += dt;
    this.timer -= dt;
    const teamKey = G.teamHex ? G.teamHex[0] + G.teamHex[1] : '';
    if (teamKey !== this._teamKey) { this._teamKey = teamKey; this.version = -1; }
    const theme = G.game?.theme || G.game?.mapDef?.theme || 'day';
    if (theme !== this._theme) { const had = this._theme; this._theme = theme; if (had) this._drawBase(); }
    const BANDS = 3;
    if (this._band > 0) {
      const b = this._band;
      this._drawInk(Math.floor((this.h * b) / BANDS), Math.floor((this.h * (b + 1)) / BANDS));
      this._band = b + 1 >= BANDS ? 0 : b + 1;
      if (!this._band) this._quiet = false;
    } else if (force || (this.timer <= 0 && this.version !== this.paint.version)) {
      this.timer = 0.15;
      const first = this.version === -1;
      this.version = this.paint.version;
      if (first || force) { this._quiet = first; this._drawInk(0, this.h); this._quiet = false; if (first) this.flashT = 9; }
      else { this._drawInk(0, Math.floor(this.h / BANDS)); this._band = 1; }
    }
    this.flashT += dt;
    this._compose(dt);
  }

  _compose(dt) {
    const c = this.ctx, W = this.w, H = this.h, s = this.s;
    c.globalAlpha = 1;
    c.drawImage(this.base, 0, 0);
    c.drawImage(this.inkC, 0, 0);
    if (this.flashT < 0.45) { c.globalAlpha = (1 - this.flashT / 0.45) * 0.85; c.drawImage(this.flashC, 0, 0); c.globalAlpha = 1; }
    const hex = G.teamHex || ['#ff8a14', '#2f5bff'];
    const t = this.time;
    const tc = this._tc || (this._tc = { x: 0, y: 0 });
    // 出生点
    const pads = this.level.spawnPads || [];
    for (let team = 0; team < 2; team++) {
      const p = pads[team]; if (!p) continue;
      this.toCanvas(p.x, p.z, tc);
      const r = (this.level.spawnBarrier || 4) * s * 0.62;
      c.beginPath(); c.arc(tc.x, tc.y, r, 0, TAU);
      c.fillStyle = hex[team]; c.globalAlpha = 0.28; c.fill(); c.globalAlpha = 1;
      c.lineWidth = 3; c.strokeStyle = '#15121c'; c.stroke();
      c.lineWidth = 1.6; c.strokeStyle = '#ffffff'; c.stroke();
      c.beginPath(); c.arc(tc.x, tc.y, r * 0.45, 0, TAU); c.fillStyle = hex[team]; c.fill();
      c.lineWidth = 2.5; c.strokeStyle = '#15121c'; c.stroke();
    }
    // 临时特效
    for (let i = fxList.length - 1; i >= 0; i--) {
      const f = fxList[i];
      f.t += dt;
      if (f.t >= f.life) { fxList.splice(i, 1); continue; }
      this.toCanvas(f.x, f.z, tc);
      const k = f.t / f.life, col = hex[f.team] || '#fff';
      if (f.kind === 'slam' || f.kind === 'boom') {
        const r = f.r * s * (0.3 + 0.7 * (1 - Math.pow(1 - k, 3)));
        c.globalAlpha = (1 - k) * 0.45; c.fillStyle = col; c.beginPath(); c.arc(tc.x, tc.y, r, 0, TAU); c.fill();
        c.globalAlpha = 1 - k; c.lineWidth = f.kind === 'slam' ? 4 : 3; c.strokeStyle = '#ffffff'; c.stroke();
        c.globalAlpha = 1;
      } else if (f.kind === 'jump') {
        const pulse = 0.5 + 0.5 * Math.sin(t * 10);
        const r = s * (1.1 + 0.35 * pulse);
        c.lineWidth = 3; c.strokeStyle = '#15121c'; c.beginPath(); c.arc(tc.x, tc.y, r + 1, 0, TAU); c.stroke();
        c.lineWidth = 2; c.strokeStyle = col; c.beginPath(); c.arc(tc.x, tc.y, r, 0, TAU); c.stroke();
        c.beginPath(); c.moveTo(tc.x - r * 1.5, tc.y); c.lineTo(tc.x - r * 0.5, tc.y); c.moveTo(tc.x + r * 0.5, tc.y); c.lineTo(tc.x + r * 1.5, tc.y);
        c.moveTo(tc.x, tc.y - r * 1.5); c.lineTo(tc.x, tc.y - r * 0.5); c.moveTo(tc.x, tc.y + r * 0.5); c.lineTo(tc.x, tc.y + r * 1.5); c.stroke();
      } else if (f.kind === 'spawn') {
        const r = s * (2 + 5 * k);
        c.globalAlpha = 1 - k; c.lineWidth = 3; c.strokeStyle = '#ffffff'; c.beginPath(); c.arc(tc.x, tc.y, r, 0, TAU); c.stroke(); c.globalAlpha = 1;
      } else if (f.kind === 'splat') {
        const a = k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85;
        const r = s * 0.9;
        c.globalAlpha = Math.max(0, a);
        c.lineWidth = 4; c.strokeStyle = '#15121c'; this._cross(c, tc.x, tc.y, r);
        c.lineWidth = 2.2; c.strokeStyle = col; this._cross(c, tc.x, tc.y, r);
        c.globalAlpha = 1;
      }
    }
    // 墨水风暴云
    const P = G.projectiles;
    if (P && P.clouds) for (const cl of P.clouds) {
      const pos = cl.group && cl.group.position; if (!pos) continue;
      this.toCanvas(pos.x, pos.z, tc);
      const col = hex[cl.team] || '#fff';
      const r = (SPECIALS.storm.radius || 3.4) * s;
      const left = Math.max(0, 1 - cl.t / (cl.dur || 6.5));
      c.globalAlpha = 0.22; c.fillStyle = col; c.beginPath(); c.arc(tc.x, tc.y, r, 0, TAU); c.fill(); c.globalAlpha = 1;
      c.setLineDash([4, 4]); c.lineDashOffset = -t * 12; c.lineWidth = 2; c.strokeStyle = col; c.stroke(); c.setLineDash([]);
      c.lineWidth = 3; c.strokeStyle = '#ffffff'; c.beginPath(); c.arc(tc.x, tc.y, r + 3, -Math.PI / 2, -Math.PI / 2 + left * TAU); c.stroke();
      this._cloud(c, tc.x, tc.y - 1, s * 1.1, col);
    }
    // 炸弹：队伍球体；已布防的随引信耗尽闪烁加快
    if (P && P.bombs) for (const b of P.bombs) {
      this.toCanvas(b.pos.x, b.pos.z, tc);
      const col = hex[b.team] || '#fff';
      if (b.kind === 'storm') { this._cloud(c, tc.x, tc.y, s * 0.8, col); continue; }
      const armed = b.fuse >= 0;
      const k = armed ? 1 - b.fuse / (SUB.bomb.fuse || 1) : 0;
      if (armed) {
        const blink = 0.5 + 0.5 * Math.sin(b.age * (10 + k * 30));
        c.globalAlpha = 0.35 + blink * 0.4; c.fillStyle = col; c.beginPath(); c.arc(tc.x, tc.y, (SUB.bomb.radius || 3) * s * (0.5 + 0.5 * k), 0, TAU); c.fill(); c.globalAlpha = 1;
      }
      const r = s * 0.62;
      c.beginPath(); c.arc(tc.x, tc.y, r + 1.5, 0, TAU); c.fillStyle = '#15121c'; c.fill();
      c.beginPath(); c.arc(tc.x, tc.y, r, 0, TAU); c.fillStyle = col; c.fill();
      c.beginPath(); c.arc(tc.x - r * 0.3, tc.y - r * 0.3, r * 0.3, 0, TAU); c.fillStyle = 'rgba(255,255,255,.75)'; c.fill();
    }
    c.globalAlpha = 1;
    void W; void H;
  }

  _cross(c, x, y, r) { c.beginPath(); c.moveTo(x - r, y - r); c.lineTo(x + r, y + r); c.moveTo(x + r, y - r); c.lineTo(x - r, y + r); c.stroke(); }
  _cloud(c, x, y, r, col) {
    c.beginPath();
    c.arc(x - r * 0.55, y + r * 0.1, r * 0.55, 0, TAU); c.arc(x + r * 0.55, y + r * 0.1, r * 0.5, 0, TAU); c.arc(x, y - r * 0.25, r * 0.7, 0, TAU);
    c.lineWidth = 3; c.strokeStyle = '#15121c'; c.stroke(); c.fillStyle = col; c.fill();
    c.beginPath(); c.arc(x - r * 0.15, y - r * 0.45, r * 0.25, 0, TAU); c.fillStyle = 'rgba(255,255,255,.6)'; c.fill();
  }
}
