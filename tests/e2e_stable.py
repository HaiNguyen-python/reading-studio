# The Vocabulary page must not jump to the top while reading: background syncs and the hourly token refresh
# must not redraw it, and a real change from another device redraws it in place (same scroll position).
import json, sys, time
from playwright.sync_api import sync_playwright
BASE = "http://localhost:8150/"
errors = []
server = {"rows": []}
def handle_sync(route):
    h = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}
    if route.request.method == "GET":
        route.fulfill(status=200, content_type="application/json", headers=h, body=json.dumps(server["rows"]))
    else:
        route.fulfill(status=201, headers=h, body="")
def handle_token(route):
    route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"},
                  body=json.dumps({"access_token": "a.b.d", "refresh_token": "r2", "expires_in": 3600, "user": {"id": "u1"}}))

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1300, "height": 800})
    page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.route("**/rest/v1/reading_sync**", handle_sync)
    page.route("**/storage/v1/**", lambda r: r.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body="[]"))
    page.route("**/auth/v1/token**", handle_token)
    page.goto(BASE)
    page.evaluate("""localStorage.setItem('rs.account', JSON.stringify({access:'a.b.c',refresh:'r',expires:Date.now()+36e5,userId:'u1'}))""")
    page.evaluate("""async () => {
      const { db } = await import('./js/db.js');
      for (let k = 0; k < 60; k++) await db.put('vocab', { id: 'w'+k, word: 'word'+k, pos: 'n', vi: 'nghĩa '+k, en: 'meaning '+k, example: 'An example with word'+k+' in it.', docId: 'd1', docTitle: 'Doc', page: 1, due: '2000-01-01', ivl: 0, ease: 2.5, reps: 0, at: Date.now()-k*1000, ipa: '/wɝd/' });
    }""")
    page.goto(BASE + "#/vocab"); page.reload()
    page.wait_for_selector(".vword")
    time.sleep(1.5)
    page.evaluate("window.scrollTo(0, 2500)"); time.sleep(0.3)
    page.evaluate("document.querySelector('#tabbody').dataset.mark = '1'")
    sync = lambda: page.evaluate("async () => { const s = await import('./js/sync.js'); await s.syncNow(); }")
    state = lambda: page.evaluate("[window.scrollY, document.querySelector('#tabbody')?.dataset.mark || 'redrawn']")

    # 1. Another device's reading time comes back on every pull (the 2-minute look-back).
    mt = int(time.time() * 1000)
    server["rows"] = [{"kind": "day", "item_id": "2026-12-14@phone", "data": {"day": "2026-12-14@phone", "seconds": 300, "pages": 3, "_mt": mt}, "deleted": False, "updated_at": "2026-12-14T08:00:00Z"}]
    for i in range(3): sync(); time.sleep(0.3)
    print("after 3 syncs with another device's reading time:", state())
    assert state() == [2500, '1'], "page was redrawn or scrolled"

    # 2. The hourly token refresh.
    page.evaluate("""() => { const s = JSON.parse(localStorage.getItem('rs.account')); s.expires = Date.now() + 1000; localStorage.setItem('rs.account', JSON.stringify(s)); }""")
    sync(); time.sleep(0.5)
    print("after token refresh:", state(), page.evaluate("JSON.parse(localStorage.getItem('rs.account')).access"))
    assert state() == [2500, '1']

    # 3. A word changed on another device: redrawn in place, same scroll.
    server["rows"] = [{"kind": "vocab", "item_id": "w59", "data": {"id": "w59", "word": "word59", "pos": "n", "vi": "đã sửa trên điện thoại", "en": "x", "example": "", "docId": "d1", "docTitle": "Doc", "due": "2000-01-01", "ivl": 0, "ease": 2.5, "reps": 0, "at": 1, "ipa": "/wɝd/", "_mt": mt + 5000}, "deleted": False, "updated_at": "2026-12-14T08:01:00Z"}]
    sync(); time.sleep(0.8)
    st = state()
    print("after a real change from another device:", st, "text shown:", "đã sửa trên điện thoại" in page.inner_text("#words"))
    assert st[0] == 2500 and st[1] == 'redrawn' and "đã sửa trên điện thoại" in page.inner_text("#words")

    # 4. While a flashcard review runs, a change from another device must not interrupt it.
    page.evaluate("window.scrollTo(0, 0)")
    page.click("[data-review]"); page.wait_for_selector("[data-showw]")
    page.evaluate("document.querySelector('#tabbody').dataset.mark = '1'")
    server["rows"] = [dict(server["rows"][0], data=dict(server["rows"][0]["data"], vi="sửa lần 2", _mt=mt + 9000), updated_at="2026-12-14T08:02:00Z")]
    sync(); time.sleep(0.8)
    print("review still open:", page.locator("[data-showw]").count() == 1, state()[1])
    assert page.locator("[data-showw]").count() == 1 and state()[1] == '1'
    # header count updates after a grade
    before = page.inner_text("[data-count=vocab] >> nth=0")
    page.keyboard.press("Space"); page.wait_for_selector("[data-g]"); page.keyboard.press("3"); time.sleep(0.5)
    after = page.inner_text("[data-count=vocab] >> nth=0")
    print("header count:", before, "->", after); assert before != after
    b.close()
print("errors:", errors)
sys.exit(1 if errors else 0)
