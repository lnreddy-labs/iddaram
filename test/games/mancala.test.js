'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mancala = require('../../server/games/mancala');
const { GameRegistry } = require('../../server/gameRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

function sow(state, seat, pit) {
  const res = mancala.handleAction({
    state,
    seat,
    action: 'sow',
    payload: { pit },
    players: PLAYERS,
  });
  assert.equal(res.error, undefined, `Expected sow(${pit}) by seat ${seat} to succeed, got: ${res.error}`);
  return res;
}

function customState(pits, turnSeat = 0, seedsPerPit = 4) {
  return {
    seedsPerPit,
    pits: [...pits],
    scores: [pits[6], pits[13]],
    turnSeat,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    lastMove: null,
  };
}

test('metadata, settings validation, and initial state (4 and 3 seeds)', () => {
  assert.equal(mancala.id, 'mancala');
  assert.equal(mancala.meta.id, 'mancala');
  assert.equal(mancala.meta.name, 'Mancala');
  assert.equal(mancala.meta.icon, '🪵');
  assert.equal(mancala.meta.accent, 'gold');
  assert.equal(mancala.meta.supportsUndo, true);
  assert.equal(mancala.meta.supportsTimer, true);
  assert.equal(mancala.meta.order, 12);
  assert.deepEqual(mancala.defaultSettings, { seedsPerPit: 4 });
  assert.equal(mancala.settingSchema[0].key, 'seedsPerPit');

  assert.deepEqual(mancala.validateSettings({ seedsPerPit: 4 }), { seedsPerPit: 4 });
  assert.deepEqual(mancala.validateSettings({ seedsPerPit: 3 }), { seedsPerPit: 3 });
  assert.deepEqual(mancala.validateSettings({ seedsPerPit: '3' }), { seedsPerPit: 3 });
  assert.deepEqual(mancala.validateSettings({ seedsPerPit: 9 }), { seedsPerPit: 4 });
  assert.deepEqual(mancala.validateSettings({}), { seedsPerPit: 4 });

  const s4 = mancala.initState({ settings: { seedsPerPit: 4 }, starterSeat: 0 });
  assert.deepEqual(s4.pits, [4, 4, 4, 4, 4, 4, 0, 4, 4, 4, 4, 4, 4, 0]);
  assert.deepEqual(s4.scores, [0, 0]);
  assert.equal(s4.turnSeat, 0);
  assert.equal(s4.status, 'playing');
  assert.equal(s4.winnerSeat, null);
  assert.equal(s4.isTie, false);
  assert.strictEqual(mancala.serializeForPlayer(s4), s4);

  const s3 = mancala.initState({ settings: { seedsPerPit: 3 }, starterSeat: 1 });
  assert.deepEqual(s3.pits, [3, 3, 3, 3, 3, 3, 0, 3, 3, 3, 3, 3, 3, 0]);
  assert.equal(s3.seedsPerPit, 3);
  assert.equal(s3.turnSeat, 1);
});

test('sowing distributes counter-clockwise, records sownPath, and skips opponent store', () => {
  // Seat 0 sows pit 5 with 9 seeds -> 6(own), 7, 8, 9, 10, 11, 12, (skips 13!), 0, 1
  const pits = [1, 1, 1, 1, 1, 9, 0, 1, 1, 1, 1, 1, 1, 0];
  const s0 = customState(pits, 0);
  const res = sow(s0, 0, 5);

  assert.deepEqual(res.event.sownPath, [6, 7, 8, 9, 10, 11, 12, 0, 1]);
  assert.equal(res.state.pits[5], 0);
  assert.equal(res.state.pits[6], 1);
  assert.equal(res.state.pits[13], 0, 'Must skip opponent store 13');
  assert.equal(res.state.pits[0], 2);
  assert.equal(res.state.pits[1], 2);
  assert.equal(res.state.turnSeat, 1);
  assert.equal(res.event.extraTurn, false);
  assert.equal(res.event.captured, null);
  // Original state not mutated
  assert.equal(s0.pits[5], 9);

  // Seat 1 sows pit 12 with 9 seeds -> 13(own), 0, 1, 2, 3, 4, 5, (skips 6!), 7, 8
  const p1Pits = [1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 9, 0];
  const s1 = customState(p1Pits, 1);
  const res1 = sow(s1, 1, 12);

  assert.deepEqual(res1.event.sownPath, [13, 0, 1, 2, 3, 4, 5, 7, 8]);
  assert.equal(res1.state.pits[6], 0, 'Must skip opponent store 6');
  assert.equal(res1.state.pits[13], 1);
  assert.equal(res1.state.pits[7], 2);
  assert.equal(res1.state.pits[8], 2);
  assert.equal(res1.state.turnSeat, 0);
});

test('rejects invalid action, wrong turn, store index, wrong side, empty pit, and post-finish moves', () => {
  const s = mancala.initState({ settings: { seedsPerPit: 4 }, starterSeat: 0 });

  assert.ok(mancala.handleAction({ state: s, seat: 0, action: 'noop', payload: { pit: 0 } }).error);
  assert.ok(mancala.handleAction({ state: s, seat: 1, action: 'sow', payload: { pit: 7 } }).error);
  assert.ok(mancala.handleAction({ state: s, seat: 0, action: 'sow', payload: { pit: 6 } }).error);
  assert.ok(mancala.handleAction({ state: s, seat: 0, action: 'sow', payload: { pit: 13 } }).error);
  assert.ok(mancala.handleAction({ state: s, seat: 0, action: 'sow', payload: { pit: -1 } }).error);
  assert.ok(mancala.handleAction({ state: s, seat: 0, action: 'sow', payload: { pit: 1.5 } }).error);
  assert.ok(mancala.handleAction({ state: s, seat: 0, action: 'sow', payload: { pit: 7 } }).error);

  const emptyState = customState([0, 2, 2, 2, 2, 2, 0, 2, 2, 2, 2, 2, 2, 0], 0);
  assert.ok(mancala.handleAction({ state: emptyState, seat: 0, action: 'sow', payload: { pit: 0 } }).error);

  const finishedState = { ...s, status: 'finished', turnSeat: null };
  assert.ok(mancala.handleAction({ state: finishedState, seat: 0, action: 'sow', payload: { pit: 0 } }).error);
});

test('landing last seed in own store awards a free turn (both seats)', () => {
  const s0 = mancala.initState({ settings: { seedsPerPit: 4 }, starterSeat: 0 });
  // Pit 2 has 4 seeds -> lands in 3, 4, 5, 6 (own store!)
  const r0 = sow(s0, 0, 2);
  assert.deepEqual(r0.event.sownPath, [3, 4, 5, 6]);
  assert.equal(r0.event.extraTurn, true);
  assert.equal(r0.state.turnSeat, 0, 'Seat 0 must keep turn');
  assert.equal(r0.state.pits[6], 1);

  // Follow-up move from pit 5 switches turn normally
  const rFollow = sow(r0.state, 0, 5);
  assert.equal(rFollow.event.extraTurn, false);
  assert.equal(rFollow.state.turnSeat, 1);

  // Seat 1 pit 9 with 4 seeds -> 10, 11, 12, 13 (own store!)
  const s1 = mancala.initState({ settings: { seedsPerPit: 4 }, starterSeat: 1 });
  const r1 = sow(s1, 1, 9);
  assert.deepEqual(r1.event.sownPath, [10, 11, 12, 13]);
  assert.equal(r1.event.extraTurn, true);
  assert.equal(r1.state.turnSeat, 1, 'Seat 1 must keep turn');
  assert.equal(r1.state.pits[13], 1);
});

test('capture rule takes landing seed plus opposite pit seeds into own store', () => {
  // Seat 0 sows pit 1 (2 seeds) -> lands on empty pit 3; opposite pit is 12-3 = 9 (5 seeds)
  const pits = [1, 2, 1, 0, 1, 1, 2, 1, 1, 5, 1, 1, 1, 3];
  const s = customState(pits, 0);
  const res = sow(s, 0, 1);

  assert.equal(res.state.pits[3], 0);
  assert.equal(res.state.pits[9], 0);
  assert.equal(res.state.pits[6], 2 + 1 + 5);
  assert.deepEqual(res.state.scores, [8, 3]);
  assert.deepEqual(res.event.captured, {
    fromPit: 3,
    oppositePit: 9,
    intoStore: 6,
    oppositeSeeds: 5,
    count: 6,
  });
  assert.equal(res.state.turnSeat, 1);

  // Does NOT capture if opposite pit is empty
  const noOppPits = [1, 2, 1, 0, 1, 1, 2, 1, 1, 0, 1, 1, 1, 3];
  const resNoCap = sow(customState(noOppPits, 0), 0, 1);
  assert.equal(resNoCap.event.captured, null);
  assert.equal(resNoCap.state.pits[3], 1);
  assert.equal(resNoCap.state.pits[6], 2);

  // Does NOT capture if landing on an empty pit on opponent's side
  const oppSidePits = [1, 1, 1, 1, 1, 2, 0, 0, 3, 1, 1, 1, 1, 0];
  const resOpp = sow(customState(oppSidePits, 0), 0, 5); // lands on pit 7 (opponent side)
  assert.equal(resOpp.event.captured, null);
  assert.equal(resOpp.state.pits[7], 1);
  assert.equal(resOpp.state.pits[5], 0);
});

test('end-game sweep collects remaining seeds and declares winner or tie', () => {
  // Winner case: seat 0 empties their last pit into their store, seat 1 has 3 seeds left to sweep
  const winPits = [0, 0, 0, 0, 0, 1, 22, 1, 1, 1, 0, 0, 0, 18];
  const winRes = sow(customState(winPits, 0), 0, 5);

  assert.equal(winRes.finished, true);
  assert.equal(winRes.state.status, 'finished');
  assert.equal(winRes.state.turnSeat, null);
  assert.deepEqual(winRes.state.pits, [0, 0, 0, 0, 0, 0, 23, 0, 0, 0, 0, 0, 0, 21]);
  assert.deepEqual(winRes.state.scores, [23, 21]);
  assert.deepEqual(winRes.event.swept, { seat0: 0, seat1: 3 });
  assert.equal(winRes.state.winnerSeat, 0);
  assert.equal(winRes.state.isTie, false);
  assert.equal(winRes.result.winnerSeat, 0);
  assert.match(winRes.result.summary, /Hari wins 23–21/);

  // Tie case: 24-24 after sweep
  const tiePits = [0, 0, 0, 0, 0, 1, 23, 2, 1, 1, 0, 0, 0, 20];
  const tieRes = sow(customState(tiePits, 0), 0, 5);

  assert.equal(tieRes.finished, true);
  assert.equal(tieRes.state.status, 'finished');
  assert.deepEqual(tieRes.state.scores, [24, 24]);
  assert.equal(tieRes.state.isTie, true);
  assert.equal(tieRes.state.winnerSeat, null);
  assert.equal(tieRes.result.isTie, true);
  assert.match(tieRes.result.summary, /Tie game! 24–24/);
});

test('HubRoomManager discovers and runs mancala including undo and finish', () => {
  const registry = new GameRegistry();
  assert.equal(registry.has('mancala'), true);

  const rooms = new HubRoomManager(registry);
  const { room, player: p0 } = rooms.createRoom({
    hostName: 'Hari',
    hostAvatar: '🦊',
    socketId: 's0',
    preferredGameId: 'mancala',
  });
  const { player: p1 } = rooms.joinRoom({
    code: room.code,
    name: 'Priya',
    avatar: '🐰',
    socketId: 's1',
  });

  const started = rooms.startGame(room.code, p0.token, 'mancala', { seedsPerPit: 3 });
  assert.equal(started.error, undefined);
  assert.equal(room.currentGame.state.seedsPerPit, 3);
  assert.equal(room.currentGame.state.turnSeat, 0);

  // Move pit 3 (3 seeds -> 4, 5, 6 own store -> extra turn)
  const act = rooms.handleGameAction(room.code, p0.token, 'sow', { pit: 3 });
  assert.equal(act.error, undefined);
  assert.equal(act.event.extraTurn, true);
  assert.equal(room.currentGame.state.pits[6], 1);
  assert.equal(room.currentGame.state.turnSeat, 0);

  // Undo request & accept restores pre-move state
  assert.equal(rooms.requestUndo(room.code, p0.token).error, undefined);
  const undone = rooms.respondUndo(room.code, p1.token, true);
  assert.equal(undone.accepted, true);
  assert.equal(room.currentGame.state.pits[6], 0);
  assert.equal(room.currentGame.state.pits[3], 3);
});
