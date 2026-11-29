// 共享调参与内容定义。所有模块都从这里读取；这里不导入任何东西。

export const GAME_TITLE = 'TIDEMARK';
export const GAME_SUBTITLE = '潮痕';
export const VERSION = '1.0.0';

// 队伍墨水调色板。队伍 0（“Alpha”）始终是本地玩家的队伍；每场对局挑选一个调色板。
export const TEAM_PALETTES = [
  { id: 'tangerine-cobalt', a: '#ff8a14', b: '#2f5bff', names: ['橘橙', '钴蓝'] },
  { id: 'bubblegum-mint', a: '#ff3f9e', b: '#18d48c', names: ['泡泡糖', '薄荷'] },
  { id: 'lemon-grape', a: '#f2e312', b: '#8a3cff', names: ['柠檬', '葡萄'] },
  { id: 'aqua-cherry', a: '#10d2e6', b: '#ff4150', names: ['水蓝', '樱桃'] },
  { id: 'lime-magenta', a: '#a6f01a', b: '#e02cd8', names: ['青柠', '洋红'] },
];
// 当 settings.colorblind 开启时改用此调色板（黄色 vs 蓝色对所有常见色觉缺陷类型都安全）。
export const COLORBLIND_PALETTE = { id: 'cb-yellow-blue', a: '#ffd21a', b: '#2a52ff', names: ['太阳', '海洋'] };

export const TEAM_NAMES = ['阿尔法', '布拉沃'];

// ---- 玩家物理 / 手感（米、秒）----
export const PLAYER = {
  hp: 100,
  radius: 0.38,
  height: 1.45,          // 小子形态站立高度（脚 -> 头顶）
  squidHeight: 0.55,
  runSpeed: 6.0,
  squidDrySpeed: 2.9,    // 鱿鱼在未涂色地面上的跳跃
  swimSpeed: 11.8,       // 鱿鱼潜入己方墨水
  enemyInkSpeed: 1.9,
  climbSpeed: 7.5,
  accelGround: 42,
  accelAir: 14,
  accelSwim: 60,
  jumpVel: 8.4,
  swimJumpVel: 9.4,
  gravity: 25,
  maxFall: 40,
  inkMax: 100,
  inkRefillSwim: 42,     // 潜入时每秒
  inkRefillKid: 9,       // 小子形态在空闲延迟后每秒
  inkRefillDelay: 0.9,
  enemyInkDps: 20,       // 站在敌方墨水中的每秒伤害 …
  enemyInkDamageCap: 40, // … 仅靠墨水绝不会让你低于 (hp - cap)
  regenDelay: 1.3,
  regenRate: 22,
  regenRateSwim: 60,
  respawnTime: 5.5,
  spawnInvuln: 1.6,
  fallDeathY: -1.45,  // 触碰海水（水面 y = -1.6）会将你击倒
  waterY: -1.6,

  // ---- 操控（见 actor.js _horizontal / _integrate）。用 tools/measure-handling.mjs 测量。
  // 地面奔跑：S 曲线加速（前约 1.6 m/s 缓入，最后 28 % 最高速缓出）
  runAccel: 70, runAccelIn: 0.5, runInKnee: 1.6, runOutKnee: 0.28, runOutMin: 0.22,
  runDecel: 58, runDecelMin: 0.4, runDecelKnee: 2.2,   // 刹车：高速时强，接近停止时减弱（没有生硬的拐角）
  reverseDecel: 78, reverseAngle: 2.2,                  // > ~126° 输入变化 = 站定后反向（向量穿透式刹车）
  turnRate: 15, turnRateSlow: 1.5,                      // 速度朝向的转向速率（rad/s）；越慢越快 → 可贴弯，绝不失速
  airAccel: 20, airDecel: 4, airMinSpeed: 4.6,
  squidAccel: 34, squidDecel: 26, squidTurn: 13,        // 鱿鱼在干燥地面上的跳跃（也是离开游动的滑行）
  swimAccel: 64, swimAccelIn: 0.75, swimDecel: 42, swimTurn: 11, swimOutKnee: 0.22,   // 0.18 s 内达到 90 % 速度，滑行 1.6 m 停下
  squidAirAccel: 14, squidAirDecel: 3,
  enemyInkDecel: 30, enemyInkAccel: 30,                 // 涉入敌方墨水：迅速但可感知的减速陷入
  // 跳跃
  jumpBuffer: 0.13,       // 在落地前这么久按下跳跃，仍会在落地时触发
  coyoteTime: 0.12,       // … 以及走出边缘后这么久内
  fallGravityMul: 1.2,    // 更干脆的下落
  apexGravityMul: 0.82,   // 弧线顶点处一丝滞留（|vy| < apexBand）
  apexBand: 1.6,
  hardLandSpeed: 11.5,    // 比这更快的落地（下落 > ~2.3 m）会付出短暂恢复代价
  hardLandSlow: 0.72, hardLandTime: 0.16,
  // 角色控制器
  footRadius: 0.24,       // 地面探测的平面足迹（台沿保持 / 边沿）
  stepUp: 0.35,           // 小子可直接走上的路缘/边沿（身体胶囊会抬升这么多）
  stepDown: 0.45,         // 着地时的地面吸附范围（斜坡、下行台阶）
  squidStepUp: 0.24, squidBodyLift: 0.16,
  ledgeAssist: 0.35,      // 下落的脚低于台沿顶部这么多时仍会落在其上（弹起，视觉上平滑）
  // 朝向（带速率上限的角度弹簧：平滑缓入缓出的转身，绝不瞬变）
  faceOmega: 20, faceMaxRate: 12.5, faceMaxAcc: 170, squidFaceOmega: 26, squidFaceMaxRate: 17, swimFaceMaxRate: 14, squidFaceMaxAcc: 260,
  aimFaceOmega: 36, aimFaceMaxRate: 24, aimFaceMaxAcc: 380,
  // 爬墙
  climbAccel: 46, climbSideSpeed: 5.2, climbAttachDot: 0.5, climbDetachDot: -0.45,
  ledgePopClear: 0.42,    // 翻越台沿时顶点高出台沿顶部这么多
  ledgePopCarry: 2.5,     // 翻上台沿的前进速度
  emergeDelay: 0.07,      // 在第一次射击离开枪管前从鱿鱼 → 小子（射击被缓冲，不会丢失）
  fireBuffer: 0.16,
};

// ---- 武器 ----
// stats.* 是配装界面的 0..1 显示条。
export const WEAPONS = {
  shooter: {
    id: 'shooter', name: '喷射枪', kind: 'shooter', class: '射击枪', sub: 'bomb',
    blurb: '全能连射型武器，持续喷出稳定的墨弹流。',
    stats: { range: 0.5, damage: 0.45, rate: 0.85, mobility: 0.7, paint: 0.6 },
    fireInterval: 0.1, damage: 36, inkPerShot: 0.95,
    projSpeed: 34, straightTime: 0.13, range: 12.5,
    spreadGround: 5.5, spreadAir: 11,   // 角度
    impactRadius: 0.85, trailRadius: 0.44, trailEvery: 1.05,
    moveSpeedFiring: 4.6,
    special: 'slam', specialCost: 190,
  },
  roller: {
    id: 'roller', name: '涌浪滚筒', kind: 'roller', class: '滚筒', sub: 'bomb',
    blurb: '滚出宽阔的涂地条纹，甩动可泼出沉重的飞溅。',
    stats: { range: 0.35, damage: 0.95, rate: 0.3, mobility: 0.55, paint: 0.95 },
    rollSpeed: 4.4, rollWidth: 1.9, rollInkPerMeter: 1.1, rollDamage: 140,
    flickInterval: 0.62, flickWindup: 0.22, flickInk: 9, flickDrops: 9,
    flickDamageNear: 125, flickDamageFar: 30, flickSpeed: 17, flickSpreadDeg: 34,
    impactRadius: 1.0,
    moveSpeedFiring: 4.4,
    special: 'slam', specialCost: 170,
  },
  charger: {
    id: 'charger', name: '微光蓄能枪', kind: 'charger', class: '蓄能枪', sub: 'bomb',
    blurb: '按住蓄力，松开射出一道长距离贯穿线。满蓄力可击倒。',
    stats: { range: 1.0, damage: 1.0, rate: 0.25, mobility: 0.35, paint: 0.45 },
    chargeTime: 1.0, rangeMin: 11, rangeMax: 27, damageMin: 40, damageMax: 160,
    inkFull: 18, lineSplatEvery: 1.2, lineRadius: 0.55, impactRadius: 1.2,
    moveSpeedFiring: 1.8,
    special: 'storm', specialCost: 180,
  },
  blaster: {
    id: 'blaster', name: '爆裂爆破枪', kind: 'blaster', class: '爆破枪', sub: 'bomb',
    blurb: '弹速较慢，弹丸会在半空爆开。直击可瞬间击倒。',
    stats: { range: 0.55, damage: 0.9, rate: 0.3, mobility: 0.6, paint: 0.5 },
    fireInterval: 0.78, directDamage: 125, splashDamageMax: 70, splashDamageMin: 30,
    splashRadius: 2.6, inkPerShot: 9, projSpeed: 23, range: 10.5,
    impactRadius: 1.5, burstRadius: 1.9,
    moveSpeedFiring: 4.0,
    special: 'storm', specialCost: 180,
  },
  dualies: {
    id: 'dualies', name: '双鳍双枪', kind: 'dualies', class: '双枪', sub: 'bomb',
    blurb: '双持手枪交替射击。射击中跳跃可闪避翻滚，随后落地集中倾泻火力。',
    stats: { range: 0.42, damage: 0.4, rate: 0.95, mobility: 0.95, paint: 0.55 },
    fireInterval: 0.083, damage: 30, inkPerShot: 0.85,        // 双手交替：12 发/秒，4 次命中击倒
    projSpeed: 32, straightTime: 0.11, range: 11,
    spreadGround: 6.5, spreadAir: 12, spreadFirst: 0.5, bloomPerShot: 0.25, spreadLock: 2.2,
    impactRadius: 0.75, trailRadius: 0.38, trailEvery: 1.15,
    moveSpeedFiring: 5.0,
    rollInk: 7, rollTime: 0.3, rollDist: 2.8, rolls: 2, lockTime: 0.5, lockInterval: 0.07,   // 闪避翻滚 → 锁定炮塔
    special: 'slam', specialCost: 180,
  },
  slosher: {
    id: 'slosher', name: '潮桶泼溅桶', kind: 'slosher', class: '泼溅桶', sub: 'bomb',
    blurb: '以弧线泼出沉重的墨浪：越过掩体、泼上高台，落点留下一道厚实的墨带。',
    stats: { range: 0.58, damage: 0.8, rate: 0.4, mobility: 0.6, paint: 0.78 },
    fireInterval: 0.62, windup: 0.13, inkPerShot: 7.5,
    projSpeed: 15, grav: 22, range: 9.5, drops: 8,
    damageHead: 70, damageTail: 34, splashRadius: 1.1, splashDamage: 26,
    impactRadius: 1.05, trailRadius: 0.5, trailEvery: 1.4,
    moveSpeedFiring: 4.2,
    special: 'slam', specialCost: 175,
  },
  splatling: {
    id: 'splatling', name: '涡旋旋转枪', kind: 'splatling', class: '旋转枪', sub: 'bomb',
    blurb: '按住蓄力旋转，松开射出高速长墨流。蓄力越久，持续射击时间越长。',
    stats: { range: 0.78, damage: 0.55, rate: 1.0, mobility: 0.38, paint: 0.7 },
    chargeTime: 0.85, burstMin: 0.3, burstMax: 1.7, fireInterval: 0.066, damage: 28, inkPerShot: 0.6,
    projSpeed: 40, straightTime: 0.16, range: 15,
    spreadGround: 3.2, spreadAir: 7, spreadFirst: 0.6, bloomPerShot: 0.05,
    impactRadius: 0.8, trailRadius: 0.42, trailEvery: 1.2,
    moveSpeedCharging: 2.4, moveSpeedFiring: 3.4,
    special: 'storm', specialCost: 195,
  },
};
export const WEAPON_ORDER = ['shooter', 'dualies', 'splatling', 'roller', 'slosher', 'charger', 'blaster'];

export const SUB = {
  bomb: {
    id: 'bomb', name: '溅射炸弹', inkCost: 70, throwSpeed: 13.5, fuse: 0.95,
    radius: 3.1, damageMax: 180, damageMin: 35, paintRadius: 2.7,
  },
};

export const SPECIALS = {
  slam: { id: 'slam', name: '潮汐重砸', blurb: '跃起后猛然砸下，掀起巨大的墨水冲击波。', rise: 0.55, hang: 0.25, radius: 5.2, killRadius: 3.2, damageMax: 180, damageMin: 55 },
  storm: { id: 'storm', name: '墨雨风暴', blurb: '掷出雨云，浇淋下方的涂地。', duration: 6.5, radius: 3.4, dps: 34, throwSpeed: 16, driftSpeed: 1.1 },
};

// ---- 对局 ----
export const MATCH = {
  durations: [90, 180],     // 秒
  defaultDuration: 180,
  finalCountdown: 10,
  teamSize: 4,
  pointsPerM2: 1.0,          // 每平方米新涂墨的涂地点数
};

export const DIFFICULTY = {
  // aimOmega / aimTurn：机器人瞄准弹簧刚度（rad/s）和转向速率上限（rad/s）—— 见 bots.js
  easy:   { id: 'easy',   name: '轻松',  reaction: 0.55, aimError: 0.11, fireDiscipline: 0.55, awareness: 16, aimOmega: 9,  aimTurn: 7 },
  normal: { id: 'normal', name: '标准',  reaction: 0.32, aimError: 0.06, fireDiscipline: 0.8,  awareness: 21, aimOmega: 13, aimTurn: 10 },
  hard:   { id: 'hard',   name: '凶悍', reaction: 0.17, aimError: 0.03, fireDiscipline: 0.95, awareness: 26, aimOmega: 18, aimTurn: 14 },
};

// 每个关卡都可白天或黄昏游玩：`times` 将一天中的时间映射到环境主题（`theme` 是
// 关卡的白天外观，保留给旧调用方）。用 mapTheme(map, time) 选择。
export const TIMES = ['day', 'dusk'];
export const mapTheme = (map, time = 'day') => (map && map.times && map.times[time]) || (map && map.theme) || 'day';
export const MAPS = [
  { id: 'tidewater', name: '潮水广场', blurb: '海边的港湾广场，被阳光晒得发白。', theme: 'day', times: { day: 'day', dusk: 'sunset' } },
  { id: 'kelpline', name: '海带线车站', blurb: '堆满集装箱的货场，有格栅栈道、下沉沟槽和钢制龙门平台。', theme: 'day', times: { day: 'day', dusk: 'sunset' } },
  { id: 'halyard', name: '帆索码头', blurb: '漂浮的码头、搁在垫木上的拖船，以及横泊在中央的汽车渡轮。当心水面。', theme: 'golden', times: { day: 'golden', dusk: 'sunset' } },
];

export const BOT_NAMES = [
  '鱿豆', '墨斑', '马洛', '墨薇', '皮普', '珊瑚', '激流', '海苔', '苏琪', '热情',
  '海带', '滴答', '章鱼', '撒撒', '泡泡', '莫克西', '朱诺', '芥末', '气泡', '圈圈',
];

// ---- 进度 ----
export const PROGRESSION = {
  xpForLevel: (lvl) => 800 + lvl * 350,
  xpWin: 1200, xpLose: 500, xpPerTurfPoint: 1.0, xpPerSplat: 40,
};

// ---- 设置默认值（持久化于 localStorage 'inkwave.settings'）----
export const DEFAULT_SETTINGS = {
  sensitivity: 1.0,         // 鼠标倍率 0.2..3
  padSensitivity: 1.0,
  invertY: false,
  fov: 82,                  // 16:9 下的水平 FOV，65..100
  quality: 'high',          // 'low' | 'medium' | 'high' | 'ultra'
  shadows: true,
  bloom: true,
  cameraShake: 1.0,         // 0..1
  showFps: false,
  master: 0.8, music: 0.6, sfx: 0.85,
  colorblind: false,
  minimap: true,
  matchLength: 180,
  difficulty: 'normal',
  rumble: 1.0,              // 手柄振动 0..1（仅在手柄是最后使用的设备时）
  aimAssist: 1.0,           // 手柄辅助瞄准 0..1
  aimAssistMouse: false,    // 鼠标的可选辅助瞄准
};

// 渲染器 + fx 使用的质量预设。
export const QUALITY = {
  // pixelRatio = devicePixelRatio 的上限（Retina 屏幕最高以该密度渲染）
  low:    { pixelRatio: 0.75, shadowSize: 1024, msaa: 0, bloom: false, ao: false, paintAtlas: 2048, particles: 0.4 },
  medium: { pixelRatio: 1.0,  shadowSize: 2048, msaa: 2, bloom: true,  ao: false, paintAtlas: 2048, particles: 0.7 },
  high:   { pixelRatio: 1.5,  shadowSize: 4096, msaa: 4, bloom: true,  ao: true,  paintAtlas: 4096, particles: 1.0 },
  ultra:  { pixelRatio: 2.0,  shadowSize: 4096, msaa: 4, bloom: true,  ao: true,  paintAtlas: 4096, particles: 1.0 },
};
