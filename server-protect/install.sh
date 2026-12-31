#!/bin/bash
# Automatic blocking on the hotel app server: an address that makes two attack-tool requests in a day is blocked for a day,
# longer each time it returns (up to four weeks). Only the website ports are blocked; SSH is left alone.
# Run as root from the repo: bash server-protect/install.sh      Undo: systemctl disable --now fail2ban
# Release one address: fail2ban-client set chekata-probe unbanip ADDRESS
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
dpkg -s fail2ban >/dev/null 2>&1 || { apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq fail2ban >/dev/null; }
install -m 644 "$HERE/../reviews/protect/probe.conf" /etc/fail2ban/filter.d/chekata-probe.conf
install -m 644 "$HERE/jail.local" /etc/fail2ban/jail.d/chekata.local   # .local is read after the packaged .conf files
fail2ban-client -t >/dev/null
systemctl enable -q fail2ban && systemctl restart fail2ban
for i in $(seq 20); do fail2ban-client ping >/dev/null 2>&1 && break; sleep 0.5; done
fail2ban-client status chekata-probe
