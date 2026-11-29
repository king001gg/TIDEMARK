// 程序化墙面壁画 / 标识，绘制到一张 canvas 图集中，关卡着色器在墨水层
// 下方采样。第 0-3 行是原有的可平铺 2048x256 条带（id 0-3，像素未变）；其下方是
// Halyard Marina 的贴面装饰（id 4+：渡轮汽车甲板的地面标线和船舱涂装）。放置表
// 保存在 texture.userData.murals 上（按壁画 id 索引），由 levelMaterial.js 读取：
//   rect  [u0, uw, v0, vh]     纹理空间中的图集矩形（v 从底部起：CanvasTexture 会翻转 Y）
//   place [x0, xLen, y0, yLen] 其在面上以米为单位的位置（面 u / v）；xLen < 0 = 每
//                              -xLen 个面高度重复的条带（原有行），yLen <= 0 = 整个面高度
//   fx    [weather, chip]      表面漆面斑驳的透出程度 / 其掉漆 + 剥落对壁画的切割程度
import * as THREE from 'three';

const W = 2048, RH = 256, ROWS = 4, H = 2048;
const NAVY = '#27304d', CORAL = '#ec7a6b', TEAL = '#3fa8a2', MUSTARD = '#eec35c', CREAM = '#fbf5e8', SKY = '#7cc6e6';

// Halyard 贴花：canvas 矩形（px）+ 面尺寸（m）。甲板上 64 px/m，船舱上 96 px/m。
export const MURAL = { deck: 4, cabinSide: 5, cabinEnd: 6 };
const DECK = { x: 0, y: 1040, w: 2048, h: 640, m: [32, 10] };           // 渡轮甲板顶面：32 x 10 m
const CSIDE = { x: 0, y: 1696, w: 1248, h: 240, m: [13, 2.5] };         // 渡轮船舱 ±Z 面：13 x 2.5 m
const CEND = { x: 1264, y: 1696, w: 557, h: 240, m: [5.8, 2.5] };      // 渡轮船舱 ±X 面：5.8 x 2.5 m

export async function createMuralTexture() {
  try { await Promise.all([document.fonts.load('120px "Titan One"'), document.fonts.load('800 100px Rubik')]); } catch { /* 后备字体 */ }
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  const font = (px) => `${px}px "Titan One", "Arial Black", sans-serif`;
  drawBanner(g, 0, font);
  drawChevrons(g, RH, font);
  drawShop(g, RH * 2, font);
  drawShipping(g, RH * 3, font);
  drawCarDeck(g, DECK);
  drawCabinSide(g, CSIDE);
  drawCabinEnd(g, CEND);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.wrapS = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  const rect = (r) => [r.x / W, r.w / W, 1 - (r.y + r.h) / H, r.h / H];
  const murals = [0, 1, 2, 3].map((id) => ({ rect: [0, 1, 1 - (id + 1) * RH / H, RH / H], place: [0, -8, 0, 0], fx: [0, 0] }));
  murals[MURAL.deck] = { rect: rect(DECK), place: [0, DECK.m[0], 0, DECK.m[1]], fx: [1, 1] };
  murals[MURAL.cabinSide] = { rect: rect(CSIDE), place: [0, CSIDE.m[0], 0, CSIDE.m[1]], fx: [0.85, 1] };
  murals[MURAL.cabinEnd] = { rect: rect(CEND), place: [0, CEND.m[0], 0, CEND.m[1]], fx: [0.85, 1] };
  tex.userData.murals = murals;
  return tex;
}

function blob(g, x, y, r, seed, color) {
  g.fillStyle = color;
  g.beginPath();
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const rr = r * (1 + 0.12 * Math.sin(a * 3 + seed) + 0.08 * Math.sin(a * 7 + seed * 2));
    const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.fill();
}

function squid(g, x, y, s, color, eye = CREAM) {
  // 一个小鱿鱼图标（外套膜 + 鳍 + 触手 + 眼睛）
  g.save(); g.translate(x, y); g.scale(s, s);
  g.fillStyle = color;
  g.beginPath(); g.moveTo(0, -60); g.bezierCurveTo(34, -40, 34, 10, 26, 22); g.lineTo(-26, 22); g.bezierCurveTo(-34, 10, -34, -40, 0, -60); g.fill();
  g.beginPath(); g.moveTo(-18, -44); g.lineTo(-46, -30); g.lineTo(-22, -22); g.fill();
  g.beginPath(); g.moveTo(18, -44); g.lineTo(46, -30); g.lineTo(22, -22); g.fill();
  for (let i = 0; i < 5; i++) { g.beginPath(); g.ellipse(-20 + i * 10, 34, 5, 14, (i - 2) * 0.15, 0, Math.PI * 2); g.fill(); }
  g.fillStyle = eye; g.beginPath(); g.ellipse(-10, 2, 7, 9, 0, 0, Math.PI * 2); g.ellipse(10, 2, 7, 9, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = NAVY; g.beginPath(); g.arc(-9, 4, 3.5, 0, Math.PI * 2); g.arc(11, 4, 3.5, 0, Math.PI * 2); g.fill();
  g.restore();
}

// 第 0 行：用于后墙的大型 “TIDEMARK” 横幅
function drawBanner(g, y0, font) {
  g.save(); g.translate(0, y0);
  // 条纹带
  g.fillStyle = NAVY; g.fillRect(0, 150, W, 70);
  g.fillStyle = MUSTARD; g.fillRect(0, 150, W, 10);
  g.fillStyle = CORAL; g.fillRect(0, 214, W, 8);
  for (let k = 0; k < 2; k++) {
    const ox = k * 1024;
    blob(g, ox + 170, 120, 88, 1 + k, TEAL);
    squid(g, ox + 170, 128, 1.25, CREAM, NAVY);
    g.font = font(150);
    g.textBaseline = 'alphabetic';
    g.lineJoin = 'round';
    g.lineWidth = 22; g.strokeStyle = CREAM; g.strokeText('TIDEMARK', ox + 300, 186);
    g.fillStyle = NAVY; g.fillText('TIDEMARK', ox + 300, 186);
    g.fillStyle = CORAL; g.fillText('TIDEMARK', ox + 294, 180);
    g.font = font(34); g.fillStyle = CREAM; g.fillText('TURF WAR  •  TIDEWATER PLAZA', ox + 320, 205 + 2);
    // 墨斑点缀
    blob(g, ox + 960, 70, 26, 5 + k, MUSTARD);
    blob(g, ox + 925, 110, 12, 7 + k, MUSTARD);
  }
  g.restore();
}

// 第 1 行：用于分隔墙的粗人字箭头 + 危险条纹
function drawChevrons(g, y0, font) {
  g.save(); g.translate(0, y0);
  g.fillStyle = TEAL; g.fillRect(0, 60, W, 140);
  g.fillStyle = CREAM;
  for (let x = 0; x < W; x += 128) {
    g.beginPath(); g.moveTo(x + 20, 80); g.lineTo(x + 70, 80); g.lineTo(x + 110, 130); g.lineTo(x + 70, 180); g.lineTo(x + 20, 180); g.lineTo(x + 60, 130); g.closePath(); g.fill();
  }
  g.fillStyle = NAVY; g.fillRect(0, 60, W, 8); g.fillRect(0, 192, W, 8);
  g.restore();
}

// 第 2 行：售货亭招牌
function drawShop(g, y0, font) {
  g.save(); g.translate(0, y0);
  for (let k = 0; k < 2; k++) {
    const ox = k * 1024;
    g.fillStyle = CORAL; roundRect(g, ox + 40, 30, 944, 150, 40); g.fill();
    g.fillStyle = CREAM; roundRect(g, ox + 54, 44, 916, 122, 30); g.fill();
    g.font = font(92); g.fillStyle = NAVY; g.textBaseline = 'middle';
    g.fillText('TIDE SNACKS', ox + 250, 108);
    // 冰淇淋鱿鱼图标
    g.fillStyle = MUSTARD; g.beginPath(); g.moveTo(ox + 140, 150); g.lineTo(ox + 110, 90); g.lineTo(ox + 170, 90); g.closePath(); g.fill();
    squid(g, ox + 140, 86, 0.7, CORAL, CREAM);
    // 雨棚扇形边
    for (let x = 0; x < 1024; x += 64) { g.fillStyle = (x / 64) % 2 ? CREAM : CORAL; g.beginPath(); g.arc(ox + x + 32, 212, 30, 0, Math.PI); g.fill(); }
  }
  g.restore();
}

// 第 3 行：用于集装箱的航运公司标志
function drawShipping(g, y0, font) {
  g.save(); g.translate(0, y0);
  for (let k = 0; k < 2; k++) {
    const ox = k * 1024;
    g.font = font(110); g.textBaseline = 'middle';
    g.fillStyle = 'rgba(251,245,232,0.92)';
    g.fillText('KRAKEN', ox + 140, 110);
    g.font = font(44); g.fillText('LINES  ~  SEA FREIGHT', ox + 150, 190);
    // 触手波浪
    g.strokeStyle = 'rgba(251,245,232,0.92)'; g.lineWidth = 16; g.lineCap = 'round';
    g.beginPath(); g.moveTo(ox + 40, 140); g.bezierCurveTo(ox + 70, 60, ox + 120, 200, ox + 110, 70); g.stroke();
    g.beginPath(); g.arc(ox + 105, 64, 12, 0, Math.PI * 2); g.stroke();
  }
  g.restore();
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

// ------------------------------------------------------------------------------------------------------------------
// Halyard Marina 贴花
// ------------------------------------------------------------------------------------------------------------------
const K = { navy: '#2f3a57', hull: '#3f5372', teal: '#3f9f97', tealDk: '#2c7a74', white: '#f1ede4', coral: '#df7c66', yellow: '#e2b64c', black: '#2a2c31' };

// 用于磨损处理的简易确定性 RNG
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// 在矩形内制造漆面磨损：许多细小的擦除斑点（磨损、掉漆），几个较大的柔和刮痕，以及可选的
// 沿给定路径的长条擦除笔画（轮胎印）—— 使用 destination-out，因此只会减薄已绘制的部分。
function wear(g, r, { flecks = 2600, fleck = [0.6, 2.4], scuffs = 60, scuff = [6, 22], strokes = [], seed = 1 } = {}) {
  const R = rng(seed);
  g.save();
  g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < flecks; i++) {
    const x = r.x + R() * r.w, y = r.y + R() * r.h, rad = fleck[0] + R() * R() * (fleck[1] - fleck[0]);
    g.fillStyle = `rgba(0,0,0,${0.35 + 0.65 * R()})`;
    g.beginPath(); g.ellipse(x, y, rad * (0.6 + R()), rad * (0.6 + R()), R() * Math.PI, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < scuffs; i++) {
    const x = r.x + R() * r.w, y = r.y + R() * r.h, rad = scuff[0] + R() * (scuff[1] - scuff[0]);
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, `rgba(0,0,0,${0.25 + 0.3 * R()})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  for (const s of strokes) {
    g.strokeStyle = `rgba(0,0,0,${s.a})`; g.lineWidth = s.w; g.lineCap = 'round';
    g.beginPath(); g.moveTo(s.p[0][0], s.p[0][1]); for (const q of s.p.slice(1)) g.lineTo(q[0], q[1]); g.stroke();
  }
  g.restore();
}

// 局部坐标系中的模板文字：在当前变换的 (x, y) 处，沿 +x 方向阅读，`size` = 大写高度单位。
function stencil(g, str, x, y, size, color, { weight = 800, spacing = 0.08, align = 'center', family = 'Rubik' } = {}) {
  g.save();
  g.translate(x, y);
  g.scale(size / 100, size / 100);
  g.font = `${weight} 138px ${family}, "Arial Black", sans-serif`;
  g.textBaseline = 'alphabetic';
  g.fillStyle = color;
  if ('letterSpacing' in g) g.letterSpacing = `${spacing * 100}px`;
  const w = g.measureText(str).width;
  g.fillText(str, align === 'center' ? -w / 2 : 0, 50);
  g.restore();
}

// 渡轮汽车甲板（ferry-deck 块的顶面，u = -x，v = +z）。以世界米绘制：下面的变换将
// 世界 (X, Z) 直接映射到该面，Bravo 端是同一图形旋转 180°（地图的对称性）。
function drawCarDeck(g, r) {
  const S = r.w / r.m[0];                                           // 64 px / m
  const world = (s) => g.setTransform(-S * s, 0, 0, -S * s, r.x + r.w / 2, r.y + r.h / 2);
  const white = 'rgba(241,237,228,0.8)', yellow = 'rgba(226,182,76,0.85)', dark = 'rgba(30,32,36,0.12)';
  g.save();
  g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
  for (const s of [1, -1]) {
    world(s);
    // 每条车道上的轮胎抛光痕迹（细微，位于所有内容之下）
    g.fillStyle = dark;
    for (const zc of [-2.9, 0, 2.9]) for (const o of [-0.8, 0.8]) g.fillRect(6.6, zc + o - 0.14, 9.4, 0.28);
    // 沿两侧舷墙、贯穿整艘船的黄色人行道边线
    g.fillStyle = yellow;
    for (const z of [-4.3, 4.3]) g.fillRect(0.0, z - 0.05, 15.55, 0.1);
    // 汽车甲板上的白色虚线车道分隔线
    g.fillStyle = white;
    for (const z of [-1.45, 1.45]) for (let x = 7.7; x < 15.4; x += 2.4) g.fillRect(x, z - 0.055, Math.min(1.4, 15.4 - x), 0.11);
    // 船舱前的停车线（避开日光甲板楼梯）
    g.fillRect(7.45, -0.8, 0.12, 5.05);
    // 指向坡道的方向箭头
    arrow(g, 9.1, 0.0, 1.9, white);
    arrow(g, 13.75, 2.9, 1.7, white);
    // 带斜线填充的禁停区：楼梯底部和跳板落点
    hatch(g, 12.7, -2.95, 14.05, -0.85, yellow);
    hatch(g, 14.95, -4.6, 15.95, -2.6, yellow);
    // 楼梯区域内的 KEEP CLEAR，供从坡道走来的人阅读（面朝 -X）
    g.save(); g.translate(13.38, -1.9); g.rotate(-Math.PI / 2); stencil(g, 'KEEP CLEAR', 0, 0, 0.19, 'rgba(241,237,228,0.85)', { spacing: 0.1 }); g.restore();
    // 坡道端的车道编号（供上船的司机阅读，面朝 -X）
    for (const [z, n] of [[0, '2'], [2.9, '3']]) { g.save(); g.translate(15.15, z); g.rotate(-Math.PI / 2); stencil(g, n, 0, 0, 0.5, white); g.restore(); }
    // 舷梯落点：开放甲板边缘的黄 / 黑危险带
    hazardBand(g, -1.8, -5.0, 1.8, -4.62);
    // 沿舷墙底部从排水口渗出的锈迹
    for (const x of [7.5, 10.5, 13.5]) {
      const gr = g.createLinearGradient(0, -4.62, 0, -4.1);
      gr.addColorStop(0, 'rgba(120,62,34,0.35)'); gr.addColorStop(1, 'rgba(120,62,34,0)');
      g.fillStyle = gr; g.beginPath(); g.ellipse(x + 0.05, -4.6, 0.32, 0.45, 0, 0, Math.PI); g.fill();
    }
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.restore();
  // 磨损：各处斑点 + 刮痕，车轮轨迹处更重
  const px = (X, Z, s) => [r.x + r.w / 2 - S * X * s, r.y + r.h / 2 - S * Z * s];
  const strokes = [];
  for (const s of [1, -1]) for (const zc of [-2.9, 0, 2.9]) for (const o of [-0.8, 0.8]) strokes.push({ w: S * 0.22, a: 0.3, p: [px(6.6, zc + o, s), px(16, zc + o, s)] });
  wear(g, r, { flecks: 5200, fleck: [0.6, 2.6], scuffs: 140, scuff: [8, 30], strokes, seed: 7 });
}
function arrow(g, x, z, len, color) {                               // 指向 +X，尾端在 x 处
  const sw = 0.32, hw = 0.78, hl = 0.62;
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(x, z - sw / 2); g.lineTo(x + len - hl, z - sw / 2); g.lineTo(x + len - hl, z - hw / 2); g.lineTo(x + len, z);
  g.lineTo(x + len - hl, z + hw / 2); g.lineTo(x + len - hl, z + sw / 2); g.lineTo(x, z + sw / 2); g.closePath(); g.fill();
}
function hatch(g, x0, z0, x1, z1, color) {
  g.save();
  g.beginPath(); g.rect(x0, z0, x1 - x0, z1 - z0); g.clip();
  g.strokeStyle = color; g.lineWidth = 0.12;
  for (let t = -Math.abs(z1 - z0) - 1; t < x1 - x0 + 1; t += 0.42) { g.beginPath(); g.moveTo(x0 + t, z0); g.lineTo(x0 + t + (z1 - z0), z1); g.stroke(); }
  g.restore();
  g.strokeStyle = color; g.lineWidth = 0.1;
  g.strokeRect(x0 + 0.05, z0 + 0.05, x1 - x0 - 0.1, z1 - z0 - 0.1);
}
function hazardBand(g, x0, z0, x1, z1) {
  g.save();
  g.beginPath(); g.rect(x0, z0, x1 - x0, z1 - z0); g.clip();
  g.fillStyle = 'rgba(226,182,76,0.9)'; g.fillRect(x0, z0, x1 - x0, z1 - z0);
  g.fillStyle = 'rgba(42,44,49,0.9)';
  for (let t = x0 - 1; t < x1 + 1; t += 0.36) { g.beginPath(); g.moveTo(t, z0); g.lineTo(t + 0.18, z0); g.lineTo(t + 0.18 + (z1 - z0), z1); g.lineTo(t + (z1 - z0), z1); g.closePath(); g.fill(); }
  g.restore();
}

// Kraken Lines 圆形徽标，浪涛上方有一面帆（渡轮烟囱标记 / 门牌），以原点为中心。
function roundel(g, R) {
  g.fillStyle = K.teal; g.beginPath(); g.arc(0, 0, R, 0, Math.PI * 2); g.fill();
  g.strokeStyle = K.white; g.lineWidth = R * 0.11; g.beginPath(); g.arc(0, 0, R * 0.86, 0, Math.PI * 2); g.stroke();
  // 两道浪上方的帆（主帆 + 前帆）
  g.fillStyle = K.white;
  g.beginPath(); g.moveTo(-R * 0.06, -R * 0.62); g.lineTo(-R * 0.06, R * 0.12); g.lineTo(-R * 0.5, R * 0.12); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(R * 0.04, -R * 0.52); g.quadraticCurveTo(R * 0.46, -R * 0.1, R * 0.42, R * 0.12); g.lineTo(R * 0.04, R * 0.12); g.closePath(); g.fill();
  g.lineWidth = R * 0.1; g.lineCap = 'round'; g.strokeStyle = K.white;
  for (const [y, a] of [[R * 0.3, 1], [R * 0.52, 0.8]]) {
    g.beginPath();
    for (let i = 0; i <= 24; i++) { const x = -R * 0.56 + (i / 24) * R * 1.12; const yy = y + Math.sin(i / 24 * Math.PI * 3) * R * 0.06 * a; if (i) g.lineTo(x, yy); else g.moveTo(x, yy); }
    g.stroke();
  }
}
// 船舱各面共用的涂装带：藏青色裙边、带白色浪峰的青色浪涌、珊瑚色细条纹。
// 面的米制：x 沿面方向，y 从甲板向上（使用调用方设置的变换绘制）。
function liveryBand(g, x0, x1, phase) {
  const crest = (x) => 0.74 + 0.07 * Math.sin((x + phase) * 1.1) + 0.03 * Math.sin((x + phase) * 2.7 + 1.3);
  g.fillStyle = K.navy; g.fillRect(x0, 0, x1 - x0, 0.62);
  g.fillStyle = K.teal;
  g.beginPath(); g.moveTo(x0, 0.5);
  for (let x = x0; x <= x1 + 0.001; x += 0.05) g.lineTo(x, crest(x));
  g.lineTo(x1, 0.5); g.closePath(); g.fill();
  g.strokeStyle = K.white; g.lineWidth = 0.035;
  g.beginPath(); for (let x = x0; x <= x1 + 0.001; x += 0.05) { const y = crest(x) + 0.05; if (x === x0) g.moveTo(x, y); else g.lineTo(x, y); } g.stroke();
  g.fillStyle = K.coral; g.fillRect(x0, 0.955, x1 - x0, 0.03);
}
function faceFrame(g, r) {                                          // 面的米制（x 向右，y 向上）→ 矩形
  const S = r.w / r.m[0];
  g.setTransform(S, 0, 0, -S, r.x, r.y + r.h);
}
function drawCabinSide(g, r) {
  g.save();
  g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
  faceFrame(g, r);
  liveryBand(g, 0, r.m[0], 0);
  // 藏青色裙边中的 HALYARD 字标，两侧是圆形徽标
  g.save(); g.scale(1, -1);                                          // 文字需要 y 向下
  stencil(g, 'HALYARD', r.m[0] / 2, -0.31, 0.34, K.white, { family: '"Titan One"', weight: 400, spacing: 0.12 });
  g.restore();
  for (const x of [r.m[0] / 2 - 2.35, r.m[0] / 2 + 2.35]) { g.save(); g.translate(x, 0.34); g.scale(1, -1); roundel(g, 0.25); g.restore(); }
  g.restore();
  wear(g, r, { flecks: 160, fleck: [0.4, 1.1], scuffs: 22, scuff: [6, 16], seed: 11 });
}
function drawCabinEnd(g, r) {
  g.save();
  g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
  faceFrame(g, r);
  liveryBand(g, 0, r.m[0], 3.7);
  // 日光甲板楼梯左侧 3.8 m 处的大圆形徽标 + 字标
  g.save(); g.translate(1.9, 1.62); g.scale(1, -1); roundel(g, 0.56); g.restore();
  g.save(); g.scale(1, -1);
  stencil(g, 'HALYARD', 1.9, -0.3, 0.3, K.white, { family: '"Titan One"', weight: 400, spacing: 0.1 });
  g.restore();
  g.restore();
  wear(g, r, { flecks: 70, fleck: [0.4, 1.1], scuffs: 10, scuff: [6, 14], seed: 13 });
}
