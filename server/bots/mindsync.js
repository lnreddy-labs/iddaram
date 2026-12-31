'use strict';

function pickClueForTarget(target) {
  if (target < 22) return 'Way on the left';
  if (target < 38) return 'Leans left';
  if (target < 62) return 'Dead middle vibe';
  if (target < 78) return 'Leans right';
  return 'All the way right';
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;

  if (viewState.mode === 'samebrain') {
    if (viewState.picks?.[seat] !== null && viewState.picks?.[seat] !== undefined) return null;
    // Playful believable instinct value (slight drift around sweet spots)
    const anchor = 25 + Math.floor(rng() * 51);
    const jitter = Math.round((rng() - 0.5) * 20);
    const value = Math.max(0, Math.min(100, anchor + jitter));
    return { action: 'lock', payload: { value }, delayMs: 650 + Math.floor(rng() * 450) };
  }

  if (viewState.phase === 'clue') {
    if (viewState.clueGiverSeat !== seat) return null;
    const t = typeof viewState.target === 'number' ? viewState.target : 50;
    return { action: 'clue', payload: { clue: pickClueForTarget(t) }, delayMs: 800 };
  }

  const guesser = 1 - viewState.clueGiverSeat;
  if (guesser !== seat) return null;
  // Parse vibe clue if recognizable, else playful guess
  const clue = String(viewState.clueText || '').toLowerCase();
  let center = 50;
  if (/left|bad|terrible|worst|cold|hate|cringe|never|boring|cheap|red/.test(clue)) center = 24;
  else if (/right|best|love|iconic|hot|green|dream|heaven|always|luxury/.test(clue)) center = 76;
  const spread = difficulty === 'hard' ? 16 : difficulty === 'medium' ? 28 : 42;
  const value = Math.max(0, Math.min(100, Math.round(center + (rng() - 0.5) * spread)));
  return { action: 'guess', payload: { value }, delayMs: 850 };
}

module.exports = {
  id: 'mindsync',
  chooseAction,
};
