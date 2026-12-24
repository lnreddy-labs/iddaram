'use strict';

const crypto = require('node:crypto');

const VALID_TOKEN_COUNTS = [2, 4];
const DEFAULT_TOKENS_PER_PLAYER = 4;

const VALID_COLORS = ['red', 'blue', 'green', 'yellow', 'purple', 'pink'];
const DEFAULT_COLORS = ['red', 'yellow'];
const OPPOSITE_COLOR = {
  red: 'yellow',
  yellow: 'red',
  blue: 'green',
  green: 'blue',
  purple: 'yellow',
  pink: 'blue',
};

const RING_SIZE = 52;
const HOME_STRETCH_START = 51;
const HOME_POS = 56;
const START_OFFSETS = [0, 26]; // Seat 0: bottom-left yard, Seat 1: top-right yard
const SAFE_SQUARES = [0, 8, 13, 21, 26, 34, 39, 47];
const SAFE_SET = new Set(SAFE_SQUARES);

// 52-square clockwise ring in [row, col] on a 15x15 classic Ludo cross board.
// Seat 0 starts at index 0 -> [13, 6] (bottom arm, heading up).
// Seat 1 starts at index 26 -> [1, 8] (top arm, heading down).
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
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]], // Seat 0 -> bottom triangle
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],     // Seat 1 -> top triangle
];

function normalizeTokensPerPlayer(raw) {
  const n = Number(raw);
  return VALID_TOKEN_COUNTS.includes(n) ? n : DEFAULT_TOKENS_PER_PLAYER;
}

function normalizeColor(raw, fallback = DEFAULT_COLORS[0]) {
  const c = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return VALID_COLORS.includes(c) ? c : fallback;
}

function getColors(state) {
  if (Array.isArray(state?.colors) && state.colors.length === 2) {
    const c0 = normalizeColor(state.colors[0], DEFAULT_COLORS[0]);
    const c1Candidate = normalizeColor(state.colors[1], OPPOSITE_COLOR[c0]);
    const c1 = c1Candidate === c0 ? OPPOSITE_COLOR[c0] : c1Candidate;
    return [c0, c1];
  }
  return [...DEFAULT_COLORS];
}

function validateSettings(raw) {
  const starterColor = normalizeColor(raw?.starterColor, DEFAULT_COLORS[0]);
  return {
    tokensPerPlayer: normalizeTokensPerPlayer(raw?.tokensPerPlayer),
    starterColor,
  };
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
  const p0Color = normalizeColor(settings?.starterColor, DEFAULT_COLORS[0]);
  const p1Color = OPPOSITE_COLOR[p0Color] || DEFAULT_COLORS[1];

  return {
    tokensPerPlayer,
    colors: [p0Color, p1Color],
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

function applyTokenMove({
  state,
  seat,
  tokenIdx,
  dice,
  players,
  autoMoved = false,
  eventType = 'move',
}) {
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
    const summary = `${winnerName} brought all ${totalTokens} pawns home!`;
    const lastEvent = {
      type: eventType,
      seat,
      dice,
      tokenIdx,
      fromPos,
      toPos,
      globalIdx,
      exitedYard,
      captured,
      reachedHome: true,
      bonusTurn: false,
      bonusReason: null,
      autoMoved,
      movableTokens: autoMoved ? [tokenIdx] : [],
      forfeited: false,
      passed: false,
      nextTurn: null,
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
    type: eventType,
    seat,
    dice,
    tokenIdx,
    fromPos,
    toPos,
    globalIdx,
    exitedYard,
    captured,
    reachedHome,
    bonusTurn,
    bonusReason,
    autoMoved,
    movableTokens: autoMoved ? [tokenIdx] : [],
    forfeited: false,
    passed: false,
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

function handleRoll({ state, seat, players }) {
  if (state.phase !== 'roll') {
    return { error: 'Move a highlighted pawn first.' };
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
      autoMoved: false,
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
      autoMoved: false,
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

  // Only one legal pawn -> auto-move immediately (like Ludo King / Ludo Club!)
  if (movableTokens.length === 1) {
    const rolledState = {
      ...state,
      consecutiveSixes: nextSixes,
    };
    return applyTokenMove({
      state: rolledState,
      seat,
      tokenIdx: movableTokens[0],
      dice: rolled,
      players,
      autoMoved: true,
      eventType: 'roll',
    });
  }

  const lastEvent = {
    type: 'roll',
    seat,
    dice: rolled,
    movableTokens,
    autoMoved: false,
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
    return { error: 'Invalid pawn selected.' };
  }
  if (!Number.isInteger(dice) || dice < 1 || dice > 6) {
    return { error: 'Roll the dice first.' };
  }

  const movableTokens = getMovableTokens(state.tokens[seat], dice);
  if (!movableTokens.includes(tokenIdx)) {
    return { error: 'That pawn cannot move with the current roll.' };
  }

  return applyTokenMove({
    state,
    seat,
    tokenIdx,
    dice,
    players,
    autoMoved: false,
    eventType: 'move',
  });
}

function handleSetColor({ state, seat, payload }) {
  const color = typeof payload?.color === 'string' ? payload.color.trim().toLowerCase() : '';
  if (!VALID_COLORS.includes(color)) {
    return { error: 'Please pick a valid color.' };
  }

  const colors = getColors(state);
  const opp = seat === 0 ? 1 : 0;

  if (colors[seat] === color) {
    return { state, event: { type: 'color', seat, color } };
  }
  if (colors[opp] === color) {
    return { error: 'Your partner is already using that color!' };
  }

  colors[seat] = color;
  const nextState = {
    ...state,
    colors,
  };
  return {
    state: nextState,
    undoable: false,
    event: { type: 'color', seat, color },
  };
}

function handleAction({ state, seat, action, payload, players } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'Game is already over.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player seat.' };
  }

  // Players can change their color preference anytime during a match (with conflict enforcement)
  if (action === 'setColor') {
    return handleSetColor({ state, seat, payload });
  }

  if (state.turnSeat !== seat) {
    return { error: 'Not your turn.' };
  }

  if (action === 'roll') {
    return handleRoll({ state, seat, players });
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
    tagline: 'Roll the 3D die, race home & bump your partner’s pawns',
    description: 'Classic 2-player Ludo with custom pawn colors, auto-move, 3D dice, and Quick 2-pawn or Classic 4-pawn modes.',
    icon: '🎲',
    accent: 'coral',
    category: ['Board', 'Classic'],
    duration: '6–15 min',
    players: '2 Players',
    supportsUndo: false,
    supportsTimer: true,
    order: 13,
  },
  defaultSettings: {
    tokensPerPlayer: DEFAULT_TOKENS_PER_PLAYER,
    starterColor: DEFAULT_COLORS[0],
  },
  settingSchema: [
    {
      key: 'tokensPerPlayer',
      label: 'Pawns',
      options: [
        { value: 2, label: '2 (Quick)' },
        { value: 4, label: '4 (Classic)' },
      ],
    },
    {
      key: 'starterColor',
      label: 'Host Color',
      options: [
        { value: 'red', label: 'Ruby Red' },
        { value: 'blue', label: 'Royal Blue' },
        { value: 'green', label: 'Emerald' },
        { value: 'yellow', label: 'Solar Gold' },
        { value: 'purple', label: 'Amethyst' },
        { value: 'pink', label: 'Rose' },
      ],
    },
  ],
  VALID_COLORS,
  DEFAULT_COLORS,
  OPPOSITE_COLOR,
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
