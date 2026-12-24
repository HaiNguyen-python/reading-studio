"""Citations: details from a DOI (Crossref mocked), styles, quote with citation, notes export, tags, library and
notes search, the Cite page (copy, BibTeX/RIS export, import, add by DOI, duplicates)."""
import json, os, time
from playwright.sync_api import sync_playwright
BASE = "http://localhost:8150/"
errors = []
OUT = os.environ.get("OUT", ".")
CROSSREF = {"message": {"type": "journal-article", "title": ["Retrieval practice produces more learning than elaborative studying with concept mapping"],
  "author": [{"given": "Jeffrey D.", "family": "Karpicke"}, {"given": "Janell R.", "family": "Blunt"}],
  "issued": {"date-parts": [[2011, 2, 11]]}, "container-title": ["Science"], "volume": "331", "issue": "6018", "page": "772-775",
  "publisher": "AAAS", "DOI": "10.1126/science.1199327"}}
CROSSREF2 = {"message": {"type": "book-chapter", "title": ["Test-enhanced learning"], "author": [{"given": "Henry L.", "family": "Roediger"}],
  "issued": {"date-parts": [[2008]]}, "container-title": ["Handbook of learning"], "page": "10-20", "publisher": "Elsevier", "DOI": "10.1000/chapter.1"}}
BIB = """@article{lopez2023deep,
  author = {Lopez, Ana and Chen, Bo},
  title = {{Deep RL for student success}},
  journal = {Computers {\\&} Education},
  year = {2023}, volume = {190}, pages = {104--118},
  doi = {10.1000/xyz}
}
@book{brown2014make, author = {Brown, Peter C. and Roediger, Henry L. and McDaniel, Mark A.}, title = {Make it stick}, publisher = {Harvard University Press}, year = 2014}
"""

def crossref(route):
    url = route.request.url
    body = CROSSREF2 if "chapter" in url else CROSSREF
    route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(body))

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1400, "height": 900}, permissions=["clipboard-read", "clipboard-write"], bypass_csp=True)
    page = ctx.new_page()
    page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.route("https://api.crossref.org/**", crossref)
    page.route("https://api.openalex.org/**", lambda r: r.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body='{"meta":{"count":0},"results":[]}'))
    page.goto(BASE)
    page.wait_for_selector(".hero")
    page.set_input_files("#file", "sample.pdf")
    page.wait_for_selector(".page .textLayer span", timeout=20000)
    time.sleep(0.5)

    # Cite tab: empty details, then fill from a DOI
    page.click("[data-tab=cite]")
    page.wait_for_selector("[data-citeform]")
    page.fill("[data-citeform] [name=doi]", "https://doi.org/10.1126/science.1199327")
    page.click("[data-citeform] [data-citedoi]")
    page.wait_for_function("document.querySelector('.cite-ref') && document.querySelector('.cite-ref').textContent.includes('Karpicke, J. D., & Blunt, J. R. (2011)')")
    ref = page.inner_text(".cite-out .cite-ref")
    assert "Science, 331(6018), 772–775. https://doi.org/10.1126/science.1199327" in ref, ref
    # Page offset: PDF page 1 is printed page 772
    page.fill("[data-citeform] [name=firstPage]", "772")
    page.fill("[data-citeform] [name=tags]", "thesis, memory")
    time.sleep(0.8)
    intext = page.inner_text(".cite-inline code")
    assert intext == "(Karpicke & Blunt, 2011, p. 772)", intext
    page.screenshot(path=f"{OUT}/c1-cite-tab.png")
    # Other styles
    for st, want in [("mla", "(Karpicke and Blunt 772)"), ("ieee", "[1, p. 772]"), ("chicago", "(Karpicke and Blunt 2011, 772)")]:
        page.select_option("[data-citestyle]", st)
        page.wait_for_function(f"document.querySelector('.cite-inline code').textContent === {json.dumps(want)}")
    page.select_option("[data-citestyle]", "apa")
    page.wait_for_function("document.querySelector('.cite-inline code').textContent.includes('&')")
    with page.expect_download() as d:
        page.click("[data-citeexp=bib]")
    bib = open(d.value.path(), encoding="utf-8").read()
    assert "@article{karpicke2011retrieval" in bib and "pages = {772--775}" in bib, bib

    # Quote with citation from the selection toolbar
    page.evaluate("""() => {
      const spans=[...document.querySelectorAll('.page[data-p="1"] .textLayer span')].filter(s=>s.textContent.trim());
      const r=document.createRange(); r.setStart(spans[3].firstChild,0); r.setEnd(spans[5].firstChild, spans[5].firstChild.length);
      const s=getSelection(); s.removeAllRanges(); s.addRange(r);
      document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));
    }""")
    page.wait_for_selector(".selbar")
    page.click(".selbar [data-a=copy]")
    time.sleep(0.3)
    clip = page.evaluate("navigator.clipboard.readText()")
    assert clip.startswith("“") and clip.endswith("(Karpicke & Blunt, 2011, p. 772)"), clip
    print("quote:", clip[:90])
    # Highlight + export notes with citations
    page.evaluate("""() => {
      const spans=[...document.querySelectorAll('.page[data-p="1"] .textLayer span')].filter(s=>s.textContent.trim());
      const r=document.createRange(); r.setStart(spans[6].firstChild,0); r.setEnd(spans[7].firstChild, spans[7].firstChild.length);
      const s=getSelection(); s.removeAllRanges(); s.addRange(r);
      document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));
    }""")
    page.wait_for_selector(".selbar")
    page.click(".selbar .sw.green")
    page.click("[data-tab=notes]")
    page.wait_for_selector(".note textarea")
    page.fill(".note textarea", "spaced retrieval matters")
    time.sleep(0.6)
    with page.expect_download() as d:
        page.click("[data-export]")
    md = open(d.value.path(), encoding="utf-8").read()
    assert "**Reference (APA 7):** Karpicke, J. D., & Blunt, J. R. (2011)." in md and "(Karpicke & Blunt, 2011, p. 772)" in md, md
    # Back to library: tags, search by author and inside notes
    page.click("[data-act=back]")
    page.wait_for_selector(".doc")
    assert page.locator(".tagbar [data-tagf=thesis]").count() == 1
    page.fill("[data-libq]", "karpicke")
    page.wait_for_function("document.querySelectorAll('#docs .doc').length === 1")
    page.fill("[data-libq]", "spaced retrieval")
    page.wait_for_selector(".notehit")
    page.screenshot(path=f"{OUT}/c2-library-search.png")
    href = page.get_attribute(".notehit", "href")
    assert href.endswith("/1"), href

    # Cite page: import BibTeX, add by DOI, duplicate, export
    page.goto(BASE + "#/cite")
    page.wait_for_selector(".cite-row")
    page.set_input_files("[data-importref]", files=[{"name": "zotero.bib", "mimeType": "application/x-bibtex", "buffer": BIB.encode()}])
    page.wait_for_function("document.querySelectorAll('.cite-row').length === 3")
    page.fill("[data-adddoi] [name=doi]", "10.1000/chapter.1")
    page.click("[data-adddoi] button")
    page.wait_for_function("document.querySelectorAll('.cite-row').length === 4")
    page.fill("[data-adddoi] [name=doi]", "10.1126/science.1199327")
    page.click("[data-adddoi] button")
    page.wait_for_function("document.querySelectorAll('.cite-row').length === 5")
    assert page.locator(".cite-row .chip.warn", has_text="Duplicate").count() == 2
    texts = page.locator(".cite-row .cite-ref").all_inner_texts()
    assert any(t.startswith("Roediger, H. L. (2008). Test-enhanced learning. In Handbook of learning (pp. 10–20). Elsevier.") for t in texts), texts
    assert any("Lopez, A., & Chen, B. (2023). Deep RL for student success. Computers & Education, 190, 104–118." in t for t in texts), texts
    page.screenshot(path=f"{OUT}/c3-cite-page.png", full_page=True)
    page.click("[data-bibcopy]")
    time.sleep(0.3)
    clip = page.evaluate("navigator.clipboard.readText()")
    lines = [l for l in clip.split("\n\n") if l]
    assert len(lines) == 5 and lines[0].startswith("Brown"), lines
    page.select_option("[data-bibstyle]", "ieee")
    page.wait_for_function("document.querySelector('.cite-row .cite-ref').textContent.startsWith('[1]')")
    with page.expect_download() as d:
        page.click("[data-bibexp=ris]")
    ris = open(d.value.path(), encoding="utf-8").read()
    assert ris.count("TY  - ") == 5 and "AU  - Karpicke, Jeffrey D." in ris, ris
    # Phone width
    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(BASE + "#/cite")
    page.wait_for_selector(".cite-row")
    page.screenshot(path=f"{OUT}/c4-cite-phone.png", full_page=True)
    sw = page.evaluate("document.scrollingElement.scrollWidth")
    assert sw <= 392, sw
    b.close()

errors = [e for e in errors if "favicon" not in e]
print("errors:", errors)
assert not errors
print("cite tests passed")
