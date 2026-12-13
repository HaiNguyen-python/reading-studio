# Vocabulary page: stats, filters, edit, flashcards with keys, and the five practice games.
import json, sys, time
from playwright.sync_api import sync_playwright
BASE = "http://localhost:8150/"
errors = []
WORDS = [
  ("interrogate", "v", "chất vấn, xem xét kỹ", "to examine closely", "Over-reliance on LLMs can erode the capacity to construct arguments, interrogate assumptions, and navigate conceptual uncertainty. — Vendrell & Johnston (2026), p. 667"),
  ("ostensible", "adj", "bề ngoài, có vẻ như", "apparent but perhaps not real", "Despite ostensible similarities concerning the underlying values, there might be some notable differences. — Prather et al. (2023), p. 143"),
  ("concomitant", "adj", "đi kèm, đồng thời", "occurring together", "Concomitantly, future work could also examine how programs could be designed. — Kapur (2015), p. 599"),
  ("illuminate", "v", "làm sáng tỏ", "to clarify or shed light on", "The analysis reveals four key findings that illuminate how AI support influences programming education."),
  ("underscore", "v", "nhấn mạnh", "to emphasise", "This finding underscores that the question is not whether to use AI."),
  ("imperative", "adj/n", "cấp thiết; điều bắt buộc", "extremely important or necessary", "It is imperative that tutors withhold answers."),
]
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1300, "height": 900})
    page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.goto(BASE)
    page.wait_for_selector(".hero")
    page.evaluate("""async (rows) => {
      const { db } = await import('./js/db.js');
      const t = new Date(); const iso = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      let k = 0;
      for (const [word,pos,vi,en,example] of rows) {
        const due = new Date(); due.setDate(due.getDate() + (k===5 ? 30 : 0));
        await db.put('vocab', { id: 'w'+k, word, pos, vi, en, example, docId: 'd1', docTitle: 'PhD reading pack', page: 40+k, due: iso(due), ivl: k===5?30:0, ease: 2.5, reps: k===5?4:0, at: Date.now()-k*1000 });
        k++;
      }
    }""", [list(w) for w in WORDS])
    page.goto(BASE + "#/vocab")
    page.wait_for_selector(".vstats")
    page.wait_for_selector(".vipa")
    ipas = page.evaluate("[...document.querySelectorAll('.vword')].map(c => c.querySelector('h4').childNodes[0].textContent.trim() + ' ' + (c.querySelector('.vipa')?.textContent || '-'))")
    print("ipa:", ipas)
    assert "/ɪnˈtɛrəˌɡeɪt/" in " ".join(ipas) and len([x for x in ipas if x.endswith('/')]) == 6
    page.screenshot(path="v01-vocab.png", full_page=True)
    assert page.locator(".vword").count() == 6
    stats = page.inner_text(".vstats")
    print("stats:", stats.replace("\n", " | "))
    assert "Mastered" in stats
    # filters
    page.click("[data-vst=mastered]"); assert page.locator(".vword").count() == 1
    page.click("[data-vst=new]"); assert page.locator(".vword").count() == 5
    page.click("[data-vst=all]")
    page.fill("[data-vq]", "nhấn"); assert page.locator(".vword").count() == 1
    page.fill("[data-vq]", "")
    # edit a word with a note
    page.locator(".vword").first.locator("[data-editw]").click()
    page.fill(".vedit [name=memo]", "interrogate the data / assumptions")
    page.click("[data-savew]")
    page.wait_for_selector(".vmemo")
    # flashcards with keys
    page.click("[data-review]")
    page.wait_for_selector(".flash .word")
    page.keyboard.press("Space"); page.wait_for_selector("[data-g]")
    page.screenshot(path="v02-flash.png")
    labels = page.locator("[data-g]").all_inner_texts()
    print("grades:", labels)
    page.keyboard.press("3")
    page.click("[data-flip='1']")
    page.wait_for_selector(".flash .ctx")
    page.screenshot(path="v03-flash-meaning-first.png")
    # games
    for mode in ["meaning", "word", "gap"]:
        page.click("[data-back]") if page.locator("[data-back]").count() else None
        page.wait_for_selector(f"[data-mode={mode}]")
        page.click(f"[data-mode={mode}]")
        page.wait_for_selector(".vgame")
        n = int(page.inner_text(".vgame .tiny.muted").split("/")[-1])
        print(mode, "questions:", n)
        if mode == "gap":
            assert "_____" not in page.inner_text(".vgame") and page.locator(".vgap").count() == 1
            page.screenshot(path="v04-gap.png")
        for q in range(n):
            page.keyboard.press("1")
            page.wait_for_selector("[data-next]")
            page.click("[data-next]")
        page.wait_for_selector(".vmissed, [data-again], .flash .word")
        print(" result:", page.inner_text("#review .word"))
    page.screenshot(path="v05-result.png")
    page.click("[data-back]")
    # spelling: right answer, then a wrong one with hint
    page.click("[data-mode=spell]")
    page.wait_for_selector("[data-typed]")
    word = page.evaluate("""() => document.querySelector('.vgame').innerText""")
    page.click("[data-hint]"); page.wait_for_selector(".vhint")
    page.fill("[data-typed]", "wrongword"); page.keyboard.press("Enter")
    page.wait_for_selector(".vtype .input.bad")
    page.screenshot(path="v06-spell.png")
    page.keyboard.press("Enter")
    page.wait_for_selector("[data-typed]:not([disabled])")
    page.click("[data-back]")
    # missed word now due today
    due = page.evaluate("""async () => { const { db } = await import('./js/db.js'); return (await db.all('vocab')).filter(w => w.due <= new Date().toISOString().slice(0,10)).length }""")
    print("due after games:", due)
    # listen mode exists (speech may be unavailable in headless)
    print("listen disabled:", page.locator("[data-mode=listen]").is_disabled())
    # mobile
    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(BASE + "#/vocab"); page.wait_for_selector(".vstats")
    page.screenshot(path="v07-mobile.png", full_page=True)
    sw = page.evaluate("document.documentElement.scrollWidth")
    print("mobile scrollWidth:", sw); assert sw <= 391
    b.close()
print("errors:", errors)
sys.exit(1 if errors else 0)
