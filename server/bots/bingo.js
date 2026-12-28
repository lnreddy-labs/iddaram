'use strict';

function randomPick(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function getAllLines(gridSize) {
  const lines = [];

  // Rows
  for (let r = 0; r < gridSize; r += 1) {
    const line = [];
    for (let c = 0; c < gridSize; c += 1) {
      line.push(r * gridSize + c);
    }
    lines.push(line);
  }

  // Columns
  for (let c = 0; c < gridSize; c += 1) {
    const line = [];
    for (let r = 0; r < gridSize; r += 1) {
      line.push(r * gridSize + c);
    }
    lines.push(line);
  }

  // Main diagonal
  const mainDiag = [];
  for (let i = 0; i < gridSize; i += 1) {
    mainDiag.push(i * gridSize + i);
  }
  lines.push(mainDiag);

  // Anti-diagonal
  const antiDiag = [];
  for (let i = 0; i < gridSize; i += 1) {
    antiDiag.push(i * gridSize + (gridSize - 1 - i));
  }
  lines.push(antiDiag);

  return lines;
}

function getIncompleteLines(board, markedSet, gridSize) {
  const allLines = getAllLines(gridSize);
  const incomplete = [];

  for (let i = 0; i < allLines.length; i += 1) {
    const cells = allLines[i];
    const unmarkedIndices = [];
    for (let j = 0; j < cells.length; j += 1) {
      const idx = cells[j];
      if (!markedSet.has(board[idx])) {
        unmarkedIndices.push(idx);
      }
    }
    if (unmarkedIndices.length > 0) {
      incomplete.push({
        cells,
        unmarkedIndices,
        remaining: unmarkedIndices.length,
      });
    }
  }

  return incomplete;
}

function chooseMediumNumber(board, markedSet, gridSize, rng) {
  const incomplete = getIncompleteLines(board, markedSet, gridSize);
  if (!incomplete.length) return null;

  let minRemaining = Infinity;
  for (let i = 0; i < incomplete.length; i += 1) {
    if (incomplete[i].remaining < minRemaining) {
      minRemaining = incomplete[i].remaining;
    }
  }

  const candidateSet = new Set();
  for (let i = 0; i < incomplete.length; i += 1) {
    if (incomplete[i].remaining === minRemaining) {
      const unmarked = incomplete[i].unmarkedIndices;
      for (let j = 0; j < unmarked.length; j += 1) {
        candidateSet.add(board[unmarked[j]]);
      }
    }
  }

  return randomPick(Array.from(candidateSet), rng);
}

function chooseHardNumber(board, markedSet, gridSize, rng) {
  const incomplete = getIncompleteLines(board, markedSet, gridSize);
  if (!incomplete.length) return null;

  const scores = new Map();
  const lineCount = new Map();

  for (let i = 0; i < incomplete.length; i += 1) {
    const line = incomplete[i];
    const rem = line.remaining;
    // Strong non-linear bonus for lines close to completion
    let weight;
    if (rem === 1) weight = 1000;
    else if (rem === 2) weight = 120;
    else if (rem === 3) weight = 35;
    else weight = 100 / (rem * rem);

    const unmarked = line.unmarkedIndices;
    for (let j = 0; j < unmarked.length; j += 1) {
      const num = board[unmarked[j]];
      scores.set(num, (scores.get(num) || 0) + weight);
      lineCount.set(num, (lineCount.get(num) || 0) + 1);
    }
  }

  let bestScore = -Infinity;
  let bestNumbers = [];
  for (const [num, baseScore] of scores.entries()) {
    const intersections = lineCount.get(num) || 0;
    const total = baseScore + intersections * 3;
    if (total > bestScore + 1e-9) {
      bestScore = total;
      bestNumbers = [num];
    } else if (Math.abs(total - bestScore) <= 1e-9) {
      bestNumbers.push(num);
    }
  }

  return randomPick(bestNumbers, rng);
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (seat !== 0 && seat !== 1) return null;
  if (viewState.turnSeat !== seat) return null;

  // Fair play: read ONLY the viewer's own board from viewState
  const board = Array.isArray(viewState.board) ? viewState.board : null;
  if (!board || board.length === 0) return null;

  const gridSize = Number.isInteger(viewState.gridSize)
    ? viewState.gridSize
    : Math.round(Math.sqrt(board.length));
  if (gridSize * gridSize !== board.length) return null;

  const markedSet = new Set();
  if (Array.isArray(viewState.calledNumbers)) {
    for (let i = 0; i < viewState.calledNumbers.length; i += 1) {
      markedSet.add(viewState.calledNumbers[i]);
    }
  }
  if (Array.isArray(viewState.myCrossedNumbers)) {
    for (let i = 0; i < viewState.myCrossedNumbers.length; i += 1) {
      markedSet.add(viewState.myCrossedNumbers[i]);
    }
  }

  const unmarkedNumbers = [];
  for (let i = 0; i < board.length; i += 1) {
    if (!markedSet.has(board[i])) {
      unmarkedNumbers.push(board[i]);
    }
  }
  if (!unmarkedNumbers.length) return null;

  let number = null;
  if (difficulty === 'easy') {
    number = randomPick(unmarkedNumbers, rng);
  } else if (difficulty === 'hard') {
    number = chooseHardNumber(board, markedSet, gridSize, rng);
  } else {
    number = chooseMediumNumber(board, markedSet, gridSize, rng);
  }

  if (number === null || number === undefined) {
    number = randomPick(unmarkedNumbers, rng);
  }

  return {
    action: 'call',
    payload: { number },
  };
}

module.exports = {
  id: 'bingo',
  chooseAction,
};
