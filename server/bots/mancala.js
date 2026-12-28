'use strict';

const STORE_0 = 6;
const STORE_1 = 13;
const TOTAL_PITS = 14;

function ownStoreFor(seat) {
  return seat === 0 ? STORE_0 : STORE_1;
}

function oppStoreFor(seat) {
  return seat === 0 ? STORE_1 : STORE_0;
}

function ownRangeFor(seat) {
  return seat === 0 ? [0, 5] : [7, 12];
}

function isOwnPit(seat, pit) {
  if (seat === 0) return pit >= 0 && pit <= 5;
  return pit >= 7 && pit <= 12;
}

function oppositePitOf(pit) {
  return 12 - pit;
}

function sideSum(pits, seat) {
  const [start, end] = ownRangeFor(seat);
  let total = 0;
  for (let i = start; i <= end; i += 1) {
    total += pits[i];
  }
  return total;
}

function pickRandom(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function getLegalPits(pits, seat) {
  const [start, end] = ownRangeFor(seat);
  const legal = [];
  for (let i = start; i <= end; i += 1) {
    if (pits[i] > 0) legal.push(i);
  }
  return legal;
}

function simulateSow(pitsInput, seat, pit) {
  const pits = pitsInput.slice();
  let seeds = pits[pit];
  pits[pit] = 0;

  const ownStore = ownStoreFor(seat);
  const oppStore = oppStoreFor(seat);
  let idx = pit;

  while (seeds > 0) {
    idx = (idx + 1) % TOTAL_PITS;
    if (idx === oppStore) continue;
    pits[idx] += 1;
    seeds -= 1;
  }

  let capturedCount = 0;
  if (isOwnPit(seat, idx) && pits[idx] === 1) {
    const oppPit = oppositePitOf(idx);
    const oppSeeds = pits[oppPit];
    if (oppSeeds > 0) {
      capturedCount = 1 + oppSeeds;
      pits[ownStore] += capturedCount;
      pits[idx] = 0;
      pits[oppPit] = 0;
    }
  }

  const p0Remaining = sideSum(pits, 0);
  const p1Remaining = sideSum(pits, 1);
  let finished = false;

  if (p0Remaining === 0 || p1Remaining === 0) {
    finished = true;
    if (p0Remaining > 0) {
      for (let i = 0; i <= 5; i += 1) pits[i] = 0;
      pits[STORE_0] += p0Remaining;
    }
    if (p1Remaining > 0) {
      for (let i = 7; i <= 12; i += 1) pits[i] = 0;
      pits[STORE_1] += p1Remaining;
    }
  }

  const extraTurn = !finished && idx === ownStore;
  const nextSeat = finished ? null : extraTurn ? seat : (seat === 0 ? 1 : 0);

  return {
    pits,
    nextSeat,
    extraTurn,
    capturedCount,
    finished,
  };
}

function evaluatePosition(pits, perspective) {
  const ownStore = ownStoreFor(perspective);
  const oppStore = oppStoreFor(perspective);
  const opp = perspective === 0 ? 1 : 0;

  const storeDiff = pits[ownStore] - pits[oppStore];
  const sideDiff = sideSum(pits, perspective) - sideSum(pits, opp);

  return storeDiff * 4 + sideDiff;
}

function search(pits, seat, perspective, depth, alpha, beta) {
  const opp = perspective === 0 ? 1 : 0;
  const legal = getLegalPits(pits, seat);

  if (!legal.length || depth <= 0) {
    return evaluatePosition(pits, perspective);
  }

  const maximizing = seat === perspective;
  let best = maximizing ? -Infinity : Infinity;

  for (const pit of legal) {
    const sim = simulateSow(pits, seat, pit);
    let score;

    if (sim.finished) {
      const diff = sim.pits[ownStoreFor(perspective)] - sim.pits[oppStoreFor(perspective)];
      score = diff > 0 ? 10000 + diff : diff < 0 ? -10000 + diff : 0;
    } else {
      // Decrement depth by 1 even on extra turns (bounded lookahead keeps bot snappy).
      score = search(sim.pits, sim.nextSeat, perspective, depth - 1, alpha, beta);
    }

    if (maximizing) {
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    } else {
      if (score < best) best = score;
      if (score < beta) beta = score;
      if (alpha >= beta) break;
    }
  }

  // Fallback safety if perspective side somehow differs
  if (best === Infinity || best === -Infinity) {
    return simFallback(pits, perspective, opp);
  }
  return best;
}

function simFallback(pits, perspective) {
  return evaluatePosition(pits, perspective);
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (viewState.turnSeat !== seat) return null;

  const pits = viewState.pits;
  if (!Array.isArray(pits) || pits.length !== TOTAL_PITS) return null;

  const legal = getLegalPits(pits, seat);
  if (!legal.length) return null;

  const level = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'medium';

  if (level === 'easy' || legal.length === 1) {
    return { action: 'sow', payload: { pit: pickRandom(legal, rng) } };
  }

  if (level === 'medium') {
    const extraTurns = [];
    let bestCapture = 0;
    let capturePits = [];

    for (const pit of legal) {
      const sim = simulateSow(pits, seat, pit);
      if (sim.extraTurn) {
        extraTurns.push(pit);
      }
      if (sim.capturedCount > bestCapture) {
        bestCapture = sim.capturedCount;
        capturePits = [pit];
      } else if (sim.capturedCount === bestCapture && bestCapture > 0) {
        capturePits.push(pit);
      }
    }

    if (extraTurns.length) {
      // Prefer the pit closest to own store (highest index) to chain more free turns.
      const chosen = extraTurns[extraTurns.length - 1];
      return { action: 'sow', payload: { pit: chosen } };
    }
    if (capturePits.length) {
      return { action: 'sow', payload: { pit: pickRandom(capturePits, rng) } };
    }
    return { action: 'sow', payload: { pit: pickRandom(legal, rng) } };
  }

  // hard: 3-ply lookahead optimizing store delta
  const depth = 3;
  let bestScore = -Infinity;
  let bestPits = [];

  for (const pit of legal) {
    const sim = simulateSow(pits, seat, pit);
    let score;
    if (sim.finished) {
      const diff = sim.pits[ownStoreFor(seat)] - sim.pits[oppStoreFor(seat)];
      score = diff > 0 ? 10000 + diff : diff < 0 ? -10000 + diff : 0;
    } else {
      score = search(sim.pits, sim.nextSeat, seat, depth - 1, -Infinity, Infinity);
    }

    if (score > bestScore) {
      bestScore = score;
      bestPits = [pit];
    } else if (score === bestScore) {
      bestPits.push(pit);
    }
  }

  return { action: 'sow', payload: { pit: pickRandom(bestPits, rng) } };
}

module.exports = {
  id: 'mancala',
  chooseAction,
};
