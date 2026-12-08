# 部署到云服务器（公网联机）

> 本文针对阿里云「轻量应用服务器」Ubuntu 24.04 / 2 核 / 4GB 写，其他厂商同理。

## 0. 结论：够用，而且绰绰有余

实测本机跑该服务端（2 人在线）：

| 指标 | 实测 | 你的服务器 |
|---|---|---|
| 常驻内存 | **53.7 MB** | 4 GB |
| CPU | 456 秒里累计 4.1 秒 ≈ **0.9% 单核** | 2 核 |
| 磁盘 | 代码+素材 **~107 MB** | 50 GB |
| 带宽 | 单人首屏 **~97 MB** | 200 Mbps（峰值 25 MB/s） |
| 出站流量 | 每人首次 ~97 MB，二次访问走缓存几乎为 0 | 看套餐 |

12 人满房时服务端每秒只做 20 次 JSON 序列化 + 广播，2 核完全不是瓶颈；
真正的成本是**首屏那 97 MB 素材**，受带宽和流量包约束，不是 CPU。

## 1. 上传

部署包：`F:\app\test\cyberfps-mp-deploy.tar.gz`（79.6 MB）

**方式 A：scp（推荐）**

```powershell
scp F:\app\test\cyberfps-mp-deploy.tar.gz root@YOUR_SERVER_IP:/tmp/
```

**方式 B：** 阿里云控制台「远程连接」→ 用界面上传，或 WinSCP 拖进去。

## 2. 解压并安装

```bash
sudo mkdir -p /opt && cd /opt
sudo tar -xzf /tmp/cyberfps-mp-deploy.tar.gz
sudo mv cyberfps-mp neon-dive
cd /opt/neon-dive

# 一条命令装好：Node、运行用户、systemd、防火墙、自检
sudo bash deploy/install.sh 'my-secret-key'
```

脚本做的事：

1. 没有 node 就装 Node 20（NodeSource）
2. 建 `neondive` 系统用户，目录只给它读
3. 写 `/etc/systemd/system/neon-dive.service`，把口令写进 `Environment=`
4. `systemctl enable --now`，开机自启 + 崩溃自动重启
5. ufw 放行 5180（如果 ufw 开着）
6. 打印访问地址并做一次 `/health` 自检

装完会打印：

```
页面：  http://YOUR_SERVER_IP:5180/?mp&k=my-secret-key
健康：  http://YOUR_SERVER_IP:5180/health
```

## 3. 一定要做：云防火墙放行端口

**这一步不做，公网一定连不上**（ufw 放行也没用，请求在云防火墙就被丢了）：

阿里云控制台 → 轻量应用服务器 → 你的实例 → **防火墙** → 添加规则：

| 应用类型 | 协议 | 端口 | 授权对象 |
|---|---|---|---|
| 自定义 | TCP | 5180 | 0.0.0.0/0 |

改完立刻生效，不用重启。

## 4. 验证

```bash
# 服务器本机
curl http://127.0.0.1:5180/health
curl -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:5180/?mp&k=my-secret-key'   # 200
curl -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:5180/?mp'                   # 403（口令生效）

# 自己的电脑上
浏览器打开 http://YOUR_SERVER_IP:5180/?mp&k=my-secret-key
```

看到连接面板 → 输昵称 → 连接 → 进入，就成功了。

## 5. 关于备案

- 用 **IP + 非标准端口（5180）**：大陆节点一般可直接访问，不涉及备案
- 想绑域名走 **80 / 443**：大陆节点需要 ICP 备案，否则会被拦
- 不想折腾备案：就用 IP:5180，或者换香港/境外节点

## 6. 日常运维

```bash
journalctl -u neon-dive -f          # 实时日志（谁上线谁下线）
systemctl restart neon-dive         # 重启
systemctl stop neon-dive            # 停
curl -s http://127.0.0.1:5180/health # 在线人数

# 改口令
sudo systemctl edit neon-dive       # 写 [Service] Environment=MP_PASSWORD=新口令
sudo systemctl restart neon-dive
```

**更新版本**：本地重新打包 → 上传 → 服务器上

```bash
sudo systemctl stop neon-dive
sudo tar -xzf /tmp/cyberfps-mp-deploy.tar.gz -C /tmp
sudo rsync -a --delete /tmp/cyberfps-mp/ /opt/neon-dive/ --exclude deploy
sudo chown -R neondive:neondive /opt/neon-dive
sudo systemctl start neon-dive
```

素材带长缓存（`immutable`），玩家下次进来基本只拉几十 KB 的入口脚本。

## 7. 安全边界（重要）

公网暴露前必须知道这几点：

- **伤害由客户端上报**。服务端只校验「目标存在 / 每秒 ≤40 次 / 单发 ≤200 / 双方距离 ≤320m」，
  没做服务端射线复核。局域网和熟人间没问题，**公开房间等于允许作弊**。
- **必须设 `MP_PASSWORD`**，否则任何扫到 5180 的人都能进来。
- 建议再加一层：云防火墙把授权对象收窄到朋友们的固定 IP 段（如果方便）。
- 服务端无数据库、无账号体系，重启即清空所有状态，没有可窃取的持久数据。

要把它做成能公开跑的版本，下一步就是**服务端射线复核 + 延迟补偿**，`src/physics.js` 是纯 JS，
可以直接搬到服务端复用同一套 AABB 世界。
