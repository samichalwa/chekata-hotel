#!/bin/bash
# Installs or updates the Wi-Fi disconnect service on chekata-billing. Safe to run again. Adds one service only.
# Use: ROUTER_ADDRESS=<the router's WireGuard address> bash install-disconnect.sh   then type the router's RADIUS secret.
set -euo pipefail
APP=/opt/chekata-wifi; SRC=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }
[ "$(hostname)" = chekata-billing ] || { echo "This is $(hostname), not chekata-billing. Nothing changed."; exit 1; }
: "${ROUTER_ADDRESS:?Give the router address. Nothing changed.}"
command -v radclient >/dev/null || { apt-get update -q >/dev/null; DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l apt-get install -yq freeradius-utils >/dev/null; }
TOKEN=$(grep -rhoiP 'x-wifi-token["'"'"' :=]+\K[A-Za-z0-9_-]{24,}' /etc/freeradius/3.0 2>/dev/null | sort -u || true)
[ "$(printf '%s\n' "$TOKEN" | grep -c .)" = 1 ] || { echo "The hotel app token was not found. Nothing changed."; exit 1; }
read -rsp "Router RADIUS secret: " SECRET; echo
[ -n "$SECRET" ] || { echo "No secret given. Nothing changed."; exit 1; }
id chekata-wifi >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin chekata-wifi
install -d -m 755 "$APP"; install -m 644 "$SRC/disconnect.py" "$APP/"
(umask 077; printf '%s\n' "$SECRET" > /etc/chekata-wifi-router.secret
 printf 'APP_URL=%s\nWIFI_RADIUS_TOKEN=%s\nROUTER_ADDRESS=%s\nROUTER_SECRET_FILE=/etc/chekata-wifi-router.secret\n' "${APP_URL:-http://10.122.0.2:5000}" "$TOKEN" "$ROUTER_ADDRESS" > /etc/chekata-wifi-disconnect.env)
chown chekata-wifi /etc/chekata-wifi-router.secret; unset SECRET TOKEN
cat > /etc/systemd/system/chekata-wifi-disconnect.service <<UNIT
[Unit]
Description=The Chekata Wi-Fi: disconnect devices the hotel has cut off
After=network-online.target
[Service]
User=chekata-wifi
EnvironmentFile=/etc/chekata-wifi-disconnect.env
ExecStart=/usr/bin/python3 $APP/disconnect.py
Restart=always
RestartSec=5
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload; systemctl enable -q chekata-wifi-disconnect; systemctl restart chekata-wifi-disconnect; sleep 2
systemctl is-active chekata-wifi-disconnect
