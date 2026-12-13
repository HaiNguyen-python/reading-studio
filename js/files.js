// PDF files in the reader's HaiEduTech account, so a book added on one device opens on the others.
// Private storage bucket "reading-files" (haiedutech repo: drizzle/migrations/0064_reading_files_storage.sql):
// object path <user id>/<doc id>.pdf, each account reaches only its own folder, 50 MB per file, 300 files.
//
// - After each sync, PDFs on this device that are not yet in the account are uploaded one by one (uploadPending).
//   The doc record then gets cloud = <user id>; that field travels with the library sync.
// - On another device such a document has no local file ("missing"). Opening it downloads the PDF once and keeps
//   it in this browser (fetchDocFile).
// - Removing a document from the library also removes its file from the account (removeCloudFile).
import { account, DB } from './account.js';
import { db } from './db.js';

const BUCKET = 'reading-files';
export const MAX_CLOUD = 50 * 1024 * 1024;
const RETRY_AFTER = 6 * 3600 * 1000; // a failed upload is tried again after 6 hours

const objectUrl = (userId, docId) => `${DB.url}/storage/v1/object/${BUCKET}/${encodeURIComponent(userId)}/${encodeURIComponent(docId)}.pdf`;

async function headers(extra = {}) {
  const token = await account.accessToken();
  if (!token) return null;
  return { apikey: DB.key, Authorization: `Bearer ${token}`, ...extra };
}

/** True when this document's PDF is saved in the signed-in account. */
export const inCloud = (doc) => !!(doc && doc.kind === 'pdf' && doc.cloud && doc.cloud === account.userId());

/** Download the PDF of a document that is in the account, keep it on this device and return the Blob (or null). */
export async function fetchDocFile(doc) {
  if (!inCloud(doc)) return null;
  const h = await headers();
  if (!h) return null;
  const res = await fetch(objectUrl(account.userId(), doc.id), { headers: h, cache: 'no-store' });
  if (!res.ok) return null;
  const blob = new Blob([await res.arrayBuffer()], { type: 'application/pdf' });
  if (!blob.size) return null;
  await db.put('files', blob, doc.id);
  const fresh = (await db.get('docs', doc.id)) || doc;
  delete fresh.missing;
  // raw: only this device's copy changes ("missing" is never sent), so nothing new has to be synced.
  await db.put('docs', fresh, undefined, { raw: true });
  db.persist();
  return blob;
}

/** Remove a document's file from the account (best effort; the library row is removed by the sync). */
export async function removeCloudFile(doc) {
  if (!inCloud(doc)) return;
  const h = await headers();
  if (!h) return;
  try { await fetch(objectUrl(account.userId(), doc.id), { method: 'DELETE', headers: h }); } catch { /* offline: stays until removed */ }
}

async function upload(doc, blob) {
  const h = await headers({ 'Content-Type': 'application/pdf', 'x-upsert': 'true', 'cache-control': '3600' });
  if (!h) return false;
  const res = await fetch(objectUrl(account.userId(), doc.id), { method: 'POST', headers: h, body: blob });
  return res.ok;
}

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
    let ok = false;
    try { ok = await upload(doc, blob); } catch { ok = false; }
    if (!ok) { failed[doc.id] = Date.now(); continue; }
    delete failed[doc.id];
    // Read the record again: the reader may have saved a newer page while the file was uploading.
    const fresh = await db.get('docs', doc.id);
    if (fresh) { await db.put('docs', { ...fresh, cloud: user }); done++; }
  }
  await db.put('kv', failed, 'cloudFailed').catch(() => {});
  return done;
}
