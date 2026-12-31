'use strict';

const SAME_BRAIN_PROMPTS = Object.freeze([
  { left: 'Total Red Flag', right: 'Huge Green Flag', topic: 'Replying "K." to a long text' },
  { left: 'Overrated', right: 'Underrated', topic: 'Pineapple on pizza' },
  { left: 'Mildly Annoying', right: 'Ruins My Day', topic: 'Slow walkers blocking the path' },
  { left: 'Save It', right: 'Spend It Now', topic: 'Finding an unexpected ₹2000 note' },
  { left: 'Budget Date', right: 'Luxury Date', topic: 'Street food + long late-night walk' },
  { left: 'Awkward', right: 'Iconic', topic: 'Waving back at someone waving behind you' },
  { left: 'Hate It', right: 'Obsessed', topic: 'Waking up at 6 AM on a Sunday' },
  { left: 'Instant Ick', right: 'Adorable', topic: 'Baby talk with a stray puppy' },
  { left: 'Never Again', right: 'Every Weekend', topic: 'Spontaneous 4 AM road trip' },
  { left: 'Harmless Lie', right: 'Unforgivable', topic: 'Spoiling the ending of a show' },
  { left: 'Cringe', right: 'Pure Romance', topic: 'Matching outfits in public' },
  { left: 'Boring', right: 'Peak Cinema', topic: 'Rainy afternoon with chai & pakoras' },
  { left: 'Zero Chance', right: '100% Yes', topic: 'Giving up your phone for a whole week' },
  { left: 'Tiny Mistake', right: 'Disaster', topic: 'Sending a screenshot to the wrong person' },
  { left: 'Sweet', right: 'Clingy', topic: 'Sharing live location 24/7' },
  { left: 'Skip It', right: 'Order Two', topic: 'Cold leftover biryani at midnight' },
  { left: 'Weird flex', right: 'Actually Cool', topic: 'Going to bed at 9:30 PM happily' },
  { left: 'Drama', right: 'Peaceful', topic: 'Leaving a family WhatsApp group' },
]);

const CLUE_SPECTRUM_PAIRS = Object.freeze([
  { left: 'Freezing Cold', right: 'Boiling Hot' },
  { left: 'Terrible Habit', right: 'Best Habit' },
  { left: 'Forgotten in 5 min', right: 'Core Memory' },
  { left: 'Cheap', right: 'Priceless' },
  { left: 'Whisper Quiet', right: 'Deafeningly Loud' },
  { left: 'Total Villain', right: 'Pure Angel' },
  { left: 'Easy to Cook', right: 'MasterChef Level' },
  { left: 'Boring Job', right: 'Dream Job' },
  { left: 'Smells Terrible', right: 'Smells Like Heaven' },
  { left: 'Overhyped', right: 'Hidden Gem' },
  { left: 'Tiny Thing', right: 'Massive Thing' },
  { left: 'Worst First Date', right: 'Movie-Scene Date' },
  { left: 'Takes 2 Seconds', right: 'Takes Forever' },
  { left: 'Bad Morning', right: 'Perfect Morning' },
]);

const VALID_MODES = ['samebrain', 'clue'];
const VALID_ROUNDS = [5, 7];

const meta = {
  id: 'mindsync',
  name: 'Mind Sync',
  tagline: 'Spin the dial & read each other’s mind',
  description: 'A glowing Wavelength-style dial! Match each other’s instincts in Same Brain mode, or drop clever clues to hit the hidden bullseye.',
  icon: '🔮',
  accent: 'plum',
  category: ['Originals', 'Quick'],
  duration: '3–5 min',
  players: '2 Players',
  supportsUndo: false,
  supportsTimer: true,
  order: 1,
};

const defaultSettings = {
  mode: 'samebrain',
  rounds: 5,
};

const settingSchema = [
  {
    key: 'mode',
    label: 'Mode',
    options: [
      { value: 'samebrain', label: 'Same Brain (%)' },
      { value: 'clue', label: 'Clue Dial (Wavelength)' },
    ],
  },
  {
    key: 'rounds',
    label: 'Rounds',
    options: [
      { value: 5, label: '5 Rounds' },
      { value: 7, label: '7 Rounds' },
    ],
  },
];

function validateSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const mode = VALID_MODES.includes(src.mode) ? src.mode : defaultSettings.mode;
  const rNum = Number(src.rounds);
  const rounds = VALID_ROUNDS.includes(rNum) ? rNum : defaultSettings.rounds;
  return { mode, rounds };
}

function getPlayerName(players, seat) {
  if (Array.isArray(players)) {
    const p = players.find((x) => x && x.seat === seat) || players[seat];
    if (p && p.name) return p.name;
  }
  return `Player ${seat + 1}`;
}

function clampDial(val) {
  return Math.max(0, Math.min(100, Math.round(Number(val))));
}

function pickPrompt(mode, usedIndices, rng) {
  const bank = mode === 'clue' ? CLUE_SPECTRUM_PAIRS : SAME_BRAIN_PROMPTS;
  const avail = [];
  for (let i = 0; i < bank.length; i += 1) {
    if (!usedIndices.includes(i)) avail.push(i);
  }
  const pool = avail.length > 0 ? avail : bank.map((_, i) => i);
  const idx = pool[Math.floor(rng() * pool.length)];
  return { idx, prompt: bank[idx] };
}

function randomTarget(rng = Math.random) {
  return Math.round(14 + rng() * 72);
}

function initState({ settings, starterSeat = 0, rng = Math.random } = {}) {
  const normalized = validateSettings(settings);
  const starter = starterSeat === 1 ? 1 : 0;
  const { idx, prompt } = pickPrompt(normalized.mode, [], rng);

  if (normalized.mode === 'clue') {
    return {
      mode: 'clue',
      round: 1,
      totalRounds: normalized.rounds,
      prompt,
      usedIndices: [idx],
      phase: 'clue', // 'clue' | 'guess'
      clueGiverSeat: starter,
      turnSeat: starter,
      target: randomTarget(rng),
      clueText: '',
      guessDial: null,
      scores: [0, 0],
      syncHistory: [],
      lastReveal: null,
      status: 'playing',
      winnerSeat: null,
      isTie: false,
      settings: normalized,
    };
  }

  return {
    mode: 'samebrain',
    round: 1,
    totalRounds: normalized.rounds,
    prompt,
    usedIndices: [idx],
    phase: 'pick',
    picks: [null, null],
    turnSeat: null, // simultaneous!
    syncTotal: 0,
    scores: [0, 0], // cumulative sync points
    syncHistory: [],
    lastReveal: null,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    settings: normalized,
  };
}

function scoreClueGuess(target, guess) {
  const diff = Math.abs(target - guess);
  if (diff <= 6) return { pts: 4, label: 'BULLSEYE!', diff };
  if (diff <= 14) return { pts: 3, label: 'SO CLOSE!', diff };
  if (diff <= 22) return { pts: 2, label: 'WARM!', diff };
  return { pts: 0, label: 'MISSED', diff };
}

function handleAction({ state, seat, action, payload = {}, players, rng = Math.random } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'This match is already over.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player.' };
  }

  // ----- SAME BRAIN MODE (simultaneous) -----
  if (state.mode === 'samebrain') {
    if (action !== 'lock') {
      return { error: 'Lock your dial position to play!' };
    }
    const val = Number(payload?.value);
    if (!Number.isFinite(val)) {
      return { error: 'Invalid dial position.' };
    }
    const clamped = clampDial(val);
    const picks = [state.picks?.[0] ?? null, state.picks?.[1] ?? null];
    if (picks[seat] !== null) {
      return { error: 'You already locked in for this round!' };
    }
    picks[seat] = clamped;

    // Waiting for the other player
    if (picks[0] === null || picks[1] === null) {
      return {
        state: { ...state, picks },
        event: { type: 'locked', seat },
        finished: false,
      };
    }

    // Both locked in -> compute Sync %!
    const diff = Math.abs(picks[0] - picks[1]);
    const syncPct = Math.max(0, 100 - diff);
    const reveal = {
      round: state.round,
      mode: 'samebrain',
      prompt: state.prompt,
      picks: [picks[0], picks[1]],
      diff,
      syncPct,
      label: syncPct >= 92 ? 'TELEPATHIC!' : syncPct >= 80 ? 'SAME BRAIN!' : syncPct >= 62 ? 'PRETTY CLOSE!' : 'PLOT TWIST!',
    };
    const syncHistory = [...(state.syncHistory || []), reveal];
    const avgSync = Math.round(syncHistory.reduce((s, r) => s + r.syncPct, 0) / syncHistory.length);
    const scores = [avgSync, avgSync];

    if (state.round >= state.totalRounds) {
      const nextState = {
        ...state,
        picks: [null, null],
        scores,
        syncTotal: syncHistory.reduce((s, r) => s + r.syncPct, 0),
        syncHistory,
        lastReveal: reveal,
        status: 'finished',
        winnerSeat: null,
        isTie: true, // co-op sync score!
        turnSeat: null,
      };
      return {
        state: nextState,
        event: { type: 'reveal', reveal },
        finished: true,
        result: {
          winnerSeat: null,
          isTie: true,
          summary: `You matched ${avgSync}% across ${state.totalRounds} rounds (${avgSync >= 85 ? 'Telepathic Duo!' : avgSync >= 70 ? 'Synced Minds!' : 'Opposites Attract!'})`,
        },
      };
    }

    const { idx, prompt } = pickPrompt('samebrain', state.usedIndices || [], rng);
    return {
      state: {
        ...state,
        round: state.round + 1,
        prompt,
        usedIndices: [...(state.usedIndices || []), idx],
        picks: [null, null],
        scores,
        syncTotal: syncHistory.reduce((s, r) => s + r.syncPct, 0),
        syncHistory,
        lastReveal: reveal,
      },
      event: { type: 'reveal', reveal },
      finished: false,
    };
  }

  // ----- CLUE DIAL MODE (classic Wavelength) -----
  if (state.phase === 'clue') {
    if (seat !== state.clueGiverSeat) return { error: 'Wait for your partner’s clue!' };
    if (action !== 'clue') return { error: 'Write a short clue first.' };
    const cleanClue = String(payload?.clue || '').replace(/\s+/g, ' ').trim().slice(0, 36);
    if (!cleanClue) return { error: 'Enter a clue word or short phrase!' };
    const guesser = 1 - state.clueGiverSeat;
    return {
      state: {
        ...state,
        phase: 'guess',
        clueText: cleanClue,
        turnSeat: guesser,
      },
      event: { type: 'clue', seat, clue: cleanClue },
      finished: false,
    };
  }

  // Guess phase
  const guesser = 1 - state.clueGiverSeat;
  if (seat !== guesser) return { error: 'Your partner is dialing their guess!' };
  if (action !== 'guess') return { error: 'Spin the dial and lock your guess!' };
  const val = Number(payload?.value);
  if (!Number.isFinite(val)) return { error: 'Invalid dial position.' };
  const guessDial = clampDial(val);

  const scored = scoreClueGuess(state.target, guessDial);
  const scores = [...(state.scores || [0, 0])];
  // Both get team points in clue mode — or track guesser + giver separately; let's award team sync points!
  scores[guesser] += scored.pts;
  scores[state.clueGiverSeat] += Math.floor(scored.pts / 2);

  const reveal = {
    round: state.round,
    mode: 'clue',
    prompt: state.prompt,
    clueGiverSeat: state.clueGiverSeat,
    guesserSeat: guesser,
    clueText: state.clueText,
    target: state.target,
    guess: guessDial,
    diff: scored.diff,
    pts: scored.pts,
    label: scored.label,
    syncPct: Math.max(0, 100 - scored.diff),
  };
  const syncHistory = [...(state.syncHistory || []), reveal];

  if (state.round >= state.totalRounds) {
    let winnerSeat = null;
    let isTie = false;
    if (scores[0] > scores[1]) winnerSeat = 0;
    else if (scores[1] > scores[0]) winnerSeat = 1;
    else isTie = true;

    const avgSync = Math.round(syncHistory.reduce((s, r) => s + r.syncPct, 0) / syncHistory.length);
    const summary = isTie
      ? `Mind Sync tied ${scores[0]}–${scores[1]} (${avgSync}% sync)!`
      : `${getPlayerName(players, winnerSeat)} read minds best (${scores[winnerSeat]}–${scores[1 - winnerSeat]})!`;
    return {
      state: {
        ...state,
        scores,
        syncHistory,
        lastReveal: reveal,
        status: 'finished',
        winnerSeat,
        isTie,
        turnSeat: null,
      },
      event: { type: 'reveal', reveal },
      finished: true,
      result: { winnerSeat, isTie, summary },
    };
  }

  const nextGiver = 1 - state.clueGiverSeat;
  const { idx, prompt } = pickPrompt('clue', state.usedIndices || [], rng);
  return {
    state: {
      ...state,
      round: state.round + 1,
      prompt,
      usedIndices: [...(state.usedIndices || []), idx],
      phase: 'clue',
      clueGiverSeat: nextGiver,
      turnSeat: nextGiver,
      target: randomTarget(rng),
      clueText: '',
      guessDial: null,
      scores,
      syncHistory,
      lastReveal: reveal,
    },
    event: { type: 'reveal', reveal },
    finished: false,
  };
}

function serializeForPlayer(state, seat) {
  if (!state) return state;
  if (state.mode === 'samebrain') {
    const opp = seat === 0 ? 1 : 0;
    const maskedPicks = [state.picks?.[0] ?? null, state.picks?.[1] ?? null];
    const oppLocked = maskedPicks[opp] !== null;
    if (state.status === 'playing') {
      maskedPicks[opp] = null; // zero peeking before reveal!
    }
    return {
      ...state,
      picks: maskedPicks,
      opponentLocked: oppLocked,
    };
  }

  // Clue mode: hide target center from guesser until reveal!
  const hideTarget = state.status === 'playing' && seat !== state.clueGiverSeat;
  return {
    ...state,
    target: hideTarget ? null : state.target,
  };
}

module.exports = {
  id: 'mindsync',
  meta,
  defaultSettings,
  settingSchema,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  SAME_BRAIN_PROMPTS,
  CLUE_SPECTRUM_PAIRS,
};
