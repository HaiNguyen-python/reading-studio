// Copies the reader's library to their HaiEduTech account, so notes, highlights, words, the reading list and
// reading time follow them to another device (table public.reading_sync, one row per item, Row Level Security:
// each account only sees its own rows). PDF files (up to 200 MB, in 25 MB parts) go to the account's private file storage
// (files.js), so on another device a document downloads its PDF when it is opened. Pasted articles (up to
// 600,000 characters) travel inside the library rows, because they are only text.
//
// Every local change is stamped with _mt (db.js). A sync sends what changed since the last one, then takes what
// changed on the server; for each item the newer copy wins. Reading time is kept per device and added up.
import { account, DB } from './account.js';
import { db, onLocalChange } from './db.js';
import { debounce } from './util.js';
import { uploadPending } from './files.js';

const KINDS = { docs: 'doc', notes: 'note', vocab: 'vocab', list: 'list', days: 'day' };
const STORE_OF = Object.fromEntries(Object.entries(KINDS).map(([s, k]) => [k, s]));
const KEY_OF = { docs: 'id', notes: 'id', vocab: 'id', list: 'id', days: 'day' };
const MAX_TEXT = 600000; // the longest article that is kept (home.js addText)
const BATCH = 150;

export const syncState = { status: 'off', at: 0, error: '' };
const listeners = [];
export const onSync = (f) => listeners.push(f);
// Listeners get the number of items that changed on this device and the stores they are in (e.g. ['vocab']).
const emit = (pulled = 0, stores = []) => listeners.forEach((f) => { try { f(syncState, pulled, stores); } catch { /* ignore */ } });

async function kv(key, value) {
  if (value === undefined) return db.get('kv', key).catch(() => null);
  return db.put('kv', value, key);
}

async function deviceId() {
  let id = await kv('deviceId');
  if (!id) { id = Math.random().toString(36).slice(2, 10); await kv('deviceId', id); }
  return id;
}

async function rest(path, { method = 'GET', body, prefer } = {}) {
  const token = await account.accessToken();
  if (!token) throw Object.assign(new Error('signin'), { code: 'signin' });
  const res = await fetch(`${DB.url}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: DB.key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw Object.assign(new Error(`sync ${res.status}`), { code: res.status === 404 || /relation .* does not exist|PGRST205/.test(t) ? 'missing' : 'http', status: res.status });
  }
  return res.status === 204 ? null : res.json().catch(() => null);
}

/** The rows this device must send: records changed since the last push, and deletions. */
async function changes(since, dev) {
  const rows = [];
  for (const [store, kind] of Object.entries(KINDS)) {
    for (const rec of await db.all(store)) {
      if ((rec._mt || 1) <= since || rec._pulled === rec._mt) continue; // unchanged, or exactly as it came from the server
      if (store === 'days' && rec.day.includes('@')) continue; // another device's reading time
      let data = { ...rec };
      delete data._pulled;
      let id = String(rec[KEY_OF[store]]);
      if (store === 'docs') {
        delete data.missing;
        if (rec.kind === 'text') {
          const text = await db.get('files', rec.id);
          if (typeof text === 'string' && text.length <= MAX_TEXT) data._text = text;
        }
      }
      if (store === 'days') { id = `${rec.day}@${dev}`; data = { ...data, day: id }; }
      rows.push({ kind, item_id: id.slice(0, 80), data, deleted: false });
    }
  }
  const tomb = (await kv('tombstones')) || [];
  for (const t of tomb) {
    if (t.at <= since || !KINDS[t.store]) continue;
    rows.push({ kind: KINDS[t.store], item_id: String(t.key).slice(0, 80), data: { _mt: t.at }, deleted: true });
  }
  return rows;
}

/** Apply one server row to this device. Returns true when something changed here. */
async function apply(row, dev, lastPush) {
  const store = STORE_OF[row.kind];
  if (!store) return false;
  if (store === 'days') {
    if (row.item_id.endsWith(`@${dev}`)) return false;
    const mine = await db.get('days', row.item_id);
    if (row.deleted) { if (!mine) return false; await db.del('days', row.item_id, { raw: true }); return true; }
    // Already here: the pull looks 2 minutes back, so the same row comes again and must not count as a change.
    if (mine && mine._pulled === row.data._mt) return false;
    await db.put('days', { ...row.data, day: row.item_id, _pulled: row.data._mt }, undefined, { raw: true });
    return true;
  }
  const local = await db.get(store, row.item_id);
  const remoteMt = (row.data && row.data._mt) || 0;
  // A local copy that was changed after the last push is "unsynced": it only loses to a newer remote change.
  // A synced local copy always follows the server (so different device clocks do not matter).
  const unsynced = local && (local._mt || 1) > lastPush && local._pulled !== local._mt;
  if (local && unsynced && (local._mt || 1) >= remoteMt) return false;
  if (local && !unsynced && !row.deleted && (local._mt || 1) === remoteMt) return false;
  if (row.deleted) {
    if (!local) return false;
    if (store === 'docs') { await db.del('files', row.item_id, { raw: true }); await db.del('texts', row.item_id, { raw: true }); }
    await db.del(store, row.item_id, { raw: true });
    return true;
  }
  const data = { ...row.data, _pulled: remoteMt };
  if (store === 'docs') {
    if (typeof data._text === 'string') { await db.put('files', data._text, data.id); }
    delete data._text;
    const file = await db.get('files', data.id);
    if (!file) data.missing = true;
    else delete data.missing;
    // Keep this device's position when it is further on.
    if (local && (local.maxPage || 0) > (data.maxPage || 0)) data.maxPage = local.maxPage;
  }
  await db.put(store, data, undefined, { raw: true });
  return true;
}

let running = null;
export function syncNow() {
  if (!account.signedIn()) { syncState.status = 'off'; emit(); return Promise.resolve(); }
  if (!running) running = run().finally(() => { running = null; });
  return running;
}

async function run() {
  syncState.status = 'syncing';
  emit();
  let pulled = 0;
  const stores = new Set();
  try {
    const dev = await deviceId();
    const user = account.userId();
    const meta = (await kv('sync')) || {};
    // Another account on this device: start over so both libraries are merged into the new account.
    if (meta.user !== user) { meta.user = user; meta.push = 0; meta.pull = ''; }
    // The device clock went back (changed by hand, or a wrong clock fixed): send everything again (harmless).
    if ((meta.push || 0) > Date.now()) meta.push = 0;
    const started = Date.now();
    const rows = await changes(meta.push || 0, dev);
    // Send in groups of at most BATCH rows and about 1 MB (long articles travel inside their row).
    for (let i = 0; i < rows.length;) {
      const group = [];
      for (let size = 0; i < rows.length && group.length < BATCH && (!group.length || size < 1e6); i++) { group.push(rows[i]); size += ((rows[i].data._text || '').length + 500); }
      await rest('reading_sync?on_conflict=user_id,kind,item_id', { method: 'POST', body: group, prefer: 'resolution=merge-duplicates,return=minimal' });
    }
    meta.push = started;
    // Take what changed on the server (from any device) since the last pull.
    // The first page looks 2 minutes back, so a change saved by another device at the same moment is not missed
    // (applying a row twice does nothing: the newer copy wins).
    let cursor = meta.pull ? new Date(Date.parse(meta.pull) - 120000).toISOString() : '';
    for (let guard = 0; guard < 50; guard++) {
      const q = new URLSearchParams({ select: 'kind,item_id,data,deleted,updated_at', order: 'updated_at.asc', limit: '500' });
      let path = `reading_sync?${q}`;
      if (cursor) path += `&updated_at=gt.${encodeURIComponent(cursor)}`;
      const got = (await rest(path)) || [];
      for (const row of got) if (await apply(row, dev, meta.push)) { pulled++; stores.add(STORE_OF[row.kind]); }
      if (got.length) { cursor = got[got.length - 1].updated_at; if (!meta.pull || cursor > meta.pull) meta.pull = cursor; }
      if (got.length < 500) break;
    }
    // Old tombstones are no longer needed once sent.
    const tomb = (await kv('tombstones')) || [];
    await kv('tombstones', tomb.filter((t) => t.at > started - 30 * 864e5));
    await kv('sync', meta);
    syncState.status = 'ok';
    syncState.at = Date.now();
    syncState.error = '';
    // Then copy new PDFs to the account in the background (each upload marks the doc, which syncs again later).
    uploadPending().catch(() => {});
  } catch (e) {
    syncState.status = e.code === 'signin' ? 'off' : e.code === 'missing' ? 'unavailable' : 'error';
    syncState.error = e.message;
  }
  emit(pulled, [...stores]);
}

let started = false;
/** Start automatic syncing: at once, a few seconds after each change, every 2 minutes and when the tab is hidden. */
export function startSync() {
  if (started) return;
  started = true;
  // After changes stop for 20 seconds (while reading, the 2-minute timer takes over).
  const soon = debounce(() => syncNow(), 20000);
  onLocalChange(() => { if (account.signedIn()) soon(); });
  account.onChange(() => syncNow());
  setInterval(() => { if (account.signedIn() && !document.hidden) syncNow(); }, 120000);
  document.addEventListener('visibilitychange', () => { if (document.hidden && account.signedIn()) syncNow(); });
  syncNow();
}
