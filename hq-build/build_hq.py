#!/usr/bin/env python3
"""Huso HQ on its own web address, hq.husohost.co.uk. Works on a copy of the website's files. Never uploads anything.

  python3 build_hq.py new-site --repo REPO     step 1: makes REPO/hq-site from REPO/app/status and adds the two rules the main site needs
  python3 build_hq.py old-page --repo REPO     step 2: turns REPO/app/status into the "HQ has moved" page (only after the new one works)
  python3 build_hq.py build --repo REPO --out FOLDER    only makes the folder
  python3 build_hq.py check --site FOLDER      run before every upload of hq-site

After step 2, hq-site is where HQ is edited. "build" then refuses, because app/status no longer holds HQ.
Every change to a file is an exact line that must be there the right number of times. If HQ has changed there, it stops and says so.
"""
import argparse, base64, json, os, re, shutil, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
HOST = "hq.husohost.co.uk"
SITE = "https://" + HOST
LISTS = "https://app.bushbysmarthomes.co.uk/app/"                # where Studio reads the same file: one file, so it can't go stale
REVIEW = "https://bushbysmarthomes.github.io/app/status/update-review.json"   # the same file; its copy on our domain is behind HQ's lock
VERSION, STAMP = "2.39", "20270101v239"
CODE = ["gate.js", "europe.js", "hubs.js", "dash.js", "history.js", "devices.js", "ask.js", "smap.js", "alerts.js", "status.js"]
ICONS = ["hq-light-icon-192.png", "hq-bold-apple-touch-icon.png", "hq-bold-icon-192.png", "hq-bold-icon-512.png", "hq-bold-icon-maskable-512.png"]
FONTS = ["nunito-sans-latin-wght.woff2", "OFL-nunito-sans.txt"]
KEEP_OLD = {"hub-files.json", "update-review.json"}               # stay at the old address: Studio, the update review job and HQ read them


class Stop(Exception):
    pass


def rd(p):
    with open(p, encoding="utf-8", newline="") as f:
        return f.read()


def wr(p, t):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8", newline="") as f:
        f.write(t)


def swap(name, t, pairs):
    for old, new, n in pairs:
        got = t.count(old)
        if got != n:
            raise Stop(f"{name}: expected {n} of this line, found {got}. HQ has changed here, so look before going on:\n    {old[:160]}")
        t = t.replace(old, new)
    return t


def csp(ancestors):
    homes = " ".join(f"{s}://*.{d}" for d in ("husohost.co.uk", "husohome.co.uk", "bushbysmarthomes.co.uk", "ts.net") for s in ("https", "wss"))
    return ("default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; "
            f"connect-src 'self' https://healthchecks.io {REVIEW} {homes}; "
            "worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'" + ("; frame-ancestors 'none'" if ancestors else ""))


HEADERS = f"""# Huso HQ, {HOST}. Only HQ's own files are here. No customer app page and no file from a hub may ever be added.
/*
  Content-Security-Policy: {csp(True)}
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Strict-Transport-Security: max-age=31536000
  Referrer-Policy: no-referrer
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin
  X-Robots-Tag: noindex
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), midi=()
  ! Access-Control-Allow-Origin
"""

NOT_FOUND = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Huso HQ</title></head>
<body><h1>Nothing at this address</h1><p><a href="/">Open Huso HQ</a></p></body></html>
"""


LIVE = r'''  // 30 Dec 2026: everything HQ reads or does goes over the hub's live connection (websocket), as its charts already did. A hub takes that
  // from any address with a good sign-in, so no hub needs a new allowed address or a restart when HQ moves. Only the repair wizard still
  // uses plain web requests (Home Assistant has nothing else for it).
  function live(home, ask) {
    return auth(home).then(function (a) {
      return new Promise(function (ok, no) {
        var conn = null, over = false;
        var end = function (f, v) { if (over) return; over = true; clearTimeout(t); if (conn) try { conn.close(); } catch (e) { /* ignore */ } f(v); };
        var t = setTimeout(function () { end(no, new Error("no answer in 25 s")); }, 25000);
        window.HAWS.createConnection({ auth: a, setupRetry: 0 }).then(function (c) {
          if (over) { c.close(); return; }
          conn = c;
          ask(c, function (v) { end(ok, v); }, function (e) { end(no, new Error("the hub said: " + ((e && e.message) || "no"))); });
        }, function (e) {
          if (e === window.HAWS.ERR_INVALID_AUTH) { put(home, "tokens", null); end(no, new Error("signed out")); return; }
          end(no, new Error("no connection to " + a.data.hassUrl.replace(/^https:\/\//, "")));
        });
      });
    });
  }
  function render(home, tpl) {
    return live(home, function (c, ok, no) {
      c.subscribeMessage(function (m) {
        if (m && m.error) { if (m.level !== "WARNING") no({ message: m.error }); return; }
        var r = m && m.result; ok(typeof r === "string" ? r : JSON.stringify(r));
      }, { type: "render_template", template: tpl, report_errors: true }).then(null, no);
    });
  }
  function act(home, domain, service, data) {
    return live(home, function (c, ok, no) { c.sendMessagePromise({ type: "call_service", domain: domain, service: service, service_data: data }).then(ok, no); });
  }

  // Can the hub itself be reached from here?'''
HIST_OLD = r'''    return rest(home, "GET", "/api/history/period/" + encodeURIComponent(startISO) + "?filter_entity_id=" + encodeURIComponent(ids.join(",")) + "&end_time=" + encodeURIComponent(new Date().toISOString()) + "&minimal_response&no_attributes");  // without end_time the hub returns only one day'''
HIST = r'''    return live(home, function (c, ok, no) {
      c.sendMessagePromise({ type: "history/history_during_period", start_time: startISO, end_time: new Date().toISOString(), entity_ids: ids, minimal_response: true, no_attributes: true }).then(ok, no);
    }).then(function (r) {
      return Object.keys(r || {}).map(function (id) {
        return r[id].map(function (x) { return { entity_id: id, state: x.s, last_changed: new Date((x.lc || x.lu) * 1000).toISOString() }; });
      });
    });'''


def edits(st):
    """Exact changes, file by file. st: the text of each file as it is now."""
    old_csp = re.search(r'http-equiv="Content-Security-Policy" content="([^"]*)"', st["index.html"]).group(1)
    live = re.search(r'var APP_VERSION = "([\d.]+)";', st["status.js"]).group(1)
    if tuple(map(int, live.split("."))) >= tuple(map(int, VERSION.split("."))):
        raise Stop(f"HQ is already {live}. Give VERSION and STAMP in this file the next number (never reuse one).")
    e = {
        "index.html": [(old_csp, csp(False), 1), ('"../icons/', '"/icons/', 3), ('"../fonts/', '"/fonts/', 1), ('src="../haws.umd.js"', 'src="/haws.umd.js"', 1),
                       ("and this site in its allowed app addresses.", f"and {SITE} in its allowed app addresses.", 1)],
        "gate.js": [('var HOME = "app.husohost.co.uk", NEW = "https://" + HOME + "/app/status/";', f'var HOME = "{HOST}", NEW = "https://" + HOME + "/";', 1),
                    ("if (location.hostname !== HOME && !LOCAL && !DEMO) {", "if (location.hostname !== HOME && !LOCAL) {", 1),
                    ("an odd spelling of the address, such as app%2Fstatus, gets past Cloudflare's lock: go to the real one", "HQ has one page: any other address here goes to it", 1),
                    ('location.pathname !== "/app/status/"', 'location.pathname !== "/"', 1),
                    ('fetch("/app/status/update-review.json?gate="', 'fetch("/gate.json?gate="', 1),
                    ('location.replace("/app/status/?fresh="', 'location.replace("/?fresh="', 1), ('"../icons/', '"/icons/', 1)],
        "alerts.js": [('getRegistration("/app/status/")', 'getRegistration("/")', 2), ('register("sw.js", { scope: "/app/status/" })', 'register("/sw.js", { scope: "/" })', 1)],
        "sw.js": [('.pathname === "/app/status/"', '.pathname === "/"', 1), ('openWindow("/app/status/")', 'openWindow("/")', 1), ('"../icons/', '"/icons/', 2)],
        "status.css": [('url("../fonts/', 'url("/fonts/', 1)],
        "hubs.js": [("  // Can the hub itself be reached from here?", LIVE, 1),
                    (HIST_OLD, HIST, 1),
                    ('return rest(home, "GET", "/api/").then(', 'return live(home, function (c, ok) { ok(true); }).then(', 1),
                    ("Asks Home Assistant's own API, with the sign-in.", "Opens its live connection, with the sign-in.", 1),
                    ('rest(home, "POST", "/api/template", { template: READ_TEMPLATE }, true)', "render(home, READ_TEMPLATE)", 1),
                    ('rest(home, "POST", "/api/template", { template: tpl }, true)', "render(home, tpl)", 1),
                    ("""rest(home, "POST", "/api/template", { template: "{{ {'list': state_attr('sensor.huso_locked_out', 'list')} | to_json }}" }, true)""", """render(home, "{{ {'list': state_attr('sensor.huso_locked_out', 'list')} | to_json }}")""", 1),
                    ('rest(home, "POST", "/api/services/input_text/set_value", ', 'act(home, "input_text", "set_value", ', 1),
                    ('rest(home, "POST", "/api/services/zha/permit", ', 'act(home, "zha", "permit", ', 1),
                    ('rest(home, "POST", "/api/services/script/turn_on", ', 'act(home, "script", "turn_on", ', 5)],
        "status.js": [
            (f'var APP_VERSION = "{live}";', f'var APP_VERSION = "{VERSION}";\n'
             "  // HQ has its own address (30 Dec 2026). These two lists stay where Studio and the update review job keep them, so there is only one of each.\n"
             f'  var HUB_FILES = "{LISTS}status/hub-files.json", REVIEW = "{REVIEW}", listGone = {{}};', 1),
            ("the rules and the list are in app/status/VERSIONS.md", "the rules and the list are in hq-site/VERSIONS.md", 1),
            ('''    return fetch("hub-files.json", { cache: "no-cache" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j && j.status && j.updates) state.hubFiles = j; })
      .catch(function () {});''',
             '''    return fetch(HUB_FILES, { cache: "no-cache", credentials: "omit" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (!j || !j.status || !j.updates) throw 0; state.hubFiles = j; listGone.files = false; })
      .catch(function () { listGone.files = true; });''', 1),
            ('''    return fetch("update-review.json", { cache: "no-cache" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j && Array.isArray(j.items)) state.review = j; })
      .catch(function () {});''',
             '''    return fetch(REVIEW, { cache: "no-cache", credentials: "omit" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (!j || !Array.isArray(j.items)) throw 0; state.review = j; listGone.review = false; })
      .catch(function () { listGone.review = true; });''', 1),
            ('    $("notice").hidden = !notes.length;',
             '''    // The lists are on another address now, so say when one can't be read instead of quietly showing every home as up to date
    if (!DEMO && listGone.files) notes.push("Can't read the list of newest Huso files, so HQ can't tell which homes are behind.");
    if (!DEMO && listGone.review) notes.push("Can't read the update review, so updates may show as not reviewed.");
    $("notice").hidden = !notes.length;''', 1)],
    }
    if "appstages.js" in st:    # Huso app stages (built 23 Dec, not live): it reads the app's own list, which stays with the app
        e["appstages.js"] = [('get("../releases.json", 8000)', f'get("{LISTS}releases.json", 8000)', 1), ("Reads ../releases.json", f"Reads {LISTS}releases.json", 1)]
    return e


def versions(t):
    t = swap("VERSIONS.md", t, [("3. Set it in status.js (APP_VERSION) and add a line below in the same commit. Never reuse a number.",
                                 "3. Set it in hq-site/status.js (APP_VERSION) and add a line below in the same commit. Never reuse a number.", 1),
                                ("reloads itself onto it.\n", "reloads itself onto it.\n"
                                 f"5. HQ lives in hq-site/ since 2.37 and is served only at {HOST}, by its own Cloudflare Pages project. Nothing else goes in that folder: no customer\n"
                                 "   app page, no hub file, no script from anywhere else. Run hq-build/build_hq.py check --site hq-site before every upload.\n"
                                 "6. app/status/ is the old address. It keeps the \"HQ has moved\" page, hub-files.json and update-review.json. Keep changing those two lists there: Studio\n"
                                 "   and HQ both read them from there. Never copy them into hq-site.\n", 1)])
    return t.rstrip("\n") + (f"\n| {VERSION} | not live yet | HQ has its own address, {HOST}, with nothing else on it, so code from a home's hub can't read what HQ saves. Says when it can't read "
                             "the list of newest files or the update review. The old address clears what HQ saved there and links to the new one |\n")


def build(repo, out):
    src, app = os.path.join(repo, "app", "status"), os.path.join(repo, "app")
    if not os.path.isfile(os.path.join(src, "status.js")):
        raise Stop("app/status doesn't hold HQ any more. Edit hq-site itself, then run: build_hq.py check --site hq-site")
    names = CODE + ["index.html", "status.css", "sw.js", "manifest.webmanifest", "VERSIONS.md"] + (["appstages.js"] if os.path.isfile(os.path.join(src, "appstages.js")) else [])
    extra = set(os.listdir(src)) - set(names) - KEEP_OLD
    if extra:
        raise Stop("app/status has files this script doesn't know: " + ", ".join(sorted(extra)) + ". Add them to CODE, or take them out.")
    st = {n: rd(os.path.join(src, n)) for n in names}
    changed = edits(st)
    done = {n: swap(n, t, changed.get(n, [])) for n, t in st.items()}
    # An alert can arrive when the sign-in has run out, and then Cloudflare's lock would refuse the picture. So it travels inside the alert code
    with open(os.path.join(app, "icons", "hq-bold-icon-192.png"), "rb") as f:
        pic = "data:image/png;base64," + base64.b64encode(f.read()).decode()
    done["sw.js"] = swap("sw.js", done["sw.js"], [('icon: "/icons/hq-bold-icon-192.png", badge: "/icons/hq-bold-icon-192.png"', "icon: PIC, badge: PIC", 1),
                                                 ('self.addEventListener("install"', f'/* HQ\'s picture is kept in here, because the lock would refuse it once the sign-in has run out */\nvar PIC = "{pic}";\nself.addEventListener("install"', 1)])
    m = json.loads(done["manifest.webmanifest"])
    m.update({"id": "/", "start_url": "/", "scope": "/"})
    for i in m["icons"]:
        i["src"] = i["src"].replace("../icons/", "/icons/")
    done["manifest.webmanifest"] = json.dumps(m, indent=2, ensure_ascii=False) + "\n"
    done["VERSIONS.md"] = versions(st["VERSIONS.md"])
    for n in list(changed) + ["manifest.webmanifest"]:             # the ?v= number is what makes a phone load the new file
        if n in ("index.html", "sw.js"):
            continue
        done["index.html"], k = re.subn(r'(["/])' + re.escape(n) + r'\?v=[0-9a-z]+"', lambda x: f'{x.group(1)}{n}?v={STAMP}"', done["index.html"])
        if k != 1:
            raise Stop(f"index.html: couldn't find {n}?v=")
    tmp = tempfile.mkdtemp(prefix="hq-site-", dir=os.path.dirname(os.path.abspath(out)))
    try:
        for n, t in done.items():
            wr(os.path.join(tmp, n), t)
        wr(os.path.join(tmp, "_headers"), HEADERS)
        wr(os.path.join(tmp, "404.html"), NOT_FOUND)
        wr(os.path.join(tmp, "gate.json"), '{"hq":true}\n')
        wr(os.path.join(tmp, "robots.txt"), "User-agent: *\nDisallow: /\n")
        for sub, files in (("icons", ICONS), ("fonts", FONTS)):
            os.makedirs(os.path.join(tmp, sub))
            for f in files:
                shutil.copyfile(os.path.join(app, sub, f), os.path.join(tmp, sub, f))
        shutil.copyfile(os.path.join(app, "haws.umd.js"), os.path.join(tmp, "haws.umd.js"))
        bad = check(tmp)
        if bad:
            raise Stop("the new folder didn't pass its own check:\n  " + "\n  ".join(bad))
        if os.path.exists(out):
            shutil.rmtree(out)
        os.rename(tmp, out)
        os.chmod(out, 0o755)
    finally:
        if os.path.isdir(tmp):
            shutil.rmtree(tmp)
    return out


def check(site):
    bad, have = [], set()
    for d, _, fs in os.walk(site):
        for f in fs:
            have.add(os.path.relpath(os.path.join(d, f), site).replace(os.sep, "/"))
    allowed = set(CODE) | {"appstages.js", "index.html", "status.css", "sw.js", "manifest.webmanifest", "VERSIONS.md", "_headers", "404.html", "gate.json", "robots.txt", "haws.umd.js"}
    allowed |= {"icons/" + i for i in ICONS} | {"fonts/" + i for i in FONTS}
    bad += [f"{f}: not one of HQ's own files" for f in sorted(have - allowed)]
    bad += [f"{f}: missing" for f in sorted(allowed - have - {"appstages.js"})]
    if bad:
        return bad
    T = {f: rd(os.path.join(site, f)) for f in have if f.endswith((".js", ".html", ".css", ".webmanifest", ".json", ".md")) or f == "_headers"}
    page = T["index.html"]
    for f, t in T.items():
        if f == "VERSIONS.md":
            continue
        if re.search(r"""["'(]\.\./""", t):
            bad.append(f + ": points outside HQ's folder (../)")
        for m in re.findall(r"""["'(]/?app/[^"')]*""", t):
            bad.append(f"{f}: still points at the app's folder: {m[:60]}")
        if f.endswith(".js") and f != "haws.umd.js" and re.search(r"\bimport\s*\(|\beval\s*\(|\bnew Function\b|createElement\(\s*[\"']script|importScripts|\.innerHTML\s*=(?!\s*[\"']{2})", t):
            bad.append(f + ": can run or write code from somewhere else")
    if "app.husohost.co.uk" in "".join(t for f, t in T.items() if f != "VERSIONS.md"):
        bad.append("still names the app's address, app.husohost.co.uk")
    refs = re.findall(r'(?:src|href)="([^"#]+)"', page) + re.findall(r'url\("([^"]+)"', T["status.css"]) + [i["src"] for i in json.loads(T["manifest.webmanifest"])["icons"]] + re.findall(r'"(/icons/[^"]+)"', T["gate.js"])
    for r in refs:
        p = r.split("?")[0].lstrip("/")
        if re.match(r"[a-z]+:", r) or p not in have:
            bad.append("not in the folder: " + r)
    if re.search(r"<script(?![^>]*\bsrc=)|\son[a-z]+=|<style|\sstyle=", page):
        bad.append("index.html: has code or styles written into the page")
    for s in re.findall(r'<script src="/?([a-z.]+)', page):
        have.discard(s)
    bad += [f"{f}: not loaded by index.html" for f in sorted(have) if f.endswith(".js") and f != "sw.js"]
    head = re.search(r"^  Content-Security-Policy: (.*)$", T["_headers"], re.M)
    meta = re.search(r'http-equiv="Content-Security-Policy" content="([^"]*)"', page)
    if not head or not meta or head.group(1) != meta.group(1) + "; frame-ancestors 'none'":
        bad.append("the policy in _headers and the one in index.html aren't the same")
    for m in re.findall(r"script-src ([^;]*)", (head.group(1) if head else "") + (meta.group(1) if meta else "")):
        if m.strip() != "'self'":
            bad.append("the policy lets code in from: " + m)
    man = json.loads(T["manifest.webmanifest"])
    if [man.get(k) for k in ("id", "start_url", "scope")] != ["/"] * 3:
        bad.append("manifest: id, start_url and scope must be /")
    v = re.search(r'var APP_VERSION = "([\d.]+)"', T["status.js"]).group(1)
    last = re.findall(r"^\| (\d+\.\d+) \|", T["VERSIONS.md"], re.M)[-1]
    if v != last:
        bad.append(f"status.js says {v}, the last line of VERSIONS.md says {last}")
    if not re.search(r"status\.js\?v=\d+v" + v.replace(".", "") + '"', page):
        bad.append(f"index.html: the ?v= after status.js doesn't end in v{v.replace('.', '')}, so phones would keep the old one")
    return bad


BLOCK = "\n# Huso HQ's files are kept in this repo, but HQ opens only at its own address (see _redirects).\n/hq-site/*\n  X-Frame-Options: DENY\n  X-Robots-Tag: noindex\n"
REDIRECT = f"# HQ never opens on the app's address: both would share one browser store.\n/hq-site/* {SITE}/ 302\n/hq-site {SITE}/ 302\n"
MOVED_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"


def new_site(repo):
    build(repo, os.path.join(repo, "hq-site"))
    h = os.path.join(repo, "_headers")
    t = rd(h)
    if "/hq-site/*" not in t:
        wr(h, t.rstrip("\n") + "\n" + BLOCK)
    r = os.path.join(repo, "_redirects")
    t = rd(r) if os.path.exists(r) else ""
    if "/hq-site/*" not in t:
        wr(r, REDIRECT + t)
    os.makedirs(os.path.join(repo, "hq-build", "old-address"), exist_ok=True)
    if os.path.abspath(repo) not in HERE:
        shutil.copyfile(os.path.abspath(__file__), os.path.join(repo, "hq-build", "build_hq.py"))
        for f in os.listdir(moved_from()):
            shutil.copyfile(os.path.join(moved_from(), f), os.path.join(repo, "hq-build", "old-address", f))


def moved_from():
    for p in (os.path.join(HERE, "old-address"), os.path.join(HERE, "..", "old-address")):
        if os.path.isdir(p):
            return p
    raise Stop("the old-address folder isn't beside this script")


def old_page(repo):
    if not os.path.isfile(os.path.join(repo, "hq-site", "status.js")):
        raise Stop("hq-site isn't in this repo yet. Do step 1 first.")
    st = os.path.join(repo, "app", "status")
    h = os.path.join(repo, "_headers")
    line = "/app/status/*\n  X-Frame-Options: DENY\n  Content-Security-Policy: "
    head = swap("_headers", rd(h), [(line + "frame-ancestors 'none'\n", line + MOVED_CSP + "\n", 1)])
    new = {f: rd(os.path.join(moved_from(), f)) for f in os.listdir(moved_from())}
    for f in os.listdir(st):
        if f not in KEEP_OLD and f not in new:
            os.remove(os.path.join(st, f))
    for f, t in new.items():
        wr(os.path.join(st, f), t)
    wr(h, head)


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("what", choices=["build", "check", "new-site", "old-page"])
    a.add_argument("--repo"); a.add_argument("--out"); a.add_argument("--site")
    o = a.parse_args()
    try:
        if o.what == "check":
            bad = check(o.site or a.error("--site is needed"))
            print("\n".join(bad) if bad else "Good: only HQ's own files, nothing points outside, the version numbers match.")
            return 1 if bad else 0
        if not o.repo:
            a.error("--repo is needed")
        if o.what == "build":
            print("Made", build(o.repo, o.out or a.error("--out is needed")))
        elif o.what == "new-site":
            new_site(o.repo); print("Made hq-site, _redirects and the extra rule in _headers. Nothing is uploaded.")
        else:
            old_page(o.repo); print("app/status is now the 'HQ has moved' page. Nothing is uploaded.")
        return 0
    except Stop as e:
        print("Stopped, nothing was changed: " + str(e)); return 1


if __name__ == "__main__":
    sys.exit(main())
