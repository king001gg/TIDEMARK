// 角色外观目录。鱿鱼崽可能的一切外观：肤色、发型
// （由 character-geo.js getHairStyle(i) 构建）、服装、眼睛颜色、头饰、眉毛和具名预设造型。
// Character 构造函数通过 resolveStyle() 解析造型；更更衣室菜单列出相同的表格。
//
// 仅追加：绝不要重排、删除或更改现有条目的样式 —— 已保存的配置文件和机器人存储的是索引。
// 每张表都有一个平行的 *_NAMES 列表（长度相同、顺序相同）供更更衣室 UI 使用。
//
// 造型是 { hair, skin, outfit, eyes, hat, brows }，全部为整数索引。缺失字段：原来的四个从
// 角色的名字种子推导（因此随机生成的机器人各不相同）；较新的可选字段（hat、brows）默认为 0 = 无 /
// 经典，因此在这些字段存在之前保存的外观永不改变。`randomStyle(rng)` 生成完整外观。

// ---- 肤色：带有精心设计底色的自然色调（皮肤着色器会从基础色添加暖意/光泽） --------
export const SKIN_TONES = [
  '#ffd9c2', // 0 白皙，玫瑰色
  '#eab48e', // 1 浅暖（有雀斑）
  '#b37a52', // 2 小麦色
  '#6e4429', // 3 深棕色
  '#f9e1d3', // 4 瓷白，冷粉底色
  '#d9a577', // 5 蜜色，金调底色
  '#c29a72', // 6 橄榄色，绿金底色
  '#8f5a3a', // 7 栗色，暖红底色
  '#4a2c20', // 8 乌木色，深邃冷底色
];
export const SKIN_NAMES = ['玫瑰', '蜜桃', '小麦', '可可', '瓷白', '蜂蜜', '橄榄', '栗色', '乌木'];

// ---- 服装：T 恤版型、图案语言（图案 → 布料着色器）、协调配色。基础色保持在
// 中性 / 大地色系，使每种队伍墨水（橙色、钴蓝、粉色、薄荷、柠檬、葡萄、水蓝、樱桃、青柠、洋红）
// 都能作为点缀色呈现而不冲突。
export const OUTFITS = [
  { shirt: '#f4f2ec', shorts: '#27304a', shoe: '#272b34', sole: '#f4f2ec', sock: '#f7f7f4', strap: '#30343d', pattern: 0 },
  { shirt: '#2b2e36', shorts: '#cfbb92', shoe: '#f3f2ee', sole: '#c98b4e', sock: '#f7f7f4', strap: '#24262c', pattern: 1 },
  { shirt: '#bfc5cf', shorts: '#1f2127', shoe: '#f3f2ee', sole: '#2a2c33', sock: '#2a2c33', strap: '#2a2c33', pattern: 2 },
  { shirt: '#f2e6c9', shorts: '#3a5683', shoe: '#3a3f4b', sole: '#f4f2ec', sock: '#f7f7f4', strap: '#3a3f4b', pattern: 3 },
  { shirt: '#f3efe4', shorts: '#2c3038', shoe: '#ece9e0', sole: '#c69256', sock: '#f5f4ef', strap: '#2a3550', pattern: 4 },
  { shirt: '#26282e', shorts: '#4a5160', shoe: '#1e2026', sole: '#f2f1ec', sock: '#1e2026', strap: '#1b1d22', pattern: 5 },
  { shirt: '#5f6446', shorts: '#b5a37f', shoe: '#6a5238', sole: '#2b2622', sock: '#e6e0d0', strap: '#3b3a2c', pattern: 6 },
  { shirt: '#ebe4d6', shorts: '#41608f', shoe: '#f2f1ec', sole: '#d9cbb0', sock: '#f7f7f4', strap: '#39404f', pattern: 7 },
  { shirt: '#f2f2ef', shorts: '#23262d', shoe: '#23262d', sole: '#f2f1ec', sock: '#f7f7f4', strap: '#23262d', pattern: 8 },
  { shirt: '#1f2a44', shorts: '#1f2a44', shoe: '#f2f1ec', sole: '#1f2a44', sock: '#f7f7f4', strap: '#161b29', pattern: 9 },
];
export const OUTFIT_NAMES = ['经典滚边T恤', '夜纹细条纹', '插肩跑步衫', 'V 纹T恤', '布列塔尼条纹', '泼墨T恤', '涂地迷彩', '渐变扎染T恤', '职业球衣', '运动外套'];

// ---- 眼睛：虹膜渐变 [顶部, 底部] ---------------------------------------------------------------------------
export const IRIS = [
  ['#ffcf3a', '#ff7a00'], // 0 琥珀
  ['#4ff0dc', '#0b7fb0'], // 1 泻湖蓝
  ['#c9a2ff', '#5b2ad6'], // 2 紫罗兰
  ['#a8f56a', '#1d9a4a'], // 3 青柠
  ['#ffa3cf', '#d0246e'], // 4 玫瑰
  ['#e6b36a', '#6b3a14'], // 5 榛色
  ['#e4f4ff', '#4f7fc4'], // 6 霜蓝
  ['#ff8f6b', '#b3121c'], // 7 余烬
];
export const IRIS_NAMES = ['琥珀', '潟湖', '紫罗兰', '青柠', '玫瑰', '榛褐', '霜蓝', '余烬'];

// ---- 发型：由 character-geo.js 构建（STYLES，顺序相同）。触手头发始终采用队伍墨水色。 ----------
export const HAIR_STYLE_NAMES = ['潮汐', '尖刺', '双尾', '波波', '马尾', '冠羽', '发髻', '侧分'];
export const HAIR_STYLES = HAIR_STYLE_NAMES.length;

// ---- 头饰（可选，`hat`）：由 character-geo.js 构建到头发网格中（HAT_KINDS，顺序相同）。每种造型的
// 触手都在边缘下方重新生根，因此不会穿模；形状位于顶部的造型会切换到帽子变体
// （低马尾、低发髻、较低的双马尾、后掠刘海）。0 = 无。
export const HATS = ['none', 'cap', 'beanie', 'bucket'];
export const HAT_NAMES = ['无', '棒球帽', '毛线帽', '渔夫帽'];

// ---- 眉毛（可选，`brows`）：手绘墨水笔触眉毛的形状。0 = 经典。
export const BROWS = ['classic', 'bold', 'arched', 'straight'];
export const BROW_NAMES = ['经典', '浓眉', '弯眉', '平眉'];

// ---- 具名完整造型（“角色”），更更衣室可一键提供 -----------------------------------------------
export const PRESETS = [
  { id: 'rookie', name: '新手', blurb: '刚下渡轮，滚边 T 恤配长触手。', style: { hair: 0, skin: 0, outfit: 0, eyes: 0, hat: 0, brows: 0 } },
  { id: 'dash', name: '冲刺', blurb: '穿运动外套的短跑选手，翘起的尖刺刘海。', style: { hair: 1, skin: 5, outfit: 9, eyes: 1, hat: 0, brows: 1 } },
  { id: 'pip', name: '皮普', blurb: '双马尾配布列塔尼条纹，总是第一个冲上渡轮甲板。', style: { hair: 2, skin: 4, outfit: 4, eyes: 4, hat: 0, brows: 2 } },
  { id: 'coral', name: '珊瑚', blurb: '渐变扎染，从容不迫。', style: { hair: 3, skin: 3, outfit: 7, eyes: 5, hat: 0, brows: 0 } },
  { id: 'marlo', name: '马洛', blurb: '马尾高扎，球衣在身，准备开战。', style: { hair: 4, skin: 1, outfit: 8, eyes: 7, hat: 0, brows: 1 } },
  { id: 'riptide', name: '激流', blurb: '莫西干冠羽配泼墨 T 恤，张扬得很。', style: { hair: 5, skin: 7, outfit: 5, eyes: 3, hat: 0, brows: 3 } },
  { id: 'nori', name: '海苔', blurb: '渔夫帽下低发髻，涂地迷彩，极有耐心的蓄能枪主。', style: { hair: 6, skin: 6, outfit: 6, eyes: 2, hat: 3, brows: 3 } },
  { id: 'suki', name: '苏琪', blurb: '侧分发型，在大厅里酷到没边。', style: { hair: 7, skin: 8, outfit: 1, eyes: 6, hat: 0, brows: 2 } },
  { id: 'kelp', name: '海带', blurb: '毛线帽季节，全年无休。', style: { hair: 3, skin: 2, outfit: 2, eyes: 3, hat: 2, brows: 0 } },
  { id: 'skipper', name: '船长', blurb: '棒球帽配插肩衫，港口的常客。', style: { hair: 0, skin: 5, outfit: 3, eyes: 0, hat: 1, brows: 1 } },
];

const wrap = (v, n) => ((Math.round(v) % n) + n) % n;
/** 将（可能不完整 / 越界的）造型规范化为有效索引；未指定的字段从种子推导。 */
export function resolveStyle(st = {}, seed = 0) {
  const hair = wrap(st.hair ?? seed % HAIR_STYLES, HAIR_STYLES);
  const skin = wrap(st.skin ?? (seed >> 3) % SKIN_TONES.length, SKIN_TONES.length);
  const outfit = wrap(st.outfit ?? (hair + skin + (seed >> 6)) % OUTFITS.length, OUTFITS.length);
  const eyes = wrap(st.eyes ?? (seed >> 9) % IRIS.length, IRIS.length);
  const hat = wrap(st.hat ?? 0, HATS.length);
  const brows = wrap(st.brows ?? 0, BROWS.length);
  return { ...st, hair, skin, outfit, eyes, hat, brows };
}

/** 完整的随机外观（机器人、更更衣室中的“随机”）。rng() → [0, 1)。约三分之一的随机结果会戴头饰。 */
export function randomStyle(rng = Math.random) {
  const pick = (n) => Math.min(n - 1, (rng() * n) | 0);
  return {
    hair: pick(HAIR_STYLES), skin: pick(SKIN_TONES.length), outfit: pick(OUTFITS.length), eyes: pick(IRIS.length),
    hat: rng() < 0.34 ? 1 + pick(HATS.length - 1) : 0, brows: pick(BROWS.length),
  };
}

/** UI 色块的色板：一个（已解析的）造型的 { skin, eyes: [a, b], shirt, shorts, ... }。 */
export function styleSwatch(st) {
  const s = resolveStyle(st);
  const o = OUTFITS[s.outfit];
  return { skin: SKIN_TONES[s.skin], eyes: IRIS[s.eyes], shirt: o.shirt, shorts: o.shorts, shoe: o.shoe, sock: o.sock, strap: o.strap };
}

/**
 * 将已解析造型的颜色写入角色 uniform 包（makeCharUniforms()）：服装配色 + 图案、
 * 虹膜渐变，以及可选的面部 uniform。Character 构造函数会调用此函数。
 */
export function applyStyleUniforms(u, st) {
  const o = OUTFITS[st.outfit] || OUTFITS[0];
  u.uShirt.value.set(o.shirt); u.uShorts.value.set(o.shorts); u.uShoe.value.set(o.shoe);
  u.uSole.value.set(o.sole); u.uSock.value.set(o.sock); u.uStrap.value.set(o.strap); u.uPattern.value = o.pattern;
  const ir = IRIS[st.eyes] || IRIS[0];
  u.uIris.value.set(ir[0]); u.uIris2.value.set(ir[1]);
}
