// Home screens: Library, Vocabulary (with spaced review), Reading list, Progress, and adding documents.
import { account } from './account.js';
import { db, getSettings, setSetting } from './db.js';
import { openPdf, pdfInfo, coverImage, guessTitle } from './pdf.js';
import { apa, searchWorks, topicsFor, worksById } from './related.js';
import { $, $$, esc, uid, toast, ago, minutes, download, today, I, wordCount, keysDialog } from './util.js';
import { fmtTime } from './reader.js';
import { langOptions, langName } from './langs.js';
import { syncState, syncNow } from './sync.js';
import { inCloud, fetchDocFile, removeCloudFile, MAX_CLOUD } from './files.js';

const TABS = [['library', 'Library'], ['vocab', 'Vocabulary'], ['list', 'Reading list'], ['progress', 'Progress']];
// The HaiEduTech bookstore (books with audio for English, exams and research skills), opened in a new tab.
const BOOKSTORE = 'https://haiedutech.com/books?utm_source=reading-studio&utm_medium=navbar';
const storeLink = (cls = '') => `<a class="store-link ${cls}" href="${BOOKSTORE}" target="_blank" rel="noopener" title="Books from the HaiEduTech bookstore (opens in a new tab)">${I.book}<span>Bookstore</span></a>`;
const MAX_FILE = 200 * 1024 * 1024;

export async function renderHome(root, tab = 'library') {
  const s = await getSettings();
  const signed = account.signedIn();
  root.innerHTML = `
    <header class="top">
      <div class="top-in">
        <a class="brand" href="#/" aria-label="Reading Studio home">
          <img class="brand-logo" src="icons/logo-64.png" width="40" height="40" alt="HaiEduTech">
          <span><b>Reading Studio</b><small>by HaiEduTech</small></span>
        </a>
        <nav class="topnav" aria-label="Sections">${TABS.map(([id, label]) => `<a class="${id === tab ? 'on' : ''}" href="#/${id === 'library' ? '' : id}">${label}<span class="count" data-count="${id}"></span></a>`).join('')}${storeLink()}</nav>
        <span class="grow"></span>
        <a class="icon store-icon" href="${BOOKSTORE}" target="_blank" rel="noopener" title="HaiEduTech bookstore" aria-label="HaiEduTech bookstore (opens in a new tab)">${I.book}</a>
        <button class="icon" data-themebtn title="Change theme" aria-label="Change theme">${I.sun}</button>
        <button class="icon" data-settings title="Settings" aria-label="Settings">${I.settings}</button>
        <div class="who">${signed
          ? `<span class="ai-on" title="Signed in: AI tools are on and your library is saved to your account"><span class="dot" aria-hidden="true"></span><span data-syncstate>${syncLabel()}</span></span><button class="btn small quiet" data-signout>Sign out</button>`
          : `<button class="btn small primary" data-signinmenu>${I.user} Sign in</button>`}</div>
      </div>
    </header>
    <main class="home">
      ${tab === 'library' ? hero(signed) : ''}
      <nav class="tabs mobile-tabs" role="tablist">${TABS.map(([id, label]) => `<a class="tab ${id === tab ? 'on' : ''}" role="tab" href="#/${id === 'library' ? '' : id}">${label}<span class="count" data-count="${id}"></span></a>`).join('')}${storeLink('tab')}</nav>
      <section id="tabbody" class="tabbody"></section>
      ${tab === 'library' ? features() : ''}
    </main>
    <footer class="foot">
      <div class="foot-in">
        <a class="brand" href="https://haiedutech.com/" target="_blank" rel="noopener">
          <img class="brand-logo" src="icons/logo-64.png" width="34" height="34" alt="">
          <span><b>HaiEduTech</b><small>The intersection of language and technology</small></span>
        </a>
        <span class="grow"></span>
        <nav class="foot-links">
          <a href="https://haiedutech.com/" target="_blank" rel="noopener">haiedutech.com</a>
          <a href="privacy.html">Privacy</a>
          <a href="mailto:contact@haiedutech.com">Contact</a>
          <button class="linklike" data-keys>Keyboard shortcuts</button>
        </nav>
      </div>
      <p class="foot-note">© 2026 HaiEduTech · Helsinki, Finland. PDF files stay in this browser; sign in to keep notes and progress on every device.</p>
    </footer>
    <div class="dropzone-overlay" hidden><div>${I.upload}<b>Drop to add to your library</b><span>PDF or text files</span></div></div>
    <input type="file" id="file" accept="application/pdf,.pdf,.txt,text/plain" multiple hidden>`;
  bindCommon(root, s);
  counts(root);
  const body = $('#tabbody', root);
  if (tab === 'library') await library(body);
  else if (tab === 'vocab') await vocab(body);
  else if (tab === 'list') await readingList(body);
  else if (tab === 'progress') await progress(body, s);
}

function hero(signed) {
  return `<section class="hero">
    <div class="hero-copy">
      <span class="eyebrow">${I.sparkle} Research reading, made easier</span>
      <h1>Read research papers <em>with confidence.</em></h1>
      <p class="lead">Open a PDF, highlight and take notes, translate hard passages into Vietnamese or 35 other languages, get clear summaries and find related papers, all in one calm reading space.</p>
      <div class="cta">
        <button class="btn primary lg" data-pick>${I.upload} Open a PDF</button>
        <button class="btn lg" data-paste>${I.text} Paste text</button>
        <button class="btn lg quiet" data-url>${I.link} From a link</button>
      </div>
      <ul class="trust">
        <li>${I.check} Free to read and take notes</li>
        <li>${I.check} ${signed ? 'Your PDFs open on all your devices' : 'Files stay on your device'}</li>
        <li>${I.check} ${signed ? 'AI tools on · library saved to your account' : 'Sign in with Google or HaiEduTech to save your progress'}</li>
      </ul>
    </div>
    <div class="hero-art" aria-hidden="true">
      <div class="mock">
        <div class="mock-bar"><i></i><i></i><i></i><span>Early intervention with RL · p. 3 / 18</span></div>
        <div class="mock-body">
          <div class="mock-page">
            <b>3. Method</b>
            <p>We formulate early intervention as a <mark class="y">sequential decision problem</mark> in which an agent observes weekly engagement.</p>
            <p>The reward balances the <mark class="g">expected benefit of an intervention against its cost</mark>, with a fairness penalty.</p>
            <p class="lines"><i></i><i></i><i style="width:70%"></i></p>
          </div>
          <div class="mock-panel">
            <span class="mock-tag">Vietnamese</span>
            <p>Mô hình hoá can thiệp sớm như một <b>bài toán ra quyết định tuần tự</b>.</p>
            <span class="mock-tag alt">Key terms</span>
            <p class="small"><b>sequential</b>: tuần tự<br><b>reward</b>: phần thưởng</p>
          </div>
        </div>
      </div>
      <div class="drop" id="drop">${I.upload}<span><b>Drop a PDF here</b><small>up to 200 MB · stays in this browser</small></span></div>
    </div>
  </section>`;
}

function features() {
  const f = [
    [I.translate, 'Translate into 36 languages', 'Select a sentence or paragraph to get an accurate translation into Vietnamese, Chinese, Japanese, Spanish and more, with a simpler English version and key terms.'],
    [I.sparkle, 'Clear summaries', 'Summarize a page, a chapter or the whole paper: aim, method, findings and limitations.'],
    [I.chat, 'Ask the document', 'Ask questions and get answers with page numbers and exact quotes you can check.'],
    [I.note, 'Highlights and notes', 'Four colours, notes on any passage, and a clean Markdown export for your writing.'],
    [I.word, 'Build vocabulary', 'Save academic words with meanings in context and review them with flashcards.'],
    [I.globe, 'Related reading', 'Find related papers in OpenAlex with free PDFs, a reading list and APA references.'],
  ];
  return `<section class="features" aria-label="What you can do">
    <h2>Everything you need for serious reading</h2>
    <div class="fgrid">${f.map(([icon, t, d]) => `<div class="fcard"><span class="ficon">${icon}</span><h3>${t}</h3><p>${d}</p></div>`).join('')}</div>
  </section>`;
}

async function counts(root) {
  const [docs, words, list] = await Promise.all([db.all('docs'), db.all('vocab'), db.all('list')]);
  const due = words.filter((w) => w.due <= today()).length;
  const set = (id, v) => { const el = $(`[data-count="${id}"]`, root); if (el) el.textContent = v || ''; };
  set('library', docs.length);
  set('vocab', due ? `${due} due` : words.length);
  set('list', list.length);
}

export function syncLabel() {
  const st = syncState.status;
  return st === 'syncing' ? 'Saving…' : st === 'ok' ? 'Saved to account' : st === 'error' ? 'Not saved: retrying' : 'Signed in';
}

/** Sign in: with Google (any Gmail account) or with a HaiEduTech email account. Both go through haiedutech.com. */
export function signInDialog() {
  if (document.querySelector('dialog.signin')) return;
  const d = document.createElement('dialog');
  d.className = 'signin';
  d.innerHTML = `<div class="dlg">
    <div class="signin-head"><img src="icons/logo-128.png" width="56" height="56" alt="HaiEduTech"><div><h3>Sign in to Reading Studio</h3>
      <p class="muted tiny" style="margin:0">One account for all HaiEduTech sites: haiedutech.com, Reading Studio, Game Club, Code Lab and Cosmo's Space Trip.</p></div></div>
    <button class="btn lg google" data-signin="google">${I.google} Continue with Google</button>
    <button class="btn lg" data-signin>${I.user} HaiEduTech account (email)</button>
    <ul class="trust" style="margin:4px 0 0"><li>${I.check} AI tools: translation, summaries, questions</li><li>${I.check} Notes, words, reading list and reading hours saved to your account</li><li>${I.check} Your PDFs (up to 50 MB each) open on your other devices</li></ul>
    <p class="tiny muted" style="margin:0">Only you can see your files. <a href="privacy.html" target="_blank">Privacy</a></p>
    <div class="row"><button class="btn quiet" data-close>Not now</button></div></div>`;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => {
    const b = e.target.closest('[data-signin]');
    if (b) { account.signIn(b.dataset.signin || ''); return; }
    if (e.target.closest('[data-close]') || e.target === d) d.close();
  });
  d.showModal();
}

let dragBound = false;
function bindCommon(root, s) {
  root.onclick = async (e) => {
    const t = e.target;
    const si = t.closest('[data-signin]');
    if (si) account.signIn(si.dataset.signin || '');
    else if (t.closest('[data-signinmenu]')) signInDialog();
    else if (t.closest('[data-signout]')) { await account.signOut(); toast('Signed out on this site'); renderHome(root, currentTab()); }
    else if (t.closest('[data-pick]') || t.closest('#drop')) $('#file', root).click();
    else if (t.closest('[data-paste]')) pasteDialog();
    else if (t.closest('[data-url]')) urlDialog();
    else if (t.closest('[data-settings]')) settingsDialog(root);
    else if (t.closest('[data-keys]')) keysDialog();
    else if (t.closest('[data-themebtn]')) {
      const order = ['light', 'sepia', 'dark'];
      const cur = (await getSettings()).theme;
      const next = order[(order.indexOf(cur) + 1) % order.length];
      await setSetting('theme', next);
      document.documentElement.dataset.theme = next;
      toast(`Theme: ${next}`);
    }
  };
  $('#file', root).onchange = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await addMany(files);
  };
  // Dropping files anywhere on the home screens adds them to the library.
  if (!dragBound) {
    dragBound = true;
    let depth = 0;
    const overlay = () => document.querySelector('.dropzone-overlay');
    const active = (e) => !document.body.classList.contains('reading') && e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    window.addEventListener('dragenter', (e) => { if (!active(e)) return; e.preventDefault(); depth++; const o = overlay(); if (o) o.hidden = false; });
    window.addEventListener('dragover', (e) => { if (active(e)) e.preventDefault(); });
    window.addEventListener('dragleave', (e) => { if (!active(e)) return; depth = Math.max(0, depth - 1); if (!depth) { const o = overlay(); if (o) o.hidden = true; } });
    window.addEventListener('drop', async (e) => {
      if (!active(e)) return;
      e.preventDefault();
      depth = 0;
      const o = overlay(); if (o) o.hidden = true;
      await addMany(Array.from(e.dataTransfer.files || []));
    });
  }
}

async function addMany(files) {
  let last = null;
  for (const f of files) last = (await addFile(f)) || last;
  if (last) location.hash = `#/read/${last}`;
}

const currentTab = () => (location.hash.replace(/^#\/?/, '').split('/')[0] || 'library');

// ------------------------------------------------------------------ adding documents
let busy = null;
function showBusy(msg) {
  if (!busy) { busy = document.createElement('div'); busy.className = 'toast'; document.body.append(busy); }
  busy.innerHTML = `<span class="loading" style="color:#fff"><span class="spin"></span>${esc(msg)}</span>`;
}
function hideBusy() { if (busy) { busy.remove(); busy = null; } }

export async function addFile(file) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const isTxt = file.type === 'text/plain' || /\.(txt|md)$/i.test(file.name);
  if (!isPdf && !isTxt) { toast(`${file.name}: only PDF and text files can be opened.`); return null; }
  if (file.size > MAX_FILE) { toast(`${file.name} is larger than 200 MB.`); return null; }
  const docs = await db.all('docs');
  const same = docs.find((d) => d.fileName === file.name && d.size === file.size);
  if (same && same.missing && isPdf) {
    await db.put('files', new Blob([await file.arrayBuffer()], { type: 'application/pdf' }), same.id);
    delete same.missing;
    await db.put('docs', same);
    toast('File reconnected. Your notes are back.');
    return same.id;
  }
  if (same) { toast('This file is already in your library.'); return same.id; }
  if (isTxt) return addText(file.name.replace(/\.(txt|md)$/i, ''), await file.text(), { fileName: file.name });
  showBusy(`Opening ${file.name}…`);
  try {
    return await addPdfData(new Uint8Array(await file.arrayBuffer()), { fileName: file.name, size: file.size, title: file.name.replace(/\.pdf$/i, '') });
  } catch (e) {
    toast(e && e.name === 'PasswordException' ? 'This PDF is password-protected and cannot be opened.' : `Could not open ${file.name}. Is it a valid PDF?`, 4000);
    return null;
  } finally { hideBusy(); }
}

async function addPdfData(bytes, { fileName, size, title: givenTitle, source }) {
  let title = givenTitle;
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const pdf = await openPdf(bytes.slice());
  const [info, cover, guessed] = await Promise.all([pdfInfo(pdf), coverImage(pdf), guessTitle(pdf)]);
  // File names like "1-s2.0-S0360131523001-main" or "paper_v2" say little; the heading on page 1 is better.
  const plainName = title && /[a-z]{3,}.*\s/i.test(title) && !/\d{4,}|_/.test(title);
  title = info.title || (plainName ? title : guessed || title);
  const doc = {
    id: uid(), kind: 'pdf', title: info.title || title || 'Untitled PDF', author: info.author || '', pages: pdf.numPages,
    size: size || bytes.length, fileName: fileName || '', source: source || '', addedAt: Date.now(), openedAt: 0, lastPage: 1, maxPage: 1, seconds: 0, cover,
  };
  try { pdf.destroy(); } catch { /* fine */ }
  await db.put('files', blob, doc.id);
  await db.put('docs', doc);
  db.persist();
  return doc.id;
}

async function addText(title, text, extra = {}) {
  const clean = String(text || '').replace(/\r/g, '').trim();
  if (wordCount(clean) < 20) { toast('Paste a longer text (at least a paragraph).'); return null; }
  const doc = { id: uid(), kind: 'text', title: title || clean.split('\n')[0].slice(0, 80), author: extra.author || '', pages: 1, size: clean.length,
    fileName: extra.fileName || '', source: extra.source || '', addedAt: Date.now(), openedAt: 0, lastPage: 1, maxPage: 1, seconds: 0, cover: '' };
  await db.put('files', clean.slice(0, 600000), doc.id);
  await db.put('docs', doc);
  db.persist();
  return doc.id;
}

function dialog(html, onSubmit) {
  const d = document.createElement('dialog');
  d.innerHTML = `<form method="dialog">${html}</form>`;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.querySelector('form').addEventListener('submit', async (e) => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    e.preventDefault();
    const ok = await onSubmit(d.querySelector('form'), d);
    if (ok !== false) d.close();
  });
  d.showModal();
  return d;
}

function pasteDialog() {
  dialog(`<h3>Paste text</h3>
    <p class="muted tiny" style="margin:0">An article, a chapter or notes. Blank lines separate paragraphs.</p>
    <label>Title<input class="input" name="title" placeholder="Title of the text"></label>
    <label>Text<textarea class="input" name="text" rows="10" required placeholder="Paste the text here"></textarea></label>
    <label>Source (optional)<input class="input" name="source" placeholder="Website, book or link"></label>
    <div class="row"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary">Add and read</button></div>`,
  async (f) => {
    const id = await addText(f.title.value.trim(), f.text.value, { source: f.source.value.trim() });
    if (!id) return false;
    location.hash = `#/read/${id}`;
  });
}

function urlDialog() {
  dialog(`<h3>Open a PDF from a link</h3>
    <label>PDF address<input class="input" name="url" type="url" required placeholder="https://arxiv.org/pdf/…"></label>
    <p class="muted tiny" style="margin:0">Some websites do not allow other sites to load their files. If it does not work, download the PDF and open the file instead.</p>
    <div class="row"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary">Open</button></div>`,
  async (f) => {
    const url = f.url.value.trim();
    if (!/^https:\/\//i.test(url)) { toast('Use an https:// link.'); return false; }
    const id = await addFromUrl(url);
    if (!id) return false;
    location.hash = `#/read/${id}`;
  });
}

export async function addFromUrl(url, title) {
  showBusy('Downloading the PDF…');
  try {
    const r = await fetch(url, { mode: 'cors' });
    if (!r.ok) throw new Error(String(r.status));
    const buf = new Uint8Array(await r.arrayBuffer());
    if (buf.length > MAX_FILE) { toast('This PDF is larger than 200 MB.'); return null; }
    if (String.fromCharCode(...buf.slice(0, 5)) !== '%PDF-') { toast('That link is a web page, not a PDF file. Look for a "PDF" or "Download" link on it.', 5000); return null; }
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'document').replace(/\.pdf$/i, '');
    return await addPdfData(buf, { fileName: name, size: buf.length, title: title || name, source: url });
  } catch {
    toast('This website does not let other sites download its PDF. Open the link, download the file, then open it here.', 6000);
    return null;
  } finally { hideBusy(); }
}

function settingsDialog(root) {
  getSettings().then((s) => {
    dialog(`<h3>Settings</h3>
      <label>Theme<select class="input" name="theme">${['light', 'sepia', 'dark'].map((t) => `<option ${t === s.theme ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>Translate into (your language)<select class="input" name="target">${langOptions(s.target)}</select></label>
      <label>AI answers in<select class="input" name="lang">${[['both', `English and ${langName(s.target)}`], ['en', 'English'], ['vi', `${langName(s.target)} only`]].map(([v, l]) => `<option value="${v}" ${v === s.lang ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>My English level (for vocabulary)<select class="input" name="level">${['b1', 'b2', 'c1', 'c2'].map((l) => `<option value="${l}" ${l === s.level ? 'selected' : ''}>${l.toUpperCase()}</option>`).join('')}</select></label>
      <label>Daily reading goal (minutes)<input class="input" name="goal" type="number" min="5" max="300" value="${s.goal}"></label>
      <div class="card" style="box-shadow:none"><b>Backup</b><p class="muted tiny" style="margin:4px 0 8px">Notes, words, reading list and reading time are saved in this browser only. Download a backup to keep them safe or move them to another device (PDF files are not included).</p>
        <div class="row" style="justify-content:flex-start"><button class="btn small" type="button" data-backup>${I.download} Download backup</button><label class="btn small" style="flex-direction:row;color:var(--ink)">${I.upload} Restore<input type="file" accept=".json,application/json" data-restore hidden></label></div></div>
      <p class="tiny muted" style="margin:0">Reading Studio by HaiEduTech · <a href="privacy.html" target="_blank">Privacy</a></p>
      <div class="row"><button class="btn" value="cancel" formnovalidate>Close</button><button class="btn primary">Save</button></div>`,
    async (f) => {
      await setSetting('theme', f.theme.value);
      await setSetting('lang', f.lang.value);
      await setSetting('target', f.target.value);
      await setSetting('level', f.level.value);
      await setSetting('goal', Math.min(300, Math.max(5, parseInt(f.goal.value, 10) || 20)));
      document.documentElement.dataset.theme = f.theme.value;
      renderHome(root, currentTab());
    });
    const d = $$('dialog').pop();
    $('[data-backup]', d).onclick = backup;
    $('[data-restore]', d).onchange = (e) => restore(e.target.files[0], root, d);
  });
}

async function backup() {
  const data = { app: 'reading-studio', version: 1, at: new Date().toISOString() };
  for (const s of ['docs', 'notes', 'vocab', 'list', 'days']) data[s] = await db.all(s);
  data.docs = data.docs.map(({ cover, ...d }) => d);
  const texts = {};
  for (const d of data.docs) if (d.kind === 'text') texts[d.id] = await db.get('files', d.id);
  data.texts = texts;
  download(`reading-studio-backup-${today()}.json`, JSON.stringify(data), 'application/json');
}

async function restore(file, root, d) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'reading-studio') throw new Error('not a backup');
    const have = new Set((await db.all('docs')).map((x) => x.id));
    for (const doc of data.docs || []) {
      if (have.has(doc.id)) continue;
      if (doc.kind === 'text' && data.texts && data.texts[doc.id]) { await db.put('files', data.texts[doc.id], doc.id); await db.put('docs', doc); }
      else if (doc.kind === 'pdf') await db.put('docs', { ...doc, missing: true });
    }
    for (const s of ['notes', 'vocab', 'list']) for (const row of data[s] || []) await db.put(s, row);
    for (const row of data.days || []) {
      const cur = await db.get('days', row.day);
      if (!cur || cur.seconds < row.seconds) await db.put('days', row);
    }
    toast('Backup restored. Open each PDF again to reconnect its file.', 5000);
    d.close();
    renderHome(root, currentTab());
  } catch {
    toast('That file is not a Reading Studio backup.');
  }
}

// ------------------------------------------------------------------ Library
/** How far into a PDF the reader has got: 0% on page 1, 100% on the last page. */
const readPct = (d) => {
  if (d.readPages && d.readPages.length) return Math.round((d.readPages.length / Math.max(1, d.pages || 1)) * 100);
  if (d.kind !== 'pdf') return 0;
  return d.pages <= 1 ? (d.openedAt ? 100 : 0) : Math.round((((d.maxPage || 1) - 1) / (d.pages - 1)) * 100);
};

async function timeStrip() {
  const byDay = await readingDays();
  const sec = (d) => (byDay[d] || {}).seconds || 0;
  let week = 0;
  for (let i = 0; i < 7; i++) { const d = new Date(); d.setDate(d.getDate() - i); week += sec(today(d)); }
  const total = Object.values(byDay).reduce((a, d) => a + d.seconds, 0);
  const goal = (await getSettings()).goal;
  const t = sec(today());
  return `<a class="timestrip card" href="#/progress" title="See your reading progress">
    <span>${I.clock}<b>${fmtTime(t)}</b> today <span class="goalbar"><i style="width:${Math.min(100, (t / (goal * 60)) * 100)}%"></i></span> goal ${goal} min</span>
    <span><b>${fmtTime(week)}</b> this week</span>
    <span><b>${fmtTime(total)}</b> in total</span>
    <span class="grow"></span><span class="muted tiny">Progress →</span></a>`;
}

async function library(body) {
  const docs = (await db.all('docs')).sort((a, b) => (b.openedAt || b.addedAt) - (a.openedAt || a.addedAt));
  if (!docs.length) {
    body.innerHTML = `<div class="empty card">${I.book}<h3>Your library is empty</h3><p>Open a PDF or paste an article to start reading. Everything stays in this browser.</p>
      <div class="cta" style="justify-content:center"><button class="btn primary" data-pick>${I.upload} Open a PDF</button><button class="btn" data-paste>${I.text} Paste text</button></div></div>`;
    return;
  }
  const last = docs.find((d) => d.openedAt);
  const sortKey = (() => { try { return localStorage.getItem('rs.sort') || 'recent'; } catch { return 'recent'; } })();
  body.innerHTML = `
    ${last ? `<div class="continue card" data-open="${last.id}" tabindex="0">
      <div class="ccover">${last.cover ? `<img src="${last.cover}" alt="">` : last.kind === 'text' ? I.text : I.book}</div>
      <div class="cbody"><span class="eyebrow small">Continue reading</span><h3>${esc(last.title)}</h3>
        <p class="muted tiny">${last.kind === 'pdf' ? `Page ${last.lastPage || 1} of ${last.pages}` : 'Article'}${last.seconds ? ` · ${minutes(last.seconds)} read` : ''} · opened ${ago(last.openedAt)}</p>
        ${last.kind === 'pdf' ? `<div class="bar"><i style="width:${readPct(last)}%"></i></div>` : ''}</div>
      <span class="btn primary">${I.book} Continue</span></div>` : ''}
    ${await timeStrip()}
    <div class="section-head"><h2>Your library</h2><span class="chip">${docs.length}</span><span class="grow"></span>
      <input class="input search" type="search" placeholder="Search title or author" data-libq aria-label="Search your library">
      <select class="input sel" data-sort aria-label="Sort">
        <option value="recent" ${sortKey === 'recent' ? 'selected' : ''}>Recently opened</option>
        <option value="added" ${sortKey === 'added' ? 'selected' : ''}>Recently added</option>
        <option value="title" ${sortKey === 'title' ? 'selected' : ''}>Title A–Z</option>
        <option value="progress" ${sortKey === 'progress' ? 'selected' : ''}>Progress</option>
      </select></div>
    <div class="grid" id="docs"></div>
    <section class="suggest" id="suggest" hidden></section>`;
  let q = '';
  let sort = sortKey;
  const pctOf = readPct;
  const draw = () => {
    const ql = q.toLowerCase();
    const shown = docs.filter((d) => !ql || `${d.title} ${d.author}`.toLowerCase().includes(ql));
    if (sort === 'added') shown.sort((a, b) => b.addedAt - a.addedAt);
    else if (sort === 'title') shown.sort((a, b) => a.title.localeCompare(b.title));
    else if (sort === 'progress') shown.sort((a, b) => pctOf(b) - pctOf(a));
    $('#docs', body).innerHTML = shown.map((d) => {
      const pct = pctOf(d);
      return `<article class="card doc" data-open="${d.id}" tabindex="0" aria-label="${esc(d.title)}">
        <div class="cover">${d.cover ? `<img src="${d.cover}" alt="" loading="lazy">` : `<span class="cover-ph">${d.kind === 'text' ? I.text : I.book}<b>${esc(d.title.slice(0, 60))}</b></span>`}
          <span class="kind">${d.kind === 'pdf' ? 'PDF' : 'Article'}</span></div>
        <div class="doc-body">
          <h3>${esc(d.title)}</h3>
          <div class="meta">${d.author ? `<span>${esc(d.author.slice(0, 40))}</span>` : ''}<span>${d.kind === 'pdf' ? `${d.pages} pages` : 'Article'}</span>${d.seconds ? `<span>${fmtTime(d.seconds)} read</span>` : ''}${isFinished(d) ? '<span class="chip ok">Finished</span>' : ''}</div>
          <div class="prog"><div class="bar" title="${(d.readPages || []).length} of ${d.pages || 1} ${d.kind === 'pdf' ? 'pages' : 'parts'} read"><i style="width:${pct}%"></i></div><span>${pct}%</span></div>
          ${d.missing ? (inCloud(d) ? '<span class="chip ok">In your account: tap to open</span>'
            : d.cloud && !account.signedIn() ? '<span class="chip warn">Sign in to open this PDF</span>'
            : '<span class="chip warn">File missing: open the PDF again</span>') : ''}
        </div>
        <button class="icon menu" data-del="${d.id}" title="Remove from library" aria-label="Remove ${esc(d.title)}">${I.trash}</button>
      </article>`;
    }).join('') || '<p class="muted">No documents match.</p>';
  };
  draw();
  renderSuggestions($('#suggest', body), docs);
  $('[data-libq]', body).addEventListener('input', (e) => { q = e.target.value; draw(); });
  $('[data-sort]', body).addEventListener('change', (e) => { sort = e.target.value; try { localStorage.setItem('rs.sort', sort); } catch { /* private mode */ } draw(); });
  body.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation();
      const doc = docs.find((d) => d.id === del.dataset.del);
      if (!doc) return;
      const notes = (await db.byDoc('notes', doc.id)).length;
      const card = del.closest('.doc');
      if (!del.dataset.sure) {
        del.dataset.sure = '1';
        del.innerHTML = `<span class="tiny" style="padding:0 6px">Remove${notes ? ` (+${notes} notes)` : ''}?</span>`;
        del.style.width = 'auto';
        setTimeout(() => { if (del.isConnected) { delete del.dataset.sure; del.innerHTML = I.trash; del.style.width = ''; } }, 4000);
        return;
      }
      await db.delDoc(doc.id);
      removeCloudFile(doc);
      docs.splice(docs.indexOf(doc), 1);
      card.remove();
      toast('Removed from your library');
      return;
    }
    const open = e.target.closest('[data-open]');
    if (open) {
      const doc = docs.find((d) => d.id === open.dataset.open);
      if (doc && doc.missing) {
        // Saved in the account (added on another device): download it once, then open it.
        if (inCloud(doc)) {
          showBusy(`Downloading ${doc.title.slice(0, 60)}…`);
          let blob = null;
          try { blob = await fetchDocFile(doc); } catch { blob = null; } finally { hideBusy(); }
          if (blob) { location.hash = `#/read/${doc.id}`; return; }
          toast('Could not download this PDF. Check your connection and try again.', 4000);
          return;
        }
        if (doc.cloud && !account.signedIn()) { toast('Sign in to open the PDFs saved in your account.', 4000); signInDialog(); return; }
        toast(doc.size > MAX_CLOUD ? 'This PDF is larger than 50 MB, so it stays on the device where you added it. Open the same file again here.' : 'Open the same PDF file again to reconnect it.', 5000);
        $('#file').click();
        return;
      }
      location.hash = `#/read/${open.dataset.open}`;
    }
  });
  body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-open]')) location.hash = `#/read/${e.target.dataset.open}`; });
}

// ------------------------------------------------------------------ Vocabulary (SM-2 style review)
export function schedule(w, grade) {
  // grade: 0 again, 1 hard, 2 good, 3 easy
  const next = { ...w };
  if (grade === 0) { next.reps = 0; next.ivl = 0; next.ease = Math.max(1.3, (w.ease || 2.5) - 0.2); }
  else {
    next.reps = (w.reps || 0) + 1;
    const ease = Math.max(1.3, (w.ease || 2.5) + [0, -0.15, 0, 0.15][grade]);
    next.ease = ease;
    if (next.reps === 1) next.ivl = grade === 3 ? 3 : 1;
    else if (next.reps === 2) next.ivl = grade === 1 ? 3 : grade === 3 ? 8 : 6;
    else next.ivl = Math.round((w.ivl || 1) * (grade === 1 ? 1.2 : grade === 3 ? ease * 1.3 : ease));
  }
  const d = new Date();
  d.setDate(d.getDate() + next.ivl);
  next.due = today(d);
  return next;
}

async function vocab(body) {
  const words = (await db.all('vocab')).sort((a, b) => b.at - a.at);
  const due = words.filter((w) => w.due <= today());
  if (!words.length) { body.innerHTML = `<div class="empty">${I.word}<p>No words yet. While reading, select a word and press <b>Word</b> or <b>Define</b>.</p></div>`; return; }
  body.innerHTML = `<div class="toolbar">
      <button class="btn primary" data-review ${due.length ? '' : 'disabled'}>${I.cards} Review ${due.length} due</button>
      <input class="input" type="search" placeholder="Search words" data-vq aria-label="Search words">
      <span class="grow"></span>
      <button class="btn small" data-csv>${I.download} CSV</button>
    </div>
    <div id="review"></div>
    <div class="list" id="words"></div>`;
  const draw = (q = '') => {
    const ql = q.toLowerCase();
    $('#words', body).innerHTML = words.filter((w) => !ql || `${w.word} ${w.vi} ${w.en}`.toLowerCase().includes(ql)).map((w) => `
      <div class="card item"><div class="body"><h4>${esc(w.word)} <span class="chip">${esc(w.pos || '')}</span></h4>
        ${w.vi ? `<p class="vi" style="font-family:var(--serif)">${esc(w.vi)}</p>` : ''}${w.en ? `<p class="tiny muted">${esc(w.en)}</p>` : ''}
        ${w.example ? `<p class="tiny"><i>${esc(w.example)}</i></p>` : ''}
        <p class="tiny muted">${esc(w.docTitle || '')}${w.page ? ` · p. ${w.page}` : ''} · next review ${w.due <= today() ? 'today' : w.due}</p></div>
        <button class="icon" data-delw="${w.id}" aria-label="Delete ${esc(w.word)}">${I.trash}</button></div>`).join('');
  };
  draw();
  $('[data-vq]', body).addEventListener('input', (e) => draw(e.target.value));
  body.addEventListener('click', async (e) => {
    const d = e.target.closest('[data-delw]');
    if (d) { await db.del('vocab', d.dataset.delw); words.splice(words.findIndex((w) => w.id === d.dataset.delw), 1); d.closest('.card').remove(); return; }
    if (e.target.closest('[data-csv]')) {
      const q = (s) => `"${String(s || '').replace(/"/g, '""')}"`;
      download(`reading-studio-words-${today()}.csv`, `﻿word,part of speech,vietnamese,english,example,source\n${words.map((w) => [w.word, w.pos, w.vi, w.en, w.example, w.docTitle].map(q).join(',')).join('\n')}`, 'text/csv');
      return;
    }
    if (e.target.closest('[data-review]')) review(body, due.slice(0, 40));
  });
}

function review(body, queue) {
  const box = $('#review', body);
  let i = 0, shown = false;
  const draw = () => {
    if (i >= queue.length) { box.innerHTML = `<div class="card flash"><div class="word">Done for today</div><p class="muted">You reviewed ${queue.length} words.</p><button class="btn" data-backwords>Back to words</button></div>`; return; }
    const w = queue[i];
    box.innerHTML = `<div class="card flash" tabindex="-1">
      <p class="tiny muted">${i + 1} / ${queue.length}</p>
      <div class="word">${esc(w.word)}</div>
      ${w.example ? `<p class="ctx">${esc(w.example)}</p>` : ''}
      ${shown ? `<p class="vi" style="font-family:var(--serif);font-size:1.25rem">${esc(w.vi)}</p><p class="muted">${esc(w.en)}</p>
        <div class="grade"><button class="btn" data-g="0">Again</button><button class="btn" data-g="1">Hard</button><button class="btn primary" data-g="2">Good</button><button class="btn" data-g="3">Easy</button></div>`
        : '<div class="grade"><button class="btn primary" data-showw>Show meaning</button></div>'}
    </div>`;
    box.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  box.onclick = async (e) => {
    if (e.target.closest('[data-backwords]')) { vocab(body); return; }
    if (e.target.closest('[data-showw]')) { shown = true; draw(); return; }
    const g = e.target.closest('[data-g]');
    if (!g) return;
    const grade = +g.dataset.g;
    const next = schedule(queue[i], grade);
    await db.put('vocab', next);
    if (grade === 0) queue.push(next);
    i++; shown = false; draw();
  };
  draw();
}

// ------------------------------------------------------------------ Reading list
async function readingList(body) {
  const items = (await db.all('list')).sort((a, b) => b.at - a.at);
  if (!items.length) { body.innerHTML = `<div class="empty">${I.globe}<p>Papers you save from <b>Related</b> in the reader appear here.</p></div>`; return; }
  const status = { 'to-read': 'To read', reading: 'Reading', done: 'Done' };
  body.innerHTML = `<div class="toolbar"><button class="btn small" data-refs>${I.copy} Copy all as APA references</button></div><div class="list">${items.map((p) => `
    <div class="card item paper" data-lid="${esc(p.id)}"><div class="body">
      <h4>${esc(p.title)}</h4>
      <div class="m">${esc((p.authors || []).slice(0, 3).join(', '))}${(p.authors || []).length > 3 ? ' et al.' : ''}${p.year ? ` · ${p.year}` : ''}${p.venue ? ` · ${esc(p.venue)}` : ''}</div>
      ${p.fromDoc ? `<p class="tiny muted">Found while reading: ${esc(p.fromDoc)}</p>` : ''}
      <div class="toolbar" style="margin:8px 0 0">
        <select class="input" style="width:auto" data-status aria-label="Status">${Object.entries(status).map(([k, v]) => `<option value="${k}" ${p.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        ${p.pdf ? `<button class="btn small primary" data-readpdf>${I.book} Read here</button><a class="btn small" href="${esc(p.pdf)}" target="_blank" rel="noopener">${I.download} PDF</a>` : ''}
        ${p.url ? `<a class="btn small quiet" href="${esc(p.url)}" target="_blank" rel="noopener">${I.external} Open</a>` : ''}
        <button class="btn small quiet" data-apa>${I.copy} APA</button>
        <button class="icon" data-dell aria-label="Remove">${I.trash}</button>
      </div></div></div>`).join('')}</div>`;
  const find = (el) => items.find((p) => p.id === el.closest('[data-lid]').dataset.lid);
  body.addEventListener('change', async (e) => {
    if (!e.target.matches('[data-status]')) return;
    const p = find(e.target);
    p.status = e.target.value;
    await db.put('list', p);
  });
  body.addEventListener('click', async (e) => {
    if (e.target.closest('[data-refs]')) {
      const refs = items.map(apa).sort().join('\n\n');
      navigator.clipboard.writeText(refs).then(() => toast('References copied (APA 7). Check them before you submit.'), () => toast('Copy is blocked'));
      return;
    }
    const card = e.target.closest('[data-lid]');
    if (!card) return;
    const p = find(card);
    if (e.target.closest('[data-dell]')) { await db.del('list', p.id); card.remove(); return; }
    if (e.target.closest('[data-apa]')) { navigator.clipboard.writeText(apa(p)).then(() => toast('APA reference copied'), () => toast('Copy is blocked')); return; }
    if (e.target.closest('[data-readpdf]')) {
      const id = await addFromUrl(p.pdf, p.title);
      if (id) { p.status = p.status === 'to-read' ? 'reading' : p.status; await db.put('list', p); location.hash = `#/read/${id}`; }
    }
  });
}

// ------------------------------------------------------------------ Progress
/** Reading time per calendar day, added up over all devices (other devices' days are stored as "day@device"). */
export async function readingDays() {
  const out = {};
  for (const d of await db.all('days')) {
    const day = String(d.day).slice(0, 10);
    const o = out[day] || (out[day] = { seconds: 0, pages: 0 });
    o.seconds += d.seconds || 0;
    o.pages += d.pages || 0;
  }
  return out;
}

async function progress(body, s) {
  const byDay = await readingDays();
  const sec = (d) => (byDay[d] || {}).seconds || 0;
  const last = [];
  for (let i = 13; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); last.push(today(d)); }
  let streak = 0;
  for (let i = 0; i < 3650; i++) {
    const d = new Date(); d.setDate(d.getDate() - i);
    if (sec(today(d)) >= 60) streak++;
    else if (i === 0) continue; // today not started yet does not break the streak
    else break;
  }
  const todaySec = sec(today());
  const week = last.slice(-7).reduce((a, d) => a + sec(d), 0);
  const month = (() => { let t = 0; for (let i = 0; i < 30; i++) { const d = new Date(); d.setDate(d.getDate() - i); t += sec(today(d)); } return t; })();
  const total = Object.values(byDay).reduce((a, d) => a + d.seconds, 0);
  const [docs, words, notes] = await Promise.all([db.all('docs'), db.all('vocab'), db.all('notes')]);
  const pagesRead = docs.reduce((a, d) => a + ((d.readPages || []).length), 0);
  const finished = docs.filter((d) => isFinished(d)).length;
  const max = Math.max(s.goal * 60, ...last.map(sec));
  const hrs = (x) => (x / 3600).toFixed(x >= 36000 ? 0 : 1);
  // 12-week calendar (Monday first), darker = more reading.
  const start = new Date(); start.setDate(start.getDate() - 83 - ((start.getDay() + 6) % 7));
  const cells = [];
  for (let i = 0; i < 84 + ((new Date().getDay() + 6) % 7) + 1 && cells.length < 91; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    if (d > new Date()) break;
    const v = sec(today(d));
    const lvl = v <= 0 ? 0 : v < 600 ? 1 : v < 1800 ? 2 : v < 3600 ? 3 : 4;
    cells.push(`<i class="l${lvl}" title="${today(d)}: ${fmtTime(v)}"></i>`);
  }
  const topDocs = docs.filter((d) => d.seconds > 0).sort((a, b) => b.seconds - a.seconds).slice(0, 10);
  body.innerHTML = `
    <div class="stats">
      <div class="card stat"><b>${fmtTime(todaySec)}</b><span>Today · goal ${s.goal} min</span><div class="bar" style="margin-top:8px"><i style="width:${Math.min(100, (todaySec / (s.goal * 60)) * 100)}%"></i></div></div>
      <div class="card stat"><b>${streak} ${streak === 1 ? 'day' : 'days'}</b><span>Reading streak</span></div>
      <div class="card stat"><b>${hrs(week)} h</b><span>This week</span></div>
      <div class="card stat"><b>${hrs(month)} h</b><span>Last 30 days</span></div>
      <div class="card stat"><b>${hrs(total)} h</b><span>Total reading hours</span></div>
      <div class="card stat"><b>${pagesRead}</b><span>Pages read</span></div>
      <div class="card stat"><b>${finished} / ${docs.length}</b><span>Documents finished</span></div>
      <div class="card stat"><b>${notes.length} · ${words.length}</b><span>Notes · words saved</span></div>
    </div>
    <div class="two">
      <div class="card"><div class="section-head"><h2>Last 14 days</h2><span class="muted tiny">minutes of active reading</span></div>
        <div class="chart" role="img" aria-label="Minutes read on each of the last 14 days">${last.map((d) => {
          const v = sec(d);
          return `<div class="col ${v >= s.goal * 60 ? 'goal' : ''}" title="${d}: ${fmtTime(v)}"><i style="height:${Math.max(1, (v / max) * 100)}%"></i><span>${d.slice(8)}</span></div>`;
        }).join('')}</div>
        <p class="tiny muted">Time counts only while you actively read (scrolling, selecting or using the tools). Green days reached your goal.</p>
      </div>
      <div class="card"><div class="section-head"><h2>12 weeks</h2><span class="muted tiny">each square is a day</span></div>
        <div class="heat" role="img" aria-label="Reading time per day for the last 12 weeks">${cells.join('')}</div>
        <div class="heat-key tiny muted">Less <i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i> More</div>
      </div>
    </div>
    <div class="card" style="margin-top:16px"><div class="section-head"><h2>Time per document</h2></div>
      ${topDocs.length ? `<table class="doctime"><thead><tr><th>Document</th><th>Reading time</th><th>Read</th><th>Last read</th></tr></thead><tbody>${topDocs.map((d) => `
        <tr data-open="${d.id}"><td><b>${esc(d.title)}</b>${isFinished(d) ? ' <span class="chip ok">Finished</span>' : ''}</td><td>${fmtTime(d.seconds)}</td>
        <td>${d.kind === 'pdf' ? `${(d.readPages || []).length} / ${d.pages} pages` : `${(d.readPages || []).length} parts`}</td><td>${ago(d.lastReadAt || d.openedAt)}</td></tr>`).join('')}</tbody></table>`
        : '<p class="muted">Open a document and start reading: your reading time appears here.</p>'}
    </div>`;
  body.onclick = (e) => { const r = e.target.closest('[data-open]'); if (r) location.hash = `#/read/${r.dataset.open}`; };
}

/** A document counts as finished when at least 90% of its pages (or parts) were read. */
export const isFinished = (d) => {
  const n = d.pages || 0;
  return n > 0 && (d.readPages || []).length >= Math.max(1, Math.ceil(n * 0.9));
};

// ------------------------------------------------------------------ Suggested reading
/**
 * Topics and papers suggested from what the reader has opened recently (OpenAlex topics of the closest matching
 * works, and the works OpenAlex lists as related). Kept for a day per set of documents, so it costs nothing to show.
 */
async function suggestionsFor(docs) {
  const recent = docs.filter((d) => d.openedAt).sort((a, b) => b.openedAt - a.openedAt).slice(0, 4);
  if (!recent.length) return null;
  const sig = `${today()}|${recent.map((d) => d.id).join(',')}`;
  const cached = await db.get('kv', 'suggest').catch(() => null);
  if (cached && cached.sig === sig) return cached;
  const counts = new Map();
  const related = [];
  for (const d of recent) {
    try {
      const r = await topicsFor(d.title);
      for (const t of r.topics) {
        const c = counts.get(t.id) || { ...t, score: 0 };
        c.score += t.weight;
        counts.set(t.id, c);
      }
      related.push(...r.related.slice(0, 4));
    } catch { /* offline or rate limited */ }
  }
  const topics = [...counts.values()].sort((a, b) => b.score - a.score).slice(0, 8);
  const titles = new Set(docs.map((d) => d.title.toLowerCase()));
  let papers = [];
  try { papers = (await worksById(related)).filter((p) => !titles.has(p.title.toLowerCase())).slice(0, 6); } catch { /* ignore */ }
  if (papers.length < 3 && topics[0]) {
    try { papers = papers.concat((await searchWorks('', { filter: `topics.id:${topics[0].id}`, sort: 'cited', perPage: 6 })).papers).slice(0, 6); } catch { /* ignore */ }
  }
  const seen = new Set();
  papers = papers.filter((p) => !seen.has(p.id) && seen.add(p.id));
  const out = { sig, topics, papers, basis: recent.map((d) => d.title).slice(0, 2) };
  if (topics.length || papers.length) await db.put('kv', out, 'suggest');
  return out;
}

function paperCard(p, saved) {
  return `<div class="card paper sp">
    <h4>${esc(p.title)}</h4>
    <div class="m">${esc(p.authors.slice(0, 3).join(', '))}${p.authors.length > 3 || p.moreAuthors ? ' et al.' : ''}${p.year ? ` · ${p.year}` : ''}${p.venue ? ` · ${esc(p.venue)}` : ''} · cited ${p.cited}</div>
    ${p.abstract ? `<p>${esc(p.abstract)}</p>` : ''}
    <div class="acts">
      ${p.pdf ? `<button class="btn small primary" data-sread="${esc(p.id)}">${I.book} Read here</button>` : ''}
      ${p.url ? `<a class="btn small quiet" href="${esc(p.url)}" target="_blank" rel="noopener">${I.external} Open</a>` : ''}
      <button class="btn small" data-ssave="${esc(p.id)}" ${saved.has(p.id) ? 'disabled' : ''}>${saved.has(p.id) ? `${I.check} In reading list` : `${I.plus} Reading list`}</button>
    </div></div>`;
}

async function renderSuggestions(box, docs) {
  if (!box || !navigator.onLine) return;
  let data;
  try { data = await suggestionsFor(docs); } catch { return; }
  if (!data || (!data.topics.length && !data.papers.length) || !box.isConnected) return;
  const saved = new Set((await db.all('list')).map((x) => x.id));
  let shown = data.papers;
  const draw = (label) => {
    box.hidden = false;
    box.innerHTML = `
      <div class="section-head"><h2>Suggested for you</h2><span class="muted tiny">based on ${data.basis.map((t) => `“${esc(t.slice(0, 50))}”`).join(' and ')}</span></div>
      ${data.topics.length ? `<div class="topics"><span class="muted tiny">Topics to explore</span>${data.topics.map((t) => `<button class="topic" data-topic="${esc(t.id)}" title="${esc(t.field)}">${esc(t.name)}</button>`).join('')}</div>` : ''}
      ${label ? `<p class="tiny muted">${label}</p>` : ''}
      <div class="sgrid">${shown.map((p) => paperCard(p, saved)).join('') || '<p class="muted">No papers found for this topic.</p>'}</div>
      <p class="tiny muted">From OpenAlex, an open index of scholarly works. Check each paper before you cite it.</p>`;
  };
  draw('');
  box.onclick = async (e) => {
    const t = e.target.closest('[data-topic]');
    if (t) {
      $$('.topic', box).forEach((b) => b.classList.toggle('on', b === t));
      const topic = data.topics.find((x) => x.id === t.dataset.topic);
      try {
        shown = (await searchWorks('', { filter: `topics.id:${topic.id}`, sort: 'cited', perPage: 6, oaOnly: false })).papers;
        draw(`Most cited papers on <b>${esc(topic.name)}</b>`);
        $$('.topic', box).forEach((b) => b.classList.toggle('on', b.dataset.topic === topic.id));
      } catch { toast('Could not load papers. Check your connection.'); }
      return;
    }
    const sv = e.target.closest('[data-ssave]');
    if (sv) {
      const p = shown.find((x) => x.id === sv.dataset.ssave);
      await db.put('list', { ...p, status: 'to-read', at: Date.now(), fromDoc: 'Suggested for you' });
      saved.add(p.id);
      sv.disabled = true; sv.innerHTML = `${I.check} In reading list`;
      return;
    }
    const rd = e.target.closest('[data-sread]');
    if (rd) {
      const p = shown.find((x) => x.id === rd.dataset.sread);
      const id = await addFromUrl(p.pdf, p.title);
      if (id) location.hash = `#/read/${id}`;
    }
  };
}
