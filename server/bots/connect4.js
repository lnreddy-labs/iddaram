'use strict';

const ROWS = 6;
const COLS = 7;
const COL_ORDER = [3, 2, 4, 1, 5, 0, 6];
const WIN_SCORE = 100000;

function randomPick(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function cloneBoard(board) {
  return board.map((row) => row.slice());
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

function hasFourInARow(board, seat) {
  // Horizontal
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c <= COLS - 4; c += 1) {
      if (
        board[r][c] === seat &&
        board[r][c + 1] === seat &&
        board[r][c + 2] === seat &&
        board[r][c + 3] === seat
      ) {
        return true;
      }
    }
  }
  // Vertical
  for (let r = 0; r <= ROWS - 4; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      if (
        board[r][c] === seat &&
        board[r + 1][c] === seat &&
        board[r + 2][c] === seat &&
        board[r + 3][c] === seat
      ) {
        return true;
      }
    }
  }
  // Diagonal down-right
  for (let r = 0; r <= ROWS - 4; r += 1) {
    for (let c = 0; c <= COLS - 4; c += 1) {
      if (
        board[r][c] === seat &&
        board[r + 1][c + 1] === seat &&
        board[r + 2][c + 2] === seat &&
        board[r + 3][c + 3] === seat
      ) {
        return true;
      }
    }
  }
  // Diagonal down-left
  for (let r = 0; r <= ROWS - 4; r += 1) {
    for (let c = 3; c < COLS; c += 1) {
      if (
        board[r][c] === seat &&
        board[r + 1][c - 1] === seat &&
        board[r + 2][c - 2] === seat &&
        board[r + 3][c - 3] === seat
      ) {
        return true;
      }
    }
  }
  return false;
}

function getLegalMoves(board, mode, seat) {
  const moves = [];
  for (let i = 0; i < COL_ORDER.length; i += 1) {
    const col = COL_ORDER[i];
    if (board[0][col] === null) {
      moves.push({ action: 'drop', col });
    }
  }
  if (mode === 'popout') {
    for (let i = 0; i < COL_ORDER.length; i += 1) {
      const col = COL_ORDER[i];
      if (board[ROWS - 1][col] === seat) {
        moves.push({ action: 'pop', col });
      }
    }
  }
  return moves;
}

function applyMove(board, move, seat) {
  const next = cloneBoard(board);
  if (move.action === 'drop') {
    const row = findLowestEmptyRow(next, move.col);
    next[row][move.col] = seat;
  } else {
    for (let r = ROWS - 1; r > 0; r -= 1) {
      next[r][move.col] = next[r - 1][move.col];
    }
    next[0][move.col] = null;
  }
  return next;
}

function evaluateMoveOutcome(board, move, seat, oppSeat) {
  const next = applyMove(board, move, seat);
  // Per PopOut rules, if both complete four simultaneously, active player wins.
  if (hasFourInARow(next, seat)) {
    return { next, winner: seat };
  }
  if (move.action === 'pop' && hasFourInARow(next, oppSeat)) {
    return { next, winner: oppSeat };
  }
  if (isBoardFull(next)) {
    return { next, winner: 'tie' };
  }
  return { next, winner: null };
}

function scoreWindow(c0, c1, c2, c3, aiSeat, oppSeat) {
  let mine = 0;
  let opp = 0;
  let empty = 0;

  if (c0 === aiSeat) mine += 1;
  else if (c0 === oppSeat) opp += 1;
  else empty += 1;

  if (c1 === aiSeat) mine += 1;
  else if (c1 === oppSeat) opp += 1;
  else empty += 1;

  if (c2 === aiSeat) mine += 1;
  else if (c2 === oppSeat) opp += 1;
  else empty += 1;

  if (c3 === aiSeat) mine += 1;
  else if (c3 === oppSeat) opp += 1;
  else empty += 1;

  if (mine === 3 && empty === 1) return 12;
  if (mine === 2 && empty === 2) return 4;
  if (opp === 3 && empty === 1) return -14;
  if (opp === 2 && empty === 2) return -4;
  return 0;
}

function evaluateBoard(board, aiSeat, oppSeat) {
  let score = 0;

  // Center column bias
  const centerCol = 3;
  for (let r = 0; r < ROWS; r += 1) {
    if (board[r][centerCol] === aiSeat) score += 6;
    else if (board[r][centerCol] === oppSeat) score -= 6;
  }

  // Slight bias for adjacent-to-center columns
  for (let r = 0; r < ROWS; r += 1) {
    if (board[r][2] === aiSeat || board[r][4] === aiSeat) score += 1;
    if (board[r][2] === oppSeat || board[r][4] === oppSeat) score -= 1;
  }

  // Horizontal windows
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c <= COLS - 4; c += 1) {
      score += scoreWindow(
        board[r][c],
        board[r][c + 1],
        board[r][c + 2],
        board[r][c + 3],
        aiSeat,
        oppSeat
      );
    }
  }

  // Vertical windows
  for (let r = 0; r <= ROWS - 4; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      score += scoreWindow(
        board[r][c],
        board[r + 1][c],
        board[r + 2][c],
        board[r + 3][c],
        aiSeat,
        oppSeat
      );
    }
  }

  // Diagonal down-right
  for (let r = 0; r <= ROWS - 4; r += 1) {
    for (let c = 0; c <= COLS - 4; c += 1) {
      score += scoreWindow(
        board[r][c],
        board[r + 1][c + 1],
        board[r + 2][c + 2],
        board[r + 3][c + 3],
        aiSeat,
        oppSeat
      );
    }
  }

  // Diagonal down-left
  for (let r = 0; r <= ROWS - 4; r += 1) {
    for (let c = 3; c < COLS; c += 1) {
      score += scoreWindow(
        board[r][c],
        board[r + 1][c - 1],
        board[r + 2][c - 2],
        board[r + 3][c - 3],
        aiSeat,
        oppSeat
      );
    }
  }

  return score;
}

function negamax(board, depth, alpha, beta, currentSeat, aiSeat, oppSeat, mode) {
  const otherSeat = currentSeat === 0 ? 1 : 0;
  const moves = getLegalMoves(board, mode, currentSeat);
  if (moves.length === 0) return 0;

  let best = -Infinity;
  for (let i = 0; i < moves.length; i += 1) {
    const { next, winner } = evaluateMoveOutcome(board, moves[i], currentSeat, otherSeat);
    let score;
    if (winner === currentSeat) {
      score = WIN_SCORE + depth;
    } else if (winner === otherSeat) {
      score = -WIN_SCORE - depth;
    } else if (winner === 'tie') {
      score = 0;
    } else if (depth <= 1) {
      const evalScore = evaluateBoard(next, aiSeat, oppSeat);
      score = currentSeat === aiSeat ? evalScore : -evalScore;
    } else {
      score = -negamax(next, depth - 1, -beta, -alpha, otherSeat, aiSeat, oppSeat, mode);
    }

    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

function opponentCanWinNext(board, oppSeat, aiSeat, mode) {
  const oppMoves = getLegalMoves(board, mode, oppSeat);
  for (let i = 0; i < oppMoves.length; i += 1) {
    const { winner } = evaluateMoveOutcome(board, oppMoves[i], oppSeat, aiSeat);
    if (winner === oppSeat) return true;
  }
  return false;
}

function chooseMediumMove(board, mode, seat, oppSeat, legal, rng) {
  // 1. Immediate win
  const wins = [];
  for (let i = 0; i < legal.length; i += 1) {
    const { winner } = evaluateMoveOutcome(board, legal[i], seat, oppSeat);
    if (winner === seat) wins.push(legal[i]);
  }
  if (wins.length) return randomPick(wins, rng);

  // Filter out self-losing pops
  const nonInstantLoss = legal.filter((m) => {
    const { winner } = evaluateMoveOutcome(board, m, seat, oppSeat);
    return winner !== oppSeat;
  });
  const candidates = nonInstantLoss.length ? nonInstantLoss : legal;

  // 2. Block opponent's immediate drop win
  const oppDropThreatCols = [];
  for (let c = 0; c < COLS; c += 1) {
    if (board[0][c] !== null) continue;
    const { winner } = evaluateMoveOutcome(board, { action: 'drop', col: c }, oppSeat, seat);
    if (winner === oppSeat) oppDropThreatCols.push(c);
  }
  if (oppDropThreatCols.length) {
    const blockMoves = candidates.filter(
      (m) => m.action === 'drop' && oppDropThreatCols.includes(m.col)
    );
    if (blockMoves.length) return randomPick(blockMoves, rng);
  }

  // 3. Prefer moves that don't hand opponent an immediate win
  const safe = candidates.filter((m) => {
    const { next } = evaluateMoveOutcome(board, m, seat, oppSeat);
    return !opponentCanWinNext(next, oppSeat, seat, mode);
  });
  const pool = safe.length ? safe : candidates;

  // 4. Center bias among drops (or pop if no drops exist)
  const drops = pool.filter((m) => m.action === 'drop');
  const finalPool = drops.length ? drops : pool;
  let bestDist = Infinity;
  let best = [];
  for (let i = 0; i < finalPool.length; i += 1) {
    const dist = Math.abs(finalPool[i].col - 3);
    if (dist < bestDist) {
      bestDist = dist;
      best = [finalPool[i]];
    } else if (dist === bestDist) {
      best.push(finalPool[i]);
    }
  }
  return randomPick(best, rng);
}

function chooseHardMove(board, mode, seat, oppSeat, legal, rng) {
  const depth = mode === 'popout' ? 4 : 5;
  let bestScore = -Infinity;
  let bestMoves = [];

  for (let i = 0; i < legal.length; i += 1) {
    const move = legal[i];
    const { next, winner } = evaluateMoveOutcome(board, move, seat, oppSeat);
    let score;
    if (winner === seat) {
      score = WIN_SCORE + depth;
    } else if (winner === oppSeat) {
      score = -WIN_SCORE - depth;
    } else if (winner === 'tie') {
      score = 0;
    } else {
      score = -negamax(next, depth - 1, -Infinity, Infinity, oppSeat, seat, oppSeat, mode);
    }

    // Tiny preference for drop over pop on exact ties to avoid pointless pop loops
    if (mode === 'popout' && move.action === 'drop') {
      score += 0.1;
    }
    // Slight center tie-breaker
    score -= Math.abs(move.col - 3) * 0.01;

    if (score > bestScore + 1e-9) {
      bestScore = score;
      bestMoves = [move];
    } else if (Math.abs(score - bestScore) <= 1e-9) {
      bestMoves.push(move);
    }
  }

  return randomPick(bestMoves, rng);
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (seat !== 0 && seat !== 1) return null;
  if (viewState.turnSeat !== seat) return null;

  const mode = viewState.mode === 'popout' ? 'popout' : 'classic';
  const oppSeat = seat === 0 ? 1 : 0;
  const legal = getLegalMoves(viewState.board, mode, seat);
  if (!legal.length) return null;

  let chosen;
  if (difficulty === 'easy') {
    chosen = randomPick(legal, rng);
  } else if (difficulty === 'hard') {
    chosen = chooseHardMove(viewState.board, mode, seat, oppSeat, legal, rng);
  } else {
    chosen = chooseMediumMove(viewState.board, mode, seat, oppSeat, legal, rng);
  }

  if (!chosen) return null;
  return {
    action: chosen.action,
    payload: { col: chosen.col },
  };
}

module.exports = {
  id: 'connect4',
  chooseAction,
};
