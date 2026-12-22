'use strict';

const crypto = require('crypto');

const ALLOWED_GRID_SIZES = [5, 9];

const RANGE_OPTIONS_BY_GRID = {
  5: [25, 50, 75, 99],
  9: [81, 99, 120, 150],
};

const TARGET_LINE_OPTIONS_BY_GRID = {
  5: [1, 3, 5],
  9: [1, 3, 5, 9],
};

const DEFAULT_SETTINGS = {
  gridSize: 5,
  maxNumber: 25,
  targetLines: 5,
};

const SETTING_SCHEMA = [
  {
    key: 'gridSize',
    label: 'Grid Size',
    options: [
      { value: 5, label: '5 × 5' },
      { value: 9, label: '9 × 9' },
    ],
  },
  {
    key: 'targetLines',
    label: 'Lines to Win',
    options: [
      { value: 1, label: '1 Line', grids: [5, 9] },
      { value: 3, label: '3 Lines', grids: [5, 9] },
      { value: 5, label: '5 (B-I-N-G-O)', grids: [5, 9] },
      { value: 9, label: '9 Lines', grids: [9] },
    ],
  },
  {
    key: 'maxNumber',
    label: 'Number Range',
    options: [
      { value: 25, label: '1–25 (Exact)', grids: [5] },
      { value: 50, label: '1–50', grids: [5] },
      { value: 75, label: '1–75', grids: [5] },
      { value: 81, label: '1–81 (Exact)', grids: [9] },
      { value: 99, label: '1–99', grids: [5, 9] },
      { value: 120, label: '1–120', grids: [9] },
      { value: 150, label: '1–150', grids: [9] },
    ],
  },
];

const META = {
  id: 'bingo',
  name: 'Duo Bingo',
  tagline: 'Call a number & watch both boards cross',
  description: 'Classic 5×5 or 9×9 grid Bingo with auto-cross on both boards and side-by-side reveal.',
  icon: '🎱',
  accent: 'coral',
  category: ['Classic', 'Quick'],
  duration: '3–6 min',
  players: '2 Players',
  supportsUndo: false,
  supportsTimer: true,
  order: 1,
};

function validateSettings(rawSettings) {
  const input = rawSettings && typeof rawSettings === 'object' ? rawSettings : {};
  const requestedGrid = Number(input.gridSize);
  const gridSize = ALLOWED_GRID_SIZES.includes(requestedGrid)
    ? requestedGrid
    : DEFAULT_SETTINGS.gridSize;

  const allowedRanges = RANGE_OPTIONS_BY_GRID[gridSize];
  const requestedMax = Number(input.maxNumber);
  let maxNumber;
  if (allowedRanges.includes(requestedMax)) {
    maxNumber = requestedMax;
  } else if (gridSize === 9 && (!Number.isFinite(requestedMax) || requestedMax < 81)) {
    maxNumber = 81;
  } else {
    maxNumber = allowedRanges[0];
  }

  const allowedTargets = TARGET_LINE_OPTIONS_BY_GRID[gridSize];
  const requestedTarget = Number(input.targetLines);
  let targetLines;
  if (allowedTargets.includes(requestedTarget)) {
    targetLines = requestedTarget;
  } else if (gridSize === 5 && Number.isFinite(requestedTarget) && requestedTarget > 5) {
    targetLines = 5;
  } else {
    targetLines = 5;
  }

  return { gridSize, maxNumber, targetLines };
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

/**
 * Generate a gridSize x gridSize board of unique numbers from 1..maxNumber.
 * Returned as a flat array of length gridSize * gridSize.
 */
function generateBoard(gridSize, maxNumber) {
  const cellCount = gridSize * gridSize;
  const effectiveMax = Math.max(cellCount, maxNumber);
  const pool = new Array(effectiveMax);
  for (let i = 0; i < effectiveMax; i += 1) {
    pool[i] = i + 1;
  }
  shuffleInPlace(pool);
  return pool.slice(0, cellCount);
}

/**
 * Compute all completed rows, columns, and main diagonals.
 * Returns array of line objects: { id, type, index, cells: [flatIdx, ...] }.
 */
function computeCompletedLines(board, crossedSet, gridSize) {
  const completed = [];

  // Rows
  for (let r = 0; r < gridSize; r += 1) {
    const cells = [];
    let full = true;
    for (let c = 0; c < gridSize; c += 1) {
      const idx = r * gridSize + c;
      cells.push(idx);
      if (!crossedSet.has(board[idx])) {
        full = false;
      }
    }
    if (full) {
      completed.push({ id: `row-${r}`, type: 'row', index: r, cells });
    }
  }

  // Columns
  for (let c = 0; c < gridSize; c += 1) {
    const cells = [];
    let full = true;
    for (let r = 0; r < gridSize; r += 1) {
      const idx = r * gridSize + c;
      cells.push(idx);
      if (!crossedSet.has(board[idx])) {
        full = false;
      }
    }
    if (full) {
      completed.push({ id: `col-${c}`, type: 'col', index: c, cells });
    }
  }

  // Main diagonal (top-left to bottom-right)
  {
    const cells = [];
    let full = true;
    for (let i = 0; i < gridSize; i += 1) {
      const idx = i * gridSize + i;
      cells.push(idx);
      if (!crossedSet.has(board[idx])) {
        full = false;
      }
    }
    if (full) {
      completed.push({ id: 'diag-main', type: 'diag', index: 0, cells });
    }
  }

  // Anti-diagonal (top-right to bottom-left)
  {
    const cells = [];
    let full = true;
    for (let i = 0; i < gridSize; i += 1) {
      const idx = i * gridSize + (gridSize - 1 - i);
      cells.push(idx);
      if (!crossedSet.has(board[idx])) {
        full = false;
      }
    }
    if (full) {
      completed.push({ id: 'diag-anti', type: 'diag', index: 1, cells });
    }
  }

  return completed;
}

function initState({ settings, starterSeat = 0, roundNumber = 1 } = {}) {
  const valid = validateSettings(settings);
  const { gridSize, maxNumber, targetLines } = valid;
  const p0Board = generateBoard(gridSize, maxNumber);
  const p1Board = generateBoard(gridSize, maxNumber);

  return {
    status: 'playing',
    starterSeat: starterSeat === 1 ? 1 : 0,
    turnSeat: starterSeat === 1 ? 1 : 0,
    winnerSeat: null,
    winnerSeats: [],
    isTie: false,
    summary: '',
    boards: [p0Board, p1Board],
    crossedNumbers: [[], []],
    completedLines: [[], []],
    calledNumbers: [],
    callHistory: [],
    lastCall: null,
    gridSize,
    maxNumber,
    targetLines,
    roundNumber,
  };
}

function handleAction({ state, seat, action, payload, players } = {}) {
  if (action !== 'call') {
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

  const callerBoard = state.boards[seat];
  const number = Number(payload?.number);
  if (!Number.isInteger(number) || number < 1 || number > state.maxNumber) {
    return { error: 'Invalid number selected.' };
  }
  if (!callerBoard.includes(number)) {
    return { error: 'Please pick an uncrossed number from your own grid.' };
  }
  if (state.calledNumbers.includes(number)) {
    return { error: `Number ${number} has already been called.` };
  }

  const nextCalled = [...state.calledNumbers, number];
  const prevCallHistory = Array.isArray(state.callHistory) ? state.callHistory : [];
  const nextCallHistory = [...prevCallHistory, { number, bySeat: seat }];
  const nextCrossed = [[...state.crossedNumbers[0]], [...state.crossedNumbers[1]]];
  const nextCompleted = [[...state.completedLines[0]], [...state.completedLines[1]]];

  const hits = {};
  const newLines = {};
  const winningSeats = [];

  for (let s = 0; s < 2; s += 1) {
    const board = state.boards[s];
    const prevLineCount = state.completedLines[s].length;
    const hasNumber = board.includes(number);
    hits[s] = hasNumber;

    if (hasNumber) {
      nextCrossed[s].push(number);
      const crossedSet = new Set(nextCrossed[s]);
      nextCompleted[s] = computeCompletedLines(board, crossedSet, state.gridSize);
    }

    newLines[s] = Math.max(0, nextCompleted[s].length - prevLineCount);

    if (nextCompleted[s].length >= state.targetLines) {
      winningSeats.push(s);
    }
  }

  const callerName = players?.[seat]?.name || `Player ${seat + 1}`;
  const lastCall = {
    number,
    bySeat: seat,
    byName: callerName,
    hits,
    newLines,
    timestamp: Date.now(),
  };

  const nextState = {
    ...state,
    crossedNumbers: nextCrossed,
    completedLines: nextCompleted,
    calledNumbers: nextCalled,
    callHistory: nextCallHistory,
    lastCall,
  };

  if (winningSeats.length > 0) {
    nextState.status = 'finished';
    nextState.turnSeat = null;
    nextState.winnerSeats = winningSeats;

    let winnerSeat = null;
    let isTie = false;
    let summary = '';

    if (winningSeats.length >= 2) {
      isTie = true;
      summary = `Double BINGO! Both hit ${state.targetLines} lines on #${number}!`;
    } else {
      winnerSeat = winningSeats[0];
      const winnerName = players?.[winnerSeat]?.name || `Player ${winnerSeat + 1}`;
      const lineCount = nextCompleted[winnerSeat].length;
      summary = `${winnerName} hit BINGO (${lineCount}/${state.targetLines} lines) on #${number}!`;
    }

    nextState.winnerSeat = winnerSeat;
    nextState.isTie = isTie;
    nextState.summary = summary;

    return {
      state: nextState,
      event: { type: 'call', lastCall },
      finished: true,
      result: { winnerSeat, isTie, summary },
    };
  }

  nextState.turnSeat = state.turnSeat === 0 ? 1 : 0;
  return {
    state: nextState,
    event: { type: 'call', lastCall },
    finished: false,
  };
}

function serializeForPlayer(state, seat) {
  const revealAll = state.status === 'finished';
  const totalCells = state.gridSize * state.gridSize;
  const partnerSeat = seat === 0 ? 1 : 0;

  const boards = [0, 1].map((s) => (s === seat || revealAll ? [...state.boards[s]] : null));
  const crossedNumbers = [0, 1].map((s) =>
    s === seat || revealAll ? [...state.crossedNumbers[s]] : null
  );

  const playerViews = [0, 1].map((s) => {
    const view = {
      seat: s,
      crossedCount: state.crossedNumbers[s].length,
      totalCells,
      completedLinesCount: state.completedLines[s].length,
      completedLines: state.completedLines[s].map((line) => ({
        ...line,
        cells: [...line.cells],
      })),
    };
    if (s === seat || revealAll) {
      view.board = [...state.boards[s]];
      view.crossedNumbers = [...state.crossedNumbers[s]];
    }
    return view;
  });

  return {
    status: state.status,
    starterSeat: state.starterSeat ?? 0,
    turnSeat: state.turnSeat,
    winnerSeat: state.winnerSeat,
    winnerSeats: [...(state.winnerSeats || [])],
    isTie: Boolean(state.isTie),
    summary: state.summary || '',
    gridSize: state.gridSize,
    maxNumber: state.maxNumber,
    targetLines: state.targetLines,
    roundNumber: state.roundNumber || 1,
    calledNumbers: [...state.calledNumbers],
    callHistory: Array.isArray(state.callHistory) ? state.callHistory.map((c) => ({ ...c })) : [],
    lastCall: state.lastCall ? { ...state.lastCall } : null,
    viewerSeat: seat,
    boards,
    crossedNumbers,
    completedLines: playerViews.map((p) => p.completedLines),
    board: [...state.boards[seat]],
    myCrossedNumbers: [...state.crossedNumbers[seat]],
    myCompletedLines: playerViews[seat].completedLines,
    partner: playerViews[partnerSeat],
    players: playerViews,
  };
}

module.exports = {
  id: 'bingo',
  meta: META,
  defaultSettings: DEFAULT_SETTINGS,
  settingSchema: SETTING_SCHEMA,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  ALLOWED_GRID_SIZES,
  RANGE_OPTIONS_BY_GRID,
  TARGET_LINE_OPTIONS_BY_GRID,
  generateBoard,
  computeCompletedLines,
};
