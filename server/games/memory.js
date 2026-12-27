'use strict';

const crypto = require('crypto');

const GRID_CONFIGS = {
  '4x4': { rows: 4, cols: 4, totalCards: 16, totalPairs: 8 },
  '4x5': { rows: 4, cols: 5, totalCards: 20, totalPairs: 10 },
  '6x6': { rows: 6, cols: 6, totalCards: 36, totalPairs: 18 },
};

const DECKS = {
  cozy: [
    '☕', '🥐', '🕯️', '🧸', '💌', '🌙',
    '✨', '🌸', '📖', '🧶', '🪴', '🎵',
    '🧁', '🫖', '🧣', '🎀', '💫', '🏡',
  ],
  animals: [
    '🦊', '🐰', '🐼', '🐨', '🐱', '🐶',
    '🐸', '🦋', '🦉', '🐧', '🐙', '🦄',
    '🐝', '🐢', '🐳', '🐥', '🦁', '🦔',
  ],
  food: [
    '🍓', '🍕', '🍩', '🍣', '🌮', '🥑',
    '🍦', '🍪', '🍉', '🥨', '🥞', '🍜',
    '🍔', '🍒', '🧁', '🍿', '🥟', '🥭',
  ],
  wardrobe: [
    '👗', '🥻', '👘', '💄', '💍', '📿',
    '👑', '👠', '👢', '👜', '👛', '👒',
    '🕶️', '💅', '🧥', '👖', '👚', '💎',
  ],
  numbers: [
    '1', '2', '3', '4', '5', '6',
    '7', '8', '9', '10', '11', '12',
    '13', '14', '15', '16', '17', '18',
  ],
  travel: [
    '✈️', '🚀', '⛵', '🚂', '🏖️', '🏔️',
    '🗼', '🗽', '🎡', '🏕️', '🗺️', '🧭',
    '🧳', '📸', '🌴', '🌅', '🏰', '🎈',
  ],
  nature: [
    '🌹', '🌻', '🌷', '🌺', '🪷', '🌼',
    '🍀', '🌵', '🍄', '🌈', '☀️', '⭐',
    '🌊', '🔥', '❄️', '🍁', '🌿', '🦋',
  ],
};

const ALLOWED_GRID_SIZES = Object.keys(GRID_CONFIGS);
const ALLOWED_DECKS = Object.keys(DECKS);

const DEFAULT_SETTINGS = {
  gridSize: '4x4',
  deck: 'cozy',
};

const SETTING_SCHEMA = [
  {
    key: 'gridSize',
    label: 'Board Size',
    options: [
      { value: '4x4', label: '4 × 4 (16 cards)' },
      { value: '4x5', label: '4 × 5 (20 cards)' },
      { value: '6x6', label: '6 × 6 (36 cards)' },
    ],
  },
  {
    key: 'deck',
    label: 'Card Deck',
    options: [
      { value: 'cozy', label: 'Cozy Café' },
      { value: 'animals', label: 'Cute Animals' },
      { value: 'food', label: 'Tasty Snacks' },
      { value: 'wardrobe', label: 'Wardrobe & Glam' },
      { value: 'numbers', label: 'Numbers' },
      { value: 'travel', label: 'Travel & Places' },
      { value: 'nature', label: 'Flowers & Nature' },
    ],
  },
];

const META = {
  id: 'memory',
  name: 'Memory Match',
  tagline: 'Flip pairs & chain combo streaks',
  description: 'Flip cards to find matching pairs — every match earns a bonus turn and builds your streak!',
  icon: '🃏',
  accent: 'plum',
  category: ['Quick', 'Classic'],
  duration: '3–6 min',
  players: '2 Players',
  supportsUndo: false,
  supportsTimer: true,
  order: 16,
};

function validateSettings(rawSettings) {
  const input = rawSettings && typeof rawSettings === 'object' ? rawSettings : {};
  const gridSize = ALLOWED_GRID_SIZES.includes(input.gridSize)
    ? input.gridSize
    : DEFAULT_SETTINGS.gridSize;
  const deck = ALLOWED_DECKS.includes(input.deck)
    ? input.deck
    : DEFAULT_SETTINGS.deck;
  return { gridSize, deck };
}

function shuffleInPlace(array) {
  for (let i = array.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = array[i];
    array[i] = array[j];
    array[j] = tmp;
  }
  return array;
}

function createDeckCards(gridSize, deckKey) {
  const config = GRID_CONFIGS[gridSize] || GRID_CONFIGS[DEFAULT_SETTINGS.gridSize];
  const sourcePool = [...(DECKS[deckKey] || DECKS[DEFAULT_SETTINGS.deck])];
  shuffleInPlace(sourcePool);

  const chosen = sourcePool.slice(0, config.totalPairs);
  const paired = [];
  for (const symbol of chosen) {
    paired.push(symbol, symbol);
  }
  shuffleInPlace(paired);

  return paired.map((symbol, idx) => ({
    id: idx,
    symbol,
    matchedBy: null,
  }));
}

function initState({ settings, starterSeat = 0, roundNumber = 1 } = {}) {
  const valid = validateSettings(settings);
  const config = GRID_CONFIGS[valid.gridSize];
  const cards = createDeckCards(valid.gridSize, valid.deck);
  const firstSeat = starterSeat === 1 ? 1 : 0;

  return {
    status: 'playing',
    starterSeat: firstSeat,
    turnSeat: firstSeat,
    winnerSeat: null,
    winnerSeats: [],
    isTie: false,
    summary: '',
    gridSize: valid.gridSize,
    deck: valid.deck,
    rows: config.rows,
    cols: config.cols,
    totalPairs: config.totalPairs,
    cards,
    flippedIndices: [],
    scores: [0, 0],
    streaks: [0, 0],
    bestStreaks: [0, 0],
    matchedPairs: 0,
    turnCount: 0,
    lastPair: null,
    roundNumber,
  };
}

function handleAction({ state, seat, action, payload, players } = {}) {
  if (action !== 'flip') {
    return { error: 'Unknown action.' };
  }
  if (!state || state.status !== 'playing') {
    return { error: 'The game is not currently active.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'You are not a player in this room.' };
  }
  if (seat !== state.turnSeat) {
    return { error: "It's not your turn yet." };
  }

  const index = Number(payload?.index);
  if (!Number.isInteger(index) || index < 0 || index >= state.cards.length) {
    return { error: 'Invalid card selected.' };
  }

  const targetCard = state.cards[index];
  if (!targetCard) {
    return { error: 'Invalid card selected.' };
  }
  if (targetCard.matchedBy !== null) {
    return { error: 'That card is already matched.' };
  }

  const flipped = Array.isArray(state.flippedIndices) ? state.flippedIndices : [];
  if (flipped.includes(index)) {
    return { error: 'That card is already flipped.' };
  }
  if (flipped.length >= 2) {
    return { error: 'Two cards are already flipped.' };
  }

  // First flip of the turn
  if (flipped.length === 0) {
    const nextState = {
      ...state,
      flippedIndices: [index],
    };
    return {
      state: nextState,
      event: {
        type: 'flip',
        seat,
        index,
        flipNumber: 1,
      },
      finished: false,
    };
  }

  // Second flip: evaluate pair
  const firstIdx = flipped[0];
  const firstCard = state.cards[firstIdx];
  const secondCard = targetCard;
  const nextTurnCount = (state.turnCount || 0) + 1;
  const ts = Date.now();

  if (firstCard.symbol === secondCard.symbol) {
    const nextCards = state.cards.map((card, i) =>
      i === firstIdx || i === index
        ? { ...card, matchedBy: seat }
        : { ...card }
    );
    const nextScores = [...state.scores];
    nextScores[seat] += 1;

    const nextStreaks = [...state.streaks];
    nextStreaks[seat] += 1;

    const nextBestStreaks = [...state.bestStreaks];
    if (nextStreaks[seat] > nextBestStreaks[seat]) {
      nextBestStreaks[seat] = nextStreaks[seat];
    }

    const nextMatchedPairs = (state.matchedPairs || 0) + 1;
    const lastPair = {
      indices: [firstIdx, index],
      symbol: firstCard.symbol,
      matched: true,
      bySeat: seat,
      streak: nextStreaks[seat],
      ts,
      seq: nextTurnCount,
    };

    const nextState = {
      ...state,
      cards: nextCards,
      flippedIndices: [],
      scores: nextScores,
      streaks: nextStreaks,
      bestStreaks: nextBestStreaks,
      matchedPairs: nextMatchedPairs,
      turnCount: nextTurnCount,
      lastPair,
    };

    if (nextMatchedPairs >= state.totalPairs) {
      nextState.status = 'finished';
      nextState.turnSeat = null;

      let winnerSeat = null;
      let winnerSeats = [];
      let isTie = false;
      let summary = '';

      if (nextScores[0] > nextScores[1]) {
        winnerSeat = 0;
        winnerSeats = [0];
        const winnerName = players?.[0]?.name || 'Player 1';
        summary = `${winnerName} wins ${nextScores[0]}–${nextScores[1]} pairs!`;
      } else if (nextScores[1] > nextScores[0]) {
        winnerSeat = 1;
        winnerSeats = [1];
        const winnerName = players?.[1]?.name || 'Player 2';
        summary = `${winnerName} wins ${nextScores[1]}–${nextScores[0]} pairs!`;
      } else {
        isTie = true;
        winnerSeats = [0, 1];
        summary = `All tied at ${nextScores[0]}–${nextScores[1]} pairs!`;
      }

      nextState.winnerSeat = winnerSeat;
      nextState.winnerSeats = winnerSeats;
      nextState.isTie = isTie;
      nextState.summary = summary;

      return {
        state: nextState,
        event: {
          type: 'match',
          seat,
          lastPair,
          scores: [...nextScores],
        },
        finished: true,
        result: { winnerSeat, isTie, summary },
      };
    }

    // Bonus turn for matching!
    nextState.turnSeat = seat;
    return {
      state: nextState,
      event: {
        type: 'match',
        seat,
        lastPair,
        scores: [...nextScores],
      },
      finished: false,
    };
  }

  // Mismatch: reset streak, record lastPair with revealed symbols, swap turn
  const nextStreaks = [...state.streaks];
  nextStreaks[seat] = 0;

  const lastPair = {
    indices: [firstIdx, index],
    symbols: [firstCard.symbol, secondCard.symbol],
    matched: false,
    bySeat: seat,
    ts,
    seq: nextTurnCount,
  };

  const nextState = {
    ...state,
    flippedIndices: [],
    streaks: nextStreaks,
    turnCount: nextTurnCount,
    lastPair,
    turnSeat: seat === 0 ? 1 : 0,
  };

  return {
    state: nextState,
    event: {
      type: 'mismatch',
      seat,
      lastPair,
    },
    finished: false,
  };
}

function serializeForPlayer(state, seat) {
  const revealAll = state.status === 'finished';
  const flipped = Array.isArray(state.flippedIndices) ? state.flippedIndices : [];
  const flippedSet = new Set(flipped);

  // CRITICAL ANTI-CHEAT: hide symbols for any face-down unmatched card during play
  const cards = state.cards.map((card, idx) => {
    const visible = revealAll || card.matchedBy !== null || flippedSet.has(idx);
    return {
      id: card.id,
      symbol: visible ? card.symbol : null,
      matchedBy: card.matchedBy,
    };
  });

  let lastPair = null;
  if (state.lastPair) {
    lastPair = {
      ...state.lastPair,
      indices: [...state.lastPair.indices],
    };
    if (Array.isArray(state.lastPair.symbols)) {
      lastPair.symbols = [...state.lastPair.symbols];
    }
  }

  return {
    status: state.status,
    starterSeat: state.starterSeat ?? 0,
    turnSeat: state.turnSeat,
    winnerSeat: state.winnerSeat,
    winnerSeats: [...(state.winnerSeats || [])],
    isTie: Boolean(state.isTie),
    summary: state.summary || '',
    gridSize: state.gridSize,
    deck: state.deck,
    rows: state.rows,
    cols: state.cols,
    totalPairs: state.totalPairs,
    cards,
    flippedIndices: [...flipped],
    scores: [...(state.scores || [0, 0])],
    streaks: [...(state.streaks || [0, 0])],
    bestStreaks: [...(state.bestStreaks || [0, 0])],
    matchedPairs: state.matchedPairs || 0,
    turnCount: state.turnCount || 0,
    lastPair,
    roundNumber: state.roundNumber || 1,
    viewerSeat: seat,
  };
}

module.exports = {
  id: 'memory',
  meta: META,
  defaultSettings: DEFAULT_SETTINGS,
  settingSchema: SETTING_SCHEMA,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  GRID_CONFIGS,
  DECKS,
  ALLOWED_GRID_SIZES,
  ALLOWED_DECKS,
  createDeckCards,
};
