'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sos = require('../../server/games/sos');

const PLAYERS = [
  { seat: 0, name: 'Hari' },
  { seat: 1, name: 'Priya' },
];

function place(state, seat, r, c, letter) {
  const index = r * state.size + c;
  return sos.handleAction({
    state,
    seat,
    action: 'place',
    payload: { index, letter },
    players: PLAYERS,
  });
}

function setBoard(size, entries, turnSeat = 0) {
  const state = sos.initState({ settings: { size }, starterSeat: turnSeat });
  for (const [r, c, letter] of entries) {
    state.board[r * size + c] = letter;
    state.filledCount += 1;
  }
  return state;
}

test('SOS metadata, settingSchema, validateSettings, and initState', () => {
  assert.equal(sos.id, 'sos');
  assert.equal(sos.meta.id, 'sos');
  assert.equal(sos.meta.name, 'SOS');
  assert.equal(sos.meta.order, 8);
  assert.equal(sos.meta.supportsUndo, true);
  assert.equal(sos.meta.supportsTimer, true);
  assert.deepEqual(sos.defaultSettings, { size: 5 });
  assert.equal(sos.settingSchema[0].key, 'size');

  assert.deepEqual(sos.validateSettings({ size: 5 }), { size: 5 });
  assert.deepEqual(sos.validateSettings({ size: '6' }), { size: 6 });
  assert.deepEqual(sos.validateSettings({ size: 7 }), { size: 7 });
  assert.deepEqual(sos.validateSettings({ size: 9 }), { size: 5 });
  assert.deepEqual(sos.validateSettings({}), { size: 5 });

  const s = sos.initState({ settings: { size: 6 }, starterSeat: 1 });
  assert.equal(s.size, 6);
  assert.equal(s.board.length, 36);
  assert.equal(s.board.every((v) => v === null), true);
  assert.deepEqual(s.sosLines, []);
  assert.deepEqual(s.scores, [0, 0]);
  assert.equal(s.filledCount, 0);
  assert.equal(s.turnSeat, 1);
  assert.equal(s.lastMove, null);
  assert.equal(s.status, 'playing');
  assert.equal(s.winnerSeat, null);
  assert.equal(s.isTie, false);
  assert.strictEqual(sos.serializeForPlayer(s), s);
});

test('SOS placing S and O swaps turn on no-score and validates inputs', () => {
  let state = sos.initState({ settings: { size: 5 }, starterSeat: 0 });

  // Invalid actions / inputs
  assert.ok(sos.handleAction({ state, seat: 0, action: 'noop', payload: {} }).error);
  assert.ok(place(state, 1, 0, 0, 'S').error); // wrong turn
  assert.ok(sos.handleAction({ state, seat: 0, action: 'place', payload: { index: -1, letter: 'S' } }).error);
  assert.ok(sos.handleAction({ state, seat: 0, action: 'place', payload: { index: 25, letter: 'S' } }).error);
  assert.ok(sos.handleAction({ state, seat: 0, action: 'place', payload: { index: 0, letter: 'X' } }).error);
  assert.ok(sos.handleAction({ state, seat: 0, action: 'place', payload: { index: 0, letter: 's' } }).error);

  // Place S at (0, 0)
  const r1 = place(state, 0, 0, 0, 'S');
  assert.equal(r1.error, undefined);
  assert.equal(r1.finished, false);
  assert.equal(r1.state.board[0], 'S');
  assert.equal(r1.state.filledCount, 1);
  assert.equal(r1.state.turnSeat, 1);
  assert.deepEqual(r1.state.lastMove, { index: 0, letter: 'S', seat: 0, scored: 0 });
  // Original state not mutated
  assert.equal(state.board[0], null);
  assert.equal(state.filledCount, 0);

  // Occupied cell rejected
  assert.ok(place(r1.state, 1, 0, 0, 'O').error);

  // Place O at (0, 1) -> no SOS yet, swaps turn back to 0
  const r2 = place(r1.state, 1, 0, 1, 'O');
  assert.equal(r2.state.board[1], 'O');
  assert.equal(r2.state.turnSeat, 0);
  assert.deepEqual(r2.state.scores, [0, 0]);
  assert.equal(r2.state.sosLines.length, 0);
});

test('SOS detects horizontal, vertical, and both diagonal lines and retains turn', () => {
  // Horizontal by placing S at right end
  let s = setBoard(5, [[1, 0, 'S'], [1, 1, 'O']], 0);
  let res = place(s, 0, 1, 2, 'S');
  assert.equal(res.state.scores[0], 1);
  assert.equal(res.state.turnSeat, 0); // bonus turn retained!
  assert.equal(res.state.sosLines.length, 1);
  assert.deepEqual(res.state.sosLines[0].cells, [5, 6, 7]);
  assert.equal(res.state.sosLines[0].key, '5-6-7');
  assert.equal(res.state.sosLines[0].seat, 0);

  // Vertical by placing O in middle
  s = setBoard(5, [[0, 2, 'S'], [2, 2, 'S']], 1);
  res = place(s, 1, 1, 2, 'O');
  assert.equal(res.state.scores[1], 1);
  assert.equal(res.state.turnSeat, 1);
  assert.deepEqual(res.state.sosLines[0].cells, [2, 7, 12]);
  assert.equal(res.state.sosLines[0].seat, 1);

  // Diagonal (\) by placing S at top-left
  s = setBoard(5, [[1, 1, 'O'], [2, 2, 'S']], 0);
  res = place(s, 0, 0, 0, 'S');
  assert.equal(res.state.scores[0], 1);
  assert.equal(res.state.turnSeat, 0);
  assert.deepEqual(res.state.sosLines[0].cells, [0, 6, 12]);

  // Anti-diagonal (/) by placing O in middle
  s = setBoard(5, [[0, 4, 'S'], [2, 2, 'S']], 0);
  res = place(s, 0, 1, 3, 'O');
  assert.equal(res.state.scores[0], 1);
  assert.equal(res.state.turnSeat, 0);
  assert.deepEqual(res.state.sosLines[0].cells, [4, 8, 12]);
});

test('SOS handles double and quadruple multi-SOS combo on one move with deduplication', () => {
  // Placing O at center (2, 2) surrounded by S in all 8 neighbors forms 4 unique SOS lines
  const s = setBoard(5, [
    [1, 1, 'S'], [1, 2, 'S'], [1, 3, 'S'],
    [2, 1, 'S'],              [2, 3, 'S'],
    [3, 1, 'S'], [3, 2, 'S'], [3, 3, 'S'],
  ], 0);

  const res = place(s, 0, 2, 2, 'O');
  assert.equal(res.state.scores[0], 4);
  assert.equal(res.state.sosLines.length, 4);
  const keys = res.state.sosLines.map((l) => l.key);
  assert.equal(new Set(keys).size, 4);
  assert.equal(res.state.turnSeat, 0);
  assert.equal(res.event.scored, 4);
  assert.equal(res.state.lastMove.scored, 4);

  // Double SOS by placing S at (2, 2) completing horizontal + vertical rays
  const s2 = setBoard(5, [
    [2, 3, 'O'], [2, 4, 'S'],
    [3, 2, 'O'], [4, 2, 'S'],
  ], 1);
  const res2 = place(s2, 1, 2, 2, 'S');
  assert.equal(res2.state.scores[1], 2);
  assert.equal(res2.state.sosLines.length, 2);
  assert.equal(res2.state.turnSeat, 1);

  // Verify pre-existing line key is deduplicated and not double-counted
  const s4 = setBoard(5, [[1, 0, 'S'], [1, 2, 'S']], 0);
  s4.sosLines.push({ cells: [5, 6, 7], seat: 1, key: '5-6-7' });
  const res4 = place(s4, 0, 1, 1, 'O');
  assert.equal(res4.state.scores[0], 0);
  assert.equal(res4.state.sosLines.length, 1);
  assert.equal(res4.state.turnSeat, 1);
});

test('SOS finishes game on full board with winner or tie', () => {
  // Winner case: fill 5x5 except last cell (4,4); placing 'S' creates 1 SOS and gives seat 0 the win
  const size = 5;
  const board = Array(size * size).fill('O');
  board[4 * size + 2] = 'S';
  board[4 * size + 3] = 'O';
  board[4 * size + 4] = null;

  let state = sos.initState({ settings: { size }, starterSeat: 0 });
  state.board = board;
  state.filledCount = size * size - 1;
  state.scores = [1, 1];

  const winRes = place(state, 0, 4, 4, 'S');
  assert.equal(winRes.finished, true);
  assert.equal(winRes.state.status, 'finished');
  assert.equal(winRes.state.turnSeat, null);
  assert.equal(winRes.state.winnerSeat, 0);
  assert.equal(winRes.state.isTie, false);
  assert.deepEqual(winRes.state.scores, [2, 1]);
  assert.equal(winRes.result.winnerSeat, 0);
  assert.match(winRes.result.summary, /Hari wins 2–1/);

  // Moves after finished are rejected
  assert.ok(place(winRes.state, 0, 0, 0, 'S').error);

  // Tie case: all cells filled with equal scores and final move scores 0
  const tieBoard = Array(size * size).fill('O');
  tieBoard[24] = null;
  let tieState = sos.initState({ settings: { size }, starterSeat: 1 });
  tieState.board = tieBoard;
  tieState.filledCount = size * size - 1;
  tieState.scores = [3, 3];

  const tieRes = place(tieState, 1, 4, 4, 'O');
  assert.equal(tieRes.finished, true);
  assert.equal(tieRes.state.status, 'finished');
  assert.equal(tieRes.state.winnerSeat, null);
  assert.equal(tieRes.state.isTie, true);
  assert.equal(tieRes.result.isTie, true);
  assert.match(tieRes.result.summary, /3–3/);
});
