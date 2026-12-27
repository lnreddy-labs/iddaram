'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const memory = require('../../server/games/memory');
const { GameRegistry } = require('../../server/gameRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

function makeControlledState(symbols, overrides = {}) {
  const cards = symbols.map((symbol, id) => ({ id, symbol, matchedBy: null }));
  return {
    status: 'playing',
    starterSeat: 0,
    turnSeat: 0,
    winnerSeat: null,
    winnerSeats: [],
    isTie: false,
    summary: '',
    gridSize: '4x4',
    deck: 'cozy',
    rows: 4,
    cols: 4,
    totalPairs: symbols.length / 2,
    cards,
    flippedIndices: [],
    scores: [0, 0],
    streaks: [0, 0],
    bestStreaks: [0, 0],
    matchedPairs: 0,
    turnCount: 0,
    lastPair: null,
    roundNumber: 1,
    ...overrides,
  };
}

test('memory plugin exports required metadata, defaults, and settingSchema', () => {
  assert.equal(memory.id, 'memory');
  assert.equal(memory.meta.id, 'memory');
  assert.equal(memory.meta.name, 'Memory Match');
  assert.equal(memory.meta.icon, '🃏');
  assert.equal(memory.meta.accent, 'plum');
  assert.deepEqual(memory.meta.category, ['Quick', 'Classic']);
  assert.equal(memory.meta.supportsUndo, false);
  assert.equal(memory.meta.supportsTimer, true);
  assert.equal(memory.meta.order, 16);

  assert.deepEqual(memory.defaultSettings, { gridSize: '4x4', deck: 'cozy' });
  assert.ok(Array.isArray(memory.settingSchema));
  assert.deepEqual(
    memory.settingSchema.map((f) => f.key),
    ['gridSize', 'deck']
  );

  // validateSettings normalizes invalid inputs cleanly
  assert.deepEqual(memory.validateSettings({}), { gridSize: '4x4', deck: 'cozy' });
  assert.deepEqual(memory.validateSettings({ gridSize: '6x6', deck: 'animals' }), {
    gridSize: '6x6',
    deck: 'animals',
  });
  assert.deepEqual(memory.validateSettings({ gridSize: '9x9', deck: 'invalid' }), {
    gridSize: '4x4',
    deck: 'cozy',
  });
});

test('all 3 grid sizes (4x4, 4x5, 6x6) and all decks generate exact valid card pairs', () => {
  const cases = [
    { gridSize: '4x4', deck: 'cozy', expectedCards: 16, expectedPairs: 8, rows: 4, cols: 4 },
    { gridSize: '4x5', deck: 'animals', expectedCards: 20, expectedPairs: 10, rows: 4, cols: 5 },
    { gridSize: '6x6', deck: 'food', expectedCards: 36, expectedPairs: 18, rows: 6, cols: 6 },
    { gridSize: '6x6', deck: 'wardrobe', expectedCards: 36, expectedPairs: 18, rows: 6, cols: 6 },
    { gridSize: '6x6', deck: 'numbers', expectedCards: 36, expectedPairs: 18, rows: 6, cols: 6 },
    { gridSize: '6x6', deck: 'travel', expectedCards: 36, expectedPairs: 18, rows: 6, cols: 6 },
    { gridSize: '6x6', deck: 'nature', expectedCards: 36, expectedPairs: 18, rows: 6, cols: 6 },
  ];

  // Every deck must have at least 18 unique symbols to support 6x6 boards
  for (const deckKey of memory.ALLOWED_DECKS) {
    const pool = memory.DECKS[deckKey];
    assert.ok(Array.isArray(pool) && pool.length >= 18, `Deck ${deckKey} has >= 18 symbols`);
    assert.equal(new Set(pool).size, pool.length, `Deck ${deckKey} has all unique symbols`);
  }

  for (const cfg of cases) {
    const state = memory.initState({
      settings: { gridSize: cfg.gridSize, deck: cfg.deck },
      starterSeat: 0,
      roundNumber: 1,
    });

    assert.equal(state.cards.length, cfg.expectedCards);
    assert.equal(state.totalPairs, cfg.expectedPairs);
    assert.equal(state.rows, cfg.rows);
    assert.equal(state.cols, cfg.cols);

    const counts = new Map();
    const deckSet = new Set(memory.DECKS[cfg.deck]);
    state.cards.forEach((card, idx) => {
      assert.equal(card.id, idx);
      assert.equal(card.matchedBy, null);
      assert.ok(deckSet.has(card.symbol), `Symbol ${card.symbol} belongs to deck ${cfg.deck}`);
      counts.set(card.symbol, (counts.get(card.symbol) || 0) + 1);
    });

    assert.equal(counts.size, cfg.expectedPairs);
    for (const [sym, count] of counts.entries()) {
      assert.equal(count, 2, `Symbol ${sym} appears exactly twice`);
    }
  }
});

test('anti-cheat: serializeForPlayer hides symbols for unmatched face-down cards', () => {
  const state = makeControlledState(['☕', '☕', '🥐', '🥐', '🕯️', '🕯️']);

  // Initially all cards face-down => all symbols null
  const initialView0 = memory.serializeForPlayer(state, 0);
  const initialView1 = memory.serializeForPlayer(state, 1);
  assert.ok(initialView0.cards.every((c) => c.symbol === null));
  assert.ok(initialView1.cards.every((c) => c.symbol === null));

  // Flip card 0 => only card 0 reveals its symbol to both players
  const afterFlip1 = memory.handleAction({
    state,
    seat: 0,
    action: 'flip',
    payload: { index: 0 },
    players: PLAYERS,
  });
  assert.equal(afterFlip1.finished, false);
  assert.equal(afterFlip1.state.turnSeat, 0);
  assert.deepEqual(afterFlip1.state.flippedIndices, [0]);

  const v0 = memory.serializeForPlayer(afterFlip1.state, 0);
  const v1 = memory.serializeForPlayer(afterFlip1.state, 1);
  assert.equal(v0.cards[0].symbol, '☕');
  assert.equal(v1.cards[0].symbol, '☕');
  for (let i = 1; i < 6; i += 1) {
    assert.equal(v0.cards[i].symbol, null);
    assert.equal(v1.cards[i].symbol, null);
  }

  // Match card 1 => cards 0 & 1 stay visible; cards 2..5 stay null
  const afterMatch = memory.handleAction({
    state: afterFlip1.state,
    seat: 0,
    action: 'flip',
    payload: { index: 1 },
    players: PLAYERS,
  });
  const vm = memory.serializeForPlayer(afterMatch.state, 0);
  assert.equal(vm.cards[0].symbol, '☕');
  assert.equal(vm.cards[1].symbol, '☕');
  for (let i = 2; i < 6; i += 1) {
    assert.equal(vm.cards[i].symbol, null);
  }

  // Mismatch card 2 & card 4 => cards 2 & 4 are face-down again (symbol === null in cards[]),
  // while lastPair carries the mismatch reveal symbols
  const f3 = memory.handleAction({ state: afterMatch.state, seat: 0, action: 'flip', payload: { index: 2 }, players: PLAYERS });
  const f4 = memory.handleAction({ state: f3.state, seat: 0, action: 'flip', payload: { index: 4 }, players: PLAYERS });
  const vMiss = memory.serializeForPlayer(f4.state, 1);
  assert.equal(vMiss.cards[2].symbol, null);
  assert.equal(vMiss.cards[4].symbol, null);
  assert.equal(vMiss.lastPair.matched, false);
  assert.deepEqual(vMiss.lastPair.indices, [2, 4]);
  assert.deepEqual(vMiss.lastPair.symbols, ['🥐', '🕯️']);
});

test('match grants bonus turn, increments score & combo streaks, and tracks bestStreaks', () => {
  let state = makeControlledState(['☕', '☕', '🥐', '🥐', '🕯️', '🕯️']);

  // First match by seat 0
  state = memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 0 }, players: PLAYERS }).state;
  const r1 = memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 1 }, players: PLAYERS });
  assert.equal(r1.finished, false);
  assert.equal(r1.event.type, 'match');
  assert.equal(r1.state.turnSeat, 0); // bonus turn!
  assert.deepEqual(r1.state.flippedIndices, []);
  assert.deepEqual(r1.state.scores, [1, 0]);
  assert.deepEqual(r1.state.streaks, [1, 0]);
  assert.deepEqual(r1.state.bestStreaks, [1, 0]);
  assert.equal(r1.state.cards[0].matchedBy, 0);
  assert.equal(r1.state.cards[1].matchedBy, 0);
  assert.equal(r1.state.lastPair.matched, true);
  assert.equal(r1.state.lastPair.symbol, '☕');
  assert.equal(r1.state.lastPair.streak, 1);
  assert.equal(r1.state.lastPair.bySeat, 0);

  // Second consecutive match by seat 0 => streak x2!
  state = memory.handleAction({ state: r1.state, seat: 0, action: 'flip', payload: { index: 2 }, players: PLAYERS }).state;
  const r2 = memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 3 }, players: PLAYERS });
  assert.equal(r2.finished, false);
  assert.equal(r2.state.turnSeat, 0);
  assert.deepEqual(r2.state.scores, [2, 0]);
  assert.deepEqual(r2.state.streaks, [2, 0]);
  assert.deepEqual(r2.state.bestStreaks, [2, 0]);
  assert.equal(r2.state.lastPair.streak, 2);
});

test('mismatch resets streak, populates lastPair symbols, and swaps turn to opponent', () => {
  let state = makeControlledState(['☕', '🥐', '☕', '🥐'], {
    streaks: [3, 0],
    bestStreaks: [3, 0],
  });

  const f1 = memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 0 }, players: PLAYERS });
  assert.equal(f1.state.turnSeat, 0);

  const f2 = memory.handleAction({ state: f1.state, seat: 0, action: 'flip', payload: { index: 1 }, players: PLAYERS });
  assert.equal(f2.finished, false);
  assert.equal(f2.event.type, 'mismatch');
  assert.equal(f2.state.turnSeat, 1);
  assert.deepEqual(f2.state.flippedIndices, []);
  assert.deepEqual(f2.state.streaks, [0, 0]);
  assert.deepEqual(f2.state.bestStreaks, [3, 0]); // preserved!
  assert.equal(f2.state.cards[0].matchedBy, null);
  assert.equal(f2.state.cards[1].matchedBy, null);
  assert.equal(f2.state.lastPair.matched, false);
  assert.deepEqual(f2.state.lastPair.indices, [0, 1]);
  assert.deepEqual(f2.state.lastPair.symbols, ['☕', '🥐']);
  assert.equal(f2.state.lastPair.bySeat, 0);
  assert.equal(typeof f2.state.lastPair.ts, 'number');
});

test('full game finishes cleanly with a clear winner and reveals all cards', () => {
  let state = makeControlledState(['☕', '☕', '🥐', '🥐', '🕯️', '🕯️']);

  // Seat 0 matches pair 0 (0,1)
  state = memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 0 }, players: PLAYERS }).state;
  state = memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 1 }, players: PLAYERS }).state;
  // Seat 0 mismatches (2,4) -> turn goes to seat 1
  state = memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 2 }, players: PLAYERS }).state;
  state = memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 4 }, players: PLAYERS }).state;
  assert.equal(state.turnSeat, 1);

  // Seat 1 matches pair 1 (2,3) and pair 2 (4,5) -> wins 2-1!
  state = memory.handleAction({ state, seat: 1, action: 'flip', payload: { index: 2 }, players: PLAYERS }).state;
  state = memory.handleAction({ state, seat: 1, action: 'flip', payload: { index: 3 }, players: PLAYERS }).state;
  state = memory.handleAction({ state, seat: 1, action: 'flip', payload: { index: 4 }, players: PLAYERS }).state;
  const finish = memory.handleAction({ state, seat: 1, action: 'flip', payload: { index: 5 }, players: PLAYERS });

  assert.equal(finish.finished, true);
  assert.equal(finish.state.status, 'finished');
  assert.equal(finish.state.turnSeat, null);
  assert.equal(finish.result.winnerSeat, 1);
  assert.equal(finish.result.isTie, false);
  assert.deepEqual(finish.state.winnerSeats, [1]);
  assert.deepEqual(finish.state.scores, [1, 2]);
  assert.match(finish.result.summary, /Priya wins 2–1 pairs/);

  const finalView = memory.serializeForPlayer(finish.state, 0);
  assert.ok(finalView.cards.every((c) => typeof c.symbol === 'string' && c.symbol.length > 0));
});

test('full game detects tie when both players finish with equal pairs', () => {
  let state = makeControlledState(['☕', '☕', '🥐', '🥐']);

  // Seat 0 matches pair 0 (0,1), then wait: seat 0 keeps turn -> let's test seat 0 mismatching first
  state = makeControlledState(['☕', '🥐', '☕', '🥐']);
  // Seat 0 matches (0,2)
  state = memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 0 }, players: PLAYERS }).state;
  state = memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 2 }, players: PLAYERS }).state;
  // Give seat 1 the turn with 1 pair left so seat 1 ties 1-1
  state = { ...state, turnSeat: 1 };
  state = memory.handleAction({ state, seat: 1, action: 'flip', payload: { index: 1 }, players: PLAYERS }).state;
  const finish = memory.handleAction({ state, seat: 1, action: 'flip', payload: { index: 3 }, players: PLAYERS });

  assert.equal(finish.finished, true);
  assert.equal(finish.state.status, 'finished');
  assert.equal(finish.result.winnerSeat, null);
  assert.equal(finish.result.isTie, true);
  assert.deepEqual(finish.state.winnerSeats, [0, 1]);
  assert.deepEqual(finish.state.scores, [1, 1]);
  assert.match(finish.result.summary, /All tied at 1–1 pairs/);
});

test('invalid flips are rejected cleanly', () => {
  let state = makeControlledState(['☕', '☕', '🥐', '🥐']);
  // Match pair 0 so cards 0 & 1 are matched
  state = memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 0 }, players: PLAYERS }).state;
  state = memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 1 }, players: PLAYERS }).state;
  // Flip card 2 so it is currently flipped
  state = memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 2 }, players: PLAYERS }).state;

  // Unknown action
  assert.ok(memory.handleAction({ state, seat: 0, action: 'peek', payload: { index: 3 } }).error);
  // Wrong turn
  assert.ok(memory.handleAction({ state, seat: 1, action: 'flip', payload: { index: 3 } }).error);
  // Invalid seat
  assert.ok(memory.handleAction({ state, seat: 2, action: 'flip', payload: { index: 3 } }).error);
  // Out-of-bounds / non-integer index
  assert.ok(memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: -1 } }).error);
  assert.ok(memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 4 } }).error);
  assert.ok(memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 1.5 } }).error);
  assert.ok(memory.handleAction({ state, seat: 0, action: 'flip', payload: {} }).error);
  // Already matched card
  assert.ok(memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 0 } }).error);
  // Already flipped card (double-flip same card)
  assert.ok(memory.handleAction({ state, seat: 0, action: 'flip', payload: { index: 2 } }).error);
  // Finished game
  const finishedState = { ...state, status: 'finished', turnSeat: null };
  assert.ok(memory.handleAction({ state: finishedState, seat: 0, action: 'flip', payload: { index: 3 } }).error);
});

test('memory plugin integrates cleanly with GameRegistry and HubRoomManager', () => {
  const registry = new GameRegistry();
  assert.equal(registry.has('memory'), true);
  const metaList = registry.listMeta();
  const meta = metaList.find((g) => g.id === 'memory');
  assert.ok(meta);
  assert.equal(meta.name, 'Memory Match');
  assert.equal(meta.accent, 'plum');

  const rooms = new HubRoomManager(registry);
  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  const { player: p1 } = rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });

  const start = rooms.startGame(room.code, p0.token, 'memory', { gridSize: '4x5', deck: 'animals' });
  assert.equal(start.gameId, 'memory');
  assert.deepEqual(room.gameSettings, { gridSize: '4x5', deck: 'animals' });

  // Before flipping, all 20 cards are hidden in serialized view
  const initial0 = rooms.serializeForPlayer(room, 0);
  assert.equal(initial0.game.state.cards.length, 20);
  assert.ok(initial0.game.state.cards.every((c) => c.symbol === null));

  // Find a matching pair in authoritative state and play it via HubRoomManager
  const rawCards = room.currentGame.state.cards;
  const targetSym = rawCards[0].symbol;
  const pairIdx = rawCards.findIndex((c, i) => i > 0 && c.symbol === targetSym);
  assert.ok(pairIdx > 0);

  const flip1 = rooms.handleGameAction(room.code, p0.token, 'flip', { index: 0 });
  assert.equal(flip1.finished, false);
  assert.equal(room.currentGame.state.turnSeat, 0);

  const midView1 = rooms.serializeForPlayer(room, 1);
  assert.equal(midView1.game.state.cards[0].symbol, targetSym);
  assert.equal(midView1.game.state.cards[pairIdx].symbol, null);

  const flip2 = rooms.handleGameAction(room.code, p0.token, 'flip', { index: pairIdx });
  assert.equal(flip2.finished, false);
  assert.equal(flip2.event.type, 'match');
  assert.equal(room.currentGame.state.turnSeat, 0); // bonus turn
  assert.deepEqual(room.currentGame.state.scores, [1, 0]);
  assert.deepEqual(room.currentGame.state.streaks, [1, 0]);

  // Now pick a guaranteed mismatch so turn passes to p1
  const unmatchedIndices = rawCards
    .map((c, i) => ({ c, i }))
    .filter(({ i }) => i !== 0 && i !== pairIdx);
  const firstUn = unmatchedIndices[0];
  const diffUn = unmatchedIndices.find(({ c }) => c.symbol !== firstUn.c.symbol);

  rooms.handleGameAction(room.code, p0.token, 'flip', { index: firstUn.i });
  const missRes = rooms.handleGameAction(room.code, p0.token, 'flip', { index: diffUn.i });
  assert.equal(missRes.event.type, 'mismatch');
  assert.equal(room.currentGame.state.turnSeat, 1);

  const afterMiss0 = rooms.serializeForPlayer(room, 0);
  assert.equal(afterMiss0.game.state.cards[firstUn.i].symbol, null);
  assert.equal(afterMiss0.game.state.cards[diffUn.i].symbol, null);
  assert.equal(afterMiss0.game.state.lastPair.matched, false);
  assert.deepEqual(afterMiss0.game.state.lastPair.symbols, [firstUn.c.symbol, diffUn.c.symbol]);

  // Player 1 can now flip
  const p1Flip = rooms.handleGameAction(room.code, p1.token, 'flip', { index: firstUn.i });
  assert.equal(p1Flip.error, undefined);
  assert.deepEqual(room.currentGame.state.flippedIndices, [firstUn.i]);
});
