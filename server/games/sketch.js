'use strict';

const crypto = require('crypto');

const ALLOWED_ROUNDS = [4, 6, 8];
const ALLOWED_CATEGORIES = ['mixed', 'food', 'animals', 'everyday', 'romance'];
const MAX_STROKES = 250;
const MAX_POINTS_PER_STROKE = 200;
const MAX_HINTS = 2;
const MAX_GUESSES_PER_ROUND = 100;
const WORD_CHOICES_COUNT = 3;

const WORD_BANK = Object.freeze({
  food: Object.freeze([
    'pizza', 'ice cream', 'cupcake', 'taco', 'donut', 'hamburger', 'sushi',
    'watermelon', 'banana', 'pineapple', 'popcorn', 'pancake', 'strawberry',
    'avocado', 'pretzel', 'hot dog', 'french fries', 'croissant', 'lollipop',
    'birthday cake', 'coffee mug', 'spaghetti', 'cheese', 'cookie', 'cherries',
    'carrot', 'mango', 'sandwich',
  ]),
  animals: Object.freeze([
    'penguin', 'elephant', 'giraffe', 'butterfly', 'octopus', 'dolphin',
    'flamingo', 'turtle', 'panda', 'kangaroo', 'jellyfish', 'owl', 'fox',
    'cat', 'dog', 'shark', 'whale', 'snail', 'bee', 'ladybug', 'peacock',
    'rabbit', 'dinosaur', 'unicorn', 'crab', 'frog', 'duck', 'lion',
  ]),
  everyday: Object.freeze([
    'umbrella', 'bicycle', 'camera', 'guitar', 'glasses', 'backpack',
    'lighthouse', 'rocket', 'rainbow', 'snowman', 'cactus', 'compass',
    'balloon', 'sailboat', 'toothbrush', 'alarm clock', 'headphones',
    'telescope', 'crown', 'key', 'skateboard', 'treehouse', 'kite',
    'lantern', 'laptop', 'scissors', 'anchor', 'windmill',
  ]),
  romance: Object.freeze([
    'love letter', 'bouquet', 'candlelight', 'shooting star', 'teddy bear',
    'diamond ring', 'sunset', 'ferris wheel', 'picnic', 'cupid', 'campfire',
    'rose', 'moonlight', 'fireworks', 'hot air balloon', 'stargazing',
    'gift box', 'hammock', 'chocolate', 'heart', 'beach', 'swan',
    'cozy cabin', 'movie night', 'lovebirds', 'sunflower', 'slow dance',
    'sparkler',
  ]),
});

const ALL_WORDS = Object.freeze([
  ...WORD_BANK.food,
  ...WORD_BANK.animals,
  ...WORD_BANK.everyday,
  ...WORD_BANK.romance,
]);

const DEFAULT_SETTINGS = Object.freeze({
  rounds: 4,
  category: 'mixed',
});

const SETTING_SCHEMA = [
  {
    key: 'rounds',
    label: 'Rounds',
    options: [
      { value: 4, label: '4 Rounds' },
      { value: 6, label: '6 Rounds' },
      { value: 8, label: '8 Rounds' },
    ],
  },
  {
    key: 'category',
    label: 'Word Pack',
    options: [
      { value: 'mixed', label: 'Mixed' },
      { value: 'food', label: 'Food' },
      { value: 'animals', label: 'Animals' },
      { value: 'everyday', label: 'Everyday' },
      { value: 'romance', label: 'Romance' },
    ],
  },
];

const META = {
  id: 'sketch',
  name: 'Sketch & Guess',
  tagline: 'Draw a secret word & race to guess it',
  description: 'Take turns sketching secret words on a shared canvas while your partner guesses — hilarious with voice chat!',
  icon: '🎨',
  accent: 'coral',
  category: ['Quick', 'Word'],
  duration: '4–8 min',
  players: '2 Players',
  supportsUndo: false,
  supportsTimer: false,
  supportsBot: false,
  order: 15,
};

function validateSettings(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const requestedRounds = Number(input.rounds);
  const rounds = ALLOWED_ROUNDS.includes(requestedRounds)
    ? requestedRounds
    : DEFAULT_SETTINGS.rounds;

  const requestedCat = typeof input.category === 'string' ? input.category.trim().toLowerCase() : '';
  const category = ALLOWED_CATEGORIES.includes(requestedCat)
    ? requestedCat
    : DEFAULT_SETTINGS.category;

  return { rounds, category };
}

function getPoolForCategory(category) {
  if (category && category !== 'mixed' && WORD_BANK[category]) {
    return WORD_BANK[category];
  }
  return ALL_WORDS;
}

function dealWordChoices(category, usedWords = [], count = WORD_CHOICES_COUNT) {
  const usedSet = new Set((usedWords || []).map((w) => String(w).toLowerCase()));
  const primaryPool = getPoolForCategory(category).filter((w) => !usedSet.has(w.toLowerCase()));

  let candidates = [...primaryPool];
  if (candidates.length < count) {
    const fallbackPool = ALL_WORDS.filter(
      (w) => !usedSet.has(w.toLowerCase()) && !candidates.includes(w)
    );
    candidates = [...candidates, ...fallbackPool];
  }
  if (candidates.length < count) {
    // Ultimate safety fallback if somehow every single word was exhausted
    candidates = [...getPoolForCategory(category)];
  }

  const picked = [];
  const bag = [...candidates];
  while (picked.length < count && bag.length > 0) {
    const idx = crypto.randomInt(0, bag.length);
    picked.push(bag[idx]);
    bag.splice(idx, 1);
  }
  return picked;
}

function normalizeGuessText(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > 2) return Math.abs(m - n);

  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function isExactGuess(guess, secret) {
  const g = normalizeGuessText(guess);
  const s = normalizeGuessText(secret);
  if (!g || !s) return false;
  if (g === s) return true;
  const gCompact = g.replace(/[\s-]/g, '');
  const sCompact = s.replace(/[\s-]/g, '');
  return Boolean(gCompact && gCompact === sCompact);
}

function isCloseGuess(guess, secret) {
  const g = normalizeGuessText(guess);
  const s = normalizeGuessText(secret);
  if (!g || !s || isExactGuess(g, s)) return false;
  if (levenshtein(g, s) === 1) return true;
  const gCompact = g.replace(/[\s-]/g, '');
  const sCompact = s.replace(/[\s-]/g, '');
  if (gCompact.length >= 3 && sCompact.length >= 3 && levenshtein(gCompact, sCompact) === 1) {
    return true;
  }
  return false;
}

function buildMaskedWord(secretWord, revealedIndices = []) {
  if (!secretWord) return '';
  const revealed = new Set(revealedIndices || []);
  const words = [];
  let current = [];

  for (let i = 0; i < secretWord.length; i += 1) {
    const ch = secretWord[i];
    if (ch === ' ') {
      if (current.length > 0) {
        words.push(current.join(' '));
        current = [];
      }
    } else if (revealed.has(i)) {
      current.push(ch.toUpperCase());
    } else {
      current.push('_');
    }
  }
  if (current.length > 0) {
    words.push(current.join(' '));
  }
  return words.join('   ');
}

function computeWordLetterCounts(secretWord) {
  if (!secretWord) return [];
  return secretWord
    .split(' ')
    .filter(Boolean)
    .map((part) => part.length);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function sanitizeStroke(rawStroke, nextId) {
  if (!rawStroke || typeof rawStroke !== 'object') return null;
  const rawPoints = Array.isArray(rawStroke.points) ? rawStroke.points : null;
  if (!rawPoints || rawPoints.length === 0) return null;

  const points = [];
  const limit = Math.min(rawPoints.length, MAX_POINTS_PER_STROKE);
  for (let i = 0; i < limit; i += 1) {
    const pt = rawPoints[i];
    let x;
    let y;
    if (Array.isArray(pt) && pt.length >= 2) {
      x = Number(pt[0]);
      y = Number(pt[1]);
    } else if (pt && typeof pt === 'object') {
      x = Number(pt.x);
      y = Number(pt.y);
    } else {
      continue;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push([
      Math.round(clamp(x, 0, 1) * 10000) / 10000,
      Math.round(clamp(y, 0, 1) * 10000) / 10000,
    ]);
  }
  if (points.length === 0) return null;

  let color = '#1F2421';
  if (rawStroke.color === 'eraser' || rawStroke.eraser === true) {
    color = 'eraser';
  } else if (typeof rawStroke.color === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(rawStroke.color.trim())) {
    color = rawStroke.color.trim();
  }

  const rawWidth = Number(rawStroke.width);
  const width = Number.isFinite(rawWidth)
    ? Math.round(clamp(rawWidth, 1, 40) * 10) / 10
    : 6;

  const groupId = typeof rawStroke.groupId === 'string' && rawStroke.groupId.trim()
    ? rawStroke.groupId.trim().slice(0, 32)
    : null;

  const stroke = {
    id: nextId,
    color,
    width,
    points,
  };
  if (groupId) stroke.groupId = groupId;
  return stroke;
}

function getPlayerName(players, seat) {
  if (!Array.isArray(players)) return seat === 0 ? 'Player 1' : 'Player 2';
  return players.find((p) => p.seat === seat)?.name || (seat === 0 ? 'Player 1' : 'Player 2');
}

function cloneState(state) {
  return {
    ...state,
    wordChoices: Array.isArray(state.wordChoices) ? [...state.wordChoices] : [],
    usedWords: Array.isArray(state.usedWords) ? [...state.usedWords] : [],
    revealedIndices: Array.isArray(state.revealedIndices) ? [...state.revealedIndices] : [],
    scores: [state.scores?.[0] || 0, state.scores?.[1] || 0],
    strokes: (state.strokes || []).map((s) => ({
      ...s,
      points: s.points.map((p) => [p[0], p[1]]),
    })),
    guesses: (state.guesses || []).map((g) => ({ ...g })),
    roundHistory: (state.roundHistory || []).map((r) => ({ ...r })),
    lastRoundResult: state.lastRoundResult ? { ...state.lastRoundResult } : null,
  };
}

function initState({ settings, starterSeat = 0, roundNumber = 1 } = {}) {
  const cfg = validateSettings(settings);
  const drawerSeat = starterSeat === 1 ? 1 : 0;
  const guesserSeat = 1 - drawerSeat;
  const wordChoices = dealWordChoices(cfg.category, [], WORD_CHOICES_COUNT);

  return {
    status: 'playing',
    phase: 'choosing',
    starterSeat: drawerSeat,
    roundNumber,
    totalRounds: cfg.rounds,
    category: cfg.category,
    currentRound: 1,
    drawerSeat,
    guesserSeat,
    turnSeat: drawerSeat,
    wordChoices,
    usedWords: [...wordChoices],
    secretWord: '',
    revealedIndices: [],
    hintsUsed: 0,
    strokes: [],
    nextStrokeSeq: 1,
    guesses: [],
    scores: [0, 0],
    roundHistory: [],
    lastRoundResult: null,
    winnerSeat: null,
    isTie: false,
    finishReason: '',
    summary: '',
  };
}

function handleAction({ state, seat, action, payload = {}, players } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'This match is already finished.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player seat.' };
  }

  const next = cloneState(state);

  if (action === 'chooseWord') {
    if (next.phase !== 'choosing') {
      return { error: 'Not choosing a word right now.' };
    }
    if (seat !== next.drawerSeat) {
      return { error: 'Only the drawer can pick the secret word.' };
    }
    const requested = normalizeGuessText(payload?.word);
    const matched = next.wordChoices.find((w) => normalizeGuessText(w) === requested);
    if (!matched) {
      return { error: 'Please pick one of the 3 offered words.' };
    }

    next.secretWord = matched;
    next.wordChoices = [];
    next.phase = 'drawing';
    next.turnSeat = next.guesserSeat;
    next.strokes = [];
    next.guesses = [];
    next.revealedIndices = [];
    next.hintsUsed = 0;
    next.lastRoundResult = null;

    return {
      state: next,
      finished: false,
      event: {
        type: 'word_chosen',
        drawerSeat: seat,
        round: next.currentRound,
      },
    };
  }

  if (action === 'stroke') {
    if (next.phase !== 'drawing') {
      return { error: 'Drawing is not active right now.' };
    }
    if (seat !== next.drawerSeat) {
      return { error: 'Only the drawer can draw on the canvas.' };
    }
    if (next.strokes.length >= MAX_STROKES) {
      return { error: 'Canvas stroke limit reached. Undo or clear to draw more.' };
    }

    const strokeSeq = next.nextStrokeSeq || next.strokes.length + 1;
    const sanitized = sanitizeStroke(payload?.stroke, strokeSeq);
    if (!sanitized) {
      return { error: 'Invalid stroke data.' };
    }

    next.strokes.push(sanitized);
    next.nextStrokeSeq = strokeSeq + 1;

    return {
      state: next,
      finished: false,
      event: {
        type: 'stroke',
        strokeId: sanitized.id,
        strokeCount: next.strokes.length,
      },
    };
  }

  if (action === 'undoStroke') {
    if (next.phase !== 'drawing') {
      return { error: 'Drawing is not active right now.' };
    }
    if (seat !== next.drawerSeat) {
      return { error: 'Only the drawer can undo strokes.' };
    }
    if (next.strokes.length === 0) {
      return { error: 'Nothing to undo yet.' };
    }

    const last = next.strokes.pop();
    if (last && last.groupId) {
      while (next.strokes.length > 0 && next.strokes[next.strokes.length - 1].groupId === last.groupId) {
        next.strokes.pop();
      }
    }

    return {
      state: next,
      finished: false,
      event: {
        type: 'undo_stroke',
        strokeCount: next.strokes.length,
      },
    };
  }

  if (action === 'clearCanvas') {
    if (next.phase !== 'drawing') {
      return { error: 'Drawing is not active right now.' };
    }
    if (seat !== next.drawerSeat) {
      return { error: 'Only the drawer can clear the canvas.' };
    }

    next.strokes = [];
    return {
      state: next,
      finished: false,
      event: {
        type: 'clear_canvas',
      },
    };
  }

  if (action === 'hint') {
    if (next.phase !== 'drawing') {
      return { error: 'Hints can only be given while drawing.' };
    }
    if (seat !== next.drawerSeat) {
      return { error: 'Only the drawer can reveal a hint letter.' };
    }
    if (next.hintsUsed >= MAX_HINTS) {
      return { error: 'All hints have already been used this round.' };
    }

    const revealedSet = new Set(next.revealedIndices);
    const unrevealedLetterIndices = [];
    for (let i = 0; i < next.secretWord.length; i += 1) {
      if (next.secretWord[i] !== ' ' && !revealedSet.has(i)) {
        unrevealedLetterIndices.push(i);
      }
    }

    if (unrevealedLetterIndices.length <= 1) {
      return { error: 'No more letters can be revealed.' };
    }

    const pickIdx = unrevealedLetterIndices[crypto.randomInt(0, unrevealedLetterIndices.length)];
    next.revealedIndices.push(pickIdx);
    next.revealedIndices.sort((a, b) => a - b);
    next.hintsUsed += 1;

    return {
      state: next,
      finished: false,
      event: {
        type: 'hint',
        hintsUsed: next.hintsUsed,
        maskedWord: buildMaskedWord(next.secretWord, next.revealedIndices),
      },
    };
  }

  if (action === 'guess') {
    if (next.phase !== 'drawing') {
      return { error: 'Wait for the drawer to start sketching first.' };
    }
    if (seat !== next.guesserSeat) {
      return { error: 'Only the guesser can submit guesses.' };
    }
    const rawText = typeof payload?.text === 'string'
      ? payload.text.replace(/\s+/g, ' ').trim().slice(0, 40)
      : '';
    if (!rawText) {
      return { error: 'Type a guess first!' };
    }

    const correct = isExactGuess(rawText, next.secretWord);
    const close = !correct && isCloseGuess(rawText, next.secretWord);
    const entry = {
      text: rawText,
      seat,
      correct,
      close,
      timestamp: Date.now(),
    };
    next.guesses.push(entry);
    if (next.guesses.length > MAX_GUESSES_PER_ROUND) {
      next.guesses = next.guesses.slice(-MAX_GUESSES_PER_ROUND);
    }

    if (correct) {
      const pointsAwarded = next.hintsUsed === 0 ? 2 : 1;
      next.scores[seat] += pointsAwarded;
      const roundEntry = {
        round: next.currentRound,
        drawerSeat: next.drawerSeat,
        guesserSeat: next.guesserSeat,
        word: next.secretWord,
        solved: true,
        pointsAwarded,
        hintsUsed: next.hintsUsed,
        skippedBy: null,
      };
      next.roundHistory.push(roundEntry);
      next.lastRoundResult = roundEntry;
      next.phase = 'roundOver';
      next.turnSeat = null;

      return {
        state: next,
        finished: false,
        event: {
          type: 'guess',
          seat,
          text: rawText,
          correct: true,
          close: false,
          pointsAwarded,
          word: next.secretWord,
        },
      };
    }

    return {
      state: next,
      finished: false,
      event: {
        type: 'guess',
        seat,
        text: rawText,
        correct: false,
        close,
      },
    };
  }

  if (action === 'skip') {
    if (next.phase !== 'drawing') {
      return { error: 'You can only skip during the drawing phase.' };
    }

    const roundEntry = {
      round: next.currentRound,
      drawerSeat: next.drawerSeat,
      guesserSeat: next.guesserSeat,
      word: next.secretWord,
      solved: false,
      pointsAwarded: 0,
      hintsUsed: next.hintsUsed,
      skippedBy: seat,
    };
    next.roundHistory.push(roundEntry);
    next.lastRoundResult = roundEntry;
    next.phase = 'roundOver';
    next.turnSeat = null;

    return {
      state: next,
      finished: false,
      event: {
        type: 'skip',
        seat,
        word: next.secretWord,
      },
    };
  }

  if (action === 'nextRound') {
    if (next.phase !== 'roundOver') {
      return { error: 'Finish the current round first.' };
    }

    if (next.currentRound >= next.totalRounds) {
      const [s0, s1] = next.scores;
      let winnerSeat = null;
      let isTie = false;
      let summary = '';

      if (s0 > s1) {
        winnerSeat = 0;
        summary = `${getPlayerName(players, 0)} wins Sketch & Guess (${s0}–${s1})!`;
      } else if (s1 > s0) {
        winnerSeat = 1;
        summary = `${getPlayerName(players, 1)} wins Sketch & Guess (${s1}–${s0})!`;
      } else {
        isTie = true;
        summary = `It's a ${s0}–${s1} tie! What a creative duo!`;
      }

      next.status = 'finished';
      next.phase = 'finished';
      next.turnSeat = null;
      next.winnerSeat = winnerSeat;
      next.isTie = isTie;
      next.finishReason = 'completed';
      next.summary = summary;

      return {
        state: next,
        finished: true,
        result: {
          winnerSeat,
          isTie,
          summary,
          finishReason: 'completed',
        },
        event: {
          type: 'match_finished',
          scores: [...next.scores],
          winnerSeat,
          isTie,
        },
      };
    }

    next.currentRound += 1;
    next.drawerSeat = 1 - next.drawerSeat;
    next.guesserSeat = 1 - next.drawerSeat;
    next.turnSeat = next.drawerSeat;
    const choices = dealWordChoices(next.category, next.usedWords, WORD_CHOICES_COUNT);
    next.wordChoices = choices;
    next.usedWords = [...next.usedWords, ...choices];
    next.secretWord = '';
    next.revealedIndices = [];
    next.hintsUsed = 0;
    next.strokes = [];
    next.guesses = [];
    next.lastRoundResult = null;
    next.phase = 'choosing';

    return {
      state: next,
      finished: false,
      event: {
        type: 'next_round',
        round: next.currentRound,
        drawerSeat: next.drawerSeat,
      },
    };
  }

  return { error: 'Unknown Sketch & Guess action.' };
}

/**
 * Serialize state safely for a specific player seat.
 * CRITICAL ANTI-CHEAT:
 * - Never exposes `secretWord` to the guesser during `choosing` or `drawing`.
 * - Never exposes `wordChoices` to the guesser (only to the drawer during `choosing`).
 * - Never exposes `usedWords` to either player.
 */
function serializeForPlayer(state, seat) {
  const safeSeat = seat === 1 ? 1 : 0;
  const isDrawer = safeSeat === state.drawerSeat;
  const isRevealed =
    state.status === 'finished' ||
    state.phase === 'roundOver' ||
    state.phase === 'finished';

  const canSeeSecret = isRevealed || (isDrawer && state.phase === 'drawing');
  const canSeeChoices = isDrawer && state.phase === 'choosing';

  const wordLetterCounts = state.secretWord ? computeWordLetterCounts(state.secretWord) : [];
  const wordLength = wordLetterCounts.reduce((acc, n) => acc + n, 0);
  const maskedWord = state.secretWord
    ? isRevealed
      ? state.secretWord.toUpperCase()
      : buildMaskedWord(state.secretWord, state.revealedIndices)
    : '';

  return {
    status: state.status,
    phase: state.phase,
    starterSeat: state.starterSeat ?? 0,
    roundNumber: state.roundNumber || 1,
    totalRounds: state.totalRounds,
    category: state.category,
    currentRound: state.currentRound,
    drawerSeat: state.drawerSeat,
    guesserSeat: state.guesserSeat,
    turnSeat: state.turnSeat,
    mySeat: safeSeat,
    isDrawer,
    scores: [state.scores?.[0] || 0, state.scores?.[1] || 0],
    secretWord: canSeeSecret ? state.secretWord : null,
    wordChoices: canSeeChoices ? [...(state.wordChoices || [])] : null,
    maskedWord,
    wordLength,
    wordLetterCounts,
    hintsUsed: state.hintsUsed || 0,
    maxHints: MAX_HINTS,
    maxStrokes: MAX_STROKES,
    strokeCount: (state.strokes || []).length,
    strokes: (state.strokes || []).map((s) => ({
      ...s,
      points: s.points.map((p) => [p[0], p[1]]),
    })),
    guesses: (state.guesses || []).map((g) => ({ ...g })),
    lastRoundResult: state.lastRoundResult ? { ...state.lastRoundResult } : null,
    roundHistory: (state.roundHistory || []).map((r) => ({ ...r })),
    winnerSeat: state.winnerSeat,
    isTie: Boolean(state.isTie),
    finishReason: state.finishReason || '',
    summary: state.summary || '',
  };
}

module.exports = {
  id: 'sketch',
  meta: META,
  defaultSettings: DEFAULT_SETTINGS,
  settingSchema: SETTING_SCHEMA,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  WORD_BANK,
  ALL_WORDS,
  MAX_STROKES,
  MAX_HINTS,
  levenshtein,
  isExactGuess,
  isCloseGuess,
  buildMaskedWord,
  sanitizeStroke,
};
