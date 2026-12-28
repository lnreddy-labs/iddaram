'use strict';

// Fair-play per-seat memory store keyed by seat + game identity.
// Stores ONLY card symbols explicitly revealed via viewState (currently flipped or lastPair).
const MEMORY_CACHE = new Map();
const MAX_CACHE_ENTRIES = 1000;

function pickRandom(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function getCacheKey(viewState, seat, roomCode) {
  const scope = roomCode ? String(roomCode) : 'default';
  const grid = viewState.gridSize || `${viewState.rows || 4}x${viewState.cols || 4}`;
  const deck = viewState.deck || 'default';
  const round = viewState.roundNumber || 1;
  return `${scope}:${seat}:${grid}:${deck}:${round}`;
}

function getMemory(viewState, seat, roomCode) {
  const key = getCacheKey(viewState, seat, roomCode);
  const cards = viewState.cards || [];
  const turnCount = viewState.turnCount || 0;
  const matchedPairs = viewState.matchedPairs || 0;
  const flipped = Array.isArray(viewState.flippedIndices) ? viewState.flippedIndices : [];
  const isFreshStart = turnCount === 0 && matchedPairs === 0 && !viewState.lastPair && flipped.length <= 1;

  let entry = MEMORY_CACHE.get(key);
  const shouldReset =
    !entry ||
    entry.cardCount !== cards.length ||
    turnCount < entry.lastTurnCount ||
    matchedPairs < entry.lastMatchedPairs ||
    isFreshStart;

  if (shouldReset) {
    entry = {
      cardCount: cards.length,
      lastTurnCount: turnCount,
      lastMatchedPairs: matchedPairs,
      // Ordered map: cardIndex -> { symbol, seenAt }
      seen: new Map(),
      clock: 0,
    };
    if (MEMORY_CACHE.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = MEMORY_CACHE.keys().next().value;
      if (oldestKey !== undefined) MEMORY_CACHE.delete(oldestKey);
    }
    MEMORY_CACHE.set(key, entry);
  } else {
    entry.lastTurnCount = turnCount;
    entry.lastMatchedPairs = matchedPairs;
  }

  // Verify no stale memory from a restarted identical game (same turnCount/deck/round).
  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i];
    if (card && card.symbol !== null && card.symbol !== undefined) {
      const prev = entry.seen.get(i);
      if (prev && prev.symbol !== card.symbol) {
        entry.seen.clear();
        entry.clock = 0;
        break;
      }
    }
  }

  return entry;
}

function remember(entry, index, symbol) {
  if (!Number.isInteger(index) || index < 0 || index >= entry.cardCount) return;
  if (symbol === null || symbol === undefined) return;
  entry.clock += 1;
  entry.seen.set(index, { symbol, seenAt: entry.clock });
}

function recordVisibleCards(entry, viewState) {
  const cards = viewState.cards || [];

  // 1. Currently visible face-up cards (flipped or matched).
  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i];
    if (card && card.matchedBy === null && card.symbol !== null && card.symbol !== undefined) {
      remember(entry, i, card.symbol);
    }
  }

  // 2. Last mismatched pair symbols revealed to both players.
  const lp = viewState.lastPair;
  if (lp && Array.isArray(lp.indices)) {
    if (lp.matched === false && Array.isArray(lp.symbols)) {
      for (let i = 0; i < lp.indices.length; i += 1) {
        const idx = lp.indices[i];
        const sym = lp.symbols[i];
        if (cards[idx] && cards[idx].matchedBy === null) {
          remember(entry, idx, sym);
        }
      }
    } else if (lp.matched === true) {
      for (const idx of lp.indices) {
        entry.seen.delete(idx);
      }
    }
  }

  // 3. Remove any matched cards from active memory.
  for (let i = 0; i < cards.length; i += 1) {
    if (cards[i] && cards[i].matchedBy !== null) {
      entry.seen.delete(i);
    }
  }
}

function getRecallMap(entry, difficulty) {
  // Returns Map<index, symbol> respecting difficulty memory window.
  if (difficulty === 'hard') {
    const out = new Map();
    for (const [idx, info] of entry.seen.entries()) {
      out.set(idx, info.symbol);
    }
    return out;
  }

  if (difficulty === 'medium') {
    // Remember only the 6 most recently seen unmatched cards.
    const recent = [...entry.seen.entries()]
      .sort((a, b) => b[1].seenAt - a[1].seenAt)
      .slice(0, 6);
    const out = new Map();
    for (const [idx, info] of recent) {
      out.set(idx, info.symbol);
    }
    return out;
  }

  // easy: only remembers the 2 most recently seen cards.
  const recent = [...entry.seen.entries()]
    .sort((a, b) => b[1].seenAt - a[1].seenAt)
    .slice(0, 2);
  const out = new Map();
  for (const [idx, info] of recent) {
    out.set(idx, info.symbol);
  }
  return out;
}

function chooseAction({ viewState, seat, roomCode, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (viewState.turnSeat !== seat) return null;

  const cards = viewState.cards;
  if (!Array.isArray(cards) || !cards.length) return null;

  const flipped = Array.isArray(viewState.flippedIndices) ? viewState.flippedIndices : [];
  if (flipped.length >= 2) return null;

  const flippedSet = new Set(flipped);
  const available = [];
  for (let i = 0; i < cards.length; i += 1) {
    if (cards[i] && cards[i].matchedBy === null && !flippedSet.has(i)) {
      available.push(i);
    }
  }
  if (!available.length) return null;

  const level = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'medium';

  const entry = getMemory(viewState, seat, roomCode);
  recordVisibleCards(entry, viewState);
  const recalled = getRecallMap(entry, level);

  // Easy: mostly random, occasional match when remembered.
  if (level === 'easy') {
    if (flipped.length === 1 && rng() < 0.25) {
      const firstIdx = flipped[0];
      const firstSym = cards[firstIdx]?.symbol;
      if (firstSym !== null && firstSym !== undefined) {
        const match = available.find((i) => recalled.get(i) === firstSym);
        if (match !== undefined) {
          return { action: 'flip', payload: { index: match } };
        }
      }
    }
    return { action: 'flip', payload: { index: pickRandom(available, rng) } };
  }

  // Flip 2: match the currently flipped card if its partner is remembered.
  if (flipped.length === 1) {
    const firstIdx = flipped[0];
    const firstSym = cards[firstIdx]?.symbol;
    if (firstSym !== null && firstSym !== undefined) {
      const match = available.find((i) => recalled.get(i) === firstSym);
      if (match !== undefined) {
        return { action: 'flip', payload: { index: match } };
      }
    }

    const unknown = available.filter((i) => !recalled.has(i));
    const pool = unknown.length ? unknown : available;
    return { action: 'flip', payload: { index: pickRandom(pool, rng) } };
  }

  // Flip 1: if any complete pair is known in memory, flip the first card of it.
  const bySymbol = new Map();
  for (const idx of available) {
    const sym = recalled.get(idx);
    if (sym === undefined) continue;
    if (bySymbol.has(sym)) {
      return { action: 'flip', payload: { index: bySymbol.get(sym) } };
    }
    bySymbol.set(sym, idx);
  }

  // Otherwise flip an unknown card to gather new information.
  const unknown = available.filter((i) => !recalled.has(i));
  const pool = unknown.length ? unknown : available;
  return { action: 'flip', payload: { index: pickRandom(pool, rng) } };
}

function clearRoom(roomCode) {
  if (!roomCode) return;
  const prefix = `${String(roomCode)}:`;
  for (const key of MEMORY_CACHE.keys()) {
    if (key.startsWith(prefix)) {
      MEMORY_CACHE.delete(key);
    }
  }
}

function resetMemory() {
  MEMORY_CACHE.clear();
}

module.exports = {
  id: 'memory',
  chooseAction,
  clearRoom,
  resetMemory,
};
