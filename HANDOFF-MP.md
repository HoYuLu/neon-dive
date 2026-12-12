# NEON//DIVE — 局域网联机版（独立构建）

> 交接档案。新开对话第一句说「读 cyberfps-mp/HANDOFF-MP.md，接着做」。

- 生成时间：2026-11-29 ｜ **最近更新：2026-12-12**（见第 18 章）
- 目录：`F:\app\test\cyberfps-mp`
- 单机版仍在 `F:\app\test\cyberfps`，**两者完全独立**：本目录自带 `src/`、`vendor/`、`assets/` 的全量副本，互不影响。

**第 18 章是当前进度**（2026-12-12）：修复联机伤害不结算的弹丸迭代器 bug。第 17 章是默认键位与配枪，第 16 章是静态资源长缓存串版。

**线上构建号**：`2026-12-12T11:10+08 fix-projectile-iterator-v80`（`/version` 可查，选择界面底部也会显示）。部署后先确认这个字符串，再判断行为。

> **改 `assets/` 下任何文件都必须同步改 `BUILD`**，否则玩家仍会拿旧缓存。详见 16.6。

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

---

## 14. 统一入口 + 多房间（2026-12-10）

### 14.1 一个网址，先选模式

不再需要记 `?mp=1/2/3`。访问 `http://IP:5180/` 会先出现「单人 / 联机」两张卡片：

| 选择 | 跳转 | 行为 |
|---|---|---|
| 单人 | `?solo` | 走原有单机逻辑，三张地图任选 |
| 联机 | `?mp=1&k=口令` | 进联机大厅 |

入口脚本在 `index.html` 底部，纯 DOM 操作，判断条件是「URL 里没有 `mp` 也没有 `solo`」。
跳转时会**带着 `?k=` 一起走** —— 服务端只拦带 `?mp` 的入口页，不带口令就会被自己的门禁拦成 403。

### 14.2 服务端：单房间 → 多房间

这是本次最大的结构变化。原来 `players` 是一个全局 `Map`，`broadcast` 发给所有人，等于整个进程只有一间房。

现在：

```js
const rooms = new Map();   // roomId → { id, name, mapId, players, activeWorld, password }
```

| 改动点 | 说明 |
|---|---|
| `makePlayer(conn, name, room)` | 玩家带 `room` 引用，同时进全局索引和 `room.players` |
| `broadcast(room, obj, exceptId)` | 只发给同房间，签名多了第一个参数 |
| `pickSpawn(room)` | 出生点分散只看本房 |
| `room.activeWorld` | 地图碰撞**每房独立**，原来全局 `activeWorld` 已删 |
| `simulateProjectile` | 取 `shooter.room` 的碰撞盒和玩家列表 |
| `HIT` / `GRAB` | 校验 `target.room === me.room`，否则能隔房打到人 |
| 主循环 | 外层 `for (const room of rooms)`，复活/回血/快照都按房跑 |
| 断线与心跳 | 从 `room.players` 摘除，房间空了自动 `dropRoom` |

`MAX_ROOMS = 24`（单进程）。一房上限仍是 `MAX_PLAYERS = 12`。

### 14.3 协议扩展

```js
C2S.LIST_ROOMS / CREATE_ROOM / JOIN_ROOM
S2C.ROOM_LIST
```

`JOIN` 保留并降级为兼容路径：自动进第一个未满且无口令的房间，没有就新建。

### 14.4 HTTP 接口

```
GET /rooms
{
  "rooms": [{ id, name, mapId, mapLabel, players, max, alive, locked, ageMs }],
  "maps": { city: "无限城", arena: "竞技场", harbor: "雨夜港湾" },
  "maxPlayers": 12,
  "maxRooms": 24
}
```

走 HTTP 而不是 WebSocket：还没进房间时不该先占一条 WS 连接。**`/rooms` 不需要口令**，否则大厅进不去。

`/health` 增加了 `rooms` 字段。

### 14.5 客户端大厅

`mp/ui-mp.js` 的 `#mp-connect` 从「昵称 + 连接」重做成：

```
昵称
[加入房间] [创建房间]        ← 两个 tab
─────────────────────────
第一间测试房     无限城  1/12   ← 点整行即加入
公开房间
[刷 新]
```

创建页：房间名 / 地图（三选一）/ 口令（可选）/ 创建并进入。

**踩过的坑**：

1. `#mp-wrap` 的 `z-index` 是 60，和 `index.html` 的 `.screen` 相同，而 `.screen` 在 DOM 里更靠后 → 大厅被启动界面盖住，看到的是「进入 · 点击开始」。已提到 120。
2. CSS 选择器写的是 `#mp-pane.hidden`，但元素 id 是 `#mp-pane-join` / `#mp-pane-create` → 两个面板同时显示。已改成分别选择。
3. 列表 3 秒轮询会重建 DOM，正在点的那一行会在按下和抬起之间被换掉（`BROWSER_ELEMENT_STALE`）。现在先比 JSON 签名，内容没变就不重建。

### 14.6 房间地图与客户端地形

地形是页面加载时一次构建好的，热切换代价太大。所以收到 `WELCOME` 时如果 `room.mapId` 和当前地图不一致：

1. 把 `{mode:'join', roomId, roomKey}` 写进 `sessionStorage['mp.pending']`
2. 改 URL 的 `?mp=` 并 `location.search = …` 重载
3. 页面重新加载后自动读 `mp.pending` 并重新进同一个房间

用户只会看到「正在切换到「竞技场」…」然后进图，不用再点一次。

### 14.7 验收记录

WS 层（脚本实测）：

```
✓ A 建房 → r2「竞技场房」竞技场
✓ HTTP /rooms → 1 间: 竞技场房[竞技场] 1/12
✓ B 加入 → 房间人数 2，同房玩家 2 人
✓ A 收到 peerJoin: B
✓ 快照含 2 名玩家
✓ C 建房 → r3「雨港房」雨夜港湾
✓ 跨房隔离：竞技场快照仍只有 2 人
✓ 两间房地图独立（arena / harbor）
✓ 不存在的房间被拒: "房间不存在"
```

口令层：

```
无 mp 访问 /          → 200（能看到模式选择）
无口令访问 ?mp=1      → 403
带口令访问 ?mp=1&k=…  → 200
/rooms               → 200（不要口令）
```

UI 层：模式选择 → 联机大厅 → 房间列表（房名/地图/人数）→ 创建房间（三图下拉）均已截图确认。

### 14.8 还没做的

1. **没有观战 / 房主转移**：房间的生命周期跟着玩家，最后一人离开即销毁
2. **没有房间密码记忆**：每次进带口令的房要重新输
3. **列表不显示延迟**：`roomView` 里有 `alive` 和 `ageMs`，但没渲染 ping
4. **单人模式没有房间概念**：`?solo` 仍走老逻辑

### 14.9 入口改用 sessionStorage（2026-12-10 修订）

**问题**：第一版把模式写进 URL（`?solo` / `?mp=1`），结果是**一旦选过就再也回不到选择界面** —— 浏览器前进一步、书签、刷新，全都被 URL 里的参数直接放进某个模式。用户反馈「选不了单人和联机了」。

更糟的是跳转遮罩：`location.search = …` 前插了一个 `z-index:9999` 的全屏 div。如果导航没发生（或玩家按了后退），那层黑幕会**永久盖住页面**，点什么都点不动。

**现在的做法**：

| 项 | 位置 |
|---|---|
| 模式 | `sessionStorage['mp.mode']` = `solo` \| `mp` |
| 地图（联机） | `sessionStorage['mp.map']` |
| 口令 | `sessionStorage['mp.key']` |
| 待加入的房 | `sessionStorage['mp.pending']` |

URL 永远保持干净（只有 `?k=`）。三个读取点：

```js
// index.html 入口脚本
const mode = sessionStorage.getItem('mp.mode');
if (mode === 'solo' || mode === 'mp') return;   // 已选过，交给正常流程
// 否则显示 #modeScreen

// src/world.js buildWorld
const hasMp = !!q.has('mp') || ssMode === 'mp';
else if (hasMp && ssMap) mapId = ssMap;

// mp/boot-mp.js installMP
if (!params.has('mp') && mode !== 'mp') return null;
```

跳转不再插入遮罩元素，改为给 `documentElement` / `body` 换底色 —— 视觉上还是「黑一下」，但不占布局、不吃事件，导航失败也不会卡死。

兼容：旧的 `?mp=1` 链接仍会被当成联机并写进 sessionStorage；`?reset` 可强制清空记忆回到选择界面。

### 14.10 回到模式选择

三条路径：

| 入口 | 位置 |
|---|---|
| 大厅底部「← 返回模式选择」按钮 | `mp/ui-mp.js` 的 `#mp-back` |
| 大厅里按 **ESC** | 同上，keydown 监听；**焦点在输入框时只退焦，不跳走** |
| 设置面板「回到主页面」 | `src/settingsui.js` 的 `#sHome` |

三者都做同一件事：清 `mp.mode` / `mp.map` / `mp.pending`，**保留 `mp.key`**（口令不必重输），然后 reload。

注意：`?mp` 时 `#mp-wrap` 的 `z-index` 已从 60 提到 120，否则大厅会被 `.screen`（同为 60、DOM 更后）压住。

### 14.11 存储双写 + 构建指纹 + 那个「点了没反应」的坑（2026-12-10 深夜）

部署后反馈「选项能点，但网页加载一圈还是回到主界面」。查下来是两个问题叠在一起。

#### 坑一：`?reset` 会把自己写的 mode 清掉

入口脚本原本这样处理：

```js
if (q.has('reset')) { del('mp.mode'); ... }
```

选完模式调 `location.reload()`，**但地址栏里的 `?reset` 还在**。于是重载时又清一次 —— 玩家看到的循环是「点击 → 刷新一圈 → 回到选择界面」，看起来像点击没生效。

修法：处理完立刻从地址栏摘掉，否则它每次都重新执行一遍。

```js
var u = new URL(location.href);
u.searchParams.delete('reset');
history.replaceState(null, '', u.pathname + (u.search || ''));
```

#### 坑二：只用 sessionStorage 不够

原来的写入是：

```js
var ss = null;
try { ss = sessionStorage; } catch (e) { ss = null; }
function go(v) { try { if (ss) ss.setItem('mp.mode', v); } catch (e) {} }
```

某些浏览器（限制站点数据、隐私模式）会直接抛错，而这里 `catch` 是空的 —— **写入静默失败，玩家看不出任何异常**，只是点了没反应。

现在双写双读，任一个可用就够：

```js
function get(k) {
  try { var v = localStorage.getItem(k); if (v != null) return v; } catch (e) {}
  try { return sessionStorage.getItem(k); } catch (e) {}
  return null;
}
function set(k, v) {
  var ok = false;
  try { localStorage.setItem(k, v); ok = true; } catch (e) {}
  try { sessionStorage.setItem(k, v); ok = true; } catch (e) {}
  return ok;
}
```

`set` 返回是否成功；两个都失败时弹一句明确提示，不再静默。

`world.js` / `boot-mp.js` / `backToMode()` / 设置里「回到主页面」全部同步成双读双清 —— 只要有一处只清了一半，残留的 mode 就会让选择界面弹不出来。

#### 坑三：构建号不变，分不清新旧

`server.mjs` 的 `BUILD` 原来停在 `2026-12-10T22:05+08 perf-3maps`，改了几轮代码它都没动。结果 `?version` 返回的指纹对不上实际代码，部署有没有生效只能靠猜。

现在改成带特征的字符串：

```js
const BUILD = '2026-12-10T23:10+08 lobby-session-v2';
```

并且**直接显示在界面上** —— 选择界面底部一行灰色小字，从 `/version` 拉。看不到这行字就说明部署没生效。

#### 界面上常驻的诊断

启动界面地图选择下方有一行小字：

```
mode=mp  storage: local=yes session=yes
```

| 看到什么 | 含义 |
|---|---|
| `mode=(null)` | 没记住选择，会一直停在选择界面 |
| `mode=solo` / `mode=mp` | 记忆正常 |
| `storage: local=no` | localStorage 被浏览器禁了 |
| 整行都没有 | 跑的是旧包 |

排查「点了没反应」时不用开控制台，看这行就够。

#### 验收

| 步骤 | 结果 |
|---|---|
| `?reset&k=…` | 显示选择界面，且 `?reset` 被从地址栏摘掉 |
| 点「联机」 | `mode=mp`，大厅弹出（昵称回填、房间列表、返回按钮） |
| 点「← 返回模式选择」 | 回到选择界面 |
| 点「单人」 | 进单机启动界面 |
| 设置 →「回到主页面」 | 回到选择界面 |
| 全程 URL | 始终是 `/?k=…`，没有 `mp` / `solo` / `reset` 尾巴 |

### 14.12 当前仓库状态（2026-12-11 15:30）

**22 个文件未提交**，包含第 13 章的桌面端修复和第 14 章的联机重构：

```
M  HANDOFF-MP.md  index.html  mp/boot-mp.js  mp/netclient.js  mp/ui-mp.js
M  net/protocol.mjs  server.mjs
M  src/assets.js  src/audio.js  src/enemies.js  src/gamepad.js  src/hud.js
M  src/kit.js  src/main.js  src/maps/arena.js  src/physics.js  src/player.js
M  src/settings.js  src/settingsui.js  src/tactical.js  src/world.js
?? src/maps/harbor.js          ← 新增地图，必须一起提交，否则引用它的 world.js 会报错
```

最后一条提交是 `52618f5 docs: 同步记录单机版无限城2.0与交接更新规范`。

**建议的提交拆分**（现在一次性提交也能用，但混在一起不好回滚）：

1. `feat(map): 雨夜港湾 NEON HARBOR // PIER-09` —— `src/maps/harbor.js` + `world.js` 的地图路由
2. `feat(mp): 多房间 + 统一入口 + 联机大厅` —— `server.mjs`、`net/protocol.mjs`、`mp/*`、`index.html`
3. `fix: 入口存储双写、?reset 自清、构建指纹上界面` —— 与上一条同文件，按需合并
4. `docs: HANDOFF 第 14 章`

### 14.13 联机大厅 5 项修复 + Apex PC 0.3 辅瞄 + 上楼钩修复（2026-12-11）

1. **修复统一入口联机大厅的 5 个问题**：
   - **`src/main.js`**：`MP_MODE` 对齐双存储 `mp.mode === 'mp'`（修复从统一入口进联机时误刷 7 个本地 AI 敌人以及 ESC 暂停露出单机三图切换卡片的问题）；单人切图不再在 URL 残留 `?map=`。
   - **`mp/ui-mp.js`**：新增内联加密房间口令输入栏（`#mp-key-prompt` / `#mp-join-key`），点击「需要口令」的房间后输入口令即可加入；回车默认跳过加密房；`backToMode()` 同步清理地址栏 `?mp/?solo/?map/?reset`（保留 `?k=`）。
   - **`mp/boot-mp.js` / `mp/netclient.js` / `src/world.js` / `src/settingsui.js`**：`mp.map` / `mp.pending` / `mp.key` 全部统一为 `localStorage + sessionStorage` 双写双读；`S2C.ERROR` 清理 `mp.pending` 并恢复 `createBtn` 可点状态；`world.js` 联机下优先服从房间 `mp.map` 不被残留 `?map=` 锁死；`#sHome` 同步清理地址栏残留参数。
   - **`server.mjs` / `mp/boot-mp.js`**：构建号同步更新为 `2026-12-11T15:50+08 apex-aa-ledge-v3`。
2. **手柄辅助瞄准对齐 Apex PC 0.3**（`src/main.js`）：`computePadAimAssist()` 实现 0.3 旋转跟枪（仅摇杆输入时生效，兼容联机远程玩家 `weapons.enemies`）+ 38% 世界气泡减速 + 高倍狙击镜关闭 + 墙体 LOS 遮挡校验。
3. **修复 Apex 上楼钩提前断钩**（`src/tactical.js`）：锚点 `1.8m` 内屋檐擦碰与上升阶段不计遮挡（`0.72s`）、视角断绳放宽至 `105°`（爬檐 `122°`）+ `0.11s` 防抖、脚底过檐 `+0.08m` 前防早脱钩并加贴墙提拉与跨檐前推。
4. **验收与部署包**：脚本实测上楼钩（正面上楼 + 檐口遮挡 95° 外荡 + 135° 主动断钩）与服务端加密房建房/拒错口令/正口令入房全通过；已重新打包 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

### 14.14 地图三黄昏改亮 + 抖枪平滑 + 游戏内原生 R-99 / 紫枪管复仇女神（2026-12-11）

- 同步单机版 §118 全部改动至联机仓：`src/maps/harbor.js`（海岸黄昏提亮）、`src/data/recoil-patterns.js`（Apex 游戏内原生 R-99 30 发 + 紫枪管 L3 复仇女神 22 发 `loop=13`）、`src/weapons.js`（Apex 移动影响 + 交叉轴抖枪平滑）、`src/settings.js`、`mp/ui-mp.js` 与 `server.mjs`（地图名「黄昏港湾」，构建号同步为 `2026-12-11T16:10+08 dusk-jitter-recoil-v4`）。
- 已重新打包 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

### 14.15 Apex 原版滑铲速度曲线（2026-12-11）

- 同步单机版 §119（`src/move-apex.js` / `src/config.js` / `src/player.js`）：取消 2 秒固定锁速，改为 Apex 起滑瞬时爆发（`9.4 → 14.13 m/s`，`1.5s` 爆发冷却，保留钩锁 `20 m/s` 等更高初速）+ 线性/指数自然衰减（`~2.43s` 滑停）+ 随时松蹲急刹与满速滑铲跳；构建号同步为 `2026-12-11T16:22+08 apex-slide-v5`，已重打 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

### 14.16 修复水平后坐力丢失导致弹道成直线（2026-12-11）

- 同步单机版 §120（`src/weapons.js`）：将 Apex 2D 逐发图案的 `step.dx` 同步累加到持久视角 `player.yaw`（与 `step.dy → player.pitch` 一致）并即时同步 `camera.rotation`，修复此前 `dx` 仅进高速弹簧 `recoilYaw` 且在 `_fire()` 后生效导致所有子弹落在 `yaw ≡ 0` 竖直线上的问题；R-99 15m 墙测恢复 `0.669m` 经典 S 型水平摆幅，紫枪管复仇女神恢复 `0.190m` 2D 拐点，横/纵抖枪分别压低垂直 78% / 水平 75%。
- 构建号同步为 `2026-12-11T16:30+08 recoil-2d-v6`，已重打 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

### 14.17 滑铲跳全程保速 + Apex 原版 TS（Tap-Strafe / Lurch）（2026-12-11）

- 同步单机版 §121（`src/config.js` / `src/player.js` / `src/main.js`）：新增 0.14s 滑铲松蹲宽限期、B-Hop 零摩擦起跳、空中按蹲落地自动续滑铲、修复 `height` 起身阻尼误限蹲走速、切换蹲滑铲跳自动起身；实现 Apex 跳后 0.5s Lurch 窗口（滚轮 W / 方向点按逐格转向 + 空中甩视角跟转，支持 90°/180° 及 20 m/s 钩锁高速 TS 严格不掉速）。
- 构建号同步为 `2026-12-11T16:40+08 apex-ts-slidejump-v7`，已重打 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

### 14.18 修复上楼梯按空格起跳被弹到旁边（2026-12-11）

- 同步单机版 §122（`src/physics.js` / `src/world.js` / `src/maps/arena.js` / `src/maps/harbor.js`）：三张地图 `stairs()` 台阶统一打 `'stair'` 标签，`wallProbe()` 排除 `'stair'` 并将 AABB 贴墙最低墙顶阈值提升至 `Math.max(1.35, height * 0.78)`，彻底杜绝冲刺上楼梯起跳误吸附台阶触发跑墙/蹬墙跳被侧向弹飞的问题。
- 构建号同步为 `2026-12-11T16:48+08 stair-jump-fix-v8`，已重打 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

### 14.19 新增「始终奔跑」+ 设置界面 6 分页重设计（2026-12-11）

- 同步单机版 §123（`src/settings.js` / `src/main.js` / `src/settingsui.js` / `index.html`）：在「游戏性」分页新增「始终奔跑（Always Sprint）」开关（键鼠 W 与手柄左摇杆前推自动冲刺，开镜/按蹲自动暂停）；设置界面重构为固定顶/底栏的 6 分页卡片布局（游戏性 / 军械库 / 准心含实时 SVG 预览 / 画面与音频 / 键鼠 / 手柄），完整保留联机存活配枪锁（`#sLoadHint`）与底栏「回到主页面」（`#sHome`）。
- 构建号同步为 `2026-12-11T17:02+08 settings-6tabs-autosprint-v9`，已重打 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

### 14.20 FOV 固定不随速度变化（2026-12-11）

- 同步单机版 §124（`src/player.js` / `src/settingsui.js` / `src/selftest.js`）：移除冲刺、滑铲、跑墙与钩锁高速摆荡对 FOV 的动态拉宽，严格固定为设置页 FOV 值（仅开镜时缩放）。
- 构建号同步为 `2026-12-11T17:15+08 fixed-fov-v10`，已重打 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

### 14.21 武器按需懒加载 + 自动卸载架构（2026-12-11）

- 同步单机版 §125（`src/assets.js` / `src/weapons.js` / `src/main.js`）：启动仅加载当前携带的 2 主枪 + 1 近战（首屏武器下载减半）；军械库切换枪械/传家宝时按需异步加载新模型、防快速连点竞态丢弃旧请求，并彻底 `dispose()` 卸载不再携带的旧枪几何体/材质/贴图与骨骼动画，运行时武器内存恒定封顶在 3 把。
- 构建号同步为 `2026-12-11T17:26+08 lazy-weapons-v11`，已重打 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

### 14.22 彻底根治上楼梯跳起横向弹飞（2026-12-11）

- 同步单机版 §126（`src/player.js`）：修复空中脚尖蹭台阶/撞墙清零前进轴后未收窄 `airSpeedFloor` 导致下一帧把微小横向残速放大成 `9.4~14 m/s` 侧向弹飞的真正根因，并允许空中跳上 `stair` 台阶时顺滑越过 `<= stepUp` 台阶沿同时保留上升弧线；全三图 15 条楼梯扫描 0 次侧弹。
- 构建号同步为 `2026-12-11T17:34+08 stair-bounce-rootfix-v12`，已重打 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

### 14.23 新增两把武器：猎兽 PROWLER + 哈沃克 HAVOC（2026-12-11）

- 同步单机版 §127（`assets/models/weapon_prowler.glb` / `weapon_havoc.glb` / `manifest.json` / `src/config.js` / `src/weapons.js` / `src/audio.js` / `src/settings.js` / `src/hud.js`）及联机层 `net/protocol.mjs`（`BALLISTICS.prowler` 18/22/15、`BALLISTICS.havoc` 20/32/16）与 `mp/ui-mp.js`（击杀回放名与 SVG 剪影）：猎兽 5 连发（伤 18 / 35 发 / 1× 红点 / Apex 原版后坐），哈沃克 0.42s 蓄力全自动（伤 20 / 32 发 / 2× 瞄具 / Apex 原版后坐）。
- 构建号同步为 `2026-12-11T17:58+08 prowler-havoc-v13`，已重打 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

### 14.24 同步武器实时调参台 `tune.html`（2026-12-11）

- 同步单机版 §128（`src/main.js` 懒加载兼容 `?shot=1&w=<id>` + `window.__demo.selectWeapon/setAds/setFire/WEAPONS`，`tune.html` 升级为 9 枪无刷新实时调参台，支持 POSE 构图与 STATS 战斗数值实时预览与复制），已重打 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

### 14.25 哈沃克/猎兽精修同步（开镜裁剪、抬枪换弹、液冷管旋转、前两连发减后座、开镜准心）（2026-12-11）

- 同步单机版 §129（`assets/models/weapon_prowler.glb` 拆分 `prowler_spinner_coils`、`src/weapons.js`、`src/hud.js`）：哈沃克开镜 `near=0.062` 消除后托黑板 + 抬枪换弹 + 最终 ADS 构图 + 2× 准心（`.ads-smg`）；猎兽开火液冷管同轴旋转 + 前两连发（前 10 发）后座 −80% + 最终 ADS 构图 + 1× 红点准心（`.ads-ar`）。
- 复仇女神射速对齐 Apex 官方参数：组内恒定 `1080 RPM`（`0.0556s`/发），组间冷却由 `0.21s`（`637 RPM`）随能量缩至 `0.18s`（`692 RPM`），停火保持 `5.0s` 后 `15%/s` 衰退；哈沃克/复仇女神等能量枪关闭抛壳（`_spawnShell`）。构建号 `2026-12-12T02:56+08 nemesis-official-rpm-v35`。
- 精简模式切换文案为 `涡轮增压：启用/禁用` 与 `全自动模式/五连发模式`，猎兽全自动后座调至原版 `1.2×`，并将右下角 `#ability` 上移至 `bottom: 168px` 修复与 `#ammo` 重叠。构建号 `2026-12-12T02:52+08 mode-text-prowler12-hudgap-v34`。
- 新增复仇女神能量条（每连发 `+1/6`、随能量提速、`4.5s` 保持后 `6s` 衰退、右下角 6 格紫条 `#nemesisBar`）及哈沃克/复仇女神/猎兽 600 伤害独立升级机制（联机 `S2C.DAMAGED` 累计）：哈沃克 600 伤免蓄力（`B` 切换）、复仇女神 600 伤每连发 `+1/2`、猎兽 600 伤全自动 `800 RPM` 原版后座（`B` 切换五连发）。构建号 `2026-12-12T02:46+08 nemesis-bar-600dmg-upgrades-v33`。
- 精修闪电与流雾：哈沃克/复仇女神闪电升级为 16 段中点分形主弧 + 6 条支叉的连贯十字带 + 高斯柔光辉晕 Shader（中心细锐亮丝+柔晕边缘+首尾尖细淡出，无锯齿硬块）；R-99 流雾带加入噪声扰动与宽幅四边淡出消除矩形边界。构建号 `2026-12-12T02:34+08 fine-lightning-soft-mist-v32`。
- 精修 4 项表现：1×/2× 余弹条按 ADS 姿态反解精确准心中心实现严格左右对称；R-99 改为 4 层连续绵密流雾带 Shader（彻底消除光斑圆点），并经 ADS 投影修正尾部倒三角余弹屏至真实坐标 `(0,-5.36,-4.02)`；哈沃克/复仇女神闪电由 1px 线段升级为粗大立体十字带状电弧且颜色对齐熔岩橙金/电紫光效。构建号 `2026-12-12T02:28+08 r99-mist-tri-symbar-thickarc-v31`。
- R-99 横向扩散微光加宽（取消开镜衰减）并新增尾部倒三角实时余弹屏；1× 红点与 2× 二倍镜底部均新增从两侧向中间收缩的蓝色余弹条；哈沃克换弹时间对齐复仇女神（`2.1s/2.4s`）；哈沃克/复仇女神开火新增周身金橙/紫电高压闪电电弧；子弹轨迹加粗提亮并将拖尾拉长至 `5.5~11m` + `60ms` 落点淡出。构建号 `2026-12-12T02:18+08 optics-ammo-lightning-tracers-v30`。
- 哈沃克新增蓄力/开火圆柱弹匣同轴旋转（停火平滑停转）、2K 熔岩自发光升温冷却，并修复换弹弹匣下机匣穿模（改为先向左 `+X` 滑出机身再换电池）；复仇女神保留 2K 紫光 `emissiveMap` 并随开火动态充能变亮（停火保持 `2.2s` 后回落）；R-99 微光改为 18 粒子全覆盖前后两段鳃片并向左右两侧水平扩散（不向上飞，后段缝同步提亮）。构建号 `2026-12-12T02:05+08 havoc-nemesis-r99-sidewisp-v29`。
- 修正 R-99 蓝雾浮空至红点旁的问题（`fx.wisps`/`fx.light` 锚定 `coreZRef` 紧贴鳃片侧缝且开镜柔化）；Charge Rifle 弹匣 `6 → 10`（备弹 `50`）；哈沃克新增蓄力保持 `0.35s` + `0.65s` 平滑退回，和平守护者新增关镜收束保持 `1.0s` + `0.45s` 平滑散开（保持期内腰射同步保留收束并可短时接续蓄力）。构建号 `2026-12-12T01:50+08 r99-wisp-cr10-chargehold-v27`。
- R-99 两侧 32 片黑色鳃片调优为克制幅度的上下锚定形变隆起恢复动画，基于居中后动态坐标计算 16 条精确斜缝线 `uSeamLines[16]` 将流动蓝光严格收敛在鳃片缝位置（去纯白）；同步根治 0 杀枪身暗/1 杀才正常的问题（常驻 `vmScene` 光照提亮至 `10.5/7.0/4.2/4.6`、`metalness 0.18`，近距 `fx.light` 收敛为 `0.12` 柔和蓝边反光）。构建号 `2026-12-12T01:36+08 r99-base-bright-seam-v26`。
- 新增 R-99 击杀升级蓝色流光微雾（`0/1/2/3 MAX`，`onBeforeCompile` + `r99_ilm_0/1/2` + 局部蓝紫反光与轻雾）与 Prowler 击杀进化液冷管自转（`0/2.2/4.8/8.5 rad/s` 待机自转、开火加速至 `16/22/28/36 rad/s`），联机 `S2C.KILL` 同步触发升级与死亡重置，调参台新增进化预览按钮。构建号 `2026-12-12T00:54+08 r99-prowler-reactive-v21`。
- 哈沃克爆头伤害 `32 → 26`（`config.js` + `net/protocol.mjs`）并恢复 `vmCamera.near = 0.01` 修复开镜剖切枪身变透明。构建号 `2026-12-12T00:44+08 havoc-head26-noclip-v20`。
- 整体拉亮 `vmScene` 平衡三点光/半球光（~1.8×，全枪 `color: 0xffffff`、`metalness: 0.26`、`roughness: 0.45`），持枪与快速近战亮度一致且更通透。构建号 `2026-12-12T00:38+08 vm-lighting-bright-v19`。
- 新增哈沃克/猎兽 Apex 实录 OGG 音效（`spinup_havoc` / `shot_havoc` / `reload_havoc` / `shot_prowler` / `reload_prowler`）与枪模光照/法线根治（§130：`cast2glb.py` + `weapons.js` `_fixRotxNormals` + 平衡三点光/半球光 + 降金属度保留法线贴图）。构建号 `2026-12-12T00:15+08 havoc-prowler-sfx-lighting-v18`。
- 新增猎兽枪尾余弹屏（`_attachProwlerAmmoScreen` / `_updateProwlerAmmoScreen`，纯客户端视觉）。构建号 `2026-12-11T18:55+08 prowler-ammo-screen-v16`。
- 此前构建号 `2026-12-11T18:43+08 prowler-spinner-fix-v15`（已修复 `prowler_spinner_coils` 枢轴位置被节点归零覆盖导致液冷管下移的问题），已重打 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

---

## 15. Prowler 中后段后坐力减半（2026-12-11 19:00）

### 15.1 需求

第 3~7 个五连发的后坐力减少 50%。前两个连发原本已经有 ×0.2 的衰减，这次不动。

### 15.2 改动

`src/weapons.js` 的 `_fire()` 里，原来只有一个前段倍率：

```js
// 改之前：只有前 10 发 ×0.2，中后段是全后坐力
const earlyBurstMul = (this.current === 'prowler' && idx < (d.burst || 5) * 2) ? 0.2 : 1;
```

改成按连发段分档：

```js
let burstMul = 1;
if (this.current === 'prowler') {
  const perBurst = d.burst || 5;        // 5
  if (idx < perBurst * 2) burstMul = 0.2;       // 第 1~2 个连发（第 1~10 发）
  else if (idx < perBurst * 7) burstMul = 0.5;  // 第 3~7 个连发（第 11~35 发）
}
const baseMul = Math.abs(pat.multiplier) * burstMul;
```

一个弹匣 35 发 ÷ 5 = 7 个连发，所以 `perBurst * 7` 正好覆盖到弹匣末尾。

### 15.3 实测数值（`recoil-patterns.js` 原始数据 × 倍率）

| 段 | 改动前 | 改动后 | 变化 |
|---|---|---|---|
| 连发 1-2（第 1-10 发） | 1.34° | 1.34° | 不变 |
| **连发 3-7（第 11-35 发）** | **9.33°** | **4.66°** | **−50%** |
| 整匣累计 | 10.67° | 6.01° | −43.7% |

单发上抬示例（连发 3）：0.27° / 0.32° / 0.30° / 0.39° / 0.36°

### 15.4 构建号

```
2026-12-11T19:00+08 prowler-burst-recoil-v17
```

已同步离线版 `cyberfps/src/weapons.js`（两版 `weapons.js` 重新一致），并重打 `F:\app\test\cyberfps-mp-deploy.tar.gz`。

### 15.5 调整入口

只改 `burstMul` 的两个常量即可：

| 想要 | 改哪 |
|---|---|
| 前段更轻/更重 | `burstMul = 0.2` |
| 中后段更轻/更重 | `burstMul = 0.5` |
| 覆盖范围 | `perBurst * 7`（改成 `* 6` 就只影响前 30 发） |

---

## 16. 2026-12-12 迭代汇总（v18–v36：反应皮肤/闪电/能量条/600 伤升级/定制武器与诅咒配件）

- **最新线上构建号**：`2026-12-12T04:46+08 havoc-nemesis-final-v40`（`/version`、`mp/boot-mp.js`、`server.mjs` 三端一致）。
- **v40 终版姿态**：同步 Havoc / Nemesis 终版 `adsByOptic` 与 Havoc 换弹抬枪姿态 `[0.029,-0.152,-0.494] / [-24.7°,180°,0°]`，修正 R-99 `kind: 'smg'` 与 AR/SMG 分类字段。
- **v39 精修**：修复进局三瞄具叠加（`_syncOpticMesh(id, root)`）；2×/3× 余弹条精准落入蓝框梯形槽/长方形条板；3× 游侠 `vmCamera.fov` 收窄至 `21°`（大窗薄框长焦构图）；同步最新 R-99 / Nemesis `adsByOptic` 标定。
- **v38 标定固化**：写入 4 把枪实测 `adsByOptic`；删除 Havoc/Nemesis 机瞄，修正 AR（Nemesis/Havoc）与 SMG（R-99/Prowler）分类文案；R-99 机瞄后基座嵌入机匣、倒三角余弹屏贴合银框内凹面；2×/3× 瞄具余弹条分别落位梯形凹槽与底部长方形条板；开镜 `vmCamera.fov` `72°→42°` 长焦等比去畸变大幅变薄镜框。
- **v37 补充同步**：4 把可定制枪械 GLB 内嵌真实 1×/2×/3×（`acgs_R5`）瞄具与原生机瞄导轨并自动切换；开镜 FOV 按 `1.12×/1.25×/2.0×/3.0×` 相对缩放；帧首强同步有效 `def`/`mag` 保证 Peacekeeper 枪托 `6→5` 生效；R-99 射速 `1080`、Prowler 腰射 `1.6` 且全自动开火强抖动、红激光开镜后座 `×1.5`+开镜抖动、Nemesis 右下角改 `BURST · Energy Rounds`；修复设置改键滚动跳顶误绑 `WheelDown`、修正 `180° cm` 灵敏度链路、切换开火模式接入键位表（`fireMode`，默认 `KeyB`）。
- **核心同步内容**：
  1. R-99 击杀进化（32 片鳃片上下锚定隆起 + 16 缝隙流光 + 4 层绵密雾带 + 倒三角余弹屏）、Prowler 液冷管按武器独立击杀自转、Havoc 弹匣旋转/熔岩发亮/侧出换弹防穿模、1×/2× 瞄具对称余弹蓝条、Havoc & Nemesis 精细分形闪电特效、加长加粗子弹曳光、能量枪禁用抛壳。
  2. Nemesis 官方射速（1080 RPM 组内 / 0.21s→0.18s 组间）、6 格紫电能量条（+1/6 每连发、5s 保持、6.67s 衰退）、枪身 2K 紫光强度随能量条 `0.08 → 4.88` 显著变化；600 伤害独立升级（Havoc 涡轮增压免蓄力 / Nemesis 涡轮增压 +1/2 充能 / Prowler 800 RPM 全自动 1.2× 后座，按 `B` 切换）。
  3. 右下角 HUD 重叠修复（`#ability: 184px` / `#frText: 242px` / `#frRing: 260px`）；Charge Rifle 弹容量改 `8`（备弹 `40`）。
  4. **定制武器与诅咒配件**（设置 → 军械库，存活期间随配枪一起锁定、死亡后可改）：
     - R-99 / Prowler：机瞄 / 1× / 2×；Nemesis / Havoc：机瞄 / 1× / 2× / 3×（机瞄隐藏外置瞄具模型）。
     - 诅咒配件（可不选 `none`）：激光（R-99/Prowler：换弹 ×0.7 / 开镜后座 ×1.3）、枪管（Nemesis/Havoc：爆头 +2 服务端校验生效 / 腰射散布 ×1.3）、弹匣（全枪 +1/+2/+4/+5 / 换弹 ×1.2）、枪托（全枪持枪不减速 1.16、开镜=原持枪移速 1.0，克雷伯/充能步枪额外射速与换弹 ×1.3 / 弹容 -1/-2/-4/-5）。
- **部署包**：已重打 `F:\app\test\cyberfps-mp-deploy.tar.gz`；按约定未自动 `git commit`。

- 2026-12-12 v41: R-99 机瞄 POSE.ar.adsByOptic.iron -> [1.45, [-0.29, -0.355, -0.57], [-90, -180, 0]]（前准星居中卡进后照门缺口、倒三角余弹屏在下方、两侧鳃片入画，参照 Apex 原版机瞄构图）。


- 2026-12-12 v42 (build 2026-12-12T05:18+08 r99-ce-iron-v42): 为 R-99 // CUTTING EDGE 补齐专属机瞄后照门组件（宽双立耳 + 银蓝内斜边 + 两侧暗色圆柱旋钮 + 顶部桥栏 + 后置梯形实时余弹屏 + 前准星红橙氚光准星尖），机瞄模式下自动隐藏机匣下部倒三角余弹屏避免重复，1×/2× 切镜自动隐藏机瞄组件；同步更新 POSE.ar.adsByOptic.iron -> [1.45, [-0.29, -0.357, -0.605], [-90, -180, 0]]，并在调参台实机截图复检通过（0 报错）。


- 2026-12-12 v43 (build 2026-12-12T05:22+08 r99-iron-pose-v43): 移除 R-99 程序化自制后照门组件，恢复原生前后机瞄（sight_front/rear_1_LOD0_r99_iron）并保留机匣自带倒三角实时余弹计数器在机瞄模式下正常显示；同步微调 R-99 机瞄姿态 POSE.ar.adsByOptic.iron -> [1.45, [-0.29, -0.352, -0.585], [-90.8, -180, 0]]（前准星居中、后照门立耳略高于中心、倒三角余弹屏清晰位于准星下方）。


- 2026-12-12 v44 (build 2026-12-12T05:24+08 r99-iron-trapezoid-v44): R-99 机瞄保持原生前后照门（无额外自制几何），仅单独保留梯形实时余弹计数器（r99_iron_ammo_trapezoid，机瞄模式自动隐藏下部倒三角屏，切 1×/2× 镜自动切回倒三角屏）。


- 2026-12-12 v45 (build 2026-12-12T05:26+08 r99-iron-trapezoid-v45): 保持当前 R-99 机瞄视图（POSE.ar.adsByOptic.iron = [1.45, [-0.29, -0.352, -0.585], [-90.8, -180, 0]]）不变，缩小梯形余弹计数器字号（94px -> 62px）与尺寸（1.28x0.52）并略微上移至 (0, -5.42, -4.02)，确保机瞄画面下完整清晰显示余弹数字与边框。


- 2026-12-12 v46 (build 2026-12-12T05:28+08 r99-iron-fov16-v46): 为 R-99 机瞄新增专属枪模相机长焦 FOV（vmFov = lerp(72, 16, adsEase)）并匹配 POSE.ar.adsByOptic.iron = [1.45, [-0.29, -0.359, -0.66], [-90.8, -180, 0]]，实机浏览器复检通过（前 U 型准星放大居中、梯形余弹屏四边与数字 30 完整无裁切、两侧蓝光鳃片对称入画，0 报错）。


- 2026-12-12 v47 (build 2026-12-12T05:33+08 r99-iron-fov32-v47): 按透视法优化 R-99 机瞄前准星粗细：将 R-99 机瞄 vmFov 从 16° 放宽至 32°、POSE.ar.adsByOptic.iron 的 Z 从 -0.66 拉近至 -0.575（[1.45, [-0.29, -0.359, -0.575], [-90.8, -180, 0]]），在保住近景梯形余弹屏与两侧蓝光鳃片构图的同时让远处前 U 型准星自然变细约 35%。


- 2026-12-12 v48 (build 2026-12-12T05:35+08 r99-iron-final-v48): 落盘用户终调 R-99 机瞄参数 POSE.ar.adsByOptic.iron = [1.45, [-0.29, -0.365, -0.549], [-91, -180, 0]]（保留 vmFov=32° 与梯形实时余弹屏），同步更新桌面版、便携离线包与联机部署包。


- 2026-12-12 v49 (build 2026-12-12T05:38+08 r99-trapezoid-all-v49): 将 R-99 原尾部倒三角余弹屏彻底替换为梯形实时余弹屏（r99_ammo_trapezoid，1.28x0.52 @ (0,-5.42,-4.02)，字号 62px），机瞄 / 1× / 2× 全瞄具统一显示，精简重复双屏逻辑（净减 82 行）。


- 2026-12-12 v50 (build 2026-12-12T05:43+08 view-only-jitter-v50): 将 Prowler 全自动模式与红激光诅咒配件的开火抖动改为纯作用于视野相机（camKickX/camKickZ/shake + _fireJitter 仅驱动 camera.rotation.x/y/z），彻底移除对枪身模型（viewModelRoot.position / recoilPitch / recoilYaw / kickVel）的抖动叠加。


- 2026-12-12 v51 (build 2026-12-12T05:53+08 remove-top-debug-bar-v51): 移除游戏画面顶部悬浮调试参数条（#tVm），将双端 src/hud.js 的 setVmDebug() 改为空操作保留调用兼容性。


- 2026-12-12 v52 (build 2026-12-12T06:07+08 prowler-firemode-v52): 将 Prowler 右下角开火模式文案统一为 AUTO / BURST（AUTO · Heavy Rounds / BURST · Heavy Rounds），并同步联动 Prowler 枪身余弹屏顶行文字随模式切换显示 AUTO / BURST。


- 2026-12-12 v53 (build 2026-12-12T06:10+08 knife-bright-v53): 修复传家宝匕首（knife）在 vmScene 平衡三点光下发黑的问题（原 knife_col.png 贴图暗度仅 RGB ~46,41,39，主光从 54 降为 10.5 后整体压黑）：为匕首材质提升反照率增益 color(2.6) + 轻微 col 自发光补暗部(0.22) + 降低 metalness(0.10) 与 roughness(0.42)，保留金属法线与高光层次；球棒（knife2）同步微降 metalness(0.14)。


- 2026-12-12 v54 (build 2026-12-12T06:14+08 optic-bars-flush-v54): 通过实测 1×/2×/3× 三枚瞄具 GLB 后表面三角面顶点与法线，重写 _attachOpticAmmoBar 的贴面嵌入坐标（1× 后下灰边凹槽 y=bb.min.y-0.012 / z=bb.max.z-0.76；2× 上方梯形凹槽 y=bb.min.y+0.030 / z=bb.max.z-0.77 / n=(0,-0.79,-0.61)；3× 三颗螺丝上方长方形凹槽 y=bb.min.y+0.095 / z=bb.max.z-0.88 / n=(0,-0.98,-0.18)），并将 X 锁定到瞄具自身对称中心 cx=0（彻底消除此前用 adsPose 反算 X 导致的跨枪漂移与 1× 浮在镜框前端的问题），已在调参台实机浏览器逐一复检 Havoc 1×/2×/3× 与 R-99 1×/2× 全部精准贴槽、0 报错。


- 2026-12-12 v55 (build 2026-12-12T06:18+08 optic-bars-exact-v55): 按用户红圈精准校准倍镜余弹蓝条：1× 镜恢复原位（y=bb.max.y-0.55, z=bb.min.z+1.06, barW=1.04, barH=0.11）；2× 镜下移至下方灰色梯形斜槽（y=bb.min.y+0.012, z=bb.max.z-0.69, barW=1.28, barH=0.105, n=(0,-0.95,-0.32)）；3× 镜宽度收窄至条板内框（barW=0.86, barH=0.095, y=bb.min.y+0.012, z=bb.max.z-0.87），彻底消除左右两端突出立柱的问题。


- 2026-12-12 v56 (build 2026-12-12T06:21+08 optic-3x-exact-v56): 从 3× 游侠镜 GLB 直接读取三颗螺丝上方内凹矩形双三角面四顶点与法线（X=[-0.397,0.409], yFromMin=[0.062,0.114], zFromBot=[0.824,0.921], n=(0,-0.88,-0.48)），将 3× 余弹蓝条精确锁定至 cx=(bb.min.x+bb.max.x)*0.5+0.059、y=bb.min.y+0.084、z=bb.max.z-0.873、barW=0.806、barH=0.106，同时微调 2× 镜 y=bb.min.y+0.022 消除视差；已在调参台实机浏览器复检 Havoc 3×/2× 与 Nemesis 3× 全部严丝合缝入槽、亮青色无遮挡、0 报错。


- 2026-12-12 v57 (build 2026-12-12T06:26+08 optic-reticles-v57): 1) 在设置 → 准心页新增【瞄具开镜准心定制】，支持为 机瞄 / 1× / 2× / 3× 分别独立定制样式（圆点 / 倒 V / 游侠刻度 / 精致十字 / 圆环点 / 无准心）与任意颜色，带实时预览、明暗背景切换与单镜恢复默认，实战 HUD 与预览共用同一套 SVG 渲染；2) 恢复 1× 镜余弹蓝条按开镜准心对称中心计算的 cx，解决 1× 蓝条不关于准心左右对称的问题。


- 2026-12-12 v58 (build 2026-12-12T06:29+08 apex-3x-reticle-v58): 修正 3× HCOG 游侠与 2× 倒 V 准心 SVG 几何，严格对齐 Apex 官方 3× 游侠准心（中心小倒 V 尖端精准落在屏幕正中 (22,22) 弹着点 + 左右水平细风偏线与中点短刻度 + 下方细竖线及三道渐短 BDC 测距刻度），同时修正 2× 倒 V 尖端严格对齐 (22,22)。


- 2026-12-12 v59 (build 2026-12-12T06:31+08 optic-3x-scale-toggle-v59): 将 3× 游侠镜的测距刻度与中心准心彻底解耦：中心准心可自由切换 圆点 / 倒 V / 精致十字 / 圆环点 / 无准心，3× 镜新增独立【3× 测距刻度】开关（默认开启，可单独关闭或与任意准心组合，旧配置 ranger 自动兼容映射为 chevron + showScale:true）。


- 2026-12-12 v60 (build 2026-12-12T06:35+08 optic-reticle-full-v60): 瞄具开镜准心定制扩展完整独立参数——中心准心新增大小（0.5×–2.0×）与粗细（0.5×–2.5×）调节；3× 测距刻度在开关之外新增独立刻度颜色（默认 #4FE3FF）、刻度大小（0.5×–2.0×）与刻度粗细（0.5×–2.5×），采用 SVG non-scaling-stroke 保证大小与粗细完全正交互不干扰。


- 2026-12-12 v61 (build 2026-12-12T06:42+08 prowler-recolors-v61): 将 Prowler 解包自带的两套换色皮肤（rt01 钛银灰 / rt02 暗影紫）压制为轻量 1024px WebP（合计仅 ~214 KB，置于双端 assets/tex/prowler/）并在设置 → 军械库 → 定制武器（选中 PROWLER 时）做成可选皮肤；按需懒加载贴图即时替换枪身材质，原版即时恢复内嵌贴图，不增加常驻显存。


- 2026-12-12 v62 (build 2026-12-12T06:58+08 user-defaults-v62): 将用户当前本地设置（读取自 AppData\Roaming\cyberfps\Local Storage\leveldb）全量固化为双端 DEFAULT_SETTINGS：map=arena、fov=115、sens=0.492 / sens180=2902、ballistics=full、adsMode=hold、alwaysSprint=true、displayMode=borderless、segmentedReload=true、loadout=[ar,havoc]、全枪械默认瞄具与诅咒配件（R-99 1×/枪托、Nemesis 3×/枪管、Havoc 2×/枪管、Prowler 1×/枪托、Kraber/ChargeRifle 枪托）、3× 准心圆点 #ff4b66 + 红刻度 #ff4d4d (2.0×/1.5×)、以及全部键位（jump Space+WheelDown、forward W+WheelUp、tactical Q、swap T、quickMelee V、inspect F），顺带修复 clampNum 对 null 误转 0 导致默认大小/粗细回落 0.5 的 bug，并同步打入联机部署包与离线桌面包。


- 2026-12-12 v63 (build 2026-12-12T07:06+08 prowler-skin-names-v63): 猎兽三套皮肤名称改为官方中文名：白日做梦（original）/ 致命分神（rt01）/ 液冷式（rt02）。


- 2026-12-12 v64 (build 2026-12-12T07:13+08 r99-recolors-v64): 新增 R-99 三套可选换色皮肤（设置 → 军械库 → 定制武器选中 R-99）：刀刃（原版冰蓝流光）、革命者（rt01 贴图 + 淡黄色流光与流雾）、神秘线圈（rt02 贴图 + 七彩随机平滑变换流光与流雾），两张 1024px WebP 合计仅 ~184 KB 按需懒加载，枪身流光/内腔缝隙/两侧流雾与补光点光源全部统一联动变色。


- 2026-12-12 v65 (build 2026-12-12T07:18+08 r99-rainbow-spatial-v65): 将 R-99【神秘线圈 (rt02)】七彩流光从整枪单色轮换升级为真空间多色并存虹彩（uRainbow 驱动枪身 UV 空间光谱 + 16 条鳃片缝隙逐缝错相光谱 + 两侧流雾纵向/横向连续虹彩渐变，红橙黄绿青蓝紫同时分布并柔和流动，彻底消除闪烁感）。


- 2026-12-12 v66 (build 2026-12-12T07:22+08 r99-recolor-bright-coil-v66): 1) 补偿 R-99 换色贴图在无 IBL 枪模场景下的偏暗问题（rt01 革命者反照率增益 1.45×、rt02 神秘线圈反照率增益 2.15×，与刀刃原版亮度一致）；2) 为 rt02【神秘线圈】开启枪身线圈纹理常驻流动七彩自发光（baseCoil=0.62，0 击杀即沿枪身纹理持续流动发亮，击杀升级后进一步增强）。


- 2026-12-12 v67 (build 2026-12-12T07:26+08 r99-rt02-veins-v67): 1) 将 Apex 高光-光泽工作流的 spc 金属反照率烘入 r99_rt01_col.webp / r99_rt02_col.webp（均色从 34 提升至 99），彻底解决换色枪身在无 IBL 场景发暗问题，并压低 fx.light 近距点光源强度（0.12->0.025）消除 0->1 击杀枪身整体突然跳亮；2) 提取 rt02 专属雕刻纹理遮罩 r99_rt02_veins.webp（基于 ehl/cav/col/gls 雕刻线条），接入 uVeinMask 使【神秘线圈】沿着枪身所有雕刻纹路常驻流动七彩发光。


- 2026-12-12 v68 (build 2026-12-12T07:34+08 r99-veins-dir-spc-all-v68): 1) 修复 R-99 神秘线圈(rt02) 雕纹流动黑点（清除 GLSL `pow(<=0, 1.5)` NaN 漏洞 + 用金属刻槽/cav/ehl 重建平滑去噪的 `r99_rt02_veins.webp`，像素跳变率 6.47%->0.26%）；2) 顶点着色器传入 `vR99Y = position.y`，流光与七彩相位严格沿 3D 枪身从枪头(+Y)流向枪尾(-Y)；3) 将 Apex `spc` 金属本色统一烘入所有可用原始贴图的武器皮肤（`r99_orig`、`prowler_orig/rt01/rt02`、`havoc`、`peacekeeper`、`kraber`、`chargerifle`），在 `applyUnpackedModel` 跳过瞄具/镜片后自动加载。

- 2026-12-12 v69 (build 2026-12-12T07:45+08 havoc-barrel-pk-clean-v69): 1) 哈沃克蓄力枪管伸展张开：按 `havoc_lgnd_v23_ragold_v_LOD0.cast` 骨骼权重将 `weapon_havoc.glb` 零混合三角面拆出 `havoc_barrel_top`（`def_c_top`，3612 tris）与 `havoc_barrel_bot`（`def_c_bot`，5008 tris），按原版 `charge_0.cast` 位移曲线（向前 `+1.707`，上 `-0.524` / 下 `+0.512`）随蓄力/开火平滑伸展张开、停火/换弹平滑收回；2) 和平捍卫者换弹切开去毛刺：按 `peacekeeper_mythic_v25_breachswat_level02_v_LOD0.cast` 的 `def_c_parts` 骨骼子树零混合三角面拆出 `shotgun_body_front`（9524 tris），`_splitShotgunBody` 直接整块挂接枢轴并对顶轨按全顶点判定，彻底消除跨切面锯齿毛刺。

- 2026-12-12 v70 (build 2026-12-12T07:50+08 havoc-fix-pk-skins-anim-v70): 1) 修复 `applyUnpackedModel` 对共享同一 `POSITION BufferAttribute` 的拆分网格（哈沃克枪管、和平神话部件）重复平移 `-centerLocal` 导致枪身飞出视野的 bug（`translatedPos = new Set()` 去重）；2) 实装和平捍卫者 3 套神话换色皮肤（`pk_rt01/02/03_col.webp`，已烘入 `spc` 金属本色，军械库 → 定制武器可选）；3) 实装和平捍卫者神话动作模组：按 Cast 骨骼零混合三角面拆出 `pk_front_head`、`pk_front_jaw`、`pk_ribs_l/r`、`pk_lever`，按实际索引包围盒建铰链枢轴，收束蓄力与开火时鲨鱼上下颚咬合张嘴、两侧机械鱼肋外张呼吸、转枪上膛时下杠杆拉栓 45°。

- 2026-12-12 v71 (build 2026-12-12T07:57+08 pk-jaw-sign-fix-v71): 修复和平捍卫者鲨鱼上下颚旋转符号反了导致的咬合穿模（glTF 本地坐标 +Y 向前、-Z 向上，绕 +X 负角上扬、正角下张：`head.rotation.x = -0.14 * open`、`jaw.rotation.x = +0.48 * open`）。

- 2026-12-12 v72 (build 2026-12-12T08:13+08 rt02-gill-clean-heirloom-rseq-v72): 1) 修复 R-99 神秘线圈(rt02) 鳃片发光纹理右侧偏黄问题：压制鳃缝邻域内暖金 `spc` 溢出（30,841 px 归正为深蓝鳃片色）并将鳃缝区从 `r99_rt02_veins.webp` 剔除，鳃片本体保持纯深蓝；2) 接入两把传家宝原版动作模组：用 `bake_weapon_camera.py` 导出跳房子匕首 7 条（`spam`/`draw`/`draw2`/`draw3`/`inspect_2_IP`/`inspect_3`/`inspect_beam`）与 Rivnation 球棒 7 条（`draw_spin_catch`/`draw_spinpoint`/`draw_arm_roll`/`draw_yeehaw`/`inspect_juggle`/`inspect_slapshot`/`inspect_generic`）相机空间轨迹 JSON，`inspectMelee`（检视键）循环播放且不锁攻击/切枪。

- 2026-12-12 v73 (build 2026-12-12T08:17+08 rt02-gill-blue-revert-rseq-v73): 1) 精准将 R-99 神秘线圈(rt02) 蓝色鳃片与发光缝之间的土黄色边条（20,519 px）按原鳃片中位深蓝（`RGB 89,82,168`）保留明暗归正为纯深蓝；2) 回退 v72 的传家宝 rseq 动作模组接入（`inspectMelee` 恢复原程序化检视，并删除新增的 `knife2_anim` 及 7 个 `knife_anim` JSON）。

- 2026-12-12 v74 (build 2026-12-12T08:27+08 r99-native-cutting-edge-iron-v74): 将 `weapon_ar_r99.glb` 中旧版通用的 `sight_front/rear_1_LOD0_r99_iron`（109+289 顶点）替换为 `r99_react_v20_ascension_v_LOD0.cast` 原生刀刃机瞄 `sight_front_1_LOD0_r99_react_v20_ascension_main`（56 顶点）+ `sight_rear_1_LOD0_r99_react_v20_ascension_main`（1,758 顶点 / 2,240 面），复用枪身主材质（随刀刃/革命者/神秘线圈同步换色与流光），并为外置 WebP 贴图补上 `RepeatWrapping` 适配 `[0, 2]` UV。

- 2026-12-12 v75 (build 2026-12-12T08:37+08 r99-iron-ammo-panel-v75): 1) 更新 `POSE.ar.adsByOptic.iron` 为用户终版标定 `[1.45, [-0.29, -0.356, -0.543], [-87.6, -180, 0]]`；2) 按 `sight_rear_1_LOD0_r99_react_v20_ascension_main` 实测背面梯形面板（`tri 180/181`，`pos=(0,-3.977,-4.326)`、`0.94×0.50`、`n=(0,-0.90,-0.44)`）将 R-99 余弹显示屏精准贴合到刀刃机瞄后照门中央梯形凹槽，样式还原原版发光梯形框 + 两侧斜向发光条 + 低弹琥珀/红告警色（切换 1×/2× 瞄具时自动回退至枪尾梯形槽）。

- 2026-12-12 v76 (build 2026-12-12T08:46+08 r99-iron-only-apex-ballistics-v76): 1) R-99 在 1×/2× 瞄具下隐藏梯形余弹显示屏，仅保留通用随镜余弹条（梯形余弹屏仅在机瞄时显示于后照门梯形槽）；2) 全武器弹速与重力下坠按 Apex 原版参数（`1 HU = 0.0254 m`、`g0 = 750 HU/s² = 19.05 m/s²`）统一同步：R-99 `533 m/s / 19.05`、猎兽 `457 / 19.05`、和平 `406 / 19.05`、哈沃克 `775 / 12.4`、复仇女神 `787 / 13.3`、克莱伯 `749 / 26.67`（`gravity_scale 1.4`）、充能步枪保持即时光束 `Infinity / 0`。

---

## 16. 静态资源长缓存串版修复（2026-12-12 09:15）

### 16.1 症状

服务器更新 GLB 模型或贴图后，玩家进游戏看到的还是旧模型：R-99 的鳃片、哈沃克的枪管、和平神话的部件整体丢失或错位，按 Ctrl+F5 强刷才恢复。

### 16.2 根因

缓存策略分成了两半，中间有个缝：

```
/assets/*    → public, max-age=31536000, immutable     ← 一年，永不回源
/*.js  *.html → no-store, must-revalidate               ← 每次必取
```

服务器换掉 `weapon_r99.glb` 之后：

1. 浏览器取到**新 JS**（no-store 生效）
2. 新 JS 里引用 `assets/models/weapon_r99.glb`
3. 浏览器说"这个 URL 我有一年的 immutable 缓存"，**直接返回旧 GLB**
4. 新 JS 按新节点名去找鳃片/枪管，旧 GLB 里没有 → 丢失、错位

问题不在"缓存太长"，而在**资源 URL 不随版本变化**。同一个 URL 对应了两个不同的文件内容。

### 16.3 修法：构建号穿透 + ETag 兜底

#### 服务端（`server.mjs`）

**1. 入口页注入构建号**

`/index.html`（含 `/`）不再流式转发，改为读文件、在 `</head>` 前插一行：

```js
const inject = `<script>window.__ASSET_VER=${JSON.stringify(BUILD)};</script>\n`;
html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, inject + '</head>') : inject + html;
```

HTML 只有几十 KB，读进来改比流式省事，而且 `no-store` 本来就不会被缓存。

**2. 缓存策略分四档**

```js
const hasAssetVer = query.has('v');
const isVendor = urlPath.startsWith('/vendor/');
const isAsset  = urlPath.startsWith('/assets/');

let cacheControl;
if (isVendor)                        cacheControl = 'public, max-age=31536000, immutable';
else if (isAsset && hasAssetVer)     cacheControl = 'public, max-age=31536000, immutable';
else if (isAsset)                    cacheControl = 'no-cache';
else                                 cacheControl = 'no-store, must-revalidate';
```

| 路径 | 策略 | 理由 |
|---|---|---|
| `/vendor/*` | `immutable` 一年 | 第三方库，版本内不变 |
| `/assets/*?v=xxx` | `immutable` 一年 | URL 变了就是新资源，可以放心长缓存 |
| `/assets/*` 无 `?v=` | `no-cache` + ETag | manifest、OGG、HTML 里 `<img>` 直连的资源 |
| HTML / JS / CSS | `no-store` | 改完立即生效 |

**3. ETag + 304**

```js
const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;

if (isAsset && !hasAssetVer) {
  headers.etag = etag;
  const inm = String(req.headers['if-none-match'] || '');
  if (inm && inm.split(',').some((t) => t.trim() === etag)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
}
```

ETag 用 `size + mtimeMs` 拼，**不读文件内容**——文件一改（大小变或时间变）ETag 就变，省掉算哈希的开销。命中时连 `createReadStream` 都不用开。

> 注意：`immutable` 那两档**不发 ETag**。它们本来就不会回源，发 ETag 没有意义。

#### 前端（`src/main.js`）

在所有 import 之后、`const settings = loadSettings()` 之前插入：

```js
(function installAssetVersioning() {
  const ver = (typeof window !== 'undefined' && window.__ASSET_VER) || '';
  if (!ver) return;
  const suffix = `v=${encodeURIComponent(ver)}`;

  THREE.DefaultLoadingManager.setURLModifier((url) => {
    if (!url || typeof url !== 'string') return url;
    if (url.startsWith('blob:') || url.startsWith('data:')) return url;
    if (url.indexOf('assets/') < 0) return url;
    if (/([?&])v=/.test(url)) return url;
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + suffix;
  });
})();
```

**位置很关键**：`DefaultLoadingManager` 是全局单例，`GLTFLoader` / `TextureLoader` 没显式传 manager 时都走它。必须放在任何 loader 创建之前。

三个跳过条件：
- `blob:` / `data:` —— 内联资源，不是服务器路径
- 不含 `assets/` —— 只处理游戏资源
- 已有 `v=` —— 避免重复拼接

拼接用 `?` 还是 `&` 看 URL 里有没有问号，兼容 `assets/x.glb?a=1`。

### 16.4 实测验证

服务端返回头：

| 请求 | `cache-control` | `etag` |
|---|---|---|
| `/vendor/three.module.js` | `public, max-age=31536000, immutable` | 无 |
| `/assets/manifest.json?v=x` | `public, max-age=31536000, immutable` | 无 |
| `/assets/manifest.json` | `no-cache` | `W/"od-mxit3vq8"` |
| `/assets/sfx/apex/reload_ar.ogg` | `no-cache` | `W/"l50-mxet6xjg"` |

ETag 复用：

```
第 1 次: W/"od-mxit3vq8"
第 2 次: W/"od-mxit3vq8"          ← 稳定
If-None-Match 命中   → 304 (0B)
If-None-Match 不匹配 → 200 (877B)
```

浏览器实际请求（临时加了服务端日志，验证后已删）：

```
[asset] /assets/icon/icon-32.png        v=-  cc=no-cache
[asset] /assets/kit/Soldier.glb         v=2026-12-12T09:15+08 asset-version-bust-v77  cc=immutable
[asset] /assets/tex/r99_ilm_0.png       v=2026-12-12T09:15+08 asset-version-bust-v77  cc=immutable
[asset] /assets/tex/r99_ilm_1.png       v=2026-12-12T09:15+08 asset-version-bust-v77  cc=immutable
[asset] /assets/tex/r99_ilm_2.png       v=2026-12-12T09:15+08 asset-version-bust-v77  cc=immutable
```

`icon-32.png` 不带 `v=` 是对的——它由 HTML 的 `<img src>` 直连，**不经过 LoadingManager**，所以走 `no-cache` + ETag 兜底。这正好验证了两条路径都在工作。

进游戏实拍：雨夜港湾场景正常，R-99 枪模与贴图完整，无资源缺失。

### 16.5 构建号

```
2026-12-12T09:15+08 asset-version-bust-v77
```

`server.mjs` 的 `BUILD` 与 `mp/boot-mp.js` 的 `MP_BUILD` 已同步。

### 16.6 以后的规矩（重要）

**改动了 `assets/` 下的任何文件，必须同步改 `BUILD`。**

这是整个机制的前提——前端只看 `window.__ASSET_VER`，它来自 `BUILD`。如果换了 GLB 却没改 `BUILD`，玩家拿到的还是旧缓存（因为 URL 没变）。

改 `src/` 里的代码不用管，那些是 `no-store`，刷新即生效。

想临时验证是否真的穿透了，在地址后加任意参数打开开发者工具 Network 面板，过滤 `glb`，看请求 URL 末尾有没有 `?v=`。

### 16.7 还没覆盖的

- **`<img src="assets/icon/*.png">` 直连**：不走 LoadingManager，靠 `no-cache` + ETag。每次进页面会多几十个 304 请求（每个约 200 字节响应头），可以接受。
- **`fetch('assets/...')` 手写调用**：同样靠 ETag。如果某处写了 `fetch('assets/manifest.json')`，它不会被加 `?v=`，但 ETag 变了就会拿到新内容（`no-cache` 会先问服务器）。
- **WebSocket 传输的资源**：不受影响，本来就是实时拉取。

### 16.8 入口页仍然走 gzip

16.3 里把 `/index.html` 从流式转发改成了「读文件 → 注入 → `res.end(buf)`」。这一改不小心把 gzip 丢了——原来 `gzFor()` 会自动压缩，现在走的是自己的分支。

`index.html` 有 58 KB，而且是 `no-store`，每次进页面都要重新拿。退回明文等于每人不带压缩多传 47 KB。

补上：

```js
let buf = Buffer.from(html, 'utf8');
if (/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
  try {
    const gz = gzipSync(buf, { level: 6 });
    headers['content-encoding'] = 'gzip';
    headers['vary'] = 'accept-encoding';
    buf = gz;
  } catch { /* 压不动就发明文 */ }
}
```

实测：`59024 B → 16391 B`，省 72%。

**以后再加自定义响应逻辑时，记得检查有没有绕过 `gzFor()`**——`assets` 和 `vendor` 里的 GLB/PNG 本身已压缩，gzip 收益接近零，不受影响；但 JSON/JS/HTML 有 4~6 倍压缩率。

---

## 17. 手持同槽位重复按数字键不再重播掏枪（2026-12-12 09:30）

- **问题**：手持 1/2/3 号位武器时再按一次对应数字键，`src/main.js` 仍会写 `input.slotRequest`，`src/weapons.js` 的 `update()` 无条件调用 `equip(want)` —— 于是切枪动画（`switchT = 0.32`）与近战入画（`_startMeleeDraw()`）重播一遍、正在进行的换弹被 `_interruptReload()` 打断（分段换弹还会顺带改掉 `magOut`）、空枪切回时自动 `reload()` 又误出一声换弹音效。
- **修复**（只改 `src/weapons.js`，与单机版 v77 完全同步）：
  1. 新增 `_slotIsHeld(id)`：`current === id && currentModel === models[id]`，解包资产模式下再加一条 `models[id].userData.isUnpacked`；模型没就位（没加载完 / 仍在 `_pendingSlot` 排队）时返回 false。
  2. `update()` 的 `slotRequest` 分支命中即忽略：不调 `equip()`、不重置 `switchT`、不打断换弹、不播切枪/换弹音，并顺手清掉排队中的 `_pendingSlot`；接下来的 `_pendingSlot` 补切分支也加了同一层判定（排队期间用户又切回原枪时不重播掏枪）。
  3. 构造函数末尾的首次 `equip('ar')`、切到不同槽位（1↔2↔3）、`Q` 键 `switchWeapon()`（`playMechanical('switch')`）均不受影响。`src/main.js` 无需改动（1/2 只写 `slotRequest`；3 号位在 `current === meleeId` 时已短路成 `inspectMelee()`）。
- **验收**：`node --check src/weapons.js`、`src/main.js` 通过；`F:\app\test\tools\verify-slot-repeat.mjs cyberfps-mp`（Node 内用 `vendor/three.module.js` + 最小 canvas 桩实例化真实 `WeaponSystem` 并驱动真实 `update()`）19/19 通过——同槽位按下 `equip` 调用 0 次、`switchT` 保持 `0`、换弹 `reloading 2.10 → 2.08` 且 `reloadMode/magOut` 不变；切 2/3 号位 `switchT = 0.304 > 0` 正常播掏枪；反向对照（关掉去重）复现旧行为（`equip` 1 次、`switchT = 0.304`、`reloading = 0`）。
- **BUILD**：本轮只改 `src/`（`no-store`，刷新即生效），未动 `assets/`，按 16.6 的规矩 `BUILD` / `MP_BUILD` 保持 `2026-12-12T09:15+08 asset-version-bust-v77` 不变，部署包也未重打。

---

## 17. 默认键位对齐 + 默认配枪改为 R-99 + 复仇女神（2026-12-12 10:05）

### 17.1 默认键位：本来就是对的，坏的是帮助文字

对照面板截图逐条核了 `src/settings.js` 的 `defaultBinds()`：

| 动作 | id | 默认键 | 截图 |
|---|---|---|---|
| 换弹 | `reload` | `KeyR` | R ✅ |
| 切换武器 | `swap` | `KeyT` | T ✅ |
| 主武器 1 | `slot1` | `Digit1` | 1 ✅ |
| 主武器 2 | `slot2` | `Digit2` | 2 ✅ |
| 近战武器 | `slot3` | `Digit3` | 3 ✅ |
| 快速近战 | `quickMelee` | `KeyV` | V ✅ |
| 开镜 | `ads` | `Mouse2` | 右键 ✅ |
| 战术技能 | `tactical` | `KeyQ` | Q ✅ |
| 切换开火模式 | `fireMode` | `KeyB` | B ✅ |
| 检视武器 | `inspect` | `KeyF` | F ✅ |

**十项全对，不需要改绑定。**

真正错的是 `index.html` 里的静态帮助文字，它写的是老键位：

```
改前：... R 换弹 Q 切换武器 F 快速近战 [tacticalKeyHelp]=T 战术技能
改后：... R 换弹 T 切换武器 V 快速近战 [tacticalKeyHelp]=Q 战术技能
```

还有按键提示卡里的两行：

```html
<!-- 改前 -->
<div><b>Q</b> 切换武器</div><div><b>F</b> 快速近战</div>
<!-- 改后 -->
<div><b>T</b> 切换武器</div><div><b>V</b> 快速近战</div>
```

注意 `tacticalKeyHelp` 是 `hud.js` 动态写入的（跟随玩家改键），静态值只是首帧占位。

### 17.2 默认配枪：R-99 + 复仇女神

**先确认 id 和显示名不是一回事**，这里很容易踩错：

```js
WEAPONS.ar   = { name: 'R-99 // CUTTING EDGE', kind: 'smg', ... }   // id 叫 ar，实际是 R-99
WEAPONS.smg  = { name: 'NEMESIS', ... }                             // id 叫 smg，实际是复仇女神
WEAPONS.havoc= { name: 'HAVOC', ... }
```

`FIREARMS` 的 label 也一样：`{ id: 'ar', label: 'R-99' }`、`{ id: 'smg', label: 'NEMESIS' }`。

历史原因：id 是初版按「AR/SMG」分类定的，后来武器表换成了 Apex 的枪，id 没跟着改。

改的是 `DEFAULT_SETTINGS.loadout`：

```js
// 改前
loadout: ['ar', 'havoc'],     // R-99 + 哈沃克
// 改后
loadout: ['ar', 'smg'],       // R-99 + 复仇女神
```

### 17.3 老存档迁移（这里有个坑）

只改默认值没用——`loadSettings()` 会用 `merge()` 合并存档，玩家本地存的 `['ar','havoc']` 会盖掉新默认。

所以加了 `settingsRev`：

```js
// DEFAULT_SETTINGS
settingsRev: 2,
loadout: ['ar', 'smg'],
```

```js
// loadSettings 内
const saved = JSON.parse(raw);          // ← 必须是原始存档
const loaded = merge(DEFAULT_SETTINGS, saved);
...
if (!(Number(saved.settingsRev) >= 2)) {
  const cur = Array.isArray(loaded.loadout) ? loaded.loadout.join(',') : '';
  if (cur === 'ar,havoc' || !cur) loaded.loadout = ['ar', 'smg'];
  loaded.settingsRev = 2;
}
```

**第一版写成 `loaded.settingsRev >= 2`，迁移永远不触发。**

原因：`DEFAULT_SETTINGS` 里已经有 `settingsRev: 2`，`merge()` 会把它填进 `loaded`，于是 `loaded.settingsRev` 恒等于 2，条件永远成立（等于「已迁移」）。

判断依据必须是**原始存档** `saved`，不能用 merge 后的结果。

### 17.4 四种场景实测

用 Node 模拟 `localStorage` 跑了 `loadSettings()`：

| 场景 | 存档内容 | 结果 |
|---|---|---|
| ① 新玩家 | 无 | `['ar','smg']` ✅ |
| ② 老玩家（旧默认） | `loadout: ['ar','havoc']`，无 rev | → `['ar','smg']`，rev=2 ✅ |
| ③ 老玩家（自选过） | `loadout: ['shotgun','sniper']` | 保留不动 ✅ |
| ④ 已迁移后再改 | `loadout: ['ar','havoc']`，rev=2 | 保留不动 ✅ |

③ 和 ④ 是关键：玩家自己选过的配置不会被覆盖；迁移只发生一次。

**知道的行为**：如果某个老玩家在 rev=2 之前主动选了 `ar+havoc`，也会被换成 `ar+smg`——因为判断依据是「值等于旧默认」，无法区分「没改过」和「改成了恰好一样的」。这是刻意的取舍，玩家想要哈沃克在设置里再点一次即可。

### 17.5 验证

```
$ node /tmp/mig-test.mjs
默认 loadout: [ 'ar', 'smg' ] rev: 2
① 新玩家         → [ 'ar', 'smg' ]
② 旧默认 ar+havoc → [ 'ar', 'smg' ] rev: 2
③ 玩家自选       → [ 'shotgun', 'sniper' ] rev: 2
④ rev=2 主动选   → [ 'ar', 'havoc' ] rev: 2
```

键位对照（脚本直接从 `DEFAULT_SETTINGS.binds` 读，不是手抄）：

```
✓  reload R      ✓  swap T       ✓  slot1 1
✓  slot2 2       ✓  slot3 3      ✓  quickMelee V
✓  ads 右键      ✓  tactical Q   ✓  fireMode B     ✓  inspect F
✅ 全部匹配截图
```

浏览器实拍：进入后 HUD 显示 `R-99 // CUTTING EDGE`，底部帮助条显示 `R 换弹 T 切换武器 V 快速近战 Q 战术技能`。

### 17.6 构建号

```
2026-12-12T10:05+08 default-loadout-v79
```

### 17.7 以后改默认值怎么做

1. 改 `DEFAULT_SETTINGS` 里对应字段
2. **`settingsRev` +1**（`2` → `3`）
3. 在 `loadSettings()` 的迁移块里加一段 `if (!(Number(saved.settingsRev) >= 3)) { ... }`，判断「当前值是否仍是旧默认」，是就升级
4. 判断一律用 `saved`，不用 `loaded`
5. 在 `mig-test.mjs` 里补一个场景

---

## 18. 联机「伤害数字在跳、对方不掉血」（2026-12-12 11:10）

### 18.1 症状

联机对枪时，自己屏幕上伤害数字正常弹出，但对方血量一点不掉。近战也打不动人。

### 18.2 根因：`Map.values()` 是一次性迭代器

`simulateProjectile()` 里取同房玩家：

```js
const others = room ? room.players.values() : [];
```

然后弹丸积分是**分段推进**的：

```js
while (tAll < maxTime && travelled < maxT) {
  const dt = BALLISTIC_STEP;          // 1/240 秒
  ...
  for (const p of others) {           // ← 每段都要遍历一次
    const hp = rayPlayer(p, px, py, pz, ux, uy, uz, Math.min(bestT, seg));
    ...
  }
  ...
}
```

`Map.values()` 返回的是 **iterator，不是数组**。第一次 `for...of` 就把它耗尽了，之后每一段都是空循环。

**后果**：子弹只在飞出**第一段**（`speed × 1/240 ≈ 1.67 m`）时能检测到人，之后全程"瞎飞"。

所以：
- 距离 < 1.67m 贴脸打 → 可能命中
- 正常对战距离（10m 以上）→ 100% 打空

而客户端 `mp/remote.js` 的 `takeDamage()` 有**本地预测**，会立刻弹伤害数字并掉本地血条，真实血量等 `DAMAGED` 回包覆盖 —— 回包永远不来，就出现了「数字在跳、实际不掉血」。

### 18.3 修法

```js
// 改成数组快照，每段循环都能完整遍历
const others = room ? [...room.players.values()] : [];
```

**一处改动，五行注释**。同时补了 `makePlayer()` 里缺失的枪械预算初始化：

```js
fireBudget: MAX_SHOTS_PER_SEC,
fireBudgetAt: now(),
dmgBudget: MAX_DMG_PER_SEC,
```

这三个字段原来从没初始化。`t - undefined` 是 `NaN`，`NaN >= 1000` 恒为 false，所以预算永远不重置；而 `undefined <= 0` / `NaN <= 0` 又恰好都是 false，**所以从来没拦住过任何东西**——属于「碰巧能跑」。显式给初值后，每秒 90 发 / 700 点伤害的上限才真正生效。

### 18.4 验证：反向复现 + 正向通过

写了 `subtitle-work/test-damage.mjs`，用 Node 24 内置 WebSocket 起两个客户端：

- A 站 `(0, 0, 10)`，朝 `-z` 方向
- B 站 `(0, 0, 0)`
- A 连开 5 枪 R-99（每发间隔 60ms）

**回退到 bug 版本**：

```
开火前  B hp=100 shield=100
开火后  B hp=100 shield=100
B 收到 damaged: 0 条
总伤害: 0
[FAIL] 伤害为 0
```

**修复版本**：

```
开火前  B hp=100 shield=100
开火后  B hp=100 shield=20
B 收到 damaged: 5 条
   type=shield hp=100 shield=84
   type=shield hp=100 shield=68
   type=shield hp=100 shield=52
   type=shield hp=100 shield=36
   type=shield hp=100 shield=20
总伤害: 80
[PASS] 弹丸命中并结算
```

5 发全部命中，每发 16 点打在护甲上，100 → 20，符合 `BALLISTICS.ar.body = 13` + 护甲吸收。

### 18.5 排查过程中排除的可能

| 怀疑点 | 结论 |
|---|---|
| `players` 全局 Map 为空（多房间重构后） | 排除，`players.set()` 和 `room.players.set()` 都写了 |
| `MAX_HITS_PER_SEC` 太小 | 40/秒，R-99 是 18/秒，够 |
| `MAX_HIT_RANGE` 太小 | 320m，够 |
| `BALLISTICS[wpn]` 没有对应 id | 排除，id 完全匹配 |
| 跨房间隔离误判 | 排除，两人同房 |
| 出膛点距离校验（4m） | 排除，测试里贴得很近 |

**真正的问题藏在"循环体内部"**——只看函数开头那行 `room.players.values()`，很容易认为"取到了数据"，不会想到它在 `while` 里被反复消费。

### 18.6 教训

**凡是"每次迭代都要遍历一遍"的集合，绝对不能直接用 `Map.values()` / `Set.values()` / `keys()` 这类迭代器。** 要么 `[...x]`，要么用 `for (const [k,v] of map)` 每次重新写表达式。

同类风险点自查（当前代码里其余 `players.values()` 都是一次性 for 循环，安全）：

```bash
grep -n "\.values()" server.mjs
```

### 18.7 构建号

```
2026-12-12T11:10+08 fix-projectile-iterator-v80
```
