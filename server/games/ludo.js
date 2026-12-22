'use strict';

const crypto = require('node:crypto');

const VALID_TOKEN_COUNTS = [2, 4];
const DEFAULT_TOKENS_PER_PLAYER = 4;

const RING_SIZE = 52;
const HOME_STRETCH_START = 51;
const HOME_POS = 56;
const START_OFFSETS = [0, 26]; // Seat 0: Coral (bottom-left), Seat 1: Teal (top-right)
const SAFE_SQUARES = [0, 8, 13, 21, 26, 34, 39, 47];
const SAFE_SET = new Set(SAFE_SQUARES);

// 52-square clockwise ring in [row, col] on a 15x15 classic Ludo cross board.
// Seat 0 starts at index 0 -> [13, 6] (Coral arm, heading up).
// Seat 1 starts at index 26 -> [1, 8] (Teal arm, heading down).
const GLOBAL_PATH_COORDS = [
  // Bottom arm going up (col 6)
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  // Left arm going left (row 8)
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  // Left edge turning up
  [7, 0],
  // Left arm going right (row 6)
  [6, 0], [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  // Top arm going up (col 6)
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  // Top edge turning right (Seat 1 home entry)
  [0, 7],
  // Top arm going down (col 8)
  [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  // Right arm going right (row 6)
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
  // Right edge turning down
  [7, 14],
  // Right arm going left (row 8)
  [8, 14], [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  // Bottom arm going down (col 8)
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
  // Bottom edge turning left (Seat 0 home entry)
  [14, 7],
  // Closing corner before index 0
  [14, 6],
];

// 5-square home stretches (pos 51..55) leading into HOME (pos 56)
const HOME_STRETCH_COORDS = [
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]], // Seat 0 (Coral -> bottom triangle)
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],     // Seat 1 (Teal -> top triangle)
];

function normalizeTokensPerPlayer(raw) {
  const n = Number(raw);
  return VALID_TOKEN_COUNTS.includes(n) ? n : DEFAULT_TOKENS_PER_PLAYER;
}

function validateSettings(raw) {
  return { tokensPerPlayer: normalizeTokensPerPlayer(raw?.tokensPerPlayer) };
}

function getGlobalIndex(seat, pos) {
  if (pos < 0 || pos >= HOME_STRETCH_START) return null;
  const offset = START_OFFSETS[seat] ?? 0;
  return (offset + pos) % RING_SIZE;
}

function getMovableTokens(seatTokens, dice) {
  if (!Array.isArray(seatTokens) || !Number.isInteger(dice) || dice < 1 || dice > 6) {
    return [];
  }
  const movable = [];
  for (let i = 0; i < seatTokens.length; i += 1) {
    const pos = seatTokens[i];
    if (pos === -1) {
      if (dice === 6) movable.push(i);
    } else if (pos >= 0 && pos < HOME_POS && pos + dice <= HOME_POS) {
      movable.push(i);
    }
  }
  return movable;
}

function getPlayerName(players, seat) {
  return (Array.isArray(players) && players[seat]?.name) || `Player ${seat + 1}`;
}

function initState({ settings, starterSeat } = {}) {
  const tokensPerPlayer = normalizeTokensPerPlayer(settings?.tokensPerPlayer);
  const starter = starterSeat === 1 ? 1 : 0;
  return {
    tokensPerPlayer,
    tokens: [
      Array.from({ length: tokensPerPlayer }, () => -1),
      Array.from({ length: tokensPerPlayer }, () => -1),
    ],
    turnSeat: starter,
    phase: 'roll',
    dice: null,
    lastDice: null,
    movableTokens: [],
    consecutiveSixes: 0,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    lastEvent: null,
    moveCount: 0,
  };
}

function handleRoll({ state, seat }) {
  if (state.phase !== 'roll') {
    return { error: 'Move a highlighted token first.' };
  }

  const rolled = crypto.randomInt(1, 7);
  const opp = seat === 0 ? 1 : 0;
  const prevSixes = Number.isInteger(state.consecutiveSixes) ? state.consecutiveSixes : 0;

  // Classic rule: 3 consecutive sixes forfeit the turn
  if (rolled === 6 && prevSixes + 1 >= 3) {
    const lastEvent = {
      type: 'roll',
      seat,
      dice: rolled,
      movableTokens: [],
      forfeited: true,
      passed: true,
      nextTurn: opp,
    };
    const nextState = {
      ...state,
      turnSeat: opp,
      phase: 'roll',
      dice: null,
      lastDice: rolled,
      movableTokens: [],
      consecutiveSixes: 0,
      lastEvent,
      moveCount: (state.moveCount || 0) + 1,
    };
    return { state: nextState, event: lastEvent };
  }

  const nextSixes = rolled === 6 ? prevSixes + 1 : 0;
  const movableTokens = getMovableTokens(state.tokens[seat], rolled);

  // No legal moves -> pass turn cleanly
  if (movableTokens.length === 0) {
    const lastEvent = {
      type: 'roll',
      seat,
      dice: rolled,
      movableTokens: [],
      forfeited: false,
      passed: true,
      nextTurn: opp,
    };
    const nextState = {
      ...state,
      turnSeat: opp,
      phase: 'roll',
      dice: null,
      lastDice: rolled,
      movableTokens: [],
      consecutiveSixes: 0,
      lastEvent,
      moveCount: (state.moveCount || 0) + 1,
    };
    return { state: nextState, event: lastEvent };
  }

  const lastEvent = {
    type: 'roll',
    seat,
    dice: rolled,
    movableTokens,
    forfeited: false,
    passed: false,
    nextTurn: seat,
  };
  const nextState = {
    ...state,
    turnSeat: seat,
    phase: 'move',
    dice: rolled,
    lastDice: rolled,
    movableTokens,
    consecutiveSixes: nextSixes,
    lastEvent,
    moveCount: (state.moveCount || 0) + 1,
  };

  return { state: nextState, event: lastEvent };
}

function handleMove({ state, seat, payload, players }) {
  if (state.phase !== 'move') {
    return { error: 'Roll the dice first.' };
  }

  const tokenIdx = payload?.tokenIdx;
  const dice = state.dice;

  if (!Number.isInteger(tokenIdx) || tokenIdx < 0 || tokenIdx >= state.tokens[seat].length) {
    return { error: 'Invalid token selected.' };
  }
  if (!Number.isInteger(dice) || dice < 1 || dice > 6) {
    return { error: 'Roll the dice first.' };
  }

  const movableTokens = getMovableTokens(state.tokens[seat], dice);
  if (!movableTokens.includes(tokenIdx)) {
    return { error: 'That token cannot move with the current roll.' };
  }

  const tokens = [
    [...state.tokens[0]],
    [...state.tokens[1]],
  ];

  const fromPos = tokens[seat][tokenIdx];
  const toPos = fromPos === -1 ? 0 : fromPos + dice;
  tokens[seat][tokenIdx] = toPos;

  const opp = seat === 0 ? 1 : 0;
  const globalIdx = getGlobalIndex(seat, toPos);
  const captured = [];

  if (globalIdx !== null && !SAFE_SET.has(globalIdx)) {
    for (let i = 0; i < tokens[opp].length; i += 1) {
      const oppPos = tokens[opp][i];
      if (oppPos >= 0 && oppPos < HOME_STRETCH_START && getGlobalIndex(opp, oppPos) === globalIdx) {
        tokens[opp][i] = -1;
        captured.push({ seat: opp, tokenIdx: i, globalIdx });
      }
    }
  }

  const reachedHome = toPos === HOME_POS;
  const exitedYard = fromPos === -1 && toPos === 0;
  const won = tokens[seat].every((p) => p === HOME_POS);

  if (won) {
    const winnerName = getPlayerName(players, seat);
    const totalTokens = tokens[seat].length;
    const summary = `${winnerName} brought all ${totalTokens} tokens home!`;
    const lastEvent = {
      type: 'move',
      seat,
      tokenIdx,
      fromPos,
      toPos,
      dice,
      globalIdx,
      exitedYard,
      captured,
      reachedHome: true,
      bonusTurn: false,
      bonusReason: null,
      finished: true,
    };
    const nextState = {
      ...state,
      tokens,
      turnSeat: null,
      phase: 'roll',
      dice: null,
      lastDice: dice,
      movableTokens: [],
      consecutiveSixes: 0,
      status: 'finished',
      winnerSeat: seat,
      isTie: false,
      lastEvent,
      moveCount: (state.moveCount || 0) + 1,
    };
    return {
      state: nextState,
      finished: true,
      result: {
        winnerSeat: seat,
        isTie: false,
        summary,
        finishReason: 'all_home',
      },
      event: lastEvent,
    };
  }

  const bonusReason = captured.length > 0
    ? 'capture'
    : reachedHome
      ? 'home'
      : dice === 6
        ? 'six'
        : null;
  const bonusTurn = bonusReason !== null;
  const nextTurn = bonusTurn ? seat : opp;
  const nextSixes = bonusTurn ? (state.consecutiveSixes || 0) : 0;

  const lastEvent = {
    type: 'move',
    seat,
    tokenIdx,
    fromPos,
    toPos,
    dice,
    globalIdx,
    exitedYard,
    captured,
    reachedHome,
    bonusTurn,
    bonusReason,
    nextTurn,
    finished: false,
  };

  const nextState = {
    ...state,
    tokens,
    turnSeat: nextTurn,
    phase: 'roll',
    dice: null,
    lastDice: dice,
    movableTokens: [],
    consecutiveSixes: nextSixes,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    lastEvent,
    moveCount: (state.moveCount || 0) + 1,
  };

  return { state: nextState, event: lastEvent };
}

function handleAction({ state, seat, action, payload, players } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'Game is already over.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player seat.' };
  }
  if (state.turnSeat !== seat) {
    return { error: 'Not your turn.' };
  }

  if (action === 'roll') {
    return handleRoll({ state, seat });
  }
  if (action === 'move') {
    return handleMove({ state, seat, payload, players });
  }
  return { error: 'Unknown action.' };
}

function serializeForPlayer(state) {
  return state;
}

module.exports = {
  id: 'ludo',
  meta: {
    id: 'ludo',
    name: 'Ludo',
    tagline: 'Roll dice, race home & bump your partner’s tokens',
    description: 'Classic 2-player Ludo on opposite corners with Quick 2-token and Classic 4-token modes.',
    icon: '🎲',
    accent: 'coral',
    category: ['Board', 'Classic'],
    duration: '6–15 min',
    players: '2 Players',
    supportsUndo: false,
    supportsTimer: true,
    order: 13,
  },
  defaultSettings: { tokensPerPlayer: DEFAULT_TOKENS_PER_PLAYER },
  settingSchema: [
    {
      key: 'tokensPerPlayer',
      label: 'Tokens',
      options: [
        { value: 2, label: '2 (Quick)' },
        { value: 4, label: '4 (Classic)' },
      ],
    },
  ],
  SAFE_SQUARES,
  GLOBAL_PATH_COORDS,
  HOME_STRETCH_COORDS,
  START_OFFSETS,
  RING_SIZE,
  HOME_STRETCH_START,
  HOME_POS,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  getGlobalIndex,
  getMovableTokens,
};
