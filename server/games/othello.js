'use strict';

const SIZE = 8;
const CELL_COUNT = SIZE * SIZE;

const DIRECTIONS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

function rcToIndex(r, c) {
  return r * SIZE + c;
}

function indexToRC(index) {
  return [Math.floor(index / SIZE), index % SIZE];
}

function getPlayerName(players, seat) {
  const player = Array.isArray(players) ? players.find((p) => p.seat === seat) : null;
  return player?.name || `Player ${seat + 1}`;
}

function getFlips(board, index, seat) {
  if (!Number.isInteger(index) || index < 0 || index >= CELL_COUNT) return [];
  if (board[index] !== null) return [];

  const opponent = seat === 0 ? 1 : 0;
  const [row, col] = indexToRC(index);
  const flipped = [];

  for (const [dr, dc] of DIRECTIONS) {
    let r = row + dr;
    let c = col + dc;
    const line = [];

    while (r >= 0 && r < SIZE && c >= 0 && c < SIZE) {
      const idx = rcToIndex(r, c);
      const cell = board[idx];
      if (cell === opponent) {
        line.push(idx);
      } else if (cell === seat) {
        if (line.length > 0) {
          for (const fIdx of line) flipped.push(fIdx);
        }
        break;
      } else {
        break;
      }
      r += dr;
      c += dc;
    }
  }

  return flipped;
}

function getValidMoves(board, seat) {
  const moves = [];
  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (board[i] === null && getFlips(board, i, seat).length > 0) {
      moves.push(i);
    }
  }
  return moves;
}

function countDiscs(board) {
  const counts = [0, 0];
  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (board[i] === 0) counts[0] += 1;
    else if (board[i] === 1) counts[1] += 1;
  }
  return counts;
}

function createInitialBoard(starterSeat) {
  const board = Array(CELL_COUNT).fill(null);
  const other = starterSeat === 0 ? 1 : 0;
  // Standard Othello center 4 discs: d4=white(other), e4=black(starter), d5=black(starter), e5=white(other)
  board[rcToIndex(3, 3)] = other;
  board[rcToIndex(3, 4)] = starterSeat;
  board[rcToIndex(4, 3)] = starterSeat;
  board[rcToIndex(4, 4)] = other;
  return board;
}

function validateSettings(raw) {
  const showHints = !(raw && (raw.showHints === false || raw.showHints === 'false'));
  return { showHints };
}

function initState({ settings, starterSeat } = {}) {
  const normalized = validateSettings(settings);
  const start = starterSeat === 1 ? 1 : 0;
  const board = createInitialBoard(start);
  return {
    board,
    showHints: normalized.showHints,
    blackSeat: start,
    counts: countDiscs(board),
    validMoves: getValidMoves(board, start),
    lastMove: null,
    lastFlipped: [],
    lastPassedSeat: null,
    turnSeat: start,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
  };
}

function finishGame(next, players, finishReason, event) {
  const [c0, c1] = next.counts;
  next.status = 'finished';
  next.turnSeat = null;
  next.validMoves = [];
  next.lastPassedSeat = null;
  next.finishReason = finishReason;

  if (c0 === c1) {
    const summary = `It's a tie — ${c0}–${c1}!`;
    next.winnerSeat = null;
    next.isTie = true;
    next.summary = summary;
    return {
      state: next,
      finished: true,
      result: {
        winnerSeat: null,
        isTie: true,
        summary,
        finishReason,
      },
      event,
    };
  }

  const winnerSeat = c0 > c1 ? 0 : 1;
  const loserSeat = winnerSeat === 0 ? 1 : 0;
  const winnerName = getPlayerName(players, winnerSeat);
  const reasonSuffix = finishReason === 'double-pass' ? ' (no moves left)' : '';
  const summary = `${winnerName} wins ${next.counts[winnerSeat]}–${next.counts[loserSeat]}${reasonSuffix}!`;

  next.winnerSeat = winnerSeat;
  next.isTie = false;
  next.summary = summary;

  return {
    state: next,
    finished: true,
    result: {
      winnerSeat,
      isTie: false,
      summary,
      finishReason,
    },
    event,
  };
}

function handleAction({ state, seat, action, payload, players } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'Game is already over.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player seat.' };
  }
  if (state.turnSeat !== seat) {
    return { error: 'Wait for your turn.' };
  }
  if (action !== 'place') {
    return { error: 'Unknown Othello action.' };
  }

  const rawIndex = payload?.index;
  const index = typeof rawIndex === 'number' ? rawIndex : NaN;
  if (!Number.isInteger(index) || index < 0 || index >= CELL_COUNT) {
    return { error: 'Choose a valid square on the 8×8 board.' };
  }
  if (state.board[index] !== null) {
    return { error: 'That square is already occupied.' };
  }

  const flipped = getFlips(state.board, index, seat);
  if (flipped.length === 0) {
    return { error: 'Invalid move — you must outflank at least one disc.' };
  }

  const board = state.board.slice();
  board[index] = seat;
  for (const fi of flipped) {
    board[fi] = seat;
  }

  const counts = countDiscs(board);
  const opponent = seat === 0 ? 1 : 0;
  const isFull = counts[0] + counts[1] >= CELL_COUNT;

  const next = {
    ...state,
    board,
    counts,
    lastMove: { index, seat, flippedCount: flipped.length },
    lastFlipped: flipped,
  };

  if (isFull) {
    return finishGame(next, players, 'full-board', {
      type: 'place',
      index,
      seat,
      flipped,
      passedSeat: null,
    });
  }

  const opponentMoves = getValidMoves(board, opponent);
  if (opponentMoves.length > 0) {
    next.turnSeat = opponent;
    next.validMoves = opponentMoves;
    next.lastPassedSeat = null;
    return {
      state: next,
      finished: false,
      event: {
        type: 'place',
        index,
        seat,
        flipped,
        passedSeat: null,
      },
    };
  }

  // Opponent has no valid moves — check if current player can continue (auto-pass)
  const selfMoves = getValidMoves(board, seat);
  if (selfMoves.length > 0) {
    next.turnSeat = seat;
    next.validMoves = selfMoves;
    next.lastPassedSeat = opponent;
    return {
      state: next,
      finished: false,
      event: {
        type: 'place',
        index,
        seat,
        flipped,
        passedSeat: opponent,
      },
    };
  }

  // Neither player has a legal move — game ends early
  return finishGame(next, players, 'double-pass', {
    type: 'place',
    index,
    seat,
    flipped,
    passedSeat: null,
  });
}

function serializeForPlayer(state) {
  return state;
}

module.exports = {
  id: 'othello',
  meta: {
    id: 'othello',
    name: 'Othello',
    tagline: 'Outflank & flip rows of your partner’s discs',
    description: 'Tactile 8×8 Reversi with valid-move hints, auto-pass, and dramatic flip animations.',
    icon: '⚫',
    accent: 'teal',
    category: ['Board', 'Strategy', 'Classic'],
    duration: '5–10 min',
    players: '2 Players',
    supportsUndo: true,
    supportsTimer: true,
    order: 11,
  },
  defaultSettings: { showHints: true },
  settingSchema: [
    {
      key: 'showHints',
      label: 'Hints',
      options: [
        { value: true, label: 'Show Valid Moves' },
        { value: false, label: 'No Hints' },
      ],
    },
  ],
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
};
