#!/bin/bash
# Installs or updates the guest review pages on chekata-billing. Safe to run again.
# Adds one service and one Nginx site; the Wi-Fi billing services are left alone.
set -euo pipefail
DOMAIN=${DOMAIN:-reviews.thechekata.com}; EMAIL=${EMAIL:-info@thechekata.com}; PORT=8095
APP=/opt/chekata-reviews; DATA=/var/lib/chekata-reviews; SITE=/etc/nginx/sites-available/zz-chekata-reviews
SRC=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" = 0 ] || { echo "Run as root."; exit 1; }
[ "$(hostname)" = chekata-billing ] || { echo "This is $(hostname), not chekata-billing. Nothing changed."; exit 1; }
if ! systemctl is-active -q chekata-reviews && ss -ltn | grep -q ":$PORT "; then echo "Port $PORT is in use. Nothing changed."; exit 1; fi
id chekata-reviews >/dev/null 2>&1 || useradd --system --home "$DATA" --shell /usr/sbin/nologin chekata-reviews
install -d -m 755 "$APP"; install -d -m 700 -o chekata-reviews -g chekata-reviews "$DATA"
install -m 644 "$SRC/app.py" "$SRC/logo.jpg" "$APP/"
run() { runuser -u chekata-reviews -- python3 "$APP/app.py" "$@"; }
if ! run has-password; then
  PW=$(python3 -c 'import secrets; print("-".join(secrets.token_hex(2) for _ in range(4)))')
  printf '%s\n' "$PW" | run set-password
  (umask 077; printf '%s\n' "$PW" > /root/chekata-reviews-password.txt)
fi
cat > /etc/systemd/system/chekata-reviews.service <<UNIT
[Unit]
Description=The Chekata guest reviews
After=network.target
[Service]
User=chekata-reviews
ExecStart=/usr/bin/python3 $APP/app.py
Restart=always
RestartSec=3
MemoryMax=150M
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=$DATA
[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/cron.daily/chekata-reviews-backup <<'CRON'
#!/bin/sh
# Keeps 14 daily copies of the reviews on this server.
umask 077; mkdir -p /root/backups/reviews
python3 -c 'import sqlite3,time; a=sqlite3.connect("/var/lib/chekata-reviews/reviews.db"); b=sqlite3.connect("/root/backups/reviews/"+time.strftime("%Y-%m-%d")+".db"); a.backup(b)'
find /root/backups/reviews -name '*.db' -mtime +14 -delete
CRON
chmod 755 /etc/cron.daily/chekata-reviews-backup
systemctl daemon-reload; systemctl enable -q chekata-reviews; systemctl restart chekata-reviews
for i in 1 2 3 4 5 6 7 8 9 10; do curl -fs "http://127.0.0.1:$PORT/health" >/dev/null && break; sleep 1; done
curl -fs "http://127.0.0.1:$PORT/health" >/dev/null || { journalctl -u chekata-reviews -n 20 --no-pager; exit 1; }
echo "Review service running."
MYIP=$(curl -fs -m 5 http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address)
if ! getent ahostsv4 "$DOMAIN" | awk '{print $1}' | grep -qx "$MYIP"; then
  echo "NOT PUBLIC YET: $DOMAIN does not point to $MYIP. Add the DNS record, then run this again."; exit 0
fi
command -v certbot >/dev/null && certbot plugins 2>/dev/null | grep -q '\* nginx' || { apt-get update -q; DEBIAN_FRONTEND=noninteractive apt-get install -yq certbot python3-certbot-nginx; }
if [ ! -f "$SITE" ]; then
  cat > "$SITE" <<NGX
server {
    listen 80;
    server_name $DOMAIN;
    client_max_body_size 32k;
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
    }
}
NGX
  ln -sfn "$SITE" /etc/nginx/sites-enabled/zz-chekata-reviews
  nginx -t || { rm -f "$SITE" /etc/nginx/sites-enabled/zz-chekata-reviews; echo "Nginx check failed; site removed."; exit 1; }
  systemctl reload nginx
fi
certbot --nginx -n --agree-tos -m "$EMAIL" --redirect -d "$DOMAIN" --keep-until-expiring
echo "LIVE: https://$DOMAIN  Staff: https://$DOMAIN/staff"
