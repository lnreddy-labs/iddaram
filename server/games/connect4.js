'use strict';

const ROWS = 6;
const COLS = 7;

const DIRECTIONS = [
  [0, 1],  // horizontal
  [1, 0],  // vertical
  [1, 1],  // diagonal down-right
  [1, -1], // diagonal down-left
];

function createEmptyBoard() {
  return Array.from({ length: ROWS }, () => Array(COLS).fill(null));
}

function cloneBoard(board) {
  return board.map((row) => row.slice());
}

function getPlayerName(players, seat) {
  const player = Array.isArray(players) ? players.find((p) => p.seat === seat) : null;
  return player?.name || `Player ${seat + 1}`;
}

function isValidCol(col) {
  return Number.isInteger(col) && col >= 0 && col < COLS;
}

function findLowestEmptyRow(board, col) {
  for (let r = ROWS - 1; r >= 0; r -= 1) {
    if (board[r][col] === null) return r;
  }
  return -1;
}

function isBoardFull(board) {
  for (let c = 0; c < COLS; c += 1) {
    if (board[0][c] === null) return false;
  }
  return true;
}

function findWinningCells(board, seat) {
  const seen = new Set();
  const winCells = [];

  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      if (board[r][c] !== seat) continue;
      for (const [dr, dc] of DIRECTIONS) {
        const line = [[r, c]];
        for (let k = 1; k < 4; k += 1) {
          const nr = r + dr * k;
          const nc = c + dc * k;
          if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS || board[nr][nc] !== seat) {
            break;
          }
          line.push([nr, nc]);
        }
        if (line.length === 4) {
          for (const [lr, lc] of line) {
            const key = `${lr},${lc}`;
            if (!seen.has(key)) {
              seen.add(key);
              winCells.push([lr, lc]);
            }
          }
        }
      }
    }
  }

  return winCells.length > 0 ? winCells : null;
}

function validateSettings(raw) {
  const mode = raw && raw.mode === 'popout' ? 'popout' : 'classic';
  return { mode };
}

function initState({ settings, starterSeat } = {}) {
  const normalized = validateSettings(settings);
  const start = starterSeat === 1 ? 1 : 0;
  return {
    board: createEmptyBoard(),
    mode: normalized.mode,
    turnSeat: start,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    winCells: null,
    lastMove: null,
  };
}

function finishWithWinner(next, winnerSeat, winCells, players, summaryText, finishReason, event) {
  const winnerName = getPlayerName(players, winnerSeat);
  const summary = summaryText || `${winnerName} connected four!`;
  next.status = 'finished';
  next.turnSeat = null;
  next.winnerSeat = winnerSeat;
  next.isTie = false;
  next.winCells = winCells;
  next.summary = summary;
  next.finishReason = finishReason;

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

  const col = payload && typeof payload.col === 'number' ? payload.col : Number(payload?.col);
  if (!isValidCol(col)) {
    return { error: 'Choose a valid column (0–6).' };
  }

  const opponent = seat === 0 ? 1 : 0;

  if (action === 'drop') {
    const row = findLowestEmptyRow(state.board, col);
    if (row === -1) {
      return { error: 'That column is full!' };
    }

    const board = cloneBoard(state.board);
    board[row][col] = seat;
    const lastMove = { type: 'drop', row, col, seat };
    const next = {
      ...state,
      board,
      lastMove,
      winCells: null,
    };

    const event = { type: 'drop', row, col, seat };
    const winCells = findWinningCells(board, seat);
    if (winCells) {
      return finishWithWinner(
        next,
        seat,
        winCells,
        players,
        `${getPlayerName(players, seat)} connected four!`,
        'connect4',
        event
      );
    }

    if (isBoardFull(board)) {
      const summary = "The board is full — it's a tie!";
      next.status = 'finished';
      next.turnSeat = null;
      next.winnerSeat = null;
      next.isTie = true;
      next.summary = summary;
      next.finishReason = 'draw';
      return {
        state: next,
        finished: true,
        result: {
          winnerSeat: null,
          isTie: true,
          summary,
          finishReason: 'draw',
        },
        event,
      };
    }

    next.turnSeat = opponent;
    return { state: next, finished: false, event };
  }

  if (action === 'pop') {
    if (state.mode !== 'popout') {
      return { error: 'PopOut is only enabled in PopOut Twist mode.' };
    }
    const bottomDisc = state.board[ROWS - 1][col];
    if (bottomDisc === null) {
      return { error: 'That column has no disc to pop.' };
    }
    if (bottomDisc !== seat) {
      return { error: 'You can only pop your own bottom disc.' };
    }

    const board = cloneBoard(state.board);
    for (let r = ROWS - 1; r > 0; r -= 1) {
      board[r][col] = board[r - 1][col];
    }
    board[0][col] = null;

    const lastMove = { type: 'pop', row: ROWS - 1, col, seat };
    const next = {
      ...state,
      board,
      lastMove,
      winCells: null,
    };
    const event = { type: 'pop', col, seat };

    // Per classic PopOut rules, if both complete 4 simultaneously, the active player wins.
    const callerWin = findWinningCells(board, seat);
    if (callerWin) {
      return finishWithWinner(
        next,
        seat,
        callerWin,
        players,
        `${getPlayerName(players, seat)} popped into four in a row!`,
        'popout',
        event
      );
    }

    const opponentWin = findWinningCells(board, opponent);
    if (opponentWin) {
      return finishWithWinner(
        next,
        opponent,
        opponentWin,
        players,
        `${getPlayerName(players, opponent)} connected four after a pop!`,
        'popout',
        event
      );
    }

    next.turnSeat = opponent;
    return { state: next, finished: false, event };
  }

  return { error: 'Unknown Connect Four action.' };
}

function serializeForPlayer(state) {
  return state;
}

module.exports = {
  id: 'connect4',
  meta: {
    id: 'connect4',
    name: 'Connect Four',
    tagline: 'Drop discs & connect four in a row',
    description: 'Classic 7×6 disc-dropping duel with optional PopOut twist.',
    icon: '🔴',
    accent: 'coral',
    category: ['Strategy', 'Quick', 'Classic'],
    duration: '2–5 min',
    players: '2 Players',
    supportsUndo: true,
    supportsTimer: true,
    order: 3,
  },
  defaultSettings: { mode: 'classic' },
  settingSchema: [
    {
      key: 'mode',
      label: 'Mode',
      options: [
        { value: 'classic', label: 'Classic' },
        { value: 'popout', label: 'PopOut Twist' },
      ],
    },
  ],
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
};
