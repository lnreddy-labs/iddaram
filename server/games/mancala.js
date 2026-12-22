'use strict';

const VALID_SEEDS = [3, 4];
const DEFAULT_SEEDS = 4;

const STORE_0 = 6;
const STORE_1 = 13;
const TOTAL_PITS = 14;

function normalizeSeeds(raw) {
  const n = Number(raw);
  return VALID_SEEDS.includes(n) ? n : DEFAULT_SEEDS;
}

function validateSettings(raw) {
  return {
    seedsPerPit: normalizeSeeds(raw?.seedsPerPit),
  };
}

function ownStoreFor(seat) {
  return seat === 0 ? STORE_0 : STORE_1;
}

function oppStoreFor(seat) {
  return seat === 0 ? STORE_1 : STORE_0;
}

function isOwnPit(seat, pit) {
  if (seat === 0) return pit >= 0 && pit <= 5;
  return pit >= 7 && pit <= 12;
}

function oppositePitOf(pit) {
  return 12 - pit;
}

function sideSum(pits, seat) {
  const start = seat === 0 ? 0 : 7;
  let total = 0;
  for (let i = start; i < start + 6; i += 1) {
    total += pits[i];
  }
  return total;
}

function initState({ settings, starterSeat } = {}) {
  const { seedsPerPit } = validateSettings(settings);
  const pits = Array(TOTAL_PITS).fill(seedsPerPit);
  pits[STORE_0] = 0;
  pits[STORE_1] = 0;
  const starter = starterSeat === 1 ? 1 : 0;

  return {
    seedsPerPit,
    pits,
    scores: [0, 0],
    turnSeat: starter,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    lastMove: null,
  };
}

function handleAction({ state, seat, action, payload, players } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'Game is already over.' };
  }
  if (action !== 'sow') {
    return { error: 'Unknown action.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player seat.' };
  }
  if (state.turnSeat !== seat) {
    return { error: 'Not your turn.' };
  }

  const pit = payload?.pit;
  if (!Number.isInteger(pit) || pit < 0 || pit > 12 || pit === STORE_0) {
    return { error: 'Choose a valid pit.' };
  }
  if (!isOwnPit(seat, pit)) {
    return { error: 'You can only sow from your own pits.' };
  }
  if (!Array.isArray(state.pits) || state.pits.length !== TOTAL_PITS) {
    return { error: 'Invalid board state.' };
  }

  const startingSeeds = state.pits[pit];
  if (startingSeeds <= 0) {
    return { error: 'That pit is empty.' };
  }

  const pits = [...state.pits];
  let seeds = pits[pit];
  pits[pit] = 0;

  const ownStore = ownStoreFor(seat);
  const oppStore = oppStoreFor(seat);
  const sownPath = [];
  let idx = pit;

  while (seeds > 0) {
    idx = (idx + 1) % TOTAL_PITS;
    if (idx === oppStore) continue;
    pits[idx] += 1;
    sownPath.push(idx);
    seeds -= 1;
  }

  const lastIndex = sownPath[sownPath.length - 1];
  let captured = null;

  // Capture rule: last seed lands in an empty pit on caller's side (now holds 1)
  // AND the opposite pit has > 0 seeds.
  if (isOwnPit(seat, lastIndex) && pits[lastIndex] === 1) {
    const oppPit = oppositePitOf(lastIndex);
    const oppSeeds = pits[oppPit];
    if (oppSeeds > 0) {
      const totalCaptured = 1 + oppSeeds;
      pits[ownStore] += totalCaptured;
      pits[lastIndex] = 0;
      pits[oppPit] = 0;
      captured = {
        fromPit: lastIndex,
        oppositePit: oppPit,
        intoStore: ownStore,
        oppositeSeeds: oppSeeds,
        count: totalCaptured,
      };
    }
  }

  const p0Remaining = sideSum(pits, 0);
  const p1Remaining = sideSum(pits, 1);
  let swept = null;

  if (p0Remaining === 0 || p1Remaining === 0) {
    if (p0Remaining > 0) {
      for (let i = 0; i <= 5; i += 1) pits[i] = 0;
      pits[STORE_0] += p0Remaining;
    }
    if (p1Remaining > 0) {
      for (let i = 7; i <= 12; i += 1) pits[i] = 0;
      pits[STORE_1] += p1Remaining;
    }
    if (p0Remaining > 0 || p1Remaining > 0) {
      swept = { seat0: p0Remaining, seat1: p1Remaining };
    }

    const scores = [pits[STORE_0], pits[STORE_1]];
    const isTie = scores[0] === scores[1];
    const winnerSeat = isTie ? null : scores[0] > scores[1] ? 0 : 1;
    const winnerName =
      winnerSeat !== null
        ? (Array.isArray(players) && players[winnerSeat]?.name) || `Player ${winnerSeat + 1}`
        : '';
    const summary = isTie
      ? `Tie game! ${scores[0]}–${scores[1]} seeds.`
      : `${winnerName} wins ${scores[winnerSeat]}–${scores[1 - winnerSeat]}!`;

    const lastMove = {
      seat,
      pit,
      seeds: startingSeeds,
      sownPath,
      lastIndex,
      extraTurn: false,
      captured,
      swept,
    };

    const nextState = {
      ...state,
      pits,
      scores,
      turnSeat: null,
      status: 'finished',
      winnerSeat,
      isTie,
      summary,
      finishReason: 'side_empty',
      lastMove,
    };

    return {
      state: nextState,
      finished: true,
      result: {
        winnerSeat,
        isTie,
        summary,
        finishReason: 'side_empty',
      },
      event: {
        type: 'sow',
        ...lastMove,
        finished: true,
      },
    };
  }

  const extraTurn = lastIndex === ownStore;
  const nextTurnSeat = extraTurn ? seat : (seat === 0 ? 1 : 0);
  const scores = [pits[STORE_0], pits[STORE_1]];

  const lastMove = {
    seat,
    pit,
    seeds: startingSeeds,
    sownPath,
    lastIndex,
    extraTurn,
    captured,
    swept: null,
  };

  const nextState = {
    ...state,
    pits,
    scores,
    turnSeat: nextTurnSeat,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    lastMove,
  };

  return {
    state: nextState,
    finished: false,
    event: {
      type: 'sow',
      ...lastMove,
      finished: false,
    },
  };
}

function serializeForPlayer(state) {
  return state;
}

module.exports = {
  id: 'mancala',
  meta: {
    id: 'mancala',
    name: 'Mancala',
    tagline: 'Sow seeds, capture pits & chain free turns',
    description: 'Warm wooden Kalah board with extra-turn landings and opposite-pit captures.',
    icon: '🪵',
    accent: 'gold',
    category: ['Board', 'Strategy', 'Classic'],
    duration: '4–8 min',
    players: '2 Players',
    supportsUndo: true,
    supportsTimer: true,
    order: 12,
  },
  defaultSettings: { seedsPerPit: DEFAULT_SEEDS },
  settingSchema: [
    {
      key: 'seedsPerPit',
      label: 'Seeds per Pit',
      options: [
        { value: 4, label: '4 (Classic)' },
        { value: 3, label: '3 (Quick)' },
      ],
    },
  ],
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
};
