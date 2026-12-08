# NEON//DIVE

浏览器里跑的赛博朋克跑酷 FPS。three.js + WebSocket，单机和联机共用一套代码。

**移动手感**照 Apex 的动量模型做：地面加速 / 空中 tap-strafe / 滑铲 / 跑墙 / 蹬墙跳 / 钩索摆荡。
**战斗**是 R-99 式的重枪感：首发准、连发强上跳、明显回正。

---

## 技术栈

| 部分 | 实现 |
|---|---|
| 渲染 | three.js 0.169（ES module，走 importmap 指向 `vendor/`） |
| 物理 | 自己写的 AABB 世界 + BVH 加速（`three-mesh-bvh`） |
| 联机 | 原生 `node:http` + 手写 WebSocket 帧编解码，无第三方依赖 |
| 音频 | Web Audio API |
| 手柄 | Gamepad API |

服务端只有 `server.mjs` + `net/` 两个文件，**零 npm 依赖**，`node server.mjs` 直接跑。

---

## 快速开始

```bash
node server.mjs
```

打开 `http://127.0.0.1:5180/` 就是单机版。

联机需要口令（防止陌生人蹭房）：

```bash
MP_PASSWORD=你的口令 PORT=5180 node server.mjs
```

```
http://127.0.0.1:5180/?mp=1&k=你的口令     城市
http://127.0.0.1:5180/?mp=2&k=你的口令     竞技场
```

`?mp` 同时是联机开关和选图。不带 `?mp` 时纯单机，不需要口令。

---

## 操作

| 键 | 动作 |
|---|---|
| WASD | 移动 |
| Shift | 冲刺 |
| Space | 跳跃 / 二段跳 / 蹬墙跳 |
| C | 滑铲（需要一定速度） |
| 右键 | 开镜 |
| R | 换弹 |
| Q | 切换武器 |
| F | 快速近战 |
| 3 | 近战武器（传家宝） |
| T | 战术技能（钩索 / 穿越门） |
| WASD + Shift 贴墙 | 自动跑墙，朝墙推 W 上墙翻越 |

手感参数全部集中在 `src/config.js` 的 `MOVE` 对象里，改完直接生效。

---

## 目录

```
src/
  main.js          主循环、输入、场景装配
  player.js        移动物理（地面 / 空中 / 滑铲 / 跑墙 / 蹬墙）
  config.js        手感与武器数值表
  weapons.js       射击、弹道、后坐力
  tactical.js      钩索、抓人钩、传送门
  world.js         地图装配（无限城 / 竞技场）
  maps/arena.js    程序化竞技场，不依赖任何素材
  physics.js       AABB 碰撞世界
  hud.js           准心、血条、击杀提示
  settings.js      设置项定义与持久化
  settingsui.js    设置面板
  data/            武器数据与后坐力曲线
mp/
  boot-mp.js       联机接入层
  netclient.js     WebSocket 客户端
  remote.js        远程玩家插值
  ui-mp.js         联机 UI（连接面板 / 记分板）
net/
  protocol.mjs     协议常量与清洗函数
  ws-server.mjs    WebSocket 帧编解码
server.mjs         静态服务 + 房间逻辑 + 服务端弹道
```

---

## 关于 assets

仓库里**不包含** `assets/`（92 MB 的武器模型和贴图）。

没有它游戏仍然能启动，但枪械会退化成程序化的方块模型。想看到完整的枪模，需要把素材放进 `assets/`，目录结构参考 `assets/manifest.json`。

`vendor/` 里的 three.js 是必需的，已包含在仓库里。

---

## 联机架构

**位置权威在客户端手里**，服务端只负责转发、结算伤害和保证一致性：

- 每个客户端自己跑完整物理，30 Hz 上报位置
- 服务端 20 Hz 广播全量快照，客户端在 80 ms 缓冲里插值
- 弹道由服务端用客户端上传的碰撞盒做积分，防止改客户端刷伤害
- 抓人钩只发事件（`GRAB`），被抓方自己移动并上报——所以松手不会弹回原地

细节见 `HANDOFF-MP.md`。

---

## 部署

见 `DEPLOY.md`，或一键脚本：

```bash
sudo bash deploy/install.sh '你的口令'
```

需要 Node 18+，**必须走 HTTPS 或 localhost**——浏览器只在安全上下文下允许 `requestPointerLock`，没有鼠标锁定游戏没法玩。

---

## 已知限制

- 服务端不做位置校验（`MAX_SPEED_SANITY` 定义了但没接上），改客户端可以瞬移
- 地图由 URL 的 `?mp=` 在页面加载时决定，运行中换图需要重载
- 房间的地图由第一个上传世界的人决定，房间空了才重置
