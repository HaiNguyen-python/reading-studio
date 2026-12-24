// Tool panel of the reader: Assistant (translate, explain, summarize, ask), Notes, Learn (vocabulary,
// comprehension questions, summary practice), Related (scholarly search with OpenAlex) and Cite (citation details,
// references and in-text citations in six styles, BibTeX / RIS export).
import { ai, aiMessage, freeDefine, freeTranslate, usage } from './ai.js';
import { account } from './account.js';
import { db, getSettings, setSetting } from './db.js';
import { searchWorks } from './related.js';
import { STYLES, TYPES, complete, findDoi, findIsbn, fromDoc, fromPaper, inText, lookupDoi, nameLine, printedPage, reference, referenceHtml, splitName, toBibTeX, toCSL, toRIS } from './cite.js';
import { $, $$, esc, uid, toast, paras, debounce, download, fileSafe, I, today } from './util.js';
import { langName, langShort, langOptions, dirAttr } from './langs.js';

const TABS = [
  ['assistant', 'Assistant', I.sparkle],
  ['notes', 'Notes', I.note],
  ['learn', 'Learn', I.word],
  ['related', 'Related', I.globe],
  ['cite', 'Cite', I.quote],
];
const langLabels = (target) => ({ en: 'EN', vi: langShort(target), both: `EN + ${langShort(target)}` });

const list = (items) => (items && items.length ? `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
const termsHtml = (terms) => (terms && terms.length
  ? `<h5>Key terms</h5><div class="terms">${terms.map((t) => `<div><b>${esc(t.term)}</b>: ${esc(t.vi)}${t.note ? ` <span class="muted">· ${esc(t.note)}</span>` : ''}</div>`).join('')}</div>`
  : '');

export class Panel {
  constructor(reader, el) {
    this.r = reader;
    this.el = el;
    this.tab = 'assistant';
    this.chat = [];
    this.relatedState = null;
  }

  async mount() {
    this.s = await getSettings();
    this.tab = TABS.some((t) => t[0] === this.s.panel) ? this.s.panel : 'assistant';
    // "Add details" on the Cite page opens the reader straight on the Cite tab.
    try { if (sessionStorage.getItem('rs.openTab') === 'cite') { this.tab = 'cite'; sessionStorage.removeItem('rs.openTab'); } } catch { /* ignore */ }
    this.el.innerHTML = `
      <div class="grab"></div>
      <nav class="ttabs" role="tablist">${TABS.map(([id, label, icon]) => `<button class="tab" role="tab" data-tab="${id}">${icon}<span>${label}</span>${id === 'notes' ? '<span class="count"></span>' : ''}</button>`).join('')}
        <span class="grow"></span><button class="icon" data-close title="Close panel" aria-label="Close panel">${I.x}</button></nav>
      <div class="tbody"></div>
      <div class="tfoot" hidden></div>`;
    this.el.__panel = this;
    this.body = $('.tbody', this.el);
    this.foot = $('.tfoot', this.el);
    this.el.addEventListener('click', (e) => this.click(e));
    this.el.addEventListener('input', (e) => this.input(e));
    $('.grab', this.el).addEventListener('click', () => this.r.togglePanel(false));
    this.feed = []; // assistant results (newest first), kept while the document is open
    this.show(this.tab);
    this.notesChanged();
  }

  destroy() {}

  show(tab, focusId) {
    this.tab = tab;
    setSetting('panel', tab);
    $$('.ttabs .tab', this.el).forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    this.foot.hidden = true;
    if (tab === 'assistant') this.renderAssistant();
    else if (tab === 'notes') this.renderNotes(focusId);
    else if (tab === 'learn') this.renderLearn();
    else if (tab === 'related') this.renderRelated();
    else if (tab === 'cite') this.renderCite();
  }

  pageChanged() {
    const lbl = $$('[data-pg]', this.el);
    lbl.forEach((x) => { x.textContent = this.r.page; });
  }

  notesChanged() {
    const c = $('[data-tab="notes"] .count', this.el);
    if (c) c.textContent = this.r.notes.length ? this.r.notes.length : '';
    if (this.tab === 'notes') this.renderNotes();
  }

  scannedNotice() {
    if (this.tab === 'assistant') this.renderAssistant();
  }

  signinBox() {
    if (account.signedIn()) return '';
    return `<div class="signin-box"><p><b>Sign in to use the AI tools.</b> Your HaiEduTech account works here. Reading, highlights and notes work without an account; quick translation and the English dictionary also work without signing in.</p>
      <div class="qa"><button class="btn primary small" data-signin="google">${I.google} Continue with Google</button><button class="btn small" data-signin>HaiEduTech account</button></div>
      <button class="btn primary small" data-signin>Sign in with HaiEduTech</button></div>`;
  }

  // ------------------------------------------------------------ Assistant
  renderAssistant() {
    const s = this.s;
    const scanned = this.r.scanned
      ? '<div class="res"><b class="err">No text found.</b><p class="tiny muted">This PDF looks like scanned images, so search and AI tools cannot read it. Try a version with selectable text.</p></div>'
      : '';
    this.body.innerHTML = `
      ${this.signinBox()}
      ${scanned}
      <div class="qa">
        <button class="btn small" data-sum="page">${I.sparkle} Summarize ${this.r.doc.kind === 'pdf' ? 'page' : 'part'} <span data-pg>${this.r.page}</span></button>
        <button class="btn small" data-sum="range">${this.r.doc.kind === 'pdf' ? 'Pages…' : 'Parts…'}</button>
        <button class="btn small" data-sum="doc">Whole document</button>
      </div>
      <form class="toolbar" data-rangeform hidden style="margin:0">
        <span class="muted tiny">${this.r.doc.kind === 'pdf' ? 'Pages' : 'Parts'}</span>
        <input class="input" name="from" type="number" min="1" max="${this.r.view.n}" value="${this.r.page}" style="width:80px" aria-label="From page">
        <span class="muted tiny">to</span>
        <input class="input" name="to" type="number" min="1" max="${this.r.view.n}" value="${Math.min(this.r.view.n, this.r.page + 4)}" style="width:80px" aria-label="To page">
        <button class="btn small primary">Summarize</button>
      </form>
      <div class="toolbar" style="margin:0">
        <span class="muted tiny">Answer in</span>
        <div class="seg" role="group" aria-label="Answer language">${Object.entries(langLabels(s.target)).map(([k, v]) => `<button data-lang="${k}" class="${s.lang === k ? 'on' : ''}">${v}</button>`).join('')}</div>
      </div>
      <div class="toolbar" style="margin:0">
        <label class="muted tiny" for="target-lang">Translate into</label>
        <select class="input sel-lang" id="target-lang" data-target aria-label="Translate into">${langOptions(s.target)}</select>
        ${usage.remaining !== null ? `<span class="chip" title="AI requests left today">${usage.remaining} left today</span>` : ''}
      </div>
      <div id="feed">${this.feed.length ? '' : `<p class="muted tiny">Select text in the document to translate it into ${esc(langName(s.target))}, explain it or ask about it. Shortcuts: <span class="kbd">T</span> translate, <span class="kbd">H</span> highlight, <span class="kbd">N</span> note.</p>`}</div>`;
    const feed = $('#feed', this.body);
    this.feed.forEach((card) => feed.append(card));
    this.foot.hidden = false;
    this.foot.innerHTML = `<form class="toolbar" style="margin:0;flex-wrap:nowrap" data-askform>
      <input class="input" name="q" placeholder="Ask about this document…" aria-label="Ask about this document" autocomplete="off">
      <button class="btn primary" aria-label="Ask">${I.chat}</button></form>
      ${this.chatContext ? `<div class="tiny muted" style="margin-top:6px">About: “${esc(this.chatContext.text.slice(0, 80))}${this.chatContext.text.length > 80 ? '…' : ''}” <button class="btn small quiet" data-clearctx>✕</button></div>` : ''}`;
    $('[data-askform]', this.foot).addEventListener('submit', (e) => {
      e.preventDefault();
      const q = e.target.q.value.trim();
      if (q) { e.target.q.value = ''; this.ask(q); }
    });
  }

  /** Add a result card to the top of the assistant feed and return it. */
  card(kind, quote) {
    if (this.tab !== 'assistant') this.show('assistant');
    const el = document.createElement('div');
    el.className = 'res';
    el.innerHTML = `<div class="rh"><b>${esc(kind)}</b><span class="grow"></span><button class="icon" data-dismiss aria-label="Remove">${I.x}</button></div>
      ${quote ? `<blockquote>${esc(quote)}</blockquote>` : ''}<div class="rc"><div class="loading"><div class="spin"></div>Working…</div></div>`;
    this.feed.unshift(el);
    if (this.feed.length > 30) this.feed.length = 30;
    const feed = $('#feed', this.body);
    if (feed) { if (!this.feed[1]) feed.innerHTML = ''; feed.prepend(el); }
    this.body.scrollTop = 0;
    return $('.rc', el);
  }

  fail(rc, e, retry) {
    const msg = aiMessage(e);
    rc.innerHTML = `<p class="err">${esc(msg)}</p>${e && e.code === 'signin' ? '<button class="btn primary small" data-signin>Sign in with HaiEduTech</button>' : ''}`;
    if (retry && e && e.code !== 'signin' && e.code !== 'limit') {
      const b = document.createElement('button');
      b.className = 'btn small';
      b.textContent = 'Try again';
      b.onclick = retry;
      rc.append(b);
    }
  }

  async selection(action, sel) {
    if (action === 'translate') return this.translate(sel);
    if (action === 'explain') return this.explain(sel);
    if (action === 'define') return this.define(sel);
    if (action === 'ask') {
      this.chatContext = sel;
      this.show('assistant');
      const i = $('[data-askform] input', this.foot);
      if (i) { i.placeholder = 'Ask about the selected text…'; i.focus(); }
    }
  }

  async translate(sel) {
    if (sel.text.length > 4000) { toast('Select less text to translate (up to about one page).'); return; }
    const target = this.s.target || 'vi';
    const rc = this.card(langName(target), sel.text);
    const run = async () => {
      rc.innerHTML = '<div class="loading"><div class="spin"></div>Translating…</div>';
      if (!account.signedIn()) {
        try {
          const t = await freeTranslate(sel.text, target);
          rc.innerHTML = `<div class="vi"${dirAttr(target)}>${paras(t)}</div><p class="tiny muted">Quick machine translation (MyMemory). Sign in for an accurate academic translation with key terms.</p>
            <div class="acts"><button class="btn small" data-savetr>${I.note} Save to notes</button><button class="btn small primary" data-signin>Sign in for AI</button></div>`;
          this.bindSave(rc, sel, t);
        } catch (e) { this.fail(rc, e, run); }
        return;
      }
      try {
        const context = await this.r.around(sel.page, sel.text);
        const r = await ai('translate', { text: sel.text, context, title: this.r.doc.title });
        rc.innerHTML = `<div class="vi"${dirAttr(target)}>${paras(r.translation)}</div>
          ${r.simple_en ? `<h5>In simpler English</h5><p>${esc(r.simple_en)}</p>` : ''}
          ${termsHtml(r.terms)}
          <div class="acts"><button class="btn small" data-savetr>${I.note} Save to notes</button>${(r.terms || []).length ? `<button class="btn small" data-saveterms>${I.plus} Save terms as words</button>` : ''}</div>`;
        this.bindSave(rc, sel, r.translation, r.terms);
      } catch (e) { this.fail(rc, e, run); }
    };
    run();
  }

  bindSave(rc, sel, tr, terms) {
    const b = $('[data-savetr]', rc);
    if (b) b.onclick = async () => {
      let n = this.r.notes.find((x) => x.kind === 'highlight' && x.text === sel.text && x.page === sel.page);
      if (!n) n = await this.r.addHighlight(sel, 'blue', true);
      if (!n) return;
      n.tr = tr;
      await db.put('notes', n);
      this.notesChanged();
      b.disabled = true;
      b.innerHTML = `${I.check} Saved`;
    };
    const t = $('[data-saveterms]', rc);
    if (t) t.onclick = async () => {
      for (const x of terms) await this.addWord({ word: x.term, vi: x.vi, en: x.note, example: '', page: sel.page });
      t.disabled = true;
      t.innerHTML = `${I.check} ${terms.length} words saved`;
    };
  }

  async explain(sel) {
    const rc = this.card('Explain', sel.text);
    const run = async () => {
      rc.innerHTML = '<div class="loading"><div class="spin"></div>Thinking…</div>';
      try {
        const context = await this.r.around(sel.page, sel.text, 900);
        const r = await ai('explain', { text: sel.text.slice(0, 4000), context, title: this.r.doc.title });
        const lang = this.s.lang;
        rc.innerHTML = `${r.key_idea ? `<p><b>${esc(r.key_idea)}</b></p>` : ''}
          ${lang !== 'vi' ? paras(r.explanation_en) : ''}
          ${lang !== 'en' ? `<div class="vi">${paras(r.explanation_vi)}</div>` : ''}
          ${termsHtml(r.terms)}
          <div class="acts"><button class="btn small" data-savetr>${I.note} Save to notes</button></div>`;
        this.bindSave(rc, sel, lang === 'en' ? r.explanation_en : r.explanation_vi);
      } catch (e) { this.fail(rc, e, run); }
    };
    run();
  }

  async define(sel) {
    const word = sel.text.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
    const rc = this.card('Word', '');
    const run = async () => {
      rc.innerHTML = '<div class="loading"><div class="spin"></div>Looking up…</div>';
      if (account.signedIn()) {
        try {
          const context = await this.r.around(sel.page, sel.text, 300);
          const r = await ai('define', { text: word, context });
          rc.innerHTML = `<h3 style="font-size:1.3rem">${esc(r.word || word)} <span class="muted tiny">${esc(r.pos)} ${esc(r.ipa)}</span></h3>
            <p class="vi"><b>${esc(r.meaning_vi)}</b></p><p>${esc(r.meaning_en)}</p>
            ${r.example ? `<p class="muted"><i>${esc(r.example)}</i></p>` : ''}
            ${r.collocations.length ? `<h5>Collocations</h5><p>${r.collocations.map(esc).join(' · ')}</p>` : ''}
            ${r.word_family.length ? `<h5>Word family</h5><p>${r.word_family.map(esc).join(' · ')}</p>` : ''}
            <div class="acts"><button class="btn small primary" data-addword>${I.plus} Save word</button></div>`;
          const ctx = await this.r.around(sel.page, sel.text, 120);
          $('[data-addword]', rc).onclick = async (e) => {
            await this.addWord({ word: r.word || word, pos: r.pos, vi: r.meaning_vi, en: r.meaning_en, example: ctx, page: sel.page });
            e.target.closest('button').disabled = true;
          };
          return;
        } catch (e) { if (e.code !== 'signin') { this.fail(rc, e, run); return; } }
      }
      try {
        const [d, vi] = await Promise.all([freeDefine(word).catch(() => null), freeTranslate(word).catch(() => '')]);
        if (!d && !vi) { rc.innerHTML = '<p class="muted">No dictionary entry found.</p>'; return; }
        rc.innerHTML = `<h3 style="font-size:1.3rem">${esc((d && d.word) || word)} <span class="muted tiny">${esc((d && d.ipa) || '')}</span></h3>
          ${vi ? `<p class="vi"><b>${esc(vi)}</b></p>` : ''}
          ${d ? d.senses.map((x) => `<p><span class="chip">${esc(x.pos)}</span> ${esc(x.def)}${x.example ? ` <i class="muted">${esc(x.example)}</i>` : ''}</p>`).join('') : ''}
          <p class="tiny muted">Free dictionary (dictionaryapi.dev) and MyMemory. Sign in for the meaning in this context.</p>
          <div class="acts"><button class="btn small primary" data-addword>${I.plus} Save word</button></div>`;
        const ctx = await this.r.around(sel.page, sel.text, 120);
        $('[data-addword]', rc).onclick = async (e) => {
          await this.addWord({ word: (d && d.word) || word, pos: d && d.senses[0] ? d.senses[0].pos : '', vi, en: d && d.senses[0] ? d.senses[0].def : '', example: ctx, page: sel.page });
          e.target.closest('button').disabled = true;
        };
      } catch (e) { this.fail(rc, e, run); }
    };
    run();
  }

  async saveWordFromSelection(sel) {
    const word = sel.text.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
    const ctx = await this.r.around(sel.page, sel.text, 120);
    let vi = '';
    try { vi = account.signedIn() ? (await ai('define', { text: word, context: ctx })).meaning_vi : await freeTranslate(word); } catch { /* save without meaning */ }
    await this.addWord({ word, vi, en: '', example: ctx, page: sel.page });
  }

  async addWord(w) {
    const all = await db.all('vocab');
    if (all.some((x) => x.word.toLowerCase() === String(w.word).toLowerCase())) { toast(`"${w.word}" is already in your words`); return; }
    await db.put('vocab', { id: uid(), word: w.word, pos: w.pos || '', vi: w.vi || '', en: w.en || '', example: (w.example || '').slice(0, 400), docId: this.r.doc.id, docTitle: this.r.doc.title, page: w.page || this.r.page, due: today(), ivl: 0, ease: 2.5, reps: 0, at: Date.now() });
    toast(`Saved "${w.word}" to your words`);
    if (this.tab === 'learn') this.renderLearn();
  }

  async summarize(kind) {
    const doc = this.r.doc;
    const n = this.r.view.n;
    let from = this.r.page, to = this.r.page;
    if (kind === 'range') {
      const f = $('[data-rangeform]', this.body);
      if (f && f.hidden) { f.hidden = false; f.from.focus(); return; }
      if (!f) return;
      from = Math.max(1, Math.min(n, parseInt(f.from.value, 10) || 1));
      to = Math.max(1, Math.min(n, parseInt(f.to.value, 10) || from));
      if (to < from) [from, to] = [to, from];
      f.hidden = true;
    }
    if (kind === 'doc') { from = 1; to = n; }
    const label = from === to ? `Summary · ${doc.kind === 'pdf' ? 'page' : 'part'} ${from}` : `Summary · ${from === 1 && to === n ? 'whole document' : `pages ${from}–${to}`}`;
    const rc = this.card(label, '');
    const lang = this.s.lang;
    const run = async () => {
      rc.innerHTML = '<div class="loading"><div class="spin"></div>Reading…</div>';
      try {
        const texts = await this.r.getTexts();
        const total = texts.slice(from - 1, to).reduce((a, t) => a + t.length, 0);
        if (total < 40) { rc.innerHTML = '<p class="muted">There is no text on these pages to summarize.</p>'; return; }
        let r;
        if (total <= 34000) {
          const text = await this.r.rangeText(from, to, 36000, from !== to);
          r = await ai('summarize', { text, title: doc.title, lang, scope: from === to ? 'page' : from === 1 && to === n ? 'document' : 'pages' });
        } else {
          // Long range: summarize parts of about 28,000 characters, then combine the part summaries.
          const chunks = [];
          let cur = { from, to: from, len: 0 };
          for (let p = from; p <= to; p++) {
            const len = texts[p - 1].length;
            if (cur.len && cur.len + len > 28000) { chunks.push(cur); cur = { from: p, to: p, len: 0 }; }
            cur.to = p; cur.len += len;
          }
          chunks.push(cur);
          if (chunks.length > 12) { rc.innerHTML = `<p>This is a long document (${chunks.length} parts). Summarize up to about 300 pages at a time: use <b>Pages…</b> and choose a chapter.</p>`; return; }
          const parts = [];
          for (let i = 0; i < chunks.length; i++) {
            rc.innerHTML = `<div class="loading"><div class="spin"></div>Reading part ${i + 1} of ${chunks.length} (pages ${chunks[i].from}–${chunks[i].to})…</div>`;
            const c = chunks[i];
            const pr = await ai('summarize', { text: await this.r.rangeText(c.from, c.to, 36000), title: doc.title, lang: 'en', scope: 'chunk' });
            parts.push(`[Pages ${c.from}-${c.to}]\n${pr.summary}\nKey points: ${(pr.key_points || []).join('; ')}${pr.findings && pr.findings.length ? `\nFindings: ${pr.findings.join('; ')}` : ''}`);
          }
          rc.innerHTML = '<div class="loading"><div class="spin"></div>Putting it together…</div>';
          r = await ai('summarize', { text: parts.join('\n\n').slice(0, 36000), title: doc.title, lang, scope: 'combine' });
        }
        rc.innerHTML = this.summaryHtml(r, lang) + `<div class="acts"><button class="btn small" data-savesum>${I.note} Save to notes</button><button class="btn small" data-copysum>${I.copy} Copy</button></div>`;
        const plain = `${label}\n\n${r.summary}${r.summary_vi ? `\n\n${r.summary_vi}` : ''}\n\nKey points:\n${(r.key_points || []).map((x) => `- ${x}`).join('\n')}`;
        $('[data-savesum]', rc).onclick = async (e) => {
          await this.addFreeNote(plain, from);
          e.target.closest('button').disabled = true;
        };
        $('[data-copysum]', rc).onclick = () => navigator.clipboard.writeText(plain).then(() => toast('Copied'), () => toast('Copy is blocked'));
      } catch (e) { this.fail(rc, e, run); }
    };
    run();
  }

  summaryHtml(r, lang) {
    const research = [
      r.research_question && `<h5>Aim / research question</h5><p>${esc(r.research_question)}</p>`,
      r.method && `<h5>Method</h5><p>${esc(r.method)}</p>`,
      r.findings && r.findings.length && `<h5>Findings</h5>${list(r.findings)}`,
      r.limitations && r.limitations.length && `<h5>Limitations</h5>${list(r.limitations)}`,
    ].filter(Boolean).join('');
    return `${r.tldr ? `<p><b>${esc(r.tldr)}</b></p>` : ''}
      ${lang !== 'vi' ? paras(r.summary) : ''}
      ${lang !== 'en' && r.summary_vi ? `<div class="vi">${paras(r.summary_vi)}</div>` : ''}
      ${r.key_points && r.key_points.length ? `<h5>Key points</h5>${list(r.key_points)}` : ''}
      ${research}${termsHtml(r.terms)}`;
  }

  /** Pages most related to a question (simple word overlap), as text with [p. N] markers. */
  async passagesFor(question) {
    const texts = await this.r.getTexts();
    const total = texts.reduce((a, t) => a + t.length, 0);
    if (total <= 30000) return this.r.rangeText(1, texts.length, 32000);
    const stop = new Set('the a an of to in on for and or is are was were be by with as at from that this what which who how why when does do did it its their there about into than then them they these those can could would should may might'.split(' '));
    const words = (question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !stop.has(w));
    const scores = texts.map((t, i) => {
      const low = t.toLowerCase();
      let s = 0;
      for (const w of words) { let k = low.indexOf(w); let c = 0; while (k >= 0 && c < 20) { c++; k = low.indexOf(w, k + w.length); } s += c ? 1 + Math.log(c) : 0; }
      if (Math.abs(i + 1 - this.r.page) <= 1) s += 0.8; // the reader is probably asking about where they are
      return { p: i + 1, s };
    });
    const chosen = scores.filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 14).map((x) => x.p);
    if (!chosen.includes(this.r.page)) chosen.unshift(this.r.page);
    chosen.sort((a, b) => a - b);
    let out = '';
    for (const p of chosen) {
      const chunk = `[p. ${p}]\n${texts[p - 1]}\n\n`;
      if (out.length + chunk.length > 32000) break;
      out += chunk;
    }
    return out.trim();
  }

  async ask(question) {
    const ctxSel = this.chatContext;
    this.chatContext = null;
    const rc = this.card('Answer', ctxSel ? ctxSel.text : '');
    rc.parentElement.classList.add('chat');
    rc.insertAdjacentHTML('beforebegin', `<div class="q">${esc(question)}</div>`);
    if (this.tab === 'assistant') this.renderAssistant();
    const lang = this.s.lang;
    const run = async () => {
      rc.innerHTML = '<div class="loading"><div class="spin"></div>Reading the document…</div>';
      try {
        let text;
        if (ctxSel) {
          const around = await this.r.around(ctxSel.page, ctxSel.text, 1500);
          text = `[p. ${ctxSel.page}]\nSelected text: "${ctxSel.text.slice(0, 3000)}"\n\nAround it: ${around}`;
        } else text = await this.passagesFor(question);
        const r = await ai('ask', { question, text, title: this.r.doc.title, lang, history: this.chat.slice(-4) }, { cache: !this.chat.length });
        this.chat.push({ q: question, a: (r.answer || '').slice(0, 1400) });
        rc.innerHTML = `${lang !== 'vi' || !r.answer_vi ? paras(r.answer) : ''}
          ${r.answer_vi && lang !== 'en' ? `<div class="vi">${paras(r.answer_vi)}</div>` : ''}
          ${r.quotes && r.quotes.length ? `<h5>From the text</h5>${r.quotes.map((q) => `<blockquote>${esc(q)}</blockquote>`).join('')}` : ''}
          ${r.pages && r.pages.length ? `<div class="acts">${r.pages.map((p) => `<button class="btn small" data-goto="${p}">p. ${p}</button>`).join('')}</div>` : ''}
          <div class="acts"><button class="btn small" data-saveqa>${I.note} Save to notes</button></div>`;
        $('[data-saveqa]', rc).onclick = async (e) => {
          await this.addFreeNote(`Q: ${question}\nA: ${r.answer}${r.answer_vi ? `\n${r.answer_vi}` : ''}`, (r.pages && r.pages[0]) || this.r.page);
          e.target.closest('button').disabled = true;
        };
      } catch (e) { this.fail(rc, e, run); }
    };
    run();
  }

  // ------------------------------------------------------------ Notes
  async addFreeNote(text, page) {
    const n = { id: uid(), docId: this.r.doc.id, kind: 'note', page: page || this.r.page, color: 'free', text: '', note: text, tr: '', at: Date.now() };
    await db.put('notes', n);
    this.r.notes.push(n);
    this.notesChanged();
    toast('Saved to notes');
    return n;
  }

  renderNotes(focusId) {
    const notes = this.r.notes.slice().sort((a, b) => a.page - b.page || (a.rects && b.rects ? a.rects[0][2] - b.rects[0][2] : 0) || a.at - b.at);
    const filter = this.noteFilter || 'all';
    const shown = notes.filter((n) => filter === 'all' || (filter === 'notes' ? n.note : n.color === filter));
    const pg = this.r.doc.kind === 'pdf' ? 'p.' : 'part';
    const keepScroll = this.body.scrollTop;
    this.body.innerHTML = `
      <div class="toolbar" style="margin:0">
        <select class="input" style="width:auto" data-nfilter aria-label="Show">
          ${[['all', 'All'], ['notes', 'With notes'], ['yellow', 'Yellow'], ['green', 'Green'], ['blue', 'Blue'], ['pink', 'Pink'], ['free', 'Page notes']].map(([v, l]) => `<option value="${v}" ${v === filter ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <span class="grow"></span>
        <button class="btn small" data-newnote>${I.plus} Page note</button>
        <button class="btn small" data-export title="Download notes as Markdown">${I.download} Export</button>
      </div>
      ${shown.length ? '' : `<div class="empty"><p>${notes.length ? 'No notes match this filter.' : 'Select text and pick a colour to highlight it. Your highlights and notes appear here.'}</p></div>`}
      ${shown.map((n) => `
        <div class="note ${n.kind === 'note' ? 'free' : n.color}${n.id === focusId ? ' active' : ''}" data-nid="${n.id}">
          <div class="nh"><button class="btn small quiet" data-goto-note title="Go to this place">${pg} ${n.page}</button><span class="grow"></span>
            ${n.kind === 'highlight' ? `<select data-color aria-label="Colour" class="btn small quiet">${['yellow', 'green', 'blue', 'pink'].map((c) => `<option ${c === n.color ? 'selected' : ''}>${c}</option>`).join('')}</select>
            <button class="icon" data-trnote title="Translate" aria-label="Translate">${I.translate}</button>` : ''}
            <button class="icon" data-delnote title="Delete" aria-label="Delete">${I.trash}</button></div>
          ${n.text ? `<q data-goto-note>${esc(n.text.length > 600 ? `${n.text.slice(0, 600)}…` : n.text)}</q>` : ''}
          <textarea rows="${n.note ? Math.min(8, n.note.split('\n').length + 1) : 1}" placeholder="Add a note…" data-notetext aria-label="Note">${esc(n.note || '')}</textarea>
          ${n.tr ? `<div class="tr">${esc(n.tr)}</div>` : ''}
        </div>`).join('')}`;
    this.body.scrollTop = keepScroll;
    if (focusId) {
      const el = $(`[data-nid="${CSS.escape(focusId)}"]`, this.body);
      if (el) { el.scrollIntoView({ block: 'center' }); const t = $('textarea', el); if (t && !t.value) t.focus(); }
    }
  }

  saveNoteText = debounce(async (id, value) => {
    const n = this.r.notes.find((x) => x.id === id);
    if (!n) return;
    const had = !!n.note;
    n.note = value;
    await db.put('notes', n);
    if (had !== !!value) this.r.redraw(n);
  }, 400);

  exportNotes() {
    const d = this.r.doc;
    const pg = d.kind === 'pdf' ? 'p.' : 'part';
    const notes = this.r.notes.slice().sort((a, b) => a.page - b.page || a.at - b.at);
    // With citation details, every quote carries its in-text citation (printed page numbers) and the reference
    // heads the file, ready to paste into a paper.
    const m = d.meta && complete(d.meta) ? d.meta : null;
    const style = this.s.citeStyle || 'apa';
    const cite = (page) => (m ? ` ${inText(m, style, { page: d.kind === 'pdf' ? printedPage(m, page) : '' })}` : '');
    const md = [
      `# ${d.title}`,
      d.author ? `*${d.author}*` : '',
      m ? `\n**Reference (${STYLES.find((x) => x[0] === style)[1]}):** ${reference(m, style)}\n` : '',
      `Reading notes from HaiEduTech Reading Studio, ${new Date().toLocaleDateString()}.`,
      '',
      ...notes.map((n) => {
        const lines = [];
        if (n.text) lines.push(`- **${pg} ${n.page}** (${n.kind === 'note' ? 'note' : n.color}): "${n.text.replace(/\s+/g, ' ')}"${cite(n.page)}`);
        else lines.push(`- **${pg} ${n.page}** (note)`);
        if (n.note) lines.push(...n.note.split('\n').map((l, i) => (i === 0 ? `  - Note: ${l}` : `    ${l}`)));
        if (n.tr) lines.push(`  - ${langName(this.s.target)}: ${n.tr.replace(/\s+/g, ' ')}`);
        return lines.join('\n');
      }),
    ].join('\n');
    download(`${fileSafe(d.title)}-notes.md`, md, 'text/markdown');
  }

  // ------------------------------------------------------------ Learn
  async renderLearn() {
    const words = (await db.byDoc('vocab', this.r.doc.id)).sort((a, b) => b.at - a.at);
    const pg = this.r.doc.kind === 'pdf' ? 'page' : 'part';
    this.body.innerHTML = `
      ${this.signinBox()}
      <div class="res">
        <div class="rh"><b>Practise reading</b></div>
        <p class="tiny muted">Build academic reading skills with the text you are reading now.</p>
        <div class="qa">
          <button class="btn small" data-learn="vocab">${I.word} Key words on ${pg} <span data-pg>${this.r.page}</span></button>
          <button class="btn small" data-learn="quiz">${I.quiz} Check my understanding</button>
          <button class="btn small" data-learn="practice">${I.pen} Summary practice</button>
        </div>
        <div class="toolbar" style="margin:10px 0 0"><span class="muted tiny">Your level</span>
          <div class="seg">${['b1', 'b2', 'c1', 'c2'].map((l) => `<button data-level="${l}" class="${this.s.level === l ? 'on' : ''}">${l.toUpperCase()}</button>`).join('')}</div></div>
      </div>
      <div id="learnout"></div>
      <div class="section-head" style="margin:6px 0 0"><h3 style="font-size:1.05rem">Words from this document</h3><span class="chip">${words.length}</span><span class="grow"></span><a class="btn small quiet" href="#/vocab">Review all</a></div>
      ${words.length ? words.map((w) => `<div class="note free"><div class="nh"><b style="color:var(--ink);font-size:1rem">${esc(w.word)}</b> <span>${esc(w.pos)}</span><span class="grow"></span><button class="icon" data-delword="${w.id}" aria-label="Delete word">${I.trash}</button></div>
          ${w.vi ? `<div class="tr" style="margin:0">${esc(w.vi)}</div>` : ''}${w.en ? `<div class="tiny muted">${esc(w.en)}</div>` : ''}</div>`).join('')
        : '<p class="muted tiny">Select a word and press <b>Word</b> or <b>Define</b> to save it. Saved words come back for review on the Vocabulary page.</p>'}`;
  }

  learnCard(title) {
    const out = $('#learnout', this.body);
    out.innerHTML = `<div class="res"><div class="rh"><b>${esc(title)}</b><span class="grow"></span><button class="icon" data-clearlearn aria-label="Close">${I.x}</button></div><div class="rc"><div class="loading"><div class="spin"></div>Working…</div></div></div>`;
    return $('.rc', out);
  }

  async learnText() {
    const t = await this.r.rangeText(this.r.page, Math.min(this.r.view.n, this.r.page + 1), 14000, false);
    return t.length < 300 ? this.r.rangeText(this.r.page, Math.min(this.r.view.n, this.r.page + 3), 14000, false) : t;
  }

  async learnVocab() {
    const rc = this.learnCard(`Key words · ${this.r.doc.kind === 'pdf' ? 'page' : 'part'} ${this.r.page}`);
    const run = async () => {
      try {
        const text = await this.r.rangeText(this.r.page, this.r.page, 14000, false);
        const r = await ai('vocab', { text, level: this.s.level, title: this.r.doc.title });
        if (!r.items.length) { rc.innerHTML = '<p class="muted">No words found on this page.</p>'; return; }
        rc.innerHTML = r.items.map((w, i) => `<div style="padding:8px 0;border-bottom:1px solid var(--line)">
          <div style="display:flex;gap:8px;align-items:center"><b>${esc(w.word)}</b><span class="chip">${esc(w.pos)}</span><span class="grow" style="flex:1"></span><button class="btn small" data-vw="${i}">${I.plus} Save</button></div>
          <div class="vi">${esc(w.meaning_vi)}</div><div class="tiny muted">${esc(w.meaning_en)}${w.why ? ` · ${esc(w.why)}` : ''}</div>
          ${w.example ? `<div class="tiny" style="margin-top:3px"><i>${esc(w.example)}</i></div>` : ''}</div>`).join('')
          + '<div class="acts"><button class="btn small primary" data-vw="all">Save all</button></div>';
        rc.onclick = async (e) => {
          const b = e.target.closest('[data-vw]');
          if (!b) return;
          const items = b.dataset.vw === 'all' ? r.items : [r.items[+b.dataset.vw]];
          for (const w of items) await this.addWord({ word: w.word, pos: w.pos, vi: w.meaning_vi, en: w.meaning_en, example: w.example, page: this.r.page });
          if (b.dataset.vw === 'all') this.renderLearn(); else b.disabled = true;
        };
      } catch (e) { this.fail(rc, e, run); }
    };
    run();
  }

  async learnQuiz() {
    const rc = this.learnCard('Check my understanding');
    const run = async () => {
      try {
        const text = await this.learnText();
        const r = await ai('quiz', { text, count: 5, title: this.r.doc.title }, { cache: false });
        if (!r.questions.length) { rc.innerHTML = '<p class="muted">Could not make questions from this text.</p>'; return; }
        let score = 0, done = 0;
        rc.innerHTML = `<div class="quiz">${r.questions.map((q, i) => `<div class="qq" data-q="${i}" style="margin-bottom:14px">
            <p><b>${i + 1}.</b> ${esc(q.question)} <span class="chip">${esc(q.skill)}</span></p>
            ${q.type === 'short'
              ? `<textarea class="input" rows="2" placeholder="Your answer"></textarea><button class="btn small" data-show="${i}" style="margin-top:6px">Show model answer</button>`
              : q.options.map((o, k) => `<button class="opt" data-o="${k}">${esc(o)}</button>`).join('')}
            <div class="ex" hidden></div></div>`).join('')}<p class="score muted tiny"></p></div>`;
        rc.onclick = (e) => {
          const o = e.target.closest('.opt');
          const sh = e.target.closest('[data-show]');
          const qq = e.target.closest('.qq');
          if (!qq || qq.dataset.done) return;
          const q = r.questions[+qq.dataset.q];
          if (o) {
            const k = +o.dataset.o;
            $$('.opt', qq).forEach((b, j) => { b.disabled = true; if (j === q.answer) b.classList.add('right'); });
            if (k !== q.answer) o.classList.add('wrong'); else score++;
          } else if (sh) {
            sh.remove();
          } else return;
          qq.dataset.done = '1';
          done++;
          const ex = $('.ex', qq);
          ex.hidden = false;
          ex.innerHTML = `${q.model_answer ? `<b>Model answer:</b> ${esc(q.model_answer)}<br>` : ''}${esc(q.explanation)}`;
          const mcq = r.questions.filter((x) => x.type !== 'short').length;
          if (done === r.questions.length) $('.score', rc).innerHTML = `Score: <b>${score} / ${mcq}</b>. <button class="btn small" data-again>New questions</button>`;
        };
        rc.addEventListener('click', (e) => { if (e.target.closest('[data-again]')) this.learnQuiz(); });
      } catch (e) { this.fail(rc, e, run); }
    };
    run();
  }

  learnPractice() {
    const rc = this.learnCard('Summary practice');
    const pg = this.r.doc.kind === 'pdf' ? 'page' : 'part';
    rc.innerHTML = `<p class="tiny muted">Read ${pg} ${this.r.page}${this.r.page < this.r.view.n ? ` (and ${this.r.page + 1})` : ''}, then summarize the main ideas in your own words (3–5 sentences, in English). You will get feedback on what you understood and on your English.</p>
      <textarea class="input" rows="6" placeholder="In this part, the author argues that…" data-mysum></textarea>
      <div class="acts"><button class="btn primary small" data-checksum>Get feedback</button><span class="tiny muted" data-wc></span></div>
      <div data-fb></div>`;
    const ta = $('[data-mysum]', rc);
    ta.addEventListener('input', () => { $('[data-wc]', rc).textContent = `${(ta.value.match(/\S+/g) || []).length} words`; });
    $('[data-checksum]', rc).onclick = async () => {
      const summary = ta.value.trim();
      if (summary.length < 40) { toast('Write at least two sentences first.'); return; }
      const fb = $('[data-fb]', rc);
      fb.innerHTML = '<div class="loading"><div class="spin"></div>Comparing with the text…</div>';
      try {
        const text = await this.learnText();
        const r = await ai('feedback', { text, summary, title: this.r.doc.title }, { cache: false });
        fb.innerHTML = `<h5>Score</h5><p><b style="font-size:1.4rem">${r.score}/10</b> · ${esc(r.verdict)}</p>
          ${r.strengths.length ? `<h5>Good</h5>${list(r.strengths)}` : ''}
          ${r.missing.length ? `<h5>Missing ideas</h5>${list(r.missing)}` : ''}
          ${r.misreadings.length ? `<h5>Check these</h5>${list(r.misreadings)}` : ''}
          ${r.language.length ? `<h5>English</h5>${list(r.language)}` : ''}
          ${r.improved ? `<h5>Model summary</h5>${paras(r.improved)}` : ''}
          ${r.tip ? `<h5>Tip</h5><p>${esc(r.tip)}</p>` : ''}
          <div class="acts"><button class="btn small" data-savefb>${I.note} Save to notes</button></div>`;
        $('[data-savefb]', fb).onclick = async (e) => {
          await this.addFreeNote(`My summary (${r.score}/10):\n${summary}\n\nModel summary:\n${r.improved}`, this.r.page);
          e.target.closest('button').disabled = true;
        };
      } catch (e) { this.fail(fb, e); }
    };
  }

  // ------------------------------------------------------------ Related
  async renderRelated() {
    const st = this.relatedState || (this.relatedState = { query: this.r.doc.title.replace(/\.(pdf|txt)$/i, '').slice(0, 120), sort: 'relevance', oa: false, results: null, ai: null });
    this.body.innerHTML = `
      <form class="toolbar" style="margin:0;flex-wrap:nowrap" data-relform>
        <input class="input" name="q" value="${esc(st.query)}" placeholder="Topic, keywords or title" aria-label="Search scholarly works">
        <button class="btn primary" aria-label="Search">${I.search}</button>
      </form>
      <div class="toolbar" style="margin:0">
        <select class="input" style="width:auto" data-relsort aria-label="Sort">
          <option value="relevance" ${st.sort === 'relevance' ? 'selected' : ''}>Most relevant</option>
          <option value="cited" ${st.sort === 'cited' ? 'selected' : ''}>Most cited</option>
          <option value="new" ${st.sort === 'new' ? 'selected' : ''}>Newest</option>
        </select>
        <label class="tiny muted" style="display:flex;gap:5px;align-items:center"><input type="checkbox" data-reloa ${st.oa ? 'checked' : ''}> Free full text only</label>
      </div>
      <div id="relai">${st.ai ? this.relAiHtml(st.ai) : `<button class="btn small" data-relsuggest>${I.sparkle} Suggest searches from this document</button>`}</div>
      <div id="relout">${st.results ? '' : '<p class="muted tiny">Search OpenAlex, an open index of more than 250 million scholarly works. Results are real records with links; check each one before you cite it.</p>'}</div>`;
    if (st.results) this.showPapers(st.results);
  }

  relAiHtml(r) {
    return `<div class="res"><div class="rh"><b>Suggested searches</b></div>
      ${r.topic ? `<p class="tiny muted">Topic: ${esc(r.topic)}${r.fields.length ? ` · ${r.fields.map(esc).join(', ')}` : ''}</p>` : ''}
      <div class="qa">${r.queries.map((q) => `<button class="btn small" data-relq="${esc(q)}">${esc(q)}</button>`).join('')}</div>
      ${r.reading_tips.length ? `<h5>What to look for</h5>${list(r.reading_tips)}` : ''}</div>`;
  }

  async relSuggest() {
    const box = $('#relai', this.body);
    box.innerHTML = '<div class="loading"><div class="spin"></div>Reading the beginning of the document…</div>';
    try {
      const text = await this.r.rangeText(1, Math.min(3, this.r.view.n), 6000, false);
      const r = await ai('related', { text, title: this.r.doc.title });
      this.relatedState.ai = r;
      box.innerHTML = this.relAiHtml(r);
      if (r.queries[0]) this.relSearch(r.queries[0]);
    } catch (e) {
      box.innerHTML = '';
      const rc = document.createElement('div');
      box.append(rc);
      this.fail(rc, e, () => this.relSuggest());
    }
  }

  async relSearch(q) {
    const st = this.relatedState;
    if (q !== undefined) { st.query = q; const i = $('[data-relform] input', this.body); if (i) i.value = q; }
    const out = $('#relout', this.body);
    out.innerHTML = '<div class="loading"><div class="spin"></div>Searching OpenAlex…</div>';
    try {
      st.results = await searchWorks(st.query, { sort: st.sort, oaOnly: st.oa, perPage: 12 });
      this.showPapers(st.results);
    } catch {
      out.innerHTML = '<p class="err">The search did not work. Check your connection and try again.</p>';
    }
  }

  async showPapers(res) {
    const out = $('#relout', this.body);
    if (!out) return;
    const saved = new Set((await db.all('list')).map((x) => x.id));
    out.innerHTML = res.papers.length
      ? `<p class="tiny muted">${res.total.toLocaleString()} works found.</p>${res.papers.map((p, i) => `
        <div class="res paper">
          <h4>${esc(p.title)}</h4>
          <div class="m">${esc(p.authors.slice(0, 3).join(', '))}${p.authors.length > 3 || p.moreAuthors ? ' et al.' : ''}${p.year ? ` · ${p.year}` : ''}${p.venue ? ` · ${esc(p.venue)}` : ''} · cited ${p.cited}</div>
          ${p.abstract ? `<p>${esc(p.abstract)}</p>` : ''}
          <div class="acts">
            ${p.pdf ? `<a class="btn small" href="${esc(p.pdf)}" target="_blank" rel="noopener">${I.download} Free PDF</a>` : ''}
            ${p.url ? `<a class="btn small quiet" href="${esc(p.url)}" target="_blank" rel="noopener">${I.external} Open</a>` : ''}
            <button class="btn small ${saved.has(p.id) ? '' : 'primary'}" data-savepaper="${i}" ${saved.has(p.id) ? 'disabled' : ''}>${saved.has(p.id) ? `${I.check} In reading list` : `${I.plus} Reading list`}</button>
            <button class="btn small quiet" data-cite="${i}" title="Copy the reference in your citation style">${I.quote} Cite</button>
          </div>
        </div>`).join('')}`
      : '<p class="muted">No works found. Try fewer or different words.</p>';
  }

  // ------------------------------------------------------------ events
  // ------------------------------------------------------------ Cite
  /** The document's citation details: saved ones, or a start from its title and author. */
  citeMeta() { return this.r.doc.meta || fromDoc(this.r.doc); }

  /** The page number to cite for the current page (the printed number when a page offset is set). */
  citePage(page = this.r.page) { return this.r.doc.kind === 'pdf' ? printedPage(this.citeMeta(), page) : ''; }

  renderCite() {
    const d = this.r.doc;
    const m = this.citeMeta();
    const style = this.s.citeStyle || 'apa';
    // Look for a DOI or ISBN on the first pages once, to offer filling in the details.
    if (this.citeFound === undefined && !complete(d.meta)) {
      this.citeFound = null;
      this.r.getTexts().then((t) => {
        const head = (t || []).slice(0, 3).join('\n');
        this.citeFound = { doi: findDoi(head), isbn: findIsbn(head) };
        if (this.tab === 'cite' && (this.citeFound.doi || this.citeFound.isbn)) this.renderCite();
      }).catch(() => {});
    }
    const f = this.citeFound || {};
    const v = (k) => esc(m[k] || '');
    const pdf = d.kind === 'pdf';
    this.body.innerHTML = `
      ${complete(d.meta) ? '' : `<div class="res cite-hint"><div class="rh"><b>Citation details</b></div>
        <p class="tiny">Add the author, year and title once, and every quote you copy and every note you export carries a correct citation.</p>
        ${f.doi ? `<p class="tiny">DOI found in this document: <b>${esc(f.doi)}</b></p><button class="btn small primary" data-citedoi="${esc(f.doi)}">${I.sparkle} Fill in from this DOI</button>`
          : '<p class="tiny muted">Paste the DOI below and press Look up to fill in everything at once.</p>'}</div>`}
      <div class="toolbar" style="margin:0 0 10px">
        <label class="muted tiny" for="cite-style">Style</label>
        <select class="input sel" id="cite-style" data-citestyle style="width:auto">${STYLES.map(([k, l]) => `<option value="${k}" ${k === style ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      <div class="res cite-out" data-citeout>${this.citeOut(m, style)}</div>
      <form class="citeform" data-citeform autocomplete="off">
        <div class="cf2"><label>Type<select class="input" name="type">${TYPES.map(([k, l]) => `<option value="${k}" ${k === (m.type || 'article') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label>Year<input class="input" name="year" value="${v('year')}" inputmode="numeric" placeholder="2024"></label></div>
        <label>DOI<span class="cf-row"><input class="input" name="doi" value="${v('doi')}" placeholder="10.1000/xyz123"><button type="button" class="btn small" data-citedoi>${I.search} Look up</button></span></label>
        <label>Title<textarea class="input" name="title" rows="2">${v('title')}</textarea></label>
        <label>Authors <small class="muted">one per line: Family, Given</small><textarea class="input" name="authors" rows="3" placeholder="Karpicke, Jeffrey D.&#10;Blunt, Janell R.">${esc((m.authors || []).map(nameLine).join('\n'))}</textarea></label>
        <label>${m.type === 'chapter' ? 'Book title' : m.type === 'conference' ? 'Conference / proceedings' : m.type === 'web' ? 'Website' : 'Journal'}<input class="input" name="container" value="${v('container')}"></label>
        <div class="cf3"><label>Volume<input class="input" name="volume" value="${v('volume')}"></label><label>Issue<input class="input" name="issue" value="${v('issue')}"></label><label>Pages<input class="input" name="pages" value="${v('pages')}" placeholder="45–67"></label></div>
        <div class="cf2"><label>Publisher<input class="input" name="publisher" value="${v('publisher')}"></label><label>Place<input class="input" name="place" value="${v('place')}"></label></div>
        <div class="cf2"><label>Edition<input class="input" name="edition" value="${v('edition')}"></label><label>ISBN<input class="input" name="isbn" value="${v('isbn') || esc(f.isbn || '')}"></label></div>
        <label>URL<input class="input" name="url" value="${v('url')}"></label>
        ${pdf ? `<label>Printed page number of PDF page 1 <small class="muted">so quotes cite the journal's page numbers (e.g. 233)</small><input class="input" name="firstPage" type="number" value="${m.pageOffset ? Number(m.pageOffset) + 1 : ''}" placeholder="1"></label>` : ''}
        <label>Tags <small class="muted">comma separated, to group your library</small><input class="input" name="tags" value="${esc((d.tags || []).join(', '))}" placeholder="thesis, chapter 2"></label>
      </form>`;
  }

  citeOut(m, style) {
    const page = this.citePage();
    const ok = complete(m);
    return `<div class="rh"><b>Reference</b><span class="grow"></span><button class="btn small" data-copycite="ref">${I.copy} Copy</button></div>
      <p class="cite-ref">${referenceHtml(m, style)}</p>
      <div class="rh" style="margin-top:10px"><b>In-text${page ? `, p. ${esc(page)}` : ''}</b></div>
      <div class="cite-inline"><code>${esc(inText(m, style, { page }))}</code><button class="icon" data-copycite="paren" title="Copy" aria-label="Copy in-text citation">${I.copy}</button>
        ${['ieee', 'vancouver'].includes(style) ? '' : `<code>${esc(inText(m, style, { page, narrative: true }))}</code><button class="icon" data-copycite="narr" title="Copy" aria-label="Copy narrative citation">${I.copy}</button>`}</div>
      <div class="toolbar" style="margin:10px 0 0"><span class="muted tiny">Export</span>
        <button class="btn small quiet" data-citeexp="bib">BibTeX</button><button class="btn small quiet" data-citeexp="ris">RIS</button><button class="btn small quiet" data-citeexp="csl">CSL-JSON</button></div>
      <p class="tiny muted" style="margin:8px 0 0">${ok ? 'Check the reference against your style guide before you submit.' : 'Author, year and title are still missing.'} Zotero, Mendeley and EndNote open the BibTeX and RIS files.</p>`;
  }

  /** Read the form into the document's citation details and save them (called on every edit, debounced). */
  saveCite = debounce(async () => {
    const form = $('[data-citeform]', this.body);
    if (!form) return;
    const g = (k) => (form.elements[k] ? form.elements[k].value.trim() : '');
    const first = Number(g('firstPage'));
    const meta = {
      type: g('type') || 'article', title: g('title'), authors: g('authors').split('\n').map(splitName).filter(Boolean),
      year: g('year'), container: g('container'), volume: g('volume'), issue: g('issue'), pages: g('pages'),
      publisher: g('publisher'), place: g('place'), edition: g('edition'), isbn: g('isbn'), doi: g('doi').replace(/^https?:\/\/(dx\.)?doi\.org\//i, ''), url: g('url'),
      pageOffset: first > 1 ? first - 1 : 0,
    };
    const tags = [...new Set(g('tags').split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 20);
    await this.storeCite(meta, tags);
    const out = $('[data-citeout]', this.body);
    if (out) out.innerHTML = this.citeOut(meta, this.s.citeStyle || 'apa');
  }, 350);

  async storeCite(meta, tags) {
    const doc = await db.get('docs', this.r.doc.id);
    if (!doc) return;
    doc.meta = meta;
    if (tags) doc.tags = tags;
    // The library card shows the authors once they are known.
    if (meta.authors.length && (!doc.author || doc.authorFromMeta)) { doc.author = meta.authors.map((a) => a.family).slice(0, 3).join(', ') + (meta.authors.length > 3 ? ' et al.' : ''); doc.authorFromMeta = true; }
    await db.put('docs', doc);
    this.r.doc.meta = meta;
    if (tags) this.r.doc.tags = tags;
  }

  async citeClick(t) {
    const look = t.closest('[data-citedoi]');
    if (look) {
      const form = $('[data-citeform]', this.body);
      const doi = look.dataset.citedoi || (form && form.elements.doi.value);
      if (!doi) { toast('Paste the DOI first'); return true; }
      look.disabled = true;
      try {
        const m = await lookupDoi(doi);
        const old = this.r.doc.meta || {};
        await this.storeCite({ ...m, pageOffset: old.pageOffset || 0 }, this.r.doc.tags);
        toast('Details filled in from Crossref. Check them once.');
        this.renderCite();
      } catch { toast('No details found for this DOI. Check it, or fill in the form by hand.', 4000); look.disabled = false; }
      return true;
    }
    const cc = t.closest('[data-copycite]');
    if (cc) {
      const m = this.citeMeta();
      const style = this.s.citeStyle || 'apa';
      const page = this.citePage();
      const text = cc.dataset.copycite === 'ref' ? reference(m, style) : inText(m, style, { page, narrative: cc.dataset.copycite === 'narr' });
      if (cc.dataset.copycite === 'ref' && navigator.clipboard && window.ClipboardItem) {
        // Rich copy keeps the italics when pasted into Word or Google Docs.
        const html = `<p style="margin-left:0.5in;text-indent:-0.5in">${referenceHtml(m, style)}</p>`;
        navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })])
          .then(() => toast('Reference copied'), () => navigator.clipboard.writeText(text).then(() => toast('Reference copied')));
      } else navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast('Copy is blocked'));
      return true;
    }
    const ex = t.closest('[data-citeexp]');
    if (ex) {
      const m = this.citeMeta();
      const name = fileSafe(m.title || this.r.doc.title);
      if (ex.dataset.citeexp === 'bib') download(`${name}.bib`, toBibTeX([m]), 'application/x-bibtex');
      else if (ex.dataset.citeexp === 'ris') download(`${name}.ris`, toRIS([m]), 'application/x-research-info-systems');
      else download(`${name}.json`, toCSL([m]), 'application/json');
      return true;
    }
    return false;
  }

  async click(e) {
    const t = e.target;
    const tab = t.closest('[data-tab]');
    if (tab) { this.show(tab.dataset.tab); return; }
    if (t.closest('[data-close]')) { this.r.togglePanel(false); return; }
    const si = t.closest('[data-signin]');
    if (si) { account.signIn(si.dataset.signin || ''); return; }
    const d = t.closest('[data-dismiss]');
    if (d) { const card = d.closest('.res'); this.feed = this.feed.filter((c) => c !== card); card.remove(); return; }
    const sum = t.closest('[data-sum]');
    if (sum) { this.summarize(sum.dataset.sum); return; }
    const lang = t.closest('[data-lang]');
    if (lang) { this.s = await setSetting('lang', lang.dataset.lang); $$('[data-lang]', this.el).forEach((b) => b.classList.toggle('on', b === lang)); return; }
    const lvl = t.closest('[data-level]');
    if (lvl) { this.s = await setSetting('level', lvl.dataset.level); $$('[data-level]', this.el).forEach((b) => b.classList.toggle('on', b === lvl)); return; }
    if (t.closest('[data-clearctx]')) { this.chatContext = null; this.renderAssistant(); return; }
    const go = t.closest('[data-goto]');
    if (go) { this.r.goto(+go.dataset.goto); return; }

    // notes
    const noteEl = t.closest('[data-nid]');
    if (noteEl) {
      const n = this.r.notes.find((x) => x.id === noteEl.dataset.nid);
      if (!n) return;
      if (t.closest('[data-goto-note]')) { this.r.gotoNote(n); if (window.innerWidth < 860) this.r.togglePanel(false); return; }
      if (t.closest('[data-delnote]')) {
        await db.del('notes', n.id);
        this.r.notes = this.r.notes.filter((x) => x !== n);
        this.r.redraw(n);
        if (this.r.doc.kind === 'text') this.r.drawAllHighlights();
        this.notesChanged();
        toast('Deleted');
        return;
      }
      if (t.closest('[data-trnote]')) {
        this.translate({ text: n.text, page: n.page, rects: n.rects });
        return;
      }
    }
    if (t.closest('[data-newnote]')) { const n = await this.addFreeNote('', this.r.page); this.renderNotes(n.id); return; }
    if (t.closest('[data-export]')) { this.exportNotes(); return; }

    // learn
    const l = t.closest('[data-learn]');
    if (l) { if (l.dataset.learn === 'vocab') this.learnVocab(); else if (l.dataset.learn === 'quiz') this.learnQuiz(); else this.learnPractice(); return; }
    if (t.closest('[data-clearlearn]')) { $('#learnout', this.body).innerHTML = ''; return; }
    const dw = t.closest('[data-delword]');
    if (dw) { await db.del('vocab', dw.dataset.delword); this.renderLearn(); return; }

    // related
    if (t.closest('[data-relsuggest]')) { this.relSuggest(); return; }
    const rq = t.closest('[data-relq]');
    if (rq) { this.relSearch(rq.dataset.relq); return; }
    const sp = t.closest('[data-savepaper]');
    if (sp) {
      const p = this.relatedState.results.papers[+sp.dataset.savepaper];
      await db.put('list', { ...p, meta: fromPaper(p), status: 'to-read', at: Date.now(), fromDoc: this.r.doc.title });
      sp.disabled = true; sp.classList.remove('primary'); sp.innerHTML = `${I.check} In reading list`;
      return;
    }
    const ci = t.closest('[data-cite]');
    if (ci) {
      const p = this.relatedState.results.papers[+ci.dataset.cite];
      const st = this.s.citeStyle || 'apa';
      navigator.clipboard.writeText(reference(fromPaper(p), st)).then(() => toast(`Reference copied (${STYLES.find((x) => x[0] === st)[1]}). Check it before you use it.`), () => toast('Copy is blocked'));
      return;
    }

    // cite
    if (await this.citeClick(t)) return;
  }

  input(e) {
    const t = e.target;
    if (t.matches('[data-target]')) { setSetting('target', t.value).then((s) => { this.s = s; this.renderAssistant(); this.r.updateSelbarLabel && this.r.updateSelbarLabel(); }); return; }
    if (t.matches('[data-notetext]')) {
      const id = t.closest('[data-nid]').dataset.nid;
      t.rows = Math.min(8, t.value.split('\n').length + 1);
      this.saveNoteText(id, t.value);
    } else if (t.matches('[data-nfilter]')) { this.noteFilter = t.value; this.renderNotes(); }
    else if (t.matches('[data-color]')) {
      const n = this.r.notes.find((x) => x.id === t.closest('[data-nid]').dataset.nid);
      n.color = t.value;
      db.put('notes', n).then(() => { this.r.redraw(n); this.renderNotes(); });
    } else if (t.matches('[data-relsort]')) { this.relatedState.sort = t.value; this.relSearch(); }
    else if (t.matches('[data-reloa]')) { this.relatedState.oa = t.checked; this.relSearch(); }
    else if (t.matches('[data-citestyle]')) { setSetting('citeStyle', t.value).then((s) => { this.s = s; this.renderCite(); }); }
    else if (t.closest('[data-citeform]')) this.saveCite();
  }
}

// The related-search form submits through a delegated listener (forms are re-created on each render).
document.addEventListener('submit', (e) => {
  const f = e.target.closest && e.target.closest('[data-relform]');
  if (!f) return;
  e.preventDefault();
  const panel = f.closest('.tools') && f.closest('.tools').__panel;
  if (panel) panel.relSearch(f.q.value.trim());
});
document.addEventListener('submit', (e) => {
  const f = e.target.closest && e.target.closest('[data-rangeform]');
  if (!f) return;
  e.preventDefault();
  const panel = f.closest('.tools') && f.closest('.tools').__panel;
  if (panel) panel.summarize('range');
});
