'use strict';

const SIZE = 8;
const CELL_COUNT = SIZE * SIZE;

const DIRECTIONS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

const CORNERS = [0, 7, 56, 63];
const CORNER_SET = new Set(CORNERS);

// Classic Othello positional weights (high corners, low X/C-squares)
const BASE_WEIGHTS = [
  120, -20,  20,   5,   5,  20, -20, 120,
  -20, -40,  -5,  -5,  -5,  -5, -40, -20,
   20,  -5,  15,   3,   3,  15,  -5,  20,
    5,  -5,   3,   3,   3,   3,  -5,   5,
    5,  -5,   3,   3,   3,   3,  -5,   5,
   20,  -5,  15,   3,   3,  15,  -5,  20,
  -20, -40,  -5,  -5,  -5,  -5, -40, -20,
  120, -20,  20,   5,   5,  20, -20, 120,
];

// Adjacent C-squares and X-square for each corner
const CORNER_ADJACENT = [
  { corner: 0, adj: [1, 8, 9] },
  { corner: 7, adj: [6, 14, 15] },
  { corner: 56, adj: [48, 49, 57] },
  { corner: 63, adj: [54, 55, 62] },
];

const X_SQUARES = new Set([9, 14, 49, 54]);

function rcToIndex(r, c) {
  return r * SIZE + c;
}

function indexToRC(index) {
  return [Math.floor(index / SIZE), index % SIZE];
}

function pickRandom(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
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

function getLegalMoves(board, seat) {
  const moves = [];
  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (board[i] === null && getFlips(board, i, seat).length > 0) {
      moves.push(i);
    }
  }
  return moves;
}

function applyMove(board, index, seat, flips) {
  const next = board.slice();
  next[index] = seat;
  for (const fi of flips) next[fi] = seat;
  return next;
}

function getAdjustedWeights(board, seat) {
  const weights = BASE_WEIGHTS.slice();
  // Once a corner is owned by `seat`, adjacent squares are no longer dangerous traps.
  for (const { corner, adj } of CORNER_ADJACENT) {
    if (board[corner] === seat) {
      for (const idx of adj) {
        weights[idx] = X_SQUARES.has(idx) ? 10 : 18;
      }
    }
  }
  return weights;
}

function evaluateBoard(board, seat, opponent) {
  const myWeights = getAdjustedWeights(board, seat);
  const oppWeights = getAdjustedWeights(board, opponent);

  let positional = 0;
  let myCount = 0;
  let oppCount = 0;
  let emptyCount = 0;

  for (let i = 0; i < CELL_COUNT; i += 1) {
    const cell = board[i];
    if (cell === seat) {
      positional += myWeights[i];
      myCount += 1;
    } else if (cell === opponent) {
      positional -= oppWeights[i];
      oppCount += 1;
    } else {
      emptyCount += 1;
    }
  }

  const myMoves = getLegalMoves(board, seat);
  const oppMoves = getLegalMoves(board, opponent);

  const mobility = (myMoves.length - oppMoves.length) * 8;

  // Strongly penalize positions where opponent can immediately grab a corner
  let oppCornerPenalty = 0;
  for (const move of oppMoves) {
    if (CORNER_SET.has(move)) oppCornerPenalty -= 150;
  }

  // Emphasize disc count in the endgame when few empty squares remain
  const parityWeight = emptyCount <= 12 ? 6 : 0;
  const discDiff = (myCount - oppCount) * parityWeight;

  // Edge stability bonus for discs anchored to owned corners
  let stability = 0;
  for (const { corner, adj } of CORNER_ADJACENT) {
    if (board[corner] === seat) {
      stability += 25;
      for (const idx of adj) {
        if (board[idx] === seat) stability += 8;
      }
    } else if (board[corner] === opponent) {
      stability -= 25;
    }
  }

  return positional + mobility + oppCornerPenalty + discDiff + stability;
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (viewState.turnSeat !== seat) return null;

  const board = viewState.board;
  if (!Array.isArray(board) || board.length !== CELL_COUNT) return null;

  // Prefer server-provided validMoves if available, otherwise compute; always validate flips.
  const candidateSource = Array.isArray(viewState.validMoves) && viewState.validMoves.length
    ? viewState.validMoves
    : getLegalMoves(board, seat);

  const legalMoves = [];
  for (const idx of candidateSource) {
    const flips = getFlips(board, idx, seat);
    if (flips.length > 0) {
      legalMoves.push({ index: idx, flips });
    }
  }

  if (!legalMoves.length) return null;

  const level = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'medium';

  if (level === 'easy') {
    const chosen = pickRandom(legalMoves, rng);
    return { action: 'place', payload: { index: chosen.index } };
  }

  if (level === 'medium') {
    let bestScore = -Infinity;
    let bestMoves = [];
    for (const move of legalMoves) {
      let score = move.flips.length;
      if (CORNER_SET.has(move.index)) {
        score += 5;
      } else if (X_SQUARES.has(move.index)) {
        score -= 2;
      }
      if (score > bestScore) {
        bestScore = score;
        bestMoves = [move];
      } else if (score === bestScore) {
        bestMoves.push(move);
      }
    }
    const chosen = pickRandom(bestMoves, rng);
    return { action: 'place', payload: { index: chosen.index } };
  }

  // hard: positional matrix + corner safety + mobility + stability
  const opponent = seat === 0 ? 1 : 0;
  let bestScore = -Infinity;
  let bestMoves = [];

  for (const move of legalMoves) {
    const nextBoard = applyMove(board, move.index, seat, move.flips);
    let score = evaluateBoard(nextBoard, seat, opponent);
    // Bonus for immediately securing a corner
    if (CORNER_SET.has(move.index)) score += 60;

    if (score > bestScore) {
      bestScore = score;
      bestMoves = [move];
    } else if (score === bestScore) {
      bestMoves.push(move);
    }
  }

  const chosen = pickRandom(bestMoves, rng);
  return { action: 'place', payload: { index: chosen.index } };
}

module.exports = {
  id: 'othello',
  chooseAction,
};
