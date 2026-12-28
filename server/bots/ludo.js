'use strict';

const RING_SIZE = 52;
const HOME_STRETCH_START = 51;
const HOME_POS = 56;
const START_OFFSETS = [0, 26];
const SAFE_SET = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

function randomPick(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function getGlobalIndex(seat, pos) {
  if (pos < 0 || pos >= HOME_STRETCH_START) return null;
  const offset = START_OFFSETS[seat] ?? 0;
  return (offset + pos) % RING_SIZE;
}

function getMovableTokens(seatTokens, dice) {
  if (!Array.isArray(seatTokens) || !Number.isInteger(dice) || dice < 1 || dice > 6) {
    return [];
  }
  const movable = [];
  for (let i = 0; i < seatTokens.length; i += 1) {
    const pos = seatTokens[i];
    if (pos === -1) {
      if (dice === 6) movable.push(i);
    } else if (pos >= 0 && pos < HOME_POS && pos + dice <= HOME_POS) {
      movable.push(i);
    }
  }
  return movable;
}

function countCapturesAt(globalIdx, oppTokens, oppSeat) {
  if (globalIdx === null || SAFE_SET.has(globalIdx)) return { count: 0, maxOppPos: -1 };
  let count = 0;
  let maxOppPos = -1;
  for (let i = 0; i < oppTokens.length; i += 1) {
    const oppPos = oppTokens[i];
    if (oppPos >= 0 && oppPos < HOME_STRETCH_START && getGlobalIndex(oppSeat, oppPos) === globalIdx) {
      count += 1;
      if (oppPos > maxOppPos) maxOppPos = oppPos;
    }
  }
  return { count, maxOppPos };
}

function isThreatenedAt(globalIdx, oppTokens, oppSeat) {
  if (globalIdx === null || SAFE_SET.has(globalIdx)) return false;
  for (let i = 0; i < oppTokens.length; i += 1) {
    const oppPos = oppTokens[i];
    if (oppPos < 0 || oppPos >= HOME_STRETCH_START) continue;
    const oppGlobal = getGlobalIndex(oppSeat, oppPos);
    const dist = (globalIdx - oppGlobal + RING_SIZE) % RING_SIZE;
    if (dist >= 1 && dist <= 6) {
      return true;
    }
  }
  return false;
}

function countTargetsInRange(globalIdx, oppTokens, oppSeat) {
  if (globalIdx === null) return 0;
  let count = 0;
  for (let i = 0; i < oppTokens.length; i += 1) {
    const oppPos = oppTokens[i];
    if (oppPos < 0 || oppPos >= HOME_STRETCH_START) continue;
    const oppGlobal = getGlobalIndex(oppSeat, oppPos);
    if (SAFE_SET.has(oppGlobal)) continue;
    const dist = (oppGlobal - globalIdx + RING_SIZE) % RING_SIZE;
    if (dist >= 1 && dist <= 6) {
      count += 1;
    }
  }
  return count;
}

function chooseMediumToken(myTokens, oppTokens, seat, oppSeat, movable, dice, rng) {
  const captures = [];
  const homeMoves = [];
  const exitYard = [];

  for (let i = 0; i < movable.length; i += 1) {
    const idx = movable[i];
    const fromPos = myTokens[idx];
    const toPos = fromPos === -1 ? 0 : fromPos + dice;
    if (toPos === HOME_POS) {
      homeMoves.push(idx);
      continue;
    }
    const toGlobal = getGlobalIndex(seat, toPos);
    if (countCapturesAt(toGlobal, oppTokens, oppSeat).count > 0) {
      captures.push(idx);
      continue;
    }
    if (fromPos === -1) {
      exitYard.push(idx);
    }
  }

  if (homeMoves.length) return randomPick(homeMoves, rng);
  if (captures.length) return randomPick(captures, rng);
  if (exitYard.length) return randomPick(exitYard, rng);

  // Advance furthest movable token
  let bestPos = -2;
  let bestTokens = [];
  for (let i = 0; i < movable.length; i += 1) {
    const idx = movable[i];
    const pos = myTokens[idx];
    if (pos > bestPos) {
      bestPos = pos;
      bestTokens = [idx];
    } else if (pos === bestPos) {
      bestTokens.push(idx);
    }
  }
  return randomPick(bestTokens, rng);
}

function scoreHardToken(myTokens, oppTokens, seat, oppSeat, tokenIdx, dice) {
  const fromPos = myTokens[tokenIdx];
  const toPos = fromPos === -1 ? 0 : fromPos + dice;
  const fromGlobal = getGlobalIndex(seat, fromPos);
  const toGlobal = getGlobalIndex(seat, toPos);

  let score = 0;

  // Reaching home (and winning if last token!)
  if (toPos === HOME_POS) {
    score += 1000;
    const allOthersHome = myTokens.every((p, i) => i === tokenIdx || p === HOME_POS);
    if (allOthersHome) score += 10000;
    return score;
  }

  // Capturing opponent token(s)
  const cap = countCapturesAt(toGlobal, oppTokens, oppSeat);
  if (cap.count > 0) {
    score += 850 * cap.count + Math.max(0, cap.maxOppPos) * 6;
  }

  // Leaving yard on 6
  if (fromPos === -1) {
    score += 420;
  }

  // Entering or advancing inside safe home stretch
  if (fromPos < HOME_STRETCH_START && toPos >= HOME_STRETCH_START) {
    score += 320;
  } else if (toPos >= HOME_STRETCH_START) {
    score += 60 + toPos * 2;
  }

  // Safe star square bonus
  if (toGlobal !== null && SAFE_SET.has(toGlobal)) {
    score += 180;
  }

  // Safety delta: reward escaping danger, penalize stepping into danger
  const wasThreatened = fromGlobal !== null && isThreatenedAt(fromGlobal, oppTokens, oppSeat);
  const willBeThreatened = toGlobal !== null && isThreatenedAt(toGlobal, oppTokens, oppSeat);
  if (wasThreatened && !willBeThreatened) {
    score += 120 + Math.max(0, fromPos) * 4;
  }
  if (willBeThreatened) {
    score -= 110 + Math.max(0, toPos) * 4;
  }

  // Mild stalking bonus when closing within 1-6 behind a vulnerable opponent token
  if (toGlobal !== null && cap.count === 0) {
    score += countTargetsInRange(toGlobal, oppTokens, oppSeat) * 28;
  }

  // General forward progress
  score += toPos * 1.5;

  return score;
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (seat !== 0 && seat !== 1) return null;
  if (viewState.turnSeat !== seat) return null;

  if (viewState.phase === 'roll') {
    return {
      action: 'roll',
      payload: {},
    };
  }

  if (viewState.phase !== 'move') return null;

  const myTokens = Array.isArray(viewState.tokens?.[seat]) ? viewState.tokens[seat] : [];
  const oppSeat = seat === 0 ? 1 : 0;
  const oppTokens = Array.isArray(viewState.tokens?.[oppSeat]) ? viewState.tokens[oppSeat] : [];
  const dice = viewState.dice;

  const movable = Array.isArray(viewState.movableTokens) && viewState.movableTokens.length > 0
    ? viewState.movableTokens.slice()
    : getMovableTokens(myTokens, dice);

  if (!movable.length) return null;
  if (movable.length === 1) {
    return { action: 'move', payload: { tokenIdx: movable[0] } };
  }

  let tokenIdx;
  if (difficulty === 'easy') {
    tokenIdx = randomPick(movable, rng);
  } else if (difficulty === 'hard') {
    let bestScore = -Infinity;
    let bestTokens = [];
    for (let i = 0; i < movable.length; i += 1) {
      const idx = movable[i];
      const score = scoreHardToken(myTokens, oppTokens, seat, oppSeat, idx, dice);
      if (score > bestScore + 1e-9) {
        bestScore = score;
        bestTokens = [idx];
      } else if (Math.abs(score - bestScore) <= 1e-9) {
        bestTokens.push(idx);
      }
    }
    tokenIdx = randomPick(bestTokens, rng);
  } else {
    tokenIdx = chooseMediumToken(myTokens, oppTokens, seat, oppSeat, movable, dice, rng);
  }

  if (tokenIdx === null || tokenIdx === undefined) {
    tokenIdx = movable[0];
  }

  return {
    action: 'move',
    payload: { tokenIdx },
  };
}

module.exports = {
  id: 'ludo',
  chooseAction,
};
