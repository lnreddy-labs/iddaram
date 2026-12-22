'use strict';

const VALID_SIZES = [5, 6, 7];
const DEFAULT_SIZE = 5;

// 4 unique axes (dr, dc) covering horizontal, vertical, diagonal (\), anti-diagonal (/)
const AXES = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

// All 8 ray directions from an 'S' cell
const DIRS_8 = [
  [0, 1],
  [0, -1],
  [1, 0],
  [-1, 0],
  [1, 1],
  [-1, -1],
  [1, -1],
  [-1, 1],
];

function validateSettings(raw) {
  const n = Number(raw?.size);
  return {
    size: VALID_SIZES.includes(n) ? n : DEFAULT_SIZE,
  };
}

function inBounds(r, c, size) {
  return r >= 0 && r < size && c >= 0 && c < size;
}

function toIndex(r, c, size) {
  return r * size + c;
}

function makeLineKey(cells) {
  return [...cells].sort((a, b) => a - b).join('-');
}

function findNewSosLines(board, size, index, letter, seat, existingKeys) {
  const r = Math.floor(index / size);
  const c = index % size;
  const created = [];
  const seen = new Set(existingKeys);

  const addIfNew = (i1, i2, i3) => {
    const cells = [i1, i2, i3].sort((a, b) => a - b);
    const key = cells.join('-');
    if (seen.has(key)) return;
    seen.add(key);
    created.push({ cells, seat, key });
  };

  if (letter === 'S') {
    for (const [dr, dc] of DIRS_8) {
      const r1 = r + dr;
      const c1 = c + dc;
      const r2 = r + dr * 2;
      const c2 = c + dc * 2;
      if (!inBounds(r1, c1, size) || !inBounds(r2, c2, size)) continue;
      const i1 = toIndex(r1, c1, size);
      const i2 = toIndex(r2, c2, size);
      if (board[i1] === 'O' && board[i2] === 'S') {
        addIfNew(index, i1, i2);
      }
    }
  } else if (letter === 'O') {
    for (const [dr, dc] of AXES) {
      const r1 = r - dr;
      const c1 = c - dc;
      const r2 = r + dr;
      const c2 = c + dc;
      if (!inBounds(r1, c1, size) || !inBounds(r2, c2, size)) continue;
      const i1 = toIndex(r1, c1, size);
      const i2 = toIndex(r2, c2, size);
      if (board[i1] === 'S' && board[i2] === 'S') {
        addIfNew(i1, index, i2);
      }
    }
  }

  return created;
}

const sosPlugin = {
  id: 'sos',
  meta: {
    id: 'sos',
    name: 'SOS',
    tagline: 'Place S or O to spell combos & chain extra turns',
    description: 'Classic paper-and-pen couple favorite! Score points for every S-O-S you complete.',
    icon: '🆘',
    accent: 'coral',
    category: ['Strategy', 'Classic', 'Word'],
    duration: '3–7 min',
    players: '2 Players',
    supportsUndo: true,
    supportsTimer: true,
    order: 8,
  },
  defaultSettings: { size: DEFAULT_SIZE },
  settingSchema: [
    {
      key: 'size',
      label: 'Board Size',
      options: [
        { value: 5, label: '5×5 Quick' },
        { value: 6, label: '6×6 Medium' },
        { value: 7, label: '7×7 Classic' },
      ],
    },
  ],
  validateSettings,

  initState({ settings, starterSeat } = {}) {
    const { size } = validateSettings(settings);
    const turnSeat = starterSeat === 1 ? 1 : 0;
    return {
      size,
      board: Array(size * size).fill(null),
      sosLines: [],
      scores: [0, 0],
      filledCount: 0,
      turnSeat,
      lastMove: null,
      status: 'playing',
      winnerSeat: null,
      isTie: false,
    };
  },

  handleAction({ state, seat, action, payload, players } = {}) {
    if (!state || state.status !== 'playing') {
      return { error: 'Game is already over.' };
    }
    if (action !== 'place') {
      return { error: 'Unknown action.' };
    }
    if (state.turnSeat !== seat) {
      return { error: 'Wait for your turn!' };
    }

    const { size } = state;
    const total = size * size;
    const index = payload?.index;
    const letter = payload?.letter;

    if (!Number.isInteger(index) || index < 0 || index >= total) {
      return { error: 'Choose a valid cell on the board.' };
    }
    if (state.board[index] !== null) {
      return { error: 'That square is already taken.' };
    }
    if (letter !== 'S' && letter !== 'O') {
      return { error: 'Choose either S or O.' };
    }

    const nextBoard = [...state.board];
    nextBoard[index] = letter;

    const existingKeys = state.sosLines.map((line) => line.key || makeLineKey(line.cells));
    const newLines = findNewSosLines(nextBoard, size, index, letter, seat, existingKeys);

    const nextSosLines = newLines.length ? [...state.sosLines, ...newLines] : [...state.sosLines];
    const nextScores = [...state.scores];
    if (newLines.length) {
      nextScores[seat] += newLines.length;
    }

    const filledCount = state.filledCount + 1;
    const scored = newLines.length;
    const lastMove = { index, letter, seat, scored };

    const event = {
      type: 'place',
      seat,
      index,
      letter,
      scored,
      newLines,
    };

    if (filledCount === total) {
      let winnerSeat = null;
      let isTie = false;
      let summary = '';

      if (nextScores[0] > nextScores[1]) {
        winnerSeat = 0;
        const name = players?.[0]?.name || 'Player 1';
        summary = `${name} wins ${nextScores[0]}–${nextScores[1]} in SOS!`;
      } else if (nextScores[1] > nextScores[0]) {
        winnerSeat = 1;
        const name = players?.[1]?.name || 'Player 2';
        summary = `${name} wins ${nextScores[1]}–${nextScores[0]} in SOS!`;
      } else {
        isTie = true;
        summary = `All tied up at ${nextScores[0]}–${nextScores[1]}!`;
      }

      const nextState = {
        ...state,
        board: nextBoard,
        sosLines: nextSosLines,
        scores: nextScores,
        filledCount,
        turnSeat: null,
        lastMove,
        status: 'finished',
        winnerSeat,
        isTie,
        summary,
        finishReason: 'board_full',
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
        event,
      };
    }

    const nextTurnSeat = scored > 0 ? seat : (seat === 0 ? 1 : 0);
    const nextState = {
      ...state,
      board: nextBoard,
      sosLines: nextSosLines,
      scores: nextScores,
      filledCount,
      turnSeat: nextTurnSeat,
      lastMove,
      status: 'playing',
      winnerSeat: null,
      isTie: false,
    };

    return {
      state: nextState,
      finished: false,
      event,
    };
  },

  serializeForPlayer(state) {
    return state;
  },
};

module.exports = sosPlugin;
