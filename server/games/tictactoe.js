'use strict';

const WIN_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

const VALID_MODES = ['classic', 'ultimate'];

const meta = {
  id: 'tictactoe',
  name: 'Tic-Tac-Toe',
  tagline: 'Classic 3×3 or strategic Ultimate 9-board',
  description: 'Quick classic rounds or the mind-bending Ultimate 9×9 meta-board.',
  icon: '❌',
  accent: 'teal',
  category: ['Quick', 'Classic', 'Strategy'],
  duration: '1–5 min',
  players: '2 Players',
  supportsUndo: true,
  supportsTimer: true,
  order: 2,
};

const defaultSettings = { mode: 'classic' };

const settingSchema = [
  {
    key: 'mode',
    label: 'Mode',
    options: [
      { value: 'classic', label: 'Classic 3×3' },
      { value: 'ultimate', label: 'Ultimate 9-Board' },
    ],
  },
];

function validateSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const mode = VALID_MODES.includes(src.mode) ? src.mode : defaultSettings.mode;
  return { mode };
}

function isValidIndex(value) {
  return Number.isInteger(value) && value >= 0 && value <= 8;
}

function findWinLine(cells) {
  for (const line of WIN_LINES) {
    const [a, b, c] = line;
    const owner = cells[a];
    if ((owner === 0 || owner === 1) && owner === cells[b] && owner === cells[c]) {
      return [...line];
    }
  }
  return null;
}

function getMarkForSeat(seat, starterSeat) {
  return seat === starterSeat ? 'X' : 'O';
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

  if (normalized.mode === 'ultimate') {
    return {
      mode: 'ultimate',
      boards: Array.from({ length: 9 }, () => Array(9).fill(null)),
      macroBoard: Array(9).fill(null),
      subWinLines: Array(9).fill(null),
      activeSubBoard: null,
      macroWinLine: null,
      starterSeat: starter,
      turnSeat: starter,
      status: 'playing',
      winnerSeat: null,
      isTie: false,
      lastMove: null,
    };
  }

  return {
    mode: 'classic',
    board: Array(9).fill(null),
    winLine: null,
    starterSeat: starter,
    turnSeat: starter,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    lastMove: null,
  };
}

function handleClassicMove(state, seat, payload, players) {
  const cell = payload?.cell;
  if (!isValidIndex(cell)) {
    return { error: 'Choose a valid cell (0–8).' };
  }
  if (state.board[cell] !== null) {
    return { error: 'That square is already taken.' };
  }

  const board = state.board.slice();
  board[cell] = seat;
  const mark = getMarkForSeat(seat, state.starterSeat);
  const winLine = findWinLine(board);
  const lastMove = { seat, mark, cell };

  if (winLine) {
    const winnerName = getPlayerName(players, seat);
    const nextState = {
      ...state,
      board,
      winLine,
      turnSeat: null,
      status: 'finished',
      winnerSeat: seat,
      isTie: false,
      lastMove,
    };
    return {
      state: nextState,
      event: { type: 'move', mode: 'classic', seat, mark, cell, winLine },
      finished: true,
      result: {
        winnerSeat: seat,
        isTie: false,
        summary: `${winnerName} lined up three ${mark}s!`,
      },
    };
  }

  const isFull = board.every((v) => v !== null);
  if (isFull) {
    const nextState = {
      ...state,
      board,
      winLine: null,
      turnSeat: null,
      status: 'finished',
      winnerSeat: null,
      isTie: true,
      lastMove,
    };
    return {
      state: nextState,
      event: { type: 'move', mode: 'classic', seat, mark, cell },
      finished: true,
      result: {
        winnerSeat: null,
        isTie: true,
        summary: 'Classic stalemate — every square filled!',
      },
    };
  }

  const nextState = {
    ...state,
    board,
    winLine: null,
    turnSeat: seat === 0 ? 1 : 0,
    lastMove,
  };
  return {
    state: nextState,
    event: { type: 'move', mode: 'classic', seat, mark, cell },
  };
}

function handleUltimateMove(state, seat, payload, players) {
  const boardIdx = payload?.board;
  const cell = payload?.cell;

  if (!isValidIndex(boardIdx) || !isValidIndex(cell)) {
    return { error: 'Choose a valid sub-board and cell (0–8).' };
  }

  // Determine whether the activeSubBoard constraint is in effect.
  const forcedBoard =
    isValidIndex(state.activeSubBoard) && state.macroBoard[state.activeSubBoard] === null
      ? state.activeSubBoard
      : null;

  if (forcedBoard !== null && boardIdx !== forcedBoard) {
    return { error: `Play inside the highlighted board (#${forcedBoard + 1}).` };
  }

  if (state.macroBoard[boardIdx] !== null) {
    return { error: 'That sub-board is already decided.' };
  }

  if (state.boards[boardIdx][cell] !== null) {
    return { error: 'That square is already taken.' };
  }

  const boards = state.boards.map((sub, i) => (i === boardIdx ? sub.slice() : sub));
  boards[boardIdx][cell] = seat;

  const macroBoard = state.macroBoard.slice();
  const subWinLines = Array.isArray(state.subWinLines)
    ? state.subWinLines.slice()
    : Array(9).fill(null);

  const mark = getMarkForSeat(seat, state.starterSeat);
  const subWinLine = findWinLine(boards[boardIdx]);
  let subBoardWon = false;
  let subBoardTied = false;

  if (subWinLine) {
    macroBoard[boardIdx] = seat;
    subWinLines[boardIdx] = subWinLine;
    subBoardWon = true;
  } else if (boards[boardIdx].every((v) => v !== null)) {
    macroBoard[boardIdx] = 'tie';
    subBoardTied = true;
  }

  const lastMove = {
    seat,
    mark,
    board: boardIdx,
    cell,
    subBoardWon,
    subBoardTied,
  };

  const macroWinLine = findWinLine(macroBoard);
  if (macroWinLine) {
    const winnerName = getPlayerName(players, seat);
    const nextState = {
      ...state,
      boards,
      macroBoard,
      subWinLines,
      activeSubBoard: null,
      macroWinLine,
      turnSeat: null,
      status: 'finished',
      winnerSeat: seat,
      isTie: false,
      lastMove,
    };
    return {
      state: nextState,
      event: {
        type: 'move',
        mode: 'ultimate',
        seat,
        mark,
        board: boardIdx,
        cell,
        subBoardWon,
        subBoardTied,
        subWinLine,
        macroWinLine,
      },
      finished: true,
      result: {
        winnerSeat: seat,
        isTie: false,
        summary: `${winnerName} conquered three boards in a row with ${mark}!`,
      },
    };
  }

  const allResolved = macroBoard.every((v) => v !== null);
  if (allResolved) {
    const nextState = {
      ...state,
      boards,
      macroBoard,
      subWinLines,
      activeSubBoard: null,
      macroWinLine: null,
      turnSeat: null,
      status: 'finished',
      winnerSeat: null,
      isTie: true,
      lastMove,
    };
    return {
      state: nextState,
      event: {
        type: 'move',
        mode: 'ultimate',
        seat,
        mark,
        board: boardIdx,
        cell,
        subBoardWon,
        subBoardTied,
        subWinLine,
      },
      finished: true,
      result: {
        winnerSeat: null,
        isTie: true,
        summary: 'All nine boards decided — a hard-fought draw!',
      },
    };
  }

  const nextActiveSubBoard = macroBoard[cell] === null ? cell : null;
  const nextState = {
    ...state,
    boards,
    macroBoard,
    subWinLines,
    activeSubBoard: nextActiveSubBoard,
    macroWinLine: null,
    turnSeat: seat === 0 ? 1 : 0,
    lastMove,
  };

  return {
    state: nextState,
    event: {
      type: 'move',
      mode: 'ultimate',
      seat,
      mark,
      board: boardIdx,
      cell,
      subBoardWon,
      subBoardTied,
      subWinLine,
      activeSubBoard: nextActiveSubBoard,
    },
  };
}

function handleAction({ state, seat, action, payload, players } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'This round is already over.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player.' };
  }
  if (seat !== state.turnSeat) {
    return { error: "It's not your turn yet!" };
  }
  if (action !== 'move') {
    return { error: 'Unsupported action.' };
  }

  if (state.mode === 'ultimate') {
    return handleUltimateMove(state, seat, payload, players);
  }
  return handleClassicMove(state, seat, payload, players);
}

function serializeForPlayer(state) {
  return state;
}

module.exports = {
  id: 'tictactoe',
  meta,
  defaultSettings,
  settingSchema,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  WIN_LINES,
};
