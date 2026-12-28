'use strict';

const battleshipGame = require('../games/battleship');

function coordKey(r, c) {
  return `${r},${c}`;
}

function pickRandom(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function getRemainingShipSizes(gridSize, partnerSunkShips) {
  const template = battleshipGame.getFleetTemplate(gridSize);
  const sunkIds = new Set((partnerSunkShips || []).map((s) => s.id));
  return template.filter((spec) => !sunkIds.has(spec.id)).map((spec) => spec.size);
}

function getActiveHits(myShots, partnerSunkShips) {
  const sunkKeys = new Set();
  for (const ship of partnerSunkShips || []) {
    for (const cell of ship.cells || []) {
      sunkKeys.add(coordKey(cell.r, cell.c));
    }
  }

  const hits = [];
  const hitKeySet = new Set();
  for (const [key, shot] of Object.entries(myShots || {})) {
    if (!shot) continue;
    if (shot.result === 'hit' && !sunkKeys.has(key)) {
      hits.push({ r: shot.r, c: shot.c, key });
      hitKeySet.add(key);
    }
  }
  return { hits, hitKeySet, sunkKeys };
}

function getUnshotCells(gridSize, myShots) {
  const cells = [];
  for (let r = 0; r < gridSize; r += 1) {
    for (let c = 0; c < gridSize; c += 1) {
      if (!myShots[coordKey(r, c)]) {
        cells.push({ r, c });
      }
    }
  }
  return cells;
}

function getMediumTargetCandidates(gridSize, myShots, activeHits) {
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];

  // If 2+ active hits align horizontally or vertically, prioritize extending that line.
  const lineCandidates = [];
  const lineSeen = new Set();
  if (activeHits.length >= 2) {
    for (const hit of activeHits) {
      for (const [dr, dc] of dirs) {
        const oppKey = coordKey(hit.r - dr, hit.c - dc);
        const nr = hit.r + dr;
        const nc = hit.c + dc;
        if (nr < 0 || nr >= gridSize || nc < 0 || nc >= gridSize) continue;
        const nKey = coordKey(nr, nc);
        if (activeHits.some((h) => h.key === oppKey) && !myShots[nKey] && !lineSeen.has(nKey)) {
          lineSeen.add(nKey);
          lineCandidates.push({ r: nr, c: nc });
        }
      }
    }
  }
  if (lineCandidates.length) return lineCandidates;

  // Otherwise try any orthogonal unshot neighbor of active hits.
  const adjCandidates = [];
  const adjSeen = new Set();
  for (const hit of activeHits) {
    for (const [dr, dc] of dirs) {
      const nr = hit.r + dr;
      const nc = hit.c + dc;
      if (nr < 0 || nr >= gridSize || nc < 0 || nc >= gridSize) continue;
      const nKey = coordKey(nr, nc);
      if (!myShots[nKey] && !adjSeen.has(nKey)) {
        adjSeen.add(nKey);
        adjCandidates.push({ r: nr, c: nc });
      }
    }
  }
  return adjCandidates;
}

function computeHeatMap(gridSize, myShots, remainingSizes, hitKeySet, sunkKeys) {
  const heat = Array.from({ length: gridSize }, () => Array(gridSize).fill(0));
  const hasActiveHits = hitKeySet.size > 0;

  for (const size of remainingSizes) {
    // Horizontal placements
    for (let r = 0; r < gridSize; r += 1) {
      for (let c = 0; c <= gridSize - size; c += 1) {
        let valid = true;
        let hitOverlap = 0;
        for (let i = 0; i < size; i += 1) {
          const k = coordKey(r, c + i);
          const shot = myShots[k];
          if (shot && (shot.result === 'miss' || shot.result === 'sunk' || sunkKeys.has(k))) {
            valid = false;
            break;
          }
          if (hitKeySet.has(k)) hitOverlap += 1;
        }
        if (!valid) continue;

        const weight = hasActiveHits ? (hitOverlap > 0 ? 1 + hitOverlap * 30 : 0) : 1;
        if (weight <= 0) continue;

        for (let i = 0; i < size; i += 1) {
          if (!myShots[coordKey(r, c + i)]) {
            heat[r][c + i] += weight;
          }
        }
      }
    }

    // Vertical placements
    for (let c = 0; c < gridSize; c += 1) {
      for (let r = 0; r <= gridSize - size; r += 1) {
        let valid = true;
        let hitOverlap = 0;
        for (let i = 0; i < size; i += 1) {
          const k = coordKey(r + i, c);
          const shot = myShots[k];
          if (shot && (shot.result === 'miss' || shot.result === 'sunk' || sunkKeys.has(k))) {
            valid = false;
            break;
          }
          if (hitKeySet.has(k)) hitOverlap += 1;
        }
        if (!valid) continue;

        const weight = hasActiveHits ? (hitOverlap > 0 ? 1 + hitOverlap * 30 : 0) : 1;
        if (weight <= 0) continue;

        for (let i = 0; i < size; i += 1) {
          if (!myShots[coordKey(r + i, c)]) {
            heat[r + i][c] += weight;
          }
        }
      }
    }
  }

  return heat;
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;

  const gridSize = Number(viewState.gridSize) === 10 ? 10 : 8;

  // Setup phase: ready up with a valid fleet (place a random fleet first if missing).
  if (viewState.phase === 'setup') {
    if (viewState.myReady) return null;
    if (!Array.isArray(viewState.myShips) || !viewState.myShips.length) {
      return {
        action: 'place',
        payload: { ships: battleshipGame.generateRandomFleet(gridSize) },
        delayMs: 350,
      };
    }
    return { action: 'ready', payload: {}, delayMs: 400 };
  }

  if (viewState.phase !== 'playing') return null;
  if (viewState.turnSeat !== seat) return null;

  const myShots = viewState.myShots || {};
  const unshot = getUnshotCells(gridSize, myShots);
  if (!unshot.length) return null;

  const level = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'medium';

  if (level === 'easy') {
    const chosen = pickRandom(unshot, rng);
    return { action: 'fire', payload: { r: chosen.r, c: chosen.c } };
  }

  const { hits: activeHits, hitKeySet, sunkKeys } = getActiveHits(myShots, viewState.partnerSunkShips);

  if (level === 'medium') {
    if (activeHits.length) {
      const targets = getMediumTargetCandidates(gridSize, myShots, activeHits);
      if (targets.length) {
        const chosen = pickRandom(targets, rng);
        return { action: 'fire', payload: { r: chosen.r, c: chosen.c } };
      }
    }
    // Hunt mode with checkerboard parity.
    const parity = unshot.filter((cell) => (cell.r + cell.c) % 2 === 0);
    const chosen = pickRandom(parity.length ? parity : unshot, rng);
    return { action: 'fire', payload: { r: chosen.r, c: chosen.c } };
  }

  // hard: probability density heat-map weighted by remaining unsunk ship lengths + target mode.
  const remainingSizes = getRemainingShipSizes(gridSize, viewState.partnerSunkShips);
  const heat = computeHeatMap(gridSize, myShots, remainingSizes, hitKeySet, sunkKeys);

  let bestScore = -1;
  let bestCells = [];
  for (const cell of unshot) {
    const score = heat[cell.r][cell.c];
    if (score > bestScore) {
      bestScore = score;
      bestCells = [cell];
    } else if (score === bestScore) {
      bestCells.push(cell);
    }
  }

  if (bestScore <= 0 && activeHits.length) {
    const targets = getMediumTargetCandidates(gridSize, myShots, activeHits);
    if (targets.length) {
      const chosen = pickRandom(targets, rng);
      return { action: 'fire', payload: { r: chosen.r, c: chosen.c } };
    }
  }

  const chosen = pickRandom(bestCells.length ? bestCells : unshot, rng);
  return { action: 'fire', payload: { r: chosen.r, c: chosen.c } };
}

module.exports = {
  id: 'battleship',
  chooseAction,
};
