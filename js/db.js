// Everything the reader keeps (PDF files, notes, words, reading time) lives in this browser's IndexedDB.
// Nothing is uploaded; "Backup" in Settings exports it as one JSON file (PDF files excluded).

const NAME = 'reading-studio';
const VERSION = 1;
const STORES = {
  docs: { keyPath: 'id' }, // { id, kind: 'pdf'|'text', title, author, pages, size, addedAt, openedAt, lastPage, maxPage, seconds, cover }
  files: null, // docId -> Blob (pdf) or string (text)
  texts: null, // docId -> string[] (text of each page)
  notes: { keyPath: 'id', index: 'docId' }, // { id, docId, kind: 'highlight'|'note', page, color, text, note, tr, rects, quote, at }
  vocab: { keyPath: 'id', index: 'docId' }, // { id, word, pos, vi, en, example, docId, page, due, ivl, ease, reps, at }
  list: { keyPath: 'id' }, // reading list: { id, title, authors, year, venue, doi, url, pdf, status, at, note }
  days: { keyPath: 'day' }, // { day, seconds, pages, words }
  cache: null, // ai cache: key -> { at, result }
  kv: null, // settings and small values
};

let opening;
function open() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const r = indexedDB.open(NAME, VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const [name, o] of Object.entries(STORES)) {
          if (d.objectStoreNames.contains(name)) continue;
          const s = o ? d.createObjectStore(name, { keyPath: o.keyPath }) : d.createObjectStore(name);
          if (o && o.index) s.createIndex(o.index, o.index);
        }
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('blocked'));
    });
  }
  return opening;
}

async function run(store, mode, fn) {
  const d = await open();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    const req = fn(s);
    if (req) req.onsuccess = () => { out = req.result; };
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('abort'));
  });
}

export const db = {
  get: (store, key) => run(store, 'readonly', (s) => s.get(key)),
  put: (store, value, key) => run(store, 'readwrite', (s) => (key === undefined ? s.put(value) : s.put(value, key))),
  del: (store, key) => run(store, 'readwrite', (s) => s.delete(key)),
  all: (store) => run(store, 'readonly', (s) => s.getAll()),
  keys: (store) => run(store, 'readonly', (s) => s.getAllKeys()),
  byDoc: (store, docId) => run(store, 'readonly', (s) => s.index('docId').getAll(docId)),
  clear: (store) => run(store, 'readwrite', (s) => s.clear()),
  async delDoc(docId) {
    for (const store of ['notes', 'vocab']) {
      const rows = await this.byDoc(store, docId);
      await run(store, 'readwrite', (s) => { rows.forEach((r) => s.delete(r.id)); });
    }
    await this.del('files', docId);
    await this.del('texts', docId);
    await this.del('docs', docId);
  },
  async persist() {
    try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch { /* not supported */ }
    return false;
  },
};

// Settings with defaults; kept in memory after the first read.
const DEFAULTS = { theme: 'light', lang: 'both', level: 'b2', goal: 20, articleSize: 19, panel: 'assistant' };
let settings = null;
export async function getSettings() {
  if (!settings) settings = { ...DEFAULTS, ...((await db.get('kv', 'settings').catch(() => null)) || {}) };
  return settings;
}
export async function setSetting(key, value) {
  const s = await getSettings();
  s[key] = value;
  await db.put('kv', { ...s }, 'settings');
  return s;
}
