'use strict';

const KNIGHT_OFFSETS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
];
const KING_OFFSETS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];
const ORTHO_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const DIAG_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

const PIECE_VALUES = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

// Simplified piece-square tables from White's perspective (row 0 = rank 8, row 7 = rank 1).
const PST_PAWN = [
   0,  0,  0,  0,  0,  0,  0,  0,
  50, 50, 50, 50, 50, 50, 50, 50,
  10, 10, 20, 30, 30, 20, 10, 10,
   5,  5, 10, 25, 25, 10,  5,  5,
   0,  0,  0, 20, 20,  0,  0,  0,
   5, -5,-10,  0,  0,-10, -5,  5,
   5, 10, 10,-20,-20, 10, 10,  5,
   0,  0,  0,  0,  0,  0,  0,  0,
];

const PST_KNIGHT = [
 -50,-40,-30,-30,-30,-30,-40,-50,
 -40,-20,  0,  0,  0,  0,-20,-40,
 -30,  0, 10, 15, 15, 10,  0,-30,
 -30,  5, 15, 20, 20, 15,  5,-30,
 -30,  0, 15, 20, 20, 15,  0,-30,
 -30,  5, 10, 15, 15, 10,  5,-30,
 -40,-20,  0,  5,  5,  0,-20,-40,
 -50,-40,-30,-30,-30,-30,-40,-50,
];

const PST_BISHOP = [
 -20,-10,-10,-10,-10,-10,-10,-20,
 -10,  0,  0,  0,  0,  0,  0,-10,
 -10,  0,  5, 10, 10,  5,  0,-10,
 -10,  5,  5, 10, 10,  5,  5,-10,
 -10,  0, 10, 10, 10, 10,  0,-10,
 -10, 10, 10, 10, 10, 10, 10,-10,
 -10,  5,  0,  0,  0,  0,  5,-10,
 -20,-10,-10,-10,-10,-10,-10,-20,
];

const PST_ROOK = [
   0,  0,  0,  0,  0,  0,  0,  0,
   5, 10, 10, 10, 10, 10, 10,  5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
  -5,  0,  0,  0,  0,  0,  0, -5,
   0,  0,  0,  5,  5,  0,  0,  0,
];

const PST_QUEEN = [
 -20,-10,-10, -5, -5,-10,-10,-20,
 -10,  0,  0,  0,  0,  0,  0,-10,
 -10,  0,  5,  5,  5,  5,  0,-10,
  -5,  0,  5,  5,  5,  5,  0, -5,
   0,  0,  5,  5,  5,  5,  0, -5,
 -10,  5,  5,  5,  5,  5,  0,-10,
 -10,  0,  5,  0,  0,  0,  0,-10,
 -20,-10,-10, -5, -5,-10,-10,-20,
];

const PST_KING = [
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -30,-40,-40,-50,-50,-40,-40,-30,
 -20,-30,-30,-40,-40,-30,-30,-20,
 -10,-20,-20,-20,-20,-20,-20,-10,
  20, 20,  0,  0,  0,  0, 20, 20,
  20, 30, 10,  0,  0, 10, 30, 20,
];

const PST_MAP = {
  p: PST_PAWN,
  n: PST_KNIGHT,
  b: PST_BISHOP,
  r: PST_ROOK,
  q: PST_QUEEN,
  k: PST_KING,
};

function opponentColor(c) {
  return c === 'w' ? 'b' : 'w';
}

function toRow(idx) {
  return Math.floor(idx / 8);
}

function toCol(idx) {
  return idx % 8;
}

function toIdx(r, c) {
  return r * 8 + c;
}

function inBounds(r, c) {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

function pickRandom(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function cloneBoard(board) {
  return board.map((p) => (p ? { color: p.color, type: p.type } : null));
}

function findKing(board, color) {
  for (let i = 0; i < 64; i += 1) {
    const p = board[i];
    if (p && p.color === color && p.type === 'k') return i;
  }
  return -1;
}

function isSquareAttacked(board, targetIdx, byColor) {
  const tr = toRow(targetIdx);
  const tc = toCol(targetIdx);

  const pawnRow = byColor === 'w' ? tr + 1 : tr - 1;
  if (pawnRow >= 0 && pawnRow < 8) {
    for (const dc of [-1, 1]) {
      const pc = tc + dc;
      if (pc >= 0 && pc < 8) {
        const p = board[toIdx(pawnRow, pc)];
        if (p && p.color === byColor && p.type === 'p') return true;
      }
    }
  }

  for (const [dr, dc] of KNIGHT_OFFSETS) {
    const nr = tr + dr;
    const nc = tc + dc;
    if (!inBounds(nr, nc)) continue;
    const p = board[toIdx(nr, nc)];
    if (p && p.color === byColor && p.type === 'n') return true;
  }

  for (const [dr, dc] of KING_OFFSETS) {
    const nr = tr + dr;
    const nc = tc + dc;
    if (!inBounds(nr, nc)) continue;
    const p = board[toIdx(nr, nc)];
    if (p && p.color === byColor && p.type === 'k') return true;
  }

  for (const [dr, dc] of ORTHO_DIRS) {
    let nr = tr + dr;
    let nc = tc + dc;
    while (inBounds(nr, nc)) {
      const p = board[toIdx(nr, nc)];
      if (p) {
        if (p.color === byColor && (p.type === 'r' || p.type === 'q')) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  for (const [dr, dc] of DIAG_DIRS) {
    let nr = tr + dr;
    let nc = tc + dc;
    while (inBounds(nr, nc)) {
      const p = board[toIdx(nr, nc)];
      if (p) {
        if (p.color === byColor && (p.type === 'b' || p.type === 'q')) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  return false;
}

function isInCheck(board, color) {
  const k = findKing(board, color);
  return k !== -1 && isSquareAttacked(board, k, opponentColor(color));
}

function applyMove(board, castling, enPassant, move) {
  const nextBoard = cloneBoard(board);
  const piece = nextBoard[move.from];
  const fromR = toRow(move.from);
  const fromC = toCol(move.from);
  const toR = toRow(move.to);
  const toC = toCol(move.to);

  let captured = nextBoard[move.to];
  if (piece.type === 'p' && move.to === enPassant && !captured && fromC !== toC) {
    const epIdx = toIdx(fromR, toC);
    captured = nextBoard[epIdx];
    nextBoard[epIdx] = null;
  }

  nextBoard[move.from] = null;
  const isPromo = piece.type === 'p' && (toR === 0 || toR === 7);
  const placedType = isPromo ? (move.promotion || 'q') : piece.type;
  nextBoard[move.to] = { color: piece.color, type: placedType };

  if (piece.type === 'k' && Math.abs(toC - fromC) === 2) {
    if (toC === 6) {
      nextBoard[toIdx(fromR, 5)] = nextBoard[toIdx(fromR, 7)];
      nextBoard[toIdx(fromR, 7)] = null;
    } else if (toC === 2) {
      nextBoard[toIdx(fromR, 3)] = nextBoard[toIdx(fromR, 0)];
      nextBoard[toIdx(fromR, 0)] = null;
    }
  }

  const nextCastling = {
    wK: Boolean(castling?.wK),
    wQ: Boolean(castling?.wQ),
    bK: Boolean(castling?.bK),
    bQ: Boolean(castling?.bQ),
  };
  if (piece.type === 'k') {
    if (piece.color === 'w') {
      nextCastling.wK = false;
      nextCastling.wQ = false;
    } else {
      nextCastling.bK = false;
      nextCastling.bQ = false;
    }
  }
  if (move.from === 63 || move.to === 63) nextCastling.wK = false;
  if (move.from === 56 || move.to === 56) nextCastling.wQ = false;
  if (move.from === 7 || move.to === 7) nextCastling.bK = false;
  if (move.from === 0 || move.to === 0) nextCastling.bQ = false;

  const nextEp = piece.type === 'p' && Math.abs(toR - fromR) === 2
    ? toIdx((fromR + toR) / 2, fromC)
    : null;

  return { board: nextBoard, castling: nextCastling, enPassant: nextEp, captured, promoted: isPromo };
}

function generateLegalMoves(board, castling, enPassant, color) {
  const enemy = opponentColor(color);
  const moves = [];

  for (let from = 0; from < 64; from += 1) {
    const piece = board[from];
    if (!piece || piece.color !== color) continue;
    const r = toRow(from);
    const c = toCol(from);
    const targets = [];

    if (piece.type === 'p') {
      const dir = color === 'w' ? -1 : 1;
      const startRow = color === 'w' ? 6 : 1;
      const r1 = r + dir;
      if (inBounds(r1, c) && !board[toIdx(r1, c)]) {
        targets.push(toIdx(r1, c));
        const r2 = r + dir * 2;
        if (r === startRow && inBounds(r2, c) && !board[toIdx(r2, c)]) {
          targets.push(toIdx(r2, c));
        }
      }
      for (const dc of [-1, 1]) {
        const nc = c + dc;
        if (!inBounds(r1, nc)) continue;
        const tIdx = toIdx(r1, nc);
        const t = board[tIdx];
        if (t && t.color === enemy) {
          targets.push(tIdx);
        } else if (enPassant === tIdx) {
          const ep = board[toIdx(r, nc)];
          if (ep && ep.color === enemy && ep.type === 'p') targets.push(tIdx);
        }
      }
    } else if (piece.type === 'n') {
      for (const [dr, dc] of KNIGHT_OFFSETS) {
        const nr = r + dr;
        const nc = c + dc;
        if (!inBounds(nr, nc)) continue;
        const tIdx = toIdx(nr, nc);
        if (!board[tIdx] || board[tIdx].color === enemy) targets.push(tIdx);
      }
    } else if (piece.type === 'b' || piece.type === 'r' || piece.type === 'q') {
      const dirs = piece.type === 'b' ? DIAG_DIRS : piece.type === 'r' ? ORTHO_DIRS : [...ORTHO_DIRS, ...DIAG_DIRS];
      for (const [dr, dc] of dirs) {
        let nr = r + dr;
        let nc = c + dc;
        while (inBounds(nr, nc)) {
          const tIdx = toIdx(nr, nc);
          const t = board[tIdx];
          if (!t) {
            targets.push(tIdx);
          } else {
            if (t.color === enemy) targets.push(tIdx);
            break;
          }
          nr += dr;
          nc += dc;
        }
      }
    } else if (piece.type === 'k') {
      for (const [dr, dc] of KING_OFFSETS) {
        const nr = r + dr;
        const nc = c + dc;
        if (!inBounds(nr, nc)) continue;
        const tIdx = toIdx(nr, nc);
        if (!board[tIdx] || board[tIdx].color === enemy) targets.push(tIdx);
      }
      if (castling) {
        if (color === 'w' && from === 60) {
          if (
            castling.wK &&
            board[63]?.color === 'w' && board[63]?.type === 'r' &&
            !board[61] && !board[62] &&
            !isSquareAttacked(board, 60, 'b') &&
            !isSquareAttacked(board, 61, 'b') &&
            !isSquareAttacked(board, 62, 'b')
          ) targets.push(62);
          if (
            castling.wQ &&
            board[56]?.color === 'w' && board[56]?.type === 'r' &&
            !board[57] && !board[58] && !board[59] &&
            !isSquareAttacked(board, 60, 'b') &&
            !isSquareAttacked(board, 59, 'b') &&
            !isSquareAttacked(board, 58, 'b')
          ) targets.push(58);
        } else if (color === 'b' && from === 4) {
          if (
            castling.bK &&
            board[7]?.color === 'b' && board[7]?.type === 'r' &&
            !board[5] && !board[6] &&
            !isSquareAttacked(board, 4, 'w') &&
            !isSquareAttacked(board, 5, 'w') &&
            !isSquareAttacked(board, 6, 'w')
          ) targets.push(6);
          if (
            castling.bQ &&
            board[0]?.color === 'b' && board[0]?.type === 'r' &&
            !board[1] && !board[2] && !board[3] &&
            !isSquareAttacked(board, 4, 'w') &&
            !isSquareAttacked(board, 3, 'w') &&
            !isSquareAttacked(board, 2, 'w')
          ) targets.push(2);
        }
      }
    }

    for (const to of targets) {
      const isPromo = piece.type === 'p' && (toRow(to) === 0 || toRow(to) === 7);
      const move = isPromo ? { from, to, promotion: 'q' } : { from, to };
      const sim = applyMove(board, castling, enPassant, move);
      if (!isInCheck(sim.board, color)) {
        moves.push(move);
      }
    }
  }

  return moves;
}

function evaluateBoard(board, perspective) {
  let score = 0;
  for (let i = 0; i < 64; i += 1) {
    const p = board[i];
    if (!p) continue;
    const base = PIECE_VALUES[p.type] || 0;
    const table = PST_MAP[p.type];
    const pstIdx = p.color === 'w' ? i : (7 - toRow(i)) * 8 + toCol(i);
    const val = base + (table ? table[pstIdx] : 0);
    score += p.color === perspective ? val : -val;
  }
  return score;
}

function moveOrderScore(board, move) {
  const target = board[move.to];
  const attacker = board[move.from];
  let s = 0;
  if (target) {
    s += 10 * (PIECE_VALUES[target.type] || 0) - (PIECE_VALUES[attacker?.type] || 0);
  }
  if (move.promotion) s += 800;
  return s;
}

function negamax(board, castling, enPassant, color, depth, alpha, beta) {
  const moves = generateLegalMoves(board, castling, enPassant, color);
  if (!moves.length) {
    return isInCheck(board, color) ? -100000 - depth : 0;
  }

  if (depth <= 0) {
    return evaluateBoard(board, color);
  }

  moves.sort((a, b) => moveOrderScore(board, b) - moveOrderScore(board, a));

  let best = -Infinity;
  const enemy = opponentColor(color);

  for (const move of moves) {
    const sim = applyMove(board, castling, enPassant, move);
    const val = -negamax(sim.board, sim.castling, sim.enPassant, enemy, depth - 1, -beta, -alpha);
    if (val > best) best = val;
    if (val > alpha) alpha = val;
    if (alpha >= beta) break;
  }

  return best;
}

function legalMapToArray(board, legalMovesMap) {
  const moves = [];
  for (const [fromKey, targets] of Object.entries(legalMovesMap || {})) {
    const from = Number(fromKey);
    const piece = board[from];
    if (!piece || !Array.isArray(targets)) continue;
    for (const to of targets) {
      const isPromo = piece.type === 'p' && (toRow(to) === 0 || toRow(to) === 7);
      moves.push(isPromo ? { from, to, promotion: 'q' } : { from, to });
    }
  }
  return moves;
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (viewState.turnSeat !== seat) return null;

  const board = viewState.board;
  if (!Array.isArray(board) || board.length !== 64) return null;

  const color = viewState.turnColor === 'b' ? 'b' : 'w';
  const castling = viewState.castling || {};
  const enPassant = viewState.enPassant ?? null;

  const fromMap = viewState.legalMoves ? legalMapToArray(board, viewState.legalMoves) : [];
  const moves = fromMap.length ? fromMap : generateLegalMoves(board, castling, enPassant, color);
  if (!moves.length) return null;

  const level = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'medium';

  if (level === 'easy' || moves.length === 1) {
    return { action: 'move', payload: pickRandom(moves, rng) };
  }

  const enemy = opponentColor(color);

  if (level === 'medium') {
    let bestScore = -Infinity;
    let bestMoves = [];

    for (const move of moves) {
      const sim = applyMove(board, castling, enPassant, move);
      let score = evaluateBoard(sim.board, color);
      if (isInCheck(sim.board, enemy)) {
        score += 35;
        const oppReplies = generateLegalMoves(sim.board, sim.castling, sim.enPassant, enemy);
        if (!oppReplies.length) score += 100000; // checkmate!
      }
      if (sim.captured) {
        score += (PIECE_VALUES[sim.captured.type] || 0) * 0.25;
      }
      if (score > bestScore) {
        bestScore = score;
        bestMoves = [move];
      } else if (score === bestScore) {
        bestMoves.push(move);
      }
    }

    return { action: 'move', payload: pickRandom(bestMoves, rng) };
  }

  // hard: depth-2 alpha-beta negamax with piece-square tables & mate/stalemate awareness
  moves.sort((a, b) => moveOrderScore(board, b) - moveOrderScore(board, a));

  let bestScore = -Infinity;
  let bestMoves = [];
  let alpha = -Infinity;
  const beta = Infinity;

  for (const move of moves) {
    const sim = applyMove(board, castling, enPassant, move);
    const val = -negamax(sim.board, sim.castling, sim.enPassant, enemy, 1, -beta, -alpha);
    if (val > bestScore) {
      bestScore = val;
      bestMoves = [move];
    } else if (val === bestScore) {
      bestMoves.push(move);
    }
    if (val > alpha) alpha = val;
  }

  return { action: 'move', payload: pickRandom(bestMoves, rng) };
}

module.exports = {
  id: 'chess',
  chooseAction,
};
