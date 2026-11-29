// 每张地图的布景：PropKit 摆放（见 src/world/props.js）。为 0 队半场列出的所有内容都会
// 按地图的 180° 旋转镜像（x,z → -x,-z，rotY + π），与关卡方块完全一致，从而两侧保持相同。
// 只有 `mirror: false` 的条目只放置一次。
import { HALYARD_VESSELS } from './props-marina-vessels.js';

const P = Math.PI;

export const DRESSING = {
  tidewater: [
    // 沿海堤的广场家具
    { type: 'bench', pos: [-23.2, 0, -26], rotY: P / 2 },
    { type: 'bench', pos: [-23.2, 0, 26], rotY: P / 2 },
    { type: 'trashbin', pos: [-23.4, 0, -23.6] },
    { type: 'bollard', pos: [-24.7, 1.05, -12] }, { type: 'bollard', pos: [-24.7, 1.05, -2] },
    { type: 'lifering', pos: [-24.6, 1.05, 18] },
    // 售货亭布景（右侧基地）：遮阳篷 + 自动售货机 + 招牌
    { type: 'awning', pos: [17.35, 2.7, -37.5], rotY: -P / 2, width: 4.2 },
    { type: 'vending', pos: [16.6, 0, -34.2], rotY: -P / 2, variant: 0 },
    { type: 'vending', pos: [16.6, 0, -35.4], rotY: -P / 2, variant: 1 },
    { type: 'sign', pos: [19.8, 3.2, -35.2], rotY: 0, width: 3.2, height: 1.1, variant: 1 },
    { type: 'acunit', pos: [22.1, 1.8, -38.5], rotY: P / 2 },
    // 出生甲板
    { type: 'banner', pos: [-9.4, 2.2, -36.5], team: 0 },
    { type: 'banner', pos: [9.4, 2.2, -36.5], team: 0 },
    { type: 'speaker', pos: [-7.8, 2.2, -42.6], rotY: 0.3 },
    { type: 'speaker', pos: [7.8, 2.2, -42.6], rotY: -0.3 },
    { type: 'bunting', pos: [-9, 5.2, -43.2], rotY: 0, length: 18, team: 0 },
    // 集装箱堆场角落
    { type: 'pipes', pos: [-19.75, 0.6, -32.5], rotY: P / 2, length: 4.5 },
    { type: 'barrel', pos: [-23.2, 0, -35.6] }, { type: 'barrel', pos: [-22.6, 0, -36.4], variant: 1 },
    { type: 'pallet', pos: [-23.3, 0, -38.2], rotY: 0.2 },
    { type: 'tires', pos: [-17.2, 0, -37.8] },
    // 中部
    { type: 'cone', pos: [-8.2, 0, -12.4] }, { type: 'cone', pos: [-7.4, 0, -12.1] },
    { type: 'planter', pos: [13.5, 0, -8], variant: 1 },
    { type: 'lightpole', pos: [-24.1, 1.05, -8], rotY: P / 2 },
    { type: 'neon', pos: [0, 2.6, -43.35], rotY: 0, width: 4, variant: 0, mirror: true },
    // ---- 街道层细节处理：墙面、头顶、死胡同、出生甲板角落
    // 后墙（面 z = -43.4）：电缆桥架、海报、保险丝盒、软管卷盘；左侧斜坡后有一条杂乱的死胡同
    { type: 'cable', pos: [-24.6, 0, -43.4], variant: 1, length: 15.2, height: 3.35 },
    { type: 'poster', pos: [-21.4, 1.45, -43.4], count: 4, variant: 0 },
    { type: 'poster', pos: [-12.4, 1.35, -43.4], count: 2, variant: 7 },
    { type: 'cabinet', pos: [-24.25, 1.75, -43.4], variant: 1 },
    { type: 'hosereel', pos: [-17.6, 1.15, -43.4] },
    { type: 'bikerack', pos: [-22.9, 0, -42.2], count: 3, bikes: 2 },
    { type: 'gascage', pos: [-14.4, 0, -42.72] },
    { type: 'crates', pos: [-11.9, 0, -42.75], variant: 2, rotY: 0.1 },
    { type: 'barrel', pos: [-10.1, 0, -42.8], color: 'mustard' },
    { type: 'streetsign', pos: [-9.8, 1.7, -43.4], variant: 2, wall: true },
    // 左侧堆场：导视牌 + 集装箱角落的踏板车，集装箱上的贴纸
    { type: 'fingerpost', pos: [-19.2, 0, -34.3], variant: 1, count: 3 },
    { type: 'scooter', pos: [-18.4, 0, -42.7], rotY: 0.05, variant: 1 },
    { type: 'stickers', pos: [-19.8, 1.2, -32.2], rotY: P / 2, count: 9, width: 1.2, height: 1.2 },
    // 出生甲板角落（屏障之外）+ 护墙背面
    { type: 'cooler', pos: [-6.3, 2.2, -42.85], rotY: 0.25 },
    { type: 'deckchair', pos: [-5.5, 2.2, -41.7], rotY: 0.5 },
    { type: 'stickers', pos: [-7.6, 2.6, -35.6], rotY: P, count: 6, width: 2.0, height: 0.45 },
    { type: 'stringlights', pos: [-8.6, 3.0, -35.3], length: 17.2, height: 2.7, sag: 0.75, posts: true },
    // 售货亭：背面海报（从甲板可见）、正面的渡轮时刻表、其后小巷里的冰箱
    { type: 'poster', pos: [19.6, 1.55, -40], rotY: P, count: 3, variant: 5 },
    { type: 'ferryboard', pos: [20.2, 1.6, -35], wall: true },
    { type: 'stickers', pos: [18.2, 1.0, -35], count: 7, width: 0.9, height: 1.2 },
    { type: 'cooler', pos: [21.4, 0, -43.0], variant: 1 },
    // 木栈道（仅栏杆一侧）：灯串逐灯连接、沿栏杆的自行车、缺口处的钓鱼装备
    { type: 'stringlights', pos: [-23.5, 0, -42], rotY: -P / 2, length: 22, height: 4.45, sag: 0.9 },
    { type: 'bike', pos: [-24.0, 0, -12.5], rotY: -P / 2 + 0.05 },
    { type: 'bike', pos: [-23.95, 0, -10.6], rotY: -P / 2 - 0.08, variant: 1 },
    { type: 'newsbox', pos: [-23.9, 0, -24.4], rotY: P / 2, variant: 0 },
    { type: 'net', pos: [-24.15, 0, -1.2], rotY: -P / 2, length: 2.6 },
    { type: 'crabtrap', pos: [-23.8, 0, 2.6], rotY: P / 2, variant: 1 },
    { type: 'ropecoil', pos: [-23.75, 0, 4.75], variant: 0 },
    { type: 'streetsign', pos: [-24.7, 1.05, 5.4], variant: 3, size: 0.5, height: 1.0 },
    // 中央塔 + 中场墙体：海报、标志、贴纸（贴墙，无碰撞体）
    { type: 'poster', pos: [-2.7, 1.45, -5], rotY: P, count: 3, variant: 8 },
    { type: 'streetsign', pos: [-5, 1.85, -3.1], rotY: -P / 2, variant: 6, wall: true },
    { type: 'stickers', pos: [-5, 0.9, -1.6], rotY: -P / 2, count: 8, width: 1.6, height: 0.8 },
    { type: 'poster', pos: [-9.2, 1.45, -20.6], rotY: P / 2, count: 3, variant: 1 },
    { type: 'poster', pos: [-10.2, 1.45, -15.4], rotY: -P / 2, count: 2, variant: 6 },
    { type: 'poster', pos: [11.3, 1.3, -2.2], rotY: P, count: 2, variant: 2 },
    { type: 'stickers', pos: [-14.8, 0.45, -19.4], count: 7, width: 3.6, height: 0.5 },
    { type: 'skateboard', pos: [-13.3, 0, -19.05], variant: 1 },
    { type: 'stickers', pos: [5.8, 1.1, -23.8], count: 5, width: 2.4, height: 1.8 },
    // 更多贴墙细节（零玩法占用）
    { type: 'poster', pos: [-14, 0.84, 3.4], rotY: P / 2, count: 2, variant: 9 },
    { type: 'stickers', pos: [-14, 0.8, 0.4], rotY: P / 2, count: 6, width: 1.6, height: 0.9 },
    { type: 'stickers', pos: [-21, 1.25, -27], count: 7, width: 1.8, height: 1.5 },
    { type: 'cabinet', pos: [14, 0.72, -26.8], rotY: -P / 2, variant: 1 },
    { type: 'stickers', pos: [14, 0.6, -24.2], rotY: -P / 2, count: 6, width: 2.4, height: 0.7 },
    { type: 'stickers', pos: [-6.5, 0.7, -27.8], rotY: P, count: 5, width: 1.2, height: 1.1 },
    { type: 'streetsign', pos: [9.5, 1.72, -1.7], rotY: -P / 2, variant: 7, wall: true },
    { type: 'hydrant', pos: [9.5, 0.75, -1.7], rotY: -P / 2, variant: 1 },
  ],
  halyard: [
    // 道具类型位于 src/world/props-marina-dock.js。Alpha 半场；每个条目都会被镜像（x,z → -x,-z）。
    // ---- 码头边缘：`pieredge` 区段从甲板边缘开始，沿局部 +X 延伸，水在局部 +Z 方向。
    //      凹角：一段将其护舷木保留到角落（ext 0，第一根桩内缩 0.75），另一段与其对接
    //      （ext -0.1）；凸角：一段包住转角（ext 0.1）。跳跃边缘在甲板上不承载任何东西。
    // 岸壁正面（水湾）
    { type: 'pieredge', pos: [-19.5, 0, -31], rotY: 0, length: 15, s0: 0.75, s1: 0.75, cleats: [3.2, 8.6], fenders: [1.9, 5.3, 12] },
    { type: 'pieredge', pos: [4.5, 0, -31], rotY: 0, length: 5.5, s0: 0.75, s1: 0.75 },
    // 加油码头：西侧（加油泊位、D 型护舷）、东侧（跳跃边缘 x = 4.5）、中场端（舷梯）
    { type: 'pieredge', pos: [-4.5, 0, -31], rotY: -P / 2, length: 18.6, ext0: -0.1, ext1: -0.1, dfender: true, cleats: [4.2, 9.4, 14.6], ladders: [2.2] },
    { type: 'pieredge', pos: [-4.5, 0, -10.4], rotY: -P / 2, length: 1.8, ext0: -0.1, dfender: true },
    { type: 'pieredge', pos: [4.5, 0, -26], rotY: P / 2, length: 5, ext0: -0.1, ext1: -0.1, dfender: true },
    { type: 'pieredge', pos: [4.5, 0, -8.6], rotY: P / 2, length: 15.4, ext1: -0.1, dfender: true },
    { type: 'pieredge', pos: [-4.5, 0, -8.6], rotY: 0, length: 9, ext0: 0.1, ext1: 0.1, skip: [[2.5, 6.5]], dfender: true },
    // 长码头内侧（船屋泊位）、突堤、木栈道
    { type: 'pieredge', pos: [-19.5, 0, -26.4], rotY: P / 2, length: 4.6, ext0: -0.1, ext1: -0.1 },
    { type: 'pieredge', pos: [-19.5, 0, -12.4], rotY: P / 2, length: 12.8, ext0: -0.1, ext1: -0.1, skip: [[5.4, 7.4]], cleats: [2.4, 10.4], fenders: [3.9, 9.2] },
    { type: 'pieredge', pos: [-19.5, 0, 0], rotY: P / 2, length: 10.4, ext1: -0.1 },
    { type: 'pieredge', pos: [-19.5, 0, -25.2], rotY: 0, length: 7, s0: 0.75, ext1: 0.1, cleats: [2.6, 5.9], fenders: [1.6, 4.3] },
    { type: 'pieredge', pos: [-12.5, 0, -26.4], rotY: P, length: 7, ext0: 0.1, s1: 0.75, cleats: [1.1, 4.4], fenders: [2.7, 5.4], ladders: [6.1] },
    { type: 'pieredge', pos: [-12.5, 0, -25.2], rotY: P / 2, length: 1.2 },
    { type: 'pieredge', pos: [-19.5, 0, -10.4], rotY: 0, length: 15, s0: 0.75, s1: 0.75, cleats: [4.1, 10.9] },
    { type: 'pieredge', pos: [-4.5, 0, -12.4], rotY: P, length: 15, s0: 0.75, s1: 0.75, cleats: [4.1, 10.9], fenders: [7.5] },
    // 船厂：西侧（跳跃边缘 z -24…-8.6）、北端、条带（通往渡轮的跳跃边缘、木板落点）
    { type: 'pieredge', pos: [10, 0, -31], rotY: -P / 2, length: 5, ext0: -0.1, ext1: -0.1 },
    { type: 'pieredge', pos: [10, 0, -24], rotY: -P / 2, length: 17, ext0: -0.1 },
    { type: 'pieredge', pos: [10, 0, -7], rotY: 0, length: 9.5, ext0: 0.1, s1: 0.75, cleats: [2.2] },
    { type: 'pieredge', pos: [19.5, 0, -7], rotY: -P / 2, length: 7, ext0: -0.1, skip: [[1.9, 4.6]] },
    // 步道 加油码头 ↔ 船厂
    { type: 'pieredge', pos: [4.5, 0, -24], rotY: 0, length: 5.5, s0: 0.75, s1: 0.75 },
    { type: 'pieredge', pos: [10, 0, -26], rotY: P, length: 5.5, s0: 0.75, s1: 0.75 },
    // 场地周边（外缘）：带顶帽的高桩
    { type: 'pieredge', pos: [-24, 0, -51.95], rotY: -P / 2, length: 51.95, outer: true, cleats: [10.5, 27.5, 43.5] },
    { type: 'pieredge', pos: [24, 0, 0], rotY: P / 2, length: 51.95, outer: true, spacing: 4.0, cleats: [8.5, 24.5, 30.0] },   // 4.0：vessels 的码头舷梯（z -37.9）位于 z -35.85 / -39.8 的桩之间
    { type: 'pieredge', pos: [24, 0, -51.95], rotY: P, length: 48, outer: true, ext0: 0.1, ext1: 0.1, spacing: 6.0, wraps: false },
    // ---- 会所（后墙上的立面配件 + 其后的上层 / 屋顶 / 穹顶 / 旗杆，有碰撞）
    { type: 'clubhouse', pos: [0, 0, -45.4], rotY: 0 },
    // 露台：后角处带小树的花坛（在 4.2 m 出生圈之外）
    { type: 'planter', pos: [-6.4, 2.4, -44.72], rotY: 0, variant: 2, color: 'tealdark' },
    { type: 'planter', pos: [6.4, 2.4, -44.72], rotY: 0, variant: 2, color: 'tealdark' },
    // ---- 岸壁：船库 + 港务办公室布景、咖啡馆露台、长凳、垃圾桶、自行车、皮划艇、场地地图
    { type: 'boathouse', pos: [18.5, 0, -43.0], rotY: 0 },
    { type: 'harbouroffice', pos: [-19.8, 0, -42.9], rotY: 0 },
    { type: 'cafeset', pos: [-15.35, 0, -43.55], rotY: 0.3, variant: 0 },
    { type: 'cafeset', pos: [-14.0, 0, -41.7], rotY: 0.9, variant: 1 },
    { type: 'aboard', pos: [-11.75, 0, -44.75], rotY: 0.25 },
    { type: 'planter', pos: [-10.0, 0, -44.95], rotY: 0, length: 1.2, width: 0.6, variant: 1, color: 'tealdark' },
    { type: 'bench', pos: [-15.4, 0, -31.75], rotY: 0 },
    { type: 'bench', pos: [-8.9, 0, -31.75], rotY: 0 },
    { type: 'bench', pos: [7.6, 0, -31.75], rotY: 0 },
    { type: 'trashbin', pos: [-13.95, 0, -31.95] },
    { type: 'trashbin', pos: [9.05, 0, -32.0] },
    { type: 'bikerack', pos: [10.85, 0, -44.55], count: 2, bikes: 0 },
    { type: 'scooter', pos: [12.05, 0, -44.7], rotY: 0.12, variant: 0 },
    { type: 'kayakrack', pos: [23.25, 0, -43.0], rotY: P / 2 },
    { type: 'surfrack', pos: [14.18, 0, -42.1], rotY: -P / 2, variant: 1 },
    { type: 'mapboard', pos: [-23.35, 0, -34.2], rotY: P / 2 },
    // ---- 码头硬件：泊位岸电、边缘的系船柱灯 + 救生圈、系缆桩
    { type: 'shorepower', pos: [-19.88, 0, -22.3], rotY: P / 2, berth: 'H1' },
    { type: 'shorepower', pos: [-17.2, 0, -31.38], rotY: 0, berth: 'Q4' },
    { type: 'bollardlight', pos: [-23.72, 0, -27.0] },
    { type: 'bollardlight', pos: [-23.72, 0, -13.0] },
    { type: 'bollardlight', pos: [23.72, 0, -27.5] },
    { type: 'bollardlight', pos: [23.72, 0, -15.5] },
    { type: 'bollardlight', pos: [-4.15, 0, -26.0] },
    { type: 'lifering', pos: [-23.6, 0, -21.0], rotY: P / 2 },
    { type: 'bollard', pos: [-23.55, 0, -38.0], variant: 2 },
    { type: 'bollard', pos: [23.55, 0, -34.0], variant: 2 },
    // ---- 船厂：横跨场地入口的移船吊（支腿有碰撞，横梁 ≥ 5.4 m）；
    //      水边西侧支腿间的工作台 + 清洗机、场地边缘盖着防水布的小艇、拖船船首旁的
    //      脚手架（在斜坡旁而非斜坡上）、拖船船尾的油桶（拖船自带的支架、垫木和梯子来自 vessels）
    { type: 'travellift', pos: [13.6, 0, -29.0], rotY: 0 },
    { type: 'tarpboat', pos: [23.2, 0, -11.4], rotY: P / 2 },
    { type: 'scaffold', pos: [19.66, 0, -12.36], rotY: 0 },
    { type: 'workbench', pos: [10.45, 0, -29.45], rotY: P / 2, washerSide: -1 },
    { type: 'barrel', pos: [21.1, 0, -23.25], rotY: P / 2, variant: 1, color: '#3f6fb0', color2: '#c9453b' },
    // ---- 斜坡（步行宽度之外的无碰撞布景）：大台阶栏杆、加油码头舷梯扶手、
    //      船屋舷梯扶手
    { type: 'grandstair', pos: [0, 0, -32.4], rotY: P, run: 6.1, rise: 2.4, width: 6 },
    { type: 'gangwayrails', pos: [0, 0, -8.8], rotY: 0, run: 3.85, rise: 1.3, width: 3.4, thick: 0.22, posts: 5 },
    { type: 'gangwayrails', pos: [-19.7, 0, -18.8], rotY: P / 2, run: 2.35, rise: 0.7, width: 1.6, thick: 0.18, posts: 3 },
    // ---- 港口灯塔顶冠（灯塔方块横跨路线接缝；镜像副本装饰远端那座）
    { type: 'beacon', pos: [-22.6, 0, 0], rotY: 0 },
    // ---- 场地之外：带绿色堤头灯的防波堤、航道标志
    { type: 'breakwater', pos: [42, 0, -62], rotY: 0, length: 72 },
    { type: 'channelmarker', pos: [37.0, -1.6, 21.5], variant: 0 },
    { type: 'channelmarker', pos: [31.0, -1.6, 17.0], variant: 1 },
    // ---- 必需掩体（玩法占地——碰撞体精确匹配）
    { type: 'fuelpump', pos: [3.5, 0, -13.8], rotY: 0, price: '1.89' },
    { type: 'fuelpump', pos: [-3.5, 0, -13.8], rotY: P, price: '1.89' },
    { type: 'dockbox', pos: [-23.1, 0, -7.5], rotY: P / 2 },
    { type: 'pumpout', pos: [-22.7, 0, -19.0], rotY: P / 2 },
    { type: 'keelblocks', pos: [11.9, 0, -10.8], rotY: 0 },
    { type: 'quaycrates', pos: [-11.7, 0, -34.4], rotY: 0, variant: 0 },
    { type: 'quaycrates', pos: [11.5, 0, -35.6], rotY: 0, variant: 1 },
    // ---- 加油码头：小屋套件（屋顶招牌 + 屋顶套件有碰撞）、冰箱 + 饵料保温箱、地标招牌、救生圈
    { type: 'fuelhut', pos: [0, 0, -20.65], rotY: 0 },
    { type: 'cooler', pos: [-0.85, 0, -22.9], rotY: P, variant: 1 },
    { type: 'cooler', pos: [-0.55, 0.94, -22.85], rotY: P + 0.18, variant: 0, color: 'teal' },
    { type: 'fueldocksign', pos: [-4.2, 0, -9.3], rotY: 0 },
    { type: 'lifering', pos: [-4.12, 0, -16.6], rotY: P / 2 },
  ],
  kelpline: [
    // 龙门甲板：其钢制（不可涂墨）侧面上的栏杆
    { type: 'railing', pos: [-6.9, 2.8, -6.6], rotY: -P / 2, length: 13.2, mirror: false },
    { type: 'railing', pos: [6.9, 2.8, 6.6], rotY: P / 2, length: 13.2, mirror: false },
    // 基地集装箱的端面 + 管线
    { type: 'container_door', pos: [-18.8, 0, -36.02], rotY: P },
    { type: 'container_door', pos: [15.05, 0, -33.02], rotY: P },
    { type: 'pipes', pos: [-17.55, 0.5, -34], rotY: P / 2, length: 3.2 },
    // 海侧边缘
    { type: 'bollard', pos: [-23.7, 1.05, -30] }, { type: 'bollard', pos: [-23.7, 1.05, -38] },
    { type: 'lifering', pos: [-23.6, 1.05, -26] },
    { type: 'lightpole', pos: [-23.8, 2.95, -15.2], rotY: P / 2 },
    // 抬高侧甲板
    { type: 'bench', pos: [-22.9, 2.0, -19.5], rotY: P / 2 },
    { type: 'acunit', pos: [-15.1, 1.0, -18.5], rotY: P / 2 },
    // 壕沟端头
    { type: 'barrier', pos: [-21.5, 0, -4.2], rotY: 0, color: '#e8a33a' },
    { type: 'barrier', pos: [-19.3, 0, -4.2], rotY: 0, color: '#f2f0ea' },
    // 出生甲板
    { type: 'banner', pos: [-9.4, 3.2, -40.5], team: 0 },
    { type: 'banner', pos: [9.4, 3.2, -40.5], team: 0 },
    { type: 'vending', pos: [-6.5, 3.2, -46.8], rotY: 0 },
    { type: 'speaker', pos: [6.8, 3.2, -46.6], rotY: -0.2 },
    { type: 'bunting', pos: [-10, 6.2, -47.2], rotY: 0, length: 20, team: 0 },
    // 角落的场地杂物（在主要通道之外）
    { type: 'barrel', pos: [-22.8, 0, -44.8] }, { type: 'barrel', pos: [-22.1, 0, -45.6], variant: 1 },
    { type: 'pallet', pos: [-20.6, 0, -46.2], rotY: 0.3 },
    { type: 'tires', pos: [22.3, 0, -46] },
    { type: 'crates', pos: [21.8, 0, -27.5], variant: 1 },
    { type: 'cone', pos: [6.8, 0, -15.2] }, { type: 'cone', pos: [7.6, 0, -15.6] },
    { type: 'sign', pos: [-2, 4.2, -47.3], rotY: 0, width: 4.2, height: 1.2, variant: 0 },
    { type: 'neon', pos: [11, 1.9, -47.35], rotY: 0, width: 3.2, variant: 1 },
    // ---- 街道层细节处理
    // 后墙（面 z = -47.4）：电缆桥架、海报、软管卷盘、保险丝盒；左侧斜坡后的死胡同
    { type: 'cable', pos: [-23.6, 0, -47.4], variant: 1, length: 13.2, height: 3.9 },
    { type: 'poster', pos: [-15.6, 1.5, -47.4], count: 4, variant: 3 },
    { type: 'hosereel', pos: [-21.7, 1.15, -47.4] },
    { type: 'cabinet', pos: [-11.2, 1.8, -47.4], variant: 1 },
    { type: 'gascage', pos: [-12.7, 0, -46.75] },
    { type: 'palletjack', pos: [-15.4, 0, -46.6], rotY: 0.1 },
    { type: 'sandbags', pos: [-23.15, 0, -42.4], rotY: P / 2, length: 3, height: 2 },
    // 出生甲板：护墙上的灯串、护墙贴纸、后角的保温箱
    { type: 'stringlights', pos: [-9.6, 4.0, -40.3], length: 19.2, height: 2.45, sag: 0.8, posts: true },
    { type: 'stickers', pos: [-8.5, 3.6, -40.6], rotY: P, count: 5, width: 2.2, height: 0.5 },
    { type: 'cooler', pos: [-9.3, 3.2, -46.95], rotY: 0.2 },
    // 基地堆场：集装箱上的贴纸、导视牌、栏杆旁的一辆自行车
    { type: 'stickers', pos: [-17.6, 1.2, -34.8], rotY: P / 2, count: 8, width: 1.4, height: 1.2 },
    { type: 'stickers', pos: [12, 1.3, -31.8], rotY: -P / 2, count: 7, width: 1.6, height: 1.2 },
    { type: 'fingerpost', pos: [-20.6, 0, -37.1], variant: 4, count: 3 },
    { type: 'bike', pos: [-22.9, 0, -39.4], rotY: -P / 2 + 0.06, variant: 1 },
    { type: 'stringlights', pos: [-23, 0, -40], rotY: -P / 2, length: 15, height: 4.45, sag: 0.7 },
    // 中场掩体 + 墙体
    { type: 'stickers', pos: [-8.5, 0.5, -20], rotY: P, count: 7, width: 4.4, height: 0.55 },
    { type: 'skateboard', pos: [-7.1, 0, -19.05], variant: 1 },
    { type: 'stickers', pos: [6.5, 0.5, -13.6], rotY: P, count: 6, width: 4.4, height: 0.5 },
    { type: 'poster', pos: [17.5, 1.3, -9], rotY: P, count: 2, variant: 10 },
    { type: 'stickers', pos: [15, 1.2, -18.8], rotY: -P / 2, count: 7, width: 1.8, height: 1.4 },
    { type: 'stickers', pos: [11.44, 1.2, -23], rotY: P / 2, count: 8, width: 3.0, height: 1.4 },
    { type: 'stickers', pos: [-6.0, 1.0, -6.6], rotY: P, count: 6, width: 1.0, height: 1.4 },
    { type: 'poster', pos: [6.0, 1.3, -6.6], rotY: P, variant: 11 },
    // 抬高侧甲板：栏杆旁的带伞野餐桌、盆栽、栏杆墙上的灯串
    { type: 'picnic', pos: [-22.2, 2.0, -12.4], rotY: P / 2, variant: 0, color: 'coral' },
    { type: 'pot', pos: [-23.1, 2.0, -21.2], variant: 1 },
    { type: 'stringlights', pos: [-23.8, 2.95, -21.6], rotY: -P / 2, length: 5.8, height: 2.2, sag: 0.35, posts: true },
    // 干船坞壕沟（墙面 z = -3，底部 y = -2）：电缆桥架、管线、检修梯、警告标志、死端处的杂物
    { type: 'cable', pos: [-23.2, -2, -3], variant: 1, length: 9.4, height: 1.75 },
    { type: 'pipes', pos: [-6.6, -2, -3], length: 5.4, count: 2, height: 1.4 },
    { type: 'ladder', pos: [-19.6, -2, -3], height: 2.0 },
    { type: 'streetsign', pos: [-17.4, -0.8, -3], wall: true, variant: 3 },
    { type: 'streetsign', pos: [1.4, -0.95, -3], wall: true, variant: 0 },
    { type: 'hosereel', pos: [-21.3, -1.0, -3] },
    { type: 'crates', pos: [-22.4, -2, -2.1], variant: 0, rotY: 0.15 },
    { type: 'barrel', pos: [-22.75, -2, 0.7], color: 'coral' },
    // 更多贴墙细节（零玩法占用）
    { type: 'stickers', pos: [-20, 1.2, -33.4], rotY: -P / 2, count: 6, width: 1.8, height: 1.2 },
    { type: 'poster', pos: [-15, 1.0, -12.2], rotY: P / 2, count: 2, variant: 4 },
    { type: 'cabinet', pos: [-15, 0.95, -20.6], rotY: P / 2, variant: 1 },
    { type: 'stickers', pos: [16.3, 0.9, -8], rotY: 0, count: 5, width: 0.6, height: 1.2 },
    { type: 'hosereel', pos: [17.3, 1.1, -30.56], rotY: 0 },
  ],
};

// 自带摆放列表的地图包
const EXTRA = { halyard: HALYARD_VESSELS };

// 将半场列表展开为两个半场的世界坐标摆放。
export function dressingFor(layoutId) {
  const src = [...(DRESSING[layoutId] || []), ...(EXTRA[layoutId] || [])];
  const out = [];
  for (const it of src) {
    out.push(it);
    if (it.mirror === false) continue;
    const [x, y, z] = it.pos;
    out.push({ ...it, pos: [-x, y, -z], rotY: (it.rotY || 0) + P, team: it.team === undefined ? undefined : 1 - it.team });
  }
  return out;
}
