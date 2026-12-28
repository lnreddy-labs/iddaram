'use strict';

const SIZE = 8;
const TOTAL_CELLS = SIZE * SIZE;
const KING_DIRS = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

function isValidIndex(idx) {
  return Number.isInteger(idx) && idx >= 0 && idx < TOTAL_CELLS;
}

function inBounds(r, c) {
  return r >= 0 && r < SIZE && c >= 0 && c < SIZE;
}

function toRC(idx) {
  return [Math.floor(idx / SIZE), idx % SIZE];
}

function toIdx(r, c) {
  return r * SIZE + c;
}

function pickRandom(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function getForwardDir(starterSeat, seat) {
  return seat === (starterSeat === 1 ? 1 : 0) ? -1 : 1;
}

function getBackRank(starterSeat, seat) {
  return getForwardDir(starterSeat, seat) === -1 ? 0 : SIZE - 1;
}

function getPieceDirs(starterSeat, piece) {
  if (piece.king) return KING_DIRS;
  const dr = getForwardDir(starterSeat, piece.seat);
  return [
    [dr, -1],
    [dr, 1],
  ];
}

function cloneBoard(board) {
  return board.map((cell) => (cell ? { seat: cell.seat, king: Boolean(cell.king) } : null));
}

function getCapturesFrom(starterSeat, board, fromIdx, seat) {
  const piece = board[fromIdx];
  if (!piece || piece.seat !== seat) return [];
  const [r, c] = toRC(fromIdx);
  const captures = [];

  for (const [dr, dc] of getPieceDirs(starterSeat, piece)) {
    const mr = r + dr;
    const mc = c + dc;
    const lr = r + dr * 2;
    const lc = c + dc * 2;
    if (!inBounds(lr, lc)) continue;
    const mid = board[toIdx(mr, mc)];
    const landIdx = toIdx(lr, lc);
    if (mid && mid.seat !== seat && board[landIdx] === null) {
      captures.push({ from: fromIdx, to: landIdx, captured: toIdx(mr, mc) });
    }
  }

  return captures;
}

function getSimpleMovesFrom(starterSeat, board, fromIdx, seat) {
  const piece = board[fromIdx];
  if (!piece || piece.seat !== seat) return [];
  const [r, c] = toRC(fromIdx);
  const moves = [];

  for (const [dr, dc] of getPieceDirs(starterSeat, piece)) {
    const nr = r + dr;
    const nc = c + dc;
    if (!inBounds(nr, nc)) continue;
    const to = toIdx(nr, nc);
    if (board[to] === null) {
      moves.push({ from: fromIdx, to, captured: null });
    }
  }

  return moves;
}

function getLegalMoves(starterSeat, board, seat, forcedCapture, mustContinueFrom) {
  if (mustContinueFrom !== null && mustContinueFrom !== undefined) {
    return isValidIndex(mustContinueFrom)
      ? getCapturesFrom(starterSeat, board, mustContinueFrom, seat)
      : [];
  }

  const captures = [];
  const simples = [];

  for (let i = 0; i < TOTAL_CELLS; i += 1) {
    const cell = board[i];
    if (!cell || cell.seat !== seat) continue;
    const pieceCaps = getCapturesFrom(starterSeat, board, i, seat);
    if (pieceCaps.length > 0) {
      captures.push(...pieceCaps);
    }
    if (!forcedCapture || captures.length === 0) {
      const pieceSimples = getSimpleMovesFrom(starterSeat, board, i, seat);
      if (pieceSimples.length > 0) {
        simples.push(...pieceSimples);
      }
    }
  }

  if (forcedCapture && captures.length > 0) {
    return captures;
  }

  return captures.concat(simples);
}

function applyMove(starterSeat, board, seat, move) {
  const nextBoard = cloneBoard(board);
  const moving = { seat: nextBoard[move.from].seat, king: nextBoard[move.from].king };
  nextBoard[move.from] = null;
  if (move.captured !== null) {
    nextBoard[move.captured] = null;
  }

  const [toRow] = toRC(move.to);
  const promoted = !moving.king && toRow === getBackRank(starterSeat, seat);
  if (promoted) moving.king = true;
  nextBoard[move.to] = moving;

  let nextSeat = seat === 0 ? 1 : 0;
  let nextContinue = null;

  if (move.captured !== null && !promoted) {
    const followUps = getCapturesFrom(starterSeat, nextBoard, move.to, seat);
    if (followUps.length > 0) {
      nextSeat = seat;
      nextContinue = move.to;
    }
  }

  return { board: nextBoard, seat: nextSeat, mustContinueFrom: nextContinue, promoted };
}

function evaluateBoard(starterSeat, board, perspective, forcedCapture) {
  const opp = perspective === 0 ? 1 : 0;
  let score = 0;
  let myCount = 0;
  let oppCount = 0;

  for (let i = 0; i < TOTAL_CELLS; i += 1) {
    const cell = board[i];
    if (!cell) continue;
    const [r, c] = toRC(i);
    const isMine = cell.seat === perspective;
    const sign = isMine ? 1 : -1;

    if (isMine) myCount += 1;
    else oppCount += 1;

    // Base material
    let value = cell.king ? 185 : 100;

    // Advancement bonus for men
    if (!cell.king) {
      const forwardDir = getForwardDir(starterSeat, cell.seat);
      const advancement = forwardDir === -1 ? (SIZE - 1 - r) : r;
      value += advancement * 5;
      // Slight bonus for guarding back rank
      if (advancement === 0) value += 10;
    }

    // Center control bonus
    if (c >= 2 && c <= 5 && r >= 2 && r <= 5) {
      value += cell.king ? 10 : 6;
    }

    // Side edge safety bonus (cannot be jumped from outside edge)
    if (c === 0 || c === SIZE - 1) {
      value += 4;
    }

    score += sign * value;
  }

  if (myCount === 0) return -10000;
  if (oppCount === 0) return 10000;

  const myMoves = getLegalMoves(starterSeat, board, perspective, forcedCapture, null).length;
  const oppMoves = getLegalMoves(starterSeat, board, opp, forcedCapture, null).length;

  score += (myMoves - oppMoves) * 3;

  // In king endgames, gently pull the stronger side's pieces toward opponents to avoid shuffling.
  const totalPieces = myCount + oppCount;
  if (totalPieces <= 8 && myCount !== oppCount) {
    const myCoords = [];
    const oppCoords = [];
    for (let i = 0; i < TOTAL_CELLS; i += 1) {
      const cell = board[i];
      if (!cell) continue;
      if (cell.seat === perspective) myCoords.push(toRC(i));
      else oppCoords.push(toRC(i));
    }
    if (myCoords.length && oppCoords.length) {
      let sumDist = 0;
      for (const [r1, c1] of myCoords) {
        let minD = Infinity;
        for (const [r2, c2] of oppCoords) {
          const d = Math.abs(r1 - r2) + Math.abs(c1 - c2);
          if (d < minD) minD = d;
        }
        sumDist += minD;
      }
      const avgDist = sumDist / myCoords.length;
      if (myCount > oppCount) {
        score += (14 - avgDist) * 2;
      } else {
        score -= (14 - avgDist) * 2;
      }
    }
  }

  return score;
}

function negamax(starterSeat, board, seat, depth, alpha, beta, forcedCapture, mustContinueFrom, chainLeft) {
  const moves = getLegalMoves(starterSeat, board, seat, forcedCapture, mustContinueFrom);
  if (!moves.length) {
    return -10000 - depth;
  }

  if (depth <= 0 && mustContinueFrom === null) {
    return evaluateBoard(starterSeat, board, seat, forcedCapture);
  }

  // Order captures and promotions first for better alpha-beta pruning.
  moves.sort((a, b) => {
    const aCap = a.captured !== null ? 1 : 0;
    const bCap = b.captured !== null ? 1 : 0;
    return bCap - aCap;
  });

  let best = -Infinity;
  for (const move of moves) {
    const next = applyMove(starterSeat, board, seat, move);
    let val;
    if (next.mustContinueFrom !== null && chainLeft > 0) {
      // Multi-jump chain stays with the same player.
      val = negamax(
        starterSeat,
        next.board,
        next.seat,
        depth,
        alpha,
        beta,
        forcedCapture,
        next.mustContinueFrom,
        chainLeft - 1
      );
    } else {
      val = -negamax(
        starterSeat,
        next.board,
        next.seat,
        Math.max(0, depth - 1),
        -beta,
        -alpha,
        forcedCapture,
        null,
        3
      );
    }

    if (val > best) best = val;
    if (val > alpha) alpha = val;
    if (alpha >= beta) break;
  }

  return best;
}

function chooseAction({ viewState, seat, settings, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (viewState.turnSeat !== seat) return null;

  const board = viewState.board;
  if (!Array.isArray(board) || board.length !== TOTAL_CELLS) return null;

  const starterSeat = viewState.starterSeat === 1 ? 1 : 0;
  const forcedCapture = typeof viewState.forcedCapture === 'boolean'
    ? viewState.forcedCapture
    : !(settings && (settings.forcedCapture === false || settings.forcedCapture === 'false'));
  const mustContinueFrom =
    viewState.mustContinueFrom === null || viewState.mustContinueFrom === undefined
      ? null
      : viewState.mustContinueFrom;

  const legalMoves = getLegalMoves(starterSeat, board, seat, forcedCapture, mustContinueFrom);
  if (!legalMoves.length) return null;

  const level = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'medium';

  if (level === 'easy' || legalMoves.length === 1) {
    const chosen = pickRandom(legalMoves, rng);
    return { action: 'move', payload: { from: chosen.from, to: chosen.to } };
  }

  if (level === 'medium') {
    const backRank = getBackRank(starterSeat, seat);
    const captures = legalMoves.filter((m) => m.captured !== null);
    const promotions = legalMoves.filter((m) => {
      const piece = board[m.from];
      const [toRow] = toRC(m.to);
      return piece && !piece.king && toRow === backRank;
    });

    if (captures.length) {
      const capPromos = captures.filter((m) => {
        const piece = board[m.from];
        const [toRow] = toRC(m.to);
        return piece && !piece.king && toRow === backRank;
      });
      const chosen = pickRandom(capPromos.length ? capPromos : captures, rng);
      return { action: 'move', payload: { from: chosen.from, to: chosen.to } };
    }

    if (promotions.length) {
      const chosen = pickRandom(promotions, rng);
      return { action: 'move', payload: { from: chosen.from, to: chosen.to } };
    }

    // Prefer moves that don't immediately walk into a capture.
    const opponent = seat === 0 ? 1 : 0;
    const safeMoves = legalMoves.filter((m) => {
      const next = applyMove(starterSeat, board, seat, m);
      const oppCaps = getLegalMoves(starterSeat, next.board, opponent, true, null)
        .filter((om) => om.captured !== null);
      return oppCaps.length === 0;
    });
    const pool = safeMoves.length ? safeMoves : legalMoves;
    const chosen = pickRandom(pool, rng);
    return { action: 'move', payload: { from: chosen.from, to: chosen.to } };
  }

  // hard: depth-limited negamax with alpha-beta pruning
  const depth = 4;
  let bestScore = -Infinity;
  let bestMoves = [];

  for (const move of legalMoves) {
    const next = applyMove(starterSeat, board, seat, move);
    let score;
    if (next.mustContinueFrom !== null) {
      score = negamax(
        starterSeat,
        next.board,
        next.seat,
        depth,
        -Infinity,
        Infinity,
        forcedCapture,
        next.mustContinueFrom,
        4
      );
    } else {
      score = -negamax(
        starterSeat,
        next.board,
        next.seat,
        depth - 1,
        -Infinity,
        Infinity,
        forcedCapture,
        null,
        3
      );
    }

    if (score > bestScore) {
      bestScore = score;
      bestMoves = [move];
    } else if (score === bestScore) {
      bestMoves.push(move);
    }
  }

  const chosen = pickRandom(bestMoves, rng);
  return { action: 'move', payload: { from: chosen.from, to: chosen.to } };
}

module.exports = {
  id: 'checkers',
  chooseAction,
};
