// AI tools: one call to HaiEduTech's "reading-ai" Edge Function per request (signed-in readers only).
// Answers are cached in this browser, so asking the same thing twice costs nothing.
// Without an account, two free services still work: MyMemory for short translations and
// dictionaryapi.dev for English word definitions.
import { account, DB } from './account.js';
import { db, getSettings } from './db.js';
import { hash } from './util.js';

const FN = `${DB.url}/functions/v1/reading-ai`;
const CACHE_DAYS = 60;

export class AiError extends Error {
  constructor(code, extra = {}) { super(code); this.code = code; Object.assign(this, extra); }
}

const MESSAGES = {
  signin: 'Sign in with your HaiEduTech account to use the AI tools.',
  limit: "You've reached today's AI limit. It resets at midnight (UTC).",
  busy: 'The AI is busy right now. Please try again in a minute.',
  not_configured: 'The AI tools are being set up. Please try again later.',
  too_large: 'That is too much text for one request. Choose fewer pages.',
  request: 'There is not enough text here for this tool (scanned PDFs have no text layer).',
  refusal: 'The AI could not help with this text.',
  max_tokens: 'The answer was too long. Try a shorter part of the text.',
  offline: 'You are offline. The AI tools need an internet connection.',
  network: 'Could not reach the AI service. Check your connection and try again.',
  model: 'The AI could not answer just now. Please try again.',
  format: 'The AI gave an unexpected answer. Please try again.',
};
export const aiMessage = (e) => MESSAGES[(e && e.code) || ''] || MESSAGES.model;

export const usage = { remaining: null, limit: null };

export async function ai(action, payload, { cache = true } = {}) {
  // The reader's language for translations ("vi" fields) travels with every request (and so is part of the cache key).
  const body = { action, target: (await getSettings()).target || 'vi', ...payload };
  const key = cache ? await hash(JSON.stringify(body)) : null;
  if (key) {
    const hit = await db.get('cache', key).catch(() => null);
    if (hit && Date.now() - hit.at < CACHE_DAYS * 864e5) return { ...hit.result, cached: true };
  }
  if (!navigator.onLine) throw new AiError('offline');
  const token = await account.accessToken().catch(() => null);
  if (!token) throw new AiError('signin');
  let res;
  try {
    res = await fetch(FN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: DB.key, Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AiError('network');
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) throw new AiError('signin');
    throw new AiError(j.error || 'model', { limit: j.limit });
  }
  if (typeof j.remaining === 'number') { usage.remaining = j.remaining; usage.limit = j.limit; }
  const result = j.result || {};
  if (key) db.put('cache', { at: Date.now(), result }, key).catch(() => {});
  return result;
}

/** Free machine translation (MyMemory) for readers who are not signed in. About 500 characters per piece. */
export async function freeTranslate(text, target) {
  const to = target || (await getSettings()).target || 'vi';
  if (to === 'en') throw new AiError('signin');
  const pieces = [];
  let rest = text.trim().slice(0, 1500);
  while (rest) {
    let cut = rest.length <= 480 ? rest.length : Math.max(rest.lastIndexOf('. ', 480) + 1, rest.lastIndexOf(' ', 480));
    if (cut <= 0) cut = 480;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  const out = [];
  for (const p of pieces) {
    const r = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(p)}&langpair=en|${encodeURIComponent(to)}&de=contact@haiedutech.com`);
    if (!r.ok) throw new AiError('network');
    const j = await r.json();
    const t = j && j.responseData && j.responseData.translatedText;
    if (!t || j.responseStatus !== 200) throw new AiError('network');
    out.push(t);
  }
  return out.join(' ');
}

/** English learner definitions from dictionaryapi.dev (free, no account). */
export async function freeDefine(word) {
  const w = word.trim().toLowerCase();
  const r = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(w)}`);
  if (!r.ok) return null;
  const j = await r.json().catch(() => null);
  if (!Array.isArray(j) || !j.length) return null;
  const e = j[0];
  const ipa = e.phonetic || ((e.phonetics || []).find((p) => p.text) || {}).text || '';
  const senses = [];
  for (const m of e.meanings || []) {
    for (const d of (m.definitions || []).slice(0, 2)) senses.push({ pos: m.partOfSpeech, def: d.definition, example: d.example || '' });
  }
  return { word: e.word, ipa, senses: senses.slice(0, 4) };
}
