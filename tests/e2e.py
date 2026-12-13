import json, sys, time
from playwright.sync_api import sync_playwright
BASE = "http://localhost:8150/"
errors = []
FAKE = {
 "translate": {"translation": "Học tăng cường (reinforcement learning) cung cấp một cách có nguyên tắc để quyết định khi nào can thiệp.", "simple_en": "RL helps decide when to help students.", "terms": [{"term": "intervene", "vi": "can thiệp", "note": "act to help"}]},
 "explain": {"explanation_en": "It means...", "explanation_vi": "Nghĩa là...", "key_idea": "Key idea", "terms": []},
 "define": {"word": "intervene", "pos": "verb", "ipa": "/ˌɪntəˈviːn/", "meaning_en": "to become involved to improve a situation", "meaning_vi": "can thiệp", "example": "Teachers intervene early.", "collocations": ["intervene early"], "word_family": ["intervention (n)"]},
 "summarize": {"tldr": "RL can time interventions.", "summary": "The paper studies RL.\n\nIt uses OULAD.", "summary_vi": "Bài báo nghiên cứu RL.", "key_points": ["Uses OULAD", "Cost-aware reward"], "research_question": "When to intervene?", "method": "RL on OULAD", "findings": ["31% fewer interventions"], "limitations": ["Observational data"], "terms": []},
 "ask": {"answer": "The dataset is OULAD with 32,593 students.", "answer_vi": "Bộ dữ liệu là OULAD.", "pages": [2], "quotes": ["32,593 students"], "found": True},
 "vocab": {"items": [{"word": "principled", "pos": "adjective", "meaning_en": "based on clear rules", "meaning_vi": "có nguyên tắc", "example": "a principled way", "why": "academic"}, {"word": "sequential", "pos": "adjective", "meaning_en": "in order", "meaning_vi": "tuần tự", "example": "a sequential decision problem", "why": "field term"}]},
 "quiz": {"questions": [{"type": "mcq", "skill": "detail", "question": "Which dataset?", "options": ["OULAD", "MNIST", "ImageNet", "COCO"], "answer": 0, "model_answer": "", "explanation": "The text says OULAD."}, {"type": "tfng", "skill": "inference", "question": "Causal effects were estimated.", "options": ["True", "False", "Not Given"], "answer": 1, "model_answer": "", "explanation": "They cannot be estimated."}]},
 "feedback": {"score": 7, "verdict": "Good", "strengths": ["Main idea"], "missing": ["Fairness"], "misreadings": [], "language": [], "improved": "Model.", "tip": "Look for limitations."},
 "related": {"topic": "RL in education", "queries": ["reinforcement learning education intervention", "student dropout prediction"], "keywords": ["RL"], "fields": ["Education"], "reading_tips": ["Check datasets"]},
}
def handle_ai(route):
    body = json.loads(route.request.post_data or "{}")
    a = body.get("action")
    route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps({"action": a, "result": FAKE[a], "remaining": 140, "limit": 150}))
def handle_oa(route):
    route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps({"meta": {"count": 1234}, "results": [
        {"id": "https://openalex.org/W1", "doi": "https://doi.org/10.1000/xyz", "display_name": "Deep RL for student success", "publication_year": 2023,
         "authorships": [{"author": {"display_name": "Ana Lopez"}}, {"author": {"display_name": "Bo Chen"}}], "primary_location": {"source": {"display_name": "Computers & Education"}, "landing_page_url": "https://example.org"},
         "best_oa_location": {"pdf_url": "https://example.org/a.pdf"}, "open_access": {"is_oa": True}, "cited_by_count": 42, "type": "article", "abstract_inverted_index": {"We": [0], "study": [1], "RL": [2]}}]}))

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1400, "height": 900})
    page = ctx.new_page()
    page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.route("**/functions/v1/reading-ai", handle_ai)
    page.route("https://api.openalex.org/**", handle_oa)
    # Library sync and PDF storage are tested in e2e_progress.py / e2e_files.py; here they just answer.
    page.route("**/rest/v1/reading_sync**", lambda r: r.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}, body="[]"))
    page.route("**/storage/v1/object/**", lambda r: r.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}, body="{}"))
    page.goto(BASE)
    page.evaluate("""localStorage.setItem('rs.account', JSON.stringify({access:'a.b.c',refresh:'r',expires:Date.now()+36e5,userId:'u1'}))""")
    page.reload()
    page.wait_for_selector(".hero")
    page.screenshot(path="01-home.png")
    page.set_input_files("#file", "sample.pdf")
    page.wait_for_selector(".page canvas", timeout=20000)
    page.wait_for_selector(".page .textLayer span", timeout=20000)
    time.sleep(1)
    page.screenshot(path="02-reader.png")
    print("pages:", page.locator(".page").count(), "total:", page.inner_text(".total"))
    # select text on page 1
    def select(n0=3, n1=8):
        page.evaluate(f"""() => {{
          const spans=[...document.querySelectorAll('.page[data-p="1"] .textLayer span')].filter(s=>s.textContent.trim());
          const r=document.createRange(); r.setStart(spans[{n0}].firstChild,0); r.setEnd(spans[{n1}].firstChild, spans[{n1}].firstChild.length);
          const s=getSelection(); s.removeAllRanges(); s.addRange(r);
          document.dispatchEvent(new PointerEvent('pointerup',{{bubbles:true}}));
        }}""")
        page.wait_for_selector(".selbar", timeout=3000)
    select()
    page.screenshot(path="03-selbar.png")
    page.click(".selbar .sw.yellow")
    page.wait_for_selector(".hl.yellow")
    print("highlights:", page.locator(".hl").count())
    select(10, 12)
    page.click(".selbar [data-a=translate]")
    page.wait_for_selector(".res .vi")
    page.screenshot(path="04-translate.png")
    page.click("[data-sum=page]")
    page.wait_for_selector("text=Aim / research question")
    page.fill("[data-askform] input", "What dataset is used?")
    page.press("[data-askform] input", "Enter")
    page.wait_for_selector("text=32,593 students")
    page.click("[data-sum=range]")
    page.click("[data-rangeform] button")
    page.wait_for_function("document.querySelectorAll('.res').length>=4")
    page.screenshot(path="05-assistant.png")
    page.click("[data-tab=notes]")
    page.wait_for_selector(".note textarea")
    page.fill(".note textarea", "Important definition")
    time.sleep(0.6)
    page.screenshot(path="06-notes.png")
    with page.expect_download() as d:
        page.click("[data-export]")
    print("export:", d.value.suggested_filename)
    page.click("[data-tab=learn]")
    page.click("[data-learn=vocab]")
    page.wait_for_selector("[data-vw=all]")
    page.click("[data-vw=all]")
    time.sleep(0.5)
    page.click("[data-learn=quiz]")
    page.wait_for_selector(".quiz .opt")
    page.locator(".quiz .opt").first.click()
    page.screenshot(path="07-learn.png")
    page.click("[data-tab=related]")
    page.click("[data-relsuggest]")
    page.wait_for_selector(".paper h4")
    page.screenshot(path="08-related.png")
    page.locator("[data-savepaper]").first.click()
    # search in doc
    page.click("[data-act=side]")
    page.fill("#find", "OULAD")
    page.wait_for_selector(".hit")
    print("hits:", page.locator(".hit").count())
    page.locator(".hit").nth(2).click()
    time.sleep(0.5)
    print("page after search:", page.input_value(".pageno input"))
    page.click("[data-act=zin]"); time.sleep(0.8)
    print("zoom:", page.inner_text(".zoomv"))
    page.click("[data-act=theme]"); time.sleep(0.3)
    page.screenshot(path="09-sepia.png")
    page.click("[data-act=back]")
    page.wait_for_selector(".doc")
    page.screenshot(path="10-library.png")
    page.goto(BASE + "#/vocab"); page.wait_for_selector("[data-review]")
    page.click("[data-review]"); page.click("[data-showw]"); page.click("[data-g='2']")
    page.screenshot(path="11-vocab.png")
    page.goto(BASE + "#/list"); page.wait_for_selector(".paper")
    page.goto(BASE + "#/progress"); page.wait_for_selector(".chart")
    page.screenshot(path="12-progress.png")
    # mobile
    m = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1, has_touch=True)
    mp = m.new_page()
    mp.on("pageerror", lambda e: errors.append(f"mobile pageerror: {e}"))
    mp.goto(BASE); mp.wait_for_selector(".hero"); mp.screenshot(path="13-mobile-home.png", full_page=False)
    mp.set_input_files("#file", "sample.pdf"); mp.wait_for_selector(".page canvas", timeout=20000); time.sleep(1)
    mp.screenshot(path="14-mobile-reader.png")
    mp.click("[data-act=panel]"); time.sleep(0.4); mp.screenshot(path="15-mobile-panel.png")
    sw = mp.evaluate("document.documentElement.scrollWidth")
    print("mobile scrollWidth:", sw)
    b.close()
print("ERRORS:", *errors, sep="\n")
