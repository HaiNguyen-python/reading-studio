// Reading Studio: start-up and the tiny hash router.
//   #/                 library
//   #/vocab, #/list, #/progress
//   #/read/<docId>     the reader
import { account } from './account.js';
import { getSettings } from './db.js';
import { renderHome, addFile, syncLabel } from './home.js';
import { startSync, onSync } from './sync.js';
import { Reader } from './reader.js';
import { toast } from './util.js';

const root = document.getElementById('app');
let reader = null;

async function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  if (parts[0] === 'read' && parts[1]) {
    if (reader && reader.docId === parts[1]) return;
    if (reader) { reader.destroy(); reader = null; }
    reader = new Reader(root, parts[1], () => { reader = null; if (location.hash.startsWith('#/read/')) location.hash = '#/'; else route(); });
    await reader.open();
    return;
  }
  if (reader) { const r = reader; reader = null; await r.tick(true).catch(() => {}); await r.savePosition().catch(() => {}); r.destroy(); }
  document.title = 'Reading Studio · HaiEduTech';
  const tab = ['vocab', 'list', 'progress'].includes(parts[0]) ? parts[0] : 'library';
  await renderHome(root, tab);
  window.scrollTo(0, 0);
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
  onSync((st, pulled) => {
    const el = document.querySelector('[data-syncstate]');
    if (el) el.textContent = syncLabel();
    if (pulled && !reader && !document.querySelector('dialog[open]')) route();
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
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

start().catch((e) => {
  console.error(e);
  root.innerHTML = '<div class="empty"><p>Reading Studio could not start. It needs a modern browser with storage enabled (private windows may block it).</p></div>';
});
