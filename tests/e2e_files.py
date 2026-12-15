# Reading Studio v1.4: PDFs follow the reader to another device (library sync and file storage mocked).
# Device A adds a PDF -> it is uploaded to the account; device B shows "In your account", downloads it on open,
# and removing it on B deletes the stored file.
import json, os, time
PDF = os.environ.get("PDF", "sample.pdf")  # PDF=big.pdf tests a PDF stored in parts
from urllib.parse import urlparse, parse_qs, unquote
from playwright.sync_api import sync_playwright
BASE = "http://localhost:8150/"
errors = []
SERVER = {}   # (kind, item_id) -> row
FILES = {}    # object path -> bytes
LOG = []
SEQ = [0]
CORS = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*"}

def rest(route):
    req = route.request
    hdr = {**CORS, "Content-Type": "application/json"}
    if req.method == "OPTIONS":
        return route.fulfill(status=204, headers=hdr)
    if req.method == "POST":
        for r in json.loads(req.post_data):
            SEQ[0] += 1
            SERVER[(r["kind"], r["item_id"])] = {**r, "updated_at": "2026-12-13T00:00:%02d.%06dZ" % (SEQ[0] // 1000000, SEQ[0] % 1000000)}
        return route.fulfill(status=201, headers=hdr, body="")
    q = parse_qs(urlparse(req.url).query)
    since = None
    for v in q.get("updated_at", []):
        if v.startswith("gt."): since = unquote(v[3:])
    rows = sorted(SERVER.values(), key=lambda r: r["updated_at"])
    if since: rows = [r for r in rows if r["updated_at"] > since]
    return route.fulfill(status=200, headers=hdr, body=json.dumps(rows[:500]))

def storage(route):
    req = route.request
    path = unquote(urlparse(req.url).path.split("/storage/v1/object/", 1)[1])
    if req.method == "OPTIONS":
        return route.fulfill(status=204, headers=CORS)
    LOG.append((req.method, path, req.headers.get("authorization", "")[:12]))
    if req.method == "POST":
        FILES[path] = req.post_data_buffer
        return route.fulfill(status=200, headers={**CORS, "Content-Type": "application/json"}, body=json.dumps({"Key": path}))
    if req.method == "DELETE":
        if path == "reading-files":   # bulk delete: {"prefixes": ["u1/<doc>.pdf", ...]}
            for pre in json.loads(req.post_data or "{}").get("prefixes", []): FILES.pop("reading-files/" + pre, None)
        FILES.pop(path, None)
        return route.fulfill(status=200, headers={**CORS, "Content-Type": "application/json"}, body="{}")
    if path in FILES:
        return route.fulfill(status=200, headers={**CORS, "Content-Type": "application/pdf"}, body=FILES[path])
    return route.fulfill(status=404, headers={**CORS, "Content-Type": "application/json"}, body='{"error":"not_found"}')

def device(b, width=1300):
    ctx = b.new_context(viewport={"width": width, "height": 860})
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    pg.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
    pg.route("**/rest/v1/reading_sync**", rest)
    pg.route("**/storage/v1/object/**", storage)
    pg.route("https://api.openalex.org/**", lambda r: r.fulfill(status=200, content_type="application/json", headers=CORS, body='{"meta":{"count":0},"results":[]}'))
    pg.route("https://haiedutech.com/**", lambda r: r.fulfill(status=200, content_type="text/html", body="<p>hub</p>"))
    pg.goto(BASE)
    pg.evaluate("""localStorage.setItem('rs.account', JSON.stringify({access:'a.b.c',refresh:'r',expires:Date.now()+36e5,userId:'u1'}))""")
    pg.reload()
    pg.wait_for_selector(".hero")
    return ctx, pg

def sync(pg):
    pg.evaluate("() => import('./js/sync.js').then((m) => m.syncNow())")

with sync_playwright() as p:
    b = p.chromium.launch()
    # --- device A: add a PDF, sync, the file is uploaded and the doc marked cloud
    ctxA, A = device(b)
    A.set_input_files("#file", PDF); A.wait_for_selector(".page .textLayer span", timeout=20000)
    sync(A)
    want = -(-os.path.getsize(PDF) // (25 * 1024 * 1024))
    for i in range(240):
        if len(FILES) >= want and A.evaluate("() => import('./js/db.js').then(async (m) => (await m.db.all('docs')).some((d) => d.cloud))"): break
        A.wait_for_timeout(250)  # keeps the mocked server answering while we wait
    print("upload wait s:", i/4, "| sync state:", A.evaluate("() => import('./js/sync.js').then((m) => JSON.stringify(m.syncState))"))
    print("uploaded:", list(FILES), "| bytes:", [len(v) for v in FILES.values()])
    assert len(FILES) == want and sum(len(v) for v in FILES.values()) == os.path.getsize(PDF), "every part stored, nothing more"
    print("library chip on A:", A.evaluate("() => { location.hash = '#/'; return 1 }") and (time.sleep(1.5) or A.inner_text(".doc .chip")))
    print("upload went to own folder:", all(k.startswith("reading-files/u1/") for k in FILES), "| with token:", all(l[2] == "Bearer a.b.c" for l in LOG))
    time.sleep(0.5); sync(A); time.sleep(1)
    doc_rows = [r for (k, _), r in SERVER.items() if k == "doc"]
    print("doc row has cloud:", [r["data"].get("cloud") for r in doc_rows], "| missing not sent:", all("missing" not in r["data"] for r in doc_rows))

    # --- device B (phone width): the doc comes from the account and opens without the file
    ctxB, B = device(b, width=390)
    sync(B)
    B.wait_for_selector(".doc", timeout=10000)
    time.sleep(0.5)
    B.goto(BASE); B.wait_for_selector(".doc")
    print("chip on B:", B.inner_text(".doc .chip"))
    B.screenshot(path="60-device-b-library.png")
    B.click(".doc[data-open]")
    B.wait_for_selector(".page .textLayer span", timeout=20000)
    print("opened on B, pages:", B.inner_text(".total"), "| downloads:", sum(1 for l in LOG if l[0] == "GET"))
    same = B.evaluate("() => import('./js/db.js').then(async (m) => { const d = (await m.db.all('docs'))[0]; return (await m.db.get('files', d.id)).size })")
    print("downloaded size equals original:", same == os.path.getsize(PDF)); assert same == os.path.getsize(PDF)
    B.screenshot(path="61-device-b-reader.png")
    # Opened again: comes from this device now, no second download
    B.goto(BASE); B.wait_for_selector(".doc")
    print("chip after download:", B.locator(".doc .chip").count() == 0 or B.inner_text(".doc .chip"))
    B.click(".doc[data-open]"); B.wait_for_selector(".page .textLayer span", timeout=20000)
    print("downloads after reopen:", sum(1 for l in LOG if l[0] == "GET"))

    # --- removing on B deletes the stored file
    B.goto(BASE); B.wait_for_selector(".doc")
    B.click(".doc [data-del]"); time.sleep(0.3); B.click(".doc [data-del]")
    time.sleep(1.5)
    print("docs left on B:", B.locator(".doc").count(), "| log:", LOG[-3:])
    print("file deleted:", not FILES, "| deletes:", sum(1 for l in LOG if l[0] == "DELETE")); assert not FILES
    b.close()
print("errors:", errors or "none")
