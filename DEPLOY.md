# 部署到云服务器

> 适用于 Ubuntu 22.04 / 24.04 的任意 VPS（阿里云轻量、腾讯云轻量、Vultr、DigitalOcean 都行）。
> 全流程约 15 分钟，其中 10 分钟是等素材上传。

---

## 0. 先看结论：服务器要多大的

服务端只做三件事：托管静态文件、跑 WebSocket 房间、广播状态。实测（12 人满房）：

| 指标 | 实测 | 1 核 1G 够吗 |
|---|---|---|
| 常驻内存 | **53.7 MB** | 够 |
| CPU | 每局广播约 **0.9% 单核** | 够 |
| 磁盘 | 代码 + 素材 **~96 MB** | 10 GB 起 |
| **带宽** | **每人首屏 ~96 MB** | ⚠️ **这是唯一瓶颈** |

CPU 和内存从来不是问题。**真正决定体验的是带宽**——每个新玩家第一次进图要拉 96 MB 的模型和贴图。

| 带宽档位 | 1 人首屏 | 8 人同时进 |
|---|---|---|
| 30 Mbps | 26 秒 | **3.6 分钟** |
| 100 Mbps | 8 秒 | 1.1 分钟 |
| 500 Mbps 共享 | 2 秒 | 14 秒 |

**选 100 Mbps 以上的套餐**，30 Mbps 的轻量套餐在多人同时首次进图时会很难受。

好消息是这 96 MB **只在第一次进图时拉**：素材走 `immutable` 长缓存，玩家第二次进来只拉几十 KB 的入口脚本。

---

## 1. 打离线包

离线包是一个自包含的 `tar.gz`：解压就能跑，服务器上**不需要 `npm install`**——项目零运行时依赖，Node 只用作 HTTP + WebSocket 服务。

在仓库根目录执行：

```bash
node tools/pack.mjs                    # 输出到仓库的上级目录
node tools/pack.mjs /path/to/out       # 指定输出目录
```

会打印：

```
────────────────────────────────────
  cyberfps-mp-deploy-202612120453.tar.gz
  大小  95.8 MB   (100416508 字节)
  文件  579 个
  构建  2026-12-12T11:10+08 fix-projectile-iterator-v80
────────────────────────────────────
```

**记下 `构建` 那一行**，部署完要拿它核对服务器上跑的是不是这个版本。

打包自动排除 `.git/`、`node_modules/`、`tools/`（开发调试脚本）和历史压缩包。

> **不想自己打包？** 直接下载现成的：
> [github.com/HoYuLu/neon-dive/releases](https://github.com/HoYuLu/neon-dive/releases)
> 找 `cyberfps-mp-deploy-v*.tar.gz` 那个附件，约 96 MB。

---

## 2. 上传

把包传到服务器的 `/tmp`：

```powershell
scp cyberfps-mp-deploy-202612120453.tar.gz root@YOUR_SERVER_IP:/tmp/
```

Windows 自带的 `scp` 就够用（Win10 1809+ 内置 OpenSSH）。也可以用 WinSCP、Xftp 或云控制台的「远程连接 → 上传文件」。

**传完先核对大小**，传输中断是这一环节最常见的失败：

```bash
ls -la /tmp/cyberfps-mp-deploy-*.tar.gz
# 应该和本地大小完全一致，例如 100416508 字节
```

---

## 3. 解压并安装

```bash
# 解压到一个临时目录
sudo mkdir -p /tmp/nd && sudo tar -xzf /tmp/cyberfps-mp-deploy-*.tar.gz -C /tmp/nd

# 挪到正式位置（用 rsync 复制，保留目录结构）
sudo mkdir -p /opt/neon-dive
sudo rsync -a /tmp/nd/cyberfps-mp/ /opt/neon-dive/ --exclude deploy/

# 一键安装：Node、运行用户、systemd、防火墙、自检
cd /opt/neon-dive
sudo bash /tmp/nd/cyberfps-mp/deploy/install.sh 'your-secret-key'
```

> `--exclude deploy/` 是为了保留服务器上已改过的 `deploy/` 目录。第一次部署时可以不加。

`install.sh` 做的事：

1. 没有 node 就装 Node 20（NodeSource）
2. 建 `neondive` 系统用户，目录只给它读
3. 写 `/etc/systemd/system/neon-dive.service`，把口令塞进 `Environment=`
4. `systemctl enable --now`，开机自启 + 崩溃自动重启
5. ufw 开着就放行 5180
6. 打印访问地址，做一次 `/health` 自检

装完会打印：

```
页面：  http://YOUR_SERVER_IP:5180/?mp=1&k=your-secret-key
健康：  http://YOUR_SERVER_IP:5180/health
```

---

## 4. 一定要做：云防火墙放行端口

**这一步不做，公网一定连不上**——ufw 放行了也没用，请求在云防火墙上就被丢了。

**阿里云**：控制台 → 轻量应用服务器 → 你的实例 → **防火墙** → 添加规则

| 应用类型 | 协议 | 端口 | 授权对象 |
|---|---|---|---|
| 自定义 | TCP | 5180 | 0.0.0.0/0 |

**腾讯云**：控制台 → 轻量应用服务器 → 防火墙 → 添加规则，同上。

**Vultr / DO**：默认全端口开放，一般不用改。

改完立刻生效，不用重启服务器。

---

## 5. 验证

**服务器本机：**

```bash
curl http://127.0.0.1:5180/health
# {"ok":true,...}

curl -s http://127.0.0.1:5180/version
# 核对 build 字段是不是你刚才打的那个构建号
```

**口令是否生效：**

```bash
curl -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:5180/?mp=1&k=your-secret-key'   # 200
curl -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:5180/?mp=1'                     # 403
curl -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:5180/?mp=1&k=wrong'             # 403
```

**自己的电脑上**，浏览器打开：

```
http://YOUR_SERVER_IP:5180/?mp=1&k=your-secret-key
```

**`?mp` 必须带。** 服务端只对带 `?mp` 的入口页要求口令，不带 `?mp` 的按公开单机版放行；
前端也只在看到 `?mp`（或本地存过联机模式）时才启动联机模块。少写这一段会变成单机版。

看到「单人 / 联机」→ 点联机 → 输昵称 → 进大厅，就成功了。

**底部那行灰色小字显示的是构建号**，和你打包时打印的一致就说明新版生效了，不一致按 `Ctrl+Shift+R` 强刷一次。

---

## 6. 更新版本

日常更新走这条流程，**不用重装**：

```bash
# 服务器上
sudo systemctl stop neon-dive
sudo rm -rf /tmp/nd && sudo mkdir -p /tmp/nd
sudo tar -xzf /tmp/cyberfps-mp-deploy-*.tar.gz -C /tmp/nd
sudo rsync -a --delete /tmp/nd/cyberfps-mp/ /opt/neon-dive/ --exclude deploy/
sudo chown -R neondive:neondive /opt/neon-dive
sudo systemctl start neon-dive
sleep 2 && curl -s http://127.0.0.1:5180/version | head -2
```

`--delete` 会清掉新版本里已经不存在的文件，避免残留旧模块。

**关于素材缓存**：`/assets` 走长缓存，但入口页会注入当前构建号，所有模型贴图的 URL 会自动带上 `?v=<构建号>`，所以玩家**不需要手动清缓存**就能拿到新素材。构建号没变时才走缓存。

---

## 7. 日常运维

```bash
journalctl -u neon-dive -f              # 实时日志（谁上线谁下线）
journalctl -u neon-dive -n 50 --no-pager  # 最近 50 行
systemctl restart neon-dive             # 重启
systemctl stop neon-dive                # 停
systemctl status neon-dive --no-pager   # 状态
curl -s http://127.0.0.1:5180/health    # 在线人数
```

**改口令：**

```bash
sudo systemctl edit neon-dive
# 写入：
# [Service]
# Environment=MP_PASSWORD=新口令
sudo systemctl restart neon-dive
```

**改端口：** 编辑 `/etc/systemd/system/neon-dive.service` 里的 `Environment=PORT=5180`，重启，再去云防火墙放行新端口。

---

## 8. 服务器地区与备案

| 方案 | 大陆访问速度 | 备案 |
|---|---|---|
| 大陆节点 + IP:5180 | 最快 | **不需要**（非 80/443 不拦） |
| 大陆节点 + 域名:80/443 | 快 | **需要 ICP 备案** |
| 香港 / 新加坡节点 | 良好（跨境延迟 30-60ms） | 不需要 |

**想省事就用 `IP:5180`**，不碰 80/443 就不用备案。

**境外节点要注意跨境带宽**：首屏 96 MB 跨境传输，30 Mbps 的轻量套餐会让首次进图很难受，选 100 Mbps 以上。

---

## 9. 安全边界（重要）

公网暴露前必须清楚这几点：

- **伤害由客户端上报。** 服务端只校验「目标存在 / 每秒 ≤40 次 / 单发 ≤200 / 双方距离 ≤320m」，**没有做服务端射线复核**。局域网和熟人间玩没问题，**公开房间等于允许作弊**。
- **必须设口令**（`install.sh` 的第一个参数），否则任何扫到 5180 的人都能进。
- 建议再加一层：云防火墙把授权对象收窄到朋友们的固定 IP 段。
- 服务端无数据库、无账号体系，重启即清空所有状态，没有可窃取的持久数据。

要做成能公开跑的版本，下一步是**服务端射线复核 + 延迟补偿**。`src/physics.js` 是纯 JS，可以直接搬到服务端复用同一套 AABB 世界。

---

## 10. 排错

| 现象 | 原因 | 处理 |
|---|---|---|
| `curl 127.0.0.1:5180` 连不上 | 进程没起来 | `journalctl -u neon-dive -n 30` |
| 本机能访问，外网不通 | 云防火墙没放行 | 见第 4 节 |
| 能进首页，点联机没反应 | URL 漏了 `?mp` | 用 `?mp=1&k=口令`，两个都要 |
| 进去后画面里模型缺失 / 错位 | 浏览器缓存了旧 GLB | 强刷一次；正常流程会自动带版本号 |
| `scp` 传到一半断了 | 网络不稳 | 重新传，传完核对字节数 |
| 首屏转圈很久 | 带宽不够 | 见第 0 节，升带宽档位 |
| 服务反复重启 | 端口被占用 | `ss -lntp \| grep 5180` |

**看构建号确认部署是否生效：**

```bash
curl -s http://127.0.0.1:5180/version
```

和 `node tools/pack.mjs` 打印的 `构建` 一致，就说明跑的是新代码。
