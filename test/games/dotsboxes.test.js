'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dotsboxes = require('../../server/games/dotsboxes');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

function draw(state, seat, orientation, row, col) {
  const res = dotsboxes.handleAction({
    state,
    seat,
    action: 'line',
    payload: { orientation, row, col },
    players: PLAYERS,
  });
  assert.equal(res.error, undefined, `Expected move ${orientation}(${row},${col}) to succeed, got: ${res.error}`);
  return res;
}

test('metadata, settings validation, and initial state shape', () => {
  assert.equal(dotsboxes.id, 'dotsboxes');
  assert.equal(dotsboxes.meta.id, 'dotsboxes');
  assert.equal(dotsboxes.meta.accent, 'plum');
  assert.equal(dotsboxes.meta.supportsUndo, true);
  assert.equal(dotsboxes.meta.supportsTimer, true);
  assert.equal(dotsboxes.meta.order, 4);
  assert.deepEqual(dotsboxes.defaultSettings, { size: 4 });

  assert.deepEqual(dotsboxes.validateSettings({ size: 3 }), { size: 3 });
  assert.deepEqual(dotsboxes.validateSettings({ size: 6 }), { size: 6 });
  assert.deepEqual(dotsboxes.validateSettings({ size: '5' }), { size: 5 });
  assert.deepEqual(dotsboxes.validateSettings({ size: 99 }), { size: 4 });
  assert.deepEqual(dotsboxes.validateSettings({}), { size: 4 });

  const state = dotsboxes.initState({ settings: { size: 3 }, starterSeat: 1 });
  assert.equal(state.size, 3);
  assert.equal(state.hLines.length, 4);
  assert.equal(state.hLines[0].length, 3);
  assert.equal(state.vLines.length, 3);
  assert.equal(state.vLines[0].length, 4);
  assert.equal(state.boxes.length, 3);
  assert.equal(state.boxes[0].length, 3);
  assert.deepEqual(state.scores, [0, 0]);
  assert.equal(state.turnSeat, 1);
  assert.equal(state.status, 'playing');
  assert.equal(state.winnerSeat, null);
  assert.equal(state.isTie, false);
  assert.equal(state.lastLine, null);
  assert.deepEqual(state.lastClaimed, []);
  assert.equal(dotsboxes.serializeForPlayer(state), state);
});

test('drawing a line swaps turns when no box is completed and rejects invalid moves', () => {
  const s0 = dotsboxes.initState({ settings: { size: 3 }, starterSeat: 0 });
  const r1 = draw(s0, 0, 'h', 0, 0);
  assert.equal(r1.state.hLines[0][0], 0);
  assert.equal(r1.state.turnSeat, 1);
  assert.deepEqual(r1.state.scores, [0, 0]);
  assert.deepEqual(r1.state.lastClaimed, []);
  assert.deepEqual(r1.state.lastLine, { orientation: 'h', row: 0, col: 0, seat: 0 });
  assert.equal(r1.event.bonusTurn, false);

  // Duplicate line rejected
  assert.ok(dotsboxes.handleAction({ state: r1.state, seat: 1, action: 'line', payload: { orientation: 'h', row: 0, col: 0 }, players: PLAYERS }).error);
  // Wrong turn rejected
  assert.ok(dotsboxes.handleAction({ state: r1.state, seat: 0, action: 'line', payload: { orientation: 'h', row: 0, col: 1 }, players: PLAYERS }).error);
  // Out of bounds rejected
  assert.ok(dotsboxes.handleAction({ state: r1.state, seat: 1, action: 'line', payload: { orientation: 'h', row: 4, col: 0 }, players: PLAYERS }).error);
  assert.ok(dotsboxes.handleAction({ state: r1.state, seat: 1, action: 'line', payload: { orientation: 'h', row: 0, col: 3 }, players: PLAYERS }).error);
  assert.ok(dotsboxes.handleAction({ state: r1.state, seat: 1, action: 'line', payload: { orientation: 'v', row: 3, col: 0 }, players: PLAYERS }).error);
  assert.ok(dotsboxes.handleAction({ state: r1.state, seat: 1, action: 'line', payload: { orientation: 'v', row: 0, col: 4 }, players: PLAYERS }).error);
  // Invalid orientation / action rejected
  assert.ok(dotsboxes.handleAction({ state: r1.state, seat: 1, action: 'line', payload: { orientation: 'd', row: 0, col: 0 }, players: PLAYERS }).error);
  assert.ok(dotsboxes.handleAction({ state: r1.state, seat: 1, action: 'noop', payload: {}, players: PLAYERS }).error);
  // Original state was not mutated
  assert.equal(s0.hLines[0][0], null);
});

test('single box completion awards point and keeps bonus turn', () => {
  let state = dotsboxes.initState({ settings: { size: 3 }, starterSeat: 0 });
  state = draw(state, 0, 'h', 0, 0).state; // turn -> 1
  state = draw(state, 1, 'h', 1, 0).state; // turn -> 0
  state = draw(state, 0, 'v', 0, 0).state; // turn -> 1

  const closeRes = draw(state, 1, 'v', 0, 1); // closes box (0,0)
  assert.equal(closeRes.state.boxes[0][0], 1);
  assert.deepEqual(closeRes.state.scores, [0, 1]);
  assert.equal(closeRes.state.turnSeat, 1, 'Player who closes a box must keep the turn');
  assert.deepEqual(closeRes.state.lastClaimed, [{ row: 0, col: 0 }]);
  assert.equal(closeRes.event.bonusTurn, true);

  // Player 1 immediately takes the bonus turn and swaps when not closing a box
  const afterBonus = draw(closeRes.state, 1, 'h', 0, 1);
  assert.equal(afterBonus.state.turnSeat, 0);
});

test('double box completion awards two points in one move and retains turn', () => {
  let state = dotsboxes.initState({ settings: { size: 3 }, starterSeat: 0 });
  // Prepare boxes (0,0) and (0,1) missing only the shared vertical edge v(0,1)
  state = draw(state, 0, 'h', 0, 0).state;
  state = draw(state, 1, 'h', 1, 0).state;
  state = draw(state, 0, 'v', 0, 0).state;
  state = draw(state, 1, 'h', 0, 1).state;
  state = draw(state, 0, 'h', 1, 1).state;
  state = draw(state, 1, 'v', 0, 2).state;

  // Seat 0 draws shared edge v(0,1), closing both (0,0) and (0,1)
  const res = draw(state, 0, 'v', 0, 1);
  assert.equal(res.state.boxes[0][0], 0);
  assert.equal(res.state.boxes[0][1], 0);
  assert.deepEqual(res.state.scores, [2, 0]);
  assert.equal(res.state.turnSeat, 0);
  assert.equal(res.state.lastClaimed.length, 2);
  assert.deepEqual(res.state.lastClaimed, [
    { row: 0, col: 0 },
    { row: 0, col: 1 },
  ]);
  assert.equal(res.event.bonusTurn, true);
});

test('finishes with winner when board is full', () => {
  let state = dotsboxes.initState({ settings: { size: 3 }, starterSeat: 0 });
  const size = 3;
  const moves = [];
  for (let r = 0; r <= size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      moves.push({ orientation: 'h', row: r, col: c });
    }
  }
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c <= size; c += 1) {
      moves.push({ orientation: 'v', row: r, col: c });
    }
  }

  let lastRes = null;
  for (const m of moves) {
    lastRes = draw(state, state.turnSeat, m.orientation, m.row, m.col);
    state = lastRes.state;
  }

  assert.equal(lastRes.finished, true);
  assert.equal(state.status, 'finished');
  assert.equal(state.turnSeat, null);
  assert.equal(state.scores[0] + state.scores[1], size * size);
  assert.equal(state.isTie, false);
  assert.equal(state.winnerSeat, state.scores[0] > state.scores[1] ? 0 : 1);
  assert.equal(lastRes.result.winnerSeat, state.winnerSeat);
  assert.equal(lastRes.result.isTie, false);
  assert.ok(lastRes.result.summary.includes('wins'));

  // Rejects moves after finish
  assert.ok(dotsboxes.handleAction({ state, seat: 0, action: 'line', payload: { orientation: 'h', row: 0, col: 0 }, players: PLAYERS }).error);
});

test('finishes with tie when both players claim equal boxes on a 4x4 board', () => {
  const size = 4; // 16 boxes -> 8-8 tie possible
  const hLines = Array.from({ length: size + 1 }, () => Array(size).fill(0));
  const vLines = Array.from({ length: size }, () => Array(size + 1).fill(1));
  const boxes = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, () => (r < 2 ? 0 : 1))
  );
  // Open only box (3,3) via its bottom edge h(4,3)
  hLines[4][3] = null;
  boxes[3][3] = null;
  const nearTie = {
    size,
    hLines,
    vLines,
    boxes,
    scores: [8, 7],
    turnSeat: 1,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    lastLine: null,
    lastClaimed: [],
  };

  const finalRes = draw(nearTie, 1, 'h', 4, 3);
  assert.equal(finalRes.finished, true);
  assert.equal(finalRes.state.status, 'finished');
  assert.deepEqual(finalRes.state.scores, [8, 8]);
  assert.equal(finalRes.state.isTie, true);
  assert.equal(finalRes.state.winnerSeat, null);
  assert.equal(finalRes.result.isTie, true);
  assert.equal(finalRes.result.winnerSeat, null);
  assert.match(finalRes.result.summary, /tie/i);
});
