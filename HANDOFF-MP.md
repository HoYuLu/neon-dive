# NEON//DIVE — 局域网联机版（独立构建）

> 交接档案。新开对话第一句说「读 cyberfps-mp/HANDOFF-MP.md，接着做」。

- 生成时间：2026-11-29 ｜ **最近更新：2026-12-10**（见第 13 章）
- 目录：`F:\app\test\cyberfps-mp`
- 单机版仍在 `F:\app\test\cyberfps`，**两者完全独立**：本目录自带 `src/`、`vendor/`、`assets/` 的全量副本，互不影响。

**第 13 章是当前进度**（2026-12-08~09）：地图 URL 化、抓人同步、移动手感、检视动画残留、传家宝锁死、后坐力实测重建（上述改动均已审查并提交 git，见 13.10）。

---

## 1. 怎么跑

```powershell
cd F:\app\test\cyberfps-mp
node server.mjs            # 或双击 start-lan.bat
```

启动后终端会打印三条地址：

```
本机:     http://127.0.0.1:5180/?mp
局域网:   http://10.204.89.214:5180/?mp   (宽带连接)
局域网:   http://169.254.209.164:5180/?mp (以太网)
```

把「局域网」那条发给同一网段的朋友，浏览器直接打开即可。**必须带 `?mp`**，否则走单机逻辑。

- 改端口：`node server.mjs --port 5190` 或 `$env:PORT=5190; node server.mjs`
- 房上限 12 人，快照 20Hz
- Windows 首次运行会弹防火墙提示，选「允许访问」，否则局域网连不上

### 客户端

浏览器打开 → 输入昵称 → 连接 → 「进入 · 点击开始」。
同一台机器也能开两个标签页自测（本机回环，延迟 1~4ms）。

---

## 2. 架构

**服务端权威**，客户端不做预测、不做回滚，只有输入上报 + 插值显示。

```
浏览器                                 Node 服务端
────────────────────────────────────  ────────────────────────────────
mp/netclient.js   ←  WELCOME/SNAPSHOT →  server.mjs     玩家表、血量、击杀
     │                PEER_JOIN/LEAVE      │            复活计时、死亡回顾
     │                DAMAGED/KILL/DEAD    │
     │                RESPAWN/RECAP        │
     ├─ mp/remote.js   远程玩家渲染 + 插值（110ms 延迟缓冲）
     ├─ mp/ui-mp.js    连接面板 / 状态条 / 记分板 / 击杀播报 / 死亡回顾
     └─ mp/boot-mp.js  把上面三个接到单机系统上（只改 main.js 里 3 处）
```

- 传输：裸 WebSocket（`net/ws-server.mjs` 手写 RFC6455，无第三方依赖），路径 `/ws`
- 协议常量：`net/protocol.mjs`（服务端与浏览器共享同一份）
- 服务端 tick：20Hz 全量快照；客户端上报：20Hz

### 为什么远程玩家能直接用现成武器命中

`src/weapons.js` 的命中链路是鸭子类型：

```js
for (const e of this.enemies) { const hit = e.rayHit(origin, dir, endT); ... e.takeDamage(dmg, head, p) }
```

`mp/remote.js` 的 `RemotePlayer` 实现了 `alive / rayHit / takeDamage`，塞进 `weapons.setEnemies([...敌人, ...远程玩家])` 后，
**射击、爆头判定、命中音效、伤害数字全部复用原代码**，一行武器逻辑都没改。

服务端只接受 `{t:'hit', target, dmg, head}` 并做四道校验：目标存在且未死、每秒 40 次预算、单发 ≤200、双方距离 ≤320m。

---

## 3. 相对单机版改了什么

只动 3 个文件里的少量地方（其余是新增）：

| 文件 | 改动 |
|---|---|
| `src/main.js` | `import { installMP }`；创建 `const mp = installMP({...})`；`weapons.setEnemies(...)` 交给 mp 维护；帧循环里 `if (mp) mp.update(dt)` 放在**暂停判断之前**；死亡复活分支加 `mp.handlesRespawn` 判断 |
| `src/player.js` | 无改动（联机回血在 boot-mp 里用每帧 `lastDamage = 0` 关掉） |
| 其余 `src/*` | 原样复制，未改 |

新增目录：

```
net/ws-server.mjs   手写 WebSocket 服务端（帧编解码、分片、ping/pong、close）
net/protocol.mjs    协议常量 + 位置/名字清洗
server.mjs          静态文件 + 局域网监听 + 房间状态机
mp/netclient.js     浏览器端 WS 客户端（自动重连、RTT 测量）
mp/remote.js        远程玩家角色（模型、名牌、血条、插值、命中接口）
mp/ui-mp.js         全部联机 UI（连接面板/状态条/记分板/播报/死亡回顾）
mp/boot-mp.js       装配层
tools/cdp.mjs       CDP 探针驱动（可指定 CDP_INDEX 选标签页）
tools/probe-*.js    各种实测探针
```

---

## 4. 踩过的坑（都是实测出来的，别重犯）

### 4.1 后台标签页 rAF 会停，不能拿渲染帧当心跳

最初把「状态上报」写在 `frame()` 里。切到别的标签页后实测 `framesPerSec = 0` —— 浏览器挂起了 rAF，
于是不再上报 → 服务端判超时 → 每 35 秒踢一次。

**改法**：上报走独立 `setInterval`（`mp/boot-mp.js` 的 `startUpload`），渲染只负责插值与绘制。
`main.js` 里 `mp.update(dt)` 也挪到暂停分支**之前**，暂停/未开始时远程玩家照样插值。

### 4.2 存活判定必须用 WebSocket 协议层 pong

`setInterval` 在后台标签页会被节流到 1 秒甚至 1 分钟一次，久了还是会超时。
浏览器的网络栈会自动回 pong（不经过页面 JS、不受节流影响），所以：

- `net/ws-server.mjs`：收到 PONG 时更新 `conn.lastPongAt`
- `server.mjs`：`t - p.conn.lastPongAt > 60000` 才踢（60 秒）

`lastStateAt` 仍然记录，但**不再用于踢人**。

### 4.3 刚连上就被踢：时间戳初值

`lastStateAt: 0` 时 `t - 0` 立刻超过阈值，第一帧心跳就断开。所有时间戳字段初值必须是 `now()`。

### 4.4 复活必须是服务端权威

`main.js` 里有两处 `doRespawn()`：正常分支和「暂停/隐藏」分支。
只给前一处加 `mp.handlesRespawn` 判断是不够的——后台标签页走的是后一处，会**本地自行复活**，
表现为「死亡计数 +1、但血瞬间回满、死亡界面一闪而过」。

**两处都必须判断**，并且倒计时改用 `mp.respawnRemainingMs()`。

### 4.5 死亡回顾的截图时机

死亡到复活只有 3 秒，而工具调用之间有模型往返，很难刚好卡在窗口内截图。
做法：`MPUI` 保留 `_lastRecap`，`replayLastRecap()` 可随时重新弹出，便于验收。

### 4.6 CDP 探针要能选标签页

两个标签页 URL 完全一样，`json/list` 顺序也不稳定。`tools/cdp.mjs` 加了 `CDP_INDEX`
按序号选，用 `--list` 先看列表。要先确认「哪个标签是哪个玩家」，读 `window.__mp.net.name`。

### 4.7 重连退避不能在 onopen 里清零

`_retry` 原本在 `ws.onopen` 里重置为 400ms。问题是「握手成功但 JOIN 被拒」也会触发 onopen，
于是被拒一次 → 400ms 后重连 → 又被拒，形成每秒 2~3 次的无脑重连（实测刷出上百条 close 日志）。

**改法**：只有收到 `WELCOME` 才重置退避；并且客户端的 `S2C.ERROR` 处理器要 `net.close()` 停止重连，
把「口令错误 / 房间已满」显示在连接面板上。

---

## 5. 公网部署（可选）

设置 `MP_PASSWORD` 后，页面必须带 `?mp&k=口令` 才能打开，静态资源靠首次校验写入的 Cookie 放行。
文本资源走 gzip（`three.module.js` 1.3MB → 264KB），`/assets` `/vendor` 长缓存、HTML 与入口脚本不缓存。

一键部署脚本：`deploy/install.sh`（Node + 用户 + systemd + ufw + 自检），
systemd 单元：`deploy/neon-dive.service`。
详细步骤、防火墙、备案、流量估算见 [DEPLOY.md](DEPLOY.md)。

实测资源占用（2 人在线）：RSS 53.7MB、456 秒累计 CPU 4.1 秒。

---

## 6. 死亡回顾（伤害明细）

服务端在击杀瞬间给死者下发 `S2C.RECAP`：

```js
{
  t: 'recap',
  killer: '玩家名', weapon: 'ar',
  totalDmg: 145, totalHits: 2,          // 只统计「被击杀者打到」的部分，面板大字
  entries: [{ dir:'in'|'out', name, wpn, dmg, head }],   // 按时间顺序，最多 24 条
  byAttacker: [{ name, dmg, hits, wpn }]                 // 按对手聚合
}
```

- `dir:'in'` = 我受到（红色左边框），`dir:'out'` = 我打中（青色左边框）
- 面板默认选中最后一条（致命一击），`← →` 或 `A / D` 切换，复活时自动关闭
- 服务端在每个玩家的 `dmgLog` 里同时记「进」和「出」两条，重生时清空
- 一次最多显示 8 行（避免裁出半行），窗口跟随选中项滚动，底部会注明「仅显示最近 8 发（共 N）」

---

## 7. 验收记录（实测）

| 项 | 结果 |
|---|---|
| 双端互见 | 两端 `remotes.size = 1`，模型在场景内、可见、名字牌正确 |
| 状态同步 | 20 条/秒上报，对端快照缓冲 12 条，插值平滑 |
| 伤害链路 | 6×22=132 → 护甲 100 扣光、血 100→68，与预期一致 |
| 击杀 | 目标 `hp 0 / alive false / 模型隐藏`，击杀方计数 +1 |
| 死亡回顾 | 收到 `killer / totalDmg 200 / totalHits 5 / 10 条记录`，面板正确渲染 |
| 条目切换 | `rewind` 14→13→12，`ArrowLeft/Right` 同步生效 |
| 复活 | 3 秒后服务端下发 RESPAWN，血量护甲满、回到出生点 |
| 稳定性 | 后台标签页连续 10 分钟不掉线（协议层 pong 判活） |
| 帧率 | 双开同机 200 FPS（本机回环） |

---

## 8. 还没做的（要接着做从这里挑）

1. **服务端射线校验**：现在伤害由客户端上报，服务端只查距离/频率/上限。局域网够用，跨网需要服务端 `raycast`（`src/physics.js` 是纯 JS，可以直接搬进服务端）。
2. **延迟补偿**：没有回滚，高延迟下打移动目标需要提前量。
3. **出生点选择**：现在随机取 `world.spawnPoints[spawnIdx]`，没有做「远离敌人」的加权。
4. **观战/回放**：死亡 3 秒内只能看回顾面板，没有击杀者视角。
5. **房间/密码**：单房间，无鉴权。
6. **队伍**：全员混战，没有阵营。

---

## 9. 探针速查

```powershell
cd F:\app\test\cyberfps-mp

node tools/cdp.mjs --list                                  # 列出页面
node tools/cdp.mjs --file tools/probe-mpstate.js           # 两端联机状态
node tools/cdp.mjs --file tools/probe-killfast.js          # 瞬间击杀对端（测试用）
node tools/cdp.mjs --file tools/probe-hit.js               # 连射 6 发，看护甲/血量
node tools/cdp.mjs "window.__mp.events()"                  # 联机事件日志
node tools/cdp.mjs "window.__mp.ui.replayLastRecap()"      # 重弹死亡回顾

$env:CDP_INDEX='1'                                         # 选第 2 个标签页
```

`window.__mp` 暴露：`id / net / remotes / ui / events() / clearEvents() / respawnRemainingMs() / handlesRespawn`。

## 10. 服务端权威弹丸 + 击杀/碎甲表现 + 新地图（2026-11-29 07:15）

### 10.1 服务端完整弹丸（伤害不再由客户端说了算）

- 客户端只发 `C2S.FIRE {o, d, wpn}`：出膛点 + 方向。
- 服务端 `simulateProjectile()` 用上传的碰撞盒（`C2S.WORLD`，arena = 106 盒）分步推进，
  命中玩家的胶囊体后按 `BALLISTICS[wpn]` 的部位伤害结算。
- 反作弊三层：出膛点必须在自己 4m 内；每秒发数/伤害预算；单发上限。
- 实测：4 发 R-99（body 13）→ 护甲 100 → 36，客户端全程没参与判定。

### 10.2 击杀 / 碎甲 / 跳字 / 换弹圈（与离线一致）

| 表现 | 触发点 | 调用 |
|---|---|---|
| 击杀骷髅头 | `S2C.KILL` 且 killer=me | `hud.addSkull()`（最多叠 6，超时归零） |
| 击杀大字 + 音效 | 同上 | `hud.onKill(head)` + `audio.playKill()` |
| 快速换弹圆圈 | 击杀 / 碎甲 | `weapons._grantFastReload(4000)` → 内部驱动 `hud.startFastReloadRing` |
| 碎甲大字 + 音效 | 本地预测 `RemotePlayer.onBreak` / 服务端 ack `type=break` | `hud.shieldBreak()` + `audio.playHit('break')` |
| 命中跳字 | `S2C.DAMAGED {ack:true}` | `hud.addDamage(伤害差)` |

> 跳字必须在 ack 分支算「前后血量差」，不能用固定伤害值——护甲/血量两段扣，实际值只有服务端知道。

### 10.3 听声辩位

`playPositionalShot()`：`StereoPannerNode.pan` = 枪声世界方向在相机右向量上的投影，
音量按 `(26/d)^1.2` 衰减。`AudioContext` 被浏览器挂起时先 `resume()` 再播，
否则守卫 `state === 'running'` 会把所有声音吞掉（这也是上一版「没声音」的原因）。

### 10.4 配枪锁定（只在首次进入 / 死亡后可改）

- `settingsui.js` 导出 `setLoadoutLocked()` 并挂到 `window.__setLoadoutLocked`。
  **不能从 `window.__settingsUI` 上取**——那是面板实例，没有这个方法（上一版锁不住的根因）。
- 入场解锁；死亡解锁；`S2C.RESPAWN` 重新锁定并 `applyLoadoutNow()` 套用新配枪。
- 死亡当帧 `viewModelRoot.visible = false`，不等复活；「点击恢复」分支也刷新一次。

### 10.5 弹道模式选项

设置面板那一行已删除，改成只读「服务端权威 · 完整弹丸」；
`settings.ballistics` 在联机下强制 `visual`，`#sBallistics` 元素不再存在。

### 10.6 脱战回血（服务端权威）

停火 5s 后每秒 +25 护甲 / +12 生命，先甲后血，通过 `S2C.HEAL` 下发。
常量在 `net/protocol.mjs`：`REGEN_DELAY_MS / REGEN_SHIELD_PER_SEC / REGEN_HP_PER_SEC`。

### 10.7 复活点 ≤50m

`pickSpawnPoint()`：先按「离所有人最远」评分，若最优仍 >50m，则改选
「离目标最近且 ≤50m」的点。实测 40 次采样全部 31m，超限 0 次。

### 10.8 新地图 NEON RING（`?map=arena`）

- 三层垂直：地面散兵区 → 6m 环廊 → 16.6m 四角塔顶；中央 3m 台 + 可爬中柱。
- 92×92m，106 个碰撞盒，离线和联机共用 `src/maps/arena.js`。
- 配套补了引擎原语 `player._stepAssist()`：原来的水平碰撞是硬阻挡，
  0.5m 台阶都能把人挡死（`stepUp` 只定义没实现）；现在沿速度方向探一步、上限 0.42m。

### 10.9 武器图标

`assets/icons/` 放 PNG 即生效（`ar/smg/shotgun/sniper/laser/knife/fall`），
`probeWeaponIcons()` 加载时探测，存在就替代内置 SVG 剪影，缺哪个退回哪个，不会破图。

### 10.10 部署包

`F:\app\test\cyberfps-mp-deploy.tar.gz`（79.6 MB），含 `deploy/install.sh` 与 systemd 单元。

### 10.11 官方武器图标已接入（2026-11-29 07:22）

`assets/icons/` 里已放入 6 张 Apex 官方剪影 PNG（用户提供）：

| 文件 | 武器 | 原始尺寸 |
|---|---|---|
| `ar.png` | R-99 | 144×65 |
| `smg.png` | NEMESIS（复仇女神） | 217×65 |
| `sniper.png` | KRABER（克雷贝尔） | 180×45 |
| `shotgun.png` | PEACEKEEPER（和平捍卫者） | 183×50 |
| `laser.png` | CHARGERIFLE（充能步枪） | 98×45 |
| `knife.png` | 传家宝（刀刃） | 200×46 |

- 原图是深灰剪影，暗底上几乎看不见 → 用 `filter: brightness(0) invert(1)` 翻成纯白，
  再叠 `drop-shadow` 着色；行内图标 54×20，标题区 74×26，`object-fit: contain` 保持比例。
- `fall.png`（坠落）没有官方图，仍走内置 SVG。
- 运行期探测：`probeWeaponIcons()` 逐个 `new Image()`，成功的写进 `window.__iconOk`，
  实测 6 个全部 `true`。

## 11. 脚步 / 音频排查全过程（2026-11-29）

这一节只记结论和教训，别再重复走这些弯路。

### 11.1 最终实现

`mp/boot-mp.js` 的 `stepSound(kind, pos)`：只用游戏自己的 `audio.footstep()`
（与离线版完全一致），按距离衰减到 120m。

```js
function stepSound(kind, pos) {
  const ac = audio && audio.ctx;
  if (!ac) return;
  const dist = Math.hypot(pos[0]-cam.x, pos[1]-cam.y, pos[2]-cam.z);
  if (!Number.isFinite(dist) || dist > 120) return;
  if (kind === 'slide') (audio.slide || audio.footstep)?.call(audio, true);
  else audio.footstep?.(true);
}
```

触发在 `mp/remote.js` 的 `update()`：按 `speed * dt` 积分，每累计 2.1m 一步，
速度上限 12 m/s（防瞬移灌满），步间冷却 0.22s。

### 11.2 走过的五条死路（都试过，都别再用）

| 方案 | 结果 | 原因 |
|---|---|---|
| 合成噪声（520Hz 低通） | `played` 增长但无声 | 能量集中在低频，笔记本扬声器几乎不响 |
| 振荡器 78→40Hz | 完全无声 | 同上，40~80Hz 在多数设备上等于静音 |
| 振荡器 1050→420Hz（中频） | 仍无声 | 帧内 rAF 启动的节点被吞（见 11.3） |
| `_playNamed('shot_ar')` 采样路径 | 仍无声 | 压到 0.275 + wet 卷积后混进环境音 |
| `new Audio(mp3)` 媒体元素 | 无声 → **修 GC 后有声音** | 局部变量元素被 GC（见 11.4） |

### 11.3 关键结论：帧内启动会被吞

同一个函数，控制台调用（`__mp.testStep()`）有声，`rAF` 帧内调用无声。
同参数、同上下文、同 `AudioContext.state = running` 都是 `running` 也不代表能出声。
**延迟到帧后（`setTimeout 0`）重播后就能听到** —— 这是定位这条问题的唯一有效手段。

### 11.4 媒体元素必须常驻引用

```js
const a = new Audio(url); a.play();   // play() 会 resolve，但函数返回后元素被 GC
```
GC 后 `play()` 早已 resolve、`currentTime` 也可能推进过一小段，但**实际发声接近 0ms**。
必须用模块级数组持有 8 个元素轮流用（`stepEl()` 池），这也是唯一能从媒体管线出声的写法。

### 11.5 教训：并行多音源会变成双响

排查期为了让“总有一条能响”，曾同时开 footstep + 采样 + 媒体 + 帧外重播，
结果是**通了但一个脚步响两声**。定位到 `footstep()` 本身可用后必须立刻收敛到单一音源。

### 11.6 探针（收尾已移除，需要时按此重建）

- `__mp.audioDbg()`：`calls / gated / notReady / played / lastDist / pathA / pathBuf / deferredOK / distBad`
- `__mp.testStep()`：不依赖第二名玩家，直接调 `stepSound('step', [cam.x+0.8, cam.y, cam.z])`

**`calls = 0` 时所有字段都是 `undefined`** —— 这只说明没触发，不能当成“探针坏了”。

### 11.7 顺带修掉的两个真 bug

1. **`ui.onRespawn` 从未被赋值**：死亡界面的「恢复」点了走空函数。某次批量替换把
   `boot-mp.js` 里那行赋值删掉了。现在 `ui.onRespawn` → `__demo.start()` + `requestRespawn()`。
2. **设置面板 MutationObserver 自激死循环**：`__applyLockToDom()` 写 `hint.textContent`
   会再次触发 observer，主线程跑死、点按钮浏览器卡死。已加防重入 + 值相同不写。

### 11.8 构建指纹

`server.mjs` 的 `BUILD` 与 `mp/boot-mp.js` 的 `MP_BUILD` 必须同步更新，
`/version` 与 `__mp.build` 都要能看到同一个字符串。排查任何“改动没生效”之前先对一遍它。

## 12. 网络频率：20 → 30 tick（2026-11-29）

`net/protocol.mjs` 三个常量一起改，只改一个会错位：

```js
export const TICK_HZ = 30;            // 服务端快照 33.3ms 一次（原 20 / 50ms）
export const CLIENT_STATE_HZ = 30;    // 客户端上报同频
export const INTERP_DELAY_MS = 80;    // 建议 = 3 个 tick 周期（原 110）
```

服务端 `setInterval(..., TICK_MS)`、客户端 `STATE_INTERVAL = 1000 / CLIENT_STATE_HZ`、
插值 `now - INTERP_DELAY_MS` 全部由这三个常量驱动，没有硬编码残留。

| 项 | 20 tick | 30 tick |
|---|---|---|
| 快照间隔 | 50ms | 33.3ms |
| 插值延迟 | 110ms | 80ms |
| 缓冲窗口（12 帧） | 600ms | 400ms |
| 单房间下行（12 人） | ~24KB/s/人 | ~36KB/s/人 |

弹丸积分 `BALLISTIC_STEP = 1/240` 与 tick 无关，不受影响。

回退方式：把三个常量改回 20 / 20 / 110 即可，代码无其他耦合。

> 带宽参考：12 人满房时服务端下行约 0.43MB/s，200Mbps 带宽下不是瓶颈；
> 真正的门槛是每个玩家的上行（30Hz 上报约 1KB/s，可忽略）。

---

## 13. 2026-12-08 ~ 12-09：地图、抓人同步、移动手感、后坐力实测重建

> 这一段改动横跨两晚，全部实测过，已审查并提交至 git。

### 13.1 地图由 URL 决定（连接面板的选择器已移除）

**两个固定地址**（公网 `101.200.221.114` / 局域网同端口）：

```
?mp=1&k=neon2026   城市（无限城）
?mp=2&k=neon2026   竞技场（NEON RING）
```

`?mp` 不带值时按城市处理，老链接不会坏。

**踩过的坑**：地图曾经由**两套互相独立的代码**分别决定——地形在页面加载时由 `world.js` 读一次 URL 就固定了，而连接面板的选择只改了另一个变量，没参与地形构建。所以「选什么都一样」。现在面板不再询问，`?mp` 是唯一来源；换图靠重新加载页面，服务端另有 `activeWorld` 清空规则（房间空过即重置，不再首个上传者永久锁定）。

### 13.2 抓人（钩索拉拽）两端不同步

**现象**：抓人端看到对方「一直在原地，然后突然出现在面前」；被抓端看到的是「逐渐被拉过去」。

**根因**：`tactical.js` 里钩子飞行结束、进入拉拽阶段时**无条件**执行了 `g.enemy.frozen = true`，没判远程玩家：

```js
if (g.enemy && g.enemy.alive) {
  g.phase = 'pullEnemy';
  g.enemy.frozen = true;    // ← 远程玩家不该走这条
```

`pullEnemy` 的逐帧逻辑里本来分了远程/本地，但进入分支时先把所有人冻住了，那行判断没机会执行。

**次生问题**：远程分支每帧都发一次 `GRAB` 请求（一秒 30 次），已改成只发一次。

**绳长**：被抓方停在 **1.6m**，抓人方判定 **1.45m**，差 15cm 永远达不到，只能干等 2 秒超时——绳子会一直挂着。两端阈值已统一。

### 13.3 移动手感（`src/config.js` 的 `MOVE`，计算在 `player.js`）

| 参数 | 值 | 说明 |
|---|---|---|
| `runSpeed` | 6.2 | 走路（原 7.6） |
| `sprintSpeed` | 9.4 | 冲刺 |
| `accelTime` | 0.5 | **新增**，静止到满速用时，走/跑一致 |
| 滑铲起滑门槛 | `sprintSpeed * 0.75` = 7.05 | 低于此只触发下蹲 |
| 滑铲速度 | 起滑瞬间速度 × 1.5 | |
| `slideReleaseLock` | 2.0 | 锁定段（原 1 秒，实际只生效 1 秒） |

**加速度不写死**，按目标速度反算，走和跑都是 0.5 秒到满速：

```js
const accel = MOVE.accelTime > 0 ? targetSpeed / MOVE.accelTime : MOVE.groundAccel;
```

### 13.4 配枪锁失效

加入房间时调用了 `setLoadoutLocked(false)`，而且只有复活时才设回 `true`——玩家只要不死就永远能改配枪。**改成每帧按存活状态同步**，只在变化时写 DOM。

### 13.5 开镜时枪模歪斜、占满屏（R-99 检视残留）

**现象**：打开设置面板再关掉后，开镜时枪是歪的、占大半屏。诊断行显示 `r=-4,-0.8`（正常应为 0）。

**根因链**：

1. `main.js` 的 `inspect` 分支漏了条件，持枪时也置 `input.inspectPressed = true`
2. `weapons.js` 无条件消费它 → `inspectWeapon()` → 持枪分支设 `meleeAnim = { type: 'inspect', t: 0, dur: 1.4 }`
3. 这个动画的推进条件是 `if (this.meleeAnim && !draw)`——**切刀入画期间 `draw` 非空，`a.t` 不再累加**，`p` 永远到不了 1，`meleeAnim` 再也清不掉
4. 残留的 `viewModelRoot.rotation` 停在 `-4°`

**修复**：
- `main.js` 持枪时按 V **什么都不做**
- `weapons.js` 消费端加 `this.def.kind === 'melee'` 二次防御
- `_vmSanitize` 里开镜时（`adsT > 0.5`）超过 **1.5°（0.026 rad）** 的倾斜一律归零（原阈值 0.25 rad = 14°，-4° 刚好漏过去）

### 13.6 传家宝被锁死：攻击和检视同时失效

**现象**：13.5 的 bug 触发后，切到近战再也打不出招、也检视不了。

**根因**：`_meleeAttack()` 和 `autoInspectFromMove()` 的守卫都在检查一组招式状态字段：

```js
if (this.meleeDraw || this.meleeDrawAbs) return;                        // 攻击
if (this.switchT > 0 || this.meleeDraw || this.meleeDrawAbs
    || this.meleeAttackAnim) return;                                     // 检视
if (this.meleeTwirlAnim) return;
```

这些字段各自靠「`t` 推进到 `dur` 就清」维护，**任何一个 `dur` 变成 `undefined`/`0`，比较永远为 `false`，状态就永久卡住**。

**修复**：新增 `_vmStateWatchdog(dt)`，挂在 `_updateVisual` 之后、`_vmSanitize` 之前，给每个字段设硬超时：

| 字段 | 超时 |
|---|---|
| `meleeDraw` / `meleeDrawAbs` | 2.5s |
| `meleeAnim` | 3.5s |
| `meleeTwirlAnim` | 2.5s |
| `meleeAttackAnim` | 3.0s |
| `_quickMelee` | 2.0s |

这是根治手段：状态机字段再多，任何一条违规路径都不会再把近战锁死。

### 13.7 快速近战键按了没反应：诊断手段

`quickMelee()` 的守卫链静态查下来都正常（`KeyF` 绑定、`actionsForCode` 的 `includes` 匹配、Electron `before-input-event` 只拦 F11/F12/Ctrl+R/W/T/N、`meleeDraw` 从来不被赋值）。

**已在诊断行加 `qm=` 字段**，直接显示上一次被挡的原因：

| 值 | 含义 |
|---|---|
| `ok` | 触发成功 |
| `switch` | 切枪后 0.32s 内 |
| `draw` / `drawAbs` | 入画动画未完成 |
| `qm` | 上一次快速近战还在播 |
| `nomodel` | GLB 未加载完 |
| `nodef` | 武器定义缺失 |

**还没定位到根因**，等实测反馈 `qm=` 的值。

### 13.8 后坐力：按实测靶场弹道重建（R-99 / 复仇女神）

用户提供了两张靶场压枪轨迹截图（靶子旋转 180° 后观图），要求弹道形状与实测一致，并且**停火 2 秒后后坐力从头开始**。

#### 弹孔提取方法（可复现）

试三轮才找对判据：

| 方案 | 结果 |
|---|---|
| 亮度阈值 | 全是木地板反光 |
| 圆度筛选 | 仍混入地板纹理 |
| 局部亮峰（top-hat） | 地板纹理全部命中 |
| **色相判据 `B > R`** | **干净分离** |

决定性的一步是对比采样：

| | RGB | 特征 |
|---|---|---|
| 弹孔 | `(192,201,207)` | **B > R**，冷灰 |
| 木地板 | `(201,186,159)` | **R > B**，暖褐 |

判据 `b > r + 3 && g > r`，连通域后按圆度/面积过滤。脚本在 `F:\app\test\shots-analyze\`（`cool.py` 提取、`build.py` 重采样、`gen*.mjs` 写回）。

#### 坐标变换

「旋转一百八十度」意味着图中 y 向下 = 后坐力上抬，x 需取反：

```js
dx[i] = -Δx_img * k
dy[i] =  Δy_img * k        // 代码里取 Math.abs，符号无关
```

横向/纵向比例经实测校准：

| | 实测横纵比 | 游戏内横纵比 |
|---|---|---|
| R-99 | 0.141 | **0.142** |
| 复仇女神 | 0.257 | **0.244** |

#### 结果

```
r99     30 发  总上抬 10.6°  单发最大 0.63°  loop=0
nemesis 22 发  总上抬  5.4°  单发最大 1.07°  loop=0
```

- **R-99** 保留实测 S 形：前段微左 → 中段左摆最大 → 后段右勾 → 末段摆动加剧
- **复仇女神** 前两发上抬极猛（吃掉总上抬 38%），之后骤降，末端密集抖动
- 复仇女神原 `loopOffset: 13` 会让图案在 13 发处回卷，实测是 22 发一条完整曲线，**已改 0**

数据在 `src/data/recoil-patterns.js` 的 `R99` / `NEMESIS` 两个常量。

#### 2 秒重置（原来 0.3 秒就重置了）

后坐力索引借用了伤害统计的变量：

```js
const step = recoilDeltaAt(pat, this._shotsInString - 1);
```

而 `_shotsInString` 被伤害面板在停火 0.3 秒时清零 → **每停火 0.3 秒弹道就回到第一发**，压枪手感永远对不上图案。

现在拆成独立的 `_recoilIndex` / `_recoilIdle`，停火满 `RECOIL_RESET_IDLE = 2.0` 秒才归零；换枪、换弹也重置。伤害统计继续按 0.3 秒走。

### 13.9 桌面版打包（`F:\app\test\cyberfps\dist\NEON DIVE-win32-x64`）

**不要整体重建 staging**。项目根下有 `dist-new/`（181MB）、`web-dist/`（487 个文件，与 `assets` 重复）、`models_for_marking/`，直接 tar 整个目录打出来是 **406MB**。

按原始 asar 的顶层白名单复制：

```bash
cd /f/app/test/cyberfps
rm -rf .asar-stage && mkdir .asar-stage
for f in assets desktop src vendor config.js server.mjs package.json \
         package-lock.json rsx_cache_db.bin; do cp -r "$f" .asar-stage/; done
cp *.html *.bat _chunks.json .asar-stage/ 2>/dev/null
./node_modules/.bin/asar pack .asar-stage ".../resources/app.asar.new" --unpack-dir assets
```

- **必须用 `--unpack-dir assets` 而不是 `--unpack "assets/**"`**，后者不生效（打出来 124MB）
- 正确体积约 **16.1MB**，`app.asar.unpacked` 里 42 个 GLB / 131 个资源文件
- `asar extract-file` 要传 **反斜杠路径**（`src\data\recoil-patterns.js`），正斜杠会报 not found
- `app.asar` 被运行中的 exe 锁定，替换不了。`resources\应用更新.bat` 会等游戏退出后备份+替换+失败回滚

### 13.10 当前状态 / 待办

**已提交**：`src/data/recoil-patterns.js`、`src/main.js`、`src/weapons.js`、`HANDOFF-MP.md` 均已审查整理并入库（顺带清理了 `main.js` 重复 `break`、`quickMelee` 守卫顺序、`resetReloadState` 后坐力索引归零及复仇女神 `loop=0` 注释）。

`cyberfps/src/` 已同步主改动；单机版另已新增 `harbor` 雨夜港湾地图、开始界面三图切换卡片，并将无限城整图重构替换为**无限城 2.0（SKYLINE CONCOURSE）**，且已完成 `NEON DIVE.exe` 桌面版 `app.asar` 打包更新（详见 `cyberfps/HANDOFF.md` §109–§110）。

**待办**：

1. 快速近战 F 不触发的根因待实测反馈 `qm=` 诊断值
2. 复仇女神横向摆幅保留了实测 95%，若手感过于抖动需再压一档
3. 服务器上的联机版仍是旧代码，需要重新部署（`deploy/` 有一键脚本）
4. 如需在联机版体验新地图，可后续同步单机版 `src/maps/harbor.js`（分配 `?mp=3`）与新版无限城 `src/world.js`
5. 协作规范：每次工作完成后默认同步更新对应交接文件（`HANDOFF.md` / `HANDOFF-MP.md`）
