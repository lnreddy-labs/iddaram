'use strict';

const crypto = require('crypto');

const LADDERS = Object.freeze({
  4: 14,
  9: 31,
  20: 38,
  28: 84,
  40: 59,
  51: 67,
  63: 81,
  71: 91,
});

const SNAKES = Object.freeze({
  17: 7,
  54: 34,
  62: 19,
  64: 60,
  87: 24,
  93: 73,
  95: 75,
  99: 78,
});

const MAX_HISTORY = 30;

const meta = {
  id: 'snakesladders',
  name: 'Snakes & Ladders',
  tagline: 'Climb the ladders, dodge the snakes & race to 100',
  description: 'Cozy illustrated 10×10 classic with smooth ladder climbs, playful snakes, and dice roll FX.',
  icon: '🐍',
  accent: 'sage',
  category: ['Board', 'Quick', 'Classic'],
  duration: '4–8 min',
  players: '2 Players',
  supportsUndo: false,
  supportsTimer: true,
  order: 14,
};

const defaultSettings = {
  exactFinish: true,
  extraOnSix: true,
};

const settingSchema = [
  {
    key: 'exactFinish',
    label: 'Exact 100',
    options: [
      { value: true, label: 'Exact Roll' },
      { value: false, label: 'Overshoot Wins' },
    ],
  },
  {
    key: 'extraOnSix',
    label: 'Roll 6',
    options: [
      { value: true, label: 'Bonus Roll' },
      { value: false, label: 'No Bonus' },
    ],
  },
];

function validateSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const exactFinish = typeof src.exactFinish === 'boolean'
    ? src.exactFinish
    : defaultSettings.exactFinish;
  const extraOnSix = typeof src.extraOnSix === 'boolean'
    ? src.extraOnSix
    : defaultSettings.extraOnSix;
  return { exactFinish, extraOnSix };
}

function getPlayerName(players, seat) {
  if (Array.isArray(players)) {
    const found = players.find((p) => p && p.seat === seat) || players[seat];
    if (found && found.name) return found.name;
  }
  return `Player ${seat + 1}`;
}

function initState({ settings, starterSeat = 0 } = {}) {
  const normalized = validateSettings(settings);
  const starter = starterSeat === 1 ? 1 : 0;

  return {
    positions: [0, 0],
    lastRoll: null,
    diceValue: null,
    turnSeat: starter,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    history: [],
    settings: normalized,
    ladders: { ...LADDERS },
    snakes: { ...SNAKES },
  };
}

function applyRoll(state, seat, dice, { players, settings } = {}) {
  const activeSettings = settings !== undefined && settings !== null
    ? validateSettings(settings)
    : validateSettings(state.settings);

  const positions = [
    Number.isInteger(state.positions?.[0]) ? state.positions[0] : 0,
    Number.isInteger(state.positions?.[1]) ? state.positions[1] : 0,
  ];

  const from = positions[seat];
  const rawTarget = from + dice;

  let mid = from;
  let to = from;
  let climbed = false;
  let bitten = false;
  let overshot = false;

  if (rawTarget > 100 && activeSettings.exactFinish) {
    overshot = true;
    mid = from;
    to = from;
  } else {
    mid = Math.min(100, rawTarget);
    to = mid;
    if (Object.prototype.hasOwnProperty.call(LADDERS, mid)) {
      to = LADDERS[mid];
      climbed = true;
    } else if (Object.prototype.hasOwnProperty.call(SNAKES, mid)) {
      to = SNAKES[mid];
      bitten = true;
    }
  }

  positions[seat] = to;

  const won = to === 100;
  const bonusRoll = !won && activeSettings.extraOnSix && dice === 6;

  const lastRoll = {
    seat,
    dice,
    from,
    mid,
    to,
    climbed,
    bitten,
    overshot,
    bonusRoll,
  };

  const history = [...(Array.isArray(state.history) ? state.history : []), lastRoll].slice(-MAX_HISTORY);

  if (won) {
    const winnerName = getPlayerName(players, seat);
    const nextState = {
      ...state,
      positions,
      lastRoll,
      diceValue: dice,
      turnSeat: null,
      status: 'finished',
      winnerSeat: seat,
      isTie: false,
      history,
      settings: activeSettings,
    };

    return {
      state: nextState,
      event: { type: 'roll', ...lastRoll },
      finished: true,
      result: {
        winnerSeat: seat,
        isTie: false,
        summary: `${winnerName} reached square 100 first!`,
      },
    };
  }

  const nextState = {
    ...state,
    positions,
    lastRoll,
    diceValue: dice,
    turnSeat: bonusRoll ? seat : (seat === 0 ? 1 : 0),
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    history,
    settings: activeSettings,
  };

  return {
    state: nextState,
    event: { type: 'roll', ...lastRoll },
    finished: false,
  };
}

function handleAction({ state, seat, action, players, settings } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'This round is already over.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player.' };
  }
  if (seat !== state.turnSeat) {
    return { error: "It's not your turn yet!" };
  }
  if (action !== 'roll') {
    return { error: 'Unsupported action.' };
  }

  const dice = crypto.randomInt(1, 7);
  return applyRoll(state, seat, dice, { players, settings });
}

function serializeForPlayer(state) {
  return state;
}

module.exports = {
  id: 'snakesladders',
  meta,
  defaultSettings,
  settingSchema,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  applyRoll,
  LADDERS,
  SNAKES,
};
