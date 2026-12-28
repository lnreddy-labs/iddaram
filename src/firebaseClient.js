import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged,
  onIdTokenChanged,
} from 'firebase/auth';
import { getSql } from 'firebase/sql';
import firebaseConfig from '../firebase-applet-config.json';

const SQL_LOCATION = 'asia-southeast1';
const SQL_SERVICE_ID = 'iddaram';

function resolveAuthDomain() {
  if (typeof window !== 'undefined' && window.location) {
    const { protocol, hostname, host } = window.location;
    // Use same-origin /__/auth reverse proxy on HTTPS deployments so installed PWAs
    // authenticate cleanly without cross-origin storage or popup/browser loops.
    if (protocol === 'https:' && hostname !== 'localhost' && hostname !== '127.0.0.1') {
      return host;
    }
  }
  return firebaseConfig.authDomain;
}

const runtimeConfig = {
  ...firebaseConfig,
  authDomain: resolveAuthDomain(),
};

const app = initializeApp(runtimeConfig);
export const auth = getAuth(app);
export const sql = getSql({
  location: SQL_LOCATION,
  serviceId: SQL_SERVICE_ID,
});

// Complete any pending same-origin redirect sign-in (used in installed PWAs)
getRedirectResult(auth).catch((err) => {
  if (err?.code) console.warn('[auth] redirect result:', err.code, err.message);
});

const POPUP_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'auth/unauthorized-domain',
]);

export function getStandaloneUrl() {
  const url = new URL(window.location.href);
  if (url.hostname === '127.0.0.1') {
    url.hostname = 'localhost';
  }
  return url.toString();
}

export function isEmbeddedPreview() {
  try {
    return window.self !== window.top;
  } catch (_) {
    return true;
  }
}

export function isStandalonePwa() {
  try {
    return (
      Boolean(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator?.standalone === true
    );
  } catch (_) {
    return false;
  }
}

export function normalizeLocalhost() {
  const url = new URL(window.location.href);
  if (url.hostname === '127.0.0.1') {
    url.hostname = 'localhost';
    window.location.replace(url.toString());
    return true;
  }
  return false;
}

export function getCurrentUser() {
  return auth.currentUser;
}

export function subscribeAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

export function subscribeIdToken(callback) {
  return onIdTokenChanged(auth, async (user) => {
    if (!user) {
      callback({ user: null, idToken: null });
      return;
    }
    let idToken = null;
    try {
      idToken = await user.getIdToken();
    } catch (err) {
      console.warn('[auth] getIdToken failed:', err?.code || err?.message);
    }
    callback({ user, idToken });
  });
}

export async function getFreshIdToken(forceRefresh = false) {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken(Boolean(forceRefresh));
  } catch (err) {
    console.warn('[auth] getFreshIdToken failed:', err?.code || err?.message);
    return null;
  }
}

export async function signInWithGoogle() {
  if (normalizeLocalhost()) {
    return { ok: false, redirected: true };
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  // Inside an installed standalone PWA on HTTPS, use same-origin redirect sign-in
  // via /__/auth proxy so Android Chrome / iOS PWA never hits the popup -> browser loop.
  if (isStandalonePwa() && window.location.protocol === 'https:') {
    try {
      await signInWithRedirect(auth, provider);
      return { ok: true, redirected: true };
    } catch (err) {
      return {
        ok: false,
        code: err?.code || '',
        message: err?.message || 'Sign-in could not be completed.',
        needsExternalBrowser: false,
        standaloneUrl: getStandaloneUrl(),
      };
    }
  }

  try {
    const cred = await signInWithPopup(auth, provider);
    return { ok: true, user: cred.user };
  } catch (err) {
    const code = err?.code || '';
    const needsExternalBrowser = isEmbeddedPreview() || POPUP_FALLBACK_CODES.has(code);
    return {
      ok: false,
      code,
      message: err?.message || 'Sign-in could not be completed.',
      needsExternalBrowser,
      standaloneUrl: getStandaloneUrl(),
    };
  }
}

export async function signOutGoogle() {
  await signOut(auth);
}

export async function loadCloudProfile() {
  const user = auth.currentUser;
  if (!user) return null;
  const res = await sql
    .from('user_profiles')
    .select('display_name, avatar, palette, theme_mode, favorites')
    .eq('user_id', user.uid)
    .limit(1);

  if (!res.success) {
    console.warn('[cloud-sql] loadCloudProfile failed:', res.error?.code, res.error?.message);
    return null;
  }
  const row = Array.isArray(res.data) ? res.data[0] : null;
  if (!row) return null;
  return {
    name: row.display_name || '',
    avatar: row.avatar || '🦊',
    palette: row.palette || 'coral-teal',
    mode: row.theme_mode === 'dark' ? 'dark' : 'light',
    favorites: Array.isArray(row.favorites) ? row.favorites : [],
  };
}

export async function saveCloudProfile(prefs) {
  const user = auth.currentUser;
  if (!user) return { ok: false, reason: 'unauthenticated' };

  // Omit user_id so PostgREST uses DEFAULT auth.uid() on insert and doesn't emit
  // DO UPDATE SET "user_id" = EXCLUDED."user_id" (which fails least-privilege grants).
  const payload = {
    display_name: String(prefs.name || user.displayName || '').trim().slice(0, 40),
    avatar: String(prefs.avatar || '🦊').trim().slice(0, 16),
    palette: String(prefs.palette || 'coral-teal').trim().slice(0, 32),
    theme_mode: prefs.mode === 'dark' ? 'dark' : 'light',
    favorites: Array.isArray(prefs.favorites) ? prefs.favorites.slice(0, 30) : [],
    updated_at: new Date().toISOString(),
  };

  const res = await sql
    .from('user_profiles')
    .upsert(payload, { onConflict: 'user_id', ignoreDuplicates: false });

  if (!res.success) {
    console.warn('[cloud-sql] saveCloudProfile failed:', res.error?.code, res.error?.message);
    return { ok: false, error: res.error?.message || 'Save failed' };
  }
  return { ok: true };
}

export async function recordCloudMatch(entry) {
  const user = auth.currentUser;
  if (!user) return { ok: false, reason: 'unauthenticated' };

  const row = {
    user_id: user.uid,
    room_code: String(entry.roomCode || '').slice(0, 12),
    game_id: String(entry.gameId || 'unknown').slice(0, 40),
    p0_name: String(entry.p0Name || 'Player 1').slice(0, 40),
    p1_name: String(entry.p1Name || 'Player 2').slice(0, 40),
    my_seat: entry.mySeat === 0 || entry.mySeat === 1 ? entry.mySeat : null,
    winner_seat: entry.winnerSeat === 0 || entry.winnerSeat === 1 ? entry.winnerSeat : null,
    is_tie: Boolean(entry.isTie),
    summary: String(entry.summary || '').slice(0, 200),
    opponent_uid: entry.opponentUid ? String(entry.opponentUid).trim().slice(0, 128) : null,
    opponent_name: String(entry.opponentName || '').trim().slice(0, 40),
    opponent_avatar: String(entry.opponentAvatar || '').trim().slice(0, 16),
  };

  const res = await sql.from('match_history').insert(row);
  if (!res.success) {
    console.warn('[cloud-sql] recordCloudMatch failed:', res.error?.code, res.error?.message);
    return { ok: false, error: res.error?.message || 'Insert failed' };
  }
  return { ok: true };
}

export async function loadCloudMatches(limit = 50) {
  const user = auth.currentUser;
  if (!user) return null;

  const res = await sql
    .from('match_history')
    .select('id, room_code, game_id, p0_name, p1_name, my_seat, winner_seat, is_tie, summary, played_at, opponent_uid, opponent_name, opponent_avatar')
    .order('played_at', { ascending: false })
    .limit(limit);

  if (!res.success) {
    console.warn('[cloud-sql] loadCloudMatches failed:', res.error?.code, res.error?.message);
    return null;
  }

  return (res.data || []).map((r) => ({
    id: r.id,
    roomCode: r.room_code || '',
    gameId: r.game_id,
    p0Name: r.p0_name,
    p1Name: r.p1_name,
    mySeat: r.my_seat,
    winnerSeat: r.winner_seat,
    isTie: Boolean(r.is_tie),
    summary: r.summary || '',
    playedAt: r.played_at,
    opponentUid: r.opponent_uid || null,
    opponentName: r.opponent_name || '',
    opponentAvatar: r.opponent_avatar || '',
  }));
}
