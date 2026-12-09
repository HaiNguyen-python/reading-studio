import json, time
from playwright.sync_api import sync_playwright
BASE = "http://localhost:8150/"
errors = []
TEXT = "\n\n".join(["Academic reading is a skill that improves with deliberate practice. Readers who preview headings, predict content and summarise each section remember more."]*30)
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1280, "height": 860})
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
    page.route("https://api.mymemory.translated.net/**", lambda r: r.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps({"responseStatus": 200, "responseData": {"translatedText": "Đọc học thuật là một kỹ năng."}})))
    page.route("https://api.dictionaryapi.dev/**", lambda r: r.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps([{"word": "deliberate", "phonetic": "/dɪˈlɪbərət/", "meanings": [{"partOfSpeech": "adjective", "definitions": [{"definition": "done on purpose"}]}]}])))
    page.goto(BASE); page.wait_for_selector(".hero")
    # title guess for sample.pdf
    page.set_input_files("#file", "sample.pdf"); page.wait_for_selector(".page canvas", timeout=20000)
    print("title:", page.inner_text(".rbar .title"))
    page.click("[data-act=back]"); page.wait_for_selector(".doc")
    page.click("[data-paste]")
    page.fill("dialog [name=title]", "Reading skills")
    page.fill("dialog [name=text]", TEXT)
    page.click("dialog .btn.primary")
    page.wait_for_selector(".article")
    print("parts:", page.locator(".ptext").count())
    page.evaluate("""() => { const p=document.querySelector('.ptext p'); const t=p.firstChild; const r=document.createRange(); r.setStart(t,0); r.setEnd(t,16);
      getSelection().removeAllRanges(); getSelection().addRange(r); document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); }""")
    page.wait_for_selector(".selbar"); page.click(".selbar .sw.green")
    page.wait_for_selector("mark.hlm.green"); print("mark:", page.inner_text("mark.hlm.green"))
    page.evaluate("""() => { const p=document.querySelectorAll('.ptext p')[1]; const t=p.firstChild; const r=document.createRange(); r.setStart(t,0); r.setEnd(t,40);
      getSelection().removeAllRanges(); getSelection().addRange(r); document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); }""")
    page.wait_for_selector(".selbar"); page.click(".selbar [data-a=translate]")
    page.wait_for_selector("text=Quick machine translation"); print("free translate ok")
    page.evaluate("""() => { const p=document.querySelectorAll('.ptext p')[2]; const t=p.firstChild; const i=t.data.indexOf('deliberate'); const r=document.createRange(); r.setStart(t,i); r.setEnd(t,i+10);
      getSelection().removeAllRanges(); getSelection().addRange(r); document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); }""")
    page.wait_for_selector(".selbar [data-a=define]"); page.click(".selbar [data-a=define]")
    page.wait_for_selector("text=done on purpose"); page.click("[data-addword]"); print("define ok")
    page.click("[data-sum=page]"); page.wait_for_selector("text=Sign in with your HaiEduTech account")
    page.screenshot(path="20-text.png")
    # reload keeps highlight
    page.reload(); page.wait_for_selector("mark.hlm.green"); print("persisted highlight ok")
    theme0 = page.evaluate("document.documentElement.dataset.theme")
    page.click(".article p"); page.click("[data-tab=notes]"); page.click("[data-tab=assistant]")
    print("theme unchanged by clicks:", theme0 == page.evaluate("document.documentElement.dataset.theme"))
    # leave and re-open documents several times; old readers must not react
    for _ in range(2):
        page.click("button[data-act=back]"); page.wait_for_selector(".doc")
        page.locator(".doc").first.click(); page.wait_for_selector(".rbar")
        time.sleep(0.8)
    page.click("[data-act=zin]"); time.sleep(0.4)
    print("re-open ok, zoom:", page.inner_text(".zoomv"))
    page.keyboard.press("?"); page.wait_for_selector("dialog.keys"); page.keyboard.press("Escape"); time.sleep(0.3)
    print("still in reader after Esc on dialog:", page.locator(".rbar").count() == 1)
    b.close()
print("ERRORS:", *errors, sep="\n")
