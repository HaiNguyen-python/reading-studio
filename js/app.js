// Reading Studio: start-up and the tiny hash router.
//   #/                 library
//   #/vocab, #/list, #/progress
//   #/cite             bibliography: references, export and import
//   #/read/<docId>     the reader (#/read/<docId>/<page> opens at a page)
import { account } from './account.js';
import { getSettings } from './db.js';
import { renderHome, addFile, syncLabel } from './home.js';
import { startSync, onSync } from './sync.js';
import { Reader } from './reader.js';
import { toast } from './util.js';

const root = document.getElementById('app');
let reader = null;

// keep: redraw the same screen in place (after a sync), keeping the scroll position.
async function route({ keep = false } = {}) {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  if (parts[0] === 'read' && parts[1]) {
    if (reader && reader.docId === parts[1]) return;
    if (reader) { reader.destroy(); reader = null; }
    reader = new Reader(root, parts[1], () => { reader = null; if (location.hash.startsWith('#/read/')) location.hash = '#/'; else route(); }, Number(parts[2]) || 0);
    await reader.open();
    return;
  }
  if (reader) { const r = reader; reader = null; await r.tick(true).catch(() => {}); await r.savePosition().catch(() => {}); r.destroy(); }
  document.title = 'Reading Studio · HaiEduTech';
  const tab = ['vocab', 'list', 'cite', 'progress'].includes(parts[0]) ? parts[0] : 'library';
  const y = window.scrollY;
  await renderHome(root, tab);
  window.scrollTo(0, keep ? y : 0);
}

async function start() {
  const s = await getSettings().catch(() => ({ theme: 'light' }));
  document.documentElement.dataset.theme = s.theme;
  const go = await account.start();
  if (!go) return; // leaving for the sign-in hub
  if (account.error) toast('Sign-in did not work. Please try again.');
  account.onChange(() => { if (!reader) route(); });
  window.addEventListener('hashchange', route);
  await route();

  // Library copy in the reader's account: refresh the home screen when another device's changes arrive.
  // Changes from another device redraw the home screen only when they touch what it shows, and never while the
  // reader is busy on it (a flashcard review or game, an edit form, typing, an open dialog). The redraw keeps the
  // scroll position. Otherwise only the counts in the header are updated.
  const SHOWS = { library: ['docs', 'list', 'notes'], cite: ['docs', 'list'], vocab: ['vocab'], list: ['list'], progress: ['days', 'docs', 'vocab', 'notes'] };
  onSync((st, pulled, stores = []) => {
    const el = document.querySelector('[data-syncstate]');
    if (el) el.textContent = syncLabel();
    if (!pulled || reader) return;
    const tab = location.hash.replace(/^#\/?/, '').split('/')[0] || 'library';
    const busy = document.querySelector('dialog[open], #review > *, .vedit:not([hidden])')
      || (document.activeElement && document.activeElement.matches('input, textarea, select'));
    if ((SHOWS[tab] || []).some((s) => stores.includes(s)) && !busy) route({ keep: true });
    else document.dispatchEvent(new Event('vocab-changed'));
  });
  startSync();

  // Files shared to the installed app (PWA share target / file handler) open straight in the reader.
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async (params) => {
      for (const h of params.files || []) {
        const id = await addFile(await h.getFile());
        if (id) location.hash = `#/read/${id}`;
      }
    });
  }
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // A new version has just taken over: start it at once on the home screen, or after the reader is closed.
    const had = !!navigator.serviceWorker.controller;
    let fresh = false;
    const restart = () => { if (fresh && !reader && !document.querySelector('dialog[open], #review > *') && !(document.activeElement && document.activeElement.matches('input, textarea'))) location.reload(); };
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !fresh) { fresh = true; restart(); } });
    window.addEventListener('hashchange', () => setTimeout(restart, 300));
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

start().catch((e) => {
  console.error(e);
  root.innerHTML = '<div class="empty"><p>Reading Studio could not start. It needs a modern browser with storage enabled (private windows may block it).</p></div>';
});
