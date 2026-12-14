// HaiEduTech account, needed only for the AI tools (reading, notes and highlights never need it).
// Same single sign-on as coding.haiedutech.com, space.haiedutech.com and chess.haiedutech.com:
//   1. The site goes to https://haiedutech.com/sso?return=<this page>&state=<random>.
//   2. The hub signs the reader in if needed and comes back with #hai_sso=<one-time code>&hai_state=<random>.
//   3. The site checks the state it saved and swaps the code for its own session.
// A cookie on .haiedutech.com, "hai_signed_in=1" (no token in it), says someone is signed in on a HaiEduTech
// site on this device; only then does the site sign in by itself (once per tab).

export const DB = {
  url: 'https://ldbrjxtqcnrbdimexrif.supabase.co',
  // Public (anon) key of HaiEduTech's database. It is meant to be public; access is decided by policies.
  key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxkYnJqeHRxY25yYmRpbWV4cmlmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQxMDY1MjcsImV4cCI6MjA4OTY4MjUyN30.kdxoULo81AFuXO7d0CcWp_83hmDMmJXlAchOIKSeddI',
};
const HUB = 'https://haiedutech.com/sso';
const KEY = 'rs.account';
const SSO_KEY = 'rs.sso';
const TRIED_KEY = 'rs.sso-tried';
const OFF_KEY = 'rs.account-off';
const MARKER = 'hai_signed_in';
const onHaiEduTech = /(^|\.)haiedutech\.com$/i.test(location.hostname);

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* blocked */ } },
};
const tab = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { sessionStorage.setItem(k, v); } catch { /* private mode */ } },
  remove(k) { try { sessionStorage.removeItem(k); } catch { /* private mode */ } },
};

const load = () => { try { return JSON.parse(store.get(KEY) || 'null'); } catch { return null; } };
const listeners = [];
const changed = () => listeners.forEach((f) => { try { f(); } catch { /* ignore */ } });

function keep(s) {
  const before = (load() || {}).userId || '';
  store.set(KEY, s ? JSON.stringify(s) : null);
  // Only ever SET the shared marker: signing out here does not sign the student out of other HaiEduTech sites.
  if (s && onHaiEduTech) {
    try { document.cookie = `${MARKER}=1; Domain=.haiedutech.com; Path=/; Secure; SameSite=Lax; Max-Age=${60 * 60 * 24 * 400}`; } catch { /* blocked */ }
  }
  // Only a sign-in, sign-out or a switch of account is a change. A new access token every hour is not:
  // it used to redraw the page and throw the reader back to the top.
  if (((s && s.userId) || '') !== before || !s !== !before) changed();
}
const fromAuth = (j, old) => ({
  access: j.access_token, refresh: j.refresh_token, expires: Date.now() + (j.expires_in || 3600) * 1000,
  userId: (j.user && j.user.id) || (old && old.userId) || '',
});
const hasMarker = () => document.cookie.split(';').some((c) => c.trim() === `${MARKER}=1`);

async function auth(path, body, token) {
  const res = await fetch(`${DB.url}/auth/v1/${path}`, {
    method: 'POST',
    headers: { apikey: DB.key, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(j.msg || j.error_description || `HTTP ${res.status}`); e.status = res.status; throw e; }
  return j;
}

// A fresh access token. A refresh token works once, so only one refresh runs at a time.
let refreshing = null;
async function accessToken() {
  let s = load();
  if (!s) return null;
  if (Date.now() > s.expires - 60000) {
    if (!refreshing) {
      const old = s;
      refreshing = auth('token?grant_type=refresh_token', { refresh_token: old.refresh })
        .then((j) => { const next = fromAuth(j, old); keep(next); return next; })
        .catch((e) => { if (e.status === 400 || e.status === 401) { keep(null); return null; } throw e; })
        .finally(() => { refreshing = null; });
    }
    s = await refreshing;
    if (!s) return null;
  }
  return s.access;
}

function goToHub(silent, provider = '') {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  // Remember where the reader was (for example an open document) so the hub can bring them back there.
  tab.set(SSO_KEY, JSON.stringify({ state, silent: !!silent, back: location.hash }));
  const q = new URLSearchParams({ return: location.origin + location.pathname, state });
  if (silent) q.set('silent', '1');
  // "Continue with Google": the hub starts Google sign-in straight away (Gmail or any Google account).
  if (provider === 'google') q.set('provider', 'google');
  location.assign(`${HUB}?${q}`);
}

/** Finish a sign-in when the address carries the hub's answer. Returns { error, back }. */
async function finishHub() {
  const p = new URLSearchParams(location.hash.replace(/^#/, ''));
  const code = p.get('hai_sso'), failed = p.get('hai_sso_error');
  if (!code && !failed) return { error: '', back: null };
  let saved = null;
  try { saved = JSON.parse(tab.get(SSO_KEY) || 'null'); } catch { /* ignore */ }
  tab.remove(SSO_KEY);
  const back = (saved && saved.back) || '';
  history.replaceState(null, '', location.pathname + location.search + back);
  // Only a code this tab asked for: nobody can sign someone in to another person's account with a link.
  if (!saved || p.get('hai_state') !== saved.state) return { error: '', back };
  if (failed) return { error: saved.silent ? '' : 'failed', back };
  try { keep(fromAuth(await auth('verify', { type: 'magiclink', token_hash: code }))); return { error: '', back }; }
  catch { return { error: 'failed', back }; }
}

export const account = {
  onChange(f) { listeners.push(f); },
  signedIn: () => !!load(),
  userId: () => (load() || {}).userId || '',
  accessToken,
  /** Sign in through haiedutech.com; provider 'google' goes straight to Google. */
  signIn(provider = '') { store.set(OFF_KEY, null); goToHub(false, provider); },
  async signOut() {
    const s = load();
    if (s) { try { await auth('logout', {}, s.access); } catch { /* offline */ } }
    store.set(OFF_KEY, '1');
    keep(null);
  },
  /** Run once at start-up. Resolves false when the page is leaving for the hub. */
  async start() {
    const { error } = await finishHub();
    this.error = error;
    if (!load() && onHaiEduTech && store.get(OFF_KEY) !== '1' && hasMarker() && !tab.get(TRIED_KEY)) {
      tab.set(TRIED_KEY, '1');
      goToHub(true);
      return false;
    }
    return true;
  },
  error: '',
};
