#!/usr/bin/env python3
"""Runs on chekata-billing. Asks the hotel app which devices have been cut off (voucher cancelled or access ended)
and tells the hotel's MikroTik to disconnect them. Settings come from /etc/chekata-wifi-disconnect.env.

On the router: /radius incoming set accept=yes port=3799, and let UDP 3799 in from chekata-billing only."""
import ipaddress, json, os, subprocess, sys, time, urllib.request

APP, TOKEN = os.environ["APP_URL"].rstrip("/"), os.environ["WIFI_RADIUS_TOKEN"]
ROUTER, SECRET_FILE = os.environ["ROUTER_ADDRESS"], os.environ["ROUTER_SECRET_FILE"]
EVERY = int(os.environ.get("EVERY_SECONDS", "10"))


def waiting():
    req = urllib.request.Request(APP + "/api/wifi/radius/disconnects", data=b"{}", method="POST",
                                 headers={"Content-Type": "application/json", "X-Wifi-Token": TOKEN})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.load(r)["disconnect"]


def disconnect(ip):
    ip = str(ipaddress.IPv4Address(ip))  # nothing else may reach radclient
    r = subprocess.run(["radclient", "-r", "2", "-t", "3", "-S", SECRET_FILE, f"{ROUTER}:3799", "disconnect"],
                       input=f"Framed-IP-Address = {ip}\n", capture_output=True, text=True, timeout=20)
    return "Disconnect-ACK" in r.stdout, (r.stdout + r.stderr).strip().splitlines()[-1:]


last = None
while True:
    try:
        for d in waiting():
            ok, why = disconnect(d["ip"])
            print(f"{d['ip']} (sign-in {d['id']}): {'disconnected' if ok else 'router refused or did not answer'} {'' if ok else why}", flush=True)
        last = None
    except Exception as e:  # the app restarting must not stop this service
        if str(e) != last:
            print(f"waiting: {e}", file=sys.stderr, flush=True)
        last = str(e)
    time.sleep(EVERY)
