/* Client-side localStorage backup + optional server DB history sync */

const KEY_STATS = 'iddaram_local_history';
const KEY_PREFS = 'iddaram_prefs';

export function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(KEY_PREFS) || '{}') || {};
  } catch (_) {
    return {};
  }
}

export function savePrefs(patch) {
  const next = { ...loadPrefs(), ...patch };
  try {
    localStorage.setItem(KEY_PREFS, JSON.stringify(next));
  } catch (_) {}
  return next;
}

export function loadLocalHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY_STATS) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

export function recordLocalMatch(entry) {
  const list = loadLocalHistory();
  list.unshift({ ...entry, playedAt: new Date().toISOString() });
  if (list.length > 200) list.length = 200;
  try {
    localStorage.setItem(KEY_STATS, JSON.stringify(list));
  } catch (_) {}
  return list;
}

export function summarizeLocal(list) {
  const byGame = {};
  const byPlayer = {};
  let ties = 0;
  for (const m of list) {
    if (!byGame[m.gameId]) byGame[m.gameId] = { played: 0, ties: 0, wins: {} };
    byGame[m.gameId].played += 1;
    if (m.isTie || (m.winnerSeat !== 0 && m.winnerSeat !== 1)) {
      ties += 1;
      byGame[m.gameId].ties += 1;
    } else {
      const winner = m.winnerSeat === 0 ? m.p0Name : m.p1Name;
      byPlayer[winner] = (byPlayer[winner] || 0) + 1;
      byGame[m.gameId].wins[winner] = (byGame[m.gameId].wins[winner] || 0) + 1;
    }
  }
  return { total: list.length, ties, byPlayer, byGame, recent: list.slice(0, 25) };
}

export function exportHistoryJSON() {
  return JSON.stringify({ app: 'iddaram', exportedAt: new Date().toISOString(), matches: loadLocalHistory(), prefs: loadPrefs() }, null, 2);
}

export function importHistoryJSON(text) {
  const parsed = JSON.parse(text);
  if (!parsed || !Array.isArray(parsed.matches)) throw new Error('Invalid backup file.');
  localStorage.setItem(KEY_STATS, JSON.stringify(parsed.matches.slice(0, 200)));
  if (parsed.prefs && typeof parsed.prefs === 'object') {
    savePrefs(parsed.prefs);
  }
  return parsed.matches.length;
}
