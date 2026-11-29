// 地图布局。一张地图是有向盒体的列表。`half` 中的所有内容都会绕
// Y 轴做 180° 旋转镜像（(x,z) -> (-x,-z)），使双方获得完全相同的场地。Alpha 队在 -Z 出生，Bravo 队在 +Z。
//
// 盒体辅助函数：
//   B(x0,x1, y0,y1, z0,z1, opts)             轴对齐盒体
//   R([x,y,z] low, [x,y,z] high, width, opts) 斜坡板，顶面从低端边缘中心延伸到高端边缘中心
// opts：{ color, pattern, paint（默认 true）, solid（默认 true）, tag }

export const PATTERN = { plain: 0, deck: 1, tiles: 2, concrete: 3, hazard: 4, container: 5, wood: 6, metal: 7, spawn: 8, planter: 9, asphalt: 10, metalpanel: 11, grate: 12, brick: 13, rubber: 14, glasstile: 15, pavers: 16,
  // 码头系列（texlib：planks = 自有颜色的硬木码头铺板；其余以方块颜色作为涂装）
  planks: 17, hullpaint: 18, nonslip: 19, gelcoat: 20, yard: 21, weatherboard: 22, render: 23,
  // 楼梯 + 斜坡（斜坡顶面按斜坡自身坐标系贴图：踏面/防滑条始终横跨坡面）
  treads: 24, stonestep: 25, rampboard: 26, gangdeck: 27 };

const C = {
  deck: '#d8d2c4', deckEdge: '#c9c1b0', tile: '#d9dfe0', cream: '#ece4d4', sand: '#e6d3b3', slate: '#a9b4bc',
  stone: '#c7c2b8', trim: '#8e98a0', teal: '#8fb3b1', rust: '#cf9c88', mustard: '#dcc48e', lav: '#b3abd0',
  spawn: '#eae6de', wood: '#c9a27c', planter: '#b9ad9a', white: '#f3f1ec',
};

function B(x0, x1, y0, y1, z0, z1, o = {}) {
  return { kind: 'box', min: [x0, y0, z0], max: [x1, y1, z1], ...o };
}
function R(low, high, width, o = {}) {
  return { kind: 'ramp', low, high, width, thickness: o.thickness ?? 0.6, ...o };
}

export const TIDEWATER = {
  id: 'tidewater',
  bounds: { minX: -25, maxX: 25, minZ: -44, maxZ: 44 },
  spawnPads: [[0, 2.2, -39.2], [0, 2.2, 39.2]],
  spawnBarrier: 4.2,
  // 自身即为镜像的方块（以原点为中心）。
  single: [
    // 主甲板板
    B(-21, 21, -1.2, 0, -44, 44, { color: C.deck, pattern: PATTERN.deck }),
    // 中央塔
    B(-5, 5, 0, 2.8, -5, 5, { color: C.tile, pattern: PATTERN.tiles }),
    B(-1.6, 1.6, 2.8, 3.8, -0.45, 0.45, { color: C.cream, pattern: PATTERN.plain }),
  ],
  half: [
    // ---- 侧甲板条带（其间为水缺口） ----
    B(-25, -21, -1.2, 0, -44, 6, { color: C.deckEdge, pattern: PATTERN.wood }),
    B(-25, -21, -1.2, 0, 14, 44, { color: C.deckEdge, pattern: PATTERN.wood }),
    // 沿长边的海侧栏杆（低矮，可跳过）
    B(-25, -24.4, 0, 1.05, -43.4, 6, { color: C.slate, pattern: PATTERN.metal }),
    B(-25, -24.4, 0, 1.05, 14, 43.4, { color: C.slate, pattern: PATTERN.metal }),
    // Alpha 出生点后的后墙
    B(-25, 25, 0, 3.6, -44, -43.4, { color: C.cream, pattern: PATTERN.concrete, mural: [{ n: [0, 0, 1], id: 0 }] }),

    // ---- Alpha 出生甲板 ----
    B(-9, 9, 0, 2.2, -43.4, -35, { color: C.spawn, pattern: PATTERN.spawn }),
    R([-16, 0, -39.2], [-9, 2.2, -39.2], 4.2, { color: C.stone, pattern: PATTERN.hazard }),
    R([16, 0, -39.2], [9, 2.2, -39.2], 4.2, { color: C.stone, pattern: PATTERN.hazard }),
    // 甲板前角的低矮护墙（离开出生点时的掩体）
    B(-9, -6.2, 2.2, 3.0, -35.6, -35, { color: C.cream, pattern: PATTERN.plain }),
    B(6.2, 9, 2.2, 3.0, -35.6, -35, { color: C.cream, pattern: PATTERN.plain }),

    // ---- 基地侧翼 ----
    // 集装箱堆（左侧）
    B(-22.2, -19.8, 0, 2.5, -33, -27, { color: C.teal, pattern: PATTERN.container, mural: [{ n: [1, 0, 0], id: 3 }, { n: [-1, 0, 0], id: 3 }] }),
    B(-22.2, -16.2, 2.5, 5.0, -30.6, -28.2, { color: C.rust, pattern: PATTERN.container, mural: [{ n: [0, 0, 1], id: 3 }, { n: [0, 0, -1], id: 3 }] }),
    // 售货亭（右后方）
    B(17.5, 22, 0, 3.2, -40, -35, { color: C.sand, pattern: PATTERN.concrete, mural: [{ n: [-1, 0, 0], id: 2 }, { n: [0, 0, 1], id: 2 }] }),
    // 右侧基地平台，带斜坡
    B(14, 21, 0, 1.3, -30, -22, { color: C.stone, pattern: PATTERN.tiles }),
    R([17.5, 0, -16.5], [17.5, 1.3, -22], 3.6, { color: C.stone, pattern: PATTERN.hazard }),
    // 木箱
    B(-7.2, -5.8, 0, 1.4, -27.8, -26.4, { color: C.wood, pattern: PATTERN.wood }),
    B(4.4, 5.8, 0, 1.4, -25.2, -23.8, { color: C.wood, pattern: PATTERN.wood }),
    B(5.8, 7.2, 0, 1.4, -25.2, -23.8, { color: C.wood, pattern: PATTERN.wood }),
    B(5.1, 6.5, 1.4, 2.8, -25.2, -23.8, { color: C.wood, pattern: PATTERN.wood }),

    // ---- 中场基地 ----
    // 高隔墙（左中）
    B(-10.2, -9.2, 0, 3.0, -23, -13, { color: C.cream, pattern: PATTERN.concrete, mural: [{ n: [1, 0, 0], id: 1 }, { n: [-1, 0, 0], id: 1 }] }),
    // 花坛（右中）
    B(8, 12.5, 0, 0.9, -18.5, -15, { color: C.planter, pattern: PATTERN.planter, tag: 'planter' }),
    // 低矮长凳墙
    B(-17, -12.5, 0, 0.85, -20.2, -19.4, { color: C.stone, pattern: PATTERN.plain }),

    // ---- 侧巷平台（左侧，斜坡朝向 Alpha） ----
    B(-21, -14, 0, 1.6, -8, 8, { color: C.lav, pattern: PATTERN.tiles }),
    R([-17.5, 0, -13.5], [-17.5, 1.6, -8], 4.0, { color: C.stone, pattern: PATTERN.hazard }),
    B(-18.4, -17, 1.6, 2.8, 1, 2.4, { color: C.wood, pattern: PATTERN.wood }),

    // ---- 中场掩体 ----
    R([2.2, 0, -12], [2.2, 2.8, -5], 3.6, { color: C.stone, pattern: PATTERN.hazard }),
    B(-10.4, -9, 0, 1.4, 3, 4.4, { color: C.wood, pattern: PATTERN.wood }),
    B(-10.4, -9, 1.4, 2.8, 3, 4.4, { color: C.wood, pattern: PATTERN.wood }),
    B(-10.4, -9, 0, 1.4, 4.4, 5.8, { color: C.wood, pattern: PATTERN.wood }),
    B(9.5, 13, 0, 2.4, -2.2, -1.2, { color: C.cream, pattern: PATTERN.concrete }),
  ],
  // 无碰撞的装饰锚点（由 level.js 的 decor 构建）
  decor: {
    lamps: [[-23.5, -42], [-23.5, -20], [-23.5, 22], [23.5, 2], [-12, -42], [12, -42]],
    palms: [[10.25, -16.75]],
    flags: [[-8.2, 2.2, -42.6], [8.2, 2.2, -42.6]],
  },
};

// ------------------------------------------------------------------------------------------------------------
// Kelpline Terminal——一座仍在运营的集装箱码头。经典的涂地战结构：抬高出生甲板带三个
// 出口，两翼是集装箱堆场，抬高侧甲板 + 格栅走道通往中央，一条 2 m 深的干船坞
// 壕沟横贯中部，由格栅桥跨越（鱿鱼可从格栅落下；人形态可站在格栅下方），以及中央龙门甲板，
// 其钢制侧面不可涂墨，因此只能从前/后攀爬。
const K = {
  asphalt: '#9da3a9', concrete: '#ddd6c8', deck: '#b9c5d0', steel: '#5f7592', teal: '#5f9ea0', rust: '#c47a5e',
  navy: '#58668e', mustard: '#d6ae52', cream: '#e8dfcf', spawn: '#e9e6df', wood: '#c29a72', trench: '#8f969c', planter: '#b9ad9a',
  pavers: '#d6c7ad',
};
export const KELPLINE = {
  id: 'kelpline',
  bounds: { minX: -24, maxX: 24, minZ: -48, maxZ: 48 },
  spawnPads: [[0, 3.2, -44], [0, 3.2, 44]],
  spawnBarrier: 4.2,
  single: [
    // 横贯中部的下沉检修壕沟
    B(-24, 24, -3.0, -2.0, -3, 3, { color: K.trench, pattern: PATTERN.concrete }),
    // 由四根立柱支撑的中央龙门甲板（钢制侧墙不可涂墨 → 从前/后攀爬）
    B(-7, 7, 2.0, 2.8, -7, 7, { color: K.deck, pattern: PATTERN.metalpanel, noPaint: [[1, 0, 0], [-1, 0, 0]] }),
    B(-1.6, 1.6, 2.8, 4.4, -1.6, 1.6, { color: K.steel, pattern: PATTERN.metalpanel }),
  ],
  half: [
    // 地面（壕沟两侧的两半）
    B(-24, 24, -1.2, 0, -48, -3, { color: K.asphalt, pattern: PATTERN.asphalt }),
    // 甲板板下方的壕沟挡土墙（封住到沟底的缝隙）
    B(-24, 24, -3.0, -1.2, -3.8, -3, { color: K.asphalt, pattern: PATTERN.asphalt }),
    // 龙门架下方立柱
    B(5.4, 6.6, 0, 2.0, 5.4, 6.6, { color: K.steel, pattern: PATTERN.metalpanel }),
    B(-6.6, -5.4, 0, 2.0, 5.4, 6.6, { color: K.steel, pattern: PATTERN.metalpanel }),
    // 壕沟上的格栅桥（两翼）
    B(12, 16, -0.15, 0, -3, 3, { color: K.steel, pattern: PATTERN.grate, grate: true }),
    // 己方一侧出壕沟的斜坡
    R([-9, -2.0, 2.2], [-9, 0, -3], 3, { color: K.concrete, pattern: PATTERN.hazard }),
    // 海侧栏杆（+ 壕沟端头）
    B(-24, -23.4, 0, 1.05, -47.4, -3, { color: K.steel, pattern: PATTERN.metal }),
    B(-24, -23.4, 0, 1.05, 3, 47.4, { color: K.steel, pattern: PATTERN.metal }),
    B(-24, -23.4, -2.0, 0.2, -3, 3, { color: K.steel, pattern: PATTERN.metal }),
    // 后墙
    B(-24, 24, 0, 4.2, -48, -47.4, { color: K.cream, pattern: PATTERN.concrete, mural: [{ n: [0, 0, 1], id: 0 }] }),

    // ---- 出生甲板（前方落差 + 两条侧斜坡） ----
    B(-10, 10, 0, 3.2, -47.4, -40, { color: K.spawn, pattern: PATTERN.spawn }),
    R([-18, 0, -43.4], [-10, 3.2, -43.4], 4, { color: K.concrete, pattern: PATTERN.hazard }),
    R([18, 0, -43.4], [10, 3.2, -43.4], 4, { color: K.concrete, pattern: PATTERN.hazard }),
    B(-10, -7, 3.2, 4.0, -40.6, -40, { color: K.cream, pattern: PATTERN.concrete }),
    B(7, 10, 3.2, 4.0, -40.6, -40, { color: K.cream, pattern: PATTERN.concrete }),

    // ---- 基地堆场 ----
    B(-20, -17.6, 0, 2.6, -36, -30, { color: K.teal, pattern: PATTERN.container, mural: [{ n: [1, 0, 0], id: 3 }, { n: [-1, 0, 0], id: 3 }] }),
    B(12, 18.1, 0, 2.6, -33, -30.56, { color: K.rust, pattern: PATTERN.container, mural: [{ n: [0, 0, 1], id: 3 }] }),
    B(12.6, 18.7, 2.6, 5.2, -33, -30.56, { color: K.navy, pattern: PATTERN.container, mural: [{ n: [0, 0, 1], id: 3 }] }),
    B(-4, -2.6, 0, 1.4, -32, -30.6, { color: K.wood, pattern: PATTERN.wood }),
    B(2.6, 4, 0, 1.4, -29, -27.6, { color: K.wood, pattern: PATTERN.wood }),
    B(2.6, 4, 1.4, 2.8, -29, -27.6, { color: K.wood, pattern: PATTERN.wood }),

    // ---- 左侧抬高侧甲板 + 格栅走道通向中央斜坡 ----
    B(-24, -15, 0, 2.0, -22, -8.6, { color: K.pavers, pattern: PATTERN.pavers }),
    R([-19.5, 0, -29], [-19.5, 2.0, -22], 4, { color: K.concrete, pattern: PATTERN.hazard }),
    B(-24, -23.6, 2.0, 2.95, -22, -8.6, { color: K.steel, pattern: PATTERN.metal }),
    B(-15, -6, 1.85, 2.0, -10.6, -8.6, { color: K.steel, pattern: PATTERN.grate, grate: true }),
    B(-18.6, -17.2, 2.0, 3.2, -16, -14.6, { color: K.wood, pattern: PATTERN.wood }),

    // ---- 中场基地掩体 ----
    B(-11, -6, 0, 1.0, -20, -19.4, { color: K.concrete, pattern: PATTERN.concrete }),
    B(4, 9, 0, 1.0, -13.6, -13, { color: K.concrete, pattern: PATTERN.concrete }),
    B(-3, 1, 0, 0.8, -23, -20.5, { color: K.planter, pattern: PATTERN.planter, tag: 'planter' }),
    B(15, 21.1, 0, 2.6, -20, -17.56, { color: K.mustard, pattern: PATTERN.container, mural: [{ n: [0, 0, 1], id: 3 }, { n: [0, 0, -1], id: 3 }] }),
    B(9, 11.44, 0, 2.6, -26, -19.9, { color: K.teal, pattern: PATTERN.container, mural: [{ n: [-1, 0, 0], id: 3 }] }),
    B(16, 19, 0, 2.2, -9, -8, { color: K.cream, pattern: PATTERN.concrete, mural: [{ n: [0, 0, 1], id: 1 }, { n: [0, 0, -1], id: 1 }] }),
    B(-14, -12.8, 0, 1.4, -8, -6.8, { color: K.wood, pattern: PATTERN.wood }),

    // ---- 通往龙门甲板的中央斜坡 ----
    R([-4, 0, -16], [-4, 2.8, -7], 4, { color: K.concrete, pattern: PATTERN.hazard }),
  ],
  decor: {
    lamps: [[-23, -40], [-23, -25], [23, -12], [-8.5, -46.5], [8.5, -46.5]],
    palms: [[-1, -21.75]],
    flags: [[-9.2, 3.2, -46.6], [9.2, 3.2, -46.6]],
  },
};

// ------------------------------------------------------------------------------------------------------------
// Halyard Marina——一座运营中的游艇码头，中央横泊着一艘双端汽车渡轮。四处是水，
// 甲板之间：掉下去即被击倒，这些缺口正是这张地图的核心。
//   • 出生点：会所屋顶露台——大台阶直通加油码头，两侧各有 2.4 m 的落差通向侧翼
//   • 右路（每队一条）“Long Pier”：开阔、视野长，泊位里有一艘船屋，其屋顶仅鱿鱼可达
//     的高地；靠近中场的木栈道将其与加油码头相连
//   • 中央“Fuel Dock”：加油小屋 + 油泵作掩体，一条舷梯通向渡轮侧走廊
//   • 左路“Boatyard”：硬质场地，一艘拖船架在垫木上（斜坡上其甲板 = 侧翼高地），一条狭窄的
//     木板通向渡轮端部甲板；在基地附近与加油码头相连
//   • 渡轮：两端为开放式汽车甲板，舱室两侧有 1.7 m 的侧走廊，顶部是日光甲板（每队的
//     楼梯都位于自己一端的左侧），上面还有驾驶室可供绕行交战
//   • 仅鱿鱼可过的缺口（约 3.5–5.5 m 的水面）：加油码头 ↔ 船厂，侧路 ↔ 渡轮两端。涂出跑道、游过去、
//     再海豚跳越过。人形态走舷梯。
const M = {
  pavers: '#dccbb0', stone: '#cfc6b6', deck: '#cdb89a', finger: '#c7ae8c', yard: '#bdb8af', clubhouse: '#efe8da',
  spawn: '#eae6de', hut: '#f1ece2', navy: '#3f5372', ferryDeck: '#b8c3bb', cabin: '#f3f0ea', tug: '#9c4838',
  tugHouse: '#efe9dd', house: '#8fb8b4', houseTop: '#f0ebe0', steel: '#98a0a6', wood: '#c29a72', orange: '#e79a4b',
  beacon: '#e9e4d8', boat: '#4f6f96', planter: '#b9ad9a', carDeck: '#a1ada3', render: '#efe8da', office: '#e8e4dc',
};
const deck = (o = {}) => ({ color: M.deck, pattern: PATTERN.planks, ...o });
export const HALYARD = {
  id: 'halyard',
  water: 'marina',   // 有遮蔽的码头水域（environment.js 据此切换海面外观）
  bounds: { minX: -24, maxX: 24, minZ: -46, maxZ: 46 },
  spawnPads: [[0, 2.4, -42], [0, 2.4, 42]],
  spawnBarrier: 4.2,
  // 比赛开场镜头从渡轮日光甲板上方高处开始，再沿加油码头扫回你的出生点（结束于
  // 会所墙面之前，而非其后方的建筑内部）
  intro: { from: [7, 12.5, 11], lookFrom: [0, 2.8, -1], toBack: 3.0 },
  single: [
    // ---- 渡轮：海军蓝船体，浅色防滑甲板板（其 0.2 m 边缘呈现为舷缘饰带）
    B(-16, 16, -1.9, 1.1, -5, 5, { color: M.navy, tag: 'ferry-hull', pattern: PATTERN.hullpaint }),
    B(-16, 16, 1.1, 1.3, -5, 5, { tag: 'ferry-deck', color: M.carDeck, pattern: PATTERN.nonslip, mural: [{ n: [0, 1, 0], id: 4 }] }),
    // 舱室（其屋顶即日光甲板）+ 顶部驾驶室
    B(-6.5, 6.5, 1.3, 3.8, -2.9, 2.9, { tag: 'ferry-cabin', color: M.cabin, pattern: PATTERN.hullpaint, mural: [{ n: [1, 0, 0], id: 6 }, { n: [-1, 0, 0], id: 6 }, { n: [0, 0, 1], id: 5 }, { n: [0, 0, -1], id: 5 }] }),
    B(-1.5, 1.5, 3.8, 5.2, -1.6, 1.6, { tag: 'ferry-wheelhouse', color: M.cabin, pattern: PATTERN.hullpaint }),
  ],
  half: [
    // ================= 码头岸壁 + 会所（水湾后方的实地）
    B(-24, 24, -1.2, 0, -46, -31, { tag: 'quay', color: M.pavers, pattern: PATTERN.pavers }),
    B(-24, 24, 0, 4.6, -46, -45.4, { tag: 'backwall', color: M.clubhouse, pattern: PATTERN.render }),
    // 会所屋顶的出生露台：大台阶通往加油码头，两侧为敞开式 2.4 m 落差
    // （主体并入会所的渲染，使露台看起来是建筑的一部分；出生格仅铺在甲板 + 边缘唇口上）
    B(-8.5, 8.5, 0, 2.2, -45.4, -38.5, { tag: 'spawn-terrace-body', color: M.render, pattern: PATTERN.render }),
    B(-8.5, 8.5, 2.2, 2.4, -45.4, -38.5, { tag: 'spawn-terrace', color: M.spawn, pattern: PATTERN.spawn }),
    R([0, 0, -32.4], [0, 2.4, -38.5], 6, { tag: 'grand-stair', color: M.stone, pattern: PATTERN.stonestep }),
    B(-8.5, -4.6, 2.4, 3.15, -39.1, -38.5, { tag: 'parapet', color: M.clubhouse, pattern: PATTERN.render }),
    B(4.6, 8.5, 2.4, 3.15, -39.1, -38.5, { tag: 'parapet', color: M.clubhouse, pattern: PATTERN.render }),
    // 岸壁角落：船库（左）和港务办公亭（右）——掩体 + 地标，位于主要通道之外
    B(14.5, 22.5, 0, 3.2, -45.4, -40.6, { tag: 'boathouse', color: M.house, pattern: PATTERN.weatherboard }),
    B(-22.2, -17.4, 0, 2.8, -44.6, -41.2, { tag: 'kiosk', color: M.office, pattern: PATTERN.render }),

    // ================= 中央：加油码头
    B(-4.5, 4.5, -1.2, 0, -31, -8.6, deck({ tag: 'fuel-dock' })),
    B(-1.7, 1.7, 0, 2.7, -22.5, -18.8, { tag: 'fuel-hut', color: M.hut, pattern: PATTERN.render }),
    // 通往渡轮侧走廊的舷梯（跨越水面的悬空木板）
    R([0, 0, -8.8], [0, 1.3, -4.95], 3.4, { tag: 'gangway', thin: true, thickness: 0.22, color: M.steel, pattern: PATTERN.gangdeck }),

    // ================= 右路：Long Pier（对 Alpha 为 −X）
    B(-24, -19.5, -1.2, 0, -31, 0, deck({ tag: 'long-pier' })),
    B(-19.5, -12.5, -1.2, 0, -26.4, -25.2, deck({ tag: 'finger-pier', color: M.finger })),
    B(-19.5, -4.5, -1.2, 0, -12.4, -10.4, deck({ tag: 'boardwalk', color: M.finger })),          // 通往加油码头的木栈道
    // 泊位中的船屋：低矮浮筒（人形态可跳上）、舱室、仅鱿鱼可到的屋顶花园
    B(-17.6, -12.4, -1.8, 0.7, -23.4, -14.4, { tag: 'houseboat-hull', color: M.house, pattern: PATTERN.gelcoat }),
    B(-16.6, -13.4, 0.7, 2.9, -21.4, -16.2, { tag: 'houseboat-cabin', color: M.houseTop, pattern: PATTERN.gelcoat }),
    R([-19.7, 0, -18.8], [-17.35, 0.7, -18.8], 1.6, { tag: 'houseboat-gangway', thin: true, thickness: 0.18, color: M.steel, pattern: PATTERN.gangdeck }),
    // 该路与对方船厂交汇处的港口灯塔（接缝处的掩体）
    B(-23.8, -21.4, 0, 2.4, -1.2, 1.2, { tag: 'beacon', color: M.beacon, pattern: PATTERN.render }),

    // ================= 左路：Boatyard（对 Alpha 为 +X）
    B(10, 24, -1.2, 0, -31, -7, { tag: 'yard', color: M.yard, pattern: PATTERN.yard }),
    B(19.5, 24, -1.2, 0, -7, 0, { tag: 'yard-strip', color: M.yard, pattern: PATTERN.yard }),
    B(4.5, 10, -1.2, 0, -26, -24, deck({ tag: 'yard-walkway', color: M.finger })),                   // 来自加油码头的步道（靠近基地）
    // 架在垫木上的拖船：甲板 = 侧翼高地，从中场端上坡，驾驶室作掩体
    B(14.5, 20.5, 0, 2.6, -24, -13, { tag: 'tug-hull', color: M.tug, pattern: PATTERN.hullpaint }),
    B(15.8, 19.2, 2.6, 4.3, -20.4, -17.4, { tag: 'tug-house', color: M.tugHouse, pattern: PATTERN.hullpaint }),
    R([17.5, 0, -7.6], [17.5, 2.6, -13], 2.2, { tag: 'tug-ramp', color: M.wood, pattern: PATTERN.rampboard }),
    // 从船厂通向渡轮端部甲板的木板
    R([19.7, 0, -3.6], [15.85, 1.3, -3.6], 2.0, { tag: 'ferry-plank', thin: true, thickness: 0.2, color: M.wood, pattern: PATTERN.planks }),

    // ================= 渡轮细节（镜像到远端）
    // 沿长边的舷墙，在舷梯处断开
    B(-16, -1.8, 1.3, 2.0, -5, -4.6, { tag: 'ferry-bulwark', color: M.navy, pattern: PATTERN.hullpaint }),
    B(1.8, 16, 1.3, 2.0, -5, -4.6, { tag: 'ferry-bulwark', color: M.navy, pattern: PATTERN.hullpaint }),
    // 日光甲板楼梯（Alpha 的，位于其左端）。小型掩体（油泵、码头储物箱、抽污站、木箱、龙骨
    // 垫块、小艇、渡轮储物柜 + 货物）是带碰撞体的布景——见 src/world/dressing.js
    R([12.6, 1.3, -1.9], [6.5, 3.8, -1.9], 2.0, { tag: 'ferry-stair', color: M.steel, pattern: PATTERN.treads }),
  ],
  decor: {
    lamps: [[-23.5, -32.2], [23.5, -32.2], [-23.6, -14], [23.6, -9], [-5.7, -31.8], [5.7, -31.8]],
    palms: [[-15.5, -38.5], [15.5, -38]],
    flags: [[-8, 2.4, -44.6], [8, 2.4, -44.6]],
  },
};

export const MAP_LAYOUTS = { tidewater: TIDEWATER, kelpline: KELPLINE, halyard: HALYARD };
