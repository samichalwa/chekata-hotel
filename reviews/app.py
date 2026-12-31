#!/usr/bin/env python3
"""The Chekata guest reviews. Standalone: Python standard library and SQLite only.
Runs on 127.0.0.1 behind Nginx. See install.sh."""
import csv, hashlib, hmac, html, io, json, os, re, secrets, sqlite3, subprocess, sys, threading, time, urllib.request
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
DB = os.environ.get("REVIEWS_DB", "/var/lib/chekata-reviews/reviews.db")
PORT = int(os.environ.get("REVIEWS_PORT", "8095"))
SECURE = os.environ.get("REVIEWS_INSECURE_COOKIE") != "1"
KEY = os.environ.get("REVIEWS_KEY", "")            # shared with the hotel app; signs guest links and alerts
ALERT_URL = os.environ.get("REVIEWS_ALERT_URL", "")
SITE = os.environ.get("REVIEWS_SITE", "https://reviews.thechekata.com")
MIN_SECONDS, FORM_HOURS = 3, 12    # a form sent faster than a person could, or left open too long, is refused
EAT = timezone(timedelta(hours=3))
AREAS = ["Room", "Restaurant & bar", "Movie room", "Conference", "Hotel in general"]
WORDS = ["", "Poor", "Fair", "Good", "Very good", "Excellent"]
# Detailed ratings, all optional. Ticking an area shows its items. key: (area, {item key: label}). Keep keys stable; they are stored.
DETAIL = {
    "room": ("Room", {"room_clean": "Clean room", "bed": "Bed & comfort", "bath": "Bath & hot water", "quiet": "Quietness", "room_staff": "Staff & service"}),
    "food": ("Restaurant & bar", {"menu": "Menu options", "taste": "Food quality", "drinks": "Drinks", "speed": "Waiting time", "food_staff": "Staff & service", "food_clean": "Cleanliness", "price": "Menu prices"}),
    "movie": ("Movie room", {"films": "Film choice", "screen": "Picture & sound", "seats": "Seating", "movie_staff": "Staff & service"}),
    "conf": ("Conference", {"hall": "Hall & seating", "equip": "Projector, sound", "catering": "Catering", "conf_staff": "Staff & service"}),
    "hotel": ("Hotel in general", {"location": "Location", "parking": "Parking", "security": "Security", "clean": "Cleanliness", "service": "Staff & service", "booking": "Check-in", "wifi": "Wi-Fi", "value": "Value for money"}),
}
ITEMS = {k: l for _, d in DETAIL.values() for k, l in d.items()}
AREA_OF = {k: h for h, d in DETAIL.values() for k in d}
PER_HOUR, PER_DAY = 10, 150        # guests on the hotel Wi-Fi share one address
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
        for col, kind in (("details", "TEXT NOT NULL DEFAULT ''"), ("menu_wish", "TEXT NOT NULL DEFAULT ''"), ("source", "TEXT NOT NULL DEFAULT ''"),
                          ("visit", "TEXT"), ("fake", "INTEGER NOT NULL DEFAULT 0"), ("alerted_at", "INTEGER")):
            if col not in have: c.execute(f"ALTER TABLE reviews ADD COLUMN {col} {kind}")
        if "write" not in {x["name"] for x in c.execute("PRAGMA table_info(sessions)")}: c.execute("ALTER TABLE sessions ADD COLUMN write INTEGER NOT NULL DEFAULT 1")
        if "download" not in {x["name"] for x in c.execute("PRAGMA table_info(sessions)")}: c.execute("ALTER TABLE sessions ADD COLUMN download INTEGER NOT NULL DEFAULT 1")
        c.execute("CREATE TABLE IF NOT EXISTS used(t TEXT PRIMARY KEY, at INTEGER NOT NULL)")
        if "alerted_at" not in have: c.execute("UPDATE reviews SET alerted_at=at")   # older reviews are not announced again
        c.execute("CREATE UNIQUE INDEX IF NOT EXISTS reviews_visit ON reviews(visit) WHERE visit IS NOT NULL")
        for k in ("form_key", "door"):
            if not setting(c, k): put(c, k, new_code() if k == "door" else secrets.token_hex(32))

def setting(c, k):
    r = c.execute("SELECT v FROM settings WHERE k=?", (k,)).fetchone()
    return r["v"] if r else ""

def put(c, k, v):
    c.execute("INSERT INTO settings VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (k, v))

def new_code(): return "".join(secrets.choice("abcdefghjkmnpqrstuvwxyz23456789") for _ in range(10))
def sign(key, text, n=64): return hmac.new(key.encode(), text.encode(), hashlib.sha256).hexdigest()[:n]
same = lambda a, b: hmac.compare_digest(a.encode(), b.encode())

def access(c, v):
    """Who may review: a guest with the link from their SMS, or someone who scanned the code at the hotel. (source, visit) or None."""
    get = lambda k: (v.get(k) or [""])[0][:60]
    m = re.fullmatch(r"([bcm]?\d{1,9})-([0-9a-f]{12})", get("g"))   # b, c: paid bill, m: movie ticket, none: stay
    if m and KEY and same(sign(KEY, "stay:" + m[1], 12), m[2]): return {"b": "Paid bill", "c": "Paid bill", "m": "Movie ticket"}.get(m[1][0], "Verified stay"), m[1]
    if get("h") and same(get("h"), setting(c, "door")): return "Code at the hotel", None
    return None

def new_token(c):
    t = f"{int(time.time())}.{secrets.token_urlsafe(12)}"
    return t + "." + sign(setting(c, "form_key"), t, 24)

def token_age(c, t):
    b, _, sig = t.rpartition(".")
    if not b or not same(sign(setting(c, "form_key"), b, 24), sig): return None
    return int(time.time()) - int(b.split(".")[0])

def alert_loop():
    """Tells the hotel app about each new review; keeps trying until it answers."""
    while True:
        try:
            c = db()
            try:
                for r in c.execute("SELECT * FROM reviews WHERE alerted_at IS NULL ORDER BY id LIMIT 20").fetchall():
                    d = details(r)
                    body = json.dumps({"id": r["id"], "rating": r["rating"], "source": r["source"] or "Not verified", "areas": r["areas"], "comment": r["comment"], "name": r["name"], "phone": r["phone"],
                                       "low": [f"{AREA_OF[k]}: {ITEMS[k]} {n}" for k, n in d.items() if n < 3], "menuWish": r["menu_wish"]}).encode()
                    urllib.request.urlopen(urllib.request.Request(ALERT_URL, body, {"Content-Type": "application/json", "X-Review-Key": sign(KEY, "alert")}), timeout=20).read()
                    c.execute("UPDATE reviews SET alerted_at=? WHERE id=?", (int(time.time()), r["id"])); c.commit()
            finally: c.close()
        except Exception as x: print("alert not sent, will retry:", type(x).__name__, x, file=sys.stderr, flush=True)
        wake.wait(60); wake.clear()

wake = threading.Event()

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

# The watermark sits over the page like in the hotel app, stays in view while scrolling and never blocks a tap. clip-path keeps it off the photo.
CSS = """.body,main{clip-path:inset(0)}.body::after,main::after{content:"";position:fixed;inset:0;z-index:1;pointer-events:none;background:url(/watermark.webp) center 55%/min(62vw,300px) auto no-repeat;opacity:.09}.body:not(:has(textarea)){position:relative}.body:not(:has(textarea))::after{position:absolute;background-position:center;background-size:auto min(94%,260px)}@media print{.body::after,main::after{display:none}}
*{box-sizing:border-box}html,body{margin:0;min-height:100%}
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
.g{margin-top:12px;border:1px solid #b9a481;border-radius:12px;background:#fff;padding:10px 12px}.g h2{font-size:14px;margin:0 0 2px;color:#3b2c1a}.g .it:last-child{border-bottom:0}
.it{display:flex;align-items:center;border:0;border-bottom:1px solid #eee5d6;margin:0;min-height:38px;position:relative}.it>span{flex:1;line-height:1.2;font-size:14px;color:#4a3a28}
.it div{display:flex;flex-direction:row-reverse;align-items:center}.it input{position:absolute;opacity:0;width:1px;height:1px}.it label{font-size:25px;line-height:1;color:#cdbfa8;cursor:pointer;padding:5px 3px}.it input:checked~label{color:#b07c1c}
.it input:focus-visible+label{outline:2px solid #3b2c1a;border-radius:6px}.it .x,.it input:checked~.x{font-size:13px;color:#6b5842;padding:8px 6px;order:9;visibility:hidden}.it:has(input:not([value=""]):checked) .x{visibility:visible}
@media(hover:hover){.it label:not(.x):hover,.it label:not(.x):hover~label:not(.x){color:#b07c1c}}"""
CSS += "".join(f"form:has(#a{i}:not(:checked)) .g-{k}{{display:none}}" for k, (h, _) in DETAIL.items() for i in [AREAS.index(h)])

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
.ver{color:#25642f}.unv{color:#8a1c12}@media(min-width:760px){.row form.fk{width:auto}}
.done{color:#25642f;font-size:14px}details{margin-top:20px}summary{cursor:pointer;font-weight:600}.set{max-width:520px}.ok{background:#e8f4e9;color:#1f5a29;border-radius:8px;padding:8px 12px;margin-bottom:12px}"""

def shell(title, body, extra=""):
    return f'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>{e(title)}</title><style>{CSS}{extra}</style></head><body>{body}</body></html>'

def card(title, body):
    return shell(title + " · The Chekata", f'<div class="card"><img class="logo" src="/logo.jpg" alt="The Chekata Hotel"><div class="body">{body}</div></div>')

def guest_form(c, v=None, err=""):
    v = v or {}
    g = lambda k: e((v.get(k) or [""])[0])
    token = g("token") or new_token(c)
    r = "".join(f'<input type="radio" name="rating" id="r{n}" value="{n}" required{" checked" if g("rating") == str(n) else ""}><label for="r{n}" title="{WORDS[n]}" aria-label="{n} of 5, {WORDS[n]}">★</label>' for n in range(5, 0, -1))
    ch = "".join(f'<input type="checkbox" name="areas" id="a{i}" value="{e(a)}"{" checked" if a in v.get("areas", []) else ""}><label for="a{i}">{e(a)}</label>' for i, a in enumerate(AREAS))
    def item(k, label):
        cur = g("d_" + k)
        st = "".join(f'<input type="radio" name="d_{k}" id="{k}{n}" value="{n}"{" checked" if cur == str(n) else ""}><label for="{k}{n}" aria-label="{n} of 5, {WORDS[n]}">★</label>' for n in range(5, 0, -1))
        return f'<fieldset class="it" aria-label="{e(label)}"><span>{e(label)}</span><div>{st}<input type="radio" name="d_{k}" id="{k}0" value=""><label class="x" for="{k}0" aria-label="Clear">✕</label></div></fieldset>'
    groups = "".join(f'<div class="g g-{k}"><h2>{e(h)}</h2>{"".join(item(a, b) for a, b in d.items())}' + (f'<label class="f" for="menu_wish">What should we add to the menu?</label><input id="menu_wish" type="text" name="menu_wish" maxlength="300" value="{g("menu_wish")}">' if k == "food" else "") + "</div>" for k, (h, d) in DETAIL.items())
    return card("Review", f'''<h1>How was your visit?</h1><p class="sub">Your review goes to the hotel's management.</p>
{f'<div class="err" role="alert">{e(err)}</div>' if err else ""}<form method="post" action="/">
<input type="hidden" name="token" value="{token}"><input type="hidden" name="g" value="{g("g")}"><input type="hidden" name="h" value="{g("h")}"><div class="hp" aria-hidden="true"><label>Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
<fieldset class="rate" aria-label="Rating">{r}</fieldset><div class="ends"><span>Poor</span><span>Excellent</span></div>
<fieldset><legend>What did you use?</legend><div class="chips">{ch}</div></fieldset>
{groups}
<label class="f" for="comment">Your comments</label><textarea id="comment" name="comment" maxlength="2000">{g("comment")}</textarea>
<label class="f" for="name">Name (optional)</label><input id="name" type="text" name="name" maxlength="80" autocomplete="name" value="{g("name")}">
<label class="f" for="phone">Phone (optional)</label><input id="phone" type="tel" name="phone" maxlength="20" autocomplete="tel" value="{g("phone")}">
<p class="hint">Only if you'd like us to call you about your visit.</p><button class="btn">Send review</button></form>''')

def closed():
    return card("Review", "<h1>Guest reviews</h1><p class='sub'>To leave a review, scan the review code on your receipt or at the hotel, or open the link in the message we sent you after your stay.</p>")

def qr_svg(c):
    return subprocess.run(["qrencode", "-t", "SVG", "-l", "M", "-s", "8", "-m", "2", "-o", "-", f"{SITE}/?h={setting(c, 'door')}"], capture_output=True, check=True, timeout=10).stdout

def poster():
    return shell("Review code · The Chekata", '<div class="card"><img class="logo" src="/logo.jpg" alt="The Chekata Hotel"><div class="body" style="text-align:center"><h1>How was your visit?</h1><p class="sub">Scan with your phone camera to leave a review.</p><img src="/staff/qr.svg" alt="Review code" style="width:230px;height:230px"></div></div>', ".body::after{display:none}.logo{height:345px}@media print{body{background:#fff;padding:0}.card{box-shadow:none;border:1px solid #b9a481;break-inside:avoid}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}")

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
    for r in c.execute("SELECT details FROM reviews WHERE details<>'' AND fake=0"):
        for k, n in details(r).items(): t.setdefault(k, []).append(n)
    if not t: return ""
    line = lambda k, l: f'<p{" class=bad" if sum(t[k]) / len(t[k]) < 3 else ""}><span>{e(l)}</span><b>{sum(t[k]) / len(t[k]):.1f}</b><small>({len(t[k])})</small></p>'
    body = "".join(f'<section><h2>{e(h)}</h2>{"".join(line(k, l) for k, l in d.items() if k in t)}</section>' for h, d in DETAIL.values() if any(k in t for k in d))
    return f'<details class="avg" open><summary>Detailed ratings: average and number of guests</summary><div>{body}</div></details>'

FILTERS = {"open": ("To handle", "fake=0 AND handled_at IS NULL"), "low": ("3 stars or less", "fake=0 AND rating<=3"), "all": ("All", "fake=0"), "fake": ("Fake", "fake=1")}

def staff_page(c, f, page, msg="", err="", write=True, download=False):
    f = f if f in FILTERS else "open"
    where = FILTERS[f][1]
    s = c.execute("SELECT count(*) n, avg(rating) a, sum(handled_at IS NULL) o FROM reviews WHERE fake=0").fetchone()
    m = c.execute("SELECT count(*) n, avg(rating) a FROM reviews WHERE fake=0 AND at>?", (int(time.time()) - 30 * 86400,)).fetchone()
    avg = lambda x: f"{x:.1f}" if x else "–"
    total = c.execute(f"SELECT count(*) FROM reviews WHERE {where}").fetchone()[0]
    page = min(max(page, 1), max(1, -(-total // PAGE)))
    rows = ""
    for r in c.execute(f"SELECT * FROM reviews WHERE {where} ORDER BY at DESC, id DESC LIMIT {PAGE} OFFSET ?", ((page - 1) * PAGE,)):
        back = f'<input type="hidden" name="id" value="{r["id"]}"><input type="hidden" name="f" value="{f}"><input type="hidden" name="page" value="{page}">'
        mark = f'<form class="fk" method="post" action="/staff/fake">{back}<button class="sm" name="fake" value="{0 if r["fake"] else 1}">{"Not fake" if r["fake"] else "Fake"}</button></form>'
        if r["fake"]: act = ""
        elif r["handled_at"]:
            act = f'<p class="done">Handled {when(r["handled_at"])}{": " + e(r["note"]) if r["note"] else ""}</p>'
        else:
            act = f'<form method="post" action="/staff/handle">{back}<input type="text" name="note" maxlength="500" placeholder="Note (optional)" aria-label="Note"><button class="sm">Mark handled</button></form>'
        dv = details(r)
        det = f'<div class="det">{"".join(f"<span{" class=bad" if dv[k] < 3 else ""}>{e(l)} {dv[k]}</span>" for k, l in ITEMS.items() if k in dv)}</div>' if dv else ""
        if not write:
            mark = ""
            if not r["handled_at"]: act = ""
        rows += f'<div class="row"><div class="top">{stars(r["rating"])}<b>{e(r["name"]) or "No name"}</b>{f"<span>{e(r["phone"])}</span>" if r["phone"] else ""}<span>{e(r["areas"])}</span><span class="{"ver" if r["source"] else "unv"}">{e(r["source"]) or "Not verified"}</span><span>{when(r["at"])}</span></div>{det}{f"<p class=c>{e(r["comment"])}</p>" if r["comment"] else ""}{f"<p class=c><b>Add to the menu:</b> {e(r["menu_wish"])}</p>" if r["menu_wish"] else ""}{act}{mark}</div>'
    tabs = "".join(f'<a href="/staff?f={k}"{" class=on aria-current=page" if k == f else ""}>{v[0]}</a>' for k, v in FILTERS.items())
    pg = (f'<a href="/staff?f={f}&amp;page={page-1}">Newer</a>' if page > 1 else "") + (f'<a href="/staff?f={f}&amp;page={page+1}">Older</a>' if page * PAGE < total else "")
    tools = f'''<details class="set"><summary>Review code for the hotel</summary><p>Guests scan this to leave a review. Print it for tables, rooms and reception.</p><p><a class="sm" style="text-decoration:none" href="/staff/poster" target="_blank">Open to print</a></p>
<form method="post" action="/staff/new-code"><p class="hint">If fake reviews start coming in, make a new code. The printed ones stop working at once.</p><label style="font-weight:400"><input type="checkbox" name="sure" value="1" required> Replace the printed codes</label> <button class="sm">Make a new code</button></form></details>
<details class="set"><summary>Settings</summary><form method="post" action="/staff/settings"><label class="f" for="g">Google review link</label><input id="g" type="url" name="google" value="{e(setting(c, "google"))}" placeholder="https://"><p class="hint">Shown to every guest after they send a review. Leave empty to hide it.</p>
<label class="f" for="n">New password</label><input id="n" type="password" name="new" minlength="10" autocomplete="new-password"><p class="hint">At least 10 characters. Leave empty to keep the current one. Changing it signs everyone out.</p>
<label class="f" for="o">Current password</label><input id="o" type="password" name="current" autocomplete="current-password"><p class="hint">Needed only to change the password.</p><button class="btn">Save</button></form></details>'''
    return shell("Guest reviews · The Chekata", f'''<header><b>Guest reviews</b><a style="color:#fff;font-size:14px" href="https://hms.thechekata.com">Back to CHAIMS</a><form method="post" action="/staff/logout"><button>Sign out</button></form></header><main>
{f'<div class="ok" role="status">{e(msg)}</div>' if msg else ""}{f'<div class="err" role="alert">{e(err)}</div>' if err else ""}
<div class="sum"><span><b>{avg(s["a"])}</b> average, {s["n"]} reviews</span><span><b>{avg(m["a"])}</b> last 30 days, {m["n"]} reviews</span><span><b>{s["o"] or 0}</b> to handle</span></div>{averages(c)}
<nav>{tabs}{'<a class="r" href="/staff/reviews.csv">Download CSV</a>' if download else ""}</nav>{rows or "<p>No reviews here.</p>"}{f"<nav>{pg}</nav>" if pg else ""}
{tools if write else ''}</main>''', STAFF_CSS)

def export(c):
    """Every review, for the hotel app's Excel download."""
    return json.dumps([{"at": r["at"], "rating": r["rating"], "areas": r["areas"], "comment": r["comment"], "name": r["name"], "phone": r["phone"], "handledAt": r["handled_at"], "note": r["note"], "menuWish": r["menu_wish"],
                        "source": r["source"] or "Not verified", "fake": bool(r["fake"]), "details": {f"{AREA_OF[k]}: {ITEMS[k]}": n for k, n in details(r).items()}} for r in c.execute("SELECT * FROM reviews ORDER BY at DESC, id DESC")])

def to_csv(c):
    safe = lambda s: "'" + s if s and s[0] in "=+-@\t\r" else s
    out = io.StringIO(); w = csv.writer(out)
    w.writerow(["Date", "Rating", "Used", "Comments", "Name", "Phone", "Handled", "Note", "Add to the menu", "Source", "Fake", *(f"{AREA_OF[k]}: {l}" for k, l in ITEMS.items())])
    for r in c.execute("SELECT * FROM reviews ORDER BY at DESC"):
        dv = details(r)
        w.writerow([when(r["at"]), r["rating"], r["areas"], safe(r["comment"]), safe(r["name"]), safe(r["phone"]), when(r["handled_at"]) if r["handled_at"] else "", safe(r["note"]), safe(r["menu_wish"]), r["source"] or "Not verified", "Yes" if r["fake"] else "", *(dv.get(k, "") for k in ITEMS)])
    return "\ufeff" + out.getvalue()

class H(BaseHTTPRequestHandler):
    server_version, sys_version, timeout = "reviews", "", 20
    def log_message(self, *a): pass
    def ip(self): return self.headers.get("X-Real-IP") or self.client_address[0]
    def send(self, body, code=200, ctype="text/html; charset=utf-8", headers=()):
        b = body.encode() if isinstance(body, str) else body
        self.send_response(code)
        for k, v in [("Content-Type", ctype), ("Content-Length", str(len(b))), ("X-Content-Type-Options", "nosniff"), ("X-Frame-Options", "DENY"), ("Referrer-Policy", "same-origin"),
                     ("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"), *headers] + ([("Strict-Transport-Security", "max-age=31536000")] if SECURE else []):
            self.send_header(k, v)
        if not any(k == "Cache-Control" for k, _ in headers): self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD": self.wfile.write(b)
    def go(self, to, headers=()): self.send("", 303, headers=[("Location", to), *headers])
    def sid(self):
        m = re.search(r"(?:^|;\s*)rs=([\w-]+)", self.headers.get("Cookie", ""))
        return hashlib.sha256(m[1].encode()).hexdigest() if m else ""
    def staff(self, c):
        x = c.execute("SELECT write, download FROM sessions WHERE id=? AND expires>?", (self.sid(), int(time.time()))).fetchone()
        self.write, self.download = bool(x and x["write"]), bool(x and x["download"])
        return bool(x)
    def start(self, c, write, age=SESSION, download=1):
        s, now = secrets.token_urlsafe(32), int(time.time())
        c.execute("DELETE FROM sessions WHERE expires<?", (now,))
        c.execute("INSERT INTO sessions(id,expires,write,download) VALUES(?,?,?,?)", (hashlib.sha256(s.encode()).hexdigest(), now + age, write, download))
        c.commit()
        return self.cookie(s, age)
    def enter(self, c, t):
        """Staff arriving from the hotel app with a signed link: works once, within a minute."""
        m, now = re.fullmatch(r"((\d{10})\.([0-3])\.[0-9a-f]{18})\.([0-9a-f]{40})", t), int(time.time())
        if not m or not KEY or not same(sign(KEY, "staff:" + m[1], 40), m[4]) or not now <= int(m[2]) <= now + 120: return self.go("/staff")
        c.execute("DELETE FROM used WHERE at<?", (now - 3600,))
        if not c.execute("INSERT OR IGNORE INTO used VALUES(?,?)", (m[1], now)).rowcount: return self.go("/staff")
        # A page, not a redirect: the strict cookie is only sent once this site itself opens the next page.
        self.send(shell("Guest reviews", '<meta http-equiv="refresh" content="0;url=/staff"><p style="text-align:center;color:#fff">Opening… <a style="color:#fff" href="/staff">Continue</a></p>'), headers=[self.start(c, int(m[3]) & 1, 3600, int(m[3]) >> 1)])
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
        if p == "/":
            who = access(c, q)
            if not who: return self.send(closed())
            if who[1] and c.execute("SELECT 1 FROM reviews WHERE visit=?", (who[1],)).fetchone(): return self.send(card("Review", "<h1>Thank you</h1><p class='sub'>We already have your review for this visit.</p>"))
            return self.send(guest_form(c, {k: q[k] for k in ("g", "h") if k in q}))
        if p == "/thanks": return self.send(thanks(setting(c, "google")))
        if p == "/health": return self.send("ok", ctype="text/plain")
        if p in ("/favicon.ico", "/robots.txt"): return self.send("User-agent: *\nDisallow: /\n" if p == "/robots.txt" else "", 200 if p == "/robots.txt" else 204, "text/plain")
        if p in ("/logo.jpg", "/watermark.webp"):
            with open(os.path.join(HERE, p[1:]), "rb") as f: return self.send(f.read(), ctype="image/jpeg" if p == "/logo.jpg" else "image/webp", headers=[("Cache-Control", "public, max-age=86400")])
        if p == "/staff/enter": return self.enter(c, q.get("t", [""])[0])
        if p == "/staff/export":   # the hotel app only, with a signed address that lasts a minute
            m, now = re.fullmatch(r"(\d{10})\.([0-9a-f]{40})", q.get("t", [""])[0]), int(time.time())
            if not m or not KEY or not same(sign(KEY, "export:" + m[1], 40), m[2]) or not now <= int(m[1]) <= now + 120: return self.send("Forbidden", 403, "text/plain")
            return self.send(export(c), ctype="application/json")
        if p in ("/staff/poster", "/staff/qr.svg"):
            if not self.staff(c): return self.go("/staff")
            return self.send(poster()) if p.endswith("poster") else self.send(qr_svg(c), ctype="image/svg+xml")
        if p in ("/staff", "/staff/reviews.csv"):
            if not self.staff(c): return self.send(login_page()) if p == "/staff" else self.go("/staff")
            if p.endswith("csv") and not self.download: return self.send(staff_page(c, "open", 1, err="You can view reviews but not download them.", write=self.write), 403)
            if p.endswith("csv"): return self.send(to_csv(c), ctype="text/csv; charset=utf-8", headers=[("Content-Disposition", 'attachment; filename="chekata-reviews.csv"')])
            n = q.get("page", ["1"])[0]
            return self.send(staff_page(c, q.get("f", ["open"])[0], int(n) if re.fullmatch(r"\d{1,6}", n) else 1, "Saved." if "saved" in q else "", write=self.write, download=self.download))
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
            return self.go("/staff", [self.start(c, 1)])
        if not p.startswith("/staff/"): return self.send(card("Not found", "<h1>Page not found</h1>"), 404)
        if not self.staff(c): return self.go("/staff")
        if p == "/staff/logout":
            c.execute("DELETE FROM sessions WHERE id=?", (self.sid(),)); c.commit()
            return self.go("/staff", [self.cookie("", 0)])
        if not self.write: return self.send(staff_page(c, "open", 1, err="You can view reviews but not change them.", write=False, download=self.download), 403)
        if p == "/staff/handle":
            c.execute("UPDATE reviews SET handled_at=?, note=? WHERE id=? AND handled_at IS NULL", (now, g("note", 500), g("id"))); c.commit()
            return self.go("/staff?" + urlencode({"f": g("f"), "page": g("page")}))
        if p == "/staff/fake":
            c.execute("UPDATE reviews SET fake=? WHERE id=?", (1 if g("fake") == "1" else 0, g("id"))); c.commit()
            return self.go("/staff?" + urlencode({"f": g("f"), "page": g("page")}))
        if p == "/staff/new-code":
            if g("sure") == "1": put(c, "door", new_code()); c.commit()
            return self.go("/staff?saved=1")
        if p == "/staff/settings":
            url, new = g("google", 500), g("new")
            err = "Enter the full Google link, starting with https://" if url and not valid_url(url) else ""
            if new and not err:
                if len(new) < 10: err = "The new password needs at least 10 characters."
                elif not check_password(c, g("current")): err = "The current password is wrong."
            if err: return self.send(staff_page(c, "open", 1, err=err, download=self.download), 400)
            put(c, "google", url); c.commit()
            if new: set_password(new)
            return self.go("/staff?saved=1")
        self.send(card("Not found", "<h1>Page not found</h1>"), 404)

    def review(self, c, v, g, now):
        if g("website"): return self.go("/thanks")
        who = access(c, v)
        if not who: return self.send(closed(), 403)
        if g("rating") not in ("1", "2", "3", "4", "5"): return self.send(guest_form(c, v, "Tap a star to rate your visit."), 400)
        token = g("token", 90)
        age = token_age(c, token)
        if age is None or age < MIN_SECONDS or age > FORM_HOURS * 3600: return self.send(guest_form(c, {**v, "token": [""]}, "Please send that again."), 400)
        phone = g("phone", 20)
        if phone and not re.fullmatch(r"\+?[\d\s()-]{9,20}", phone): return self.send(guest_form(c, v, "Check the phone number, or leave it empty."), 400)
        c.execute("BEGIN IMMEDIATE")
        if c.execute("SELECT 1 FROM reviews WHERE token=?", (token,)).fetchone(): return self.go("/thanks")
        if who[1] and c.execute("SELECT 1 FROM reviews WHERE visit=?", (who[1],)).fetchone(): return self.go("/thanks")
        # One code review per phone or computer in 12 hours.
        if not who[1] and re.search(r"(?:^|;\s*)rv=1", self.headers.get("Cookie", "")): return self.send(card("Review", "<h1>Thank you</h1><p class='sub'>We already have a review from this phone today.</p>"), 429)
        if hits(c, "review", 3600, self.ip()) >= PER_HOUR or hits(c, "review", 86400) >= PER_DAY:
            return self.send(guest_form(c, v, "Too many reviews just now. Please try again later."), 429)
        areas = ", ".join(a for a in AREAS if a in v.get("areas", []))
        dv = {k: int(g("d_" + k)) for k in ITEMS if AREA_OF[k] in v.get("areas", []) and g("d_" + k) in ("1", "2", "3", "4", "5")}
        c.execute("INSERT INTO reviews(at,rating,areas,comment,name,phone,token,details,menu_wish,source,visit) VALUES(?,?,?,?,?,?,?,?,?,?,?)", (now, int(g("rating")), areas, g("comment", 2000), g("name", 80), phone, token, json.dumps(dv) if dv else "", g("menu_wish", 300) if "Restaurant & bar" in areas else "", *who))
        c.execute("INSERT INTO hits VALUES('review',?,?)", (self.ip(), now))
        c.execute("DELETE FROM hits WHERE at<?", (now - 86400,))
        c.commit(); wake.set()
        self.go("/thanks", [("Set-Cookie", "rv=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200" + ("; Secure" if SECURE else ""))])

if __name__ == "__main__":
    init()
    if sys.argv[1:] == ["set-password"]:
        pw = sys.stdin.readline().strip()
        if len(pw) < 10: sys.exit("The password needs at least 10 characters.")
        set_password(pw)
    elif sys.argv[1:] == ["has-password"]:
        with db() as c: sys.exit(0 if setting(c, "password") else 1)
    else:
        if KEY and ALERT_URL: threading.Thread(target=alert_loop, daemon=True).start()
        ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
