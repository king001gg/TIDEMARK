<p align="center">
  <img src="assets/stages/halyard-day.webp" alt="黄金时刻的帆索码头" width="100%">
</p>

<h1 align="center">TIDEMARK-《潮痕》</h1>

<p align="center">
  <b>简体中文</b> · <a href="README.en.md">English</a>
</p>

<p align="center">
  一款原创的《斯普拉遁》风格 4v4 涂地射击游戏，直接在浏览器中运行。<br>
  涂满地面，在自己的墨水里潜游，用涂地面积压过对手。
</p>

<p align="center">
  <a href="https://inkwave-aah.pages.dev"><b>▶ 立即游玩</b></a> ·
  <a href="#操作">操作</a> ·
  <a href="#本地运行">本地运行</a> ·
  <a href="#实现原理">实现原理</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a>
</p>

<p align="center">
  <a href="https://github.com/jaydendavisnc/inkwave/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/jaydendavisnc/inkwave/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="three.js r186" src="https://img.shields.io/badge/three.js-r186-000000?logo=three.js&logoColor=white">
  <img alt="无需构建" src="https://img.shields.io/badge/build-none%20needed-2ea44f">
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
</p>

---

## 游戏特色

- **涂地战，4 对 4。** 三分钟一局，涂地面积更大的一方获胜。可与三个难度等级的机器人对战。
- **鱿鱼形态。** 按住按键潜入自己的墨水：高速游动、补充墨罐、攀爬已涂墨的墙壁、海豚跳越过水面缺口。
- **七种武器**，各有手感：Spritzer（射击枪）、涌浪滚筒（Swell Roller）、微光蓄能枪（Glint Charger）、爆裂爆破枪（Popper Blaster）、双鳍双枪（Twinfin Dualies，可闪避翻滚）、潮桶泼溅桶（Tidebucket Slosher）和涡旋旋转枪（Gyre Splatling）。每套配置都附带溅射炸弹与一件特殊武器。
- **三张地图，白天或黄昏。** 潮水广场（Tidewater Plaza）、海带线车站（Kelpline Terminal）和帆索码头（Halyard Marina）——一座仍在运营的码头，中央停泊着一艘汽车渡轮，而水面缺口正是这张图的全部乐趣所在。
- **墨水如液体般流动。** 墨点会扩散并沉降，新鲜的墨水泛着光泽然后逐渐变干，墨滴会沿墙面流下，潜游还会在水面上留下尾迹。
- **一张真正看得懂的地图。** 按住 <kbd>Tab</kbd>，镜头会升起，切入实时战场的移轴微缩模型，上面标有队友位置，并可一键发动超级跳跃。
- **更衣室。** 自定义你的鱿鱼崽：触手样式、头饰、面部和服装。
- **全部程序化生成。** 角色、动画、武器、纹理、道具、音效与音乐全部由代码生成。除两款字体外，没有任何下载资源。

<p align="center">
  <img src="assets/stages/tidewater-day.webp" width="49%" alt="潮水广场">
  <img src="assets/stages/kelpline-dusk.webp" width="49%" alt="黄昏时的海带线车站">
</p>

## 操作

| 动作 | 键盘 / 鼠标 | 手柄 |
|---|---|---|
| 移动 | <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> | 左摇杆 |
| 瞄准 | 鼠标 | 右摇杆 |
| 开火 | 鼠标左键 | RT |
| 鱿鱼形态 | <kbd>Shift</kbd> | LT |
| 跳跃 / 闪避翻滚 | <kbd>Space</kbd> | A |
| 副武器（炸弹） | 鼠标右键 / <kbd>E</kbd> | RB |
| 特殊武器 | <kbd>F</kbd> | Y |
| 地图 + 超级跳跃 | 按住 <kbd>Tab</kbd> 或 <kbd>M</kbd>，然后按 <kbd>1</kbd>–<kbd>4</kbd> 或点击标记 | View |
| 暂停 | <kbd>Esc</kbd> | Start |

手柄在托管的（https）版本中可用。在普通的 `http://` 局域网地址下，浏览器会屏蔽 Gamepad API。

## 本地运行

本项目没有构建步骤。任何静态文件服务器都可以；自带的服务器还会向局域网提供服务，并发送 no-cache 响应头，确保模块更新永远不会读到旧版本。

```bash
git clone https://github.com/jaydendavisnc/inkwave.git
cd inkwave
npm start        # http://localhost:8490
```

实用的 URL 参数：`?map=halyard&time=dusk` 选择地图，`&autostart=180` 跳过菜单直接开始一局 180 秒的比赛，`&autopilot` 让机器人替你操作。

```bash
npm install      # 仅需一次，用于无头工具
npm run check    # 对所有模块做语法检查
npm run smoke    # 在无头 Chrome 中启动并自动驾驶 8 秒，出现控制台报错即失败
npm run build    # 组装 dist/（游戏本体 + 仅它引用到的 three.js 插件）
```

## 实现原理

- **墨水绘制在纹理空间中。** 每个可涂面都占据一张 4K 图集的一部分；墨点在 GPU 上绘制到图集中，同时一个粗粒度的 CPU 网格保持涂地得分与玩法查询同步。关卡着色器把墨水叠在表面上，并赋予它自身的高度、光泽与湿度。参见 [`src/world/paint.js`](src/world/paint.js) 和 [`src/world/inkShading.js`](src/world/inkShading.js)。
- **关卡即数据。** 一张布局是竞技场一半区域的方盒与斜坡列表；另一半由 180° 旋转生成，因此双方始终拥有完全相同的场地。环境光遮蔽离线烘焙（`tools/bake-ao.mjs`）。参见 [`src/world/maps.js`](src/world/maps.js)。
- **角色完全程序化。** 几何体、材质、60 骨骼绑定以及所有动画（移动、鱿鱼形态、武器姿态、次级运动）皆为代码，由基于弹簧的姿态系统驱动。参见 [`docs/RIG.md`](docs/RIG.md)。
- **系统间通过事件通信。** 武器、角色与比赛发出类型化事件；特效、HUD 与音频进行订阅。该契约记录于 [`docs/EVENTS.md`](docs/EVENTS.md) 和 [`docs/CONTRACTS.md`](docs/CONTRACTS.md)。
- **确定性工具链。** 游戏提供冻结/单步调试接口，使连续帧截图、手感测量与机器人模拟可以逐帧复现（`tools/film.py`、`tools/measure-handling.mjs`）。

渲染使用 three.js r186（内置版本，纯 ES 模块 + import map），包含 GTAO、泛光以及自定义调色通道。

## 浏览器支持

目标浏览器为 Chrome 和 Edge；Firefox 亦可运行。Safari 能跑但较慢。高画质预设建议使用独立显卡或较新的集成显卡；设置菜单中提供中、低两档画质。

## 参与贡献

欢迎提交 Issue 和 Pull Request。请阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 了解项目结构与应先运行的检查。

## 许可证

[MIT](LICENSE) © 2026 Jayden Davis。TIDEMARK-《潮痕》是一个独立项目，与任天堂无关；Splatoon 是任天堂的商标。
