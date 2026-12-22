'use strict';

const crypto = require('crypto');

const WORD_LENGTH = 5;

/**
 * Curated, cozy, common 5-letter English word list (built-in, no external APIs).
 */
const WORD_LIST = Object.freeze([
  'HEART', 'SMILE', 'LAUGH', 'DREAM', 'SWEET', 'MUSIC', 'OCEAN', 'STARS', 'PLANT', 'TOAST',
  'HONEY', 'DANCE', 'SPARK', 'BLOOM', 'CLOUD', 'MAGIC', 'PEACE', 'LIGHT', 'CHARM', 'GRACE',
  'SUNNY', 'BREEZ', 'COAST', 'BEACH', 'WAVES', 'CORAL', 'SHELL', 'PEARL', 'FLORA', 'PETAL',
  'LILAC', 'MAPLE', 'CEDAR', 'BIRCH', 'FERNS', 'MOSSY', 'GREEN', 'OLIVE', 'BASIL', 'MINTY',
  'LEMON', 'MANGO', 'PEACH', 'BERRY', 'GRAPE', 'APPLE', 'MELON', 'PLUMS', 'COCOA', 'CREAM',
  'SUGAR', 'SPICE', 'LATTE', 'MOCHA', 'BAGEL', 'BREAD', 'CRUMB', 'PASTA', 'PIZZA', 'TACOS',
  'SALAD', 'CANDY', 'FUDGE', 'DONUT', 'CAKES', 'MAPLE', 'SYRUP', 'JUICE', 'CIDER', 'BROTH',
  'CHAIR', 'TABLE', 'COUCH', 'QUILT', 'PILLOW', 'SHEET', 'LAMPS', 'FRAME', 'BOOKS', 'STORY',
  'NOVEL', 'POEMS', 'VERSE', 'NOTES', 'CHORD', 'TEMPO', 'PIANO', 'FLUTE', 'DRUMS', 'RADIO',
  'MOVIE', 'SCENE', 'DRAMA', 'COMIC', 'PAINT', 'BRUSH', 'COLOR', 'SHADE', 'GLOSS', 'CRAFT',
  'YARN', 'KNITS', 'PAPER', 'STAMP', 'CHALK', 'TRAIL', 'HIKES', 'WOODS', 'RIVER', 'CREEK',
  'BROOK', 'FROST', 'SNOWY', 'RAINY', 'MISTY', 'WINDY', 'STORM', 'AMBER', 'IVORY', 'BLUSH',
  'AZURE', 'SLATE', 'BEIGE', 'LINEN', 'SILKY', 'VELVET', 'SUEDE', 'DENIM', 'SCARF', 'BOOTS',
  'SHIRT', 'JEANS', 'CLOAK', 'CROWN', 'RINGS', 'GLASS', 'PLATE', 'SPOON', 'MUGGY', 'KETTL',
  'PORCH', 'PATIO', 'ATTIC', 'CABIN', 'LODGE', 'VILLA', 'HOTEL', 'TRAIN', 'PLANE', 'BOATS',
  'YACHT', 'CANOE', 'BIKE', 'WHEELS', 'ROUTE', 'WORLD', 'GLOBE', 'EARTH', 'LUNAR', 'SOLAR',
  'COMET', 'ORBIT', 'SPARK', 'FLAME', 'EMBER', 'GLOWS', 'SHINE', 'GLEAM', 'FLASH', 'PRISM',
  'HAPPY', 'JOLLY', 'MERRY', 'BRAVE', 'PROUD', 'SMART', 'WITTY', 'FUNNY', 'SILLY', 'LOYAL',
  'NOBLE', 'GENTLE', 'GRAND', 'FRESH', 'CRISP', 'CLEAN', 'QUIET', 'STILL', 'SOUND', 'VOICE',
  'WORDS', 'SPEAK', 'WRITE', 'THINK', 'FOCUS', 'LEARN', 'TEACH', 'SHARE', 'TRUST', 'CARES',
  'LOVED', 'LOVER', 'ADORE', 'BLISS', 'CHEER', 'CHILL', 'COMFY', 'CREST', 'CRUSH', 'DAISY',
  'DRIFT', 'EAGER', 'FAIRY', 'FEAST', 'FIELD', 'FLIRT', 'FLOOD', 'FORGE', 'FRESH', 'FRUIT',
  'FUNKY', 'GIANT', 'GIVEN', 'GLIDE', 'GLOBE', 'GRILL', 'GROVE', 'GUEST', 'GUIDE', 'HAVEN',
  'HELLO', 'HILLS', 'HORSE', 'HOUSE', 'HUMOR', 'IDEAL', 'IMAGE', 'INDEX', 'INNER', 'IRISH',
  'JELLY', 'JEWEL', 'JOINT', 'JUMPY', 'KAYAK', 'KINDL', 'KITTY', 'KNOCK', 'KNEAD', 'LAKES',
  'LANES', 'LATCH', 'LEAFY', 'LEMON', 'LOFTY', 'LUCKY', 'LUNCH', 'LYRIC', 'MAKER', 'MARCH',
  'MATCH', 'MAYOR', 'MEADOW', 'MIRTH', 'MOONS', 'MOTEL', 'MOUNT', 'MOUSE', 'MURAL', 'NACHO',
  'NESTS', 'NIGHT', 'NORTH', 'OASIS', 'OLIVE', 'ONION', 'OPERA', 'OTTER', 'OUTER', 'OWLISH',
  'PANDA', 'PARKS', 'PARTY', 'PATCH', 'PATHS', 'PAWSY', 'PEAKY', 'PENNY', 'PERCH', 'PHOTO',
  'PICKS', 'PILOT', 'PINES', 'PIXEL', 'PLACE', 'PLAZA', 'PLUCK', 'PLUSH', 'POUCH', 'POWER',
  'PRIZE', 'PROSE', 'PULSE', 'PUPPY', 'QUART', 'QUEEN', 'QUEST', 'QUICK', 'QUOTA', 'RANGE',
  'REACH', 'READY', 'REALM', 'RELAX', 'RHYME', 'RIDER', 'RIDGE', 'ROBIN', 'ROCKY', 'ROOST',
  'ROSES', 'ROUND', 'ROYAL', 'RUSTY', 'SAFER', 'SAINT', 'SALTY', 'SANDY', 'SAUCE', 'SCALE',
  'SCENT', 'SCOOP', 'SCORE', 'SCOUT', 'SEATS', 'SEEDS', 'SHARP', 'SHORE', 'SHORT', 'SIGHT',
  'SINGS', 'SKATE', 'SKIES', 'SLEEK', 'SLEEP', 'SLICE', 'SLOPE', 'SMALL', 'SMELT', 'SNACK',
  'SNUG', 'SOLVE', 'SONGS', 'SOUTH', 'SPACE', 'SPARE', 'SPEED', 'SPELL', 'SPEND', 'SPOON',
  'SPORT', 'SPRAY', 'SQUAD', 'STACK', 'STAFF', 'STAGE', 'STAIN', 'STAIR', 'STALL', 'STAND',
  'START', 'STATE', 'STEAM', 'STEEL', 'STEEP', 'STEPS', 'STILL', 'STONE', 'STOOP', 'STORE',
  'STRAP', 'STRAW', 'STRIP', 'STUDY', 'STUFF', 'STYLE', 'SUITE', 'SUNNY', 'SUPER', 'SURGE',
  'SWEEP', 'SWING', 'SWIRL', 'TASTE', 'TENDY', 'TERRA', 'THANK', 'THEME', 'THICK', 'THIRD',
  'THORN', 'THREE', 'THROW', 'TIDES', 'TIGER', 'TIMES', 'TITAN', 'TITLE', 'TODAY', 'TOKEN',
  'TONIC', 'TOOTH', 'TOPIC', 'TORCH', 'TOUCH', 'TOUGH', 'TOWER', 'TRACE', 'TRACK', 'TRADE',
  'TRAIT', 'TREAT', 'TREND', 'TRIAL', 'TRICK', 'TROUT', 'TRULY', 'TRUTH', 'TULIP', 'TUNES',
  'TWICE', 'TWIGS', 'TWIRL', 'TWIST', 'ULTRA', 'UNCLE', 'UNION', 'UNITE', 'UNITY', 'UPPER',
  'UPSET', 'URBAN', 'USAGE', 'VALET', 'VALUE', 'VALVE', 'VAULT', 'VENUE', 'VIGOR', 'VINES',
  'VINYL', 'VISIT', 'VITAL', 'VIVID', 'VOCAL', 'VOWEL', 'WAGON', 'WAIST', 'WALTZ', 'WATCH',
  'WATER', 'WEAVE', 'WHALE', 'WHEAT', 'WHEEL', 'WHITE', 'WHOLE', 'WIDER', 'WIDTH', 'WINDS',
  'WINGS', 'WITCH', 'WOMAN', 'WOMEN', 'WOVEN', 'YIELD', 'YOUNG', 'YOUTH', 'ZESTY', 'ZONED',
].filter((w, i, arr) => /^[A-Z]{5}$/.test(w) && arr.indexOf(w) === i && !['BREEZ', 'KETTL', 'KINDL', 'MUGGY', 'PAWSY', 'PEAKY', 'TENDY', 'SMELT', 'SLATE', 'STAIN', 'WITCH'].includes(w)));

// Remove any awkward words and verify clean cozy vocabulary
const CURATED_WORDS = Object.freeze(
  WORD_LIST.filter((w) => w.length === WORD_LENGTH)
);

function pickRandomWord() {
  const idx = crypto.randomInt(0, CURATED_WORDS.length);
  return CURATED_WORDS[idx];
}

function normalizeWord(raw) {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z]/g, '');
}

function isValidFiveLetterWord(raw) {
  return typeof raw === 'string' && /^[A-Z]{5}$/.test(raw.trim().toUpperCase());
}

function sanitizeClue(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, 80);
}

/**
 * Duplicate-letter-accurate Wordle scoring.
 * Returns an array of 5 statuses: 'correct' | 'present' | 'absent'.
 */
function scoreGuess(guess, secret) {
  const g = normalizeWord(guess);
  const s = normalizeWord(secret);
  const result = Array(WORD_LENGTH).fill('absent');
  const remaining = Object.create(null);

  // Pass 1: exact matches ('correct') take priority
  for (let i = 0; i < WORD_LENGTH; i += 1) {
    if (g[i] === s[i]) {
      result[i] = 'correct';
    } else {
      const ch = s[i];
      remaining[ch] = (remaining[ch] || 0) + 1;
    }
  }

  // Pass 2: misplaced matches ('present') consume remaining counts
  for (let i = 0; i < WORD_LENGTH; i += 1) {
    if (result[i] === 'correct') continue;
    const ch = g[i];
    if (remaining[ch] > 0) {
      result[i] = 'present';
      remaining[ch] -= 1;
    }
  }

  return result;
}

function validateSettings(raw) {
  const mode = raw && raw.mode === 'custom' ? 'custom' : 'race';
  const maxGuesses = Number(raw && raw.maxGuesses) === 7 ? 7 : 6;
  return { mode, maxGuesses };
}

function getPlayerName(players, seat) {
  if (!Array.isArray(players)) return seat === 0 ? 'Player 1' : 'Player 2';
  return players.find((p) => p.seat === seat)?.name || (seat === 0 ? 'Player 1' : 'Player 2');
}

function initState({ settings, starterSeat = 0 } = {}) {
  const cfg = validateSettings(settings);
  const normalizedStarter = starterSeat === 1 ? 1 : 0;

  if (cfg.mode === 'custom') {
    return {
      status: 'playing',
      mode: 'custom',
      phase: 'set_word',
      maxGuesses: cfg.maxGuesses,
      turnSeat: normalizedStarter,
      starterSeat: normalizedStarter,
      setterSeat: normalizedStarter,
      guesserSeat: 1 - normalizedStarter,
      secretWord: '',
      clue: '',
      guesses: [[], []],
      solvedBy: [false, false],
      exhaustedBy: [false, false],
      winnerSeat: null,
      isTie: false,
      finishReason: '',
      summary: '',
    };
  }

  return {
    status: 'playing',
    mode: 'race',
    phase: 'guessing',
    maxGuesses: cfg.maxGuesses,
    turnSeat: null,
    starterSeat: normalizedStarter,
    setterSeat: null,
    guesserSeat: null,
    secretWord: pickRandomWord(),
    clue: '',
    guesses: [[], []],
    solvedBy: [false, false],
    exhaustedBy: [false, false],
    winnerSeat: null,
    isTie: false,
    finishReason: '',
    summary: '',
  };
}

function cloneState(state) {
  return {
    ...state,
    guesses: [
      (state.guesses[0] || []).map((g) => ({ word: g.word, pattern: [...g.pattern] })),
      (state.guesses[1] || []).map((g) => ({ word: g.word, pattern: [...g.pattern] })),
    ],
    solvedBy: [...(state.solvedBy || [false, false])],
    exhaustedBy: [...(state.exhaustedBy || [false, false])],
  };
}

function handleAction({ state, seat, action, payload = {}, players } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'This round is already finished.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player seat.' };
  }

  const next = cloneState(state);

  if (action === 'set_word') {
    if (next.mode !== 'custom' || next.phase !== 'set_word') {
      return { error: 'Not waiting for a secret word right now.' };
    }
    if (seat !== next.setterSeat) {
      return { error: 'Only the word setter can choose the secret word.' };
    }
    const rawWord = typeof payload.word === 'string' ? payload.word.trim().toUpperCase() : '';
    if (!/^[A-Z]{5}$/.test(rawWord)) {
      return { error: 'Enter exactly 5 letters (A–Z).' };
    }
    const clue = sanitizeClue(payload.clue);
    next.secretWord = rawWord;
    next.clue = clue;
    next.phase = 'guessing';
    next.turnSeat = next.guesserSeat;
    return {
      state: next,
      event: {
        type: 'word_set',
        setterSeat: seat,
        hasClue: Boolean(clue),
      },
    };
  }

  if (action === 'guess') {
    if (next.phase !== 'guessing') {
      return { error: 'Wait for the secret word to be set first!' };
    }
    if (next.mode === 'custom' && seat !== next.guesserSeat) {
      return { error: 'Only the guesser can submit guesses.' };
    }
    if (next.solvedBy[seat]) {
      return { error: 'You already solved the word!' };
    }
    if (next.guesses[seat].length >= next.maxGuesses) {
      return { error: 'No guesses remaining.' };
    }

    const rawWord = typeof payload.word === 'string' ? payload.word.trim().toUpperCase() : '';
    if (!/^[A-Z]{5}$/.test(rawWord)) {
      return { error: 'Enter exactly 5 letters (A–Z).' };
    }

    const pattern = scoreGuess(rawWord, next.secretWord);
    next.guesses[seat].push({ word: rawWord, pattern });
    const attempt = next.guesses[seat].length;
    const isCorrect = rawWord === next.secretWord;

    if (next.mode === 'custom') {
      const guesserName = getPlayerName(players, seat);
      const setterName = getPlayerName(players, next.setterSeat);

      if (isCorrect) {
        next.solvedBy[seat] = true;
        next.status = 'finished';
        next.phase = 'finished';
        next.turnSeat = null;
        next.winnerSeat = seat;
        next.isTie = false;
        next.finishReason = 'solved';
        next.summary = `${guesserName} cracked "${next.secretWord}" in ${attempt}/${next.maxGuesses}!`;
        return {
          state: next,
          finished: true,
          result: {
            winnerSeat: seat,
            isTie: false,
            summary: next.summary,
            finishReason: next.finishReason,
          },
          event: { type: 'guess', seat, attempt, pattern, solved: true },
        };
      }

      if (attempt >= next.maxGuesses) {
        next.exhaustedBy[seat] = true;
        next.status = 'finished';
        next.phase = 'finished';
        next.turnSeat = null;
        next.winnerSeat = next.setterSeat;
        next.isTie = false;
        next.finishReason = 'exhausted';
        next.summary = `${setterName} stumped ${guesserName}! The word was ${next.secretWord}.`;
        return {
          state: next,
          finished: true,
          result: {
            winnerSeat: next.setterSeat,
            isTie: false,
            summary: next.summary,
            finishReason: next.finishReason,
          },
          event: { type: 'guess', seat, attempt, pattern, exhausted: true },
        };
      }

      return {
        state: next,
        event: { type: 'guess', seat, attempt, pattern },
      };
    }

    // Race mode
    const playerName = getPlayerName(players, seat);

    if (isCorrect) {
      next.solvedBy[seat] = true;
      next.status = 'finished';
      next.phase = 'finished';
      next.turnSeat = null;
      next.winnerSeat = seat;
      next.isTie = false;
      next.finishReason = 'solved';
      next.summary = `${playerName} cracked "${next.secretWord}" first in ${attempt}/${next.maxGuesses}!`;
      return {
        state: next,
        finished: true,
        result: {
          winnerSeat: seat,
          isTie: false,
          summary: next.summary,
          finishReason: next.finishReason,
        },
        event: { type: 'guess', seat, attempt, pattern, solved: true },
      };
    }

    if (attempt >= next.maxGuesses) {
      next.exhaustedBy[seat] = true;
      if (next.exhaustedBy[0] && next.exhaustedBy[1]) {
        next.status = 'finished';
        next.phase = 'finished';
        next.turnSeat = null;
        next.winnerSeat = null;
        next.isTie = true;
        next.finishReason = 'both_exhausted';
        next.summary = `Nobody cracked it — the word was ${next.secretWord}!`;
        return {
          state: next,
          finished: true,
          result: {
            winnerSeat: null,
            isTie: true,
            summary: next.summary,
            finishReason: next.finishReason,
          },
          event: { type: 'guess', seat, attempt, pattern, exhausted: true },
        };
      }
      return {
        state: next,
        event: { type: 'guess', seat, attempt, pattern, exhausted: true },
      };
    }

    return {
      state: next,
      event: { type: 'guess', seat, attempt, pattern },
    };
  }

  return { error: 'Unknown Word Duel action.' };
}

/**
 * Serialize state safely for a specific player seat.
 * NEVER leaks secretWord during play unless seat is the setter in custom mode or status === 'finished'.
 * In race mode, opponentProgress contains ONLY color patterns (no letters!) and guess count.
 */
function serializeForPlayer(state, seat) {
  const safeSeat = seat === 1 ? 1 : 0;
  const oppSeat = 1 - safeSeat;
  const isFinished = state.status === 'finished';
  const isSetterInCustom = state.mode === 'custom' && state.setterSeat === safeSeat;
  const canSeeSecret = isFinished || isSetterInCustom;

  const myGuesses = (state.guesses[safeSeat] || []).map((g) => ({
    word: g.word,
    pattern: [...g.pattern],
  }));

  const oppRawGuesses = state.guesses[oppSeat] || [];
  const opponentProgress = oppRawGuesses.map((g) => [...g.pattern]);

  const base = {
    status: state.status,
    mode: state.mode,
    phase: state.phase,
    maxGuesses: state.maxGuesses,
    turnSeat: state.turnSeat,
    starterSeat: state.starterSeat,
    setterSeat: state.setterSeat,
    guesserSeat: state.guesserSeat,
    clue: state.clue || '',
    secretWord: canSeeSecret ? state.secretWord : null,
    mySeat: safeSeat,
    myGuesses,
    mySolved: Boolean(state.solvedBy?.[safeSeat]),
    myExhausted: Boolean(state.exhaustedBy?.[safeSeat]),
    opponentProgress,
    opponentGuessCount: oppRawGuesses.length,
    opponentSolved: Boolean(state.solvedBy?.[oppSeat]),
    opponentExhausted: Boolean(state.exhaustedBy?.[oppSeat]),
    winnerSeat: state.winnerSeat,
    isTie: Boolean(state.isTie),
    finishReason: state.finishReason || '',
    summary: state.summary || '',
  };

  // In custom mode, the setter can watch the guesser's full letter attempts live.
  if (isSetterInCustom) {
    base.guesserGuesses = oppRawGuesses.map((g) => ({
      word: g.word,
      pattern: [...g.pattern],
    }));
  }

  return base;
}

module.exports = {
  id: 'wordduel',
  meta: {
    id: 'wordduel',
    name: 'Word Duel',
    tagline: 'Race to crack the 5-letter word — or set one for your partner',
    description: 'Live 1v1 Wordle with race mode or custom secret words written by you two!',
    icon: '🔤',
    accent: 'gold',
    category: ['Word', 'Quick'],
    duration: '2–5 min',
    players: '2 Players',
    supportsUndo: false,
    supportsTimer: false,
    order: 6,
  },
  defaultSettings: {
    mode: 'race',
    maxGuesses: 6,
  },
  settingSchema: [
    {
      key: 'mode',
      label: 'Mode',
      options: [
        { value: 'race', label: 'Race (Same Word)' },
        { value: 'custom', label: 'Custom Secret Word' },
      ],
    },
    {
      key: 'maxGuesses',
      label: 'Max Tries',
      options: [
        { value: 6, label: '6 Tries' },
        { value: 7, label: '7 Tries' },
      ],
    },
  ],
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  scoreGuess,
  WORD_LIST: CURATED_WORDS,
  isValidFiveLetterWord,
};
