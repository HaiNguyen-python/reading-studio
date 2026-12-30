// The reader: PDF pages (pdf.js) or a pasted article, highlights, the selection toolbar, search, outline,
// reading time, and the tool panel (panel.js) for AI help, notes, learning and related reading.
import { complete, inText, printedPage } from './cite.js';
import { db, getSettings, setSetting } from './db.js';
import { openPdf, allText, outline as pdfOutline, pdfjs, isTouch } from './pdf.js';
import { $, $$, esc, uid, debounce, toast, today, I, wordCount, keysDialog } from './util.js';
import { Panel } from './panel.js';
import { fetchDocFile, localFile, inCloud } from './files.js';
import { account } from './account.js';
import { langName, langShort } from './langs.js';

const COLORS = ['yellow', 'green', 'blue', 'pink'];
const READ_SECONDS = 20;
/** 75 -> "1 min", 5400 -> "1 h 30 min". */
export const fmtTime = (sec) => {
  const m = Math.round(sec / 60);
  if (m < 60) return `${Math.max(m, sec > 0 ? 1 : 0)} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};
const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
// Pictures of pages take memory (4 bytes a pixel). Safari on an iPad or iPhone stops drawing, or closes the page, at
// a few hundred MB, so tablets and phones keep fewer pages and slightly smaller pictures.
const LIMITS = isTouch() ? { pixels: 5e6, ratio: 2, pages: 6, near: 2, margin: 500 } : { pixels: 16e6, ratio: 2.5, pages: 14, near: 6, margin: 900 };

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** Merge selection rectangles that sit on the same line and touch, so one highlight is one bar per line. */
export function mergeRects(rects) {
  const sorted = rects.slice().sort((a, b) => a.p - b.p || a.y - b.y || a.x - b.x);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && last.p === r.p && Math.abs(last.y - r.y) < Math.min(last.h, r.h) * 0.6 && r.x <= last.x + last.w + 0.012) {
      const x2 = Math.max(last.x + last.w, r.x + r.w);
      const y1 = Math.min(last.y, r.y);
      const y2 = Math.max(last.y + last.h, r.y + r.h);
      last.x = Math.min(last.x, r.x); last.w = x2 - last.x; last.y = y1; last.h = y2 - y1;
    } else out.push({ ...r });
  }
  return out;
}

// ---------------------------------------------------------------- PDF view
class PdfView {
  constructor(r, pdf) {
    this.r = r;
    this.pdf = pdf;
    this.el = r.pagesEl;
    this.n = pdf.numPages;
    this.sizes = [];
    this.pages = [];
    this.zoom = 'fit';
    this.scale = 1;
    this.rendered = new Map(); // page -> { scale, task }
  }

  async init() {
    // The first pages and the pages around the bookmark are measured now, the rest in the background: a long book
    // opens at once. Until then a page is taken to be as large as page 1.
    const first = await this.measure(1);
    const sizes = Array.from({ length: this.n }, () => first);
    this.sizes = sizes;
    const start = Math.min(this.n, this.r.startPage || (this.r.doc && this.r.doc.lastPage) || 1);
    const now = new Set([2, 3, start - 2, start - 1, start, start + 1, start + 2].filter((p) => p > 1 && p <= this.n));
    await Promise.all([...now].map(async (p) => { sizes[p - 1] = await this.measure(p).catch(() => first); }));
    now.add(1);
    if (this.n > now.size) setTimeout(() => this.measureRest(now), 1200);
    this.maxW = Math.max(...sizes.map((s) => s.w));
    this.el.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (let i = 1; i <= this.n; i++) {
      const d = document.createElement('div');
      d.className = 'page';
      d.dataset.p = i;
      d.innerHTML = `<div class="ph">${i}</div><div class="hl-layer"></div><span class="num">${i}</span>`;
      frag.append(d);
      this.pages.push(d);
    }
    this.el.append(frag);
    this.io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) this.render(+e.target.dataset.p);
    }, { root: this.el, rootMargin: `${LIMITS.margin}px 0px` });
    this.layout();
    this.pages.forEach((d) => this.io.observe(d));
    this.onResize = debounce(() => { if (this.zoom === 'fit') this.setZoom('fit', true); }, 200);
    window.addEventListener('resize', this.onResize);
  }

  async measure(p) {
    const page = await this.pdf.getPage(p);
    const v = page.getViewport({ scale: 1 });
    return { w: v.width, h: v.height };
  }

  /** Measure the other pages; when some differ from page 1, correct the layout without moving the reader's place. */
  async measureRest(done) {
    let differs = false;
    for (let p = 1; p <= this.n && !this.gone; p++) {
      if (done.has(p)) continue;
      const s = await this.measure(p).catch(() => null);
      if (s && (Math.abs(s.w - this.sizes[p - 1].w) > 1 || Math.abs(s.h - this.sizes[p - 1].h) > 1)) { this.sizes[p - 1] = s; differs = true; }
      if (p % 10 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    if (!differs || this.gone) return;
    const maxW = Math.max(...this.sizes.map((s) => s.w));
    if (Math.abs(maxW - this.maxW) > 1 && this.zoom === 'fit') { this.maxW = maxW; this.setZoom('fit', true); return; }
    this.maxW = maxW;
    const top = this.pages[this.r.page - 1], y = top.offsetTop;
    this.layout();
    this.el.scrollTop += top.offsetTop - y;
  }

  fitScale() {
    const w = this.el.clientWidth - (window.innerWidth < 860 ? 8 : 40);
    return Math.max(0.3, Math.min(3, w / this.maxW));
  }

  layout() {
    this.scale = this.zoom === 'fit' ? this.fitScale() : this.zoom;
    this.pages.forEach((d, i) => {
      const s = this.sizes[i];
      d.style.width = `${Math.floor(s.w * this.scale)}px`;
      d.style.height = `${Math.floor(s.h * this.scale)}px`;
      d.style.setProperty('--scale-factor', this.scale);
    });
    this.r.updateZoomLabel();
  }

  setZoom(z, keep = true) {
    const page = this.r.page;
    const top = this.pages[page - 1];
    const within = top ? (this.el.scrollTop - top.offsetTop) / Math.max(1, top.offsetHeight) : 0;
    this.zoom = z;
    for (const [p, info] of this.rendered) { try { info.task && info.task.cancel(); } catch { /* done */ } this.clearPage(p); }
    this.rendered.clear();
    this.layout();
    if (keep && top) this.el.scrollTop = top.offsetTop + within * top.offsetHeight;
    this.renderVisible();
  }

  zoomStep(dir) {
    const cur = this.scale;
    const next = dir > 0 ? ZOOMS.find((z) => z > cur + 0.01) : [...ZOOMS].reverse().find((z) => z < cur - 0.01);
    if (next) this.setZoom(next);
  }

  renderVisible() {
    const top = this.el.scrollTop, bottom = top + this.el.clientHeight;
    this.pages.forEach((d, i) => { if (d.offsetTop + d.offsetHeight > top - LIMITS.margin && d.offsetTop < bottom + LIMITS.margin) this.render(i + 1); });
  }

  clearPage(p) {
    const d = this.pages[p - 1];
    if (!d) return;
    d.querySelectorAll('canvas').forEach((c) => { c.width = c.height = 0; }); // Safari gives the memory back only then
    d.querySelectorAll('canvas, .textLayer, .pfail').forEach((x) => x.remove());
    if (!d.querySelector('.ph')) d.insertAdjacentHTML('afterbegin', `<div class="ph">${p}</div>`);
  }

  async render(p) {
    const have = this.rendered.get(p);
    if (have && have.scale === this.scale) return;
    const scale = this.scale;
    const info = { scale, task: null };
    this.rendered.set(p, info);
    this.forgetFar(p);
    const d = this.pages[p - 1];
    try {
      const page = await this.pdf.getPage(p);
      if (this.rendered.get(p) !== info) return;
      const vp = page.getViewport({ scale });
      let ratio = Math.min(window.devicePixelRatio || 1, LIMITS.ratio) * (d.dataset.tries ? 0.6 : 1);
      if (vp.width * vp.height * ratio * ratio > LIMITS.pixels) ratio = Math.sqrt(LIMITS.pixels / (vp.width * vp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width * ratio);
      canvas.height = Math.floor(vp.height * ratio);
      const task = page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), viewport: vp, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : null });
      info.task = task;
      await task.promise;
      if (this.rendered.get(p) !== info) return;
      d.querySelectorAll('canvas, .textLayer, .ph, .pfail').forEach((x) => x.remove());
      delete d.dataset.tries;
      d.prepend(canvas);
      const tl = document.createElement('div');
      tl.className = 'textLayer';
      d.append(tl);
      const lib = await pdfjs();
      const layer = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport: vp });
      await layer.render();
      const end = document.createElement('div');
      end.className = 'endOfContent';
      tl.append(end);
      this.r.drawHighlights(p);
    } catch (e) {
      if (e && e.name === 'RenderingCancelledException') return;
      if (this.gone || this.rendered.get(p) !== info) return;
      this.rendered.delete(p);
      console.warn(`page ${p}`, e);
      // Out of memory or a broken read: free the other pages and try once more, smaller. Then ask the reader.
      const tries = +(d.dataset.tries || 0) + 1;
      d.dataset.tries = tries;
      if (tries === 1) { this.forgetFar(p, true); setTimeout(() => { if (!this.gone) this.render(p); }, 400); return; }
      if (!d.querySelector('.pfail')) d.insertAdjacentHTML('beforeend', '<button class="btn small pfail">Load this page again</button>');
    }
  }

  /** Keep memory low on long documents: free canvases far from the current page. */
  forgetFar(p, all = false) {
    if (!all && this.rendered.size < LIMITS.pages) return;
    for (const q of [...this.rendered.keys()]) {
      if (Math.abs(q - p) > LIMITS.near) { const info = this.rendered.get(q); try { info.task && info.task.cancel(); } catch { /* done */ } this.rendered.delete(q); this.clearPage(q); }
    }
  }

  pageEl(p) { return this.pages[p - 1]; }

  currentPage() {
    const mid = this.el.scrollTop + this.el.clientHeight * 0.35;
    let lo = 0, hi = this.pages.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (this.pages[m].offsetTop <= mid) lo = m; else hi = m - 1;
    }
    return lo + 1;
  }

  goto(p, y = 0) {
    const d = this.pages[Math.min(this.n, Math.max(1, p)) - 1];
    if (d) this.el.scrollTop = d.offsetTop - 12 + y * d.offsetHeight;
  }

  /** Normalized rectangles of the current selection, per page. */
  selectionRects(range) {
    const out = [];
    const rects = Array.from(range.getClientRects());
    for (const d of this.pages) {
      const b = d.getBoundingClientRect();
      if (b.bottom < -2000 || b.top > window.innerHeight + 2000) continue;
      for (const r of rects) {
        if (r.width < 1 || r.height < 1) continue;
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        if (cx < b.left || cx > b.right || cy < b.top || cy > b.bottom) continue;
        if (r.height > b.height * 0.2) continue; // the end-of-content block, not text
        out.push({ p: +d.dataset.p, x: (r.left - b.left) / b.width, y: (r.top - b.top) / b.height, w: r.width / b.width, h: r.height / b.height });
      }
    }
    return mergeRects(out);
  }

  destroy() {
    this.gone = true;
    window.removeEventListener('resize', this.onResize);
    if (this.io) this.io.disconnect();
    for (const info of this.rendered.values()) { try { info.task && info.task.cancel(); } catch { /* done */ } }
    try { this.pdf.destroy(); } catch { /* gone */ }
  }
}

// ---------------------------------------------------------------- article (pasted text) view
const PART_CHARS = 3200;
export function splitParts(text) {
  const paras = String(text).replace(/\r/g, '').split(/\n\s*\n|\n(?=\s{2,}|\t)/).map((p) => p.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
  const parts = [];
  let cur = [];
  let len = 0;
  for (const p of paras) {
    if (len && len + p.length > PART_CHARS) { parts.push(cur); cur = []; len = 0; }
    cur.push(p); len += p.length + 2;
  }
  if (cur.length) parts.push(cur);
  return parts.length ? parts : [['']];
}

class TextView {
  constructor(r, text) {
    this.r = r;
    this.el = r.pagesEl;
    this.parts = splitParts(text);
    this.n = this.parts.length;
  }

  async init() {
    const s = await getSettings();
    this.el.innerHTML = `<article class="article" style="--article-size:${s.articleSize}px">${this.parts.map((ps, i) =>
      `<h2 class="part">Part ${i + 1} of ${this.parts.length}</h2><div class="ptext" data-p="${i + 1}">${ps.map((p) => `<p>${esc(p)}</p>`).join('')}</div>`).join('')}</article>`;
    this.pages = $$('.ptext', this.el);
    this.r.updateZoomLabel();
  }

  texts() { return this.parts.map((ps) => ps.join('\n\n')); }
  pageEl(p) { return this.pages[p - 1]; }
  get scale() { return 1; }
  renderVisible() {}

  async zoomStep(dir) {
    const s = await getSettings();
    const size = Math.min(28, Math.max(14, s.articleSize + dir));
    await setSetting('articleSize', size);
    $('.article', this.el).style.setProperty('--article-size', `${size}px`);
    this.r.updateZoomLabel();
  }
  setZoom() {}

  currentPage() {
    const mid = this.el.scrollTop + this.el.clientHeight * 0.35;
    let cur = 1;
    for (const d of this.pages) if (d.offsetTop - 40 <= mid) cur = +d.dataset.p;
    return cur;
  }

  goto(p) {
    const d = this.pages[Math.min(this.n, Math.max(1, p)) - 1];
    if (d) this.el.scrollTop = d.offsetTop - 60;
  }

  /** Character offsets of the selection inside one part. */
  selectionSpan(range) {
    const d = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement).closest('.ptext');
    if (!d || !d.contains(range.endContainer)) return null;
    const pre = document.createRange();
    pre.selectNodeContents(d);
    pre.setEnd(range.startContainer, range.startOffset);
    const start = pre.toString().length;
    const len = range.toString().length;
    return { p: +d.dataset.p, start, len };
  }

  /** Wrap characters [start, start+len) of a part in <mark> elements. */
  mark(note) {
    const d = this.pageEl(note.page);
    if (!d || !note.len) return;
    const walker = document.createTreeWalker(d, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let pos = 0;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) { nodes.push({ n, from: pos, to: pos + n.data.length }); pos += n.data.length; }
    const end = note.start + note.len;
    for (const { n, from, to } of nodes) {
      if (to <= note.start || from >= end) continue;
      const a = Math.max(0, note.start - from), b = Math.min(n.data.length, end - from);
      if (b <= a) continue;
      let target = n;
      if (a > 0) target = target.splitText(a);
      if (b - a < target.data.length) target.splitText(b - a);
      const m = document.createElement('mark');
      m.className = `hlm ${note.color || 'yellow'}`;
      m.dataset.id = note.id;
      target.parentNode.insertBefore(m, target);
      m.append(target);
    }
  }

  clearMarks() {
    $$('mark.hlm', this.el).forEach((m) => { const p = m.parentNode; while (m.firstChild) p.insertBefore(m.firstChild, m); m.remove(); p.normalize(); });
  }

  destroy() {}
}

// ---------------------------------------------------------------- the reader screen
export class Reader {
  constructor(root, docId, onExit, startPage = 0) {
    this.root = root;
    this.docId = docId;
    this.startPage = startPage; // from a link such as #/read/<id>/12 (a note found by the library search)
    this.onExit = onExit;
    this.page = 1;
    this.notes = [];
    this.texts = null;
    this.activeAt = Date.now();
    this.pagesSeen = new Set();
  }

  async open() {
    const doc = await db.get('docs', this.docId);
    if (!doc) { toast('This document is no longer in your library.'); this.onExit(); return; }
    this.doc = doc;
    this.settings = await getSettings();
    document.body.classList.add('reading');
    document.title = `${doc.title} · Reading Studio`;
    this.root.onclick = null; // the home screen's click handler must not act inside the reader
    this.root.innerHTML = `
      <div class="reader">
        <div class="progress-line" style="width:0"></div>
        <header class="rbar">
          <button class="icon" data-act="back" title="Library (Esc)" aria-label="Back to library">${I.back}</button>
          <img class="brand-logo sm hide-sm" src="icons/logo-64.png" width="28" height="28" alt="HaiEduTech" data-act="back" title="Library">
          <button class="icon" data-act="side" title="Contents and search" aria-label="Contents and search">${I.list}</button>
          <div class="title">${esc(doc.title)}<small><span>${esc(doc.author || (doc.kind === 'text' ? 'Article' : 'PDF'))}</span><span class="rtime"></span></small></div>
          <div class="pageno"><input aria-label="Page" inputmode="numeric" value="1"><span class="of">/ <span class="total">…</span></span></div>
          <span class="sep hide-sm"></span>
          <button class="icon hide-sm" data-act="zout" title="Zoom out (−)" aria-label="Zoom out">${I.minus}</button>
          <span class="zoomv hide-sm">100%</span>
          <button class="icon hide-sm" data-act="zin" title="Zoom in (+)" aria-label="Zoom in">${I.plus}</button>
          ${doc.kind === 'pdf' ? '<button class="btn small quiet hide-sm" data-act="fit" title="Fit width">Fit</button>' : ''}
          <span class="sep hide-sm"></span>
          <button class="icon hide-sm" data-act="keys" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">${I.quiz}</button>
          <button class="icon" data-act="theme" title="Light, sepia or dark" aria-label="Change theme">${I.sun}</button>
          <button class="icon on" data-act="panel" title="Tools panel" aria-label="Tools panel">${I.panel}</button>
        </header>
        <div class="rbody">
          <aside class="side" hidden>
            <div class="toolbar" style="margin:4px 0 10px"><input class="input" id="find" type="search" placeholder="Search in document" aria-label="Search in document"></div>
            <div id="hits"></div>
            <h4>Reading progress</h4>
            <div class="readstat" id="readstat"></div>
            <div class="pagemap" id="pagemap" aria-label="Pages (green = read)"></div>
            <h4 id="olh" hidden>Contents</h4>
            <div id="outline"></div>
          </aside>
          <main class="pages" tabindex="0" aria-label="Document"><div class="opening"><div class="skeleton"><i></i><i></i><i></i><i style="width:60%"></i></div><div class="loading"><div class="spin"></div><span class="openmsg">Opening your document…</span></div></div></main>
          <aside class="tools" aria-label="Tools"></aside>
        </div>
      </div>`;
    this.pagesEl = $('.pages', this.root);
    this.side = $('.side', this.root);
    this.toolsEl = $('.tools', this.root);
    if (window.innerWidth < 860) { this.toolsEl.classList.add('closed'); $('[data-act="panel"]', this.root).classList.remove('on'); }
    this.bindBar();

    try {
      if (doc.kind === 'text') {
        const text = await db.get('files', doc.id);
        if (typeof text !== 'string' || !text) throw Object.assign(new Error('missing'), { code: 'missing' });
        this.view = new TextView(this, text || '');
      } else {
        this.view = await this.openFile(doc);
      }
      if (this.closed) { this.view.destroy(); return; }
      if (doc.kind === 'text') await this.view.init();
    } catch (e) {
      if (this.closed) return;
      console.warn('open', e);
      const why = e && e.name === 'PasswordException' ? 'This PDF is protected with a password, so it cannot be opened here.'
        : e && e.code === 'missing' ? (account.signedIn() ? 'This document is not on this device and not in your account yet. Open Reading Studio once on the device where you added it, then try again.' : 'This document is not on this device. Sign in to open the documents saved in your account.')
        : e && e.code === 'download' ? 'The document could not be downloaded from your account. Check your internet connection and try again.'
        : 'This file could not be opened.';
      this.pagesEl.innerHTML = `<div class="empty">${I.book}<p>${why}</p><button class="btn primary" data-act="again">Try again</button> <button class="btn" data-act="back">Back to library</button></div>`;
      return;
    }
    $('.total', this.root).textContent = this.view.n;
    this.readPages = new Set((doc.readPages || []).filter((p) => p >= 1 && p <= this.view.n));
    this.pageTime = {};
    this.renderReadMap();
    this.notes = await db.byDoc('notes', doc.id);
    this.drawAllHighlights();
    this.panel = new Panel(this, this.toolsEl);
    this.panel.mount();

    const start = Math.min(this.startPage || doc.lastPage || 1, this.view.n);
    requestAnimationFrame(() => { this.view.goto(start, doc.lastY || 0); this.onScroll(); });
    this.bindPages();
    // Reading the text of every page is heavy for a tablet: big books wait until the first pages are on the screen.
    // Search and the assistant start it at once when they need it.
    if (isTouch() || (doc.size || 0) > 20e6) this.textTimer = setTimeout(() => { if (!this.closed) this.loadTexts(); }, 6000);
    else this.loadTexts();
    this.loadOutline();
    this.timer = setInterval(() => this.tick(), 15000);
    this.onKey = (e) => this.key(e);
    document.addEventListener('keydown', this.onKey);
    this.onVis = () => { if (document.hidden) this.tick(true); };
    document.addEventListener('visibilitychange', this.onVis);
    await db.put('docs', { ...doc, openedAt: Date.now() });
  }

  /**
   * The PDF from this device, or from the account when it was added on another device. Safari sometimes cannot read
   * a file it kept earlier; then the copy in the account is downloaded once more.
   */
  async openFile(doc) {
    const say = (m) => { const el = $('.openmsg', this.root); if (el) el.textContent = m; };
    const download = async () => {
      if (!inCloud(doc)) throw Object.assign(new Error('missing'), { code: 'missing' });
      const mb = doc.size ? ` (${Math.max(1, Math.round(doc.size / 1048576))} MB)` : '';
      say(`Downloading from your account${mb}…`);
      const blob = await fetchDocFile(doc, (n, total) => { if (total > 1) say(`Downloading from your account${mb}… ${Math.round((n / total) * 100)}%`); }).catch(() => null);
      if (!blob) throw Object.assign(new Error('download'), { code: 'download' });
      say('Opening your document…');
      return blob;
    };
    const show = async (blob) => {
      const view = new PdfView(this, await openPdf(blob));
      try { await view.init(); } catch (e) { view.destroy(); throw e; }
      return view;
    };
    const kept = await localFile(doc.id);
    if (!kept) return show(await download());
    try { return await show(kept); } catch (e) {
      if ((e && e.name === 'PasswordException') || !inCloud(doc)) throw e;
      return show(await download());
    }
  }

  // ---------- text of the pages (for search and AI) ----------
  async loadTexts() {
    if (this.doc.kind === 'text') { this.texts = this.view.texts(); return this.texts; }
    const cached = await db.get('texts', this.doc.id);
    if (cached && cached.length === this.view.n) { this.texts = cached; this.checkScanned(); return cached; }
    if (!this.textsLoading) {
      this.textsLoading = allText(this.view.pdf).then(async (t) => {
        this.texts = t;
        await db.put('texts', t, this.doc.id).catch(() => {});
        this.checkScanned();
        return t;
      });
    }
    return this.textsLoading;
  }

  async getTexts() { return this.texts || this.loadTexts(); }

  checkScanned() {
    const total = this.texts.reduce((n, t) => n + t.length, 0);
    this.scanned = total < 40 * this.texts.length;
    if (this.scanned && this.panel) this.panel.scannedNotice();
  }

  /** Text of pages from..to with [p. N] markers, cut to max characters. */
  async rangeText(from, to, max = 30000, markers = true) {
    const t = await this.getTexts();
    let out = '';
    for (let p = Math.max(1, from); p <= Math.min(to, t.length); p++) {
      const chunk = (markers ? `[p. ${p}]\n` : '') + (t[p - 1] || '') + '\n\n';
      if (out.length + chunk.length > max) { out += chunk.slice(0, Math.max(0, max - out.length)); break; }
      out += chunk;
    }
    return out.trim();
  }

  /** Text around a quote on a page, for context. */
  async around(page, quote, chars = 700) {
    const t = (await this.getTexts())[page - 1] || '';
    const flat = norm(t);
    const q = norm(quote).slice(0, 60);
    const i = flat.indexOf(q);
    if (i < 0) return flat.slice(0, chars * 2);
    return flat.slice(Math.max(0, i - chars), i + q.length + chars);
  }

  async loadOutline() {
    if (this.doc.kind !== 'pdf') return;
    const items = await pdfOutline(this.view.pdf);
    if (!items.length) return;
    $('#olh', this.root).hidden = false;
    $('#outline', this.root).innerHTML = items.slice(0, 400).map((o) =>
      `<button class="o" data-page="${o.page || ''}" style="padding-left:${8 + o.depth * 14}px">${esc(o.title)}${o.page ? `<small>${o.page}</small>` : ''}</button>`).join('');
  }

  // ---------- top bar ----------
  bindBar() {
    if (this.onBarClick) this.root.removeEventListener('click', this.onBarClick); // opened again after an error
    this.root.addEventListener('click', this.onBarClick = (e) => {
      const failed = e.target.closest('.pfail');
      if (failed) { const d = failed.closest('.page'); failed.remove(); this.view.render(+d.dataset.p); return; }
      const b = e.target.closest('[data-act]');
      if (!b || !this.root.contains(b)) return;
      const act = b.dataset.act;
      if (act === 'again') this.open();
      else if (act === 'back') this.exit();
      else if (act === 'zin') this.view && this.view.zoomStep(1);
      else if (act === 'zout') this.view && this.view.zoomStep(-1);
      else if (act === 'fit') this.view && this.view.setZoom('fit');
      else if (act === 'panel') this.togglePanel();
      else if (act === 'side') { this.side.hidden = !this.side.hidden; b.classList.toggle('on', !this.side.hidden); if (!this.side.hidden) $('#find', this.root).focus(); }
      else if (act === 'theme') this.cycleTheme();
      else if (act === 'keys') keysDialog();
    });
    const title = $('.rbar .title', this.root);
    title.title = 'Click to rename';
    title.addEventListener('click', () => {
      if ($('input', title)) return;
      const inp = document.createElement('input');
      inp.value = this.doc.title;
      inp.setAttribute('aria-label', 'Document title');
      title.firstChild.replaceWith(inp);
      inp.focus(); inp.select();
      const done = async (save) => {
        const v = inp.value.trim().slice(0, 200);
        if (save && v) { this.doc.title = v; const d = await db.get('docs', this.doc.id); if (d) { d.title = v; await db.put('docs', d); } document.title = `${v} · Reading Studio`; }
        inp.replaceWith(document.createTextNode(this.doc.title));
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.dataset.cancel = '1'; inp.blur(); } e.stopPropagation(); });
      inp.addEventListener('blur', () => done(!inp.dataset.cancel), { once: true });
    });
    const input = $('.pageno input', this.root);
    input.addEventListener('change', () => { const p = parseInt(input.value, 10); if (p) this.goto(p); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    this.side.addEventListener('click', (e) => {
      const o = e.target.closest('[data-page]');
      if (o && o.dataset.page) { this.goto(+o.dataset.page); if (window.innerWidth < 1100) { this.side.hidden = true; } }
    });
    $('#find', this.root).addEventListener('input', debounce((e) => this.search(e.target.value), 250));
  }

  togglePanel(force) {
    const open = force !== undefined ? force : (window.innerWidth < 860 ? this.toolsEl.classList.contains('closed') : this.toolsEl.hidden);
    if (window.innerWidth < 860) { this.toolsEl.hidden = false; this.toolsEl.classList.toggle('closed', !open); } else this.toolsEl.hidden = !open;
    $('[data-act="panel"]', this.root).classList.toggle('on', open);
    if (this.view && this.view.zoom === 'fit') setTimeout(() => this.view.setZoom('fit'), 50);
  }

  async cycleTheme() {
    const order = ['light', 'sepia', 'dark'];
    const next = order[(order.indexOf(this.settings.theme) + 1) % order.length];
    await setSetting('theme', next);
    document.documentElement.dataset.theme = next;
    toast(`Theme: ${next}`);
  }

  updateZoomLabel() {
    const z = $('.zoomv', this.root);
    if (!z || !this.view) return;
    if (this.doc.kind === 'text') z.textContent = `${this.settings.articleSize}px`;
    else z.textContent = `${Math.round(this.view.scale * 100)}%`;
  }

  async search(q) {
    const hits = $('#hits', this.root);
    q = q.trim();
    if (q.length < 2) { hits.innerHTML = ''; return; }
    hits.innerHTML = '<div class="loading tiny"><div class="spin"></div>Searching…</div>';
    const t = await this.getTexts();
    const needle = q.toLowerCase();
    const out = [];
    for (let i = 0; i < t.length && out.length < 200; i++) {
      const low = t[i].toLowerCase();
      let k = low.indexOf(needle);
      while (k >= 0 && out.length < 200) {
        const s = t[i].slice(Math.max(0, k - 40), k + q.length + 50).replace(/\s+/g, ' ');
        out.push({ p: i + 1, s, k: Math.min(40, k) });
        k = low.indexOf(needle, k + needle.length);
      }
    }
    hits.innerHTML = out.length
      ? `<h4>${out.length}${out.length === 200 ? '+' : ''} results</h4>${out.map((h) => `<button class="o hit" data-page="${h.p}">${esc(h.s.slice(0, h.k))}<mark>${esc(h.s.slice(h.k, h.k + q.length))}</mark>${esc(h.s.slice(h.k + q.length))}<small>p. ${h.p}</small></button>`).join('')}`
      : `<p class="muted tiny" style="padding:0 8px">No results${this.scanned ? ' (this PDF has no text layer)' : ''}.</p>`;
  }

  // ---------- pages, selection and highlights ----------
  bindPages() {
    this.onScroll = () => {
      this.activeAt = Date.now();
      const p = this.view.currentPage();
      if (p !== this.page) {
        const prev = $(`#pagemap .cur`, this.root);
        if (prev) prev.classList.remove('cur');
        const cur = $(`#pagemap [data-page="${p}"]`, this.root);
        if (cur) cur.classList.add('cur');
        this.page = p;
        $('.pageno input', this.root).value = p;
        this.pagesSeen.add(p);
        if (this.panel) this.panel.pageChanged(p);
      }
      const max = this.pagesEl.scrollHeight - this.pagesEl.clientHeight;
      $('.progress-line', this.root).style.width = `${max > 0 ? (this.pagesEl.scrollTop / max) * 100 : 100}%`;
      this.savePos();
    };
    this.savePos = debounce(() => this.savePosition(), 800);
    this.pagesEl.addEventListener('scroll', this.onScroll, { passive: true });
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => this.pagesEl.addEventListener(ev, () => { this.activeAt = Date.now(); }, { passive: true }));

    // pdf.js text selection works best when the end-of-content block follows the pointer.
    this.pagesEl.addEventListener('pointerdown', (e) => {
      const tl = e.target.closest && e.target.closest('.textLayer');
      if (tl) tl.classList.add('selecting');
      this.hideSelbar();
    });
    const up = () => {
      $$('.textLayer.selecting', this.pagesEl).forEach((t) => t.classList.remove('selecting'));
      setTimeout(() => this.checkSelection(), 10);
    };
    document.addEventListener('pointerup', this.onUp = up);
    document.addEventListener('selectionchange', this.onSel = debounce(() => {
      if (matchMedia('(pointer: coarse)').matches) this.checkSelection();
    }, 350));
    this.pagesEl.addEventListener('click', (e) => this.clickHighlight(e));
  }

  checkSelection() {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) { this.hideSelbar(); return; }
    const range = sel.getRangeAt(0);
    if (!this.pagesEl.contains(range.commonAncestorContainer)) return;
    const text = norm(sel.toString());
    if (!text) { this.hideSelbar(); return; }
    let info;
    if (this.doc.kind === 'text') {
      const span = this.view.selectionSpan(range);
      if (!span) { this.hideSelbar(); return; }
      info = { text, page: span.p, start: span.start, len: span.len };
    } else {
      const rects = this.view.selectionRects(range);
      if (!rects.length) { this.hideSelbar(); return; }
      info = { text, page: rects[0].p, rects };
    }
    this.selection = info;
    this.showSelbar(range.getBoundingClientRect(), info);
  }

  showSelbar(box, info) {
    this.hideSelbar();
    const short = wordCount(info.text) <= 4 && info.text.length <= 50;
    const bar = document.createElement('div');
    bar.className = 'selbar';
    bar.setAttribute('role', 'toolbar');
    bar.innerHTML = `${COLORS.map((c) => `<button class="sw ${c}" data-c="${c}" title="Highlight ${c}" aria-label="Highlight ${c}"></button>`).join('')}
      <span class="div"></span>
      <button data-a="note" title="Highlight and add a note">${I.note}<span>Note</span></button>
      <button data-a="translate" title="Translate into ${esc(langName(this.settings.target))} (T)">${I.translate}<span>Translate · ${langShort(this.settings.target)}</span></button>
      ${short ? `<button data-a="define" title="Look up the word">${I.word}<span>Define</span></button>` : `<button data-a="explain" title="Explain in context">${I.bulb}<span>Explain</span></button>`}
      <button data-a="ask" title="Ask AI about this">${I.chat}<span>Ask</span></button>
      ${short ? `<button data-a="save" title="Save to vocabulary">${I.plus}<span>Word</span></button>` : ''}
      <button data-a="copy" title="Copy the quote with its citation">${I.quote}<span>Cite</span></button>`;
    document.body.append(bar);
    const bw = bar.offsetWidth, bh = bar.offsetHeight;
    let x = box.left + box.width / 2 - bw / 2;
    let y = box.top - bh - 10;
    if (y < 60) y = box.bottom + 10;
    x = Math.max(8, Math.min(window.innerWidth - bw - 8, x));
    y = Math.max(8, Math.min(window.innerHeight - bh - 8, y));
    bar.style.left = `${x}px`;
    bar.style.top = `${y}px`;
    bar.addEventListener('pointerdown', (e) => e.preventDefault());
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const sel = this.selection;
      if (b.dataset.c) this.addHighlight(sel, b.dataset.c);
      else this.selAction(b.dataset.a, sel);
    });
    this.selbar = bar;
  }

  hideSelbar() { if (this.selbar) { this.selbar.remove(); this.selbar = null; } }

  async selAction(a, sel) {
    if (!sel) return;
    this.hideSelbar();
    if (a === 'note') {
      const n = await this.addHighlight(sel, 'yellow', true);
      this.togglePanel(true);
      this.panel.show('notes', n.id);
      return;
    }
    if (a === 'copy') {
      // With citation details (Cite tab): the quote with its in-text citation in the chosen style and the printed
      // page number. Without them: the title and the PDF page.
      const m = this.doc.meta && complete(this.doc.meta) ? this.doc.meta : null;
      const ref = m
        ? `“${sel.text}” ${inText(m, this.settings.citeStyle || 'apa', { page: this.doc.kind === 'pdf' ? printedPage(m, sel.page) : '' })}`
        : `"${sel.text}" (${this.doc.title}${this.doc.kind === 'pdf' ? `, p. ${sel.page}` : ''})`;
      try { await navigator.clipboard.writeText(ref); toast(m ? 'Quote copied with its citation' : 'Copied with page reference. Add citation details in the Cite tab for full citations.'); } catch { toast('Copy is blocked in this browser'); }
      return;
    }
    if (a === 'save') { getSelection().removeAllRanges(); this.panel.saveWordFromSelection(sel); return; }
    getSelection().removeAllRanges();
    this.togglePanel(true);
    this.panel.selection(a, sel);
  }

  async addHighlight(sel, color, quiet = false) {
    if (!sel) return null;
    const note = {
      id: uid(), docId: this.doc.id, kind: 'highlight', page: sel.page, color, text: sel.text.slice(0, 6000), note: '', tr: '',
      rects: sel.rects ? sel.rects.map((r) => [r.p, +r.x.toFixed(5), +r.y.toFixed(5), +r.w.toFixed(5), +r.h.toFixed(5)]) : null,
      start: sel.start, len: sel.len, at: Date.now(),
    };
    await db.put('notes', note);
    this.notes.push(note);
    getSelection().removeAllRanges();
    this.hideSelbar();
    this.drawNote(note);
    if (this.panel) this.panel.notesChanged();
    if (!quiet) toast('Highlighted');
    return note;
  }

  drawAllHighlights() {
    if (this.doc.kind === 'text') { this.view.clearMarks(); this.notes.filter((n) => n.kind === 'highlight').sort((a, b) => a.start - b.start).forEach((n) => this.view.mark(n)); return; }
    const pages = new Set();
    this.notes.forEach((n) => (n.rects || []).forEach((r) => pages.add(r[0])));
    pages.forEach((p) => this.drawHighlights(p));
  }

  drawNote(n) {
    if (this.doc.kind === 'text') { this.view.mark(n); return; }
    new Set((n.rects || []).map((r) => r[0])).forEach((p) => this.drawHighlights(p));
  }

  drawHighlights(p) {
    if (this.doc.kind === 'text') return;
    const d = this.view.pageEl(p);
    if (!d) return;
    const layer = $('.hl-layer', d);
    layer.innerHTML = '';
    for (const n of this.notes) {
      if (n.kind !== 'highlight' || !n.rects) continue;
      n.rects.forEach((r, k) => {
        if (r[0] !== p) return;
        const el = document.createElement('div');
        el.className = `hl ${n.color}${n.note && k === 0 ? ' has-note' : ''}`;
        el.dataset.id = n.id;
        el.style.cssText = `left:${r[1] * 100}%;top:${r[2] * 100}%;width:${r[3] * 100}%;height:${r[4] * 100}%`;
        layer.append(el);
      });
    }
  }

  redraw(n) {
    if (this.doc.kind === 'text') this.drawAllHighlights();
    else if (n && n.rects) new Set(n.rects.map((r) => r[0])).forEach((p) => this.drawHighlights(p));
  }

  clickHighlight(e) {
    const sel = getSelection();
    if (sel && !sel.isCollapsed) return;
    let id = null;
    const m = e.target.closest && e.target.closest('mark.hlm');
    if (m) id = m.dataset.id;
    else {
      const d = e.target.closest && e.target.closest('.page');
      if (!d) return;
      const b = d.getBoundingClientRect();
      const x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height;
      const p = +d.dataset.p;
      const hit = this.notes.find((n) => n.rects && n.rects.some((r) => r[0] === p && x >= r[1] && x <= r[1] + r[3] && y >= r[2] && y <= r[2] + r[4]));
      if (hit) id = hit.id;
    }
    if (!id) return;
    this.togglePanel(true);
    this.panel.show('notes', id);
  }

  flash(id) {
    const els = $$(`[data-id="${CSS.escape(id)}"]`, this.pagesEl);
    els.forEach((el) => { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2600); });
  }

  gotoNote(n) {
    if (n.rects && n.rects.length) this.view.goto(n.page, Math.max(0, n.rects[0][2] - 0.15));
    else if (this.doc.kind === 'text') {
      this.view.goto(n.page);
      const m = $(`mark[data-id="${CSS.escape(n.id)}"]`, this.pagesEl);
      if (m) this.pagesEl.scrollTop += m.getBoundingClientRect().top - this.pagesEl.getBoundingClientRect().top - 120;
    } else this.view.goto(n.page);
    setTimeout(() => this.flash(n.id), 350);
  }

  goto(p) { this.view.goto(p); setTimeout(() => this.onScroll(), 60); }

  key(e) {
    if (document.querySelector('dialog[open]')) return;
    if (e.target.closest('input, textarea, select, [contenteditable]')) return;
    if (e.ctrlKey || e.metaKey) {
      if (e.key === 'f') { e.preventDefault(); this.side.hidden = false; $('#find', this.root).focus(); }
      else if (e.key === '=' || e.key === '+') { e.preventDefault(); this.view.zoomStep(1); }
      else if (e.key === '-') { e.preventDefault(); this.view.zoomStep(-1); }
      return;
    }
    if (e.key === '?') { keysDialog(); return; }
    if (e.key === 'Escape') { if (this.selbar) this.hideSelbar(); else this.exit(); }
    else if (e.key === '+' || e.key === '=') this.view.zoomStep(1);
    else if (e.key === '-') this.view.zoomStep(-1);
    else if (e.key === 'ArrowRight') this.goto(this.page + 1);
    else if (e.key === 'ArrowLeft') this.goto(this.page - 1);
    else if (this.selection && this.selbar) {
      if (e.key === 'h') this.addHighlight(this.selection, 'yellow');
      else if (e.key === 't') this.selAction('translate', this.selection);
      else if (e.key === 'n') this.selAction('note', this.selection);
    }
  }

  // ---------- reading time ----------
  async tick(final = false) {
    const now = Date.now();
    const last = this.lastTick || now;
    this.lastTick = now;
    const active = !document.hidden && now - this.activeAt < 90000;
    const sec = active ? Math.min(30, (now - last) / 1000) : 0;
    if (!sec && !final) return;
    // A page counts as read after READ_SECONDS of active reading on it.
    let newly = 0;
    if (sec && this.readPages) {
      const p = this.page;
      this.pageTime[p] = (this.pageTime[p] || 0) + sec;
      if (this.pageTime[p] >= READ_SECONDS && !this.readPages.has(p)) { this.readPages.add(p); newly++; this.markRead(p); }
    }
    const day = today();
    const rec = (await db.get('days', day)) || { day, seconds: 0, pages: 0, docs: [] };
    rec.seconds += sec;
    rec.pages = (rec.pages || 0) + newly;
    if (!rec.docs.includes(this.doc.id)) rec.docs.push(this.doc.id);
    this.pagesSeen.clear();
    await db.put('days', rec);
    const doc = await db.get('docs', this.doc.id);
    if (doc) {
      doc.seconds = (doc.seconds || 0) + sec;
      if (this.readPages) doc.readPages = [...this.readPages].sort((a, b) => a - b);
      doc.lastReadAt = Date.now();
      await db.put('docs', doc);
      this.doc.seconds = doc.seconds;
      this.doc.readPages = doc.readPages;
    }
    this.renderReadStat();
  }

  /** The page map in the side panel: every page as a small square, green when read. */
  renderReadMap() {
    const map = $('#pagemap', this.root);
    if (!map || !this.view) return;
    const label = this.doc.kind === 'pdf' ? 'Page' : 'Part';
    map.innerHTML = Array.from({ length: this.view.n }, (_, i) => `<button class="pm${this.readPages.has(i + 1) ? ' read' : ''}${i + 1 === this.page ? ' cur' : ''}" data-page="${i + 1}" title="${label} ${i + 1}${this.readPages.has(i + 1) ? ' · read' : ''}">${this.view.n <= 400 ? i + 1 : ''}</button>`).join('');
    for (const p of this.readPages) this.markRead(p, false);
    this.renderReadStat();
  }

  markRead(p, updateMap = true) {
    const el = this.view && this.view.pageEl(p);
    if (el) el.classList.add('read');
    if (updateMap) { const b = $(`#pagemap [data-page="${p}"]`, this.root); if (b) { b.classList.add('read'); b.title += ' · read'; } }
  }

  renderReadStat() {
    const n = this.view ? this.view.n : 0;
    const r = this.readPages ? this.readPages.size : 0;
    const st = $('#readstat', this.root);
    if (st) st.innerHTML = `<b>${r} / ${n}</b> ${this.doc.kind === 'pdf' ? 'pages' : 'parts'} read · ${fmtTime(this.doc.seconds || 0)} reading time<div class="bar"><i style="width:${n ? Math.round((r / n) * 100) : 0}%"></i></div>`;
    const t = $('.rbar .rtime', this.root);
    if (t) t.textContent = this.doc.seconds >= 60 ? ` · ${fmtTime(this.doc.seconds)} read · ${r}/${n} ${this.doc.kind === 'pdf' ? 'pages' : 'parts'}` : '';
  }

  async savePosition() {
    const doc = await db.get('docs', this.doc.id);
    if (!doc) return;
    doc.lastPage = this.page;
    const d = this.view.pageEl(this.page);
    doc.lastY = d && this.doc.kind === 'pdf' ? Math.max(0, (this.pagesEl.scrollTop - d.offsetTop) / Math.max(1, d.offsetHeight)) : 0;
    doc.maxPage = Math.max(doc.maxPage || 1, this.page);
    doc.pages = this.view.n;
    await db.put('docs', doc);
  }

  async exit() {
    await this.tick(true).catch(() => {});
    await this.savePosition().catch(() => {});
    this.destroy();
    this.onExit();
  }

  destroy() {
    this.closed = true;
    clearTimeout(this.textTimer);
    clearInterval(this.timer);
    this.hideSelbar();
    document.removeEventListener('keydown', this.onKey);
    this.root.removeEventListener('click', this.onBarClick);
    document.removeEventListener('visibilitychange', this.onVis);
    document.removeEventListener('pointerup', this.onUp);
    document.removeEventListener('selectionchange', this.onSel);
    if (this.view) this.view.destroy();
    if (this.panel) this.panel.destroy();
    document.body.classList.remove('reading');
  }
}
