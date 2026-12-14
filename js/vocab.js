// Vocabulary page: saved words with spaced review (SM-2 style flashcards), five practice games,
// pronunciation, filters, editing and export. Everything runs in the browser: no AI calls, no cost.
// Practice games do not move a word's schedule, except that a missed word comes back for review today.
import { db } from './db.js';
import { $, esc, toast, download, today, I } from './util.js';

// Tells the page header to update the "N due" count after a review.
const countsChanged = () => document.dispatchEvent(new Event('vocab-changed'));

// ------------------------------------------------------------------ Scheduling
/** Next review of a word after a flashcard grade: 0 again, 1 hard, 2 good, 3 easy. */
export function schedule(w, grade) {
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

const MASTERED = 21; // days between reviews from which a word counts as mastered
export const stage = (w) => (!w.reps && !w.ivl ? 'new' : (w.ivl || 0) >= MASTERED ? 'mastered' : 'learning');
const STAGE = { new: 'New', learning: 'Learning', mastered: 'Mastered' };
const inDays = (n) => (n <= 0 ? 'today' : n === 1 ? '1 day' : n < 30 ? `${n} days` : n < 365 ? `${Math.round(n / 30)} mo` : `${(n / 365).toFixed(1)} y`);
const meaning = (w) => w.vi || w.en || '';

// ------------------------------------------------------------------ Pronunciation
const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
export function speak(text, rate = 0.9) {
  if (!canSpeak() || !text) return false;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    u.rate = rate;
    const v = speechSynthesis.getVoices().find((x) => /^en[-_]/i.test(x.lang));
    if (v) u.voice = v;
    speechSynthesis.speak(u);
    return true;
  } catch { return false; }
}

// ------------------------------------------------------------------ American English IPA
// From the CMU Pronouncing Dictionary (data/ipa-us.txt, built by tools/build-ipa.py), loaded only when a word
// has no IPA yet. The result is saved on the word, so it syncs and other devices never need the list.
let ipaMap = null;
async function loadIpa() {
  if (!ipaMap) {
    ipaMap = fetch('data/ipa-us.txt').then((r) => (r.ok ? r.text() : '')).then((txt) => {
      const m = new Map();
      for (const line of txt.split('\n')) { const k = line.indexOf('\t'); if (k > 0) m.set(line.slice(0, k), line.slice(k + 1)); }
      return m;
    }).catch(() => { ipaMap = null; return new Map(); });
  }
  return ipaMap;
}
const LETTERS = { a: 'eɪ', b: 'biː', c: 'siː', d: 'diː', e: 'iː', f: 'ɛf', g: 'dʒiː', h: 'eɪtʃ', i: 'aɪ', j: 'dʒeɪ', k: 'keɪ', l: 'ɛl', m: 'ɛm', n: 'ɛn', o: 'oʊ', p: 'piː', q: 'kjuː', r: 'ɑːr', s: 'ɛs', t: 'tiː', u: 'juː', v: 'viː', w: 'ˈdʌbəljuː', x: 'ɛks', y: 'waɪ', z: 'ziː' };
/** An acronym said letter by letter: HSD -> ˌeɪtʃˌɛsˈdiː. */
const spell = (s) => [...s.toLowerCase()].map((c, k, a) => (k === a.length - 1 ? 'ˈ' : 'ˌ') + LETTERS[c]).join('').replace(/[ˈˌ](ˈ)/g, '$1');
/** IPA of a word or short phrase, e.g. "interrogate" -> "/ɪnˈtɛrəˌɡeɪt/"; '' if a part is unknown. */
export function ipaOf(term, map) {
  const clean = String(term || '').replace(/[’]/g, "'").trim();
  const whole = map.get(clean.toLowerCase());
  if (whole) return `/${whole}/`;
  const parts = clean.split(/\s+/).filter(Boolean);
  if (!parts.length || parts.length > 6) return '';
  const look = (raw) => {
    const p = raw.replace(/^[^A-Za-z']+|[^A-Za-z']+$/g, '');
    if (!p) return null;
    if (/^[A-Z]{2,6}s?$/.test(p)) return map.get(p) || spell(p.replace(/s$/, '')) + (p.endsWith('s') ? 'z' : ''); // acronyms
    const l = p.toLowerCase();
    let v = map.get(l);
    if (!v && l.includes('-')) { const bits = l.split('-').map((b) => map.get(b)); if (bits.every(Boolean)) v = bits.join(' '); }
    if (!v && l.endsWith("'s")) { const b = map.get(l.slice(0, -2)); if (b) v = b + (/([szʃʒ]|tʃ|dʒ)$/.test(b) ? 'ɪz' : /[ptkfθ]$/.test(b) ? 's' : 'z'); }
    return v || '';
  };
  const out = [];
  for (const raw of parts) {
    const v = look(raw);
    if (v === null) continue;
    if (!v) return '';
    out.push(v);
  }
  return out.length ? `/${out.join(' ')}/` : '';
}
/** Adds IPA to saved words that do not have it yet (once per word). Returns how many were changed. */
export async function fillIpa(words) {
  const todo = words.filter((w) => w.ipa === undefined);
  if (!todo.length) return 0;
  const map = await loadIpa();
  if (!map.size) return 0;
  for (const w of todo) { w.ipa = ipaOf(w.word, map); await db.put('vocab', w); }
  return todo.length;
}
const ipaHtml = (w) => (w.ipa ? `<span class="vipa" title="American English">${esc(w.ipa)}</span>` : '');

// ------------------------------------------------------------------ Word forms in the example sentence
/** A pattern that finds the saved word in its example, also as "underscores", "illuminating", "concomitantly". */
export function formPattern(word) {
  const w = String(word || '').trim().toLowerCase();
  if (!w) return null;
  const e = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (/\s/.test(w)) return new RegExp(e(w), 'i');
  const root = w.length > 4 && w.endsWith('e') ? w.slice(0, -1) : w.length > 4 && w.endsWith('y') ? w.slice(0, -1) : w;
  return new RegExp(`(?<![\\p{L}])${e(root)}[\\p{L}]{0,5}(?![\\p{L}])`, 'iu');
}
/** The example with the word replaced by a blank, or '' if the word is not in it. */
export function gapped(w) {
  const re = formPattern(w.word);
  const ex = String(w.example || '').replace(/\s+—\s+[^—]*$/, ''); // drop the "— Author (year), p. 3" source
  if (!re || !re.test(ex)) return '';
  return ex.replace(re, '_____');
}
const gapHtml = (s) => esc(s).replace('_____', '<span class="vgap" aria-label="blank"></span>');

// ------------------------------------------------------------------ Page
const MODES = [
  ['meaning', I.quiz, 'Meaning quiz', 'See the word, choose its meaning.'],
  ['word', I.word, 'Word quiz', 'See the meaning, choose the word.'],
  ['gap', I.text, 'Fill the gap', 'Put the word back into the sentence you read.'],
  ['spell', I.pen, 'Spell it', 'Read the meaning, type the word.'],
  ['listen', I.chat, 'Listen and write', 'Hear the word, type what you hear.'],
];
const view = { q: '', src: '', st: 'all', sort: 'new' }; // remembered while the app is open

export async function vocab(body) {
  const words = (await db.all('vocab')).sort((a, b) => b.at - a.at);
  if (!words.length) { body.innerHTML = `<div class="empty">${I.word}<p>No words yet. While reading, select a word and press <b>Word</b> or <b>Define</b>.</p></div>`; return; }
  const t = today();
  const due = () => words.filter((w) => w.due <= t);
  const week = Date.now() - 7 * 864e5;
  const n = { new: 0, learning: 0, mastered: 0 };
  words.forEach((w) => n[stage(w)]++);
  const sources = [...new Map(words.filter((w) => w.docId).map((w) => [w.docId, w.docTitle || 'Untitled'])).entries()];
  const speakOk = canSpeak();

  body.innerHTML = `
    <div class="stats vstats">
      <div class="card stat"><b>${words.length}</b><span>Words saved · ${words.filter((w) => w.at > week).length} this week</span></div>
      <div class="card stat"><b>${due().length}</b><span>Due for review today</span></div>
      <div class="card stat"><b>${n.new}</b><span>New</span></div>
      <div class="card stat"><b>${n.learning}</b><span>Learning</span></div>
      <div class="card stat"><b>${n.mastered}</b><span>Mastered (${MASTERED}+ days)</span><div class="bar" style="margin-top:8px"><i style="width:${Math.round((n.mastered / words.length) * 100)}%"></i></div></div>
    </div>
    <div class="card vpractice">
      <div class="section-head" style="margin:0 0 4px"><h3 style="font-size:1.05rem;margin:0">Practise your words</h3><span class="grow"></span>
        <button class="btn primary" data-review ${due().length ? '' : 'disabled'}>${I.cards} Review ${due().length} due</button></div>
      <p class="tiny muted" style="margin:0 0 10px">Flashcards plan each word's next review. The games below are extra practice: a word you miss comes back for review today.</p>
      <div class="vmodes">${MODES.map(([id, icon, name, desc]) => `
        <button class="vmode" data-mode="${id}" ${id === 'listen' && !speakOk ? 'disabled title="This browser cannot read words aloud"' : ''}>${icon}<b>${name}</b><span>${desc}</span></button>`).join('')}</div>
      <div class="toolbar" style="margin:12px 0 0">
        <label class="tiny muted">Words <select class="input" style="width:auto" data-pset aria-label="Which words to practise">
          <option value="weak">Due and weak first</option><option value="recent">Newest</option><option value="all">All, mixed</option>
          ${sources.map(([id, title]) => `<option value="doc:${esc(id)}">From: ${esc(title.slice(0, 48))}</option>`).join('')}
        </select></label>
        <label class="tiny muted">How many <select class="input" style="width:auto" data-psize aria-label="Number of questions"><option>10</option><option selected>15</option><option>25</option></select></label>
      </div>
    </div>
    <div id="review"></div>
    <div class="toolbar vfilters">
      <input class="input" type="search" placeholder="Search words and meanings" data-vq aria-label="Search words" value="${esc(view.q)}">
      <select class="input" style="width:auto" data-vsrc aria-label="Source document"><option value="">All documents</option>${sources.map(([id, title]) => `<option value="${esc(id)}" ${view.src === id ? 'selected' : ''}>${esc(title.slice(0, 48))}</option>`).join('')}</select>
      <div class="seg" role="group" aria-label="Show">${[['all', 'All'], ['due', 'Due'], ['new', 'New'], ['learning', 'Learning'], ['mastered', 'Mastered']].map(([k, v]) => `<button data-vst="${k}" class="${view.st === k ? 'on' : ''}">${v}</button>`).join('')}</div>
      <select class="input" style="width:auto" data-vsort aria-label="Sort"><option value="new">Newest first</option><option value="az">A–Z</option><option value="due">Next review first</option><option value="hard">Hardest first</option></select>
      <span class="grow"></span>
      <button class="btn small" data-csv>${I.download} CSV</button>
      <button class="btn small" data-anki title="Tab-separated file for Anki or Quizlet">${I.download} Anki</button>
    </div>
    <p class="tiny muted" data-vcount></p>
    <div class="list" id="words"></div>`;
  $('[data-vsort]', body).value = view.sort;

  const shown = () => {
    const ql = view.q.toLowerCase();
    const list = words.filter((w) => (!ql || `${w.word} ${w.vi} ${w.en} ${w.example}`.toLowerCase().includes(ql))
      && (!view.src || w.docId === view.src)
      && (view.st === 'all' || (view.st === 'due' ? w.due <= t : stage(w) === view.st)));
    const by = {
      new: (a, b) => b.at - a.at,
      az: (a, b) => a.word.localeCompare(b.word),
      due: (a, b) => String(a.due).localeCompare(String(b.due)),
      hard: (a, b) => (a.ease || 2.5) - (b.ease || 2.5) || (a.reps || 0) - (b.reps || 0),
    }[view.sort];
    return list.sort(by);
  };
  const card = (w) => {
    const st = stage(w);
    const days = Math.round((new Date(w.due) - new Date(t)) / 864e5);
    return `<div class="card item vword" data-wid="${esc(w.id)}"><div class="body">
      <h4>${esc(w.word)} ${ipaHtml(w)} ${w.pos ? `<span class="chip">${esc(w.pos)}</span>` : ''} <span class="chip ${st === 'mastered' ? 'ok' : ''}">${STAGE[st]}</span>
        ${speakOk ? `<button class="icon vsay" data-say aria-label="Say ${esc(w.word)}" title="Listen">${I.chat}</button>` : ''}</h4>
      ${w.vi ? `<p class="vi" style="font-family:var(--serif)">${esc(w.vi)}</p>` : ''}${w.en ? `<p class="tiny muted">${esc(w.en)}</p>` : ''}
      ${w.example ? `<p class="tiny"><i>${esc(w.example)}</i></p>` : ''}
      ${w.memo ? `<p class="tiny vmemo">${I.note} ${esc(w.memo)}</p>` : ''}
      <p class="tiny muted">${w.docId ? `<a href="#/read/${esc(w.docId)}">${esc(w.docTitle || 'Document')}${w.page ? ` · p. ${w.page}` : ''}</a>` : esc(w.docTitle || '')} · next review ${w.due <= t ? '<b>today</b>' : `in ${inDays(days)}`}${w.reps ? ` · reviewed ${w.reps}×` : ''}</p>
      <div class="vedit" hidden></div></div>
      <div class="vactions"><button class="icon" data-editw aria-label="Edit ${esc(w.word)}" title="Edit">${I.pen}</button>
      <button class="icon" data-delw aria-label="Delete ${esc(w.word)}" title="Delete">${I.trash}</button></div></div>`;
  };
  const draw = () => {
    const list = shown();
    $('[data-vcount]', body).textContent = list.length === words.length ? `${words.length} words` : `${list.length} of ${words.length} words`;
    $('#words', body).innerHTML = list.length ? list.map(card).join('') : '<p class="muted">No words match.</p>';
  };
  draw();
  // Pronunciation for words saved before IPA existed (or on another device); redraws once it is in.
  // Added into the cards in place (no redraw), so an open edit form or the reading position is not disturbed.
  fillIpa(words).then((n) => {
    if (!n || !body.isConnected) return;
    for (const el of body.querySelectorAll('.vword[data-wid]')) {
      const w = words.find((x) => x.id === el.dataset.wid);
      const h = el.querySelector('h4');
      if (w && w.ipa && h && !h.querySelector('.vipa')) h.firstChild.after(document.createRange().createContextualFragment(` ${ipaHtml(w)}`));
    }
  }).catch(() => {});

  // Handlers are assigned (not added) so coming back from a game does not stack them.
  $('[data-vq]', body).oninput = (e) => { view.q = e.target.value; draw(); };
  body.onchange = (e) => {
    if (e.target.matches('[data-vsrc]')) { view.src = e.target.value; draw(); }
    if (e.target.matches('[data-vsort]')) { view.sort = e.target.value; draw(); }
  };
  body.onclick = async (e) => {
    const stb = e.target.closest('[data-vst]');
    if (stb) { view.st = stb.dataset.vst; body.querySelectorAll('[data-vst]').forEach((b) => b.classList.toggle('on', b === stb)); draw(); return; }
    const el = e.target.closest('[data-wid]');
    const w = el && words.find((x) => x.id === el.dataset.wid);
    if (w && e.target.closest('[data-say]')) { speak(w.word); return; }
    if (w && e.target.closest('[data-delw]')) {
      if (!confirmDelete(el)) return;
      await db.del('vocab', w.id); words.splice(words.indexOf(w), 1); el.remove(); countsChanged(); toast(`Deleted “${w.word}”`); return;
    }
    if (w && e.target.closest('[data-editw]')) { editForm(el, w); return; }
    if (w && e.target.closest('[data-savew]')) {
      const f = $('.vedit', el);
      for (const k of ['ipa', 'vi', 'en', 'example', 'memo']) w[k] = f.querySelector(`[name="${k}"]`).value.trim();
      await db.put('vocab', w); el.outerHTML = card(w); toast('Saved'); return;
    }
    if (w && e.target.closest('[data-cancelw]')) { el.outerHTML = card(w); return; }
    if (e.target.closest('[data-csv]')) {
      const q = (s) => `"${String(s || '').replace(/"/g, '""')}"`;
      download(`reading-studio-words-${t}.csv`, `﻿word,part of speech,vietnamese,english,example,my note,source,page,next review\n${words.map((x) => [x.word, x.pos, x.vi, x.en, x.example, x.memo, x.docTitle, x.page, x.due].map(q).join(',')).join('\n')}`, 'text/csv');
      return;
    }
    if (e.target.closest('[data-anki]')) {
      const c = (s) => String(s || '').replace(/[\t\r\n]+/g, ' ');
      download(`reading-studio-anki-${t}.txt`, `#separator:tab\n#html:false\n${words.map((x) => [x.word, [x.vi, x.en].filter(Boolean).join(' — '), x.example].map(c).join('\t')).join('\n')}`, 'text/plain');
      toast('In Anki: File → Import, then choose this file');
      return;
    }
    if (e.target.closest('[data-review]')) { flashcards(body, due().slice(0, 50), () => vocab(body)); return; }
    const m = e.target.closest('[data-mode]');
    if (m) {
      const set = pickSet(words, $('[data-pset]', body).value, +$('[data-psize]', body).value);
      practice(body, m.dataset.mode, set, words, () => vocab(body));
    }
  };
}

// A delete asks once: the first click arms the button, a second click within 3 s deletes.
function confirmDelete(el) {
  const b = $('[data-delw]', el);
  if (b.classList.contains('armed')) return true;
  b.classList.add('armed'); b.title = 'Click again to delete';
  toast('Click the bin again to delete this word');
  setTimeout(() => { b.classList.remove('armed'); b.title = 'Delete'; }, 3000);
  return false;
}

function editForm(el, w) {
  const f = $('.vedit', el);
  f.hidden = false;
  f.innerHTML = `<label class="tiny">Pronunciation (IPA, American English)<input class="input" name="ipa" value="${esc(w.ipa || '')}" placeholder="/ɪnˈtɛrəˌɡeɪt/"></label>
    <label class="tiny">Meaning in your language<input class="input" name="vi" value="${esc(w.vi || '')}"></label>
    <label class="tiny">English meaning<input class="input" name="en" value="${esc(w.en || '')}"></label>
    <label class="tiny">Example<textarea class="input" name="example" rows="2">${esc(w.example || '')}</textarea></label>
    <label class="tiny">My note (a collocation, your own sentence, a memory trick)<textarea class="input" name="memo" rows="2">${esc(w.memo || '')}</textarea></label>
    <div class="toolbar" style="margin:6px 0 0"><button class="btn small primary" data-savew>Save</button><button class="btn small quiet" data-cancelw>Cancel</button></div>`;
  f.querySelector('input').focus();
}

// ------------------------------------------------------------------ Choosing words to practise
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export function pickSet(words, how, size) {
  const t = today();
  let pool = words.filter((w) => meaning(w));
  if (how.startsWith('doc:')) pool = shuffle(pool.filter((w) => w.docId === how.slice(4)));
  else if (how === 'recent') pool = [...pool].sort((a, b) => b.at - a.at);
  else if (how === 'all') pool = shuffle(pool);
  else {
    // Due words first, then the hardest (low ease, few reviews), then the rest.
    const score = (w) => (w.due <= t ? 0 : 10) + (w.ease || 2.5) * 2 + Math.min(w.reps || 0, 5) + Math.random();
    pool = [...pool].sort((a, b) => score(a) - score(b));
  }
  return pool.slice(0, size);
}

// ------------------------------------------------------------------ Flashcards
function flashcards(body, queue, back) {
  const box = $('#review', body);
  let i = 0, open = false, flip = false;
  const done = new Set();
  const preview = (w, g) => inDays(schedule(w, g).ivl);
  const draw = () => {
    if (i >= queue.length) {
      box.innerHTML = `<div class="card flash"><div class="word">Done for today</div><p class="muted">You reviewed ${done.size} ${done.size === 1 ? 'word' : 'words'}.</p><button class="btn" data-back>Back to words</button></div>`;
      return;
    }
    const w = queue[i];
    const front = flip ? `<p class="vi" style="font-family:var(--serif);font-size:1.3rem">${esc(meaning(w))}</p>${w.vi && w.en ? `<p class="muted">${esc(w.en)}</p>` : ''}${gapped(w) ? `<p class="ctx">${gapHtml(gapped(w))}</p>` : ''}`
      : `<div class="word">${esc(w.word)}</div>${ipaHtml(w) ? `<p>${ipaHtml(w)}</p>` : ''}${w.example ? `<p class="ctx">${esc(w.example)}</p>` : ''}`;
    const backSide = flip ? `<div class="word">${esc(w.word)}</div>${ipaHtml(w) ? `<p>${ipaHtml(w)}</p>` : ''}` : `<p class="vi" style="font-family:var(--serif);font-size:1.25rem">${esc(w.vi)}</p><p class="muted">${esc(w.en)}</p>`;
    box.innerHTML = `<div class="card flash" tabindex="-1">
      <div class="toolbar" style="justify-content:space-between;margin:0"><span class="tiny muted">${i + 1} / ${queue.length}</span>
        <div class="seg" role="group" aria-label="Card side"><button data-flip="0" class="${flip ? '' : 'on'}">Word first</button><button data-flip="1" class="${flip ? 'on' : ''}">Meaning first</button></div>
        ${canSpeak() ? `<button class="icon" data-sayw title="Listen (S)" aria-label="Listen">${I.chat}</button>` : '<span></span>'}</div>
      ${front}
      ${open ? `${backSide}${w.memo ? `<p class="tiny vmemo">${esc(w.memo)}</p>` : ''}
        <div class="grade">${['Again', 'Hard', 'Good', 'Easy'].map((g, k) => `<button class="btn ${k === 2 ? 'primary' : ''}" data-g="${k}">${g}<small>${preview(w, k)}</small></button>`).join('')}</div>`
        : '<div class="grade"><button class="btn primary" data-showw>Show answer</button></div>'}
      <p class="tiny muted" style="margin-top:12px">Keys: Space shows the answer · 1 Again · 2 Hard · 3 Good · 4 Easy · S listen</p>
    </div>`;
    box.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const grade = async (g) => {
    const w = queue[i];
    const next = schedule(w, g);
    await db.put('vocab', next);
    countsChanged();
    done.add(w.id);
    if (g === 0) queue.push(next); // comes back at the end of this session
    i++; open = false; draw();
  };
  box.onclick = (e) => {
    if (e.target.closest('[data-back]')) { off(); back(); return; }
    const f = e.target.closest('[data-flip]');
    if (f) { flip = f.dataset.flip === '1'; draw(); return; }
    if (e.target.closest('[data-sayw]')) { speak(queue[i].word); return; }
    if (e.target.closest('[data-showw]')) { open = true; draw(); return; }
    const g = e.target.closest('[data-g]');
    if (g) grade(+g.dataset.g);
  };
  const key = (e) => {
    if (!box.isConnected) { off(); return; }
    if (e.target.matches('input, textarea, select') || i >= queue.length) return;
    if (e.key === ' ' || e.key === 'Enter') { if (!open) { e.preventDefault(); open = true; draw(); } }
    else if (open && ['1', '2', '3', '4'].includes(e.key)) grade(+e.key - 1);
    else if (e.key === 's' || e.key === 'S') speak(queue[i].word);
  };
  const off = () => document.removeEventListener('keydown', key);
  document.addEventListener('keydown', key);
  draw();
}

// ------------------------------------------------------------------ Practice games
/** Builds the questions of one game. Exported for tests. */
export function buildQuestions(mode, set, all) {
  const qs = [];
  for (const w of set) {
    if (mode === 'gap' && !gapped(w)) continue;
    if (mode === 'meaning' || mode === 'word' || mode === 'gap') {
      const showMeaning = mode === 'meaning';
      const label = (x) => (showMeaning ? meaning(x) : x.word);
      const seen = new Set([label(w).toLowerCase()]);
      const others = shuffle(all.filter((x) => x.id !== w.id && label(x)))
        .sort((a, b) => (b.pos === w.pos) - (a.pos === w.pos)) // same part of speech makes better distractors
        .filter((x) => { const k = label(x).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
        .slice(0, 3);
      if (!others.length) continue;
      const options = shuffle([w, ...others]);
      qs.push({ w, kind: 'choice', options: options.map(label), answer: options.indexOf(w) });
    } else {
      qs.push({ w, kind: 'type' });
    }
  }
  return qs;
}

const norm = (s) => String(s || '').trim().toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ');

function practice(body, mode, set, all, back) {
  const box = $('#review', body);
  const qs = buildQuestions(mode, set, all);
  const name = MODES.find((m) => m[0] === mode)[2];
  if (!qs.length) {
    box.innerHTML = `<div class="card flash"><p>${mode === 'gap' ? 'None of these words has an example sentence that contains it. Try another game or other words.' : 'Save at least two words with meanings to play this game.'}</p><button class="btn" data-back>Back to words</button></div>`;
    box.onclick = (e) => { if (e.target.closest('[data-back]')) back(); };
    return;
  }
  let i = 0, answered = null, hint = 0, typed = '';
  const missed = [];
  let right = 0;
  const prompt = (q) => {
    const w = q.w;
    if (mode === 'meaning') return `<div class="word">${esc(w.word)}</div>${ipaHtml(w) ? `<p>${ipaHtml(w)}</p>` : ''}${w.pos ? `<p class="tiny muted">${esc(w.pos)}</p>` : ''}`;
    if (mode === 'word') return `<p class="vi" style="font-family:var(--serif);font-size:1.3rem">${esc(meaning(w))}</p>${w.vi && w.en ? `<p class="muted">${esc(w.en)}</p>` : ''}`;
    if (mode === 'gap') return `<p class="ctx vctx">${gapHtml(gapped(w))}</p><p class="tiny muted">${esc(meaning(w))}</p>`;
    if (mode === 'spell') return `<p class="vi" style="font-family:var(--serif);font-size:1.3rem">${esc(meaning(w))}</p>${w.vi && w.en ? `<p class="muted">${esc(w.en)}</p>` : ''}${gapped(w) ? `<p class="ctx">${gapHtml(gapped(w))}</p>` : ''}`;
    return `<button class="btn vplay" data-play>${I.chat} Play again</button><p class="tiny muted">Type the word you hear.</p>`;
  };
  const hintText = (word) => word.split('').map((c, k) => (k < hint || c === ' ' || c === '-' ? c : '·')).join('');
  const draw = () => {
    if (i >= qs.length) { finish(); return; }
    const q = qs[i];
    const w = q.w;
    let answer = '';
    if (q.kind === 'choice') {
      answer = `<div class="quiz vchoices">${q.options.map((o, k) => {
        const cls = answered === null ? '' : k === q.answer ? 'right' : k === answered ? 'wrong' : '';
        return `<button class="opt ${cls}" data-opt="${k}" ${answered !== null ? 'disabled' : ''}><span class="vkey">${k + 1}</span>${esc(o)}</button>`;
      }).join('')}</div>`;
    } else {
      const ok = answered !== null && answered;
      answer = `<form class="vtype" data-typeform autocomplete="off">
          <input class="input ${answered === null ? '' : ok ? 'ok' : 'bad'}" data-typed value="${esc(typed)}" aria-label="Your answer" placeholder="Type the word" spellcheck="false" autocapitalize="off" ${answered !== null ? 'disabled' : ''}>
          ${answered === null ? `<button class="btn primary">Check</button><button type="button" class="btn quiet" data-hint>Hint</button>` : ''}
        </form>
        ${hint && answered === null ? `<p class="vhint">${esc(hintText(w.word))}</p>` : ''}
        ${answered !== null && !ok ? `<p>The word is <b>${esc(w.word)}</b>.</p>` : ''}`;
    }
    const after = answered === null ? '' : `<div class="vafter"><b>${esc(w.word)}</b> ${ipaHtml(w)}${w.pos ? ` <span class="chip">${esc(w.pos)}</span>` : ''} — ${esc(meaning(w))}${w.example ? `<p class="tiny"><i>${esc(w.example)}</i></p>` : ''}</div>
      <div class="grade"><button class="btn primary" data-next>${i + 1 < qs.length ? 'Next' : 'See results'}</button></div>`;
    box.innerHTML = `<div class="card flash vgame" tabindex="-1">
      <div class="toolbar" style="justify-content:space-between;margin:0"><span class="tiny muted">${name} · ${i + 1} / ${qs.length}</span>
        <span class="chip ok">${right} right</span><button class="btn small quiet" data-back>Stop</button></div>
      <div class="bar" style="margin:8px 0 14px"><i style="width:${(i / qs.length) * 100}%"></i></div>
      ${prompt(q)}${answer}${after}</div>`;
    const inp = $('[data-typed]', box);
    if (inp && answered === null) inp.focus();
    else $('[data-next]', box)?.focus();
    if (mode === 'listen' && answered === null && !hint) speak(w.word, 0.85);
  };
  const mark = async (ok) => {
    const w = qs[i].w;
    if (ok) right++;
    else {
      missed.push(w);
      // A missed word comes back in today's flashcard review.
      if (w.due > today()) { w.due = today(); await db.put('vocab', w); countsChanged(); }
    }
  };
  const finish = () => {
    const pct = Math.round((right / qs.length) * 100);
    box.innerHTML = `<div class="card flash"><div class="word">${right} / ${qs.length}</div>
      <p class="muted">${pct >= 90 ? 'Excellent. These words are sticking.' : pct >= 70 ? 'Good work. A little more practice and they are yours.' : 'Keep going: words get easier each time you meet them.'}</p>
      ${missed.length ? `<div class="vmissed"><p class="tiny muted">Words to look at again (added to today's review):</p>${missed.map((w) => `<p><b>${esc(w.word)}</b> — ${esc(meaning(w))}</p>`).join('')}</div>` : ''}
      <div class="grade">${missed.length ? '<button class="btn primary" data-again>Practise the missed words</button>' : ''}<button class="btn" data-back>Back to words</button></div></div>`;
    box.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const choose = async (k) => { if (answered !== null) return; answered = k; await mark(k === qs[i].answer); draw(); };
  const check = async () => {
    const inp = $('[data-typed]', box);
    if (!inp || answered !== null) return;
    if (!inp.value.trim()) { inp.focus(); return; }
    typed = inp.value;
    answered = norm(typed) === norm(qs[i].w.word);
    await mark(answered);
    draw();
  };
  const next = () => { i++; answered = null; hint = 0; typed = ''; draw(); };
  box.onclick = (e) => {
    if (e.target.closest('[data-back]')) { off(); back(); return; }
    if (e.target.closest('[data-again]')) { off(); practice(body, mode, missed, all, back); return; }
    if (e.target.closest('[data-play]')) { speak(qs[i].w.word, 0.75); $('[data-typed]', box)?.focus(); return; }
    if (e.target.closest('[data-hint]')) { hint = Math.min(hint + 1, qs[i].w.word.length - 1); typed = $('[data-typed]', box).value; draw(); return; }
    const o = e.target.closest('[data-opt]');
    if (o) { choose(+o.dataset.opt); return; }
    if (e.target.closest('[data-next]')) next();
  };
  box.onsubmit = (e) => { e.preventDefault(); check(); };
  const key = (e) => {
    if (!box.isConnected) { off(); return; }
    if (i >= qs.length) return;
    if (qs[i].kind === 'choice' && answered === null && /^[1-4]$/.test(e.key) && !e.target.matches('input, textarea, select')) { choose(+e.key - 1); return; }
    if (answered !== null && e.key === 'Enter' && !e.target.matches('button')) { e.preventDefault(); next(); }
  };
  const off = () => document.removeEventListener('keydown', key);
  document.addEventListener('keydown', key);
  draw();
}
