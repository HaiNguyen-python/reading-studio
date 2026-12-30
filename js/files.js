// PDF files in the reader's HaiEduTech account, so a book added on one device opens on the others.
// Private storage bucket "reading-files" (haiedutech repo: drizzle/migrations/0064_reading_files_storage.sql):
// each account reaches only its own folder <user id>/, at most 50 MB per stored file, 300 files.
//
// - A PDF up to 25 MB is stored as one file: <user id>/<doc id>.pdf.
// - A bigger PDF (up to 200 MB, the same limit as adding a file) is stored in 25 MB parts:
//   <user id>/<doc id>.part0.pdf, .part1.pdf, ... The doc record says how many (cloudParts).
// - After each sync, PDFs on this device that are not yet in the account are uploaded one by one (uploadPending).
//   Only when every part is stored does the doc record get cloud = <user id>; that field travels with the sync.
// - On another device such a document has no local file ("missing"). Opening it downloads the PDF once (all its
//   parts, joined again) and keeps it in this browser (fetchDocFile).
// - Removing a document from the library also removes its file(s) from the account (removeCloudFile).
import { account, DB } from './account.js';
import { db } from './db.js';

const BUCKET = 'reading-files';
export const MAX_CLOUD = 200 * 1024 * 1024;
const PART = 25 * 1024 * 1024;
const RETRY_AFTER = 30 * 60 * 1000; // a failed upload is tried again after 30 minutes

const objectUrl = (userId, name) => `${DB.url}/storage/v1/object/${BUCKET}/${encodeURIComponent(userId)}/${encodeURIComponent(name)}`;
/** The stored file names of a document: one file, or its parts. */
export const partNames = (docId, parts) => (parts > 1 ? Array.from({ length: parts }, (_, i) => `${docId}.part${i}.pdf`) : [`${docId}.pdf`]);
export const partsFor = (size) => (size > PART ? Math.ceil(size / PART) : 1);

async function headers(extra = {}) {
  const token = await account.accessToken();
  if (!token) return null;
  return { apikey: DB.key, Authorization: `Bearer ${token}`, ...extra };
}

/** True when this document's PDF is saved in the signed-in account. */
export const inCloud = (doc) => !!(doc && doc.kind === 'pdf' && doc.cloud && doc.cloud === account.userId());

// The file that was downloaded last, for a browser that cannot keep files (private window, full storage).
let lastFile = null;
/** The PDF on this device: from the browser's storage, or the one just downloaded. */
export async function localFile(docId) {
  const f = await db.get('files', docId).catch(() => null);
  if (f) return f;
  return lastFile && lastFile.id === docId ? lastFile.blob : null;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** One stored file, tried again when the connection breaks (a 25 MB part on mobile data). */
async function getPart(name) {
  for (let attempt = 0; ; attempt++) {
    try {
      const h = await headers(); // asked again each time: a long download may outlive the access token
      if (!h) return null;
      const res = await fetch(objectUrl(account.userId(), name), { headers: h, cache: 'no-store' });
      if (res.ok) return await res.blob();
      if (res.status < 500 && res.status !== 429 && res.status !== 408) return null;
    } catch (e) { if (attempt >= 3) throw e; }
    if (attempt >= 3) return null;
    await wait(1500 * (attempt + 1));
  }
}

/**
 * Download the PDF of a document that is in the account, keep it on this device and return the Blob (or null).
 * onProgress(done, total) is called after each part, for a progress message.
 */
export async function fetchDocFile(doc, onProgress = null) {
  if (!inCloud(doc)) return null;
  const names = partNames(doc.id, doc.cloudParts || 1);
  const pieces = [];
  for (let i = 0; i < names.length; i++) {
    const piece = await getPart(names[i]);
    if (!piece) return null;
    pieces.push(piece);
    if (onProgress) onProgress(i + 1, names.length);
  }
  const blob = new Blob(pieces, { type: 'application/pdf' });
  if (!blob.size || (names.length > 1 && doc.size && blob.size !== doc.size)) return null; // a part is missing
  if (!/%PDF/.test(await blob.slice(0, 1024).text())) return null;
  lastFile = { id: doc.id, blob };
  // Without room to keep it, the document still opens; it is downloaded again next time.
  try { await db.put('files', blob, doc.id); } catch { return blob; }
  const fresh = (await db.get('docs', doc.id)) || doc;
  delete fresh.missing;
  // raw: only this device's copy changes ("missing" is never sent), so nothing new has to be synced.
  await db.put('docs', fresh, undefined, { raw: true });
  db.persist();
  return blob;
}

/** Remove a document's file(s) from the account (best effort; the library row is removed by the sync). */
export async function removeCloudFile(doc) {
  if (!inCloud(doc)) return;
  const h = await headers({ 'Content-Type': 'application/json' });
  if (!h) return;
  const prefixes = partNames(doc.id, doc.cloudParts || 1).map((n) => `${account.userId()}/${n}`);
  try {
    await fetch(`${DB.url}/storage/v1/object/${BUCKET}`, { method: 'DELETE', headers: h, body: JSON.stringify({ prefixes }) });
  } catch { /* offline: stays until removed */ }
}

async function put(name, blob) {
  const h = await headers({ 'Content-Type': 'application/pdf', 'x-upsert': 'true', 'cache-control': '3600' });
  if (!h) return false;
  const res = await fetch(objectUrl(account.userId(), name), { method: 'POST', headers: h, body: blob });
  return res.ok;
}

/** Upload one document's PDF, in parts when it is big. Returns the number of parts, or 0 when it failed. */
async function upload(doc, blob, onProgress) {
  const parts = partsFor(blob.size);
  const names = partNames(doc.id, parts);
  for (let i = 0; i < parts; i++) {
    const piece = parts > 1 ? blob.slice(i * PART, Math.min(blob.size, (i + 1) * PART), 'application/pdf') : blob;
    let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      try { ok = await put(names[i], piece); } catch { ok = false; }
      if (!ok) await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
    if (!ok) return 0;
    if (onProgress) onProgress(doc, i + 1, parts);
  }
  return parts;
}

// Listeners see the upload progress: (doc, partsDone, partsTotal), and (doc, -1) when it failed.
// A listener that returns false is removed (a page that is no longer shown).
let listeners = [];
export const onUpload = (f) => listeners.push(f);
const tell = (...a) => { listeners = listeners.filter((f) => { try { return f(...a) !== false; } catch { return false; } }); };

let uploading = null;
/** Upload this device's PDFs that are not yet in the account. Runs after each sync; one at a time. */
export function uploadPending() {
  if (!account.signedIn()) return Promise.resolve(0);
  if (!uploading) uploading = run().finally(() => { uploading = null; });
  return uploading;
}

async function run() {
  const user = account.userId();
  if (!user) return 0;
  const failed = (await db.get('kv', 'cloudFailed').catch(() => null)) || {};
  let done = 0;
  for (const doc of await db.all('docs')) {
    if (doc.kind !== 'pdf' || doc.missing || doc.cloud === user) continue;
    if (failed[doc.id] && Date.now() - failed[doc.id] < RETRY_AFTER) continue;
    const blob = await db.get('files', doc.id);
    if (!(blob instanceof Blob) || !blob.size || blob.size > MAX_CLOUD) continue;
    tell(doc, 0, partsFor(blob.size));
    const parts = await upload(doc, blob, tell);
    if (!parts) { failed[doc.id] = Date.now(); tell(doc, -1); continue; }
    delete failed[doc.id];
    // Read the record again: the reader may have saved a newer page while the file was uploading.
    const fresh = await db.get('docs', doc.id);
    if (fresh) { await db.put('docs', { ...fresh, cloud: user, cloudParts: parts, size: blob.size }); done++; }
  }
  await db.put('kv', failed, 'cloudFailed').catch(() => {});
  return done;
}
