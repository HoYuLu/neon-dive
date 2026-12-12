#!/usr/bin/env bash
# NEON//DIVE 联机服务端——一键部署（Ubuntu 22.04 / 24.04）
#
# 用法（在服务器上，项目已解压到 /opt/neon-dive）：
#   sudo bash deploy/install.sh 'my-secret-key'
#
# 参数 1：访问口令（不填则生成随机串并打印）
set -euo pipefail

APP_DIR="/opt/neon-dive"
SERVICE="neon-dive"
PORT="5180"
PASS="${1:-}"

if [[ -z "$PASS" ]]; then
  PASS="$(head -c 9 /dev/urandom | base64 | tr -d '/+=' | head -c 12)"
  echo ">> 未指定口令，已生成：$PASS"
fi

echo "== 1/6 检查 Node =="
if ! command -v node >/dev/null 2>&1; then
  echo ">> 未检测到 node，安装 Node 20"
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "== 2/6 创建运行用户 =="
id -u neondive >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin neondive

echo "== 3/6 设置目录权限 =="
chown -R neondive:neondive "$APP_DIR"
chmod -R u=rX,go=rX "$APP_DIR"

echo "== 4/6 安装 systemd 单元 =="
sed "s/^Environment=MP_PASSWORD=.*/Environment=MP_PASSWORD=${PASS}/" \
  "$APP_DIR/deploy/neon-dive.service" > "/etc/systemd/system/${SERVICE}.service"
systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null
systemctl restart "$SERVICE"
sleep 1

echo "== 5/6 放行端口 =="
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow "${PORT}/tcp" || true
  echo ">> 已放行 ufw ${PORT}/tcp"
else
  echo ">> ufw 未启用，跳过（阿里云还需在控制台放行，见下）"
fi

echo "== 6/6 自检 =="
systemctl --no-pager --lines=0 status "$SERVICE" || true
sleep 1
curl -fsS "http://127.0.0.1:${PORT}/health" && echo || echo "!! 健康检查失败，看 journalctl -u ${SERVICE} -n 50"

PUBIP="$(curl -fsS --max-time 3 https://api.ipify.org || echo '你的公网IP')"
cat <<EOF

────────────────────────────────────────
部署完成
  页面：  http://${PUBIP}:${PORT}/?mp=1&k=${PASS}
  健康：  http://${PUBIP}:${PORT}/health
  日志：  journalctl -u ${SERVICE} -f
  重启：  systemctl restart ${SERVICE}

  ?mp 和 ?k 都要带：
    ?mp  进联机的开关，也决定初始地图（1/2/3）
    ?k   访问口令，不带会被 403

⚠ 还差一步：到云控制台「防火墙」新增规则
   应用类型：自定义   TCP   ${PORT}   0.0.0.0/0
   不加这条，公网访问会被挡在云防火墙上（ufw 放行也没用）。
────────────────────────────────────────
EOF
