'use strict';

function pickRandom(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function getAdjacentBoxes(size, orientation, row, col) {
  const boxes = [];
  if (orientation === 'h') {
    if (row > 0) boxes.push({ row: row - 1, col });
    if (row < size) boxes.push({ row, col });
  } else {
    if (col > 0) boxes.push({ row, col: col - 1 });
    if (col < size) boxes.push({ row, col });
  }
  return boxes;
}

function countBoxSides(hLines, vLines, row, col) {
  let sides = 0;
  if (hLines[row][col] !== null) sides += 1;
  if (hLines[row + 1][col] !== null) sides += 1;
  if (vLines[row][col] !== null) sides += 1;
  if (vLines[row][col + 1] !== null) sides += 1;
  return sides;
}

function getUnclaimedEdges(hLines, vLines, size) {
  const edges = [];
  for (let r = 0; r <= size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (hLines[r][c] === null) {
        edges.push({ orientation: 'h', row: r, col: c });
      }
    }
  }
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c <= size; c += 1) {
      if (vLines[r][c] === null) {
        edges.push({ orientation: 'v', row: r, col: c });
      }
    }
  }
  return edges;
}

function getEdgeBoxStats(hLines, vLines, size, edge) {
  const adjacent = getAdjacentBoxes(size, edge.orientation, edge.row, edge.col);
  let closesCount = 0;
  let createsThreeSided = false;
  let maxSidesAfter = 0;

  for (const box of adjacent) {
    const sides = countBoxSides(hLines, vLines, box.row, box.col);
    if (sides === 3) closesCount += 1;
    if (sides === 2) createsThreeSided = true;
    if (sides + 1 > maxSidesAfter) maxSidesAfter = sides + 1;
  }

  return { closesCount, createsThreeSided, maxSidesAfter };
}

function findMissingEdgeForBox(hLines, vLines, row, col) {
  if (hLines[row][col] === null) return { orientation: 'h', row, col };
  if (hLines[row + 1][col] === null) return { orientation: 'h', row: row + 1, col };
  if (vLines[row][col] === null) return { orientation: 'v', row, col };
  if (vLines[row][col + 1] === null) return { orientation: 'v', row, col: col + 1 };
  return null;
}

function cloneGrid(grid) {
  return grid.map((row) => row.slice());
}

/**
 * Simulate drawing `edge` and then greedily closing all resulting 3-sided boxes
 * to estimate the chain length handed to the opponent.
 */
function estimateChainLength(hLines, vLines, size, edge) {
  const h = cloneGrid(hLines);
  const v = cloneGrid(vLines);

  if (edge.orientation === 'h') h[edge.row][edge.col] = 0;
  else v[edge.row][edge.col] = 0;

  let givenBoxes = 0;
  let progress = true;

  while (progress) {
    progress = false;
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (countBoxSides(h, v, r, c) === 3) {
          const missing = findMissingEdgeForBox(h, v, r, c);
          if (!missing) continue;
          if (missing.orientation === 'h') h[missing.row][missing.col] = 1;
          else v[missing.row][missing.col] = 1;

          // Count every adjacent box that just hit 4 sides (handles double-box closures).
          for (const box of getAdjacentBoxes(size, missing.orientation, missing.row, missing.col)) {
            if (countBoxSides(h, v, box.row, box.col) === 4) {
              givenBoxes += 1;
            }
          }
          progress = true;
        }
      }
    }
  }

  return givenBoxes;
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (viewState.turnSeat !== seat) return null;

  const { size, hLines, vLines } = viewState;
  if (!Number.isInteger(size) || size <= 0 || !Array.isArray(hLines) || !Array.isArray(vLines)) {
    return null;
  }

  const edges = getUnclaimedEdges(hLines, vLines, size);
  if (!edges.length) return null;

  const level = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'medium';

  if (level === 'easy') {
    const chosen = pickRandom(edges, rng);
    return { action: 'line', payload: chosen };
  }

  const closingDouble = [];
  const closingSingle = [];
  const safeEdges = [];
  const sacrificeEdges = [];

  for (const edge of edges) {
    const stats = getEdgeBoxStats(hLines, vLines, size, edge);
    if (stats.closesCount >= 2) {
      closingDouble.push(edge);
    } else if (stats.closesCount === 1) {
      closingSingle.push(edge);
    } else if (!stats.createsThreeSided) {
      safeEdges.push({ edge, stats });
    } else {
      sacrificeEdges.push(edge);
    }
  }

  // Always close 3-sided boxes immediately (double closures first).
  if (closingDouble.length) {
    return { action: 'line', payload: pickRandom(closingDouble, rng) };
  }
  if (closingSingle.length) {
    return { action: 'line', payload: pickRandom(closingSingle, rng) };
  }

  // Prefer safe edges that don't create a 3-sided box.
  if (safeEdges.length) {
    if (level === 'hard') {
      // Slightly prefer edges leaving boxes at 1 side instead of 2 when possible.
      const lowRisk = safeEdges.filter((e) => e.stats.maxSidesAfter <= 1);
      const pool = lowRisk.length ? lowRisk : safeEdges;
      return { action: 'line', payload: pickRandom(pool, rng).edge };
    }
    return { action: 'line', payload: pickRandom(safeEdges, rng).edge };
  }

  // Forced to sacrifice a 3-sided box.
  if (level === 'medium') {
    return { action: 'line', payload: pickRandom(sacrificeEdges, rng) };
  }

  // hard: minimize the chain length given to the opponent.
  let minChain = Infinity;
  let bestSacrifices = [];
  for (const edge of sacrificeEdges) {
    const chainLen = estimateChainLength(hLines, vLines, size, edge);
    if (chainLen < minChain) {
      minChain = chainLen;
      bestSacrifices = [edge];
    } else if (chainLen === minChain) {
      bestSacrifices.push(edge);
    }
  }

  return { action: 'line', payload: pickRandom(bestSacrifices, rng) };
}

module.exports = {
  id: 'dotsboxes',
  chooseAction,
};
