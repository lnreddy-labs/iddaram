'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const connect4 = require('../../server/games/connect4');

const PLAYERS = [
  { seat: 0, name: 'Hari' },
  { seat: 1, name: 'Priya' },
];

function applyDrop(state, seat, col) {
  const res = connect4.handleAction({ state, seat, action: 'drop', payload: { col }, players: PLAYERS });
  assert.equal(res.error, undefined, `Unexpected error: ${res.error}`);
  return res;
}

function applyPop(state, seat, col) {
  const res = connect4.handleAction({ state, seat, action: 'pop', payload: { col }, players: PLAYERS });
  assert.equal(res.error, undefined, `Unexpected error: ${res.error}`);
  return res;
}

test('plugin exports required metadata and validates settings', () => {
  assert.equal(connect4.id, 'connect4');
  assert.equal(connect4.meta.id, 'connect4');
  assert.equal(connect4.meta.supportsUndo, true);
  assert.equal(connect4.meta.supportsTimer, true);
  assert.deepEqual(connect4.defaultSettings, { mode: 'classic' });
  assert.deepEqual(connect4.validateSettings({ mode: 'popout' }), { mode: 'popout' });
  assert.deepEqual(connect4.validateSettings({ mode: 'unknown' }), { mode: 'classic' });

  const state = connect4.initState({ settings: { mode: 'classic' }, starterSeat: 0 });
  assert.equal(state.board.length, 6);
  assert.equal(state.board[0].length, 7);
  assert.equal(state.turnSeat, 0);
  assert.equal(state.status, 'playing');
  assert.equal(state.winnerSeat, null);
  assert.equal(state.isTie, false);
  assert.equal(state.winCells, null);
  assert.equal(state.lastMove, null);
  assert.equal(connect4.serializeForPlayer(state), state);
});

test('gravity drop stacks discs bottom-up and rejects full columns & wrong turns', () => {
  let state = connect4.initState({ settings: { mode: 'classic' }, starterSeat: 0 });

  // Wrong turn rejected
  const wrongTurn = connect4.handleAction({ state, seat: 1, action: 'drop', payload: { col: 0 }, players: PLAYERS });
  assert.ok(wrongTurn.error);

  // Invalid column rejected
  const badCol = connect4.handleAction({ state, seat: 0, action: 'drop', payload: { col: 7 }, players: PLAYERS });
  assert.ok(badCol.error);

  // Fill column 3 alternating players (0, 1, 0, 1, 0, 1) -> no vertical 4
  for (let i = 0; i < 6; i += 1) {
    const seat = i % 2;
    const res = applyDrop(state, seat, 3);
    state = res.state;
    assert.equal(state.board[5 - i][3], seat);
    assert.deepEqual(state.lastMove, { type: 'drop', row: 5 - i, col: 3, seat });
    assert.equal(res.finished, false);
  }

  // 7th drop in full column is rejected
  const full = connect4.handleAction({ state, seat: 0, action: 'drop', payload: { col: 3 }, players: PLAYERS });
  assert.ok(full.error);
});

test('detects horizontal win', () => {
  let state = connect4.initState({ settings: { mode: 'classic' }, starterSeat: 0 });

  state = applyDrop(state, 0, 0).state;
  state = applyDrop(state, 1, 0).state;
  state = applyDrop(state, 0, 1).state;
  state = applyDrop(state, 1, 1).state;
  state = applyDrop(state, 0, 2).state;
  state = applyDrop(state, 1, 2).state;
  const win = applyDrop(state, 0, 3);

  assert.equal(win.finished, true);
  assert.equal(win.state.status, 'finished');
  assert.equal(win.state.winnerSeat, 0);
  assert.equal(win.state.isTie, false);
  assert.equal(win.state.turnSeat, null);
  assert.equal(win.state.winCells.length, 4);
  assert.deepEqual(win.state.winCells, [[5, 0], [5, 1], [5, 2], [5, 3]]);
});

test('detects vertical win', () => {
  let state = connect4.initState({ settings: { mode: 'classic' }, starterSeat: 0 });

  state = applyDrop(state, 0, 2).state;
  state = applyDrop(state, 1, 3).state;
  state = applyDrop(state, 0, 2).state;
  state = applyDrop(state, 1, 3).state;
  state = applyDrop(state, 0, 2).state;
  state = applyDrop(state, 1, 3).state;
  const win = applyDrop(state, 0, 2);

  assert.equal(win.finished, true);
  assert.equal(win.state.winnerSeat, 0);
  assert.equal(win.state.winCells.length, 4);
  assert.deepEqual(win.state.winCells, [[2, 2], [3, 2], [4, 2], [5, 2]]);
});

test('detects both diagonal wins (rising and falling)', () => {
  // Rising diagonal: (5,0), (4,1), (3,2), (2,3)
  let s1 = connect4.initState({ settings: { mode: 'classic' }, starterSeat: 0 });
  s1 = applyDrop(s1, 0, 0).state; // (5,0)=0
  s1 = applyDrop(s1, 1, 1).state; // (5,1)=1
  s1 = applyDrop(s1, 0, 1).state; // (4,1)=0
  s1 = applyDrop(s1, 1, 2).state; // (5,2)=1
  s1 = applyDrop(s1, 0, 3).state; // (5,3)=0
  s1 = applyDrop(s1, 1, 2).state; // (4,2)=1
  s1 = applyDrop(s1, 0, 2).state; // (3,2)=0
  s1 = applyDrop(s1, 1, 3).state; // (4,3)=1
  s1 = applyDrop(s1, 0, 6).state; // filler
  s1 = applyDrop(s1, 1, 3).state; // (3,3)=1
  const winRise = applyDrop(s1, 0, 3); // (2,3)=0

  assert.equal(winRise.finished, true);
  assert.equal(winRise.state.winnerSeat, 0);
  assert.equal(winRise.state.winCells.length, 4);
  assert.deepEqual(winRise.state.winCells, [[2, 3], [3, 2], [4, 1], [5, 0]]);

  // Falling diagonal: (2,0), (3,1), (4,2), (5,3)
  let s2 = connect4.initState({ settings: { mode: 'classic' }, starterSeat: 0 });
  s2 = applyDrop(s2, 0, 3).state; // (5,3)=0
  s2 = applyDrop(s2, 1, 2).state; // (5,2)=1
  s2 = applyDrop(s2, 0, 2).state; // (4,2)=0
  s2 = applyDrop(s2, 1, 1).state; // (5,1)=1
  s2 = applyDrop(s2, 0, 0).state; // (5,0)=0
  s2 = applyDrop(s2, 1, 1).state; // (4,1)=1
  s2 = applyDrop(s2, 0, 1).state; // (3,1)=0
  s2 = applyDrop(s2, 1, 0).state; // (4,0)=1
  s2 = applyDrop(s2, 0, 6).state; // filler
  s2 = applyDrop(s2, 1, 0).state; // (3,0)=1
  const winFall = applyDrop(s2, 0, 0); // (2,0)=0

  assert.equal(winFall.finished, true);
  assert.equal(winFall.state.winnerSeat, 0);
  assert.equal(winFall.state.winCells.length, 4);
  assert.deepEqual(winFall.state.winCells, [[2, 0], [3, 1], [4, 2], [5, 3]]);
});

test('detects full-board draw with no four in a row', () => {
  // Known draw pattern (rows 0..5, cols 0..6) with 21 of each color and no 4-in-a-row
  const board = [
    [0, 1, 0, 1, 0, 1, 0],
    [0, 1, 0, 1, 0, 1, 0],
    [1, 0, 1, 0, 1, 0, 1],
    [1, 0, 1, 0, 1, 0, 1],
    [0, 1, 0, 1, 0, 1, 0],
    [0, 1, 0, 1, 0, 1, 0],
  ];
  // Remove top-right cell (0,6) which holds 0, leaving 21 seat-1 and 20 seat-0
  board[0][6] = null;

  const state = {
    board,
    mode: 'classic',
    turnSeat: 0,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    winCells: null,
    lastMove: null,
  };

  const res = applyDrop(state, 0, 6);
  assert.equal(res.finished, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.isTie, true);
  assert.equal(res.state.winnerSeat, null);
  assert.equal(res.result.isTie, true);
});

test('PopOut rejects classic mode, empty columns, and opponent discs', () => {
  const classic = connect4.initState({ settings: { mode: 'classic' }, starterSeat: 0 });
  const classicRes = connect4.handleAction({ state: classic, seat: 0, action: 'pop', payload: { col: 0 }, players: PLAYERS });
  assert.ok(classicRes.error);

  let state = connect4.initState({ settings: { mode: 'popout' }, starterSeat: 0 });
  const emptyRes = connect4.handleAction({ state, seat: 0, action: 'pop', payload: { col: 0 }, players: PLAYERS });
  assert.ok(emptyRes.error);

  state = applyDrop(state, 0, 0).state;
  // Now turn 1 tries to pop seat 0's disc
  const oppRes = connect4.handleAction({ state, seat: 1, action: 'pop', payload: { col: 0 }, players: PLAYERS });
  assert.ok(oppRes.error);
});

test('PopOut shifts column down and detects caller win', () => {
  const board = [
    [null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null],
    [null, null, null, 0,    null, null, null],
    [0,    0,    0,    1,    null, null, null],
  ];
  // Wait: seat 1 popping col 3 shifts seat 0 from (4,3) -> (5,3), giving seat 0 a horizontal win.
  // Test opponent win when caller pops.
  const state = {
    board,
    mode: 'popout',
    turnSeat: 1,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    winCells: null,
    lastMove: null,
  };

  const oppWin = applyPop(state, 1, 3);
  assert.equal(oppWin.state.board[4][3], null);
  assert.equal(oppWin.state.board[5][3], 0);
  assert.equal(oppWin.finished, true);
  assert.equal(oppWin.state.winnerSeat, 0);
  assert.deepEqual(oppWin.state.winCells, [[5, 0], [5, 1], [5, 2], [5, 3]]);

  // Simultaneous double-four: caller (seat 0) wins per classic PopOut rules
  const bothBoard = [
    [null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null],
    [0,    0,    0,    1,    null, null, null],
    [1,    1,    1,    0,    null, null, null],
  ];
  // Actually shift col 3 down: (4,3)=1 drops to (5,3) completing seat 1's row 5,
  // and let's put seat 0 at (3,3) so it drops to (4,3) completing seat 0's row 4!
  bothBoard[3][3] = 0;

  const bothState = {
    board: bothBoard,
    mode: 'popout',
    turnSeat: 0,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    winCells: null,
    lastMove: null,
  };

  const callerWin = applyPop(bothState, 0, 3);
  assert.equal(callerWin.state.board[5][3], 1);
  assert.equal(callerWin.state.board[4][3], 0);
  assert.equal(callerWin.state.board[3][3], null);
  assert.equal(callerWin.finished, true);
  assert.equal(callerWin.state.winnerSeat, 0);
  assert.deepEqual(callerWin.state.winCells, [[4, 0], [4, 1], [4, 2], [4, 3]]);
});
