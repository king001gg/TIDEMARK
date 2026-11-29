// Halyard 码头 — 船只道具包。用细节网格装点 HALYARD 布局中的可玩船只方块
// （渡轮、架在垫木上的拖船、船屋、小艇），以及场地周围不可登上的系泊船只。
// 由 props.js 注册进 PropKit；摆放数据在下方导出，并合并进场景装饰。
//
// 约定（同 props.js）：单位米，Y 轴向上，海平面 y = -1.6。HALYARD_VESSELS 中的每个摆放都会
// 被地图的 180° 旋转镜像，除非设置 `mirror: false`，因此「半」道具（ferry_hull、ferry_cabin 等）装点
// 一侧长边 + 一端，镜像副本装点另一侧。可玩方块始终是涂地与碰撞的基准：可玩墙面上的细节
// 离墙面不超过 0.12 m 且绝不覆盖地面，碰撞体只出现在 src/world/dressing.js 的掩体部件所列位置，
// 或道具确实实心且不在通道上的位置。

export function registerMarinaVessels(D, H) {
  const { THREE, PI, TAU, HP, P3, col, shade, mixc, extrudeGeo, TIRE, LIFERING } = H;

  // ================================================================================================ 配色
  // 低饱和、风化的船用漆；仅在地标（渡轮烟囱、拖船、船名文字）上使用醒目强调色。
  const C = {
    hull: '#3f5372', hullDk: '#34455f', hullLt: '#4b6182', boot: '#b04a3f', bootDk: '#8e3a31',
    white: '#f1ede4', whiteDk: '#dcd6ca', cream: '#ece3cf', glass: '#1c2733', glassLt: '#2a3a4a',
    frame: '#e6e2d9', frameDk: '#b9b6ae', black: '#23262d', rubber: '#1b1e24', steel: '#aab2ba', steelDk: '#6b727b',
    galv: '#c3c9ce', rust: '#9c5a3a', rustLt: '#b8744d', teak: '#a87a4f', teakDk: '#8a6240', rope: '#e2d3b0',
    ropeDk: '#c9b58c', mustard: '#e0b347', mustardDk: '#b98f2f', teal: '#3f9f97', tealDk: '#2c7a74', coral: '#df7c66',
    navy: '#2f3a57', red: '#c8473d', green: '#3fae6a', hazard: '#e2b64c', canvas: '#2f4f6e', canvasTeal: '#2f6f6a',
    tug: '#9c4838', tugDk: '#7a3629', tugHouse: '#efe9dd', buff: '#d9b77a', houseTeal: '#8fb8b4', houseTop: '#f0ebe0',
  };

  // ================================================================================================ 几何工具集
  // 本地模板缓存（CPU 侧几何体，由工具集像 props.js 模板那样合并）。
  const CACHE = new Map();
  const cached = (key, fn) => { let g = CACHE.get(key); if (!g) { g = fn(); CACHE.set(key, g); } return g; };

  // 用于小平面细节的低成本基本体（12 三角面盒体、低分段圆柱体）——按比例缩放的单位模板。
  const UBOX = new THREE.BoxGeometry(1, 1, 1);
  const bx = (B, mat, c, w, h, d, x, y, z, o = {}) => B.add(mat, UBOX, c, x, y, z, { ...o, sx: w, sy: h, sz: d });
  const ucyl = (seg) => cached('ucyl|' + seg, () => new THREE.CylinderGeometry(1, 1, 1, seg, 1, false));
  const cy = (B, mat, c, r, h, x, y, z, o = {}) => B.add(mat, ucyl(o.seg ?? 6), c, x, y, z, { ...o, sx: r, sy: h, sz: r });
  const ucylO = (seg) => cached('ucylO|' + seg, () => new THREE.CylinderGeometry(1, 1, 1, seg, 1, true));
  const post = (B, mat, c, r, h, x, y, z, o = {}) => B.add(mat, ucylO(o.seg ?? 6), c, x, y, z, { ...o, sx: r, sy: h, sz: r });

  // 救生圈（珊瑚色/白色四段烘焙进顶点色），朝向 +Z。约 290 个三角面。
  const RINGBUOY = (() => {
    const g = new THREE.TorusGeometry(0.28, 0.068, 6, 24), P = g.attributes.position, cl = new Float32Array(P.count * 3);
    const a = new THREE.Color('#e9836c'), b = new THREE.Color('#f2eee6');
    for (let i = 0; i < P.count; i++) { const ang = Math.atan2(P.getY(i), P.getX(i)) + TAU; const q = Math.floor((ang + PI / 8) / (TAU / 8)) % 2 ? b : a; cl.set([q.r, q.g, q.b], i * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(cl, 3));
    return g;
  })();
  function ringBuoy(B, x, y, z, s = 0.8) {
    B.add('gloss', RINGBUOY, 'white', x, y, z, { s });
    for (let k = 0; k < 4; k++) { const a = PI / 4 + (k / 4) * TAU; B.tor('rubber', C.cream, 0.075 * s, 0.011, x + Math.cos(a) * 0.28 * s, y + Math.sin(a) * 0.28 * s, z, { rz: a, ry: HP, rs: 3, ts: 8 }); }
  }

  // 阴影通道预算：贴合表面的细节、细线、小配件以及场地外的一切都放进工具集的无阴影桶
  // （H.noShadow(mat) → 'mat~ns'：同一材质，但从不投射阴影）。不支持时退回普通桶。
  const NS = (m) => (H.noShadow ? H.noShadow(m) : m);
  function ns(B, key) { return key === 'glow' || key === 'blob' || key.includes('~') ? key : NS(key); }
  function noShadow(B, fn) {
    const own = Object.prototype.hasOwnProperty.call(B, 'add'), prev = B.add;
    B.add = function (mat, ...rest) { return prev.call(this, ns(this, mat), ...rest); };
    try { fn(); } finally { if (own) B.add = prev; else delete B.add; }
  }

  // 带逐顶点颜色的网格构建器；三角形会自动定向以与传入法线一致（同 props.js GB）。
  class MB {
    constructor() { this.p = []; this.n = []; this.c = []; this.i = []; }
    v(x, y, z, nx, ny, nz, c) {
      const l = Math.hypot(nx, ny, nz) || 1;
      this.p.push(x, y, z); this.n.push(nx / l, ny / l, nz / l);
      if (c) this.c.push(c.r, c.g, c.b); else this.c.push(1, 1, 1);
      return this.p.length / 3 - 1;
    }
    tri(a, b, c) {
      const P = this.p, N = this.n;
      const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
      const e1x = P[b * 3] - ax, e1y = P[b * 3 + 1] - ay, e1z = P[b * 3 + 2] - az;
      const e2x = P[c * 3] - ax, e2y = P[c * 3 + 1] - ay, e2z = P[c * 3 + 2] - az;
      const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
      if (cx * cx + cy * cy + cz * cz < 1e-18) return;
      const s = cx * (N[a * 3] + N[b * 3] + N[c * 3]) + cy * (N[a * 3 + 1] + N[b * 3 + 1] + N[c * 3 + 1]) + cz * (N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2]);
      if (s < 0) this.i.push(a, c, b); else this.i.push(a, b, c);
    }
    quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); }
    geo() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((this.p.length / 3) * 2), 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
      g.setIndex(this.i);
      return g;
    }
  }

  // 由点阵行构成的网格曲面（rows[i][j] = [x,y,z]）；平滑法线来自网格，并背离 `ref(i,j)`
  // （返回实体内部一点的函数）。可选逐顶点颜色 fn(x,y,z,i,j) → THREE.Color。
  function gridSurface(mb, rows, ref, colorFn, closedJ = false) {
    const ni = rows.length, nj = rows[0].length, ids = [];
    for (let i = 0; i < ni; i++) {
      const row = [];
      for (let j = 0; j < nj; j++) {
        const p = rows[i][j];
        const pi0 = rows[Math.max(0, i - 1)][j], pi1 = rows[Math.min(ni - 1, i + 1)][j];
        const jm = closedJ ? (j - 1 + nj) % nj : Math.max(0, j - 1), jp = closedJ ? (j + 1) % nj : Math.min(nj - 1, j + 1);
        const pj0 = rows[i][jm], pj1 = rows[i][jp];
        const ux = pi1[0] - pi0[0], uy = pi1[1] - pi0[1], uz = pi1[2] - pi0[2];
        const vx = pj1[0] - pj0[0], vy = pj1[1] - pj0[1], vz = pj1[2] - pj0[2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const r = ref(i, j);
        if (nx * (p[0] - r[0]) + ny * (p[1] - r[1]) + nz * (p[2] - r[2]) < 0) { nx = -nx; ny = -ny; nz = -nz; }
        row.push(mb.v(p[0], p[1], p[2], nx, ny, nz, colorFn ? colorFn(p[0], p[1], p[2], i, j) : null));
      }
      ids.push(row);
    }
    const nq = closedJ ? nj : nj - 1;
    for (let i = 0; i < ni - 1; i++) for (let j = 0; j < nq; j++) mb.quad(ids[i][j], ids[i + 1][j], ids[i + 1][(j + 1) % nj], ids[i][(j + 1) % nj]);
    return ids;
  }

  // 平面上的扁平多边形（凸或简单多边形）：pts [[x,y,z]]，法线 n。
  function polyFan(mb, pts, n, c) {
    const ids = pts.map((p) => mb.v(p[0], p[1], p[2], n[0], n[1], n[2], c));
    const tris = THREE.ShapeUtils.triangulateShape(pts.map((p) => {
      // 投影到主轴平面
      const ax = Math.abs(n[0]), ay = Math.abs(n[1]);
      return ax > 0.6 ? new THREE.Vector2(p[2], p[1]) : ay > 0.6 ? new THREE.Vector2(p[0], p[2]) : new THREE.Vector2(p[0], p[1]);
    }), []);
    for (const t of tris) mb.tri(ids[t[0]], ids[t[1]], ids[t[2]]);
  }

  // 沿 3D 折线以平行传输标架扫掠闭合 2D 轮廓（位于路径法平面内：[u = 侧向, v = 向上]）；
  // `up` 用于初始化标架。两端平封口。轮廓急转处生成折痕。
  function sweep(profile, path, up = [0, 1, 0], caps = true) {
    const mb = new MB(), n = path.length, P = path.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    const T = P.map((p, i) => P[Math.min(n - 1, i + 1)].clone().sub(P[Math.max(0, i - 1)]).normalize());
    const U = new THREE.Vector3(up[0], up[1], up[2]);
    let Nv = U.clone().addScaledVector(T[0], -U.dot(T[0])).normalize();
    const frames = [];
    for (let i = 0; i < n; i++) {
      if (i > 0) Nv.addScaledVector(T[i], -Nv.dot(T[i])).normalize();
      const Bv = new THREE.Vector3().crossVectors(T[i], Nv).normalize();
      frames.push([Nv.clone(), Bv]);
    }
    // 轮廓边法线（2D，朝外），折角 > 50° 处断开
    const m = profile.length;
    let A = 0; for (let k = 0; k < m; k++) { const a = profile[k], b = profile[(k + 1) % m]; A += a[0] * b[1] - b[0] * a[1]; }
    const sg = A > 0 ? 1 : -1;
    const en = profile.map((a, k) => { const b = profile[(k + 1) % m]; const du = b[0] - a[0], dv = b[1] - a[1], l = Math.hypot(du, dv) || 1; return [dv / l * sg, -du / l * sg]; });
    const cosC = Math.cos(50 * PI / 180);
    for (let k = 0; k < m; k++) {
      const k1 = (k + 1) % m, a = profile[k], b = profile[k1];
      const e0 = en[(k - 1 + m) % m], e1 = en[k], e2 = en[k1];
      const na = e0[0] * e1[0] + e0[1] * e1[1] < cosC ? e1 : [(e0[0] + e1[0]) / 2, (e0[1] + e1[1]) / 2];
      const nb = e1[0] * e2[0] + e1[1] * e2[1] < cosC ? e1 : [(e1[0] + e2[0]) / 2, (e1[1] + e2[1]) / 2];
      let prev = null;
      for (let i = 0; i < n; i++) {
        const [Nf, Bf] = frames[i];
        const pa = P[i].clone().addScaledVector(Bf, a[0]).addScaledVector(Nf, a[1]);
        const pb = P[i].clone().addScaledVector(Bf, b[0]).addScaledVector(Nf, b[1]);
        const nva = Bf.clone().multiplyScalar(na[0]).addScaledVector(Nf, na[1]);
        const nvb = Bf.clone().multiplyScalar(nb[0]).addScaledVector(Nf, nb[1]);
        const ia = mb.v(pa.x, pa.y, pa.z, nva.x, nva.y, nva.z), ib = mb.v(pb.x, pb.y, pb.z, nvb.x, nvb.y, nvb.z);
        if (prev) mb.quad(prev[0], prev[1], ib, ia);
        prev = [ia, ib];
      }
    }
    if (caps) for (const [i, s] of [[0, -1], [n - 1, 1]]) {
      const [Nf, Bf] = frames[i];
      const pts = profile.map((q) => { const p = P[i].clone().addScaledVector(Bf, q[0]).addScaledVector(Nf, q[1]); return [p.x, p.y, p.z]; });
      const nn = T[i].clone().multiplyScalar(s);
      const ids = pts.map((p) => mb.v(p[0], p[1], p[2], nn.x, nn.y, nn.z));
      const tris = THREE.ShapeUtils.triangulateShape(profile.map((q) => new THREE.Vector2(q[0], q[1])), []);
      for (const t of tris) mb.tri(ids[t[0]], ids[t[1]], ids[t[2]]);
    }
    return mb.geo();
  }
  // 圆角矩形轮廓（u 半宽、v 半高、半径），以 0 为中心
  function rrectProf(hw, hh, r, k = 3) {
    r = Math.min(r, hw * 0.98, hh * 0.98);
    const out = [], cs = [[hw - r, hh - r, 0], [-hw + r, hh - r, HP], [-hw + r, -hh + r, PI], [hw - r, -hh + r, PI * 1.5]];
    for (const [cx, cy, a0] of cs) for (let i = 0; i <= k; i++) { const a = a0 + (i / k) * HP; out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
    return out;
  }
  // D 形护舷截面：背面平齐于 u = 0 并朝向 -u……向 +u 凸出 `d`，高度 h（v 从 -h/2..h/2）
  function dProf(d, h, n = 7) {
    const out = [[0, -h / 2]];
    for (let i = 0; i <= n; i++) { const a = -HP + (i / n) * PI; out.push([Math.cos(a) * d, Math.sin(a) * h / 2]); }
    out.push([0, h / 2]);
    return out;
  }

  // ------------------------------------------------------------------------------------------------ 笔画文字
  // 招牌绘制用的块状字母表（八边形连接处读起来像手绘/焊接的船用字体）。大写高度为 1；每个字形：
  // [前进宽度, ...折线]；末点与首点相同的折线视为闭合。
  const FONT = {
    A: [0.64, [[0, 0], [0, 0.76], [0.2, 1], [0.44, 1], [0.64, 0.76], [0.64, 0]], [[0, 0.44], [0.64, 0.44]]],
    B: [0.62, [[0, 0], [0, 1], [0.44, 1], [0.6, 0.86], [0.6, 0.66], [0.46, 0.53], [0, 0.53]], [[0.46, 0.53], [0.62, 0.4], [0.62, 0.15], [0.46, 0], [0, 0]]],
    C: [0.6, [[0.6, 0.82], [0.43, 1], [0.17, 1], [0, 0.83], [0, 0.17], [0.17, 0], [0.43, 0], [0.6, 0.18]]],
    D: [0.62, [[0, 0], [0, 1], [0.38, 1], [0.62, 0.76], [0.62, 0.24], [0.38, 0], [0, 0]]],
    E: [0.54, [[0.54, 1], [0, 1], [0, 0], [0.54, 0]], [[0, 0.52], [0.44, 0.52]]],
    F: [0.52, [[0.52, 1], [0, 1], [0, 0]], [[0, 0.52], [0.42, 0.52]]],
    G: [0.62, [[0.62, 0.82], [0.45, 1], [0.17, 1], [0, 0.83], [0, 0.17], [0.17, 0], [0.45, 0], [0.62, 0.17], [0.62, 0.46], [0.34, 0.46]]],
    H: [0.62, [[0, 0], [0, 1]], [[0.62, 0], [0.62, 1]], [[0, 0.52], [0.62, 0.52]]],
    I: [0, [[0, 0], [0, 1]]],
    J: [0.5, [[0.5, 1], [0.5, 0.17], [0.33, 0], [0.16, 0], [0, 0.16], [0, 0.3]]],
    K: [0.6, [[0, 0], [0, 1]], [[0.6, 1], [0, 0.4]], [[0.2, 0.58], [0.6, 0]]],
    L: [0.5, [[0, 1], [0, 0], [0.5, 0]]],
    M: [0.8, [[0, 0], [0, 1], [0.4, 0.4], [0.8, 1], [0.8, 0]]],
    N: [0.64, [[0, 0], [0, 1], [0.64, 0], [0.64, 1]]],
    O: [0.66, [[0.17, 0], [0, 0.17], [0, 0.83], [0.17, 1], [0.49, 1], [0.66, 0.83], [0.66, 0.17], [0.49, 0], [0.17, 0]]],
    P: [0.6, [[0, 0], [0, 1], [0.44, 1], [0.6, 0.84], [0.6, 0.6], [0.44, 0.45], [0, 0.45]]],
    Q: [0.66, [[0.17, 0], [0, 0.17], [0, 0.83], [0.17, 1], [0.49, 1], [0.66, 0.83], [0.66, 0.17], [0.49, 0], [0.17, 0]], [[0.4, 0.22], [0.7, -0.08]]],
    R: [0.62, [[0, 0], [0, 1], [0.44, 1], [0.6, 0.84], [0.6, 0.62], [0.44, 0.47], [0, 0.47]], [[0.36, 0.47], [0.62, 0]]],
    S: [0.6, [[0.6, 0.83], [0.43, 1], [0.17, 1], [0, 0.83], [0, 0.64], [0.13, 0.53], [0.47, 0.49], [0.6, 0.37], [0.6, 0.17], [0.43, 0], [0.17, 0], [0, 0.17]]],
    T: [0.6, [[0, 1], [0.6, 1]], [[0.3, 1], [0.3, 0]]],
    U: [0.62, [[0, 1], [0, 0.17], [0.17, 0], [0.45, 0], [0.62, 0.17], [0.62, 1]]],
    V: [0.64, [[0, 1], [0.32, 0], [0.64, 1]]],
    W: [0.86, [[0, 1], [0.2, 0], [0.43, 0.62], [0.66, 0], [0.86, 1]]],
    X: [0.62, [[0, 1], [0.62, 0]], [[0, 0], [0.62, 1]]],
    Y: [0.62, [[0, 1], [0.31, 0.5], [0.62, 1]], [[0.31, 0.5], [0.31, 0]]],
    Z: [0.58, [[0, 1], [0.58, 1], [0, 0], [0.58, 0]]],
    0: [0.56, [[0.16, 0], [0, 0.16], [0, 0.84], [0.16, 1], [0.4, 1], [0.56, 0.84], [0.56, 0.16], [0.4, 0], [0.16, 0]]],
    1: [0.3, [[0, 0.8], [0.26, 1], [0.26, 0]]],
    2: [0.56, [[0, 0.83], [0.16, 1], [0.4, 1], [0.56, 0.84], [0.56, 0.6], [0, 0.12], [0, 0], [0.56, 0]]],
    3: [0.56, [[0, 0.84], [0.16, 1], [0.4, 1], [0.56, 0.84], [0.56, 0.66], [0.44, 0.54], [0.18, 0.54]], [[0.44, 0.54], [0.56, 0.42], [0.56, 0.16], [0.4, 0], [0.16, 0], [0, 0.16]]],
    4: [0.58, [[0.42, 0], [0.42, 1], [0, 0.3], [0.58, 0.3]]],
    5: [0.56, [[0.54, 1], [0.02, 1], [0, 0.56], [0.4, 0.56], [0.56, 0.42], [0.56, 0.16], [0.4, 0], [0.16, 0], [0, 0.16]]],
    6: [0.56, [[0.54, 0.86], [0.4, 1], [0.16, 1], [0, 0.84], [0, 0.16], [0.16, 0], [0.4, 0], [0.56, 0.16], [0.56, 0.4], [0.4, 0.56], [0, 0.56]]],
    7: [0.54, [[0, 1], [0.54, 1], [0.16, 0]]],
    8: [0.56, [[0.14, 0.53], [0, 0.66], [0, 0.86], [0.14, 1], [0.42, 1], [0.56, 0.86], [0.56, 0.66], [0.42, 0.53], [0.14, 0.53], [0, 0.4], [0, 0.14], [0.14, 0], [0.42, 0], [0.56, 0.14], [0.56, 0.4], [0.42, 0.53]]],
    9: [0.56, [[0.02, 0.14], [0.16, 0], [0.4, 0], [0.56, 0.16], [0.56, 0.84], [0.4, 1], [0.16, 1], [0, 0.84], [0, 0.6], [0.16, 0.44], [0.56, 0.44]]],
    '-': [0.36, [[0, 0.48], [0.36, 0.48]]],
    '.': [0.04, [[0, 0], [0, 0.06]]],
    '/': [0.4, [[0, 0], [0.4, 1]]],
    '·': [0.04, [[0, 0.46], [0, 0.54]]],
  };

  // 单条折线的斜接带（位于 XY 平面，正面在 z = d，背面开放）。t = 笔画宽度。
  function strokeRibbon(mb, pts, t, d, c) {
    let closed = pts.length > 2 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1];
    if (closed) pts = pts.slice(0, -1);
    const n = pts.length, hw = t / 2, L = [], R = [];
    const dir = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; };
    for (let i = 0; i < n; i++) {
      const hasPrev = closed || i > 0, hasNext = closed || i < n - 1;
      const dp = hasPrev ? dir(pts[(i - 1 + n) % n], pts[i]) : null, dn = hasNext ? dir(pts[i], pts[(i + 1) % n]) : null;
      let mx, my, k = 1;
      if (dp && dn) {
        const nx0 = -dp[1], ny0 = dp[0], nx1 = -dn[1], ny1 = dn[0];
        mx = nx0 + nx1; my = ny0 + ny1; const l = Math.hypot(mx, my) || 1; mx /= l; my /= l;
        k = Math.min(2.2, 1 / Math.max(0.2, mx * nx1 + my * ny1));
      } else { const dd = dp || dn; mx = -dd[1]; my = dd[0]; }
      L.push([pts[i][0] + mx * hw * k, pts[i][1] + my * hw * k]);
      R.push([pts[i][0] - mx * hw * k, pts[i][1] - my * hw * k]);
    }
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % n;
      const a = mb.v(L[i][0], L[i][1], d, 0, 0, 1, c), b = mb.v(R[i][0], R[i][1], d, 0, 0, 1, c);
      const e = mb.v(R[j][0], R[j][1], d, 0, 0, 1, c), f = mb.v(L[j][0], L[j][1], d, 0, 0, 1, c);
      mb.quad(a, b, e, f);
      for (const S of [L, R]) {
        const dx = S[j][0] - S[i][0], dy = S[j][1] - S[i][1];
        let nx = dy, ny = -dx; const mxp = (S[i][0] + S[j][0]) / 2 - (pts[i][0] + pts[j][0]) / 2, myp = (S[i][1] + S[j][1]) / 2 - (pts[i][1] + pts[j][1]) / 2;
        if (nx * mxp + ny * myp < 0) { nx = -nx; ny = -ny; }
        const q0 = mb.v(S[i][0], S[i][1], d, nx, ny, 0, c), q1 = mb.v(S[j][0], S[j][1], d, nx, ny, 0, c);
        const q2 = mb.v(S[j][0], S[j][1], 0, nx, ny, 0, c), q3 = mb.v(S[i][0], S[i][1], 0, nx, ny, 0, c);
        mb.quad(q0, q1, q2, q3);
      }
    }
    if (!closed) for (const [i, s] of [[0, -1], [n - 1, 1]]) {
      const dd = dir(pts[i === 0 ? 0 : n - 2], pts[i === 0 ? 1 : n - 1]);
      const nx = dd[0] * s, ny = dd[1] * s;
      const q0 = mb.v(L[i][0], L[i][1], d, nx, ny, 0, c), q1 = mb.v(R[i][0], R[i][1], d, nx, ny, 0, c);
      const q2 = mb.v(R[i][0], R[i][1], 0, nx, ny, 0, c), q3 = mb.v(L[i][0], L[i][1], 0, nx, ny, 0, c);
      mb.quad(q0, q1, q2, q3);
    }
  }
  // XY 平面内朝向 +Z 的文字几何体：基线 y = 0，大写高度 h，以 x = 0 居中（align 'c'），或左对齐 'l' / 右对齐 'r'。
  function textGeo(str, h, o = {}) {
    const t = (o.weight ?? 0.15) * h, d = o.depth ?? 0.012, sp = (o.spacing ?? 0.24) * h, align = o.align ?? 'c';
    const key = ['txt', str, h, o.weight ?? 0.15, d, o.spacing ?? 0.24, align, o.slant ?? 0].join('|');
    return cached(key, () => {
      const mb = new MB();
      let x = 0; const placed = [];
      for (const ch of String(str).toUpperCase()) {
        if (ch === ' ') { x += 0.5 * h; continue; }
        const g = FONT[ch]; if (!g) { x += 0.5 * h; continue; }
        placed.push([g, x]); x += g[0] * h + t + sp;
      }
      const W = Math.max(0, x - sp);
      const x0 = align === 'c' ? -W / 2 : align === 'r' ? -W : 0;
      const sl = o.slant ?? 0;
      for (const [g, gx] of placed) for (let k = 1; k < g.length; k++) {
        const pts = g[k].map((p) => [x0 + gx + t / 2 + p[0] * h + p[1] * h * sl, p[1] * h * (1 - t / h) + t / 2]);
        strokeRibbon(mb, pts, t, d, null);
      }
      const geo = mb.geo(); geo.userData = { width: W };
      return geo;
    });
  }
  // 将文字放到平面上：(x,y,z) = 基线中心，ry 旋转朝向 +Z 的文字（0 → 朝向 +Z，PI → 朝向 -Z ……）
  function text(B, str, h, c, x, y, z, o = {}) {
    B.add(ns(B, o.mat || 'paint'), textGeo(str, h, o), c, x, y, z, { ry: o.ry ?? 0, rx: o.rx ?? 0, rz: o.rz ?? 0 });
  }

  // ------------------------------------------------------------------------------------------------ 绳索
  // a 与 b 之间的类悬链线绳索（跨中下垂量以米计，从弦线向下测量），以管状表示。
  function ropePts(a, b, sag, n = 18) {
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, s = 4 * t * (1 - t);
      out.push(P3(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * s, a[2] + (b[2] - a[2]) * t));
    }
    return out;
  }
  function rope(B, a, b, sag, r = 0.03, c = C.rope, n = 18) { B.tube(ns(B, 'rubber'), c, ropePts(a, b, sag, n), r, { radial: 6 }); }

  // ------------------------------------------------------------------------------------------------ 磨损 + 小部件
  // 墙面上的风化流痕（局部平面 z = 0，朝向 +Z）：锥形四边形，从顶部 `c0` 渐变到 `c1`。
  function streakGeo(w, h, c0, c1) {
    return cached(['streak', w, h, c0, c1].join('|'), () => {
      const mb = new MB(), a = col(c0), b = col(c1);
      const q = [mb.v(-w / 2, 0, 0, 0, 0, 1, a), mb.v(w / 2, 0, 0, 0, 0, 1, a), mb.v(w * 0.18, -h, 0, 0, 0, 1, b), mb.v(-w * 0.18, -h, 0, 0, 0, 1, b)];
      const m0 = mb.v(0, -h * 0.45, 0, 0, 0, 1, a.clone().lerp(b, 0.55));
      mb.tri(q[0], q[1], m0); mb.tri(q[1], q[2], m0); mb.tri(q[2], q[3], m0); mb.tri(q[3], q[0], m0);
      return mb.geo();
    });
  }
  function streak(B, x, y, z, w, h, c0, c1, ry = 0) { B.add(ns(B, 'paint'), streakGeo(w, h, c0, c1), 'white', x, y, z, { ry }); }

  // 把变换后的模板部件烘焙进一个带颜色的几何体（用于工具集的旋转模板）。
  function bakeParts(parts) {
    let nv = 0, ni = 0;
    for (const p of parts) { nv += p.g.attributes.position.count; ni += p.g.index.count; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), cl = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), idx = new Uint32Array(ni);
    const v = new THREE.Vector3(), nm = new THREE.Matrix3();
    let vo = 0, io = 0;
    for (const p of parts) {
      const P = p.g.attributes.position, N = p.g.attributes.normal, CC = p.g.attributes.color, c = col(p.c);
      nm.getNormalMatrix(p.m);
      for (let i = 0; i < P.count; i++) {
        v.fromBufferAttribute(P, i).applyMatrix4(p.m); pos.set([v.x, v.y, v.z], (vo + i) * 3);
        v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); nor.set([v.x, v.y, v.z], (vo + i) * 3);
        const k = CC ? CC.getX(i) : 1;
        cl.set([c.r * k, c.g * k, c.b * k], (vo + i) * 3);
      }
      const I = p.g.index.array;
      for (let j = 0; j < I.length; j++) idx[io++] = I[j] + vo;
      vo += P.count;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(cl, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    return g;
  }
  const M4 = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));
  // 开放式阵列雷达天线（在原点绕 +Y 旋转）：带端盖的缝隙波导条 + 旋转毂。
  function radarTemplate(len) {
    const parts = [];
    parts.push({ g: H.roundBox(len, 0.13, 0.2, 0.05), m: M4(0, 0.14, 0), c: C.white });
    parts.push({ g: H.chamferBox(len - 0.1, 0.05, 0.012, 0.004), m: M4(0, 0.14, 0.103), c: '#b9bcc0' });
    parts.push({ g: H.chamferBox(len - 0.1, 0.05, 0.012, 0.004), m: M4(0, 0.14, -0.103), c: '#b9bcc0' });
    parts.push({ g: H.latheGeo([[0, 0], [0.09, 0], [0.09, 0.09], [0.06, 0.12], [0, 0.12]], 12), m: M4(0, -0.02, 0), c: C.whiteDk });
    return bakeParts(parts);
  }
  // 通过工具集的包模板注册表（H.spinTemplate）进行旋转；若工具集不支持旋转则为静态天线。
  function radar(B, x, y, z, len, speed) {
    const kind = 'hv_radar' + Math.round(len * 10);
    if (H.spinTemplate && typeof B.spin === 'function') {
      H.spinTemplate(kind, () => radarTemplate(len));
      B.spin(kind, x, y, z, { speed });
    } else B.add('gloss', radarTemplate(len), 'white', x, y, z, {});
  }

  // ================================================================================================ 渡轮 "HALYARD"
  // 方块（maps.js）：船体 x ±16，z ±5，y -1.9…1.1；甲板板到 1.3；客舱 x ±6.5，z ±2.9 到 3.8（日光甲板）；
  // 驾驶室 x ±1.5，z ±1.6 到 5.2；舷墙 z ±(4.6…5) 到 2.0，在 |x| < 1.8 处开口；楼梯；跳板平台 x 13.8…16，
  // z -4.6…-2.6（Alpha 侧）。ferry_hull 装点 -Z 侧 + +X 端（镜像副本：+Z 侧 + -X 端）。
  const FZ = -5, FX = 16, DECK = 1.3;

  // 无杆（Hall）锚轮廓：锚杆、锚冠和两个翘起的锚爪，挤出并倒角。在 XY 平面内悬挂构建
  // （卸扣在 y = 0，锚冠在 y ≈ -1.0），板面法线 +Z，厚度朝 +Z。
  const ANCHOR = [[-0.065, 0], [0.065, 0], [0.065, -0.78], [0.12, -0.8], [0.25, -0.44], [0.3, -0.42], [0.31, -0.5], [0.27, -0.92], [0.2, -1.02], [-0.2, -1.02], [-0.27, -0.92], [-0.31, -0.5], [-0.3, -0.42], [-0.25, -0.44], [-0.12, -0.8], [-0.065, -0.78]];
  function anchor(B, c) {
    const g = cached('anchor', () => extrudeGeo(ANCHOR.map(([x, y]) => [x, y]), 0.1, 0.025));
    B.add('metal', g, c, 0, 0, 0.055, { ry: -HP });
    B.box('metal', c, 0.2, 0.14, 0.12, 0, -0.05, 0.06, { r: 0.04 });                        // 锚杆头部
    B.tor('metal', c, 0.07, 0.022, 0, 0.1, 0.06, { rs: 6, ts: 12 });                          // 卸扣
    B.box('metal', shade(c, 1.15), 0.5, 0.06, 0.12, 0, -0.9, 0.06, { r: 0.025 });            // 锚掌防翻凸脊
    for (let k = 0; k < 2; k++) B.tor('metal', shade(c, 0.9), 0.07, 0.024, 0, 0.23 + k * 0.13, 0.05, { ry: k % 2 ? HP : 0, rs: 5, ts: 10, sy: 1.4 });
  }
  // 墙面上的椭圆形 Panama 导缆孔铸件（当前标架中面法线 +Z），中心位于 (x, y, z)。
  function chock(B, x, y, z) {
    noShadow(B, () => {
    B.tor('gloss', C.black, 0.13, 0.05, x, y, z + 0.035, { sx: 1.35, rs: 5, ts: 14 });
    B.cyl('gloss', C.black, 0.26, 0.03, x, y, z + 0.015, { rx: HP, sx: 1.3, seg: 14 });
    B.cyl('paint', '#15161a', 0.12, 0.004, x, y, z + 0.032, { rx: HP, sx: 1.3, seg: 10 });
    });
  }
  // 墙面上的重型系泊眼板（当前标架中法线 +Z）：底板、眼环、带绳眼插接的吊环。
  // 返回绳索离开插接处的点（局部坐标）。
  function ringBolt(B, x, y, z, rope = true) {
    noShadow(B, () => {
    B.box('metal', C.steelDk, 0.24, 0.24, 0.03, x, y, z + 0.015, { round: true, r: 0.02 });
    for (const [qx, qy] of [[-0.08, -0.08], [0.08, 0.08]]) cy(B, 'metal', '#50555c', 0.018, 0.02, x + qx, y + qy, z + 0.035, { rx: HP });
    B.box('metal', C.steelDk, 0.07, 0.09, 0.08, x, y + 0.02, z + 0.07, { r: 0.02 });
    B.tor('metal', C.steel, 0.1, 0.022, x, y - 0.1, z + 0.1, { rx: 0.25, rs: 5, ts: 12 });
    if (rope) B.tor('rubber', C.ropeDk, 0.07, 0.026, x, y - 0.2, z + 0.13, { ry: HP, rs: 4, ts: 10 });
    });
    return [x, y - 0.26, z + 0.16];
  }
  // 绕双系缆桩的 8 字形绳圈（立柱沿 X 位于 ±sep），上升 `turns` 圈。
  function bittTurns(B, x, y, z, sep, rad, turns, c) {
    noShadow(B, () => {
    const pts = [], N = 28;
    for (let k = 0; k < turns; k++) for (let i = 0; i < N; i++) {
      const t = i / N, a = t * TAU;
      pts.push(P3(x + Math.sin(a) * (sep + rad), y + (k + t) * 0.07, z + Math.sin(a) * Math.cos(a) * rad * 1.6));
    }
    B.tube('rubber', c, pts, 0.028, { radial: 6 });
    });
  }

  D.ferry_hull = {
    desc: 'HALYARD double-ended ferry: one long side of the hull (boot-top, belting, plate seams, livery lettering, anchors, draft marks, bulwark cap + guard rail, freeing ports, mooring lines) + one end (lowered car-ramp flap, corner fenders). Place at the origin; the mirror copy dresses the other side/end.',
    params: {}, variants: 1, mount: 'ground',
    build(B) {
      B.aoBase = null;
      const seam = shade(C.hull, 0.82), weep = mixc(C.hull, '#7a5646', 0.42), wet = shade(C.hull, 0.8);
      // --- 水线漆带（水线处的红色带），上方有一条白线；包住端部
      noShadow(B, () => {
        B.box('paint', C.boot, 32.06, 0.44, 0.024, 0, -1.47, FZ - 0.012, { r: 0.008 });
        B.box('paint', C.boot, 0.024, 0.44, 10.04, FX + 0.012, -1.47, 0, { r: 0.008 });
        B.box('paint', C.white, 32.06, 0.035, 0.02, 0, -1.232, FZ - 0.01, { r: 0.006 });
        B.box('paint', C.white, 0.02, 0.035, 10.04, FX + 0.01, -1.232, 0, { r: 0.006 });
      });
      // --- 沿侧面的主护舷带（黑色 D 形护舷），以及坡道两侧的两段端部走向
      const bprof = dProf(0.11, 0.28).slice(1, -1).map(([u, v]) => [-u, v]);
      const belt = cached('ferryBelt', () => extrudeGeo(bprof, 31.66, 0.05));
      B.add('gloss', belt, '#1c1f26', 0, 0.77, FZ, {});
      const beltEnd = cached('ferryBeltEnd', () => extrudeGeo(bprof, 2.24, 0.05));
      for (const s of [-1, 1]) B.add('gloss', beltEnd, '#1c1f26', FX, 0.77, s * 3.72, { ry: -HP });
      noShadow(B, () => {
        B.box('metal', C.steelDk, 31.5, 0.035, 0.02, 0, 0.61, FZ - 0.01, { r: 0.008 });
        for (let x = -15.2; x <= 15.3; x += 1.2) cy(B, 'metal', C.steelDk, 0.017, 0.022, x, 0.61, FZ - 0.02, { rx: HP });
      });
      // --- 转角护舷（包裹该侧两个转角的竖向橡胶块）
      for (const cx of [-FX, FX]) {
        const sx = Math.sign(cx);
        B.box('gloss', '#1c1f26', 0.4, 2.2, 0.4, cx, -0.08, FZ, { round: true, r: 0.13 });
        for (const y of [-0.85, -0.15, 0.55]) {
          B.cyl('metal', C.steelDk, 0.024, 0.012, cx + sx * 0.08, y, FZ - 0.203, { rx: HP, seg: 6 });
          B.cyl('metal', C.steelDk, 0.024, 0.012, cx + sx * 0.203, y, FZ + 0.08, { rz: HP, seg: 6 });
        }
      }
      // --- 涂装（从加油码头可读）：+X 端的 HALYARD + 母港，-X 半侧的 Kraken 圆形徽标 + KRAKEN LINES，
      //     两端的水尺标记。文字朝向 -Z（ry = PI），对 -Z 方向的观察者朝 -X 方向排列。
      text(B, 'HALYARD', 0.46, C.white, 9.6, -0.08, FZ, { ry: PI, weight: 0.16 });
      text(B, 'TIDEMARK', 0.19, C.white, 9.6, -0.5, FZ, { ry: PI, weight: 0.17, spacing: 0.45 });
      const kl = textGeo('KRAKEN LINES', 0.52, { weight: 0.17, depth: 0.014 });
      const klW = kl.userData.width, klX = -8.7;
      B.add('paint', kl, C.white, klX, -0.34, FZ, { ry: PI });
      B.push(klX + klW / 2 + 0.72, -0.08, FZ, PI);                     // 圆形徽标先于文字被读到
      B.cyl('paint', C.teal, 0.44, 0.014, 0, 0, 0.007, { rx: HP, seg: 32 });
      B.tor('paint', C.white, 0.44, 0.024, 0, 0, 0.012, { rs: 5, ts: 32 });
      B.tube('paint', C.white, [P3(-0.26, -0.1, 0.018), P3(-0.21, 0.13, 0.018), P3(-0.02, 0.25, 0.018), P3(0.17, 0.15, 0.018), P3(0.15, -0.05, 0.018), P3(0.0, -0.08, 0.018), P3(-0.02, 0.06, 0.018), P3(0.06, 0.05, 0.018)], 0.036, { radial: 6 });
      B.tube('paint', C.white, [P3(-0.28, -0.23, 0.018), P3(-0.14, -0.29, 0.018), P3(0.0, -0.23, 0.018), P3(0.14, -0.29, 0.018), P3(0.28, -0.23, 0.018)], 0.03, { radial: 6 });
      B.pop();
      for (const cx of [-15.3, 15.3]) {
        for (const [s, y] of [['2', -1.4], ['4', -1.2], ['6', -1.0], ['8', -0.8], ['4M', -0.6]]) text(B, s, 0.1, C.white, cx, y, FZ, { ry: PI, weight: 0.18, depth: 0.008 });
      }
      // --- 两端附近的锚链孔 + 收起的锚，孔下方有锈迹流下
      for (const cx of [-14.2, 14.2]) {
        B.push(cx, 0.36, FZ, PI);
        B.box('paint', C.hullDk, 0.72, 1.38, 0.03, 0, -0.56, 0.015, { round: true, r: 0.05 });
        B.tor('metal', C.steelDk, 0.17, 0.045, 0, 0.05, 0.03, { rs: 6, ts: 18 });
        B.cyl('paint', C.black, 0.15, 0.01, 0, 0.05, 0.032, { rx: HP, seg: 14 });
        B.push(0, -0.06, 0.02); anchor(B, '#4a4e55'); B.pop();
        streak(B, 0.1, -0.98, 0.034, 0.16, 0.7, weep, C.hull);
        streak(B, -0.13, -1.0, 0.034, 0.09, 0.45, mixc(C.hull, '#7a5646', 0.3), C.hull);
        B.pop();
      }
      // --- 舷墙：全程的外侧压顶栏，立柱 + 护栏（顶部 ≤ 2.35），内侧加强筋
      for (const [x0, x1] of [[-15.0, -1.8], [1.8, 15.0]]) {
        const L = x1 - x0, xm = (x0 + x1) / 2, capX0 = x0 < 0 ? -FX : x0, capX1 = x0 < 0 ? x1 : FX;
        B.box('gloss', C.white, capX1 - capX0, 0.08, 0.1, (capX0 + capX1) / 2, 2.0, FZ + 0.03, { r: 0.03 });
        const n = Math.round(L / 1.45);
        for (let i = 0; i <= n; i++) {
          const x = x0 + (i / n) * L;
          post(B, 'metal', C.galv, 0.021, 0.28, x, 2.18, FZ + 0.04, { seg: 8 });
          bx(B, 'metal', C.galv, 0.07, 0.02, 0.07, x, 2.05, FZ + 0.04);
          if (i < n) bx(B, 'paint', seam, 0.05, 0.62, 0.05, x + L / n / 2, 1.62, FZ + 0.42);
        }
        B.cyl('metal', C.galv, 0.025, L, xm, 2.32, FZ + 0.04, { rz: HP, seg: 10 });
        B.cyl('metal', C.galv, 0.008, L, xm, 2.19, FZ + 0.04, { rz: HP, seg: 6 });
        for (const x of [x0, x1]) B.sph('metal', C.galv, 0.03, x, 2.32, FZ + 0.04, { ws: 8, hs: 6 });
      }
      // 沿舷墙底部的排水口、铰接翻板，下方船体上有水渍流下
      for (let x = -13.5; x <= 13.6; x += 3.0) {
        if (Math.abs(x) < 5) continue;
        B.box('paint', C.black, 0.5, 0.15, 0.012, x, 1.38, FZ - 0.006, { r: 0.02 });
        B.box('paint', C.hullDk, 0.54, 0.17, 0.02, x, 1.39, FZ - 0.022, { rx: 0.18, r: 0.02 });
        B.cyl('metal', C.steelDk, 0.012, 0.6, x, 1.47, FZ - 0.025, { rz: HP, seg: 6 });
        streak(B, x + 0.06, 0.6, FZ - 0.002, 0.34, 0.9, wet, C.hull, PI);
      }
      // 舷梯平台两侧船体上的防擦条（护舷带下方）
      for (const s of [-1, 1]) B.box('rubber', C.rubber, 0.16, 1.5, 0.1, s * 1.95, -0.2, FZ - 0.05, { round: true, r: 0.04 });

      // --- 端部：放下的汽车坡道翻板悬在甲板边缘下方（铰链节、肋条、趾板、液压缸）
      const phi = 0.27, RW = 4.7, RL = 2.3;
      for (let k = 0; k < 7; k++) { const z = -RW / 2 + 0.3 + k * ((RW - 0.6) / 6); B.cyl('metal', k % 2 ? C.steelDk : C.steel, 0.075, 0.42, FX + 0.06, 1.19, z, { rx: HP, seg: 12 }); }
      B.box('metal', C.steelDk, 0.08, 0.22, RW + 0.2, FX + 0.04, 1.02, 0, { r: 0.02 });
      B.push(FX + 0.08, 1.14, 0, 0, 0, phi);
      B.box('metal', mixc(C.steel, C.hull, 0.35), 0.16, RL, RW - 0.04, 0.08, -RL / 2, 0, { r: 0.04 });
      for (let s = 0.22; s < RL - 0.2; s += 0.19) B.box('metal', C.steel, 0.035, 0.03, RW - 0.34, 0.175, -s, 0, { r: 0.01 });
      for (const zs of [-1, 1]) {
        B.box('metal', C.steelDk, 0.26, RL, 0.1, 0.02, -RL / 2, zs * (RW / 2 - 0.05), { r: 0.03 });
        B.decal('hazard', RL - 0.1, 0.16, 0.06, -RL / 2, zs * (RW / 2 + 0.003), { ry: zs > 0 ? 0 : PI, rz: HP, tint: C.hazard });
      }
      for (let k = 0; k < 6; k++) {
        const z = -RW / 2 + 0.45 + k * ((RW - 0.9) / 5);
        B.push(0.1, -RL, z, 0, 0, 0.35);
        B.box('metal', C.steel, 0.05, 0.42, 0.66, 0, -0.21, 0, { r: 0.015 });
        B.pop();
        B.cyl('metal', C.steelDk, 0.04, 0.68, 0.1, -RL + 0.02, z, { rx: HP, seg: 8 });
      }
      B.pop();
      for (const zs of [-1, 1]) {
        const a = [FX + 0.02, -0.55, zs * 2.05];
        const t = 1.45, b = [FX + 0.08 + Math.sin(phi) * t, 1.14 - Math.cos(phi) * t, zs * 2.05];
        B.tube('metal', C.galv, [P3(...a), P3(a[0] + (b[0] - a[0]) * 0.55, a[1] + (b[1] - a[1]) * 0.55, a[2])], 0.07, { radial: 10 });
        B.tube('metal', C.steel, [P3(a[0] + (b[0] - a[0]) * 0.5, a[1] + (b[1] - a[1]) * 0.5, a[2]), P3(...b)], 0.04, { radial: 8 });
        B.box('metal', C.steelDk, 0.12, 0.26, 0.26, FX + 0.06, -0.55, zs * 2.05, { r: 0.03 });
      }

      // --- 系泊：空置（-X）角落的双系缆桩；绳索穿过 Panama 导缆孔到长码头面
      B.box('metal', C.steelDk, 0.95, 0.05, 0.42, -14.0, DECK + 0.025, -4.12, { r: 0.02 });
      for (const s of [-1, 1]) B.lathe('gloss', C.black, [[0, 0], [0.13, 0], [0.13, 0.25], [0.18, 0.28], [0.18, 0.32], [0.11, 0.34], [0, 0.34]], -14.0 + s * 0.28, DECK + 0.03, -4.12, { seg: 14 });
      B.col(-14.5, DECK, -4.33, -13.5, DECK + 0.34, -3.91);
      bittTurns(B, -14.0, DECK + 0.1, -4.12, 0.28, 0.16, 2, C.rope);
      B.push(-14.0, 0, FZ + 0.4); chock(B, 0, 1.66, 0); B.pop();                               // 内侧面
      B.push(-14.0, 0, FZ, PI); chock(B, 0, 1.66, 0); B.pop();                                 // 外侧面
      rope(B, [-14.25, DECK + 0.2, -4.12], [-14.0, 1.66, FZ + 0.42], 0.03, 0.03);
      rope(B, [-14.0, 1.66, FZ - 0.02], [-19.5 + 0.16, -0.72, -9.2], 0.4, 0.032);
      B.push(-19.5, 0, -9.2, HP); ringBolt(B, 0, -0.46, 0); B.pop();
      // 舷梯两侧的横缆：内侧羊角缆桩，穿过舷墙的导缆孔，码头面上的系缆环
      for (const s of [-1, 1]) {
        const x = s * 4.4;
        B.box('metal', C.steelDk, 0.44, 0.06, 0.08, x, 1.84, FZ + 0.45, { r: 0.025 });
        B.box('metal', C.steelDk, 0.1, 0.12, 0.06, x, 1.79, FZ + 0.43, { r: 0.02 });
        B.push(x, 0, FZ + 0.4); chock(B, 0.3 * s, 1.62, 0); B.pop();
        B.push(x, 0, FZ, PI); chock(B, -0.3 * s, 1.62, 0); B.pop();
        rope(B, [x - 0.12 * s, 1.87, FZ + 0.47], [x + 0.3 * s, 1.62, FZ + 0.42], 0.02, 0.028);
        rope(B, [x + 0.3 * s, 1.62, FZ - 0.02], [s * 3.2, -0.72, -8.6 + 0.16], 0.28, 0.03);
        B.push(s * 3.2, 0, -8.6); ringBolt(B, 0, -0.46, 0); B.pop();
      }
      // 从 +X 舷侧到船厂面的艉缆（避开跳板）
      B.box('metal', C.steelDk, 0.44, 0.06, 0.08, 12.4, 1.84, FZ + 0.45, { r: 0.025 });
      B.box('metal', C.steelDk, 0.1, 0.12, 0.06, 12.4, 1.79, FZ + 0.43, { r: 0.02 });
      B.push(12.1, 0, FZ + 0.4); chock(B, 0, 1.62, 0); B.pop();
      B.push(12.1, 0, FZ, PI); chock(B, 0, 1.62, 0); B.pop();
      rope(B, [12.5, 1.87, FZ + 0.47], [12.1, 1.62, FZ + 0.42], 0.02, 0.028);
      rope(B, [12.1, 1.62, FZ - 0.02], [12.9, -0.72, -7.0 + 0.16], 0.1, 0.03);
      B.push(12.9, 0, -7.0); ringBolt(B, 0, -0.46, 0); B.pop();
    },
  };

  // ------------------------------------------------------------------------------------------------ 渡轮上层建筑
  // 墙上的钢质水密门（局部平面 z = 0，朝向 +Z），门槛在 y = 0：门框、门扇、舷窗、压紧把手、铰链。
  function shipDoor(B, x, w = 0.84, h = 1.98, c = C.whiteDk, hingeSide = -1) {
    B.box('gloss', shade(c, 0.9), w + 0.16, h + 0.1, 0.03, x, (h + 0.1) / 2, 0.015, { round: true, r: 0.07 });   // 门框
    B.box('gloss', c, w, h - 0.12, 0.035, x, 0.12 + (h - 0.12) / 2, 0.045, { round: true, r: 0.09 });           // 门扇
    B.box('gloss', shade(c, 0.94), w - 0.18, 0.05, 0.012, x, 0.62, 0.068, { r: 0.01 });                       // 踢脚筋
    B.box('metal', C.steelDk, w + 0.14, 0.1, 0.07, x, 0.05, 0.035, { r: 0.02 });                              // 围板门槛
    // 舷窗：窗框、深色玻璃、压紧把手
    const py = h - 0.52;
    B.tor('metal', C.steel, 0.15, 0.03, x, py, 0.07, { rs: 6, ts: 20 });
    B.cyl('gloss', C.glass, 0.14, 0.012, x, py, 0.066, { rx: HP, seg: 18 });
    for (let k = 0; k < 4; k++) { const a = PI / 4 + k * HP; B.box('metal', C.steelDk, 0.035, 0.05, 0.03, x + Math.cos(a) * 0.2, py + Math.sin(a) * 0.2, 0.07, { rz: a, r: 0.008 }); }
    // 自由边上的杠杆把手 + 压紧把手，另一侧为铰链
    const fx = x - hingeSide * (w / 2 - 0.09);
    B.box('metal', C.steelDk, 0.05, 0.12, 0.05, fx, 1.02, 0.075, { r: 0.012 });
    B.box('metal', C.steel, 0.2, 0.035, 0.035, fx + hingeSide * 0.08, 1.02, 0.1, { r: 0.012 });
    for (const y of [0.35, h - 0.35]) B.box('metal', C.steelDk, 0.07, 0.04, 0.045, fx, y, 0.07, { r: 0.01 });
    for (const y of [0.34, h / 2 + 0.05, h - 0.3]) B.cyl('metal', C.steelDk, 0.028, 0.16, x + hingeSide * (w / 2 + 0.03), y, 0.06, { seg: 8 });
  }
  // 墙面 z = 0 上朝向 +Z 的连续玻璃带（深色玻璃、细亮竖框、框条）。
  function glazing(B, x0, x1, y0, y1, n, o = {}) {
    noShadow(B, () => {
    const w = x1 - x0, xm = (x0 + x1) / 2, h = y1 - y0, ym = (y0 + y1) / 2, fc = o.frame ?? C.frameDk;
    B.box('gloss', C.glass, w, h, 0.02, xm, ym, 0.01, { r: 0.03 });
    B.box('gloss', fc, w + 0.08, 0.06, 0.04, xm, y1 + 0.02, 0.02, { r: 0.018 });
    B.box('gloss', fc, w + 0.08, 0.07, 0.05, xm, y0 - 0.025, 0.025, { r: 0.02 });
    for (let i = 0; i <= n; i++) B.box('gloss', fc, 0.07, h, 0.035, x0 + (i / n) * w, ym, 0.018, { r: 0.014 });
    // 每块玻璃顶部附近的微弱天空反光
    for (let i = 0; i < n; i++) B.box('gloss', C.glassLt, w / n - 0.14, h * 0.18, 0.004, x0 + ((i + 0.5) / n) * w, y1 - h * 0.16, 0.022, { r: 0.003 });
    });
  }
  // 收纳在墙壁凹槽中的救生筏圆筒（局部平面 z = 0，朝向 +Z），沿 X 横放。
  function raftCanister(B, x, y, L = 1.2, R = 0.2) {
    B.box('paint', shade(C.whiteDk, 0.7), L + 0.16, 2 * R + 0.1, 0.012, x, y, 0.006, { round: true, r: 0.08 });
    B.push(x, y, 0.12 - R, 0, 0, HP);
    const half = L / 2;
    B.lathe('gloss', C.white, [[0, -half], [R * 0.55, -half + 0.01], [R * 0.9, -half + 0.06], [R, -half + 0.16], [R, half - 0.16], [R * 0.9, half - 0.06], [R * 0.55, half - 0.01], [0, half]], 0, 0, 0, { seg: 18 });
    for (const yy of [-half + 0.3, half - 0.3]) B.cyl('gloss', C.black, R + 0.01, 0.05, 0, yy, 0, { seg: 18, open: true });
    B.cyl('gloss', C.white, R + 0.012, 0.012, 0, -0.05, 0, { seg: 18, open: true });
    B.pop();
    B.box('gloss', C.red, 0.1, 0.12, 0.06, x + L / 2 + 0.03, y - R + 0.04, 0.03, { r: 0.015 });   // 静水压力释放器
    text(B, 'LIFERAFT', 0.06, C.navy, x - 0.05, y - 0.03, 0.117, { weight: 0.2, depth: 0.003 });
  }

  D.ferry_cabin = {
    desc: 'HALYARD passenger saloon (one long side): dark glazed window band with mullions + sky sheen, handrail under the sills, flush life-raft canisters in wall recesses, slim roof lip. Place at the origin (mirrored).',
    params: {}, variants: 1, mount: 'ground',
    build(B) {
      B.aoBase = null;
      // 长墙 z = -2.9（面朝 -Z）；局部标架：+Z 指向墙外，+X = 世界 -X。涂装条纹带（y 1.3…2.1）
      // 和客舱端面承载涂装纹理：这里的一切都在 y 2.15 以上。
      B.push(0, DECK, -2.9, PI);
      glazing(B, -5.6, 5.6, 1.0, 1.9, 7);
      B.cyl('metal', C.galv, 0.02, 11.6, 0, 0.89, 0.075, { rz: HP, seg: 8 });                         // 窗台下方的手扶栏杆
      for (let x = -5.6; x <= 5.61; x += 1.6) { B.box('metal', C.galv, 0.03, 0.03, 0.07, x, 0.89, 0.036, { r: 0.008 }); B.cyl('metal', C.galv, 0.03, 0.01, x, 0.89, 0.005, { rx: HP, seg: 8 }); }
      raftCanister(B, -3.0, 2.18);
      raftCanister(B, 3.0, 2.18);
      B.pop();
      // 沿长边的细窄屋顶翻边（日光甲板边缘饰条，高出屋顶 ≤ 2 cm）
      B.box('gloss', C.white, 13.0, 0.1, 0.08, 0, 3.77, -2.94, { r: 0.03 });
      B.box('metal', C.steelDk, 13.0, 0.02, 0.03, 0, 3.71, -2.975, { r: 0.006 });
    },
  };

  // 驾驶室、烟囱 + 雷达桅（居中，只放置一次：mirror false）
  D.ferry_bridge = {
    desc: 'HALYARD wheelhouse dressing (placed once at the wheelhouse base): raked wraparound windows, doors, sidelights, nameboards, wipers; the proud Kraken funnel (collider) with emblem, exhausts and horns; radar mast with two spinning scanners, yard, masthead lights, antennas and signal pennants.',
    params: {}, variants: 1, mount: 'ground',
    build(B) {
      B.aoBase = null;
      // --- 四个面的窗户（局部标架：+Z 指向各面朝外）
      const faces = [[1.5, 0, HP, 3.2, 'end'], [-1.5, 0, -HP, 3.2, 'end'], [0, 1.6, 0, 3.0, 'side'], [0, -1.6, PI, 3.0, 'side']];
      for (const [fx, fz, ry, W, kind] of faces) {
        B.push(fx, 0, fz, ry);
        if (kind === 'end') {
          const n = 4, x0 = -W / 2 + 0.16, x1 = W / 2 - 0.16;
          B.push(0, 0.55, 0, 0, 0);
          glazing(B, x0, x1, 0.0, 0.66, n, { frame: C.white });
          for (let i = 1; i < 3; i++) {                     // 雨刷
            const x = x0 + ((i + 0.5) / n) * (x1 - x0);
            B.box('paint', C.black, 0.02, 0.5, 0.012, x + 0.12, 0.3, 0.035, { rz: -0.5, r: 0.004 });
            B.cyl('metal', C.black, 0.02, 0.03, x, 0.05, 0.035, { rx: HP, seg: 6 });
          }
          B.pop();
          text(B, 'HALYARD', 0.12, C.navy, 0, 1.24, 0.003, { weight: 0.19, depth: 0.006 });
        } else {
          glazing(B, -1.36, 0.26, 0.55, 1.2, 2, { frame: C.white });
          shipDoor(B, 0.82, 0.68, 1.26, C.whiteDk, -1);
          for (const [lx, lc] of [[-1.32, C.red], [1.32, C.green]]) {           // 舷灯遮板（左舷红灯位于 -Z 面的 +X 处）
            B.box('paint', C.black, 0.26, 0.2, 0.2, lx, 1.3 - 0.02, 0.1, { r: 0.02 });
            B.cyl('glow', lc, 0.05, 0.06, lx, 1.28, 0.2, { rx: HP, seg: 10, glow: 1.4 });
            B.blink(lc, lx, 1.28, 0.23, { size: 0.045, rate: 0.15, lo: 2.2, hi: 2.6 });
          }
        }
        B.box('gloss', C.white, W + 0.2, 0.05, 0.1, 0, 1.385, 0.05, { r: 0.02 });               // 屋檐遮阳板
        B.box('paint', mixc(C.hull, C.whiteDk, 0.35), W - 0.04, 0.1, 0.012, 0, 0.05, 0.006, { r: 0.004 });
        B.pop();
      }
      // --- 烟囱：圆椭圆外壳放样，带清晰的涂装色带（Kraken 芥末黄 / 白 / 青绿 / 积碳顶部），
      //     外扩边沿、深色顶板、双防雨帽排气管 + 发电机烟囱、两侧长边的徽标圆盘
      const FB = 1.4, FH = 2.4, FA = 0.85, FBz = 0.58, FR = 0.3, TAP = 0.06;
      const kAt = (h) => 1 - TAP * (h / FH);
      const soot = '#23262c';
      const bands = [[0, C.steelDk], [0.1, C.steelDk], [0.1, C.mustard], [1.6, C.mustard], [1.6, C.white], [1.68, C.white], [1.68, C.teal], [1.84, C.teal], [1.84, C.white], [1.89, C.white], [1.89, soot], [FH - 0.08, soot], [FH, soot]];
      const funnel = cached('ferryFunnel2', () => {
        const mb = new MB();
        const outline = rrectProf(FA, FBz, FR, 5);
        const rows = bands.map(([h], i) => { const k = kAt(h) * (i === bands.length - 1 ? 1.035 : 1); return outline.map(([u, v]) => [u * k, h, v * k]); });
        gridSurface(mb, rows, (i) => [0, bands[i][0], 0], (x, y, z, i) => col(bands[i][1]), true);
        const kt = kAt(FH) * 1.035, ki = kAt(FH) * 0.9;
        const rimOut = outline.map(([u, v]) => [u * kt, FH, v * kt]), rimIn = outline.map(([u, v]) => [u * ki, FH, v * ki]);
        const rimIn2 = outline.map(([u, v]) => [u * ki, FH - 0.06, v * ki]);
        gridSurface(mb, [rimOut, rimIn], () => [0, FH - 1, 0], () => col(soot), true);
        gridSurface(mb, [rimIn, rimIn2], () => [0, FH + 1, 0], () => col('#17181c'), true);
        polyFan(mb, rimIn2, [0, 1, 0], col('#17181c'));
        // 底部法兰
        const f0 = outline.map(([u, v]) => [u * 1.05, 0, v * 1.05]), f1 = outline.map(([u, v]) => [u * 1.05, 0.06, v * 1.05]), f2 = outline.map(([u, v]) => [u, 0.06, v]);
        gridSurface(mb, [f0, f1], () => [0, 0.03, 0], () => col(C.steelDk), true);
        gridSurface(mb, [f1, f2], () => [0, -1, 0], () => col(C.steelDk), true);
        return mb.geo();
      });
      B.add('gloss', funnel, 'white', 0, FB, 0, {});
      B.col(-FA, FB, -FBz, FA, FB + FH, FBz);
      const topY = FB + FH;
      for (const [x, z, r, h] of [[0.36, 0, 0.12, 0.55], [-0.36, 0, 0.12, 0.55], [0, 0.26, 0.06, 0.38]]) {
        B.cyl('metal', '#2a2c31', r, h, x, topY + h / 2 - 0.06, z, { seg: 16 });
        B.lathe('metal', '#1d1e22', [[r * 0.8, 0], [r * 1.35, 0.05], [r * 1.4, 0.09], [r * 0.8, 0.07]], x, topY + h - 0.06, z, { seg: 16 });
        B.tor('metal', '#3a3c42', r + 0.01, 0.012, x, topY + 0.1, z, { rx: HP, rs: 4, ts: 16 });
      }
      // 平整长侧面上的徽标圆盘（随收分倾斜），色带边缘的铆钉排
      const hE = 0.95, zE = FBz * kAt(hE), tilt = Math.atan(TAP * FBz / FH);
      for (const s of [-1, 1]) {
        B.push(0, FB + hE, s * zE, s > 0 ? 0 : PI, -tilt);
        B.cyl('paint', C.white, 0.47, 0.012, 0, 0, 0.006, { rx: HP, seg: 36 });
        B.cyl('paint', C.teal, 0.42, 0.014, 0, 0, 0.008, { rx: HP, seg: 36 });
        B.tube('paint', C.white, [P3(-0.25, -0.1, 0.018), P3(-0.2, 0.13, 0.018), P3(-0.02, 0.24, 0.018), P3(0.16, 0.14, 0.018), P3(0.14, -0.05, 0.018), P3(0.0, -0.08, 0.018), P3(-0.02, 0.06, 0.018), P3(0.06, 0.05, 0.018)], 0.036, { radial: 6 });
        B.tube('paint', C.white, [P3(-0.27, -0.22, 0.018), P3(-0.135, -0.28, 0.018), P3(0.0, -0.22, 0.018), P3(0.135, -0.28, 0.018), P3(0.27, -0.22, 0.018)], 0.03, { radial: 6 });
        B.pop();
        for (let k = 0; k < 11; k++) {
          const x = -0.5 + k * 0.1, h = 1.55;
          B.sph('metal', shade(C.mustard, 0.8), 0.011, x, FB + h, s * (FBz * kAt(h) + 0.004), { ws: 5, hs: 3, half: true, rx: s * HP });
        }
      }
      // +X 端通往桅座的上行梯，-X 端的进气百叶窗
      const endX = (h) => FA * kAt(h);
      for (let k = 0; k < 10; k++) { const h = 0.3 + k * 0.22; B.cyl('metal', C.galv, 0.013, 0.34, endX(h) + 0.09, FB + h, 0, { rx: HP, seg: 6 }); }
      for (const s of [-1, 1]) B.tube('metal', C.galv, [P3(endX(0.1) + 0.02, FB + 0.1, s * 0.17), P3(endX(0.2) + 0.09, FB + 0.2, s * 0.17), P3(endX(FH) + 0.09, FB + FH + 0.25, s * 0.17), P3(endX(FH) - 0.05, FB + FH + 0.42, s * 0.17)], 0.018, { radial: 6 });
      B.push(-endX(1.15) - 0.005, FB + 1.15, 0, -HP, -tilt);
      B.box('paint', '#2b2e34', 0.5, 0.56, 0.02, 0, 0, 0.01, { r: 0.03 });
      for (let k = 0; k < 7; k++) B.box('paint', shade(C.mustard, 0.85), 0.46, 0.035, 0.035, 0, -0.24 + k * 0.08, 0.025, { rx: -0.55, r: 0.008 });
      B.pop();
      // --- 桅杆：从烟囱顶升起的锥形杆、雷达支架（双扫描器）、横桁、灯、天线
      const m0 = topY, mTop = 7.4;
      B.lathe('gloss', C.white, [[0, m0], [0.1, m0], [0.085, m0 + 0.12], [0.055, mTop], [0, mTop + 0.01]], 0, 0, 0, { seg: 12 });
      const rb = 6.05;                                                                            // 雷达支架（世界坐标 9.85，高出屋顶 4.65 m）
      B.box('gloss', C.white, 2.5, 0.1, 0.14, 0, rb, 0, { r: 0.03 });
      for (const s of [-1, 1]) {
        B.tube('gloss', C.white, [P3(0, rb - 0.75, 0), P3(s * 0.9, rb - 0.04, 0)], 0.03, { radial: 6 });
        B.box('gloss', C.whiteDk, 0.34, 0.24, 0.3, s * 1.1, rb + 0.17, 0, { round: true, r: 0.05 });  // 旋转单元
        radar(B, s * 1.1, rb + 0.3, 0, 1.7, s > 0 ? 2.4 : 2.9);
      }
      const yd = 6.8;                                                                             // 信号横桁（沿 Z）
      B.box('gloss', C.white, 0.08, 0.08, 1.9, 0, yd, 0, { r: 0.025 });
      for (const s of [-1, 1]) {
        B.cyl(ns(B, 'metal'), C.steelDk, 0.012, 1.1, 0, yd + 0.55, s * 0.9, { seg: 6 });            // 鞭状天线
        B.sph('gloss', C.white, 0.07, 0, yd + 0.1, s * 0.55, { ws: 10, hs: 6, half: true });        // GPS 天线罩
        B.cyl('gloss', C.white, 0.035, 0.1, 0, yd + 0.05, s * 0.55, { seg: 8 });
      }
      B.cyl('paint', C.black, 0.07, 0.12, 0, mTop - 0.25, 0, { seg: 10 });                          // 桅顶灯
      B.blink('#fff4dc', 0, mTop - 0.25, 0, { size: 0.06, rate: 0.12, lo: 2.4, hi: 2.8 });
      B.cyl('paint', C.black, 0.07, 0.12, 0, yd - 0.45, 0, { seg: 10 });
      B.blink('#fff4dc', 0, yd - 0.45, 0, { size: 0.055, rate: 0.12, lo: 2.2, hi: 2.6 });
      B.blink('#ff5a4a', 0, mTop + 0.08, 0, { size: 0.05, rate: 0.5, lo: 0.3, hi: 4.5 });            // 顶部航空障碍闪光灯
      // 桅杆上的号角（前后喇叭口）和探照灯
      for (const s of [-1, 1]) {
        B.push(s * 0.12, 4.55, 0, 0, 0, -s * HP);
        B.lathe('gloss', C.white, [[0.03, 0], [0.035, 0.25], [0.06, 0.4], [0.13, 0.5], [0.12, 0.52], [0.05, 0.42]], 0, 0, 0, { seg: 14 });
        B.pop();
      }
      B.box('metal', C.steelDk, 0.12, 0.1, 0.12, 0.08, 4.95, 0, { r: 0.02 });
      B.cyl('gloss', '#36383e', 0.1, 0.22, 0.25, 5.1, 0, { rz: HP, seg: 14 });
      B.cyl('glow', '#fff1d6', 0.085, 0.01, 0.362, 5.1, 0, { rz: HP, seg: 14, glow: 1.2 });
      // 从横桁端到桅顶的挂旗索，带三角旗（全部高出驾驶室屋顶 ≥ 4.6 m）
      const hy0 = [0, yd + 0.02, 0.92], hy1 = [0, mTop - 0.05, 0.05];
      B.tube(ns(B, 'rubber'), C.white, ropePts(hy0, hy1, 0.04, 8), 0.008, { radial: 4 });
      const pc = [C.teal, C.mustard, C.coral, C.navy];
      for (let k = 0; k < 4; k++) {
        const t = (k + 0.5) / 4.4, p = ropePts(hy0, hy1, 0.04, 40)[Math.round(t * 40)];
        B.flag(p[0], p[1], p[2], { color: pc[k], s: 1.25, ry: HP });
      }
    },
  };

  // ------------------------------------------------------------------------------------------------ 渡轮掩体部件
  D.ferry_locker = {
    desc: 'Lifejacket lockers on the ferry car deck (cover, collider 2.5 × 2.5 × 1.1): two GRP deck chests side by side with overhanging lids, piano hinges, hasps + padlocks, reflective tape, LIFEJACKETS lettering and the lifejacket pictogram.',
    params: {}, variants: 1, mount: 'ground',
    build(B) {
      const body = '#e9e5dc', lid = mixc(C.coral, '#d9d2c6', 0.25);
      for (const s of [-1, 1]) {
        const z = s * 0.63;
        B.box('paint', '#5b616a', 2.44, 0.08, 1.14, 0, 0.04, z, { r: 0.02 });                       // 基座栏
        B.box('gloss', body, 2.4, 0.9, 1.1, 0, 0.08 + 0.45, z, { round: true, r: 0.06 });
        for (let k = 0; k < 4; k++) B.box('gloss', shade(body, 0.95), 0.05, 0.66, 0.02, -0.9 + k * 0.6, 0.53, z + s * 0.555, { r: 0.012 });   // 模制肋条
        B.box('gloss', lid, 2.5, 0.12, 1.2, 0, 1.04, z, { round: true, r: 0.05 });
        B.box('gloss', shade(lid, 0.88), 2.44, 0.03, 1.16, 0, 0.965, z, { r: 0.012 });                // 防雨檐阴影线
        B.cyl('metal', C.galv, 0.02, 2.2, 0, 0.99, z - s * 0.56, { rz: HP, seg: 8 });                 // 钢琴铰链（内侧）
        B.box('paint', C.hazard, 2.36, 0.05, 0.006, 0, 0.2, z + s * 0.553, { r: 0.002 });           // 反光胶带
        for (const hx of [-0.7, 0.7]) {                                                              // 搭扣 + 挂锁
          B.box('metal', C.steel, 0.08, 0.16, 0.03, hx, 0.9, z + s * 0.565, { r: 0.01 });
          B.box('metal', '#9a8a4a', 0.07, 0.07, 0.03, hx, 0.8, z + s * 0.585, { r: 0.012 });
          B.tor('metal', C.steel, 0.022, 0.006, hx, 0.85, z + s * 0.585, { rs: 4, ts: 10, arc: PI });
        }
        text(B, 'LIFEJACKETS', 0.17, C.navy, 0.08, 0.5, z + s * 0.552, { ry: s > 0 ? 0 : PI, weight: 0.18, depth: 0.006 });
        text(B, '40 ADULT · 10 CHILD', 0.06, C.navy, 0.08, 0.34, z + s * 0.552, { ry: s > 0 ? 0 : PI, weight: 0.2, depth: 0.004 });
      }
      // 两端的救生衣图示（白底橙色救生衣）
      for (const s of [-1, 1]) {
        B.push(s * 1.203, 0.55, 0, s * HP);
        B.box('paint', C.white, 0.8, 0.5, 0.006, 0, 0, 0.003, { r: 0.01 });
        for (const side of [-1, 1]) B.box('paint', '#e07a3a', 0.16, 0.34, 0.006, side * 0.11, -0.02, 0.008, { r: 0.04 });
        B.box('paint', '#e07a3a', 0.12, 0.1, 0.006, 0, 0.14, 0.008, { r: 0.03 });
        B.box('paint', C.white, 0.05, 0.08, 0.006, 0, 0.1, 0.011, { r: 0.01 });
        B.box('paint', C.navy, 0.3, 0.02, 0.006, 0, -0.08, 0.011, { r: 0.004 });
        B.pop();
      }
      B.col(-1.25, 0, -1.25, 1.25, 1.1, 1.25);
      B.blob(3.0, 3.0);
    },
  };

  // 当前标架原点处的定制尺寸木托盘（甲板板沿 X）。
  function palletXZ(B, L, W) {
    const nb = Math.max(3, Math.round(W / 0.19));
    for (const z of [-W / 2 + 0.05, 0, W / 2 - 0.05]) B.box('wood', shade(C.teak, B.r(0.95, 1.05)), L, 0.09, 0.1, 0, 0.065, z, { r: 0.012 });
    for (const z of [-W / 2 + 0.05, 0, W / 2 - 0.05]) B.box('wood', shade(C.teakDk, B.r(0.95, 1.05)), L, 0.02, 0.1, 0, 0.01, z, { r: 0.005 });
    for (let i = 0; i < nb; i++) B.box('wood', shade('#d2b082', B.r(0.9, 1.05)), 0.12, 0.022, W, -L / 2 + 0.06 + (i / (nb - 1)) * (L - 0.12), 0.121, 0, { r: 0.006 });
  }
  D.ferry_cargo = {
    desc: 'Deck cargo on the ferry car deck (cover, stepped collider 2 × 2 × 0.9 / 1.4): a galvanised mesh stillage of spare fenders, buoys and rope on one pallet, a strapped stack of KRAKEN LINES cartons on the other, ratchet straps to deck rings, a sack truck.',
    params: {}, variants: 1, mount: 'ground',
    build(B) {
      // 低半侧（+X）：托盘 + 捆扎到 0.9 m 的纸箱
      B.push(0.5, 0, 0); palletXZ(B, 0.98, 1.98); B.pop();
      for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) {
        const y = 0.145 + i * 0.37, z = -0.64 + j * 0.64;
        B.box('paint', shade('#c8a177', B.r(0.9, 1.04)), 0.9, 0.36, 0.62, 0.5, y + 0.18, z, { r: 0.015 });
        B.box('paint', '#e7dcc4', 0.9, 0.004, 0.08, 0.5, y + 0.362, z, { r: 0.001 });                  // 胶带
        B.decal('stencil', 0.4, 0.2, 0.95 + 0.002, y + 0.2, z, { ry: HP, tint: C.navy });
      }
      for (const z of [-0.35, 0.35]) {                                                                // 棘轮绑带
        B.box('paint', '#e0a33a', 0.92, 0.012, 0.05, 0.5, 0.892, z, { r: 0.003 });
        for (const s of [-1, 1]) B.box('paint', '#e0a33a', 0.012, 0.86, 0.05, 0.5 + s * 0.456, 0.46, z, { r: 0.003 });
        B.box('metal', C.steel, 0.1, 0.06, 0.06, 0.956, 0.62, z, { r: 0.015 });
      }
      // 高半侧（-X）：高 1.4 m 的镀锌周转笼，内装船用备件
      B.push(-0.5, 0, 0); palletXZ(B, 0.98, 1.98); B.pop();
      const x0 = -0.98, x1 = -0.02, y0 = 0.145, y1 = 1.4, z0 = -0.98, z1 = 0.98;
      for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) B.box('metal', C.galv, 0.045, y1 - y0, 0.045, x, (y0 + y1) / 2, z, { r: 0.01 });
      for (const y of [y0 + 0.02, y1 - 0.02]) {
        for (const z of [z0, z1]) B.box('metal', C.galv, x1 - x0, 0.04, 0.04, (x0 + x1) / 2, y, z, { r: 0.008 });
        for (const x of [x0, x1]) B.box('metal', C.galv, 0.04, 0.04, z1 - z0, x, y, 0, { r: 0.008 });
      }
      const hH = y1 - y0 - 0.06, yM = (y0 + y1) / 2;
      for (const [w, x, z, ry] of [[x1 - x0, (x0 + x1) / 2, z1, 0], [x1 - x0, (x0 + x1) / 2, z0, 0], [z1 - z0, x0, 0, HP], [z1 - z0, x1, 0, HP]]) B.add('fence', cached('pl|' + w.toFixed(2) + '|' + hH.toFixed(2), () => new THREE.PlaneGeometry(w - 0.05, hH)), C.galv, x, yM, z, { ry, uvs: [(w - 0.05) / 0.09, hH / 0.09] });
      B.add('fence', cached('pl|cagetop', () => new THREE.PlaneGeometry(x1 - x0 - 0.05, z1 - z0 - 0.05)), C.galv, (x0 + x1) / 2, y1, 0, { rx: -HP, uvs: [10, 20] });
      // 内容：黑色圆柱护舷、珊瑚色系泊浮标、绳卷
      for (let k = 0; k < 3; k++) B.lathe('rubber', C.black, [[0, -0.42], [0.1, -0.41], [0.16, -0.34], [0.17, -0.2], [0.17, 0.2], [0.16, 0.34], [0.1, 0.41], [0, 0.42]], -0.72 + (k % 2) * 0.22, 0.34 + k * 0.33, -0.3 + k * 0.28, { rx: HP, rz: 0.1 * k, seg: 12 });
      B.sph('gloss', C.coral, 0.3, -0.45, 0.47, 0.5, { ws: 16, hs: 10 });
      B.cyl('gloss', C.white, 0.302, 0.08, -0.45, 0.47, 0.5, { seg: 16, open: true });
      for (let k = 0; k < 3; k++) B.tor('rubber', shade(C.rope, 0.95 + k * 0.03), 0.25 - k * 0.012, 0.03, -0.5, 0.2 + k * 0.055, -0.55, { rx: HP, rs: 5, ts: 18 });
      B.box('paint', C.white, 0.5, 0.18, 0.006, -0.5, 1.2, z1 + 0.03, { r: 0.01 });
      text(B, 'SPARES', 0.09, C.navy, -0.5, 1.155, z1 + 0.034, { weight: 0.2, depth: 0.004 });
      // 靠在笼子上的手推货车
      B.push(-0.99, 0, -0.55, 0, 0, 0.12);
      for (const s of [-1, 1]) B.cyl('metal', C.red, 0.018, 1.2, -0.05, 0.62, s * 0.18, { seg: 8 });
      B.box('metal', C.steelDk, 0.28, 0.02, 0.4, 0.06, 0.05, 0, { r: 0.006 });
      for (const s of [-1, 1]) B.cyl('rubber', C.black, 0.1, 0.06, -0.12, 0.1, s * 0.22, { rx: HP, seg: 14, bevel: 0.02 });
      B.cyl('metal', C.red, 0.018, 0.4, -0.05, 1.22, 0, { rx: HP, seg: 8 });
      B.pop();
      B.col(-1, 0, -1, 1, 0.9, 1);
      B.col(-1, 0.9, -1, 0, 1.4, 1);
      B.blob(2.4, 2.4);
    },
  };


  // ================================================================================================ 坡道装饰
  // 沿坡道边缘的倾斜扶手：栏杆点位于 `ts` 站位（沿 a → b 的 0…1）坡线上方 `h` 处。
  const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  // 渡轮日光甲板楼梯（Alpha：坡线从 (12.6, 1.3) 上升到 (6.5, 3.8)，z -2.9…-0.9；镜像侧装点 Bravo 的楼梯）。
  // 两侧都是敞开的（客舱端墙只接到楼梯顶部），因此两侧都配侧板梁、支撑板和立柱扶手
  // （高出坡线 0.95 m，位于行走宽度外侧 7 cm）；扶手延伸成日光甲板上的平台段，在底部下折到汽车甲板。
  // 踏步上及其上方没有任何东西。
  D.ferry_stair = {
    desc: 'Ferry sun-deck stair dressing (place at the origin; mirrored): steel cheek stringers with flanges + support flats on both side faces, stanchion handrails with mid rails following the slope, landing stubs on the sun deck, foot returns. Non-colliding.',
    params: {}, variants: 1, mount: 'ground',
    build(B) {
      B.aoBase = null;
      const lo = [12.6, 1.3], hi = [6.5, 3.8], L = Math.hypot(hi[0] - lo[0], hi[1] - lo[1]);
      const dx = (hi[0] - lo[0]) / L, dy = (hi[1] - lo[1]) / L, nx = dy, ny = -dx;          // 上坡方向 + 上法线 (0.379, 0.925)
      const ang = Math.atan2(dy, dx) - PI;                                  // 盒体 rz 使 +X 沿下坡方向
      const strC = shade('#6d7f95', 0.78), railC = C.galv;
      const at = (s) => [lo[0] + dx * s, lo[1] + dy * s];                  // 坡边线上的点，s 从底部起算
      for (const [ze, out] of [[-2.9, -1], [-0.9, 1]]) {
        const zS = ze + out * 0.03, zR = ze + out * 0.07;
        // 侧板梁：紧贴踏步边缘下方的槽钢带 + 下法兰，螺栓连接的支撑板一直下到甲板
        const mid = at(L / 2), off = 0.2;
        B.box('metal', strC, L + 0.3, 0.3, 0.06, mid[0] - nx * off + dx * -0.15, mid[1] - ny * off + dy * -0.15, zS, { rz: ang, r: 0.015 });
        B.box('metal', shade(strC, 0.85), L + 0.3, 0.04, 0.1, mid[0] - nx * 0.37 + dx * -0.15, mid[1] - ny * 0.37 + dy * -0.15, ze + out * 0.05, { rz: ang, r: 0.01 });
        noShadow(B, () => {
          for (let s = 0.9; s < L - 0.3; s += 1.05) {
            const p = at(s), top = p[1] - 0.4, h = top - DECK;
            if (h > 0.12) bx(B, 'metal', strC, 0.07, h, 0.04, p[0] + 0.14, DECK + h / 2, ze + out * 0.02);
            for (const q of [-0.07, 0.07]) cy(B, 'metal', '#50555c', 0.014, 0.016, p[0] + q * dx - nx * 0.08, p[1] + q * dy - ny * 0.08, ze + out * 0.064, { rx: HP });
          }
        });
        // 立柱（竖直，螺栓固定到侧板梁）+ 斜顶栏 + 中栏
        const stations = [0.45, 2.0, 3.55, 5.1, L - 0.25];
        const tops = [];
        for (const s of stations) {
          const p = at(s);
          post(B, 'metal', railC, 0.022, 1.2, p[0], p[1] + 0.35, zR, { seg: 8 });
          bx(B, 'metal', shade(railC, 0.8), 0.07, 0.12, 0.05, p[0], p[1] - 0.15, ze + out * 0.045);
          tops.push([p[0], p[1] + 0.95, zR]);
        }
        const foot = at(0), head = at(L);
        const zL = out < 0 ? ze + 0.03 : zR;                                 // 走廊侧：平台段留在日光甲板上
        const rail = [[foot[0] + 0.45, DECK + 0.02, zR], [foot[0] + 0.45, DECK + 0.6, zR], [foot[0] + 0.2, foot[1] + 0.92, zR], ...tops,
          [head[0] - 0.05, head[1] + 0.95, zR], [head[0] - 0.3, head[1] + 0.95, zL], [head[0] - 0.42, head[1] + 0.95, zL], [head[0] - 0.55, head[1] + 0.82, zL], [head[0] - 0.55, head[1] + 0.03, zL]];
        B.tube('metal', railC, rail.map((q) => P3(...q)), 0.025, { radial: 8 });
        B.tube('metal', railC, [P3(foot[0] + 0.3, foot[1] + 0.5 - 0.05, zR), ...stations.map((sv) => { const q = at(sv); return P3(q[0], q[1] + 0.5, zR); }), P3(head[0] - 0.2, head[1] + 0.5, zR), P3(head[0] - 0.55, head[1] + 0.5, zL)], 0.016, { radial: 6 });
        B.cyl('metal', shade(railC, 0.8), 0.045, 0.02, head[0] - 0.55, head[1] + 0.01, zL, { seg: 8 });   // 日光甲板上的平台底脚
        B.cyl('metal', shade(railC, 0.8), 0.045, 0.02, foot[0] + 0.45, DECK + 0.01, zR, { seg: 8 });       // 汽车甲板上的底脚
      }
    },
  };

  // 拖船坡道（Alpha：x 16.4…18.6，坡线从 z -7.6（y 0）上升到 z -13 处的船艉（y 2.6）；镜像侧装点 Bravo 的坡道）。
  // 脚手架钢管护栏，立柱设在两侧边缘外侧不远处（场地上的垫板 + 底板），
  // 顶栏高出坡面 0.95 m、中栏 0.5 m，脚手板挡脚板、扣件；
  // 东侧护栏在其横杆高度绑扎到码头工具集的脚手架塔（立柱 x 19.05，z -12.87 / -11.85），
  // 西侧护栏接到拖船甲板的护栏端部。2.2 m 的行走宽度上方没有任何东西。
  D.tug_ramp_rails = {
    desc: 'Scaffold-style guardrails for the tug ramp (place at the origin; mirrored): galvanised standards on sole boards, sloped top + mid rails, timber toe boards, couplers, ties into the adjacent scaffold tower and the tug deck rail. Non-colliding.',
    params: {}, variants: 1, mount: 'ground',
    build(B) {
      B.aoBase = 0;
      const z0 = -7.6, z1 = -13.0, H = 2.6, ySl = (z) => H * (z0 - z) / (z0 - z1);
      const tube = '#c3cad0', cpl = '#8f979e', board = '#b89568';
      const standards = [-7.95, -9.6, -11.25, -12.87];
      const eastStd = [-7.95, -9.6, -11.85, -12.87];                         // 东侧立柱与塔架立柱对齐
      for (const [xe, out, zs] of [[16.4, -1, standards], [18.6, 1, eastStd]]) {
        const xs = xe + out * 0.1, xt = xe + out * 0.045;
        for (const z of zs) {
          const top = ySl(z) + 0.95;
          post(B, 'metal', tube, 0.024, top + 0.05, xs, (top + 0.05) / 2, z, { seg: 8 });
          bx(B, 'metal', cpl, 0.15, 0.012, 0.15, xs, 0.006, z);                                               // 底板
          bx(B, 'wood', shade(board, 0.8), 0.24, 0.035, 0.4, xs, 0.0, z);                                   // 垫板
          noShadow(B, () => { for (const yy of [ySl(z) + 0.5, top]) bx(B, 'metal', cpl, 0.07, 0.06, 0.07, xs, yy, z); });
        }
        // 沿坡面的顶栏 + 中栏（略微悬出端部立柱），立放的挡脚板
        const za = zs[0] + 0.25, zb = zs[zs.length - 1] - 0.06;
        for (const h of [0.95, 0.5]) B.tube('metal', tube, [P3(xs, ySl(za) + h, za), P3(xs, ySl(zb) + h, zb)], 0.024, { radial: 8 });
        const zt0 = z0 - 0.1, zt1 = z1 + 0.08, Lt = Math.hypot(zt0 - zt1, ySl(zt1) - ySl(zt0)), angT = Math.atan2(ySl(zt1) - ySl(zt0), zt0 - zt1);
        B.box('wood', board, 0.035, 0.15, Lt, xt, (ySl(zt0) + ySl(zt1)) / 2 + 0.075, (zt0 + zt1) / 2, { rx: angT, r: 0.008 });
        noShadow(B, () => { for (const z of zs) bx(B, 'metal', cpl, 0.03, 0.06, 0.05, xt + out * 0.03, ySl(z) + 0.09, z); });  // 挡脚板夹具
      }
      // 连接：东侧护栏在其横杆高度接入脚手架塔的西侧立柱；西侧护栏夹固到拖船护栏端部
      for (const [z, ys] of [[-12.87, [2.3, 3.18]], [-11.85, [2.3]]]) for (const y of ys) {
        B.tube('metal', tube, [P3(18.7, y, z), P3(19.05, y, z)], 0.024, { radial: 6 });
        noShadow(B, () => { bx(B, 'metal', cpl, 0.07, 0.07, 0.07, 18.7, y, z); bx(B, 'metal', cpl, 0.07, 0.07, 0.07, 19.03, y, z); });
      }
      B.tube('metal', tube, [P3(16.3, 2.85, -12.87), P3(16.21, 2.85, -13.06)], 0.02, { radial: 6 });
      noShadow(B, () => bx(B, 'metal', cpl, 0.07, 0.07, 0.07, 16.3, 2.85, -12.87));
    },
  };

  // ================================================================================================ 小艇库
  // 参数化放样船体，水线在 y = 0，船艉在 z = -L/2，船艏在 +L/2。spec：L、B（船宽）、T（水线以下
  // 舟体深度）、F0/F1（艉/艏干舷）、tr（艉板宽度比例；0 = 尖艉）、rake（舷弧处船艏外伸）、
  // chine（0 圆舭……1 硬舭）、flare。返回 { geo, sheer(t) → [hb, top, z],
  // at(t, s, side), yAt(t, y) → s, band(y0, y1, color) → 带状几何体, deck(color, camber) → 几何体 }。
  function makeHull(sp) {
    const { L, B: Bm, T, F0, F1, tr = 0.7, rake = 0.3, chine = 0, flare = 0.06, NS = 20, NP = 7, sternRake = 0.1, keelRise = 0.6 } = sp;
    const hb = (t) => {
      if (t < 0.46) { const u = t / 0.46; return (Bm / 2) * (tr + (1 - tr) * Math.pow(Math.sin(u * HP), 0.6)); }
      const u = (t - 0.46) / 0.54; return (Bm / 2) * Math.pow(Math.max(0, Math.cos(u * HP)), 0.85);
    };
    const top = (t) => F0 + (F1 - F0) * Math.pow(t, 1.7);
    const bot = (t) => -T * (1 - keelRise * Math.pow(Math.max(0, (t - 0.55) / 0.45), 1.6)) * (1 - 0.25 * Math.pow(Math.max(0, 0.12 - t) / 0.12, 1.5));
    const zOf = (t, v) => { // v：0 在龙骨处……1 在舷弧处；艏艉随高度后倾
      const z = -L / 2 + t * L;
      return z + rake * Math.pow(Math.max(0, (t - 0.8) / 0.2), 1.5) * v * v - sternRake * Math.pow(Math.max(0, (0.06 - t) / 0.06), 1) * v;
    };
    const at = (t, s, side) => {
      const b = hb(t), y0 = bot(t), y1 = top(t);
      const round = 1 - Math.cos(s * HP), g = Math.pow(Math.sin(s * HP), 0.55);
      const hard = s < 0.55 ? (s / 0.55) * 0.92 : 0.92 + (s - 0.55) / 0.45 * 0.08;
      const hardY = s < 0.55 ? (s / 0.55) * 0.18 : 0.18 + (s - 0.55) / 0.45 * 0.82;
      const gx = g * (1 - chine) + hard * chine, gy = round * (1 - chine) + hardY * chine;
      const x = side * b * gx * (1 + flare * Math.max(0, s - 0.6) / 0.4);
      const y = y0 + (y1 - y0) * gy;
      return [x, y, zOf(t, gy)];
    };
    const yAt = (t, y) => { // 截面达到高度 y 处的 s（对单调的 gy 做二分）
      let a = 0, b = 1;
      for (let k = 0; k < 24; k++) { const m = (a + b) / 2; if (at(t, m, 1)[1] < y) a = m; else b = m; }
      return (a + b) / 2;
    };
    const geo = () => {
      const mb = new MB(), rows = [];
      for (let i = 0; i <= NS; i++) {
        const t = i / NS, row = [];
        for (let j = -NP; j <= NP; j++) row.push(at(Math.min(t, 0.9995), Math.abs(j) / NP, j < 0 ? -1 : 1));
        rows.push(row);
      }
      gridSurface(mb, rows, (i, j) => { const t = i / NS; return [0, (bot(t) + top(t)) / 2, rows[i][j][2]]; }, null);
      // 艉板（平面，后倾）
      if (tr > 0.05) { const st = rows[0]; polyFan(mb, st.map((p) => [p[0], p[1], p[2]]), [0, 0, -1], null); }
      return mb.geo();
    };
    const band = (Y0, Y1, off = 0.004) => {
      const mb = new MB(), rows = [];
      const tmax = 0.995, fy = (Y, t) => (typeof Y === 'function' ? Y(t) : Y);
      const y0 = fy(Y0, 0.5), y1 = fy(Y1, 0.5);
      for (let i = 0; i <= NS * 2; i++) {
        const t = Math.min(tmax, i / (NS * 2)), a0 = fy(Y0, t), a1 = fy(Y1, t); if (bot(t) > a0 - 0.001 || top(t) < a1) continue;
        const row = [];
        for (const side of [-1, 1]) {
          const pa = at(t, yAt(t, a0), side), pb = at(t, yAt(t, a1), side);
          row.push([pa[0] + side * off, pa[1], pa[2]], [pb[0] + side * off, pb[1], pb[2]]);
        }
        rows.push(row);
      }
      for (const side of [0, 1]) {
        const strip = rows.map((r) => [r[side * 2], r[side * 2 + 1]]);
        if (strip.length > 1) gridSurface(mb, strip, (i) => [0, (y0 + y1) / 2, strip[i][0][2]], null);
      }
      // 横跨艉板
      if (tr > 0.05 && rows.length) { const r = rows[0]; gridSurface(mb, [[r[0], r[1]], [r[2], r[3]]].map((q) => q.map((p) => [p[0], p[1], p[2] - off])), () => [0, (y0 + y1) / 2, r[0][2] + 1], null); }
      return mb.geo();
    };
    const deck = (camber = 0.04, inset = 0.0) => {
      const mb = new MB(), rows = [];
      for (let i = 0; i <= NS; i++) {
        const t = Math.min(0.998, i / NS), l = at(t, 1, -1), r = at(t, 1, 1), row = [];
        for (let k = 0; k <= 4; k++) { const u = k / 4, x = l[0] + (r[0] - l[0]) * u; row.push([x * (1 - inset), l[1] - 0.012 + camber * Math.sin(u * PI) * Math.min(1, hb(t) * 4), l[2]]); }
        rows.push(row);
      }
      gridSurface(mb, rows, (i, j) => [rows[i][j][0], rows[i][j][1] - 1, rows[i][j][2]], null);
      return mb.geo();
    };
    const sheer = (t) => { const p = at(t, 1, 1); return [p[0], p[1], p[2]]; };
    return { geo, band, deck, sheer, at, yAt, hb, top, bot, spec: sp };
  }
  function hullOf(key, spec) { return cached('hull|' + key, () => { const h = makeHull(spec); return { h, body: h.geo(), deckGeo: h.deck(spec.camber ?? 0.05) }; }); }

  // 海上皮划艇（两端尖），沿局部 Z 轴放置于 (x, y, z)：船体 + 甲板、座舱围板、弹力绳、抓握把手。
  const kayakTop = (L, H, z) => { const t = z / L + 0.5, sn = Math.max(0, Math.sin(t * PI)); return H * (0.55 + 0.45 * Math.pow(sn, 0.45)) + 0.05 * Math.pow(Math.abs(t - 0.5) * 2, 3); };
  function kayakGeo(L, W, H) {
    return cached(['kayak', L, W, H].join('|'), () => {
      const mb = new MB(), NS = 16, NP = 6, rows = [];
      for (let i = 0; i <= NS; i++) {
        const t = i / NS, sw = Math.pow(Math.sin(t * PI), 0.62), z = (t - 0.5) * L;
        const w = Math.max(0.004, (W / 2) * sw), hTop = kayakTop(L, H, z), hBot = H * 0.45 * Math.pow(Math.sin(t * PI), 0.5);
        const row = [];
        for (let j = 0; j < NP * 2; j++) { const a = (j / (NP * 2)) * TAU; const c = Math.cos(a), sn = Math.sin(a); row.push([w * c, sn > 0 ? sn * hTop : sn * hBot, z]); }
        rows.push(row);
      }
      gridSurface(mb, rows, (i) => [0, 0.02, rows[i][0][2]], null, true);
      return mb.geo();
    });
  }
  function kayakMesh(B, x, y, z, L, W, H, c, ry = 0) {
    B.push(x, y, z, ry);
    B.add('gloss', kayakGeo(L, W, H), c, 0, 0, 0, {});
    const cz = -0.12, dy = kayakTop(L, H, cz);
    B.cyl('gloss', C.black, W * 0.3, 0.03, 0, dy - 0.005, cz, { sz: 1.9, seg: 16 });                  // 座舱槽
    B.tor('gloss', shade(c, 0.7), W * 0.31, 0.02, 0, dy + 0.012, cz, { rx: HP, sy: 1.9, rs: 5, ts: 20 });
    for (const zz of [0.62, 0.9, -0.8]) B.box('rubber', C.black, W * 0.5 * Math.pow(Math.sin((zz / L + 0.5) * PI), 0.62), 0.012, 0.014, 0, kayakTop(L, H, zz) + 0.004, zz, { r: 0.004 });
    B.box('gloss', C.black, 0.018, 0.012, 0.9, 0, kayakTop(L, H, 0.95) + 0.006, 0.95, { r: 0.004 });   // 甲板线
    for (const zz of [L / 2 - 0.08, -L / 2 + 0.08]) B.tor('rubber', C.black, 0.035, 0.008, 0, kayakTop(L, H, zz) - 0.04, zz, { rs: 3, ts: 8 });
    B.pop();
  }


  // ------------------------------------------------------------------------------------------------ 舷外机
  // 挂在当前标架原点艉板上的舷外机（艉板面在 z = 0，机身朝 -Z 向后），上翻 `tilt` 角度。
  function outboard(B, c = '#2b2e34', tilt = 0, s = 1) {
    B.push(0, 0, -0.06 * s, 0, -tilt);
    B.box('metal', C.steelDk, 0.12 * s, 0.22 * s, 0.1 * s, 0, 0.02 * s, 0.04 * s, { r: 0.02 });                 // 夹紧支架
    B.box('gloss', c, 0.34 * s, 0.36 * s, 0.5 * s, 0, 0.26 * s, -0.2 * s, { round: true, r: 0.1 * s });          // 发动机罩
    B.box('gloss', shade(c, 1.4), 0.345 * s, 0.03 * s, 0.505 * s, 0, 0.14 * s, -0.2 * s, { r: 0.01 });
    B.box('gloss', c, 0.16 * s, 0.62 * s, 0.2 * s, 0, -0.26 * s, -0.16 * s, { round: true, r: 0.05 * s });      // 中段 + 机腿
    B.box('gloss', c, 0.36 * s, 0.03 * s, 0.34 * s, 0, -0.5 * s, -0.2 * s, { r: 0.01 });                         // 防空化板
    B.box('gloss', c, 0.1 * s, 0.14 * s, 0.26 * s, 0, -0.6 * s, -0.16 * s, { round: true, r: 0.04 * s });       // 齿轮箱
    for (let k = 0; k < 3; k++) bx(B, 'metal', C.steel, 0.02 * s, 0.14 * s, 0.05 * s, 0, -0.6 * s, -0.3 * s, { rz: k * TAU / 3 + 0.3 });
    B.pop();
  }

  // ------------------------------------------------------------------------------------------------ 码头浮桥
  // 沿局部 +X 的浮动浮桥（从 x = 0 到 L），宽度 W，甲板高出海面 `dy`：分单元的木条铺板带接缝板，
  // 木质檐板 + 防擦条，水线处的黑色浮筒，系缆桩，可选的服务柱。
  const SEA = -1.6;
  function pontoonRun(B, L, W, o = {}) {
    const dy = o.dy ?? 0.45, top = SEA + dy, unit = o.unit ?? 4.4, n = Math.max(1, Math.round(L / unit)), u = L / n;
    const wood = o.wood ?? '#b99670';
    for (let k = 0; k < n; k++) {
      const x0 = k * u, xm = x0 + u / 2;
      const nb = Math.max(3, Math.round(W / 0.4));
      for (let b = 0; b < nb; b++) bx(B, 'wood', shade(wood, 0.9 + ((k * 3 + b * 7) % 5) * 0.035), u - 0.03, 0.05, W / nb - 0.02, xm, top - 0.025, -W / 2 + (b + 0.5) * (W / nb));
      bx(B, 'metal', C.galv, 0.12, 0.012, W - 0.1, x0 + (k ? 0 : 0.06), top + 0.001, 0);                   // 接缝板
      for (const zs of [-1, 1]) {
        bx(B, 'wood', shade(wood, 0.75), u, 0.24, 0.07, xm, top - 0.14, zs * (W / 2 + 0.035));              // 饰板
        bx(B, 'rubber', C.rubber, u - 0.1, 0.06, 0.05, xm, top - 0.2, zs * (W / 2 + 0.09));                  // 防擦条
        bx(B, 'rubber', '#23262b', u - 0.3, 0.4, 0.5, xm, SEA - 0.05, zs * (W / 2 - 0.3));                 // 浮筒
      }
      if (o.cleats !== false && k % 2 === 0) for (const zs of (o.cleatSides || [-1, 1])) {
        const cx = xm, cz = zs * (W / 2 - 0.12);
        bx(B, 'metal', C.galv, 0.12, 0.07, 0.05, cx, top + 0.035, cz);
        bx(B, 'metal', C.galv, 0.3, 0.03, 0.05, cx, top + 0.075, cz);
      }
    }
  }
  // 带锥形帽和浮桥抱箍的钢导桩（位于 x, z；抱箍环绕浮桥边缘）。
  function guidePile(B, x, z, h = 3.2, r = 0.16) {
    B.cyl('metal', '#6f7479', r, h + 1.0, x, SEA + (h + 1.0) / 2 - 1.0, z, { seg: 10 });
    B.lathe('gloss', C.white, [[0, 0], [r + 0.03, 0], [r + 0.03, 0.06], [0.03, 0.32], [0, 0.33]], x, SEA + h, z, { seg: 10 });
    B.cyl('paint', '#2d3a2f', r + 0.004, 0.5, x, SEA + 0.1, z, { seg: 10, open: true });                    // 水草线
    B.tor('metal', C.galv, r + 0.07, 0.025, x, SEA + 0.6, z, { rx: HP, rs: 4, ts: 12 });
  }

  // 挡浪罩：在拱形截面间放样的帆布罩（前部低斜 → 后部全高敞开），底部在 y 0，
  // 前部在 z = 0 并向后（-Z）延伸。返回 { canvas, frame } 几何体。
  function dodgerGeo(w, h, d) {
    return cached(['dodger', w, h, d].join('|'), () => {
      const mb = new MB(), rows = [], st = [[0, 0.22, 0.86], [0.25, 0.78, 0.96], [0.6, 1.0, 1.0], [1.0, 1.0, 1.0]];
      for (const [f, hk, wk] of st) {
        const row = [];
        for (let j = 0; j <= 10; j++) { const a = (j / 10) * PI, c = Math.cos(a), sn = Math.sin(a); row.push([c * (w / 2) * wk, Math.pow(sn, 0.55) * h * hk + (1 - sn) * 0.0, -f * d]); }
        rows.push(row);
      }
      gridSurface(mb, rows, (i2, j) => [0, 0, rows[i2][j][2]], null);
      const g = mb.geo();
      const fr = []; for (let j = 0; j <= 10; j++) { const a = (j / 10) * PI; fr.push(P3(Math.cos(a) * (w / 2 + 0.01), Math.pow(Math.sin(a), 0.55) * h + 0.012, -d + 0.02)); }
      return { canvas: g, frame: fr };
    });
  }

  // ------------------------------------------------------------------------------------------------ 帆船
  // 桅顶巡航帆船，水线位于道具的 y（把 pos 的 y 放在海面 -1.6），船艏朝向局部 +Z。
  function sailboat(B, o) {
    const L = o.length ?? 10, Bm = L * 0.32, pick = (a) => a[Math.floor(B.r(0, a.length - 0.001))];
    const hullC = o.color ?? pick(['#f4f1ea', '#f4f1ea', '#f1eee6', '#2f3a57', '#e8e2d2', '#35574f', '#7a2f35']);
    const dark = col(hullC).getHSL({}).l < 0.4;
    const acc = o.accent ?? pick([C.navy, C.teal, '#8a2f35', '#3b5f8a', '#b98f2f', '#4d6e8e']);
    const spec = { L, B: Bm, T: 0.55, F0: 0.72 + L * 0.018, F1: 0.95 + L * 0.03, tr: 0.64, rake: L * 0.055, chine: 0, flare: 0.04, sternRake: -0.2, keelRise: 0.75, NS: 18, NP: 6 };
    const { h, body, deckGeo } = hullOf('sail' + L.toFixed(1), spec);
    const zt = (t) => -L / 2 + t * L;
    B.add('gloss', body, hullC, 0, 0, 0, {});
    B.add('paint', cached('sailAF' + L.toFixed(1), () => h.band(-0.2, 0.0)), dark ? '#1c2130' : '#2a3350', 0, 0, 0, {});
    B.add('paint', cached('sailBT' + L.toFixed(1), () => h.band(0.0, 0.07)), dark ? C.white : acc, 0, 0, 0, {});
    B.add('paint', cached('sailCV' + L.toFixed(1), () => h.band((t) => h.top(t) - 0.17, (t) => h.top(t) - 0.13)), dark ? '#c9a24a' : acc, 0, 0, 0, {});
    B.add('paint', deckGeo, '#e9e4d8', 0, 0, 0, {});
    // 沿舷弧的柚木趾栏
    for (const sd of [-1, 1]) { const tp = []; for (let k = 1; k < 10; k++) { const t = k / 10, p = h.at(t * 0.985, 1, sd); tp.push(P3(p[0] * 0.985, p[1] + 0.02, p[2])); } B.tube('wood', C.teak, tp, 0.028, { radial: 4 }); }
    // 带舷窗、舱口和抓杆的舱顶
    const t0 = 0.34, t1 = 0.64, zc = (zt(t0) + zt(t1)) / 2, len = zt(t1) - zt(t0), wC = h.hb(0.5) * 1.18, yC = h.top(0.5) + 0.2;
    B.box('gloss', '#f1eee6', wC, 0.42, len, 0, yC, zc, { round: true, r: 0.14 });
    for (const sd of [-1, 1]) { bx(B, 'gloss', C.glass, 0.01, 0.1, len * 0.28, sd * wC / 2, yC + 0.02, zc + len * 0.18); bx(B, 'gloss', C.glass, 0.01, 0.1, len * 0.22, sd * wC / 2, yC + 0.02, zc - len * 0.2); }
    bx(B, 'gloss', C.glass, wC * 0.4, 0.01, 0.5, 0, yC + 0.212, zc + len * 0.25);
    for (const sd of [-1, 1]) B.tube('wood', C.teak, [P3(sd * wC * 0.34, yC + 0.21, zc - len * 0.35), P3(sd * wC * 0.34, yC + 0.27, zc - len * 0.3), P3(sd * wC * 0.34, yC + 0.27, zc + len * 0.3), P3(sd * wC * 0.34, yC + 0.21, zc + len * 0.35)], 0.016, { radial: 4 });
    // 驾驶舱围板、驾驶舱地板、舵轮或舵柄，以及升降口上方的挡浪罩
    const tc0 = 0.07, tc1 = 0.33, zcc = (zt(tc0) + zt(tc1)) / 2, lc = zt(tc1) - zt(tc0), wc = h.hb(0.2) * 1.2, yT = h.top(0.2);
    for (const sd of [-1, 1]) B.box('gloss', '#f1eee6', 0.08, 0.26, lc, sd * wc / 2, yT + 0.1, zcc, { r: 0.03 });
    bx(B, 'wood', C.teakDk, wc - 0.1, 0.02, lc - 0.1, 0, yT + 0.001, zcc);
    if (L >= 9.5) {
      const wz = zt(0.12);
      cy(B, 'metal', C.galv, 0.05, 0.6, 0, yT + 0.3, wz, { seg: 8 });
      B.tor('metal', C.galv, 0.34, 0.018, 0, yT + 0.72, wz - 0.06, { rx: -0.25, rs: 4, ts: 18 });
      for (let k = 0; k < 3; k++) bx(B, 'metal', C.galv, 0.012, 0.66, 0.012, 0, yT + 0.72, wz - 0.06, { rx: -0.25, rz: k * PI / 3 });
    } else B.tube('wood', C.teak, [P3(0, yT + 0.3, zt(0.02)), P3(0, yT + 0.4, zt(0.18))], 0.03, { radial: 5 });
    const dg = dodgerGeo(wC * 0.92, 0.62, 0.8), dy0 = yC + 0.2, dz0 = zt(t0) + 0.1;
    B.add('foliage', dg.canvas, acc, 0, dy0, dz0, {});
    B.tube('metal', C.galv, dg.frame.map((q) => P3(q[0], q[1] + dy0, q[2] + dz0)), 0.014, { radial: 4 });
    B.push(0, dy0 + 0.24, dz0 - 0.1, 0, -0.95); bx(B, 'gloss', C.glass, wC * 0.62, 0.3, 0.012, 0, 0, 0.004); B.pop();
    for (const sd of [-1, 1]) { B.push(sd * wC * 0.4, dy0 + 0.36, dz0 - 0.42, sd * 0.2); bx(B, 'gloss', C.glass, 0.012, 0.18, 0.34, 0, 0, 0); B.pop(); }
    // 桅杆、撑臂、桅顶组件
    const tm = 0.6, zm = zt(tm), y0 = yC + 0.21, Hm = L * 1.22 + 1.0, sp1 = h.hb(0.5) * 0.92, sp2 = h.hb(0.5) * 0.6;
    B.lathe('metal', '#d6dbe0', [[0, y0], [0.075, y0], [0.07, y0 + Hm * 0.55], [0.05, y0 + Hm], [0, y0 + Hm + 0.02]], 0, 0, zm, { seg: 8 });
    for (const [f, sp] of [[0.4, sp1], [0.72, sp2]]) bx(B, 'metal', '#d6dbe0', 2 * sp, 0.035, 0.07, 0, y0 + Hm * f, zm, { rz: 0 });
    cy(B, 'metal', C.black, 0.008, 1.0, 0.06, y0 + Hm + 0.5, zm, { seg: 4 });
    bx(B, 'metal', C.black, 0.02, 0.02, 0.4, 0, y0 + Hm + 0.1, zm - 0.1, { rx: 0.3 });                     // 风向标
    cy(B, 'metal', '#e8ecef', 0.09, 0.4, 0, y0 + Hm * 0.55, zm + 0.12, { seg: 6 });                         // 雷达反射器
    B.blink('#fff6e0', 0, y0 + Hm + 0.06, zm, { size: 0.035, rate: 0.1, lo: 1.6, hi: 1.9 });
    // 固定索具（前支索、后支索、经撑臂的侧支索、下侧支索）
    const stem = h.at(0.995, 1, 1), tr0 = h.at(0.004, 1, 1), mh = [0, y0 + Hm * 0.985, zm];
    const rig = (pts, r = 0.013) => B.tube('metal', '#8d949b', pts.map((p) => P3(...p)), r, { radial: 3 });
    rig([mh, [0, stem[1] + 0.08, stem[2] - 0.05]]);
    rig([mh, [0, tr0[1] + 0.2, tr0[2] + 0.05]]);
    for (const sd of [-1, 1]) {
      const cp = [sd * h.hb(tm) * 0.9, h.top(tm) + 0.03, zm - 0.05];
      rig([mh, [sd * sp2, y0 + Hm * 0.72, zm], [sd * sp1, y0 + Hm * 0.4, zm], cp]);
      rig([[0, y0 + Hm * 0.4, zm], [cp[0], cp[1], cp[2] + 0.35]]);
      rig([[0, y0 + Hm * 0.4, zm], [cp[0], cp[1], cp[2] - 0.45]]);
    }
    // 带主帆堆叠罩的帆桁、懒人索、主帆索
    const by = y0 + 1.05, bz0 = zm - 0.1, bz1 = zt(0.1);
    B.tube('metal', '#d6dbe0', [P3(0, by, bz0), P3(0, by + 0.08, bz1)], 0.055, { radial: 6 });
    const nC = 8, cover = [];
    for (let k = 0; k <= nC; k++) { const t = k / nC; cover.push(P3(0, 0.18 * (1 - t * 0.55) + t * 0.08, bz0 - 0.1 + (bz1 + 0.35 - bz0) * t)); }
    B.tube('paint', acc, cover, (t) => 0.2 * (1 - t * 0.45), { radial: 7, y: by, sx: 0.8, sy: 1.25 });
    bx(B, 'paint', shade(acc, 0.7), 0.02, 0.02, (bz0 - bz1) * 0.9, 0, by + 0.43, (bz0 + bz1) / 2 + 0.2);
    for (const sd of [-1, 1]) rig([[0, y0 + Hm * 0.55, zm], [sd * 0.16, by + 0.3, (bz0 + bz1) / 2 + 0.3]], 0.006);
    rig([[0, by, bz1 + 0.35], [0, yT + 0.15, zt(0.03)]], 0.008);
    // 前支索上收卷的热那亚帆（强调色 UV 边条）+ 卷帆鼓
    const fs = [];
    for (let k = 0; k <= 10; k++) { const t = k / 10; fs.push(P3(0, stem[1] + 0.25 + (mh[1] - stem[1] - 0.25) * t * 0.9, stem[2] - 0.05 + (zm - stem[2] + 0.05) * t * 0.9)); }
    B.tube('paint', acc, fs, (t) => 0.018 + 0.075 * Math.pow(Math.sin(PI * Math.min(1, t * 1.05)), 0.7) * (1 - t * 0.6), { radial: 6 });
    cy(B, 'metal', C.galv, 0.07, 0.12, 0, stem[1] + 0.16, stem[2] - 0.05, { seg: 8 });
    // 艏艉栏杆、立柱、安全护栏索
    const pul = (ts, up, closeFwd) => {
      const pts = [];
      for (const sd of [-1, 1]) { const p = h.at(ts, 1, sd); pts.push(P3(p[0] * 0.92, p[1] + up, p[2])); }
      const e = h.at(closeFwd ? 0.998 : 0.02, 1, 1);
      const mid = P3(0, e[1] + up, e[2] + (closeFwd ? -0.12 : 0.1));
      B.tube('metal', C.galv, [pts[0], mid, pts[1]], 0.02, { radial: 5 });
      for (const q of pts) B.tube('metal', C.galv, [q, P3(q[0], q[1] - up + 0.02, q[2])], 0.016, { radial: 4 });
      return pts;
    };
    const bp = pul(0.9, 0.62, true), sp = pul(0.05, 0.66, false);
    for (const sd of [0, 1]) {
      const side = sd ? 1 : -1, tops = [bp[sd]];
      for (const t of [0.72, 0.52, 0.32]) { const p = h.at(t, 1, side); const q = P3(p[0] * 0.94, p[1] + 0.62, p[2]); B.tube('metal', C.galv, [P3(p[0] * 0.94, p[1], p[2]), q], 0.014, { radial: 4 }); tops.push(q); }
      tops.push(sp[sd]);
      B.tube('metal', '#c9ced3', tops, 0.007, { radial: 3 });
    }
    // 朝向相邻指状栈桥一侧的护舷、后支索上的船旗、艉板船名
    const fs0 = o.fenderSide ?? 1;
    for (const t of [0.3, 0.62]) { const p = h.at(t, 1, fs0); B.lathe('gloss', t > 0.5 ? C.white : '#2f3a57', [[0, -0.28], [0.07, -0.26], [0.1, -0.18], [0.1, 0.18], [0.07, 0.26], [0, 0.28]], p[0] * 1.02 + fs0 * 0.1, p[1] - 0.55, p[2], { seg: 8 }); B.tube('rubber', C.white, [P3(p[0] * 0.96, p[1] + 0.3, p[2]), P3(p[0] * 1.02 + fs0 * 0.1, p[1] - 0.26, p[2])], 0.007, { radial: 3 }); }
    const bsp = [0, tr0[1] + 0.2 + (mh[1] - tr0[1]) * 0.12, tr0[2] + 0.05 + (mh[2] - tr0[2]) * 0.12];
    B.flag(bsp[0], bsp[1], bsp[2], { color: o.flag ?? pick(['#2f3a57', '#c8473d', '#3f9f97', '#f2eee6']), s: 1.3, ry: HP });
    if (o.name) { const tp = h.at(0.004, 0.55, 1); text(B, o.name, 0.13, dark ? C.white : C.navy, 0, tp[1] + 0.02, tp[2] - 0.03, { ry: PI, weight: 0.18, depth: 0.004 }); }
  }

  // ------------------------------------------------------------------------------------------------ 机动游艇
  function motorYacht(B, o) {
    const L = o.length ?? 12, Bm = L * 0.34, pick = (a) => a[Math.floor(B.r(0, a.length - 0.001))];
    const hullC = o.color ?? pick(['#f4f1ea', '#f4f1ea', '#1f2a40', '#e9e4d6']), dark = col(hullC).getHSL({}).l < 0.4;
    const acc = o.accent ?? pick(['#2f3a57', '#3f9f97', '#6b7280', '#3b5f8a']);
    const spec = { L, B: Bm, T: 0.6, F0: 1.05 + L * 0.02, F1: 1.45 + L * 0.03, tr: 0.92, rake: L * 0.05, chine: 0.75, flare: 0.12, sternRake: 0.05, keelRise: 0.55, NS: 18, NP: 6 };
    const { h, body, deckGeo } = hullOf('motor' + L.toFixed(1), spec);
    const zt = (t) => -L / 2 + t * L;
    B.add('gloss', body, hullC, 0, 0, 0, {});
    B.add('paint', cached('myAF' + L.toFixed(1), () => h.band(-0.2, 0.0)), '#26314a', 0, 0, 0, {});
    B.add('paint', cached('myBT' + L.toFixed(1), () => h.band(0.0, 0.1)), dark ? C.white : acc, 0, 0, 0, {});
    B.add('paint', cached('myHW' + L.toFixed(1), () => h.band((t) => h.top(t) - 0.62, (t) => h.top(t) - 0.5)), C.glass, 0, 0, 0, {});   // 船体窗
    B.add('paint', deckGeo, '#ece8de', 0, 0, 0, {});
    { const tp = []; for (let k = 1; k < 16; k++) { const t = k / 16, p = h.at(t, 1, 1); tp.push(P3(p[0] * 1.01, p[1] - 0.04, p[2])); } B.tube('metal', C.galv, tp, 0.03, { radial: 4 }); B.tube('metal', C.galv, tp.map((p) => P3(-p[0], p[1], p[2])), 0.03, { radial: 4 }); }
    // 泳台 + 登船梯
    const tr0 = h.at(0.003, 1, 1);
    bx(B, 'wood', C.teak, h.hb(0) * 2 - 0.1, 0.06, 0.9, 0, 0.32, tr0[2] - 0.45);
    for (const sd of [-1, 1]) cy(B, 'metal', C.galv, 0.015, 0.5, sd * 0.2, 0.1, tr0[2] - 0.86, { seg: 5 });
    // 沙龙舱室（深色窗带、后倾前脸）、飞桥 + 操舵位、遮阳篷、雷达拱架
    const ts0 = 0.14, ts1 = 0.64, zs = (zt(ts0) + zt(ts1)) / 2, ls = zt(ts1) - zt(ts0), ws = h.hb(0.4) * 1.56, ys = h.top(0.4) + 0.42;
    B.box('gloss', hullC === '#1f2a40' ? '#f1eee6' : '#f4f1ea', ws, 0.84, ls, 0, ys, zs, { round: true, r: 0.18 });
    bx(B, 'gloss', C.glass, ws + 0.012, 0.3, ls * 0.8, 0, ys + 0.08, zs - ls * 0.05);
    B.push(0, ys + 0.1, zt(ts1) - 0.04, 0, 0.62); bx(B, 'gloss', C.glass, ws * 0.84, 0.42, 0.02, 0, 0, 0); B.pop();
    const yf = ys + 0.42, tf0 = 0.2, tf1 = 0.5, zf = (zt(tf0) + zt(tf1)) / 2, lf = zt(tf1) - zt(tf0);
    B.box('gloss', '#f1eee6', ws * 0.84, 0.3, lf, 0, yf + 0.15, zf, { round: true, r: 0.12 });
    bx(B, 'gloss', C.glass, ws * 0.7, 0.2, 0.02, 0, yf + 0.46, zt(tf1) - 0.1, { rx: -0.4 });
    for (const sd of [-1, 1]) { B.box('gloss', '#e8e2d2', 0.44, 0.14, 0.42, sd * 0.32, yf + 0.37, zf, { round: true, r: 0.05 }); B.box('gloss', '#e8e2d2', 0.44, 0.36, 0.1, sd * 0.32, yf + 0.52, zf - 0.2, { round: true, r: 0.04 }); }     // 操舵座椅
    const bim = cached('bimini' + (ws * 0.9).toFixed(2), () => { const mb = new MB(), rows = []; for (let i = 0; i <= 3; i++) { const z = (i / 3 - 0.5) * lf * 0.95, row = []; for (let j = 0; j <= 8; j++) { const a = PI * (j / 8); row.push([Math.cos(a) * ws * 0.45, Math.sin(a) * 0.25, z]); } rows.push(row); } gridSurface(mb, rows, () => [0, -1, 0], null); return mb.geo(); });
    B.add('foliage', bim, acc, 0, yf + 1.2, zf, {});
    for (const sd of [-1, 1]) for (const dz of [-0.45, 0.45]) B.tube('metal', C.galv, [P3(sd * ws * 0.44, yf + 0.36, zf + dz * lf), P3(sd * ws * 0.45, yf + 1.2, zf + dz * lf)], 0.014, { radial: 4 });
    B.tube('metal', C.white, [P3(-ws * 0.45, yf + 0.36, zt(0.2)), P3(-ws * 0.38, yf + 1.5, zt(0.19)), P3(ws * 0.38, yf + 1.5, zt(0.19)), P3(ws * 0.45, yf + 0.36, zt(0.2))], 0.05, { radial: 6 });
    B.box('gloss', C.white, 0.7, 0.14, 0.3, 0, yf + 1.62, zt(0.19), { round: true, r: 0.06 });           // 开放式雷达罩
    B.sph('gloss', C.white, 0.14, 0.4, yf + 1.65, zt(0.19), { ws: 8, hs: 5, half: true });
    cy(B, 'metal', C.black, 0.008, 1.2, -0.3, yf + 2.1, zt(0.19), { seg: 4 });
    // 艏栏杆、锚架上的锚、艉板船名、护舷、船旗
    const bpts = [];
    for (let k = 0; k <= 8; k++) { const t = 0.62 + 0.36 * (k / 8), p = h.at(t, 1, -1); bpts.push(P3(p[0] * 0.9, p[1] + 0.55, p[2])); }
    for (let k = 8; k >= 0; k--) { const t = 0.62 + 0.36 * (k / 8), p = h.at(t, 1, 1); bpts.push(P3(p[0] * 0.9, p[1] + 0.55, p[2])); }
    B.tube('metal', C.galv, bpts, 0.022, { radial: 5 });
    for (const t of [0.66, 0.8, 0.92]) for (const sd of [-1, 1]) { const p = h.at(t, 1, sd); B.tube('metal', C.galv, [P3(p[0] * 0.9, p[1], p[2]), P3(p[0] * 0.9, p[1] + 0.55, p[2])], 0.016, { radial: 4 }); }
    const st = h.at(0.998, 1, 1);
    B.box('metal', C.galv, 0.14, 0.12, 0.5, 0, st[1] + 0.05, st[2] - 0.1, { r: 0.03 });
    B.push(0, st[1] - 0.05, st[2] + 0.12, 0, 0.3); B.add('metal', cached('anchorS', () => extrudeGeo(ANCHOR, 0.08, 0.02)), C.steel, 0, 0, 0, { ry: -HP, s: 0.45 }); B.pop();
    if (o.name) { const tp = h.at(0.003, 0.5, 1); text(B, o.name, 0.15, dark ? C.white : C.navy, 0, tp[1] + 0.05, tp[2] - 0.03, { ry: PI, weight: 0.18, depth: 0.004 }); }
    const fs0 = o.fenderSide ?? 1;
    for (const t of [0.3, 0.55]) { const p = h.at(t, 1, fs0); B.lathe('gloss', C.white, [[0, -0.3], [0.08, -0.28], [0.11, -0.2], [0.11, 0.2], [0.08, 0.28], [0, 0.3]], p[0] + fs0 * 0.12, p[1] - 0.7, p[2], { seg: 8 }); }
    B.flag(0, tr0[1] + 0.9, tr0[2] + 0.15, { color: o.flag ?? '#2f3a57', s: 1.3, ry: HP });
    cy(B, 'metal', C.teak, 0.012, 0.9, 0, tr0[1] + 0.5, tr0[2] + 0.15, { seg: 4 });
  }

  // ------------------------------------------------------------------------------------------------ 渔船
  function fishingBoat(B, o) {
    const L = o.length ?? 10, Bm = L * 0.36, pick = (a) => a[Math.floor(B.r(0, a.length - 0.001))];
    const hullC = o.color ?? pick(['#2f5a52', '#8a2f35', '#2f3a57', '#3b5f8a']), acc = o.accent ?? pick(['#e2b64c', C.white]);
    const spec = { L, B: Bm, T: 0.9, F0: 0.95, F1: 1.7, tr: 0.62, rake: 0.35, chine: 0.15, flare: 0.1, sternRake: -0.1, keelRise: 0.45, NS: 18, NP: 6 };
    const { h, body, deckGeo } = hullOf('fish' + L.toFixed(1), spec);
    const zt = (t) => -L / 2 + t * L;
    B.add('gloss', body, hullC, 0, 0, 0, {});
    B.add('paint', cached('fbAF' + L.toFixed(1), () => h.band(-0.2, 0.0)), '#7a2b24', 0, 0, 0, {});
    B.add('paint', cached('fbBT' + L.toFixed(1), () => h.band(0.0, 0.08)), C.white, 0, 0, 0, {});
    B.add('paint', cached('fbSH' + L.toFixed(1), () => h.band((t) => h.top(t) - 0.24, (t) => h.top(t) - 0.02)), acc, 0, 0, 0, {});
    B.add('paint', deckGeo, '#9aa0a0', 0, 0, 0, {});
    // 两侧的舷墙栏 + 轮胎护舷
    for (const sd of [-1, 1]) {
      const tp = []; for (let k = 1; k < 16; k++) { const t = k / 16, p = h.at(t, 1, sd); tp.push(P3(p[0] * 0.99, p[1] + 0.05, p[2])); }
      B.tube('wood', C.teakDk, tp, 0.04, { radial: 4 });
      for (const t of [0.25, 0.45, 0.65]) { const p = h.at(t, 0.8, sd); tyre(B, p[0] + sd * 0.09, p[1], p[2], 'x', 0.8); }
    }
    // 前部带窗的驾驶室、桅杆 + 灯、雷达、外伸撑杆
    const tw0 = 0.52, tw1 = 0.76, zw = (zt(tw0) + zt(tw1)) / 2, lw = zt(tw1) - zt(tw0), ww = h.hb(0.64) * 1.3, yw = h.top(0.64) + 0.85;
    B.box('gloss', '#f1eee6', ww, 1.7, lw, 0, yw, zw, { round: true, r: 0.1 });
    B.box('gloss', hullC, ww + 0.1, 0.1, lw + 0.1, 0, yw + 0.88, zw, { r: 0.04 });
    bx(B, 'gloss', C.glass, ww + 0.012, 0.42, lw * 0.7, 0, yw + 0.45, zw);
    B.push(0, yw + 0.45, zt(tw1) + 0.005, 0, 0.12); bx(B, 'gloss', C.glass, ww * 0.84, 0.46, 0.02, 0, 0, 0); B.pop();
    const my = yw + 0.93, mz = zw - 0.2;
    B.lathe('gloss', C.white, [[0, my], [0.07, my], [0.045, my + 3.2], [0, my + 3.22]], 0, 0, mz, { seg: 8 });
    bx(B, 'gloss', C.white, 1.2, 0.06, 0.06, 0, my + 2.4, mz);
    B.blink('#fff6e0', 0, my + 3.1, mz + 0.06, { size: 0.04, rate: 0.12, lo: 1.8, hi: 2.1 });
    B.box('gloss', C.white, 0.5, 0.1, 0.18, 0, my + 1.2, mz + 0.25, { round: true, r: 0.04 });
    for (const sd of [-1, 1]) {
      B.tube('metal', '#8d949b', [P3(sd * 0.25, my + 0.2, mz), P3(sd * (Bm * 0.55 + 2.2), my + 3.6, mz - 0.4)], 0.035, { radial: 5 });
      B.tube('metal', '#8d949b', [P3(0, my + 3.0, mz), P3(sd * (Bm * 0.55 + 2.2), my + 3.6, mz - 0.4)], 0.008, { radial: 3 });
    }
    // 后部作业甲板：A 形龙门架、卷网筒、鱼箱、标志浮标
    const za = zt(0.04), ya = h.top(0.05);
    for (const sd of [-1, 1]) B.tube('metal', C.mustardDk, [P3(sd * h.hb(0.05) * 0.85, ya, za + 0.15), P3(sd * 0.35, ya + 2.1, za - 0.15)], 0.06, { radial: 6 });
    B.tube('metal', C.mustardDk, [P3(-0.4, ya + 2.1, za - 0.15), P3(0.4, ya + 2.1, za - 0.15)], 0.07, { radial: 6 });
    B.cyl('gloss', C.mustardDk, 0.45, 1.3, 0, ya + 0.6, zt(0.2), { rz: HP, seg: 14 });
    B.cyl('paint', '#3f6f5a', 0.4, 1.2, 0, ya + 0.6, zt(0.2), { rz: HP, seg: 14 });
    for (let k = 0; k < 4; k++) bx(B, 'gloss', k % 2 ? '#3f9f97' : '#e2b64c', 0.62, 0.26, 0.4, (k % 2 ? -1 : 1) * 0.45, ya + 0.13 + Math.floor(k / 2) * 0.26, zt(0.33));
    for (let k = 0; k < 3; k++) B.sph('gloss', '#e9703a', 0.2, -0.55 + k * 0.5, ya + 0.2, zt(0.4) + 0.1 * k, { ws: 10, hs: 7 });
    if (o.name) { const tp = h.at(0.004, 0.55, 1); text(B, o.name, 0.16, C.white, 0, tp[1] + 0.02, tp[2] - 0.03, { ry: PI, weight: 0.18, depth: 0.004 }); }
    B.flag(0, my + 3.3, mz, { color: o.flag ?? C.teal, s: 1.2, ry: HP });
  }

  // ------------------------------------------------------------------------------------------------ RIB 小艇
  function ribBoat(B, o) {
    const L = o.length ?? 5, pick = (a) => a[Math.floor(B.r(0, a.length - 0.001))];
    const tubeC = o.color ?? pick(['#5d6470', '#2f3a57', '#e9703a', '#6b7280']), R = L * 0.07, hw = L * 0.19;
    const spec = { L: L * 0.92, B: hw * 2, T: 0.28, F0: 0.28, F1: 0.36, tr: 0.85, rake: 0.08, chine: 1, flare: 0, keelRise: 0.6, NS: 14, NP: 4 };
    const { h, body } = hullOf('rib' + L.toFixed(1), spec);
    B.add('gloss', body, '#e9e5dc', 0, 0, 0, {});
    const z0 = -L * 0.46, z1 = L * 0.22, yT = 0.3;
    const path = [];
    path.push(P3(-hw, yT, z0));
    for (let k = 1; k < 4; k++) path.push(P3(-hw, yT + k * 0.01, z0 + (z1 - z0) * (k / 4)));
    for (let k = 0; k <= 10; k++) { const a = PI + (k / 10) * PI; path.push(P3(Math.cos(a) * hw, yT + 0.05 + 0.08 * Math.sin((k / 10) * PI), z1 - Math.sin(a) * (L * 0.24))); }
    for (let k = 3; k >= 1; k--) path.push(P3(hw, yT + k * 0.01, z0 + (z1 - z0) * (k / 4)));
    path.push(P3(hw, yT, z0));
    B.tube('gloss', tubeC, path, R, { radial: 10 });
    for (const sd of [-1, 1]) B.lathe('gloss', tubeC, [[0, -0.3], [R * 0.55, -0.26], [R * 0.9, -0.14], [R, 0]], sd * hw, yT, z0, { rx: HP, seg: 10 });
    B.tube('rubber', C.rope, path.map((p) => P3(p[0] * (1 + R * 0.4 / hw), p[1] + R * 0.55, p[2])), 0.01, { radial: 3 });
    if (o.console !== false) {
      B.box('gloss', '#e9e5dc', 0.6, 0.72, 0.5, 0, yT + 0.28, 0.1, { round: true, r: 0.08 });            // 控制台
      bx(B, 'gloss', C.glass, 0.56, 0.3, 0.02, 0, yT + 0.78, 0.36, { rx: -0.4 });
      B.tor('rubber', C.black, 0.13, 0.016, 0, yT + 0.72, -0.12, { rx: -0.6, rs: 3, ts: 12 });
      B.box('gloss', C.black, 0.62, 0.35, 0.5, 0, yT + 0.18, -0.55, { round: true, r: 0.1 });             // 驾驶座
    } else {
      B.box('wood', C.teak, hw * 2 - 0.1, 0.05, 0.3, 0, yT + 0.02, -0.2, { r: 0.015 });                  // 横座板
      B.box('gloss', '#c8473d', 0.36, 0.22, 0.26, 0.2, yT - 0.12, -1.0, { round: true, r: 0.05 });       // 燃油箱
      B.tube('rubber', C.black, [P3(0.2, yT, -1.0), P3(0.1, yT - 0.05, -1.4), P3(0, yT, z0 + 0.1)], 0.012, { radial: 4 });
      for (const sd of [-1, 1]) B.tube('wood', C.teak, [P3(sd * 0.25, yT - 0.08, -0.6), P3(sd * 0.32, yT - 0.05, 0.9)], 0.022, { radial: 4 });   // 收起的桨
      bx(B, 'wood', C.teak, 0.1, 0.02, 0.45, 0.32, yT - 0.05, 1.05);
      bx(B, 'wood', C.teak, 0.1, 0.02, 0.45, -0.25, yT - 0.08, -0.85);
    }
    B.push(0, yT - 0.05, z0 - 0.02); outboard(B, '#2b2e34', o.tilt ?? 0, o.motorScale ?? 1.1); B.pop();
  }

  // ================================================================================================ 拖船 "NUDGE"（在垫木上）
  // 方块：拖船船体 x 14.5…20.5，z -24…-13，甲板 y 2.6；拖船舱室 x 15.8…19.2，z -20.4…-17.4，顶部 4.3；
  // 坡道落在船艉（+Z 端，x 16.4…18.6）。放置在船体中心 (17.5, 0, -18.5)：局部船体 x ±3，z ±5.5，船艏在 -Z。
  // 平贴墙面悬挂的轮胎：`axis` = 墙面法线轴（'x' | 'z'）。
  const TYRE = [[0.33, -0.05], [0.315, -0.088], [0.28, -0.103], [0.2, -0.1], [0.17, -0.06], [0.17, 0.06], [0.2, 0.1], [0.28, 0.103], [0.315, 0.088], [0.33, 0.05]];
  function tyre(B, x, y, z, axis, s = 0.9, c = '#202227') {
    B.lathe('rubber', c, TYRE, x, y, z, { seg: 12, closed: true, s, ...(axis === 'x' ? { rz: HP } : { rx: HP }) });
  }
  // 从 a 到 b 的绳索系带，末端为穿过 b 处轮胎/配件的小环。
  function lanyard(B, a, b, r = 0.014, c = C.rope) {
    B.tube(ns(B, 'rubber'), c, [P3(...a), P3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 0.02, (a[2] + b[2]) / 2 + 0.01), P3(...b)], r, { radial: 4 });
  }
  // 从 a 到 b 的短链条（几个椭圆链节）。
  function chain(B, a, b, n = 5, r = 0.035) {
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t, z = a[2] + (b[2] - a[2]) * t;
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const yaw = Math.atan2(dx, dz), pitch = Math.atan2(Math.hypot(dx, dz), dy);
      B.tor('metal', '#4d5157', r, 0.009, x, y, z, { ry: yaw + (k % 2 ? HP : 0), rx: pitch - HP, sy: 1.5, rs: 4, ts: 8 });
    }
  }
  // 螺杆式船用支架（三脚架 + 螺纹柱 + 顶垫），顶在局部平面 z = 0 的船体壁上（法线 +Z）。
  function boatStand(B, x, padY, out) {
    const hub = [x, 0.5, out], pad = [x, padY, 0.05];
    for (let k = 0; k < 3; k++) {
      const a = k * TAU / 3 + 0.5;
      B.tube('metal', '#5f7d84', [P3(hub[0], hub[1], hub[2]), P3(x + Math.cos(a) * 0.36, 0.03, out + Math.sin(a) * 0.36)], 0.022, { radial: 6 });
      bx(B, 'metal', C.steelDk, 0.09, 0.02, 0.09, x + Math.cos(a) * 0.36, 0.01, out + Math.sin(a) * 0.36, { ry: a });
    }
    cy(B, 'metal', '#5f7d84', 0.05, 0.18, hub[0], hub[1], hub[2], { seg: 8 });
    B.tube('metal', C.galv, [P3(...hub), P3(pad[0], pad[1] - 0.05, pad[2] + 0.12)], 0.022, { radial: 6 });
    cy(B, 'metal', C.galv, 0.012, 0.3, hub[0], hub[1] + 0.12, hub[2], { rz: HP });                       // 旋转手柄
    B.box('rubber', C.rubber, 0.22, 0.3, 0.05, pad[0], pad[1], pad[2], { r: 0.015 });
    B.box('metal', '#5f7d84', 0.14, 0.18, 0.06, pad[0], pad[1] - 0.02, pad[2] + 0.05, { r: 0.015 });
  }
  // 船体边缘下方的木垫垛（局部平面 z = 0 为船体壁，木块朝 +Z 伸出）。
  function cribbing(B, x, layers, out) {
    // 地面上沿船体的一根枕木，然后交叉木料伸入船体下方（端头外露）
    bx(B, 'wood', shade(C.teakDk, 0.9), 0.95, 0.16, 0.22, x, 0.08, out - 0.14);
    for (let k = 0; k < layers; k++) {
      const y = 0.16 + 0.09 + k * 0.18, c = shade(k % 2 ? C.teak : C.teakDk, 0.88 + 0.08 * (k % 2));
      for (const dx of [-0.26, 0.26]) bx(B, 'wood', c, 0.2, 0.17, out + 0.35, x + dx + (k % 2 ? 0.05 : 0), y, (out - 0.35) / 2);
    }
    bx(B, 'wood', shade(C.teak, 0.8), 0.28, 0.1, 0.22, x, 0.16 + layers * 0.18 + 0.1, 0.1, { rx: 0.3 });   // 楔块
  }
  // 墙上的圆形舷窗（平面 z = 0，朝向 +Z）
  function porthole(B, x, y, r = 0.13, rim = '#b58a4a') {
    noShadow(B, () => {
    B.tor('metal', rim, r, 0.028, x, y, 0.02, { rs: 4, ts: 12 });
    B.cyl('gloss', C.glass, r * 0.95, 0.01, x, y, 0.012, { rx: HP, seg: 12 });
    bx(B, 'gloss', C.glassLt, r * 0.9, r * 0.3, 0.004, x - r * 0.1, y + r * 0.35, 0.02, { rz: 0.5 });
    for (let k = 0; k < 3; k++) { const a = -HP + k * (TAU / 3); bx(B, 'metal', rim, 0.04, 0.05, 0.03, x + Math.cos(a) * (r + 0.05), y + Math.sin(a) * (r + 0.05), 0.02, { rz: a }); }
    });
  }
  // Kraken 船队烟囱（带公司色带的圆角外壳）；返回其几何体（底部在 y 0）。
  function fleetFunnelGeo(a, b, r, h, key) {
    return cached('funnel|' + key, () => {
      const mb = new MB(), soot = '#23262c';
      const bands = [[0, C.mustard], [h * 0.62, C.mustard], [h * 0.62, C.white], [h * 0.66, C.white], [h * 0.66, C.teal], [h * 0.74, C.teal], [h * 0.74, soot], [h - 0.04, soot], [h, soot]];
      const outline = rrectProf(a, b, r, 4);
      const kAt = (hh, i) => (1 - 0.06 * hh / h) * (i === bands.length - 1 ? 1.04 : 1);
      gridSurface(mb, bands.map(([hh], i) => outline.map(([u, v]) => [u * kAt(hh, i), hh, v * kAt(hh, i)])), (i) => [0, bands[i][0], 0], (x, y, z, i) => col(bands[i][1]), true);
      const ki = (1 - 0.06) * 0.9, rimO = outline.map(([u, v]) => [u * 0.94 * 1.04, h, v * 0.94 * 1.04]), rimI = outline.map(([u, v]) => [u * ki, h, v * ki]), rimI2 = outline.map(([u, v]) => [u * ki, h - 0.05, v * ki]);
      gridSurface(mb, [rimO, rimI], () => [0, h - 1, 0], () => col(soot), true);
      gridSurface(mb, [rimI, rimI2], () => [0, h + 1, 0], () => col('#17181c'), true);
      polyFan(mb, rimI2, [0, 1, 0], col('#17181c'));
      return mb.geo();
    });
  }

  D.tug_dress = {
    desc: 'Harbour tug NUDGE up on blocks (dresses the tug-hull/tug-house blocks, placed at the hull centre): raked stem with bow fender + tyre stack, gunwale fender, tyre fenders all round on chains, rubbing strake, portholes, boot-top + load line, low deck rail open at the ramp, H-bitt + towing winch (colliders), towing hook, windowed deckhouse with doors + sidelights, Kraken stack (collider), mast with towing lights, radar, horn, searchlight, antennas + flag; boat stands, timber cribbing and a ladder in the yard.',
    params: {}, variants: 1, mount: 'ground',
    build(B) {
      B.aoBase = 0;
      const HX = 3.0, HZ = 5.5, DK = 2.6, buff = C.buff, tugDk = C.tugDk;
      // --- 舷缘护舷：环绕船体的一条连续橡胶缓冲条（坡道处断开），在船艏护舷处膨大
      const gy = 2.44, pts = [], rad = [], R0 = 0.12, cr = 0.2;
      const push = (x, z, r = R0) => { pts.push(P3(x, gy, z)); rad.push(r); };
      const arc = (cx, cz, a0, a1, n = 4) => { for (let k = 0; k <= n; k++) { const a = a0 + (a1 - a0) * (k / n); push(cx + Math.cos(a) * cr, cz + Math.sin(a) * cr); } };
      push(1.28, HZ);
      arc(HX - cr, HZ - cr, HP, 0);
      for (let k = 1; k < 10; k++) push(HX, HZ - cr - (k / 10) * (2 * HZ - 2 * cr));
      arc(HX - cr, -HZ + cr, 0, -HP);
      for (let k = 1; k < 16; k++) { const u = k / 16, sw = Math.sin(PI * u); push((HX - cr) * (1 - 2 * u), -HZ - 0.3 * sw, R0 + 0.1 * sw); }
      arc(-HX + cr, -HZ + cr, -HP, -PI);
      for (let k = 1; k < 10; k++) push(-HX, -HZ + cr + (k / 10) * (2 * HZ - 2 * cr));
      arc(-HX + cr, HZ - cr, PI, HP);
      push(-1.28, HZ);
      B.tube('rubber', C.rubber, pts, (t) => rad[Math.round(t * (rad.length - 1))], { radial: 8 });
      // --- 船艏护舷下方的后倾艏柱，搁在艏部垫木上；艏部轮胎垛用链条系在其上
      const stem = [];
      for (let k = 0; k <= 8; k++) { const t = k / 8, y = 0.42 + t * 1.8; stem.push(P3(0, y, -HZ - 0.09 - 0.21 * Math.pow(t, 1.6))); }
      B.add('gloss', sweep(rrectProf(0.17, 0.08, 0.05), stem, [0, 0, -1]), tugDk, 0, 0, 0, {});
      for (const s of [-1, 1]) B.box('gloss', tugDk, 0.05, 1.5, 0.2, s * 0.19, 1.35, -HZ - 0.1, { rx: -0.1, r: 0.02 });       // 侧板
      for (const [y, z] of [[0.82, -5.77], [1.38, -5.83], [1.92, -5.91]]) tyre(B, 0, y, z, 'z', 0.9);
      for (const s of [-1, 1]) B.box('rubber', C.rubber, 0.34, 1.7, 0.34, s * HX, 1.45, -HZ, { round: true, r: 0.12 });
      lanyard(B, [0, 2.26, -5.84], [0, 2.14, -5.93], 0.016);
      // --- 防擦护条、水线带、载重线、船名、舷窗
      for (const s of [-1, 1]) {
        B.cyl('gloss', tugDk, 0.05, 2 * HZ - 0.3, s * HX, 1.25, 0, { rx: HP, seg: 10 });
        B.box(ns(B, 'paint'), C.white, 0.014, 0.06, 2 * HZ + 0.02, s * (HX + 0.007), 0.69, 0, { r: 0.004 });
      }
      B.box(ns(B, 'paint'), C.white, 2 * HX + 0.02, 0.06, 0.014, 0, 0.69, -HZ - 0.007, { r: 0.004 });
      for (const s of [-1, 1]) B.box(ns(B, 'paint'), C.white, HX - 1.18, 0.06, 0.014, s * (HX + 1.18) / 2, 0.69, HZ + 0.007, { r: 0.004 });
      for (const s of [-1, 1]) {
        B.push(s * HX, 0, 0, s * HP);                                              // 局部 +Z = 指离该侧
        text(B, 'NUDGE', 0.32, C.white, s * 3.9, 0.8, 0.002, { weight: 0.17 });
        // 船舯的载重线（Plimsoll）标记
        B.tor(ns(B, 'paint'), C.white, 0.16, 0.018, -s * 1.3, 1.02, 0.01, { rs: 4, ts: 24 });
        B.box(ns(B, 'paint'), C.white, 0.5, 0.035, 0.012, -s * 1.3, 1.02, 0.01, { r: 0.004 });
        B.box(ns(B, 'paint'), C.white, 0.4, 0.03, 0.012, -s * 1.3, 1.25, 0.01, { r: 0.004 });
        for (const z of [-2.2, -1.0, 0.2]) porthole(B, -s * z, 1.72);
        // 挂在舷缘护舷下方链条上的轮胎护舷
        for (let k = 0; k < 8; k++) {
          const z = -4.0 + k * 1.2;
          tyre(B, -s * z, 1.72, 0.09, 'z', 0.9);
          lanyard(B, [-s * z - 0.1, 2.31, 0.06], [-s * z - 0.04, 1.97, 0.1]);
          lanyard(B, [-s * z + 0.1, 2.31, 0.06], [-s * z + 0.04, 1.97, 0.1]);
        }
        // 风化：轮胎擦痕 + 下船体上的一块底漆补丁
        for (let k = 0; k < 8; k += 2) streak(B, -s * (-4.0 + k * 1.2), 1.42, 0.004, 0.36, 0.3, shade(C.tug, 0.78), C.tug);
        streak(B, s * 3.4, 0.62, 0.005, 0.9, 0.5, mixc(C.tug, '#b9b3a6', 0.42), C.tug);                 // 打磨过的斑块
        streak(B, s * 2.55, 0.5, 0.006, 0.55, 0.36, mixc(C.tug, '#b9b3a6', 0.32), C.tug);
        B.pop();
      }
      // 船艉：舷侧轮胎 + 坡道左侧的船名/船籍港
      for (const x of [1.75, 2.55]) tyre(B, -x, 1.72, HZ + 0.09, 'z', 0.9);                      // （+X 舷侧：船厂脚手架）
      text(B, 'NUDGE', 0.2, C.white, -2.15, 1.0, HZ + 0.002, { weight: 0.18 });
      text(B, 'TIDEMARK', 0.1, C.white, -2.15, 0.82, HZ + 0.002, { weight: 0.2, spacing: 0.4 });
      // --- 低矮的甲板边缘栏杆（0.36 m），坡道处断开；浅黄褐色漆
      const railY = DK + 0.36, inset = 0.1;
      const railRuns = [
        [[1.3, HZ - inset], [HX - inset, HZ - inset], [HX - inset, -HZ + inset], [-HX + inset, -HZ + inset], [-HX + inset, HZ - inset], [-1.3, HZ - inset]],
      ];
      for (const run of railRuns) {
        const rp = [];
        for (let k = 0; k < run.length - 1; k++) {
          const [ax, az] = run[k], [bx, bz] = run[k + 1], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / 1.15));
          for (let i = 0; i < n; i++) {
            const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
            post(B, 'metal', buff, 0.02, 0.36, x, DK + 0.18, z, { seg: 7 });
          }
          rp.push(P3(ax, railY, az));
        }
        const last = run[run.length - 1];
        rp.push(P3(last[0], railY, last[1]));
        B.cyl('metal', buff, 0.02, 0.36, last[0], DK + 0.18, last[1], { seg: 8 });
        B.tube('metal', buff, rp, 0.024, { radial: 8 });
        B.tube('metal', buff, rp.map((p) => P3(p[0], DK + 0.19, p[2])), 0.012, { radial: 6 });
        for (const e of [rp[0], rp[rp.length - 1]]) B.sph('metal', buff, 0.032, e[0], railY, e[2], { ws: 8, hs: 6 });
      }
      // --- 前甲板 H 形系缆桩（碰撞体）和靠舱室的拖曳绞车（碰撞体）
      B.box('metal', C.steelDk, 1.16, 0.05, 0.4, 0, DK + 0.025, -3.7, { r: 0.02 });
      for (const s of [-1, 1]) {
        B.lathe('gloss', C.black, [[0, 0], [0.12, 0], [0.12, 0.54], [0.16, 0.57], [0.16, 0.62], [0.1, 0.64], [0, 0.64]], s * 0.4, DK + 0.04, -3.7, { seg: 14 });
        B.cyl('gloss', C.black, 0.045, 0.2, s * 0.53, DK + 0.46, -3.7, { rz: HP, seg: 8 });
      }
      B.cyl('gloss', C.black, 0.07, 0.8, 0, DK + 0.44, -3.7, { rz: HP, seg: 12 });
      B.col(-0.58, DK, -3.9, 0.58, DK + 0.68, -3.5);
      const wz = 1.47, wy = DK + 0.47;
      for (const s of [-1, 1]) {
        B.box('gloss', buff, 0.08, 0.72, 0.7, s * 0.72, DK + 0.36, wz, { r: 0.03 });                  // 侧颊板
        B.cyl('gloss', buff, 0.42, 0.05, s * 0.6, wy, wz, { rz: HP, seg: 24 });                          // 卷筒法兰
      }
      B.cyl('gloss', C.steelDk, 0.26, 1.16, 0, wy, wz, { rz: HP, seg: 18 });
      B.cyl('rubber', C.rope, 0.35, 1.08, 0, wy, wz, { rz: HP, seg: 20 });
      for (let k = 0; k < 6; k++) B.tor('rubber', shade(C.rope, 0.86 + (k % 2) * 0.1), 0.35, 0.03, -0.46 + k * 0.184, wy, wz, { ry: HP, rs: 3, ts: 16 });
      B.box('gloss', shade(buff, 0.85), 0.34, 0.4, 0.5, -0.48, DK + 0.2, wz + 0.02, { round: true, r: 0.04 });    // 齿轮箱
      B.box('metal', C.steelDk, 1.5, 0.05, 0.7, 0, DK + 0.025, wz, { r: 0.015 });
      B.tube('rubber', C.rope, [P3(0.3, wy + 0.3, wz + 0.05), P3(0.33, wy + 0.34, wz + 0.2), P3(0.36, wy + 0.1, wz + 0.36), P3(0.37, wy - 0.12, wz + 0.37)], 0.045, { radial: 7 });
      B.tor('rubber', C.ropeDk, 0.08, 0.035, 0.37, wy - 0.2, wz + 0.37, { ry: HP, rs: 6, ts: 12 });
      B.col(-0.8, DK, 1.1, 0.8, DK + 0.9, 1.84);
      // --- 舱室：后倾前窗、侧窗 + 门、后窗、拖钩、舷灯、救生圈
      const HB = 2.6, HT = 4.3, hx = 1.7, hz0 = -1.9, hz1 = 1.1;
      B.push(0, HB, hz0, PI);                                                         // 前部（-Z）
      glazing(B, -1.45, 1.45, 0.72, 1.34, 4, { frame: C.white });
      B.box('gloss', C.white, 2 * hx + 0.2, 0.05, 0.1, 0, HT - HB - 0.03, 0.05, { r: 0.02 });
      for (const [lx, lc] of [[-1.5, C.green], [1.5, C.red]]) {
        B.box('paint', C.black, 0.22, 0.18, 0.16, lx, 1.47, 0.08, { r: 0.02 });
        B.cyl('glow', lc, 0.045, 0.05, lx, 1.47, 0.16, { rx: HP, seg: 10, glow: 1.4 });
        B.blink(lc, lx, 1.47, 0.19, { size: 0.04, rate: 0.15, lo: 2.2, hi: 2.6 });
      }
      B.pop();
      for (const s of [-1, 1]) {
        B.push(s * hx, HB, 0, s * HP);                                                // 侧面：局部 +X = 世界 ∓Z……
        const toZ = (z) => -s * z;                                                    // 此面上世界 z 对应的局部 x
        glazing(B, Math.min(toZ(-1.5), toZ(-0.45)), Math.max(toZ(-1.5), toZ(-0.45)), 0.8, 1.35, 1, { frame: C.white });
        shipDoor(B, toZ(0.66), 0.62, 1.44, C.whiteDk, s);
        ringBuoy(B, toZ(-0.06), 0.72, 0.07, 0.8);
        B.box('gloss', C.white, hz1 - hz0 + 0.2, 0.05, 0.1, 0, HT - HB - 0.03, 0.05, { r: 0.02 });
        B.pop();
      }
      B.push(0, HB, hz1);                                                             // 后部（+Z）
      for (const x of [-1.05, 1.05]) glazing(B, x - 0.42, x + 0.42, 1.0, 1.4, 1, { frame: C.white });
      B.box('metal', C.steelDk, 0.5, 0.42, 0.05, 0, 1.2, 0.025, { r: 0.02 });
      for (const q of [-1, 1]) B.box('metal', C.steelDk, 0.05, 0.3, 0.12, q * 0.1, 1.22, 0.08, { r: 0.015 });
      cy(B, 'metal', C.steel, 0.03, 0.26, 0, 1.3, 0.12, { rz: HP, seg: 8 });
      B.tube('metal', '#3c4046', [P3(0, 1.3, 0.12), P3(0, 1.14, 0.14), P3(0, 1.02, 0.14), P3(0.0, 0.95, 0.1), P3(0, 0.97, 0.04), P3(0, 1.04, 0.03)], 0.04, { radial: 8 });
      B.box('gloss', C.white, 2 * hx + 0.2, 0.05, 0.1, 0, HT - HB - 0.03, 0.05, { r: 0.02 });
      B.pop();
      // --- 舱室屋顶后部的烟囱（碰撞体）；带防雨帽的排气管
      B.add('gloss', fleetFunnelGeo(0.45, 0.35, 0.16, 1.2, 'tug'), 'white', 0, HT, 0.45, {});
      B.col(-0.45, HT, 0.1, 0.45, HT + 1.2, 0.8);
      B.cyl('metal', '#2a2c31', 0.08, 0.4, 0.12, HT + 1.35, 0.45, { seg: 12 });
      B.lathe('metal', '#1d1e22', [[0.06, 0], [0.11, 0.04], [0.11, 0.07], [0.06, 0.05]], 0.12, HT + 1.53, 0.45, { seg: 12 });
      for (const s of [-1, 1]) {
        B.push(0, HT + 0.62, 0.45 + s * 0.339, s > 0 ? 0 : PI);
        B.cyl('paint', C.white, 0.17, 0.01, 0, 0, 0.005, { rx: HP, seg: 24 });
        B.cyl('paint', C.teal, 0.145, 0.012, 0, 0, 0.007, { rx: HP, seg: 24 });
        B.tube('paint', C.white, [P3(-0.09, -0.03, 0.014), P3(-0.07, 0.05, 0.014), P3(0.0, 0.09, 0.014), P3(0.06, 0.05, 0.014), P3(0.05, -0.02, 0.014), P3(0.0, -0.03, 0.014)], 0.014, { radial: 4 });
        B.pop();
      }
      // --- 舱室屋顶前部的桅杆（浅黄褐色）：拖曳灯、号角、探照灯、横桁，顶部雷达（高出屋顶 ≥ 4.6 m）
      const mx = 0, mz = -1.3, mTop = 9.15;
      B.box('metal', C.steelDk, 0.3, 0.04, 0.3, mx, HT + 0.02, mz, { r: 0.012 });
      B.lathe('gloss', buff, [[0, HT], [0.08, HT], [0.07, HT + 0.12], [0.05, mTop], [0, mTop + 0.01]], mx, 0, mz, { seg: 12 });
      for (let k = 0; k < 9; k++) B.cyl(ns(B, 'metal'), C.galv, 0.012, 0.18, mx + (k % 2 ? 0.1 : -0.1), HT + 0.45 + k * 0.38, mz, { rz: HP, seg: 5 });
      for (const [y, c] of [[7.35, '#fff4dc'], [7.75, '#fff4dc'], [8.15, '#fff4dc']]) {
        B.box('metal', C.steelDk, 0.06, 0.04, 0.16, mx, y - 0.06, mz - 0.1, { r: 0.01 });
        B.cyl('paint', C.black, 0.055, 0.1, mx, y, mz - 0.17, { seg: 10 });
        B.blink(c, mx, y, mz - 0.17, { size: 0.045, rate: 0.13, lo: 2.2, hi: 2.6 });
      }
      B.box('gloss', buff, 1.3, 0.06, 0.06, mx, 8.92, mz, { r: 0.02 });                                  // 横桁（高出屋顶 4.6 m）
      for (const s of [-1, 1]) B.cyl(ns(B, 'metal'), C.steelDk, 0.01, 0.9, mx + s * 0.62, 9.37, mz, { seg: 5 });
      B.flag(mx + 0.62, 8.9, mz, { color: C.teal, s: 1.2, ry: HP });
      B.push(mx, 6.2, mz - 0.05, 0, -HP);
      B.lathe('gloss', C.white, [[0.025, 0], [0.03, 0.2], [0.05, 0.32], [0.1, 0.4], [0.09, 0.42], [0.04, 0.34]], 0, 0, 0, { seg: 12 });
      B.pop();
      B.box('metal', C.steelDk, 0.1, 0.08, 0.2, mx, 5.75, mz - 0.1, { r: 0.02 });
      B.cyl('gloss', '#36383e', 0.085, 0.2, mx, 5.85, mz - 0.26, { rx: HP, seg: 12 });
      B.cyl('glow', '#fff1d6', 0.07, 0.01, mx, 5.85, mz - 0.362, { rx: HP, seg: 12, glow: 1.2 });
      B.box('gloss', C.whiteDk, 0.26, 0.18, 0.24, mx, mTop + 0.08, mz, { round: true, r: 0.04 });
      radar(B, mx, mTop + 0.2, mz, 1.1, 2.7);
      B.blink('#ff5a4a', mx, mTop + 0.45, mz, { size: 0.04, rate: 0.5, lo: 0.3, hi: 4.5 });
      // --- 场地中：船用支架、艏部 + 舭部下方的垫木、西侧的上行梯
      for (const s of [-1, 1]) {
        B.push(s * HX, 0, 0, s * HP);
        for (const z of [-3.3, 0.9, 4.25]) boatStand(B, -s * z, 1.05, 0.62);
        cribbing(B, -s * -1.6, 2, 0.34);
        cribbing(B, -s * 2.0, 2, 0.34);
        B.pop();
      }
      B.push(0, 0, -HZ, PI); cribbing(B, 0, 2, 0.5); B.pop();
      B.push(-HX, 0, 2.6, -HP);                                                                          // 梯子（西侧）
      for (const s of [-1, 1]) {
        B.tube('metal', '#c9ced3', [P3(s * 0.23, 0.02, 0.78), P3(s * 0.23, 2.3, 0.14)], 0.024, { radial: 6 });
        B.box('rubber', C.rubber, 0.08, 0.05, 0.1, s * 0.23, 0.025, 0.79, { r: 0.015 });
      }
      for (let k = 1; k < 8; k++) { const t = k / 8.2; B.cyl('metal', '#c9ced3', 0.016, 0.46, 0, 0.02 + t * 2.28, 0.78 - t * 0.64, { rz: HP, seg: 6 }); }
      B.pop();
    },
  };

  // ================================================================================================ 船屋 "SEA SHANTY"
  // 方块：船屋船体 x -17.6…-12.4，z -23.4…-14.4，甲板 y 0.7（人形态可跳上的浮筒）；船屋客舱 x -16.6…-13.4，
  // z -21.4…-16.2，屋顶 y 2.9（仅鱿鱼形态可上的高地）；舷梯落在西侧边缘 z -18.8 处。放置在船体
  // 中心 (-15, 0, -18.9)：局部船体 x ±2.6，z ±4.5；客舱 x ±1.6，z -2.5…2.7。
  const bushPuff = (seed, det = 1) => cached('puff|' + seed + '|' + det, () => H.puffGeo(det, seed));
  const flowerBlob = (seed) => cached('blob|' + seed, () => H.blobGeo(1, 0, seed));
  // 在 W × D 占位范围内、高度 y（花箱土壤表面）处的叶丛 + 花头
  function plantBed(B, x, y, z, W, Dp, seed, flowers = ['#e79ab8', '#f2eee6', '#e5b94d', '#a79be0'], det = 1) {
    const n = Math.max(2, Math.round(W / 0.36));
    for (let i = 0; i < n; i++) {
      const px = x - W / 2 + (i + 0.5) * (W / n), r = Math.min(Dp * 0.55, 0.26) * (0.85 + ((i * 37 + seed) % 5) * 0.06);
      B.add('foliage', bushPuff((i + seed) % 6, det), mixc('#4f9a57', '#8fc46b', ((i + seed) % 3) * 0.2), px, y + r * 0.55, z + ((i % 2) - 0.5) * Dp * 0.18, { s: r, sy: r * 0.8, ry: i * 1.3 });
    }
    for (let k = 0; k < n * 2; k++) {
      const fx = x - W / 2 + 0.08 + ((k * 0.618 + seed * 0.13) % 1) * (W - 0.16), fz = z + (((k * 0.414 + seed * 0.29) % 1) - 0.5) * Dp * 0.7;
      B.add('foliage', flowerBlob(k % 8), flowers[k % flowers.length], fx, y + 0.24 + ((k * 7) % 5) * 0.025, fz, { s: 0.045 });
    }
  }
  // 墙上的木框小屋窗（平面 z = 0，朝向 +Z）：窗框、十字窗棂、玻璃、窗帘、窗台。
  function cottageWindow(B, x, y, w, h, curtain = '#e5b94d', box = false) {
    noShadow(B, () => {
    B.box('gloss', C.white, w + 0.14, h + 0.14, 0.05, x, y, 0.025, { r: 0.025 });
    bx(B, 'gloss', C.glass, w, h, 0.02, x, y, 0.045);
    for (const s of [-1, 1]) bx(B, 'paint', curtain, w * 0.26, h - 0.04, 0.012, x + s * (w / 2 - w * 0.13), y, 0.058);
    bx(B, 'paint', shade(curtain, 0.85), w - 0.02, 0.07, 0.014, x, y + h / 2 - 0.05, 0.06);                  // 窗幔
    bx(B, 'gloss', C.white, 0.04, h, 0.035, x, y, 0.07);
    bx(B, 'gloss', C.white, w, 0.04, 0.035, x, y + h * 0.1, 0.07);
    B.box('wood', C.teak, w + 0.24, 0.05, 0.1, x, y - h / 2 - 0.1, 0.05, { r: 0.015 });                  // 窗台
    if (box) {
      B.box('wood', shade(C.teak, 0.9), w + 0.1, 0.16, 0.12, x, y - h / 2 - 0.22, 0.06, { r: 0.02 });
      plantBed(B, x, y - h / 2 - 0.21, 0.07, w + 0.02, 0.1, Math.round(x * 10 + y * 7) & 7, undefined, 0);
    }
    });
  }

  // 沿局部 +X 的轻便城市自行车（前轮在 +X），用于远距离场景装饰（约 1.3k 三角面）。
  function lightBike(B, frame, basket = false) {
    const R = 0.33, rw = [-0.5, R], fw = [0.52, R], bb = [-0.05, 0.3], st = [-0.2, 0.86], ht = [0.38, 0.9];
    for (const [wx, wy] of [rw, fw]) {
      B.tor('rubber', C.black, R - 0.018, 0.022, wx, wy, 0, { rs: 5, ts: 18 });
      B.tor('metal', C.galv, R - 0.045, 0.01, wx, wy, 0, { rs: 3, ts: 18 });
      cy(B, 'metal', C.galv, 0.024, 0.1, wx, wy, 0, { rx: HP, seg: 8 });
      for (let k = 0; k < 8; k++) { const a = (k / 8) * PI; bx(B, 'metal', C.galv, 0.006, 2 * (R - 0.05), 0.006, wx, wy, 0, { rz: a }); }
    }
    const fr = (a, b, r = 0.018) => B.tube('gloss', frame, [P3(a[0], a[1], 0), P3(b[0], b[1], 0)], r, { radial: 5 });
    fr(bb, st, 0.02); fr(st, ht, 0.017); fr(bb, [0.43, 0.72], 0.022); fr([0.43, 0.72], ht, 0.024);
    fr(bb, rw, 0.012); fr([st[0] + 0.03, st[1] - 0.08], rw, 0.011); fr([0.43, 0.72], fw, 0.013);
    B.box('gloss', C.black, 0.26, 0.055, 0.15, st[0] - 0.08, st[1] + 0.14, 0, { round: true, r: 0.025 });
    B.tube('metal', C.galv, [P3(ht[0] - 0.02, ht[1], 0), P3(ht[0] - 0.02, ht[1] + 0.12, 0)], 0.012, { radial: 5 });
    B.tube('metal', C.galv, [P3(ht[0] - 0.06, ht[1] + 0.12, -0.26), P3(ht[0] + 0.02, ht[1] + 0.12, -0.1), P3(ht[0] + 0.02, ht[1] + 0.12, 0.1), P3(ht[0] - 0.06, ht[1] + 0.12, 0.26)], 0.011, { radial: 5 });
    for (const q of [-1, 1]) cy(B, 'rubber', C.black, 0.018, 0.1, ht[0] - 0.07, ht[1] + 0.12, q * 0.23, { rx: HP });
    B.tor('metal', C.steelDk, 0.1, 0.008, bb[0], bb[1], 0.05, { rs: 3, ts: 14 });
    bx(B, 'gloss', frame, 0.42, 0.06, 0.012, (bb[0] + rw[0]) / 2, bb[1] + 0.03, 0.065, { rz: 0.06 });   // 链罩
    for (const [wx, wy, a0, a1] of [[rw[0], rw[1], 0.25, PI - 0.4], [fw[0], fw[1], 0.5, PI - 0.15]]) B.tube('gloss', frame, arcPtsXY(wx, wy, R + 0.035, a0, a1, 7), 0.018, { radial: 5 });
    B.tube('metal', C.steelDk, [P3(bb[0] - 0.08, bb[1] - 0.01, -0.05), P3(bb[0] - 0.22, 0.01, -0.17)], 0.01, { radial: 4 });
    cy(B, 'gloss', C.white, 0.035, 0.05, ht[0] + 0.08, ht[1] - 0.04, 0, { rz: HP, seg: 8 });
    if (basket) {
      B.push(fw[0] + 0.05, ht[1] - 0.02, 0);
      B.box('wood', C.teak, 0.3, 0.2, 0.34, 0, 0.1, 0, { r: 0.02 });
      B.box('paint', '#5a4535', 0.26, 0.02, 0.3, 0, 0.19, 0, { r: 0.005 });
      B.add('foliage', bushPuff(2), '#6aa35d', 0.02, 0.24, 0.02, { s: 0.12, sy: 0.08 });
      B.pop();
    }
  }
  function arcPtsXY(cx, cy2, R, a0, a1, n) { const out = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * (i / n); out.push(P3(cx + Math.cos(a) * R, cy2 + Math.sin(a) * R, 0)); } return out; }

  D.houseboat_dress = {
    desc: 'Houseboat SEA SHANTY (dresses the houseboat hull/cabin blocks, placed at the hull centre): timber deck-edge cap + rubbing strip, waterline band, name, fenders, mooring lines to the pier cleats, porch rail (open at the gangway + pier side), cottage windows with curtains + flower boxes, door with lamp + mailbox, fascia/gutters; roof garden (planter trough, solar panels, kayak on a rack, chimney — colliders), deck chair + furled parasol, festoon lights; bike + laundry line on the back deck.',
    params: {}, variants: 1, mount: 'ground',
    build(B) {
      B.aoBase = 0.7;
      const HX = 2.6, HZ = 4.5, DK = 0.7, CX = 1.6, CZ0 = -2.5, CZ1 = 2.7, RF = 2.9, wood = C.teak, woodDk = C.teakDk;
      const band = '#2f3b3a';
      // --- 浮筒船体：水线带、防擦条、各面的甲板边缘木压顶、船名
      for (const s of [-1, 1]) {
        B.box(ns(B, 'paint'), band, 0.02, 0.34, 2 * HZ + 0.04, s * (HX + 0.01), -1.5, 0, { r: 0.006 });
        B.box(ns(B, 'paint'), band, 2 * HX + 0.04, 0.34, 0.02, 0, -1.5, s * (HZ + 0.01), { r: 0.006 });
        B.box('rubber', C.rubber, 0.07, 0.1, 2 * HZ - 0.3, s * (HX + 0.03), 0.3, 0, { round: true, r: 0.03 });
        B.box('rubber', C.rubber, 2 * HX - 0.3, 0.1, 0.07, 0, 0.3, s * (HZ + 0.03), { round: true, r: 0.03 });
        B.box('wood', wood, 0.07, 0.14, 2 * HZ + 0.14, s * (HX + 0.035), DK - 0.07, 0, { r: 0.02 });
        B.box('wood', wood, 2 * HX, 0.14, 0.07, 0, DK - 0.07, s * (HZ + 0.035), { r: 0.02 });
      }
      B.push(-HX, 0, 0, -HP);                                                    // 西面（朝向长码头）
      text(B, 'SEA SHANTY', 0.26, C.white, 2.75, -0.2, 0.002, { weight: 0.17 });
      text(B, 'TIDEMARK', 0.11, C.white, 2.75, -0.4, 0.002, { weight: 0.2, spacing: 0.4 });
      B.pop();
      B.push(HX, 0, 0, HP);                                                      // 东面
      text(B, 'SEA SHANTY', 0.26, C.white, 0, -0.2, 0.002, { weight: 0.17 });
      // 东侧的下水泳梯
      for (const s of [-1, 1]) B.tube('metal', C.galv, [P3(s * 0.22, -1.9, 0.12), P3(s * 0.22, 0.45, 0.12), P3(s * 0.22, 0.62, 0.08), P3(s * 0.22, 0.62, 0.02)], 0.02, { radial: 6 });
      for (let y = -1.35; y < 0.4; y += 0.3) B.cyl('metal', C.galv, 0.016, 0.44, 0, y, 0.12, { rz: HP, seg: 6 });
      B.pop();
      // --- 挂在船体侧系缆桩上的护舷；通往码头系缆桩的系泊缆（码头水流，长码头内侧走向）
      const sideCleat = (x, y, z, ry) => { B.push(x, y, z, ry); B.box('metal', C.galv, 0.2, 0.04, 0.05, 0, 0, 0.03, { r: 0.012 }); for (const q of [-1, 1]) B.cyl('metal', C.galv, 0.015, 0.05, q * 0.06, 0, 0.02, { rx: HP, seg: 6 }); B.pop(); };
      const hangFender = (x, z, ry, c = C.navy) => {
        B.push(x, 0, z, ry);
        sideCleat(0, 0.58, 0.035, 0);
        B.tube('rubber', C.rope, [P3(0, 0.56, 0.07), P3(0, 0.3, 0.14), P3(0, 0.12, 0.17)], 0.012, { radial: 4 });
        B.lathe('gloss', c, [[0, -0.36], [0.06, -0.355], [0.1, -0.31], [0.115, -0.2], [0.115, 0.2], [0.1, 0.31], [0.06, 0.355], [0, 0.36]], 0, -0.28, 0.17, { seg: 12 });
        for (const q of [-1, 1]) B.tor('gloss', C.white, 0.02, 0.008, 0, -0.28 + q * 0.38, 0.17, { rs: 3, ts: 7 });
        B.pop();
      };
      hangFender(-HX, -2.9, -HP); hangFender(-HX, 3.1, -HP, C.white);
      hangFender(-1.0, -HZ, PI, C.white); hangFender(1.2, -HZ, PI);
      const hullCleats = [[-HX, 0.62, -3.85], [-HX, 0.62, 4.05]], pierCleats = [[-4.64, 0.075, -3.9], [-4.64, 0.075, 4.1]];
      for (let k = 0; k < 2; k++) {
        const [hx0, hy0, hz0] = hullCleats[k], [px, py, pz] = pierCleats[k];
        sideCleat(hx0, hy0, hz0, -HP);
        rope(B, [hx0 - 0.07, hy0, hz0], [px + 0.07, py + 0.04, pz], 0.22, 0.018, C.rope, 14);
        bittTurns(B, px, py - 0.015, pz, 0.05, 0.035, 1, C.rope);
      }
      // --- 客舱：角板、檐板 + 檐沟 + 落水管、窗户、门
      for (const [x, z] of [[-CX, CZ0], [CX, CZ0], [-CX, CZ1], [CX, CZ1]]) B.box('wood', C.white, 0.12, RF - DK, 0.12, x, (DK + RF) / 2, z, { r: 0.03 });
      for (const s of [-1, 1]) {
        B.box('wood', C.white, 0.06, 0.14, CZ1 - CZ0 + 0.12, s * (CX + 0.03), RF - 0.07, (CZ0 + CZ1) / 2, { r: 0.015 });
        B.box('wood', C.white, 2 * CX + 0.12, 0.14, 0.06, 0, RF - 0.07, s > 0 ? CZ1 + 0.03 : CZ0 - 0.03, { r: 0.015 });
        B.cyl('metal', C.galv, 0.05, CZ1 - CZ0 + 0.1, s * (CX + 0.075), RF - 0.12, (CZ0 + CZ1) / 2, { rx: HP, seg: 10 });
        B.tube('metal', C.galv, [P3(s * (CX + 0.06), RF - 0.16, CZ1 - 0.08), P3(s * (CX + 0.1), RF - 0.3, CZ1 - 0.08), P3(s * (CX + 0.1), DK + 0.2, CZ1 - 0.08), P3(s * (CX + 0.14), DK + 0.05, CZ1 - 0.04)], 0.035, { radial: 8 });
      }
      // 东墙（+X）：三扇带花箱的窗
      B.push(CX, 0, 0, HP);
      for (const [z, cc] of [[-1.55, '#e5b94d'], [0.1, '#df7c66'], [1.75, '#e5b94d']]) cottageWindow(B, -z, 1.95, 0.9, 0.72, cc, true);
      B.pop();
      // 南墙（-Z）：两扇窗
      B.push(0, 0, CZ0, PI);
      for (const x of [-0.78, 0.78]) cottageWindow(B, x, 1.95, 0.78, 0.72, '#a79be0', x > 0);
      B.pop();
      // 北墙（+Z）：一扇宽窗 + 一扇小窗
      B.push(0, 0, CZ1);
      cottageWindow(B, -0.55, 2.0, 1.2, 0.66, '#df7c66');
      cottageWindow(B, 0.95, 2.1, 0.44, 0.44, '#e5b94d');
      B.pop();
      // 西墙（-X）：面向舷梯的门、灯、门牌号、信箱、一扇窗、一个救生圈
      B.push(-CX, 0, 0, -HP);                                                    // 局部 +X = 世界 +Z
      const dz = 0.1;
      B.box('wood', C.white, 1.02, 2.08, 0.06, dz, DK + 1.04, 0.03, { round: true, r: 0.03 });
      B.box('gloss', C.tealDk, 0.84, 1.96, 0.05, dz, DK + 0.98, 0.07, { round: true, r: 0.03 });
      for (const [py, ph] of [[0.55, 0.62], [1.35, 0.5]]) B.box('gloss', shade(C.tealDk, 1.12), 0.64, ph, 0.02, dz, DK + py, 0.1, { round: true, r: 0.02 });
      B.tor('metal', '#b58a4a', 0.13, 0.025, dz, DK + 1.58, 0.11, { rs: 6, ts: 18 });
      B.cyl('gloss', C.glass, 0.12, 0.01, dz, DK + 1.58, 0.1, { rx: HP, seg: 16 });
      B.sph('metal', '#b58a4a', 0.04, dz + 0.32, DK + 1.0, 0.12, { ws: 8, hs: 6 });
      B.box('wood', woodDk, 1.1, 0.06, 0.14, dz, DK + 2.1, 0.07, { r: 0.02 });                          // 滴水帽
      B.box('metal', C.black, 0.14, 0.24, 0.1, dz + 0.72, DK + 1.75, 0.05, { r: 0.03 });                  // 灯
      B.box('glow', '#ffdca0', 0.1, 0.14, 0.02, dz + 0.72, DK + 1.73, 0.105, { glow: 1.6, r: 0.01 });
      B.box('metal', C.black, 0.18, 0.03, 0.12, dz + 0.72, DK + 1.89, 0.06, { r: 0.01 });
      B.box('gloss', C.navy, 0.2, 0.2, 0.012, dz - 0.62, DK + 1.62, 0.006, { r: 0.03 });                 // 门牌号牌
      text(B, '7', 0.13, C.white, dz - 0.62, DK + 1.555, 0.012, { weight: 0.2, depth: 0.004 });
      B.box('gloss', C.coral, 0.32, 0.22, 0.12, dz - 0.66, DK + 1.2, 0.06, { round: true, r: 0.04 });   // 信箱
      B.box('gloss', shade(C.coral, 0.8), 0.24, 0.02, 0.01, dz - 0.66, DK + 1.26, 0.121, { r: 0.004 });
      cottageWindow(B, -1.75, 2.0, 0.7, 0.6, '#e79ab8');
      cottageWindow(B, 1.85, 2.0, 0.7, 0.6, '#e79ab8');
      ringBuoy(B, 1.85, DK + 0.72, 0.07, 0.75);
      B.pop();

      // --- 门廊栏杆：东侧 + 南北两端的短折段（西侧/码头一侧和舷梯保持敞开）
      const railH = 0.82, px = HX - 0.12;
      const posts = [];
      for (let z = -HZ + 0.12; z <= HZ - 0.11; z += 1.1) posts.push([px, z]);
      posts.push([px, HZ - 0.12]);
      for (const zs of [-1, 1]) for (const x of [px - 0.6, px - 1.2]) posts.push([x, zs * (HZ - 0.12)]);
      for (const [x, z] of posts) {
        B.box('wood', C.white, 0.08, railH, 0.08, x, DK + railH / 2, z, { r: 0.02 });
        bx(B, 'wood', C.white, 0.1, 0.04, 0.1, x, DK + railH + 0.02, z);
      }
      B.box('wood', wood, 0.12, 0.05, 2 * HZ - 0.12, px, DK + railH + 0.05, 0, { r: 0.02 });
      for (const zs of [-1, 1]) B.box('wood', wood, 1.32, 0.05, 0.12, px - 0.6, DK + railH + 0.05, zs * (HZ - 0.12), { r: 0.02 });
      for (const y of [0.32, 0.56]) {
        B.cyl('rubber', C.rope, 0.014, 2 * HZ - 0.3, px, DK + y, 0, { rx: HP, seg: 6 });
        for (const zs of [-1, 1]) B.cyl('rubber', C.rope, 0.014, 1.2, px - 0.6, DK + y, zs * (HZ - 0.12), { rz: HP, seg: 6 });
      }
      // 晾在东侧门廊栏杆外侧绳上的衣物（绝不悬在甲板上方），位于两根高柱之间
      const lz0 = 1.05, lz1 = HZ - 0.12, ly = DK + railH + 0.3, lx = px + 0.07;
      for (const z of [lz0, lz1]) B.box('wood', C.white, 0.08, 0.5, 0.08, px, DK + railH + 0.22, z, { r: 0.02 });
      const l0 = [lx, ly, lz0], l1 = [lx, ly, lz1];
      B.tube(ns(B, 'rubber'), C.white, ropePts(l0, l1, 0.08, 10), 0.006, { radial: 4 });
      const cloth = [['#e9836c', 0.34, 0.42], ['#f2eee6', 0.42, 0.3], ['#7fc0df', 0.3, 0.4], ['#e5b94d', 0.16, 0.2], ['#f2eee6', 0.16, 0.2], ['#a79be0', 0.36, 0.46]];
      const lpts = ropePts(l0, l1, 0.08, 60);
      cloth.forEach(([c, w, h], k) => {
        const p = lpts[Math.round(((k + 0.8) / (cloth.length + 0.6)) * 60)];
        B.box('foliage', c, 0.012, h, w, p[0] + 0.01, p[1] - h / 2 + 0.01, p[2], { rx: (k % 2 ? 0.05 : -0.04), r: 0.004 });
        for (const q of [-1, 1]) bx(B, 'wood', '#ddb987', 0.02, 0.05, 0.015, p[0] + 0.012, p[1] + 0.005, p[2] + q * w * 0.35);
      });
      // 靠在客舱后（北）墙上的自行车
      B.push(0.25, DK, CZ1 + 0.3, 0, 0.08); lightBike(B, C.sky || '#7fc0df', true); B.pop();

      // --- 屋顶花园（y 2.9，仅鱿鱼形态）：北侧花槽 + 烟囱，南侧太阳能板，东侧皮划艇架，
      //     西边缘的躺椅 + 收起的遮阳伞；沿长边的装饰灯串。实心物件有碰撞。
      B.aoBase = RF;
      // 花槽
      const tz = 2.18, tW = 2.3, tD = 0.5, tH = 0.42, tx = -0.35;
      B.box('wood', wood, tW, tH, tD, tx, RF + tH / 2, tz, { r: 0.03 });
      for (let k = 0; k < 3; k++) B.box('wood', shade(wood, 0.92), tW + 0.02, 0.02, tD + 0.02, tx, RF + 0.1 + k * 0.13, tz, { r: 0.006 });
      B.box('paint', '#5a4535', tW - 0.1, 0.04, tD - 0.1, tx, RF + tH - 0.03, tz, { r: 0.01 });
      plantBed(B, tx, RF + tH - 0.04, tz, tW - 0.2, tD - 0.12, 3);
      B.col(tx - tW / 2, RF, tz - tD / 2, tx + tW / 2, RF + tH, tz + tD / 2);
      // 东北角的烟囱（炉管 + 管帽）
      B.box('metal', C.steelDk, 0.3, 0.06, 0.3, 1.25, RF + 0.03, 2.3, { r: 0.02 });
      B.cyl('metal', '#2b2d31', 0.075, 1.05, 1.25, RF + 0.55, 2.3, { seg: 12 });
      B.lathe('metal', '#1f2024', [[0.07, 0], [0.16, 0.08], [0.02, 0.2]], 1.25, RF + 1.1, 2.3, { seg: 12 });
      B.cyl('metal', '#2b2d31', 0.1, 0.04, 1.25, RF + 0.85, 2.3, { seg: 12 });
      B.col(1.1, RF, 2.15, 1.4, RF + 1.1, 2.45);
      // 倾斜框架上的太阳能板（南端）
      for (const x of [-0.78, 0.78]) {
        B.push(x, RF + 0.3, -1.98, 0, -0.32);
        B.box('metal', C.galv, 1.46, 0.04, 0.96, 0, 0, 0, { r: 0.012 });
        B.box('gloss', '#1f2d4a', 1.38, 0.02, 0.88, 0, 0.025, 0, { r: 0.006 });
        for (let k = 1; k < 6; k++) bx(B, 'gloss', '#3a4a6a', 0.01, 0.004, 0.86, -0.69 + k * 0.23, 0.037, 0);
        for (let k = 1; k < 4; k++) bx(B, 'gloss', '#3a4a6a', 1.36, 0.004, 0.01, 0, 0.037, -0.44 + k * 0.22);
        B.pop();
        for (const [dz, h] of [[-0.42, 0.18], [0.42, 0.44]]) B.box('metal', C.galv, 0.04, h, 0.04, x, RF + h / 2, -1.98 + dz, { r: 0.01 });
      }
      B.col(-1.55, RF, -2.46, 1.55, RF + 0.48, -1.5);
      // 沿东边缘低矮屋顶架上的一艘皮划艇
      for (const z of [-0.8, 1.1]) {
        B.box('metal', C.steelDk, 0.44, 0.04, 0.06, 1.33, RF + 0.3, z, { r: 0.012 });
        for (const x of [1.16, 1.5]) B.box('metal', C.steelDk, 0.04, 0.3, 0.04, x, RF + 0.15, z, { r: 0.01 });
        B.box('rubber', C.black, 0.12, 0.03, 0.08, 1.33, RF + 0.335, z, { r: 0.01 });
      }
      kayakMesh(B, 1.33, RF + 0.36, 0.15, 3.1, 0.58, 0.3, C.coral, 0);
      B.col(1.1, RF, -1.45, 1.58, RF + 0.62, 1.75);
      // 西边缘的躺椅 + 收起的遮阳伞（面向长码头上空的日落）
      { const n = B.cols.length; B.push(-1.0, RF, -0.55, -HP + 0.25); D.deckchair.build(B, { color: 'teal', variant: 0 }); B.pop(); B.cols.length = n; }
      B.cyl('metal', C.steelDk, 0.16, 0.06, -1.3, RF + 0.03, 0.35, { seg: 14, bevel: 0.02 });
      B.lathe('foliage', mixc(C.coral, C.white, 0.2), [[0.014, 0.95], [0.045, 1.08], [0.07, 1.34], [0.066, 1.56], [0.045, 1.78], [0.016, 1.92]], -1.3, RF, 0.35, { seg: 10 });
      for (let k = 0; k < 5; k++) B.lathe('foliage', shade(C.coral, 0.82), [[0.02, 1.0 + k * 0.18], [0.068, 1.12 + k * 0.17]], -1.3, RF, 0.35, { seg: 10, ry: k * 0.9 });   // 布料褶皱
      B.cyl('paint', C.white, 0.072, 0.035, -1.3, RF + 1.45, 0.35, { seg: 10 });                           // 绑带
      B.cyl('wood', C.teak, 0.022, 0.95, -1.3, RF + 0.5, 0.35, { seg: 8 });
      B.sph('wood', C.teakDk, 0.03, -1.3, RF + 1.97, 0.35, { ws: 8, hs: 6 });
      // 沿两条长边、在角柱之间悬挂的装饰灯串
      for (const s of [-1, 1]) {
        for (const z of [CZ0 + 0.08, CZ1 - 0.08]) {
          B.cyl('metal', C.black, 0.025, 1.45, s * (CX - 0.06), RF + 0.72, z, { seg: 8 });
          B.sph('metal', C.black, 0.035, s * (CX - 0.06), RF + 1.45, z, { ws: 8, hs: 6 });
        }
        const a = [s * (CX - 0.06), RF + 1.4, CZ0 + 0.08], b = [s * (CX - 0.06), RF + 1.4, CZ1 - 0.08];
        B.tube(ns(B, 'rubber'), C.black, ropePts(a, b, 0.32, 16), 0.006, { radial: 4 });
        const lp2 = ropePts(a, b, 0.32, 40);
        for (let k = 1; k < 10; k++) {
          const p = lp2[k * 4];
          cy(B, 'rubber', C.black, 0.01, 0.04, p[0], p[1] - 0.025, p[2], { seg: 5 });
          B.sph('glow', k % 3 === 1 ? '#ffd9a8' : '#fff0c9', 0.03, p[0], p[1] - 0.07, p[2], { ws: 6, hs: 4, glow: 2.6, sy: 1.25 });
        }
      }
    },
  };

  // ================================================================================================ 码头道具类型
  // 系泊船只的水线位于道具的 y（放在 y -1.6），船艏朝向局部 +Z。无碰撞。
  const boatType = (desc, fn) => ({ desc, params: { length: 'm', color: 'hull', accent: 'stripe / canvas', name: 'transom name', fenderSide: '±1' }, variants: 1, mount: 'ground', build(B, o) { B.aoBase = null; noShadow(B, () => fn(B, o)); } });
  D.yacht_sail = boatType('Masthead cruising yacht: lofted hull with antifouling, boot + cove stripes, teak toe rails, coachroof with ports, cockpit (wheel or tiller), spray dodger, mast with spreaders + standing rigging, boom with stack-pack cover and lazy jacks, furled genoa, pulpits + lifelines, fenders, ensign, transom name.', sailboat);
  D.yacht_motor = boatType('Motor cruiser: hard-chine hull with window band, swim platform, saloon with raked glazing, flybridge with helm seats + bimini, radar arch, bow rail + anchor, fenders, ensign, transom name.', motorYacht);
  D.boat_fishing = boatType('Inshore fishing boat: high-bowed hull with bulwark stripe, tyre fenders, forward wheelhouse with mast, radar + lights, outrigger booms, A-frame gantry, net drum, fish boxes and marker buoys.', fishingBoat);
  D.boat_rib = boatType('RIB tender: GRP deep-V hull inside a grey Hypalon tube with grab line, console + windscreen, jockey seat, outboard.', ribBoat);

  D.marina_pontoon = {
    desc: 'Floating marina pontoon along local +X (deck 0.45 m above the sea): plank units with joint plates, fascia + rubbing strip, float drums, cleats; optional guide piles, service pedestals, dock boxes, life ring posts. Non-colliding scenery (outside the arena).',
    params: { length: 'm', width: 'm (2)', piles: '[s] pile positions on the +Z edge (or {s, side})', pedestals: '[s]', boxes: '[s]', rings: '[s]', kayaks: 's of a kayak rack' },
    variants: 1, mount: 'ground',
    build(B, o) {
      noShadow(B, () => {
      B.aoBase = null;
      const L = o.length ?? 8, W = o.width ?? 2.0, top = SEA + 0.45;
      pontoonRun(B, L, W, o);
      for (const p of o.piles || []) { const s = typeof p === 'number' ? p : p.s, side = typeof p === 'number' ? 1 : p.side; guidePile(B, s, side * (W / 2 + 0.24), p.h ?? 3.2); }
      for (const sx of o.pedestals || []) {                                               // 岸电/供水柱
        const z = -W / 2 + 0.25;
        B.box('gloss', C.white, 0.26, 0.9, 0.22, sx, top + 0.45, z, { r: 0.05 });
        B.box('gloss', C.navy, 0.28, 0.12, 0.24, sx, top + 0.84, z, { r: 0.04 });
        B.box('glow', '#ffe9b8', 0.2, 0.04, 0.2, sx, top + 0.93, z, { glow: 1.8, r: 0.01 });
        bx(B, 'paint', C.teal, 0.2, 0.08, 0.01, sx, top + 0.62, z + 0.115);
        B.tube('rubber', '#3a6fb0', [P3(sx + 0.08, top + 0.5, z + 0.1), P3(sx + 0.3, top + 0.2, z + 0.3), P3(sx + 0.6, top + 0.03, z + 0.4)], 0.014, { radial: 4 });
      }
      for (const sx of o.boxes || []) {                                                  // 白色玻璃钢码头储物箱
        const z = W / 2 - 0.45;
        B.box('gloss', '#f1eee6', 1.3, 0.6, 0.6, sx, top + 0.3, z, { round: true, r: 0.06 });
        B.box('gloss', '#e6e1d6', 1.34, 0.08, 0.64, sx, top + 0.62, z, { round: true, r: 0.03 });
        bx(B, 'metal', C.galv, 0.1, 0.1, 0.02, sx, top + 0.52, z - 0.31);
      }
      for (const sx of o.rings || []) {                                                  // 柱子上的救生圈
        const z = W / 2 - 0.15;
        cy(B, 'gloss', C.white, 0.04, 1.4, sx, top + 0.7, z, { seg: 8 });
        ringBuoy(B, sx, top + 1.05, z - 0.08, 0.75);
        bx(B, 'gloss', '#c8473d', 0.36, 0.06, 0.14, sx, top + 1.45, z - 0.04);
      }
      if (o.kayaks != null) {                                                            // 放有三艘皮划艇的皮划艇架
        const sx = o.kayaks, z = 0;
        for (const dx of [-1.1, 1.1]) for (const dz of [-0.45, 0.45]) cy(B, 'metal', C.galv, 0.03, 1.2, sx + dx, top + 0.6, z + dz, { seg: 6 });
        for (let k = 0; k < 3; k++) {
          for (const dx of [-1.1, 1.1]) bx(B, 'metal', C.galv, 0.05, 0.05, 1.0, sx + dx, top + 0.3 + k * 0.4, z);
          kayakMesh(B, sx, top + 0.33 + k * 0.4, z + (k - 1) * 0.08, 3.4, 0.58, 0.3, [C.coral, C.mustard, C.teal][k], HP);
        }
      }
      });
    },
  };

  // 码头闸口：从码头边缘（局部 x = 0，y = 0）向下通到局部 x = run、y = -1.15 处浮桥的铝制舷梯，
  // 带扶手，顶部有一道锁住的网格门，挂着「仅限泊位租户」的标牌（以免被读成出口）。
  D.marina_gate = {
    desc: 'Marina access: hinged aluminium gangway with handrails from the quay edge down to the marina pontoon, locked security gate + sign at the top. Outside the play bounds; non-colliding.',
    params: { run: 'm (3.4)', width: 'm (1.3)' }, variants: 1, mount: 'ground',
    build(B, o) {
      noShadow(B, () => {
      B.aoBase = null;
      const run = o.run ?? 3.4, W = o.width ?? 1.3, drop = 1.15, ang = Math.atan2(drop, run), Lr = Math.hypot(run, drop);
      B.push(0.02, 0, 0, 0, 0, -ang);
      bx(B, 'metal', '#b7bec4', Lr - 0.1, 0.06, W, Lr / 2, -0.03, 0);
      for (let k = 0; k < 14; k++) bx(B, 'metal', '#9aa2a9', 0.04, 0.02, W - 0.1, 0.2 + k * ((Lr - 0.4) / 13), 0.005, 0);
      for (const zs of [-1, 1]) {
        bx(B, 'metal', '#b7bec4', Lr, 0.18, 0.05, Lr / 2, 0.06, zs * W / 2);
        for (let k = 0; k <= 4; k++) cy(B, 'metal', '#c9ced3', 0.02, 0.95, 0.1 + k * (Lr - 0.2) / 4, 0.5, zs * W / 2, { seg: 6 });
        B.tube('metal', '#c9ced3', [P3(0.1, 0.98, zs * W / 2), P3(Lr - 0.1, 0.98, zs * W / 2)], 0.025, { radial: 6 });
        B.tube('metal', '#c9ced3', [P3(0.1, 0.52, zs * W / 2), P3(Lr - 0.1, 0.52, zs * W / 2)], 0.014, { radial: 4 });
      }
      for (const zs of [-1, 1]) cy(B, 'rubber', C.black, 0.08, 0.1, Lr - 0.1, -0.08, zs * (W / 2 - 0.2), { rx: HP, seg: 10 });   // 滚轮
      B.pop();
      // 舷梯顶部的门框
      for (const zs of [-1, 1]) B.box('metal', '#8b949c', 0.1, 2.1, 0.1, 0.32, 1.05, zs * (W / 2 + 0.08), { r: 0.02 });
      B.box('metal', '#8b949c', 0.1, 0.1, W + 0.26, 0.32, 2.1, 0, { r: 0.02 });
      B.add('fence', cached('gateMesh', () => new THREE.PlaneGeometry(W - 0.08, 1.7)), C.galv, 0.32, 1.0, 0, { ry: HP, uvs: [(W - 0.08) / 0.07, 1.7 / 0.07] });
      B.tube('metal', '#8b949c', [P3(0.32, 0.15, -W / 2 + 0.04), P3(0.32, 1.86, -W / 2 + 0.04), P3(0.32, 1.86, W / 2 - 0.04), P3(0.32, 0.15, W / 2 - 0.04), P3(0.32, 0.15, -W / 2 + 0.04)], 0.025, { radial: 5 });
      B.box('metal', C.black, 0.08, 0.16, 0.1, 0.36, 1.05, W / 2 - 0.12, { r: 0.02 });                   // 锁箱
      B.box('gloss', C.navy, 0.04, 0.46, 1.2, 0.26, 2.42, 0, { round: true, r: 0.03 });
      B.push(0.235, 0, 0, -HP); text(B, 'HALYARD MARINA', 0.1, C.white, 0, 2.47, 0.001, { weight: 0.2, depth: 0.004 }); text(B, 'BERTH HOLDERS ONLY', 0.06, C.mustard, 0, 2.3, 0.001, { weight: 0.22, depth: 0.004 }); B.pop();
      });
    },
  };

  // ================================================================================================ 拖车上的小艇
  // 掩体部件（碰撞体 3.0 × 3.8 × 1.5，底部 y 0）：镀锌公路拖车上的灰色管形 RIB 小艇，牵引杆朝 +Z。
  D.dinghy_trailer = {
    desc: 'Dinghy on its road trailer (cover, collider 3.0 × 3.8 × 1.5): galvanised A-frame trailer with bunks, mudguards, wheels, jockey wheel, winch post + strap, light board; a RIB tender with grey tubes, grab lines, console and a tilted-up outboard.',
    params: {}, variants: 1, mount: 'ground',
    build(B) {
      const g = '#aeb5bb', gDk = '#7d858c';
      // 拖车底盘
      for (const s of [-1, 1]) {
        bx(B, 'metal', g, 0.08, 0.1, 3.0, s * 0.62, 0.36, -0.35);
        B.tube('metal', g, [P3(s * 0.62, 0.36, 1.15), P3(s * 0.06, 0.38, 1.82)], 0.045, { radial: 6 });
        B.box('wood', '#6b5a48', 0.14, 0.08, 2.4, s * 0.45, 0.47, -0.45, { r: 0.02 });                     // 包毯托架
        cy(B, 'metal', gDk, 0.035, 0.12, s * 0.45, 0.41, 0.35, { seg: 6 });
        cy(B, 'metal', gDk, 0.035, 0.12, s * 0.45, 0.41, -1.3, { seg: 6 });
        B.cyl('rubber', C.black, 0.3, 0.2, s * 1.18, 0.3, -0.45, { rz: HP, seg: 16, bevel: 0.05 });        // 车轮
        B.cyl('metal', '#c9ced3', 0.17, 0.21, s * 1.18, 0.3, -0.45, { rz: HP, seg: 12 });
        cy(B, 'metal', gDk, 0.05, 0.22, s * 1.25, 0.3, -0.45, { rz: HP, seg: 6 });
        const guard = []; for (let k = 0; k <= 8; k++) { const a = PI * (k / 8); guard.push(P3(s * 1.18, 0.3 + Math.sin(a) * 0.42, -0.45 + Math.cos(a) * 0.42)); }
        B.tube('metal', g, guard, 0.03, { radial: 5 });
        bx(B, 'metal', g, 0.26, 0.02, 0.85, s * 1.18, 0.73, -0.45);
        bx(B, 'metal', g, 0.56, 0.06, 0.06, s * 0.9, 0.36, -0.45);
        bx(B, 'metal', '#c9473d', 0.16, 0.08, 0.04, s * 0.72, 0.42, -1.86);                                // 尾灯
      }
      cy(B, 'metal', gDk, 0.04, 2.5, 0, 0.3, -0.45, { rz: HP, seg: 8 });                                   // 车轴
      bx(B, 'metal', g, 1.3, 0.08, 0.08, 0, 0.36, 1.15); bx(B, 'metal', g, 1.3, 0.08, 0.08, 0, 0.36, -1.84);
      bx(B, 'paint', '#f1eee6', 0.5, 0.12, 0.012, 0, 0.42, -1.885);                                        // 车牌
      text(B, 'KL 204', 0.07, C.navy, 0, 0.39, -1.892, { ry: PI, weight: 0.2, depth: 0.003 });
      B.box('metal', gDk, 0.14, 0.1, 0.24, 0, 0.4, 1.84, { r: 0.03 });                                   // 拖钩连接器
      cy(B, 'metal', g, 0.035, 0.5, 0.22, 0.38, 1.5, { seg: 8 });                                         // 导向轮
      B.cyl('rubber', C.black, 0.09, 0.06, 0.22, 0.09, 1.5, { rz: HP, seg: 12 });
      bx(B, 'metal', g, 0.08, 0.7, 0.08, 0, 0.72, 1.15);                                                   // 绞盘立柱 + 绑带
      B.box('metal', C.steelDk, 0.18, 0.14, 0.14, 0, 0.98, 1.2, { r: 0.03 });
      B.tube('paint', '#3a6fb0', [P3(0, 0.98, 1.1), P3(0, 0.86, 1.03)], 0.012, { radial: 3 });
      // RIB 小艇坐在托架上（船体龙骨在 y ≈ 0.5），舷外机上翻到灯板上方
      B.push(0, 0.78, 0.12);
      ribBoat(B, { length: 3.9, color: '#5d6470', tilt: 1.25, console: false, motorScale: 0.95 });
      B.pop();
      B.col(-1.5, 0, -1.9, 1.5, 1.5, 1.9);
      B.blob(3.2, 4.2);
    },
  };
}

// 摆放数据（格式同 src/world/dressing.js；除非 mirror: false，否则会被地图的 180° 旋转镜像）。
export const HALYARD_VESSELS = [
  // ---- 渡轮（船体侧 + 端部，沙龙侧；镜像副本装点远端侧面和端部）
  { type: 'ferry_hull', pos: [0, 0, 0] },
  { type: 'ferry_cabin', pos: [0, 0, 0] },
  { type: 'ferry_bridge', pos: [0, 3.8, 0], mirror: false },
  // 掩体部件（Alpha 半侧；镜像）
  { type: 'ferry_locker', pos: [11.75, 1.3, 2.15] },
  { type: 'ferry_cargo', pos: [14.2, 1.3, 0.4] },
  // ---- 船厂中架在垫木上的拖船
  { type: 'tug_dress', pos: [17.5, 0, -18.5] },
  // ---- 坡道装饰：渡轮日光甲板楼梯（侧梁 + 扶手）和拖船坡道的脚手架护栏
  { type: 'ferry_stair', pos: [0, 0, 0] },
  { type: 'tug_ramp_rails', pos: [0, 0, 0] },
  // ---- 长码头船位中的船屋
  { type: 'houseboat_dress', pos: [-15, 0, -18.9] },
  // ---- 拖车上的小艇（船厂掩体部件）
  { type: 'dinghy_trailer', pos: [22.1, 0, -27.7] },
  // ---- 船厂之外的码头（镜像到长码头之外）：码头闸口 + 舷梯、步道、指状栈桥、船只
  ...marina(),
];

// 码头布局（Alpha 半侧，x > 24；镜像）。它位于码头工具集防波堤后方（礁石从 x ≈ 38.7 起，堤头在 z 10）、
// 航道标记以南（z 17…22）的水域中：沿 Z 的步道位于 x 26.7…28.5，由 z -37.9 处码头经带闸舷梯抵达，
// 外侧每隔 4.2 m 伸出一根指状栈桥，泊位中停着船（船艉朝步道，船艏朝防波堤，长度 ≤ 8.6 m 以避开礁石），
// 内侧还并排停着一艘 RIB + 皮划艇。
// 也已避让环境中的系泊船只（+X 侧 z 20…29 的渔船；镜像侧 x -26.4…-25.1 的划艇）。
function marina() {
  const P = Math.PI, out = [], SEA = -1.6, WX = 27.6, WW = 1.8, Z0 = -38.8, Z1 = 4.0;
  out.push({ type: 'marina_gate', pos: [24.0, 0, -37.9], run: 3.3, width: 1.4 });
  out.push({ type: 'marina_pontoon', pos: [WX, 0, Z0], rotY: -P / 2, length: Z1 - Z0, width: WW, unit: 4.3,
    piles: [{ s: 3.4, side: 1 }, { s: 20.5, side: 1 }, { s: 33.2, side: 1 }, { s: 42.2, side: 1 }],
    pedestals: [7.5, 15.9, 24.3, 32.7], boxes: [12.0, 29.0], rings: [5.0, 38.2], kayaks: 36.2 });
  const fingers = [];
  for (let k = 0; k <= 9; k++) fingers.push(-35.5 + k * 4.2);
  for (const z of fingers) out.push({ type: 'marina_pontoon', pos: [WX + WW / 2, 0, z], length: 4.8, width: 0.7, unit: 2.4, cleatSides: [-1, 1], piles: [{ s: 4.95, side: 0, h: 2.8 }] });
  const berths = [
    ['yacht_sail', 7.8, 'SALT SPRAY'], ['yacht_sail', 7.4, 'KITTIWAKE'], ['yacht_motor', 7.6, 'REEL TIME'], ['yacht_sail', 7.8, 'HALCYON'], ['yacht_sail', 7.6, 'PIPIT'],
    ['boat_fishing', 7.6, 'MARY ANN'], ['yacht_sail', 7.2, 'TERN'], ['yacht_sail', 7.9, 'MARGUERITE'], ['yacht_motor', 7.4, 'SEA BISCUIT'],
  ];
  berths.forEach(([type, L, name], k) => {
    const z = -33.4 + k * 4.2;
    out.push({ type, pos: [WX + WW / 2 + 0.5 + L / 2, SEA, z + (k % 2 ? 0.12 : -0.12)], rotY: P / 2 + ((k % 3) - 1) * 0.015, length: L, name, fenderSide: k % 2 ? -1 : 1 });
  });
  // 沿步道内侧停靠（侧面对向场地）
  out.push({ type: 'boat_rib', pos: [25.58, SEA, -24.6], rotY: 0.02, length: 4.0 });
  out.push({ type: 'boat_rib', pos: [25.58, SEA, -9.8], rotY: P - 0.02, length: 4.0, color: '#e9703a' });
  return out;
}
