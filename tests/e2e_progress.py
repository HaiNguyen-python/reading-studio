# Reading Studio v1.2: languages, sign-in choices, reading progress, suggestions and account sync (all services mocked).
import json, time, re
from urllib.parse import urlparse, parse_qs, unquote
from playwright.sync_api import sync_playwright
BASE = "http://localhost:8150/"
errors = []
SERVER = {}   # (kind, item_id) -> row
SEQ = [0]
AI_BODIES = []

def rest(route):
    req = route.request
    hdr = {"Access-Control-Allow-Origin": "*", "Content-Type": "application/json"}
    if req.method == "OPTIONS":
        return route.fulfill(status=204, headers={**hdr, "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*"})
    if req.method == "POST":
        for r in json.loads(req.post_data):
            SEQ[0] += 1
            SERVER[(r["kind"], r["item_id"])] = {**r, "updated_at": "2026-12-10T00:00:%02d.%06dZ" % (SEQ[0] // 1000000, SEQ[0] % 1000000)}
        return route.fulfill(status=201, headers=hdr, body="")
    q = parse_qs(urlparse(req.url).query)
    since = None
    for v in q.get("updated_at", []):
        if v.startswith("gt."): since = unquote(v[3:])
    rows = sorted(SERVER.values(), key=lambda r: r["updated_at"])
    if since: rows = [r for r in rows if r["updated_at"] > since]
    return route.fulfill(status=200, headers=hdr, body=json.dumps(rows[:500]))

def ai(route):
    body = json.loads(route.request.post_data or "{}")
    AI_BODIES.append(body)
    res = {"translation": "強化学習は原理的な方法を提供する。", "simple_en": "RL helps decide.", "terms": [{"term": "intervene", "vi": "介入する", "note": ""}]}
    route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps({"result": res, "remaining": 100, "limit": 150}))

WORK = {"id": "https://openalex.org/W99", "doi": "https://doi.org/10.1/x", "display_name": "Fairness in learning analytics", "publication_year": 2024,
        "authorships": [{"author": {"display_name": "Ana Lopez"}}], "primary_location": {"source": {"display_name": "Computers & Education"}},
        "best_oa_location": {"pdf_url": "https://example.org/a.pdf"}, "open_access": {"is_oa": True}, "cited_by_count": 12, "type": "article", "abstract_inverted_index": {"Fair": [0]}}
def openalex(route):
    url = route.request.url
    hdr = {"Access-Control-Allow-Origin": "*"}
    if "related_works" in url:
        body = {"results": [{"id": "https://openalex.org/W1", "display_name": "RL", "topics": [
            {"id": "https://openalex.org/T10883", "display_name": "Learning Analytics and Student Success", "field": {"display_name": "Social Sciences"}},
            {"id": "https://openalex.org/T11", "display_name": "Reinforcement Learning in Robotics", "field": {"display_name": "Computer Science"}}],
            "related_works": ["https://openalex.org/W99"]}]}
    else:
        body = {"meta": {"count": 1}, "results": [WORK]}
    route.fulfill(status=200, content_type="application/json", headers=hdr, body=json.dumps(body))

def device(b, signed=True):
    ctx = b.new_context(viewport={"width": 1300, "height": 860})
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    pg.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
    pg.route("**/rest/v1/reading_sync**", rest)
    pg.route("**/functions/v1/reading-ai", ai)
    pg.route("https://api.openalex.org/**", openalex)
    pg.route("https://haiedutech.com/**", lambda r: r.fulfill(status=200, content_type="text/html", body="<p>hub</p>"))
    pg.goto(BASE)
    if signed:
        pg.evaluate("""localStorage.setItem('rs.account', JSON.stringify({access:'a.b.c',refresh:'r',expires:Date.now()+36e5,userId:'u1'}))""")
        pg.reload()
    pg.wait_for_selector(".hero")
    return ctx, pg

with sync_playwright() as p:
    b = p.chromium.launch()
    # --- sign-in choices (signed out)
    ctx0, pg0 = device(b, signed=False)
    pg0.click("[data-signinmenu]"); pg0.wait_for_selector("dialog.signin")
    pg0.screenshot(path="40-signin.png")
    with pg0.expect_navigation():
        pg0.click("dialog.signin [data-signin=google]")
    print("google hub url ok:", "provider=google" in pg0.url and "/sso?" in pg0.url and "return=" in pg0.url)
    ctx0.close()

    # --- device A
    ctxA, A = device(b)
    A.clock.install()
    A.set_input_files("#file", "sample.pdf"); A.wait_for_selector(".page .textLayer span", timeout=20000)
    # language: Japanese
    A.select_option("#target-lang", "ja")
    A.evaluate("""() => { const s=[...document.querySelectorAll('.page[data-p="1"] .textLayer span')].filter(x=>x.textContent.trim());
      const r=document.createRange(); r.setStart(s[3].firstChild,0); r.setEnd(s[5].firstChild,s[5].firstChild.length); getSelection().removeAllRanges(); getSelection().addRange(r);
      document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); }""")
    A.wait_for_selector(".selbar")
    print("selbar label:", A.inner_text(".selbar [data-a=translate]"))
    A.click(".selbar [data-a=translate]"); A.wait_for_selector("text=強化学習")
    print("ai target sent:", AI_BODIES[-1].get("target"), "| card:", A.inner_text("#feed .res .rh b"))
    A.click("#feed [data-savetr]"); time.sleep(0.3)
    # reading time: stay on page 1 for 40 s of simulated time while "active"
    for _ in range(4):
        A.mouse.wheel(0, 1); A.clock.fast_forward(15000); time.sleep(0.2)
    A.click("[data-act=side]"); time.sleep(0.3)
    print("read stat:", A.inner_text("#readstat").split("\n")[0], "| map read:", A.locator("#pagemap .pm.read").count())
    A.screenshot(path="41-readmap.png")
    A.click("button[data-act=back]"); A.wait_for_selector(".doc")
    A.wait_for_selector("#suggest .topic", timeout=8000)
    print("suggest topics:", A.locator("#suggest .topic").count(), "papers:", A.locator("#suggest .sp").count())
    print("timestrip:", A.inner_text(".timestrip").replace("\n", " ")[:80])
    A.screenshot(path="42-home-suggest.png", full_page=True)
    A.locator("#suggest [data-ssave]").first.click(); time.sleep(0.2)
    A.evaluate("import('/js/sync.js').then(m => m.syncNow())"); time.sleep(1.5)
    print("server rows:", sorted(set(k for k, _ in SERVER.keys())), len(SERVER))
    A.goto(BASE + "#/progress"); A.wait_for_selector(".heat")
    A.screenshot(path="43-progress.png", full_page=True)

    # --- device B gets the library from the account
    ctxB, B = device(b)
    B.evaluate("import('/js/sync.js').then(m => m.syncNow())"); time.sleep(2)
    B.goto(BASE); B.wait_for_selector(".doc", timeout=8000)
    print("B library:", B.locator(".doc").count(), "| missing chip:", B.locator(".chip.warn").count())
    print("B reading list:", B.evaluate("import('/js/db.js').then(m => m.db.all('list')).then(x => x.length)"),
          "| notes:", B.evaluate("import('/js/db.js').then(m => m.db.all('notes')).then(x => x.length)"),
          "| days:", B.evaluate("import('/js/db.js').then(m => m.db.all('days')).then(x => x.map(d => d.day).join(','))"))
    # reconnect the file on B, notes come back in the reader
    B.set_input_files("#file", "sample.pdf"); B.wait_for_selector(".page .textLayer span", timeout=20000)
    time.sleep(0.5)
    print("B highlights after reconnect:", B.locator(".hl").count() > 0)
    # delete on A propagates
    A.goto(BASE); A.wait_for_selector(".doc")
    A.evaluate("""(async () => { const {db} = await import('/js/db.js'); const l = await db.all('list'); for (const x of l) await db.del('list', x.id); const s = await import('/js/sync.js'); await s.syncNow(); })()"""); time.sleep(1)
    print("server list rows:", [ (k, v["deleted"]) for k, v in SERVER.items() if k[0]=="list"])
    print("A sync:", A.evaluate("import('/js/sync.js').then(m => JSON.stringify(m.syncState))"), A.evaluate("import('/js/db.js').then(m => m.db.get('kv','tombstones')).then(x => JSON.stringify(x))"))
    B.evaluate("import('/js/sync.js').then(m => m.syncNow())"); time.sleep(1.5)
    print("B list after delete on A:", B.evaluate("import('/js/db.js').then(m => m.db.all('list')).then(x => x.length)"))
    b.close()
print("ERRORS:", *[e for e in errors if "TUNNEL" not in e], sep="\n")
