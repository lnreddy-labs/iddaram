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

const CORNERS = [0, 2, 6, 8];
const CELL_WEIGHTS = [3, 2, 3, 2, 4, 2, 3, 2, 3];

function isValidIndex(value) {
  return Number.isInteger(value) && value >= 0 && value <= 8;
}

function randomPick(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function findWinner(cells) {
  for (let i = 0; i < WIN_LINES.length; i += 1) {
    const [a, b, c] = WIN_LINES[i];
    const owner = cells[a];
    if ((owner === 0 || owner === 1) && owner === cells[b] && owner === cells[c]) {
      return owner;
    }
  }
  return null;
}

function findImmediateWinningCells(cells, seat) {
  const wins = [];
  for (let i = 0; i < 9; i += 1) {
    if (cells[i] !== null) continue;
    cells[i] = seat;
    if (findWinner(cells) === seat) {
      wins.push(i);
    }
    cells[i] = null;
  }
  return wins;
}

function countThreats(cells, seat) {
  let threats = 0;
  for (let i = 0; i < WIN_LINES.length; i += 1) {
    const [a, b, c] = WIN_LINES[i];
    let mine = 0;
    let empty = 0;
    if (cells[a] === seat) mine += 1;
    else if (cells[a] === null) empty += 1;
    if (cells[b] === seat) mine += 1;
    else if (cells[b] === null) empty += 1;
    if (cells[c] === seat) mine += 1;
    else if (cells[c] === null) empty += 1;
    if (mine === 2 && empty === 1) threats += 1;
  }
  return threats;
}

function minimaxClassic(board, isMaximizing, aiSeat, oppSeat, depth) {
  const winner = findWinner(board);
  if (winner === aiSeat) return 10 - depth;
  if (winner === oppSeat) return depth - 10;

  let hasEmpty = false;
  for (let i = 0; i < 9; i += 1) {
    if (board[i] === null) {
      hasEmpty = true;
      break;
    }
  }
  if (!hasEmpty) return 0;

  if (isMaximizing) {
    let best = -Infinity;
    for (let i = 0; i < 9; i += 1) {
      if (board[i] !== null) continue;
      board[i] = aiSeat;
      const score = minimaxClassic(board, false, aiSeat, oppSeat, depth + 1);
      board[i] = null;
      if (score > best) best = score;
    }
    return best;
  }

  let best = Infinity;
  for (let i = 0; i < 9; i += 1) {
    if (board[i] !== null) continue;
    board[i] = oppSeat;
    const score = minimaxClassic(board, true, aiSeat, oppSeat, depth + 1);
    board[i] = null;
    if (score < best) best = score;
  }
  return best;
}

function chooseClassicCell(board, seat, difficulty, rng) {
  const oppSeat = seat === 0 ? 1 : 0;
  const legal = [];
  for (let i = 0; i < 9; i += 1) {
    if (board[i] === null) legal.push(i);
  }
  if (!legal.length) return null;

  if (difficulty === 'easy') {
    return randomPick(legal, rng);
  }

  const copy = board.slice();
  const winNow = findImmediateWinningCells(copy, seat);
  if (winNow.length) return randomPick(winNow, rng);

  const blockNow = findImmediateWinningCells(copy, oppSeat);
  if (blockNow.length) return randomPick(blockNow, rng);

  if (difficulty === 'medium') {
    if (board[4] === null) return 4;
    const openCorners = CORNERS.filter((c) => board[c] === null);
    if (openCorners.length) return randomPick(openCorners, rng);
    return randomPick(legal, rng);
  }

  // hard: exact minimax
  let bestScore = -Infinity;
  let bestCells = [];
  for (let i = 0; i < legal.length; i += 1) {
    const cell = legal[i];
    copy[cell] = seat;
    const score = minimaxClassic(copy, false, seat, oppSeat, 1);
    copy[cell] = null;
    if (score > bestScore) {
      bestScore = score;
      bestCells = [cell];
    } else if (score === bestScore) {
      bestCells.push(cell);
    }
  }
  return randomPick(bestCells, rng);
}

function getUltimateLegalMoves(viewState) {
  const { boards, macroBoard, activeSubBoard } = viewState;
  const forcedBoard =
    isValidIndex(activeSubBoard) && macroBoard[activeSubBoard] === null
      ? activeSubBoard
      : null;

  const targetBoards =
    forcedBoard !== null
      ? [forcedBoard]
      : macroBoard.reduce((acc, status, idx) => {
          if (status === null) acc.push(idx);
          return acc;
        }, []);

  const moves = [];
  for (let i = 0; i < targetBoards.length; i += 1) {
    const b = targetBoards[i];
    const sub = boards[b];
    for (let c = 0; c < 9; c += 1) {
      if (sub[c] === null) {
        moves.push({ board: b, cell: c });
      }
    }
  }
  return moves;
}

function canWinSubBoardImmediately(sub, seat) {
  for (let c = 0; c < 9; c += 1) {
    if (sub[c] !== null) continue;
    sub[c] = seat;
    const won = findWinner(sub) === seat;
    sub[c] = null;
    if (won) return true;
  }
  return false;
}

function scoreUltimateMove(viewState, move, seat, oppSeat) {
  const { board: b, cell: c } = move;
  const subCopy = viewState.boards[b].slice();
  const macroCopy = viewState.macroBoard.slice();

  const threatsBefore = countThreats(subCopy, seat);
  const oppThreatsBefore = countThreats(subCopy, oppSeat);

  // Check if opponent would win this sub-board by playing here
  subCopy[c] = oppSeat;
  const blockedLocalWin = findWinner(subCopy) === oppSeat;

  // Apply our move
  subCopy[c] = seat;
  const wonLocal = findWinner(subCopy) === seat;
  const tiedLocal = !wonLocal && subCopy.every((v) => v !== null);

  if (wonLocal) macroCopy[b] = seat;
  else if (tiedLocal) macroCopy[b] = 'tie';

  if (findWinner(macroCopy) === seat) {
    return 1000000;
  }

  let score = 0;

  if (wonLocal) {
    score += 450 + CELL_WEIGHTS[b] * 35;

    // Bonus if winning this sub-board blocks an opponent macro win
    const macroIfOpp = viewState.macroBoard.slice();
    macroIfOpp[b] = oppSeat;
    if (findWinner(macroIfOpp) === oppSeat) {
      score += 650;
    }

    // Bonus for creating macro-board threats
    const macroThreatsBefore = countThreats(viewState.macroBoard, seat);
    const macroThreatsAfter = countThreats(macroCopy, seat);
    score += (macroThreatsAfter - macroThreatsBefore) * 260;
  } else if (tiedLocal) {
    // Tying a board the opponent could use to win macro is valuable
    const macroIfOpp = viewState.macroBoard.slice();
    macroIfOpp[b] = oppSeat;
    if (findWinner(macroIfOpp) === oppSeat) {
      score += 400;
    } else if (oppThreatsBefore > 0) {
      score += 60;
    } else {
      score -= 10;
    }
  } else {
    if (blockedLocalWin) {
      score += 180;
      const macroIfOpp = viewState.macroBoard.slice();
      macroIfOpp[b] = oppSeat;
      if (findWinner(macroIfOpp) === oppSeat) {
        score += 550;
      }
    }
    const threatsAfter = countThreats(subCopy, seat);
    score += (threatsAfter - threatsBefore) * 55;
  }

  // Evaluate where we send the opponent
  const sendsToDecided = macroCopy[c] !== null;
  if (sendsToDecided) {
    score -= 260;
    // Check if opponent gets an immediate macro win on ANY open board
    for (let ob = 0; ob < 9; ob += 1) {
      if (macroCopy[ob] !== null) continue;
      const oppMacro = macroCopy.slice();
      oppMacro[ob] = oppSeat;
      if (findWinner(oppMacro) === oppSeat) {
        const oppSub = ob === b ? subCopy : viewState.boards[ob];
        if (canWinSubBoardImmediately(oppSub.slice(), oppSeat)) {
          score -= 50000;
          break;
        }
      }
      if (canWinSubBoardImmediately(oppSubSafe(ob, b, subCopy, viewState.boards), oppSeat)) {
        score -= 120;
      }
    }
  } else {
    const targetSub = c === b ? subCopy : viewState.boards[c];
    const oppCanWinTarget = canWinSubBoardImmediately(targetSub.slice(), oppSeat);
    if (oppCanWinTarget) {
      const oppMacro = macroCopy.slice();
      oppMacro[c] = oppSeat;
      if (findWinner(oppMacro) === oppSeat) {
        score -= 50000;
      } else {
        score -= 220 + CELL_WEIGHTS[c] * 25;
      }
    } else {
      const oppTargetThreats = countThreats(targetSub, oppSeat);
      score -= oppTargetThreats * 25;
    }

    // Prefer sending opponent to a board that is less valuable or where we have strength
    score += countThreats(targetSub, seat) * 15;
    score -= CELL_WEIGHTS[c] * 6;
  }

  // Positional preference for the cell and board played
  score += CELL_WEIGHTS[c] * 8;
  score += CELL_WEIGHTS[b] * 4;

  // Prefer playing in a board where winning matters for macro lines
  for (let i = 0; i < WIN_LINES.length; i += 1) {
    const line = WIN_LINES[i];
    if (!line.includes(b)) continue;
    let mine = 0;
    let opp = 0;
    for (let k = 0; k < 3; k += 1) {
      const owner = viewState.macroBoard[line[k]];
      if (owner === seat) mine += 1;
      else if (owner === oppSeat || owner === 'tie') opp += 1;
    }
    if (opp === 0 && mine > 0) score += mine * 20;
  }

  return score;
}

function oppSubSafe(ob, playedBoard, playedSubCopy, boards) {
  return (ob === playedBoard ? playedSubCopy : boards[ob]).slice();
}

function chooseUltimateMove(viewState, seat, difficulty, rng) {
  const oppSeat = seat === 0 ? 1 : 0;
  const legal = getUltimateLegalMoves(viewState);
  if (!legal.length) return null;

  if (difficulty === 'easy') {
    return randomPick(legal, rng);
  }

  if (difficulty === 'medium') {
    // Immediate macro wins first
    const macroWins = [];
    const localWins = [];
    const blocks = [];
    for (let i = 0; i < legal.length; i += 1) {
      const m = legal[i];
      const subCopy = viewState.boards[m.board].slice();
      subCopy[m.cell] = seat;
      if (findWinner(subCopy) === seat) {
        const macroCopy = viewState.macroBoard.slice();
        macroCopy[m.board] = seat;
        if (findWinner(macroCopy) === seat) {
          macroWins.push(m);
        } else {
          localWins.push(m);
        }
        continue;
      }
      subCopy[m.cell] = oppSeat;
      if (findWinner(subCopy) === oppSeat) {
        blocks.push(m);
      }
    }

    if (macroWins.length) return randomPick(macroWins, rng);
    if (localWins.length) {
      const safe = localWins.filter((m) => {
        const macroAfter = viewState.macroBoard.slice();
        macroAfter[m.board] = seat;
        return macroAfter[m.cell] === null;
      });
      return randomPick(safe.length ? safe : localWins, rng);
    }
    if (blocks.length) return randomPick(blocks, rng);

    const safeMoves = legal.filter((m) => viewState.macroBoard[m.cell] === null);
    const pool = safeMoves.length ? safeMoves : legal;
    const centers = pool.filter((m) => m.cell === 4);
    if (centers.length) return randomPick(centers, rng);
    const corners = pool.filter((m) => CORNERS.includes(m.cell));
    if (corners.length) return randomPick(corners, rng);
    return randomPick(pool, rng);
  }

  // hard: tactical heuristic scoring
  let bestScore = -Infinity;
  let bestMoves = [];
  for (let i = 0; i < legal.length; i += 1) {
    const move = legal[i];
    const score = scoreUltimateMove(viewState, move, seat, oppSeat);
    if (score > bestScore) {
      bestScore = score;
      bestMoves = [move];
    } else if (score === bestScore) {
      bestMoves.push(move);
    }
  }
  return randomPick(bestMoves, rng);
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (seat !== 0 && seat !== 1) return null;
  if (viewState.turnSeat !== seat) return null;

  if (viewState.mode === 'ultimate') {
    const move = chooseUltimateMove(viewState, seat, difficulty, rng);
    if (!move) return null;
    return {
      action: 'move',
      payload: { board: move.board, cell: move.cell },
    };
  }

  const cell = chooseClassicCell(viewState.board, seat, difficulty, rng);
  if (cell === null) return null;
  return {
    action: 'move',
    payload: { cell },
  };
}

module.exports = {
  id: 'tictactoe',
  chooseAction,
};
