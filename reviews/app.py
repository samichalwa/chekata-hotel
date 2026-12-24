#!/usr/bin/env python3
"""The Chekata guest reviews. Standalone: Python standard library and SQLite only.
Runs on 127.0.0.1 behind Nginx. See install.sh."""
import csv, hashlib, hmac, html, io, json, os, re, secrets, sqlite3, sys, time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
DB = os.environ.get("REVIEWS_DB", "/var/lib/chekata-reviews/reviews.db")
PORT = int(os.environ.get("REVIEWS_PORT", "8095"))
SECURE = os.environ.get("REVIEWS_INSECURE_COOKIE") != "1"
EAT = timezone(timedelta(hours=3))
AREAS = ["Room", "Restaurant & bar", "Movie room", "Conference", "Other"]
WORDS = ["", "Poor", "Fair", "Good", "Very good", "Excellent"]
# Detailed ratings, all optional. key: (heading, index in AREAS or None for always shown, {item key: label}). Keep keys stable; they are stored.
DETAIL = {
    "hotel": ("The hotel", None, {"location": "Location", "parking": "Parking", "security": "Security", "clean": "Cleanliness", "service": "Staff & service", "booking": "Check-in", "wifi": "Wi-Fi", "value": "Value for money"}),
    "room": ("Room", 0, {"room_clean": "Clean room", "bed": "Bed & comfort", "bath": "Bath & hot water", "quiet": "Quietness"}),
    "food": ("Restaurant & bar", 1, {"menu": "Menu options", "taste": "Food quality", "drinks": "Drinks", "speed": "Waiting time", "price": "Menu prices"}),
    "movie": ("Movie room", 2, {"screen": "Picture & sound", "seats": "Seating", "films": "Film choice"}),
    "conf": ("Conference", 3, {"hall": "Hall & seating", "equip": "Projector, sound", "catering": "Catering"}),
}
ITEMS = {k: l for _, _, d in DETAIL.values() for k, l in d.items()}
PER_HOUR, PER_DAY = 20, 300        # guests on the hotel Wi-Fi share one address
LOGIN_TRIES, LOGIN_WINDOW = 5, 900
SESSION = 12 * 3600
PAGE = 50
e = lambda s: html.escape(str(s or ""), quote=True)

def db():
    c = sqlite3.connect(DB, timeout=10)
    c.row_factory = sqlite3.Row
    return c

def init():
    with db() as c:
        c.execute("PRAGMA journal_mode=WAL")
        c.executescript("""
        CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
          areas TEXT NOT NULL DEFAULT '', comment TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
          token TEXT NOT NULL UNIQUE, handled_at INTEGER, note TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS hits(kind TEXT NOT NULL, ip TEXT NOT NULL, at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS hits_at ON hits(kind, at);
        CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, expires INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT NOT NULL);
        """)
        have = {r["name"] for r in c.execute("PRAGMA table_info(reviews)")}
        for col in ("details", "menu_wish"):
            if col not in have: c.execute(f"ALTER TABLE reviews ADD COLUMN {col} TEXT NOT NULL DEFAULT ''")

def setting(c, k):
    r = c.execute("SELECT v FROM settings WHERE k=?", (k,)).fetchone()
    return r["v"] if r else ""

def put(c, k, v):
    c.execute("INSERT INTO settings VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (k, v))

def scrypt(pw, salt):
    return hashlib.scrypt(pw.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1).hex()

def set_password(pw):
    salt = secrets.token_hex(16)
    with db() as c:
        put(c, "password", salt + ":" + scrypt(pw, salt))
        c.execute("DELETE FROM sessions")

def check_password(c, pw):
    v = setting(c, "password")
    if not v: return False
    salt, want = v.split(":")
    return hmac.compare_digest(scrypt(pw, salt), want)

def valid_url(u):
    return bool(re.fullmatch(r"https://[^\s\"'<>]+\.[^\s\"'<>]+", u))

def hits(c, kind, window, ip=None):
    q, a = "SELECT count(*) FROM hits WHERE kind=? AND at>?", [kind, int(time.time()) - window]
    if ip: q += " AND ip=?"; a.append(ip)
    return c.execute(q, a).fetchone()[0]

def when(ts): return datetime.fromtimestamp(ts, EAT).strftime("%d %b %Y, %H:%M")
def stars(n): return f'<span class="st" role="img" aria-label="{n} out of 5">{"★" * n}<i>{"★" * (5 - n)}</i></span>'

CSS = """*{box-sizing:border-box}html,body{margin:0;min-height:100%}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:#16120e radial-gradient(ellipse at top,#3a2c1d 0%,#16120e 70%) no-repeat;color:#2a2118;padding:16px;font-size:15px;line-height:1.4}
.card{background:#fbf7f1;border-radius:18px;overflow:hidden;max-width:420px;margin:0 auto;box-shadow:0 12px 40px rgba(0,0,0,.45)}
.logo{display:block;width:100%;height:285px;object-fit:cover;object-position:50% 45%}.body{padding:18px}
h1{font-size:20px;margin:0 0 4px;text-align:center;color:#3b2c1a}.sub{text-align:center;color:#6b5842;margin:0 0 12px;font-size:14px}
label,legend{font-weight:600;font-size:14px;color:#4a3a28;padding:0}label.f{display:block;margin:12px 0 5px}fieldset{border:0;padding:0;margin:14px 0 0;min-width:0}
input[type=text],input[type=tel],input[type=password],input[type=url],textarea{width:100%;font:inherit;font-size:16px;padding:10px 12px;border:1px solid #b9a481;border-radius:10px;background:#fff;color:#2a2118}
textarea{min-height:92px;resize:vertical}input:focus,textarea:focus{outline:2px solid #8a6420}
.btn{display:block;width:100%;margin-top:16px;padding:13px;font:inherit;font-size:16px;font-weight:700;border:0;border-radius:12px;color:#fff;cursor:pointer;background:#7d5716;text-align:center;text-decoration:none}
.err{background:#fdecea;color:#8a1c12;border:1px solid #f1b7b0;border-radius:10px;padding:10px 12px;font-size:14px;margin-bottom:12px}
.rate{display:flex;flex-direction:row-reverse;justify-content:center;border:0}.rate input,.chips input{position:absolute;opacity:0;width:1px;height:1px}
.rate label{font-size:46px;line-height:1;color:#cdbfa8;cursor:pointer;padding:2px 5px}.rate input:checked~label{color:#b07c1c}
@media(hover:hover){.rate label:hover,.rate label:hover~label{color:#b07c1c}}
.rate input:focus-visible+label,.chips input:focus-visible+label{outline:2px solid #3b2c1a;border-radius:8px}
.ends{display:flex;justify-content:space-between;max-width:270px;margin:0 auto;font-size:13px;color:#6b5842}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:7px;position:relative}.chips label{border:1px solid #b9a481;background:#fff;border-radius:20px;padding:7px 12px;font-size:14px;cursor:pointer}
.chips input:checked+label{background:#7d5716;border-color:#7d5716;color:#fff}.hint{font-size:13px;color:#6b5842;margin:5px 0 0}.hp{position:absolute;left:-9999px}
.st{color:#a06f12;white-space:nowrap;letter-spacing:1px}.st i{color:#d5c9b5;font-style:normal}
.more{margin-top:16px;border:1px solid #b9a481;border-radius:12px;background:#fff}.more summary{padding:11px 12px;font-weight:600;font-size:14px;color:#6b490f;cursor:pointer}.more>div{padding:0 12px 12px}.more .hint{margin:0}
.more h2{font-size:14px;margin:14px 0 2px;color:#3b2c1a}.it{display:flex;align-items:center;border:0;border-bottom:1px solid #eee5d6;margin:0;min-height:38px;position:relative}.it>span{flex:1;line-height:1.2;font-size:14px;color:#4a3a28}
.it div{display:flex;flex-direction:row-reverse;align-items:center}.it input{position:absolute;opacity:0;width:1px;height:1px}.it label{font-size:25px;line-height:1;color:#cdbfa8;cursor:pointer;padding:5px 3px}.it input:checked~label{color:#b07c1c}
.it input:focus-visible+label{outline:2px solid #3b2c1a;border-radius:6px}.it .x,.it input:checked~.x{font-size:13px;color:#6b5842;padding:8px 6px;order:9;visibility:hidden}.it:has(input:not([value=""]):checked) .x{visibility:visible}
@media(hover:hover){.it label:not(.x):hover,.it label:not(.x):hover~label:not(.x){color:#b07c1c}}"""
CSS += "".join(f"form:has(#a{i}:not(:checked)) .g-{k}{{display:none}}" for k, (_, i, _) in DETAIL.items() if i is not None)

STAFF_CSS = """body{background:#f6f1e9;padding:0}header{background:#2b2015;color:#fff;padding:10px 16px;display:flex;gap:14px;align-items:center}header b{flex:1}
header button{background:none;border:1px solid #a8967c;border-radius:8px;color:#fff;font:inherit;font-size:14px;padding:5px 10px;cursor:pointer}
main{max-width:1000px;margin:0 auto;padding:14px 16px 40px}.sum{display:flex;flex-wrap:wrap;gap:4px 22px;margin-bottom:12px}.sum b{font-size:18px}
nav{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;align-items:center}nav a{border:1px solid #b9a481;border-radius:8px;padding:5px 11px;font-size:14px;color:#4a3a28;text-decoration:none;background:#fff}
nav a.on{background:#7d5716;border-color:#7d5716;color:#fff}nav a.r{margin-left:auto}
.row{background:#fff;border:1px solid #e2d7c5;border-radius:10px;padding:9px 12px;margin-bottom:6px}.top{display:flex;flex-wrap:wrap;gap:2px 12px;align-items:baseline;font-size:14px;color:#5f4e39}.top b{color:#2a2118}
.row p{margin:4px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}.row form{display:flex;gap:6px;margin-top:7px}.row form input[type=text]{font-size:14px;padding:5px 9px;border-radius:8px;min-width:0;flex:1}
.sm{font:inherit;font-size:14px;font-weight:600;padding:5px 12px;border-radius:8px;border:1px solid #7d5716;background:#fff;color:#6b490f;cursor:pointer;white-space:nowrap}
@media(min-width:760px){.row{display:flex;flex-wrap:wrap;align-items:center;gap:0 14px;padding:5px 12px}.row .top{flex:1}.row form{margin:0;width:330px}.row p.done{margin:0}.row p.c{order:3;width:100%}}.det{order:2;width:100%;display:flex;flex-wrap:wrap;gap:3px 6px;margin-top:4px;font-size:13px;color:#5f4e39}.det span{background:#f3ecdf;border-radius:6px;padding:1px 7px}.det .bad{background:#fdecea;color:#8a1c12}.row p.c b{font-weight:600}
.avg{margin:0 0 12px;background:#fff;border:1px solid #e2d7c5;border-radius:10px;padding:8px 12px}.avg>div{display:grid;grid-template-columns:repeat(auto-fit,minmax(215px,1fr));gap:4px 26px;margin-top:8px}.avg section h2{font-size:14px;margin:4px 0 2px}.avg section p{display:flex;margin:0;font-size:14px;gap:8px}.avg section p span{flex:1}.avg small{color:#6b5842;font-size:13px;min-width:22px;text-align:right}.avg .bad{color:#8a1c12}
.done{color:#25642f;font-size:14px}details{margin-top:20px}summary{cursor:pointer;font-weight:600}.set{max-width:520px}.ok{background:#e8f4e9;color:#1f5a29;border-radius:8px;padding:8px 12px;margin-bottom:12px}"""

def shell(title, body, extra=""):
    return f'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>{e(title)}</title><style>{CSS}{extra}</style></head><body>{body}</body></html>'

def card(title, body):
    return shell(title + " · The Chekata", f'<div class="card"><img class="logo" src="/logo.jpg" alt="The Chekata Hotel"><div class="body">{body}</div></div>')

def guest_form(v=None, err=""):
    v = v or {}
    g = lambda k: e((v.get(k) or [""])[0])
    token = g("token") or secrets.token_urlsafe(18)
    r = "".join(f'<input type="radio" name="rating" id="r{n}" value="{n}" required{" checked" if g("rating") == str(n) else ""}><label for="r{n}" title="{WORDS[n]}" aria-label="{n} of 5, {WORDS[n]}">★</label>' for n in range(5, 0, -1))
    ch = "".join(f'<input type="checkbox" name="areas" id="a{i}" value="{e(a)}"{" checked" if a in v.get("areas", []) else ""}><label for="a{i}">{e(a)}</label>' for i, a in enumerate(AREAS))
    def item(k, label):
        cur = g("d_" + k)
        st = "".join(f'<input type="radio" name="d_{k}" id="{k}{n}" value="{n}"{" checked" if cur == str(n) else ""}><label for="{k}{n}" aria-label="{n} of 5, {WORDS[n]}">★</label>' for n in range(5, 0, -1))
        return f'<fieldset class="it" aria-label="{e(label)}"><span>{e(label)}</span><div>{st}<input type="radio" name="d_{k}" id="{k}0" value=""><label class="x" for="{k}0" aria-label="Clear">✕</label></div></fieldset>'
    groups = "".join(f'<div class="g-{k}"><h2>{e(h)}</h2>{"".join(item(a, b) for a, b in d.items())}' + (f'<label class="f" for="menu_wish">What should we add to the menu?</label><input id="menu_wish" type="text" name="menu_wish" maxlength="300" value="{g("menu_wish")}">' if k == "food" else "") + "</div>" for k, (h, _, d) in DETAIL.items())
    opened = " open" if g("menu_wish") or any(g("d_" + k) for k in ITEMS) else ""
    return card("Review", f'''<h1>How was your visit?</h1><p class="sub">Your review goes to the hotel's management.</p>
{f'<div class="err" role="alert">{e(err)}</div>' if err else ""}<form method="post" action="/">
<input type="hidden" name="token" value="{token}"><div class="hp" aria-hidden="true"><label>Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
<fieldset class="rate" aria-label="Rating">{r}</fieldset><div class="ends"><span>Poor</span><span>Excellent</span></div>
<fieldset><legend>What did you use?</legend><div class="chips">{ch}</div></fieldset>
<details class="more"{opened}><summary>Rate in detail (optional)</summary><div><p class="hint">Rate only what you want to. Tick what you used above to see more.</p>{groups}</div></details>
<label class="f" for="comment">Your comments</label><textarea id="comment" name="comment" maxlength="2000">{g("comment")}</textarea>
<label class="f" for="name">Name (optional)</label><input id="name" type="text" name="name" maxlength="80" autocomplete="name" value="{g("name")}">
<label class="f" for="phone">Phone (optional)</label><input id="phone" type="tel" name="phone" maxlength="20" autocomplete="tel" value="{g("phone")}">
<p class="hint">Only if you'd like us to call you about your visit.</p><button class="btn">Send review</button></form>''')

def thanks(url):
    more = f'<p class="sub">You can also share your review on Google.</p><a class="btn" href="{e(url)}" rel="noopener">Review us on Google</a>' if url else ""
    return card("Thank you", f'<h1>Thank you</h1><p class="sub">Your review has been sent to the hotel\'s management.</p>{more}')

def login_page(err=""):
    return card("Staff sign-in", f'<h1>Guest reviews</h1><p class="sub">Staff sign-in</p>{f"""<div class="err" role="alert">{e(err)}</div>""" if err else ""}<form method="post" action="/staff/login"><label class="f" for="p">Password</label><input id="p" type="password" name="password" required autocomplete="current-password" autofocus><button class="btn">Sign in</button></form>')

def details(r):
    try: return {k: n for k, n in json.loads(r["details"] or "{}").items() if k in ITEMS}
    except ValueError: return {}

def averages(c):
    t = {}
    for r in c.execute("SELECT details FROM reviews WHERE details<>''"):
        for k, n in details(r).items(): t.setdefault(k, []).append(n)
    if not t: return ""
    line = lambda k, l: f'<p{" class=bad" if sum(t[k]) / len(t[k]) < 3 else ""}><span>{e(l)}</span><b>{sum(t[k]) / len(t[k]):.1f}</b><small>({len(t[k])})</small></p>'
    body = "".join(f'<section><h2>{e(h)}</h2>{"".join(line(k, l) for k, l in d.items() if k in t)}</section>' for h, _, d in DETAIL.values() if any(k in t for k in d))
    return f'<details class="avg" open><summary>Detailed ratings: average and number of guests</summary><div>{body}</div></details>'

FILTERS = {"open": ("To handle", "handled_at IS NULL"), "low": ("3 stars or less", "rating<=3"), "all": ("All", "1=1")}

def staff_page(c, f, page, msg="", err=""):
    f = f if f in FILTERS else "open"
    where = FILTERS[f][1]
    s = c.execute("SELECT count(*) n, avg(rating) a, sum(handled_at IS NULL) o FROM reviews").fetchone()
    m = c.execute("SELECT count(*) n, avg(rating) a FROM reviews WHERE at>?", (int(time.time()) - 30 * 86400,)).fetchone()
    avg = lambda x: f"{x:.1f}" if x else "–"
    total = c.execute(f"SELECT count(*) FROM reviews WHERE {where}").fetchone()[0]
    page = min(max(page, 1), max(1, -(-total // PAGE)))
    rows = ""
    for r in c.execute(f"SELECT * FROM reviews WHERE {where} ORDER BY at DESC, id DESC LIMIT {PAGE} OFFSET ?", ((page - 1) * PAGE,)):
        back = f'<input type="hidden" name="id" value="{r["id"]}"><input type="hidden" name="f" value="{f}"><input type="hidden" name="page" value="{page}">'
        if r["handled_at"]:
            act = f'<p class="done">Handled {when(r["handled_at"])}{": " + e(r["note"]) if r["note"] else ""}</p>'
        else:
            act = f'<form method="post" action="/staff/handle">{back}<input type="text" name="note" maxlength="500" placeholder="Note (optional)" aria-label="Note"><button class="sm">Mark handled</button></form>'
        dv = details(r)
        det = f'<div class="det">{"".join(f"<span{" class=bad" if dv[k] < 3 else ""}>{e(l)} {dv[k]}</span>" for k, l in ITEMS.items() if k in dv)}</div>' if dv else ""
        rows += f'<div class="row"><div class="top">{stars(r["rating"])}<b>{e(r["name"]) or "No name"}</b>{f"<span>{e(r["phone"])}</span>" if r["phone"] else ""}<span>{e(r["areas"])}</span><span>{when(r["at"])}</span></div>{det}{f"<p class=c>{e(r["comment"])}</p>" if r["comment"] else ""}{f"<p class=c><b>Add to the menu:</b> {e(r["menu_wish"])}</p>" if r["menu_wish"] else ""}{act}</div>'
    tabs = "".join(f'<a href="/staff?f={k}"{" class=on aria-current=page" if k == f else ""}>{v[0]}</a>' for k, v in FILTERS.items())
    pg = (f'<a href="/staff?f={f}&amp;page={page-1}">Newer</a>' if page > 1 else "") + (f'<a href="/staff?f={f}&amp;page={page+1}">Older</a>' if page * PAGE < total else "")
    return shell("Guest reviews · The Chekata", f'''<header><b>Guest reviews</b><form method="post" action="/staff/logout"><button>Sign out</button></form></header><main>
{f'<div class="ok" role="status">{e(msg)}</div>' if msg else ""}{f'<div class="err" role="alert">{e(err)}</div>' if err else ""}
<div class="sum"><span><b>{avg(s["a"])}</b> average, {s["n"]} reviews</span><span><b>{avg(m["a"])}</b> last 30 days, {m["n"]} reviews</span><span><b>{s["o"] or 0}</b> to handle</span></div>{averages(c)}
<nav>{tabs}<a class="r" href="/staff/reviews.csv">Download CSV</a></nav>{rows or "<p>No reviews here.</p>"}{f"<nav>{pg}</nav>" if pg else ""}
<details class="set"><summary>Settings</summary><form method="post" action="/staff/settings"><label class="f" for="g">Google review link</label><input id="g" type="url" name="google" value="{e(setting(c, "google"))}" placeholder="https://"><p class="hint">Shown to every guest after they send a review. Leave empty to hide it.</p>
<label class="f" for="n">New password</label><input id="n" type="password" name="new" minlength="10" autocomplete="new-password"><p class="hint">At least 10 characters. Leave empty to keep the current one. Changing it signs everyone out.</p>
<label class="f" for="o">Current password</label><input id="o" type="password" name="current" autocomplete="current-password"><p class="hint">Needed only to change the password.</p><button class="btn">Save</button></form></details></main>''', STAFF_CSS)

def to_csv(c):
    safe = lambda s: "'" + s if s and s[0] in "=+-@\t\r" else s
    out = io.StringIO(); w = csv.writer(out)
    w.writerow(["Date", "Rating", "Used", "Comments", "Name", "Phone", "Handled", "Note", "Add to the menu", *ITEMS.values()])
    for r in c.execute("SELECT * FROM reviews ORDER BY at DESC"):
        dv = details(r)
        w.writerow([when(r["at"]), r["rating"], r["areas"], safe(r["comment"]), safe(r["name"]), safe(r["phone"]), when(r["handled_at"]) if r["handled_at"] else "", safe(r["note"]), safe(r["menu_wish"]), *(dv.get(k, "") for k in ITEMS)])
    return "\ufeff" + out.getvalue()

class H(BaseHTTPRequestHandler):
    server_version, sys_version, timeout = "reviews", "", 20
    def log_message(self, *a): pass
    def ip(self): return self.headers.get("X-Real-IP") or self.client_address[0]
    def send(self, body, code=200, ctype="text/html; charset=utf-8", headers=()):
        b = body.encode() if isinstance(body, str) else body
        self.send_response(code)
        for k, v in [("Content-Type", ctype), ("Content-Length", str(len(b))), ("X-Content-Type-Options", "nosniff"), ("X-Frame-Options", "DENY"), ("Referrer-Policy", "same-origin"),
                     ("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"), *headers]:
            self.send_header(k, v)
        if not any(k == "Cache-Control" for k, _ in headers): self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD": self.wfile.write(b)
    def go(self, to, headers=()): self.send("", 303, headers=[("Location", to), *headers])
    def sid(self):
        m = re.search(r"(?:^|;\s*)rs=([\w-]+)", self.headers.get("Cookie", ""))
        return hashlib.sha256(m[1].encode()).hexdigest() if m else ""
    def staff(self, c):
        return bool(c.execute("SELECT 1 FROM sessions WHERE id=? AND expires>?", (self.sid(), int(time.time()))).fetchone())
    def cookie(self, v, age): return ("Set-Cookie", f"rs={v}; Path=/staff; HttpOnly; SameSite=Strict; Max-Age={age}" + ("; Secure" if SECURE else ""))

    def handle_any(self, fn):
        c = db()
        try:
            with c: fn(c)
        except (BrokenPipeError, ConnectionResetError, TimeoutError): pass
        except Exception as x:
            print("error", self.command, urlsplit(self.path).path, type(x).__name__, x, file=sys.stderr, flush=True)
            try: self.send(card("Error", "<h1>Something went wrong</h1><p class='sub'>Please try again.</p>"), 500)
            except OSError: pass
        finally: c.close()
    def do_GET(self): self.handle_any(self.get)
    do_HEAD = do_GET
    def do_POST(self): self.handle_any(self.post)

    def get(self, c):
        u = urlsplit(self.path); q = parse_qs(u.query); p = u.path
        if p == "/": return self.send(guest_form())
        if p == "/thanks": return self.send(thanks(setting(c, "google")))
        if p == "/health": return self.send("ok", ctype="text/plain")
        if p == "/logo.jpg":
            with open(os.path.join(HERE, "logo.jpg"), "rb") as f: return self.send(f.read(), ctype="image/jpeg", headers=[("Cache-Control", "public, max-age=86400")])
        if p in ("/staff", "/staff/reviews.csv"):
            if not self.staff(c): return self.send(login_page()) if p == "/staff" else self.go("/staff")
            if p.endswith("csv"): return self.send(to_csv(c), ctype="text/csv; charset=utf-8", headers=[("Content-Disposition", 'attachment; filename="chekata-reviews.csv"')])
            n = q.get("page", ["1"])[0]
            return self.send(staff_page(c, q.get("f", ["open"])[0], int(n) if re.fullmatch(r"\d{1,6}", n) else 1, "Saved." if "saved" in q else ""))
        self.send(card("Not found", "<h1>Page not found</h1>"), 404)

    def post(self, c):
        n = self.headers.get("Content-Length", "")
        if not n.isdigit() or int(n) > 32000:
            self.close_connection = True
            return self.send(card("Error", "<h1>That is too long to send</h1>"), 413)
        v = parse_qs(self.rfile.read(int(n)).decode("utf-8", "replace"), max_num_fields=80)
        o = self.headers.get("Origin")
        if o and urlsplit(o).netloc != self.headers.get("Host"): return self.send(card("Error", "<h1>Please open the page again</h1>"), 403)
        p = urlsplit(self.path).path; g = lambda k, m=200: (v.get(k) or [""])[0].replace("\x00", "").strip()[:m]
        now = int(time.time())
        if p == "/": return self.review(c, v, g, now)
        if p == "/staff/login":
            c.execute("BEGIN IMMEDIATE")
            if hits(c, "login", LOGIN_WINDOW, self.ip()) >= LOGIN_TRIES: return self.send(login_page("Too many wrong passwords. Try again in 15 minutes."), 429)
            if not check_password(c, g("password")):
                c.execute("INSERT INTO hits VALUES('login',?,?)", (self.ip(), now))
                return self.send(login_page("Wrong password."), 401)
            s = secrets.token_urlsafe(32)
            c.execute("DELETE FROM sessions WHERE expires<?", (now,))
            c.execute("INSERT INTO sessions VALUES(?,?)", (hashlib.sha256(s.encode()).hexdigest(), now + SESSION))
            c.commit()
            return self.go("/staff", [self.cookie(s, SESSION)])
        if not p.startswith("/staff/"): return self.send(card("Not found", "<h1>Page not found</h1>"), 404)
        if not self.staff(c): return self.go("/staff")
        if p == "/staff/logout":
            c.execute("DELETE FROM sessions WHERE id=?", (self.sid(),)); c.commit()
            return self.go("/staff", [self.cookie("", 0)])
        if p == "/staff/handle":
            c.execute("UPDATE reviews SET handled_at=?, note=? WHERE id=? AND handled_at IS NULL", (now, g("note", 500), g("id"))); c.commit()
            return self.go("/staff?" + urlencode({"f": g("f"), "page": g("page")}))
        if p == "/staff/settings":
            url, new = g("google", 500), g("new")
            err = "Enter the full Google link, starting with https://" if url and not valid_url(url) else ""
            if new and not err:
                if len(new) < 10: err = "The new password needs at least 10 characters."
                elif not check_password(c, g("current")): err = "The current password is wrong."
            if err: return self.send(staff_page(c, "open", 1, err=err), 400)
            put(c, "google", url); c.commit()
            if new: set_password(new)
            return self.go("/staff?saved=1")
        self.send(card("Not found", "<h1>Page not found</h1>"), 404)

    def review(self, c, v, g, now):
        if g("website"): return self.go("/thanks")
        if g("rating") not in ("1", "2", "3", "4", "5"): return self.send(guest_form(v, "Tap a star to rate your visit."), 400)
        token = g("token", 60)
        if len(token) < 16: return self.send(guest_form({**v, "token": [""]}, "Please send that again."), 400)
        phone = g("phone", 20)
        if phone and not re.fullmatch(r"\+?[\d\s()-]{9,20}", phone): return self.send(guest_form(v, "Check the phone number, or leave it empty."), 400)
        c.execute("BEGIN IMMEDIATE")
        if c.execute("SELECT 1 FROM reviews WHERE token=?", (token,)).fetchone(): return self.go("/thanks")
        if hits(c, "review", 3600, self.ip()) >= PER_HOUR or hits(c, "review", 86400) >= PER_DAY:
            return self.send(guest_form(v, "Too many reviews just now. Please try again later."), 429)
        areas = ", ".join(a for a in AREAS if a in v.get("areas", []))
        dv = {k: int(g("d_" + k)) for k in ITEMS if g("d_" + k) in ("1", "2", "3", "4", "5")}
        c.execute("INSERT INTO reviews(at,rating,areas,comment,name,phone,token,details,menu_wish) VALUES(?,?,?,?,?,?,?,?,?)", (now, int(g("rating")), areas, g("comment", 2000), g("name", 80), phone, token, json.dumps(dv) if dv else "", g("menu_wish", 300)))
        c.execute("INSERT INTO hits VALUES('review',?,?)", (self.ip(), now))
        c.execute("DELETE FROM hits WHERE at<?", (now - 86400,))
        c.commit()
        self.go("/thanks")

if __name__ == "__main__":
    init()
    if sys.argv[1:] == ["set-password"]:
        pw = sys.stdin.readline().strip()
        if len(pw) < 10: sys.exit("The password needs at least 10 characters.")
        set_password(pw)
    elif sys.argv[1:] == ["has-password"]:
        with db() as c: sys.exit(0 if setting(c, "password") else 1)
    else:
        ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
