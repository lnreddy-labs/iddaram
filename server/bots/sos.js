'use strict';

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

const LETTERS = ['S', 'O'];

function inBounds(r, c, size) {
  return r >= 0 && r < size && c >= 0 && c < size;
}

function toIndex(r, c, size) {
  return r * size + c;
}

function pickRandom(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function countImmediateSos(board, size, index, letter) {
  const r = Math.floor(index / size);
  const c = index % size;
  let count = 0;

  if (letter === 'S') {
    for (const [dr, dc] of DIRS_8) {
      const r1 = r + dr;
      const c1 = c + dc;
      const r2 = r + dr * 2;
      const c2 = c + dc * 2;
      if (!inBounds(r1, c1, size) || !inBounds(r2, c2, size)) continue;
      if (board[toIndex(r1, c1, size)] === 'O' && board[toIndex(r2, c2, size)] === 'S') {
        count += 1;
      }
    }
  } else if (letter === 'O') {
    for (const [dr, dc] of AXES) {
      const r1 = r - dr;
      const c1 = c - dc;
      const r2 = r + dr;
      const c2 = c + dc;
      if (!inBounds(r1, c1, size) || !inBounds(r2, c2, size)) continue;
      if (board[toIndex(r1, c1, size)] === 'S' && board[toIndex(r2, c2, size)] === 'S') {
        count += 1;
      }
    }
  }

  return count;
}

/**
 * Count how many immediate SOS threats placing `letter` at `index` would create
 * for the opponent on the next turn (only checking lines passing through `index`).
 */
function countCreatedThreats(board, size, index, letter) {
  const r = Math.floor(index / size);
  const c = index % size;
  let threats = 0;

  if (letter === 'S') {
    for (const [dr, dc] of DIRS_8) {
      const r1 = r + dr;
      const c1 = c + dc;
      const r2 = r + dr * 2;
      const c2 = c + dc * 2;
      if (!inBounds(r1, c1, size) || !inBounds(r2, c2, size)) continue;
      const v1 = board[toIndex(r1, c1, size)];
      const v2 = board[toIndex(r2, c2, size)];
      if ((v1 === 'O' && v2 === null) || (v1 === null && v2 === 'S')) {
        threats += 1;
      }
    }
  } else if (letter === 'O') {
    for (const [dr, dc] of AXES) {
      const r1 = r - dr;
      const c1 = c - dc;
      const r2 = r + dr;
      const c2 = c + dc;
      if (!inBounds(r1, c1, size) || !inBounds(r2, c2, size)) continue;
      const v1 = board[toIndex(r1, c1, size)];
      const v2 = board[toIndex(r2, c2, size)];
      if ((v1 === 'S' && v2 === null) || (v1 === null && v2 === 'S')) {
        threats += 1;
      }
    }
  }

  return threats;
}

function getEmptyCells(board) {
  const cells = [];
  for (let i = 0; i < board.length; i += 1) {
    if (board[i] === null) cells.push(i);
  }
  return cells;
}

function getAllCandidateMoves(board, emptyCells, size) {
  const moves = [];
  for (const index of emptyCells) {
    for (const letter of LETTERS) {
      const scored = countImmediateSos(board, size, index, letter);
      const threats = countCreatedThreats(board, size, index, letter);
      moves.push({ index, letter, scored, threats });
    }
  }
  return moves;
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (viewState.turnSeat !== seat) return null;

  const board = viewState.board;
  const size = viewState.size;
  if (!Array.isArray(board) || !Number.isInteger(size) || size <= 0) return null;

  const emptyCells = getEmptyCells(board);
  if (!emptyCells.length) return null;

  const level = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'medium';

  if (level === 'easy') {
    const index = pickRandom(emptyCells, rng);
    const letter = pickRandom(LETTERS, rng);
    return { action: 'place', payload: { index, letter } };
  }

  const candidates = getAllCandidateMoves(board, emptyCells, size);

  // 1. Always take an immediate SOS scoring move if available (highest score first).
  let maxScore = 0;
  for (const move of candidates) {
    if (move.scored > maxScore) maxScore = move.scored;
  }
  if (maxScore > 0) {
    const bestScoring = candidates.filter((m) => m.scored === maxScore);
    let chosenPool = bestScoring;
    if (level === 'hard') {
      // Among equal-scoring moves, prefer ones that leave fewer immediate threats.
      let minThreats = Infinity;
      for (const m of bestScoring) {
        if (m.threats < minThreats) minThreats = m.threats;
      }
      chosenPool = bestScoring.filter((m) => m.threats === minThreats);
    }
    const chosen = pickRandom(chosenPool, rng);
    return { action: 'place', payload: { index: chosen.index, letter: chosen.letter } };
  }

  // 2. Non-scoring moves: avoid handing the opponent an immediate SOS.
  const safeMoves = candidates.filter((m) => m.threats === 0);

  if (level === 'medium') {
    if (safeMoves.length) {
      const chosen = pickRandom(safeMoves, rng);
      return { action: 'place', payload: { index: chosen.index, letter: chosen.letter } };
    }
    // Fall back to a random move if forced to create a threat.
    const chosen = pickRandom(candidates, rng);
    return { action: 'place', payload: { index: chosen.index, letter: chosen.letter } };
  }

  // hard: strictly prefer safe moves; if forced, minimize created threats.
  if (safeMoves.length) {
    const chosen = pickRandom(safeMoves, rng);
    return { action: 'place', payload: { index: chosen.index, letter: chosen.letter } };
  }

  let minThreats = Infinity;
  for (const m of candidates) {
    if (m.threats < minThreats) minThreats = m.threats;
  }
  const leastRisky = candidates.filter((m) => m.threats === minThreats);
  const chosen = pickRandom(leastRisky, rng);
  return { action: 'place', payload: { index: chosen.index, letter: chosen.letter } };
}

module.exports = {
  id: 'sos',
  chooseAction,
};
