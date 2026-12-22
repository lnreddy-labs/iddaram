'use strict';

const VALID_SIZES = [3, 4, 5, 6];
const DEFAULT_SIZE = 4;

function makeGrid(rows, cols, fillValue = null) {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => fillValue));
}

function normalizeSize(raw) {
  const n = Number(raw);
  return VALID_SIZES.includes(n) ? n : DEFAULT_SIZE;
}

function validateSettings(raw) {
  return { size: normalizeSize(raw?.size) };
}

function initState({ settings, starterSeat } = {}) {
  const size = normalizeSize(settings?.size);
  const starter = starterSeat === 1 ? 1 : 0;
  return {
    size,
    hLines: makeGrid(size + 1, size, null),
    vLines: makeGrid(size, size + 1, null),
    boxes: makeGrid(size, size, null),
    scores: [0, 0],
    turnSeat: starter,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    lastLine: null,
    lastClaimed: [],
  };
}

function isBoxComplete(hLines, vLines, row, col) {
  return (
    hLines[row][col] !== null &&
    hLines[row + 1][col] !== null &&
    vLines[row][col] !== null &&
    vLines[row][col + 1] !== null
  );
}

function getAdjacentBoxes(size, orientation, row, col) {
  const candidates = [];
  if (orientation === 'h') {
    if (row > 0) candidates.push({ row: row - 1, col });
    if (row < size) candidates.push({ row, col });
  } else {
    if (col > 0) candidates.push({ row, col: col - 1 });
    if (col < size) candidates.push({ row, col });
  }
  return candidates;
}

function handleAction({ state, seat, action, payload, players } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'Game is already over.' };
  }
  if (action !== 'line') {
    return { error: 'Unknown action.' };
  }
  if (state.turnSeat !== seat) {
    return { error: 'Not your turn.' };
  }

  const orientation = payload?.orientation;
  const row = payload?.row;
  const col = payload?.col;

  if (orientation !== 'h' && orientation !== 'v') {
    return { error: 'Invalid line orientation.' };
  }
  if (!Number.isInteger(row) || !Number.isInteger(col)) {
    return { error: 'Invalid line coordinates.' };
  }

  const size = state.size;
  if (orientation === 'h') {
    if (row < 0 || row > size || col < 0 || col >= size) {
      return { error: 'Line out of bounds.' };
    }
    if (state.hLines[row][col] !== null) {
      return { error: 'That line is already drawn.' };
    }
  } else {
    if (row < 0 || row >= size || col < 0 || col > size) {
      return { error: 'Line out of bounds.' };
    }
    if (state.vLines[row][col] !== null) {
      return { error: 'That line is already drawn.' };
    }
  }

  const hLines = state.hLines.map((r) => [...r]);
  const vLines = state.vLines.map((r) => [...r]);
  const boxes = state.boxes.map((r) => [...r]);
  const scores = [state.scores[0], state.scores[1]];

  if (orientation === 'h') {
    hLines[row][col] = seat;
  } else {
    vLines[row][col] = seat;
  }

  const claimed = [];
  for (const box of getAdjacentBoxes(size, orientation, row, col)) {
    if (boxes[box.row][box.col] === null && isBoxComplete(hLines, vLines, box.row, box.col)) {
      boxes[box.row][box.col] = seat;
      scores[seat] += 1;
      claimed.push({ row: box.row, col: box.col });
    }
  }

  const totalBoxes = size * size;
  const finished = scores[0] + scores[1] === totalBoxes;
  const lastLine = { orientation, row, col, seat };

  if (finished) {
    const isTie = scores[0] === scores[1];
    const winnerSeat = isTie ? null : scores[0] > scores[1] ? 0 : 1;
    const winnerName =
      winnerSeat !== null
        ? (Array.isArray(players) && players[winnerSeat]?.name) || `Player ${winnerSeat + 1}`
        : '';
    const summary = isTie
      ? `Tie game! ${scores[0]}–${scores[1]} boxes.`
      : `${winnerName} wins ${scores[winnerSeat]}–${scores[1 - winnerSeat]}!`;

    const nextState = {
      ...state,
      hLines,
      vLines,
      boxes,
      scores,
      turnSeat: null,
      status: 'finished',
      winnerSeat,
      isTie,
      lastLine,
      lastClaimed: claimed,
    };

    return {
      state: nextState,
      finished: true,
      result: {
        winnerSeat,
        isTie,
        summary,
        finishReason: 'board_full',
      },
      event: {
        type: 'line',
        seat,
        orientation,
        row,
        col,
        claimed,
        bonusTurn: false,
        finished: true,
      },
    };
  }

  const bonusTurn = claimed.length > 0;
  const nextTurn = bonusTurn ? seat : seat === 0 ? 1 : 0;

  const nextState = {
    ...state,
    hLines,
    vLines,
    boxes,
    scores,
    turnSeat: nextTurn,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    lastLine,
    lastClaimed: claimed,
  };

  return {
    state: nextState,
    event: {
      type: 'line',
      seat,
      orientation,
      row,
      col,
      claimed,
      bonusTurn,
    },
  };
}

function serializeForPlayer(state) {
  return state;
}

module.exports = {
  id: 'dotsboxes',
  meta: {
    id: 'dotsboxes',
    name: 'Dots & Boxes',
    tagline: 'Close boxes to earn extra turns',
    description: 'Cozy ink-line strategy. Complete a square to claim it and chain extra moves!',
    icon: '⬜',
    accent: 'plum',
    category: ['Strategy', 'Classic'],
    duration: '3–7 min',
    players: '2 Players',
    supportsUndo: true,
    supportsTimer: true,
    order: 4,
  },
  defaultSettings: { size: DEFAULT_SIZE },
  settingSchema: [
    {
      key: 'size',
      label: 'Grid Size',
      options: [
        { value: 3, label: '3×3' },
        { value: 4, label: '4×4' },
        { value: 5, label: '5×5' },
        { value: 6, label: '6×6' },
      ],
    },
  ],
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
};
