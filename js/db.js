// Everything the reader keeps (PDF files, notes, words, reading time) lives in this browser's IndexedDB.
// When the reader is signed in, sync.js and files.js also keep a copy in their HaiEduTech account;
// "Backup" in Settings exports the library as one JSON file (PDF files excluded).

const NAME = 'reading-studio';
const VERSION = 1;
const STORES = {
  docs: { keyPath: 'id' }, // { id, kind: 'pdf'|'text', title, author, pages, size, addedAt, openedAt, lastPage, maxPage, seconds, cover, cloud }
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

// Stores that are copied to the reader's HaiEduTech account (see sync.js). Every change stamps _mt (modified time)
// and every deletion leaves a tombstone, so the next sync knows what to send.
export const SYNCED = ['docs', 'notes', 'vocab', 'list', 'days'];
const changeListeners = [];
export const onLocalChange = (f) => changeListeners.push(f);
const changed = () => changeListeners.forEach((f) => { try { f(); } catch { /* ignore */ } });

export const db = {
  get: (store, key) => run(store, 'readonly', (s) => s.get(key)),
  /** Save a record. In synced stores it is stamped with _mt; { raw: true } keeps the record as given (used by sync). */
  async put(store, value, key, opts = {}) {
    if (SYNCED.includes(store) && !opts.raw && value && typeof value === 'object') value = { ...value, _mt: Date.now() };
    const out = await run(store, 'readwrite', (s) => (key === undefined ? s.put(value) : s.put(value, key)));
    if (SYNCED.includes(store) && !opts.raw) changed();
    return out;
  },
  async del(store, key, opts = {}) {
    await run(store, 'readwrite', (s) => s.delete(key));
    if (SYNCED.includes(store) && !opts.raw) {
      const tomb = (await this.get('kv', 'tombstones').catch(() => null)) || [];
      tomb.push({ store, key: String(key), at: Date.now() });
      await run('kv', 'readwrite', (s) => s.put(tomb.slice(-2000), 'tombstones'));
      changed();
    }
  },
  all: (store) => run(store, 'readonly', (s) => s.getAll()),
  keys: (store) => run(store, 'readonly', (s) => s.getAllKeys()),
  byDoc: (store, docId) => run(store, 'readonly', (s) => s.index('docId').getAll(docId)),
  clear: (store) => run(store, 'readwrite', (s) => s.clear()),
  /** Remove a document with its highlights and notes. Saved words stay in the vocabulary. */
  async delDoc(docId) {
    for (const n of await this.byDoc('notes', docId)) await this.del('notes', n.id);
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
const DEFAULTS = { theme: 'light', lang: 'both', target: 'vi', level: 'b2', goal: 20, articleSize: 19, panel: 'assistant' };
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
