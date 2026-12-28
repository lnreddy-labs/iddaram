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

const NICK_ADJECTIVES = [
  'Sunny', 'Cozy', 'Chai', 'Misty', 'Starry', 'Minty', 'Breezy', 'Honey',
  'Peachy', 'Velvet', 'Maple', 'Cloudy', 'Sparky', 'Golden', 'Nutmeg', 'Berry',
  'Bouncy', 'Dreamy', 'Warm', 'Swift',
];

const NICK_NOUNS = [
  'Fox', 'Panda', 'Spark', 'Owl', 'Koala', 'Bear', 'Bunny', 'Otter',
  'Cat', 'Pup', 'Finch', 'Puffin', 'Mochi', 'Waffle', 'Bean', 'Sprout',
  'Pebble', 'Acorn', 'Kite', 'Star',
];

export function generateRandomNickname() {
  const adj = NICK_ADJECTIVES[Math.floor(Math.random() * NICK_ADJECTIVES.length)];
  const noun = NICK_NOUNS[Math.floor(Math.random() * NICK_NOUNS.length)];
  return `${adj}${noun}`.slice(0, 20);
}

function resolveOpponentName(match) {
  if (!match || typeof match !== 'object') return '';
  const explicit = String(match.opponentName || '').trim();
  if (explicit) return explicit;
  if (match.mySeat === 0 && match.p1Name) return String(match.p1Name).trim();
  if (match.mySeat === 1 && match.p0Name) return String(match.p0Name).trim();
  return '';
}

export function getOpponentKey(match) {
  if (!match || typeof match !== 'object') return null;
  const uid = String(match.opponentUid || '').trim();
  if (uid) return uid;
  const name = resolveOpponentName(match);
  if (!name) return null;
  const normalized = name.toLowerCase().replace(/\s+/g, ' ');
  return `guest:${normalized}`;
}

export function extractOpponents(matches) {
  if (!Array.isArray(matches)) return [];
  const map = new Map();
  for (const m of matches) {
    const key = getOpponentKey(m);
    if (!key) continue;
    let entry = map.get(key);
    const name = resolveOpponentName(m);
    const avatar = String(m.opponentAvatar || '').trim();
    if (!entry) {
      entry = {
        key,
        name: name || 'Friend',
        avatar: avatar || '🦊',
        count: 0,
        wins: 0,
        losses: 0,
        ties: 0,
      };
      map.set(key, entry);
    } else {
      if (entry.name === 'Friend' && name) entry.name = name;
      if (entry.avatar === '🦊' && avatar) entry.avatar = avatar;
    }
    entry.count += 1;
    if (m.isTie || (m.winnerSeat !== 0 && m.winnerSeat !== 1)) {
      entry.ties += 1;
    } else if (m.mySeat === 0 || m.mySeat === 1) {
      if (m.winnerSeat === m.mySeat) entry.wins += 1;
      else entry.losses += 1;
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.name.localeCompare(b.name);
  });
}

export function filterMatchesByOpponent(matches, opponentKey) {
  if (!Array.isArray(matches)) return [];
  if (!opponentKey || opponentKey === 'all') return matches;
  return matches.filter((m) => getOpponentKey(m) === opponentKey);
}

export function summarizeLocal(list) {
  const safeList = Array.isArray(list) ? list : [];
  const byGame = {};
  const byPlayer = {};
  let ties = 0;
  let myWins = 0;
  let theirWins = 0;
  for (const m of safeList) {
    if (!byGame[m.gameId]) byGame[m.gameId] = { played: 0, ties: 0, wins: {} };
    byGame[m.gameId].played += 1;
    if (m.isTie || (m.winnerSeat !== 0 && m.winnerSeat !== 1)) {
      ties += 1;
      byGame[m.gameId].ties += 1;
    } else {
      const winner = m.winnerSeat === 0 ? m.p0Name : m.p1Name;
      byPlayer[winner] = (byPlayer[winner] || 0) + 1;
      byGame[m.gameId].wins[winner] = (byGame[m.gameId].wins[winner] || 0) + 1;
      if (m.mySeat === 0 || m.mySeat === 1) {
        if (m.winnerSeat === m.mySeat) myWins += 1;
        else theirWins += 1;
      }
    }
  }
  return { total: safeList.length, ties, myWins, theirWins, byPlayer, byGame, recent: safeList.slice(0, 25) };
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
