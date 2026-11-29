// 地图选择美术（菜单流）：每张地图 × 每个时段一张主图，从真实游戏渲染 —— 演示模式
// 在该地图启动，隐藏所有角色，清除墨水 / 投射物 / 特效，使用静态电影摄像机、固定世界
// 时钟 —— 然后以 2 倍超采样直接从 WebGL canvas 截取（不含 DOM UI）并保存为 WebP。
//
// 用法：node tools/stage-shots.mjs [--only halyard[,kelpline]] [--time day|dusk] [--out assets/stages] [--scratch]
//                                   [--dsf 2] [--cams cams.json|'{json}'] [--no-contact] [--base http://localhost:8490]
//   --only     地图 id（逗号分隔）；默认：MAPS 中的每张地图（新地图会自动纳入）
//   --time     单个时段；默认：TIMES 中的每一项
//   --out      输出文件夹（默认 assets/stages）；其中的 manifest.json 列出存在的每个地图 × 时段文件
//   --scratch  写入 /private/tmp/menus/stages/ 而不是 --out（迭代摄像机而不改动 assets/）
//   --dsf      超采样 = 设备缩放因子：游戏渲染 1920×1080 × dsf，然后对帧降采样
//              （默认 2 → 3840×2160；GPU 吃力时用 1.5）
//   --cams     摄像机探索：{"<stage>": [cam, ...]}（cam 同下方 SHOTS，或 { pos, dir: [yaw°, pitch°],
//              fov }）将每张地图的每个候选渲染到 /private/tmp/menus/stages/explore/，另生成一张带编号的
//              拼图，每张地图 × 每个时段一张
//   --verbose  打印游戏页面的每条控制台错误/警告（默认隐藏已知的截图噪声）
// 输出：<out>/<id>-<time>.webp（1920×1080，q ≈ 0.86，保持在 ≤ 约 350 KB）、<out>/<id>-<time>-sm.webp（640×360，
//          q ≈ 0.82）、<out>/manifest.json，以及一张审阅拼图 /private/tmp/menus/stages/contact.png（其中
//          约 1100×520 的 `object-fit: cover` 主图区域不调暗显示；其外全部调暗）。
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAPS, TIMES, TEAM_PALETTES } from '../src/config.js';

// ------------------------------------------------------------------------------------------------ 摄像机表
// 世界单位米：场地地面 y = 0，海面 y = -1.6，Alpha 队出生点在 -Z。太阳位于西 / 西南方，
// 所有主题均如此（白天方位角 222° 仰角 43°，黄金时刻 194°/28°，日落 206°/15° —— 方位角从 +X 向 +Z 测量），城市天际线
// 和摩天轮在东侧（+X），带起重机的集装箱港在东南，悬索桥在西北。
//   pos / look  摄像机位置和注视点。白天和黄昏使用同一个摄像机（地图选择 UI 在两者之间
//               交叉淡化，因此两张图必须完全对齐）。
//   orbit       可代替 pos：摄像机绕 `look` 的 [方位角°, 仰角°, 距离]
//   fov         水平视野角（度，16:9 —— 游戏的 settings.fov）
//   t           该镜头的世界时钟（秒）：水面、云、海鸥、帆船、闪烁灯在白天
//               和黄昏都一致
//   palette     队伍调色板 id（config TEAM_PALETTES），用于队伍配色的场景陈设（横幅、彩旗、垫子）
// 主图区域显示 16:9 画面中间约 2.2:1 的带状区域（object-fit: cover），因此请将主体保持在
// 画面高度约 10% 到约 90% 之间。
// 三者都是：低角度 3/4 俯视（摄像机高 12.5–16 m，下俯 7–9°，地平线约在顶部下方 25–32%），位置刚出
// 场地一角，各自看向不同的背景地标，太阳在侧面或后方（绝不朝向
// 太阳 —— 黄昏时会令海面和地面过曝）。
const SHOTS = {
  // Tidewater Plaza —— 从 Alpha 小亭一角外（东南）朝西北望向铺砖广场：Bravo 的薰衣草色甲板 +
  // 棕榈在前景，中央塔在画面中部，TIDEMARK 出生墙在后方，悬索桥
  // 横跨身后的海湾。阳光从右侧来（黄昏有金色轮廓光，桥灯亮起）。
  tidewater: { pos: [36, 12.5, -30], look: [-3.07, 5.19, 14.95], fov: 62, t: 40, palette: 'tangerine-cobalt' },
  // Kelpline Terminal —— 从 Bravo 堆场外（西北）朝东南看：沟槽上方的钢制龙门架甲板 + 格栅桥
  // 在画面中部，KRAKEN 集装箱堆和 Alpha 出生墙在后方，集装箱港的三台起重机正位于其
  // 上方。阳光从左来。（高度使 Bravo 位于 (-10.2, 23) 的青色集装箱刚好在底边之下。）
  kelpline: { pos: [-26, 14.5, 38], look: [6.38, 6.36, -11.85], fov: 60, t: 40, palette: 'tangerine-cobalt' },
  // Halyard Marina —— 从 Alpha 码头以西的水面上方朝东北沿渡轮看去：KRAKEN LINES 船体侧面、
  // 驾驶室 + 烟囱居中，两艘拖船架在墩上分列两侧，Alpha 船屋在前方，Bravo 会所
  // （HALYARD MARINA 招牌）在右后方，海湾对岸是城市天际线（黄昏窗户亮起）。阳光在左后方。
  // （x/z 横向微调 3 m，使位于 (-15.5, -38.5) 的码头棕榈不进入左下角。）
  halyard: { pos: [-41, 16, -43], look: [-0.55, 6.92, 0.38], fov: 58, t: 40, palette: 'tangerine-cobalt' },
};
// 表中缺失的地图会依据其布局边界（在页面中计算）获得通用的 3/4 俯视视角。
const FALLBACK = { pos: null, look: null, fov: 60, t: 40, palette: 'tangerine-cobalt' };

// ------------------------------------------------------------------------------------------------ 选项
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCRATCH = '/private/tmp/menus/stages';
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const flag = (k) => args.includes('--' + k);
const BASE = opt('base', 'http://localhost:8490').replace(/\/$/, '');
const DSF = +opt('dsf', 2);
const W = 1920, H = 1080, SW = 640, SH = 360;
const Q_BIG = 0.86, Q_SM = 0.82, MAX_BIG = 350 * 1024;
const outOpt = opt('out', 'assets/stages');
const OUT = flag('scratch') ? SCRATCH : (isAbsolute(outOpt) ? outOpt : resolve(ROOT, outOpt));
const only = opt('only', null)?.split(',').map((s) => s.trim()).filter(Boolean);
const timeOpt = opt('time', null);
const camsOpt = opt('cams', null);
const EXPLORE = camsOpt ? JSON.parse(existsSync(camsOpt) ? readFileSync(camsOpt, 'utf8') : camsOpt) : null;

const stages = MAPS.filter((m) => (!only || only.includes(m.id)) && (!EXPLORE || EXPLORE[m.id]));
const times = TIMES.filter((t) => !timeOpt || t === timeOpt);
if (only) for (const id of only) if (!MAPS.find((m) => m.id === id)) console.warn(`unknown stage "${id}" (MAPS: ${MAPS.map((m) => m.id).join(', ')})`);
if (!stages.length || !times.length) { console.error('nothing to render'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kb = (n) => `${Math.round(n / 1024)} KB`;
const DEG = Math.PI / 180;

// 将表格 / 探索条目解析为具体摄像机（pos 可能保持为 null → 页面中使用通用回退）
function camFor(c) {
  const cam = { ...FALLBACK, ...c };
  if (cam.dir && cam.pos) {   // 探索：[yaw°, pitch°] 从 pos 出发（yaw 从 +X 向 +Z，pitch < 0 为俯视）
    const [yaw, pitch] = cam.dir;
    cam.look = [cam.pos[0] + Math.cos(pitch * DEG) * Math.cos(yaw * DEG) * 60, cam.pos[1] + Math.sin(pitch * DEG) * 60, cam.pos[2] + Math.cos(pitch * DEG) * Math.sin(yaw * DEG) * 60];
  }
  if (cam.orbit && cam.look) {
    const [az, el, d] = cam.orbit;
    cam.pos = [cam.look[0] + Math.cos(el * DEG) * Math.cos(az * DEG) * d, cam.look[1] + Math.sin(el * DEG) * d, cam.look[2] + Math.cos(el * DEG) * Math.sin(az * DEG) * d];
  }
  cam.paletteObj = TEAM_PALETTES.find((p) => p.id === cam.palette) || TEAM_PALETTES[0];
  return cam;
}

// ------------------------------------------------------------------------------------------------ 页内截图
// 在游戏页面内运行。冻结实时循环、清理画面，然后对每个摄像机：在该机位稳定、
// 再次清理、固定世界时钟，通过 debug.step 渲染一帧，并在同一任务中抓取绘制缓冲区
// （preserveDrawingBuffer 已关闭 —— 缓冲区仅在帧被合成前有效）。
async function captureInPage(P) {
  const g = window.__inkwave, G = window.__G;
  const V = g.rig.camera.position.constructor;
  g.debug.freeze();
  g.shotT = 1e9;              // 演示导演从不切到其他镜头
  g.attractT = -1e9;          // ... 也从不重开演示回合
  g.debug.freezeBots();
  // 所有角色永久隐藏（重生会调用 setVisible(true)）；被击倒者也不得重生（重生落入时的水花）
  for (const a of G.actors) {
    const c = a.character;
    c.setVisible(false);
    c.setVisible = function () { this.visible = false; this.root.visible = false; };
    if (!a.alive) a.respawnTimer = 1e9;
  }
  if (g.fxHooks) g.fxHooks.enabled = false;   // 无环境海沫 / 羽毛 / 拖尾
  // 敌人靠近时出生屏障会发光 —— 隐藏的机器人不得改变外观
  if (g.decor && !g.decor.__stageShot) {
    const du = g.decor.update.bind(g.decor);
    g.decor.update = (dt) => { du(dt); for (const p of g.decor.pads || []) p.barMat.uniforms.uAlpha.value = 0.12; };
    g.decor.__stageShot = true;
  }
  for (const id of ['ui-root', 'fade']) { const el = document.getElementById(id); if (el) el.style.display = 'none'; }
  const clean = () => { G.projectiles.clear(); G.fx.clear?.(); G.paint.clear(); };
  const B = G.level.bounds;
  const out = [];
  let lastPal = null;
  for (const cam of P.cams) {
    if (cam.paletteObj && cam.paletteObj.id !== lastPal) { g._setPalette(cam.paletteObj); lastPal = cam.paletteObj.id; }
    const pos = cam.pos ? new V(...cam.pos) : new V(B.minX - 0.6 * (B.maxX - B.minX), 0.3 * (B.maxZ - B.minZ), B.minZ * 0.6);
    const look = cam.look ? new V(...cam.look) : new V(0, 0, (B.minZ + B.maxZ) / 2);
    G.settings.fov = cam.fov;
    const aim = () => { g.rig.trauma = 0; g.rig._traumaIn = 0; g.rig.cinematic(pos, pos, look, look, 1e6); };
    clean(); aim();
    g.debug.step(P.settleMs);                  // 水面、云、涂色图集、阴影在此机位稳定
    // 最终帧：再次清理、固定时钟（白天 + 黄昏一致）、渲染一次；若在这
    // 两个模拟帧中有什么涂到了地面（被冻结的机器人延迟松开蓄能枪扳机 / 落地砸击），则清理后再渲染
    let inked = 0;
    for (let k = 0; k < 4; k++) {
      clean(); aim();
      G.time = cam.t; G.env.time = cam.t; if (g.decor) g.decor.time = cam.t;
      g.debug.step(34);                        // 2 个模拟帧，渲染一次
      const cov = G.paint.coverage?.() || [0, 0];
      inked = cov[0] + cov[1];
      if (!(inked > 0) && !(G.projectiles.list?.length > 0)) break;
    }
    // ---- 抓取 + 降采样（与渲染同一任务）
    const src = G.renderer.domElement;
    const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; return [c, x]; };
    const [big, bx] = mk(P.W, P.H);
    bx.drawImage(src, 0, 0, P.W, P.H);
    const [half, hx] = mk(P.W / 2, P.H / 2);
    hx.drawImage(big, 0, 0, P.W / 2, P.H / 2);
    const [sm, sx] = mk(P.SW, P.SH);
    sx.drawImage(half, 0, 0, P.SW, P.SH);
    const enc = (cv, q, max) => {
      for (;;) {
        const url = cv.toDataURL('image/webp', q);
        const bytes = Math.floor(((url.length - url.indexOf(',') - 1) * 3) / 4);
        if (!max || bytes <= max || q <= 0.7) return { url, q, bytes };
        q = Math.round((q - 0.02) * 100) / 100;
      }
    };
    // 全黑 / 纯色帧表示截图失败（上下文丢失、缓冲区已被合成）
    const probe = sx.getImageData(0, 0, P.SW, P.SH).data;
    let mn = 255, mx = 0;
    for (let i = 0; i < probe.length; i += 4 * 97) { const l = probe[i] + probe[i + 1] + probe[i + 2]; if (l < mn) mn = l; if (l > mx) mx = l; }
    out.push({
      big: enc(big, P.qBig, P.maxBig), sm: enc(sm, P.qSm, 0),
      buffer: [src.width, src.height], range: mx - mn, inked,
      pos: pos.toArray().map((v) => +v.toFixed(2)), look: look.toArray().map((v) => +v.toFixed(2)), fov: cam.fov,
    });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ 浏览器
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', `--window-size=${W},${H}`],
  defaultViewport: { width: W, height: H, deviceScaleFactor: DSF },
  protocolTimeout: 600000,
});

const READY = "window.__inkwave && __inkwave.menus && __inkwave.menus.current === 'main' && window.__G && __G.level && __G.env";

// 启动一张地图 × 一个时段；启动失败（共享开发服务器可能正在保存）会在一分钟后重试。
async function boot(id, time) {
  const url = `${BASE}/?map=${encodeURIComponent(id)}&time=${time}&skipTitle`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const page = await browser.newPage();
    const logs = [];
    page.on('console', (m) => { const t = m.type(); if (t === 'error' || t === 'warn' || t === 'warning') logs.push(`[${t}] ${m.text()}`); });
    page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
    // 本次运行使用 ultra 画质，在任何游戏脚本读取前设置（全新的无头配置）
    await page.evaluateOnNewDocument(() => {
      try {
        const k = 'inkwave.settings';
        const s = JSON.parse(localStorage.getItem(k) || '{}') || {};
        localStorage.setItem(k, JSON.stringify({ ...s, quality: 'ultra', fovMode: 'h', shadows: true, bloom: true }));
      } catch { /* 不使用存储 */ }
    });
    const t0 = Date.now();
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 180000 });
      await page.waitForFunction(`(${READY}) || (document.getElementById('boot-error') && document.getElementById('boot-error').style.display === 'block')`, { timeout: 180000, polling: 250 });
      const err = await page.evaluate(() => { const e = document.getElementById('boot-error'); return e && e.style.display === 'block' ? e.textContent : null; });
      if (err) throw new Error(err);
      const stub = logs.find((l) => /failed to load|using stub|prop kit failed|props failed/.test(l));
      if (stub) throw new Error('module failed to load: ' + stub.slice(0, 200));
      return { page, logs, bootMs: Date.now() - t0 };
    } catch (e) {
      console.log(`  ${id}/${time}: boot failed (${e.message.split('\n')[0]})${attempt < 3 ? ' — retrying in 60 s' : ' — giving up'}`);
      if (logs.length) console.log('    ' + logs.slice(0, 8).join('\n    '));
      await page.close().catch(() => {});
      if (attempt < 3) await sleep(60000);
    }
  }
  return null;
}

const dataOf = (url) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
// 游戏页面的控制台错误/警告（GPU 停滞/回读提示来自我们自己的 canvas 截图）
const printLogs = (logs, tag) => {
  const shown = flag('verbose') ? logs : logs.filter((l) => !/favicon|preload|GPU stall|ReadPixels|WebGL-/.test(l));
  if (shown.length) console.log(`  console (${tag}):\n    ` + shown.slice(0, 20).join('\n    '));
};
const show = (f) => { const r = relative(ROOT, f); return r && !r.startsWith('..') ? r : f; };

// ------------------------------------------------------------------------------------------------ 运行
mkdirSync(OUT, { recursive: true });
mkdirSync(SCRATCH, { recursive: true });
const tStart = Date.now();
const results = [];
const exploreSheets = [];
for (const map of stages) {
  for (const time of times) {
    const cams = (EXPLORE ? EXPLORE[map.id] : [SHOTS[map.id] || FALLBACK]).map(camFor);
    process.stdout.write(`${map.id}/${time}: booting… `);
    const b = await boot(map.id, time);
    if (!b) { results.push({ id: map.id, time, error: 'boot failed' }); continue; }
    console.log(`ready in ${(b.bootMs / 1000).toFixed(1)} s`);
    let shots;
    const t0 = Date.now();
    try {
      shots = await b.page.evaluate(captureInPage, { cams, settleMs: 1500, W, H, SW, SH, qBig: Q_BIG, qSm: Q_SM, maxBig: MAX_BIG });
    } catch (e) {
      console.log(`  capture failed: ${e.message}`);
      printLogs(b.logs, `${map.id}/${time}`);
      await b.page.close().catch(() => {});
      results.push({ id: map.id, time, error: 'capture failed' });
      continue;
    }
    const capMs = Date.now() - t0;
    printLogs(b.logs, `${map.id}/${time}`);
    await b.page.close().catch(() => {});
    if (EXPLORE) {
      const dir = join(SCRATCH, 'explore');
      mkdirSync(dir, { recursive: true });
      const files = shots.map((s, i) => {
        const f = join(dir, `${map.id}-${time}-c${i}.webp`);
        writeFileSync(f, dataOf(s.big.url));
        console.log(`  c${i}: pos ${JSON.stringify(s.pos)} look ${JSON.stringify(s.look)} fov ${s.fov} · ${kb(s.big.bytes)}${s.range < 30 ? ' · WARNING: flat frame' : ''}`);
        return { f, label: `c${i} · pos ${s.pos.join(', ')} · look ${s.look.join(', ')} · fov ${s.fov}`, url: s.big.url };
      });
      console.log(`  capture + encode ${(capMs / 1000).toFixed(1)} s for ${shots.length} camera(s)`);
      exploreSheets.push({ name: `${map.id}-${time}-sheet.png`, files });
      continue;
    }
    const s = shots[0];
    const big = join(OUT, `${map.id}-${time}.webp`), sm = join(OUT, `${map.id}-${time}-sm.webp`);
    writeFileSync(big, dataOf(s.big.url));
    writeFileSync(sm, dataOf(s.sm.url));
    console.log(`  ${show(big)}  ${kb(s.big.bytes)} (q ${s.big.q})  ·  -sm ${kb(s.sm.bytes)} (q ${s.sm.q})  ·  buffer ${s.buffer.join('×')}  ·  capture + encode ${(capMs / 1000).toFixed(1)} s${s.range < 30 ? '  ·  WARNING: flat frame' : ''}${s.inked > 0 ? '  ·  WARNING: ink in frame' : ''}`);
    results.push({ id: map.id, time, big, sm, bytes: s.big.bytes, smBytes: s.sm.bytes, q: s.big.q, bigUrl: s.big.url, cam: { pos: s.pos, look: s.look, fov: s.fov } });
  }
}

// ------------------------------------------------------------------------------------------------ 清单
if (!EXPLORE) {
  const rel = relative(ROOT, OUT);
  const webPath = (f) => (rel && !rel.startsWith('..') ? `${rel.split('\\').join('/')}/${f}` : f);
  const manifest = {};
  for (const m of MAPS) {
    for (const t of TIMES) {
      if (!existsSync(join(OUT, `${m.id}-${t}.webp`))) continue;
      (manifest[m.id] || (manifest[m.id] = {}))[t] = { src: webPath(`${m.id}-${t}.webp`), sm: webPath(`${m.id}-${t}-sm.webp`) };
    }
  }
  manifest.generated = new Date().toISOString();
  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`manifest: ${show(join(OUT, 'manifest.json'))}`);
}

// ------------------------------------------------------------------------------------------------ 审阅拼图
// 主图区域裁剪：1100×520 配 object-fit: cover 显示 1080 px 高度中间的 (1920 / (1100/520)) px。
const BAND = W / (1100 / 520) / H;   // 约为画面高度的 0.84
async function sheet(file, cells, cols, cw, thumbs) {
  const ch = Math.round((cw * 9) / 16), pad = (1 - BAND) / 2;
  const pageW = cols * (cw + 14) + 14, tw = Math.floor((pageW - 28 - 5 * 10) / 6);   // 列表缩略图：每行 6 张
  const cell = (c) => `<figure><div class="img"><img src="${c.url}"><i style="top:0;height:${(pad * 100).toFixed(2)}%"></i><i style="bottom:0;height:${(pad * 100).toFixed(2)}%"></i></div><figcaption>${c.label}</figcaption></figure>`;
  const html = `<!doctype html><html><head><style>
    body{margin:0;background:#101217;color:#e8eaf0;font:500 15px/1.3 -apple-system,system-ui,sans-serif}
    .grid{display:grid;grid-template-columns:repeat(${cols},${cw}px);gap:14px;padding:14px}
    figure{margin:0} .img{position:relative;width:${cw}px;height:${ch}px;overflow:hidden;border-radius:6px}
    .img img{width:100%;height:100%;display:block} .img i{position:absolute;left:0;right:0;background:rgba(8,10,14,.55)}
    figcaption{padding:6px 2px 0;opacity:.85}
    .thumbs{display:flex;gap:10px;padding:0 14px 14px;flex-wrap:wrap} .thumbs figure{width:${tw}px} .thumbs figure img{width:${tw}px;height:${Math.round((tw * 9) / 16)}px;display:block;border-radius:4px}
    .thumbs figcaption{font-size:13px}
  </style></head><body><div class="grid">${cells.map(cell).join('')}</div>
  ${thumbs ? `<div class="thumbs">${thumbs.map((t) => `<figure><img src="${t.url}"><figcaption>${t.label}</figcaption></figure>`).join('')}</div>` : ''}
  </body></html>`;
  const page = await browser.newPage();
  await page.setViewport({ width: pageW, height: 400, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))));
  await page.screenshot({ path: file, fullPage: true });
  await page.close();
  console.log(`sheet: ${file}`);
}

if (EXPLORE) {
  for (const s of exploreSheets) await sheet(join(SCRATCH, 'explore', s.name), s.files, 2, 900);
} else if (!flag('no-contact')) {
  // 输出文件夹中存在的每个地图 × 时段（不只是本次运行），每行 白天 | 黄昏，+ 列表缩略图
  const cells = [], thumbs = [];
  for (const m of MAPS) {
    for (const t of TIMES) {
      const f = join(OUT, `${m.id}-${t}.webp`), fs = join(OUT, `${m.id}-${t}-sm.webp`);
      if (!existsSync(f)) continue;
      cells.push({ url: 'data:image/webp;base64,' + readFileSync(f).toString('base64'), label: `${m.name} · ${t} · ${kb(statSync(f).size)}` });
      if (existsSync(fs)) thumbs.push({ url: 'data:image/webp;base64,' + readFileSync(fs).toString('base64'), label: `${m.id}-${t}-sm · ${kb(statSync(fs).size)}` });
    }
  }
  if (cells.length) await sheet(join(SCRATCH, 'contact.png'), cells, 2, 960, thumbs);
}

await browser.close();
const failed = results.filter((r) => r.error);
console.log(`done in ${((Date.now() - tStart) / 1000).toFixed(1)} s${failed.length ? ` — FAILED: ${failed.map((r) => `${r.id}/${r.time} (${r.error})`).join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
