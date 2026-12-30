# Reading Studio on an iPad: an older Safari (no Promise.withResolvers), touch screen, a document that is only in
# the account, a long book read piece by piece, a stored file that cannot be read, and pages kept in memory.
import json, os, re, sys, time
from urllib.parse import urlparse, unquote
from playwright.sync_api import sync_playwright
BASE = os.environ.get("BASE", "http://localhost:8150/")
BIG = os.environ.get("BIG", "long.pdf")
CORS = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*"}
OLD = "delete Promise.withResolvers; delete Promise.try; delete URL.parse; delete Array.fromAsync; delete Uint8Array.fromBase64; delete Uint8Array.prototype.toHex; delete Uint8Array.prototype.toBase64; delete ReadableStream.prototype[Symbol.asyncIterator];"
PART = 25 * 1024 * 1024
errors, gets = [], []
files = {"small": open("sample.pdf", "rb").read(), "long": open(BIG, "rb").read()}
def rows():
    out = []
    for k, (id, b) in enumerate(files.items()):
        out.append({"kind": "doc", "item_id": id, "deleted": False, "updated_at": f"2026-12-13T00:00:0{k}.000000Z", "data": {"id": id, "kind": "pdf", "title": f"Book {id}", "author": "", "pages": 1, "size": len(b), "addedAt": 1, "openedAt": 0, "lastPage": 1, "maxPage": 1, "seconds": 0, "cover": "", "cloud": "u1", "cloudParts": -(-len(b) // PART), "_mt": 5}})
    return out
def storage(route):
    r = route.request
    if r.method == "OPTIONS": return route.fulfill(status=204, headers=CORS)
    name = unquote(urlparse(r.url).path.rsplit("/", 1)[1]); gets.append(name)
    m = re.match(r"(\w+?)(?:\.part(\d+))?\.pdf", name); b = files[m[1]]
    if m[2]: b = b[int(m[2]) * PART:(int(m[2]) + 1) * PART]
    route.fulfill(status=200, headers={**CORS, "Content-Type": "application/pdf"}, body=b)
def old_worker(route):
    res = route.fetch(); route.fulfill(response=res, body=OLD + res.text())
SIZES = {"iPad portrait": (810, 1080), "iPad landscape": (1180, 820), "iPhone": (390, 760), "small phone": (320, 568)}
with sync_playwright() as p:
    b = p.chromium.launch()
    for name, (w, h) in SIZES.items():
        ctx = b.new_context(viewport={"width": w, "height": h}, has_touch=True, is_mobile=True, device_scale_factor=2, service_workers="block")
        ctx.add_init_script(OLD)
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errors.append(f"{name}: {e}"))
        pg.route("**/pdf.worker.min.mjs", old_worker)
        pg.route("**/rest/v1/reading_sync**", lambda r: r.fulfill(status=200, headers={**CORS, "Content-Type": "application/json"}, body=json.dumps(rows() if r.request.method == "GET" and "gt." not in r.request.url else [])))
        pg.route("**/storage/v1/object/**", storage)
        pg.route("https://api.openalex.org/**", lambda r: r.fulfill(status=200, headers=CORS, body='{"meta":{"count":0},"results":[]}'))
        pg.goto(BASE); pg.evaluate("localStorage.setItem('rs.account', JSON.stringify({access:'a.b.c',refresh:'r',expires:Date.now()+36e5,userId:'u1'}))"); pg.reload()
        pg.wait_for_selector("[data-open=small]", timeout=15000)
        for id in files:
            t = time.time()
            pg.goto(BASE + "#/"); pg.wait_for_selector(f"[data-open={id}]"); pg.locator(f"[data-open={id}]").first.tap()
            try: pg.wait_for_selector(".page canvas", timeout=30000)
            except Exception:
                print("FAIL", name, id, "|", pg.inner_text("body")[:160].replace("\n", " ")); errors.append(f"{name} {id} did not open"); continue
            sec = time.time() - t
            n = int(pg.inner_text(".total"))
            for f in (0.3, 0.6, 0.95):   # jump through the book: every place must be drawn
                pg.evaluate("(f) => { const e = document.querySelector('.pages'); e.scrollTop = e.scrollHeight * f; }", f); pg.wait_for_timeout(250)
                pg.wait_for_function("() => { const e = document.querySelector('.pages'), m = e.getBoundingClientRect(); return [...e.querySelectorAll('.page')].some((d) => { const r = d.getBoundingClientRect(); return r.top < m.top + m.height / 2 && r.bottom > m.top + m.height / 2 && d.querySelector('canvas'); }); }", timeout=20000)
            mem = pg.evaluate("() => { const c = [...document.querySelectorAll('.page canvas')]; return [c.length, Math.round(c.reduce((a, x) => a + x.width * x.height * 4, 0) / 1048576)]; }")
            over = pg.evaluate("document.documentElement.scrollWidth - innerWidth")
            print(f"ok   {name} {id}: {n} pages, open {sec:.1f}s, canvases {mem[0]} = {mem[1]} MB, sideways {over}")
            assert mem[1] < 200 and over <= 0
            pg.screenshot(path=f"ipad-{name.replace(' ', '-')}-{id}.png")
        ctx.close()
    # A stored file that cannot be read any more: downloaded again from the account.
    ctx = b.new_context(viewport={"width": 810, "height": 1080}, has_touch=True, is_mobile=True, service_workers="block"); pg = ctx.new_page()
    pg.route("**/rest/v1/reading_sync**", lambda r: r.fulfill(status=200, headers={**CORS, "Content-Type": "application/json"}, body=json.dumps(rows() if r.request.method == "GET" and "gt." not in r.request.url else [])))
    pg.route("**/storage/v1/object/**", storage)
    pg.goto(BASE); pg.evaluate("localStorage.setItem('rs.account', JSON.stringify({access:'a.b.c',refresh:'r',expires:Date.now()+36e5,userId:'u1'}))"); pg.reload(); pg.wait_for_selector("[data-open=small]")
    pg.evaluate("import('./js/db.js').then((m) => m.db.put('files', new Blob(['broken'], { type: 'application/pdf' }), 'small'))")
    gets.clear(); pg.goto(BASE + "#/read/small"); pg.wait_for_selector(".page canvas", timeout=15000); print("ok   broken copy replaced from the account:", gets)
    b.close()
print("ERRORS:", errors); sys.exit(1 if errors else 0)
