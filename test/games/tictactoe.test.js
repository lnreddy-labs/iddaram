'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ttt = require('../../server/games/tictactoe');

const players = [
  { seat: 0, name: 'Maya', avatar: '🦊' },
  { seat: 1, name: 'Arjun', avatar: '🐻' },
];

function playSeq(state, moves) {
  let cur = state;
  let lastRes = null;
  for (const [seat, payload] of moves) {
    lastRes = ttt.handleAction({ state: cur, seat, action: 'move', payload, players });
    assert.equal(lastRes.error, undefined, `Unexpected error for seat ${seat} move ${JSON.stringify(payload)}: ${lastRes.error}`);
    cur = lastRes.state;
  }
  return lastRes;
}

test('metadata and settings validation', () => {
  assert.equal(ttt.id, 'tictactoe');
  assert.equal(ttt.meta.id, 'tictactoe');
  assert.equal(ttt.meta.supportsUndo, true);
  assert.equal(ttt.meta.supportsTimer, true);
  assert.equal(ttt.meta.order, 2);
  assert.deepEqual(ttt.defaultSettings, { mode: 'classic' });
  assert.deepEqual(ttt.validateSettings({ mode: 'ultimate' }), { mode: 'ultimate' });
  assert.deepEqual(ttt.validateSettings({ mode: 'bogus' }), { mode: 'classic' });
  assert.deepEqual(ttt.validateSettings(null), { mode: 'classic' });
});

test('classic initState shape and serializeForPlayer', () => {
  const s = ttt.initState({ settings: { mode: 'classic' }, players, starterSeat: 1, roundNumber: 2 });
  assert.equal(s.mode, 'classic');
  assert.deepEqual(s.board, Array(9).fill(null));
  assert.equal(s.winLine, null);
  assert.equal(s.starterSeat, 1);
  assert.equal(s.turnSeat, 1);
  assert.equal(s.status, 'playing');
  assert.equal(s.winnerSeat, null);
  assert.equal(s.isTie, false);
  assert.equal(s.lastMove, null);
  assert.deepEqual(ttt.serializeForPlayer(s), s);
});

test('classic row win', () => {
  const s = ttt.initState({ settings: { mode: 'classic' }, players, starterSeat: 0 });
  const res = playSeq(s, [
    [0, { cell: 0 }],
    [1, { cell: 3 }],
    [0, { cell: 1 }],
    [1, { cell: 4 }],
    [0, { cell: 2 }],
  ]);
  assert.equal(res.finished, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.winnerSeat, 0);
  assert.equal(res.state.isTie, false);
  assert.deepEqual(res.state.winLine, [0, 1, 2]);
  assert.equal(res.result.winnerSeat, 0);
  assert.equal(res.result.isTie, false);
  assert.equal(res.state.lastMove.mark, 'X');
  assert.match(res.result.summary, /Maya/);
});

test('classic column win (starterSeat = 1 plays X)', () => {
  const s = ttt.initState({ settings: { mode: 'classic' }, players, starterSeat: 1 });
  const res = playSeq(s, [
    [1, { cell: 1 }],
    [0, { cell: 0 }],
    [1, { cell: 4 }],
    [0, { cell: 2 }],
    [1, { cell: 7 }],
  ]);
  assert.equal(res.finished, true);
  assert.equal(res.state.winnerSeat, 1);
  assert.deepEqual(res.state.winLine, [1, 4, 7]);
  assert.equal(res.state.lastMove.mark, 'X');
  assert.equal(res.result.winnerSeat, 1);
});

test('classic diagonal win by O', () => {
  const s = ttt.initState({ settings: { mode: 'classic' }, players, starterSeat: 0 });
  const res = playSeq(s, [
    [0, { cell: 1 }],
    [1, { cell: 0 }],
    [0, { cell: 2 }],
    [1, { cell: 4 }],
    [0, { cell: 5 }],
    [1, { cell: 8 }],
  ]);
  assert.equal(res.finished, true);
  assert.equal(res.state.winnerSeat, 1);
  assert.deepEqual(res.state.winLine, [0, 4, 8]);
  assert.equal(res.state.lastMove.mark, 'O');
});

test('classic draw', () => {
  const s = ttt.initState({ settings: { mode: 'classic' }, players, starterSeat: 0 });
  // X O X
  // X X O
  // O X O
  const res = playSeq(s, [
    [0, { cell: 0 }],
    [1, { cell: 1 }],
    [0, { cell: 2 }],
    [1, { cell: 5 }],
    [0, { cell: 3 }],
    [1, { cell: 6 }],
    [0, { cell: 4 }],
    [1, { cell: 8 }],
    [0, { cell: 7 }],
  ]);
  assert.equal(res.finished, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.winnerSeat, null);
  assert.equal(res.state.isTie, true);
  assert.equal(res.state.winLine, null);
  assert.equal(res.result.isTie, true);
});

test('classic rejects invalid, occupied, out-of-turn, and post-finish moves', () => {
  let s = ttt.initState({ settings: { mode: 'classic' }, players, starterSeat: 0 });

  // Out of turn
  assert.ok(ttt.handleAction({ state: s, seat: 1, action: 'move', payload: { cell: 0 }, players }).error);
  // Invalid action
  assert.ok(ttt.handleAction({ state: s, seat: 0, action: 'skip', payload: { cell: 0 }, players }).error);
  // Invalid cell index
  assert.ok(ttt.handleAction({ state: s, seat: 0, action: 'move', payload: { cell: 9 }, players }).error);
  assert.ok(ttt.handleAction({ state: s, seat: 0, action: 'move', payload: { cell: -1 }, players }).error);
  assert.ok(ttt.handleAction({ state: s, seat: 0, action: 'move', payload: { cell: '0' }, players }).error);

  const first = ttt.handleAction({ state: s, seat: 0, action: 'move', payload: { cell: 4 }, players });
  s = first.state;
  // Occupied cell
  assert.ok(ttt.handleAction({ state: s, seat: 1, action: 'move', payload: { cell: 4 }, players }).error);

  // Finish game then try moving again
  const end = playSeq(s, [
    [1, { cell: 0 }],
    [0, { cell: 1 }],
    [1, { cell: 8 }],
    [0, { cell: 7 }],
  ]);
  assert.equal(end.finished, true);
  assert.ok(ttt.handleAction({ state: end.state, seat: 1, action: 'move', payload: { cell: 2 }, players }).error);
});

test('ultimate active-board routing and enforcement', () => {
  let s = ttt.initState({ settings: { mode: 'ultimate' }, players, starterSeat: 0 });
  assert.equal(s.mode, 'ultimate');
  assert.equal(s.activeSubBoard, null);
  assert.equal(s.boards.length, 9);
  assert.equal(s.macroBoard.length, 9);

  // First move in board 0, cell 4 routes partner to board 4
  const m1 = ttt.handleAction({ state: s, seat: 0, action: 'move', payload: { board: 0, cell: 4 }, players });
  assert.equal(m1.error, undefined);
  s = m1.state;
  assert.equal(s.activeSubBoard, 4);

  // Playing in wrong sub-board is rejected
  const bad = ttt.handleAction({ state: s, seat: 1, action: 'move', payload: { board: 1, cell: 0 }, players });
  assert.ok(bad.error);

  // Playing in board 4, cell 2 routes back to board 2
  const m2 = ttt.handleAction({ state: s, seat: 1, action: 'move', payload: { board: 4, cell: 2 }, players });
  assert.equal(m2.error, undefined);
  assert.equal(m2.state.activeSubBoard, 2);
});

test('ultimate sub-board win and free-choice fallback when sent to resolved board', () => {
  const g = ttt.initState({ settings: { mode: 'ultimate' }, players, starterSeat: 0 });
  const res = playSeq(g, [
    [0, { board: 0, cell: 0 }], // -> b0
    [1, { board: 0, cell: 8 }], // -> b8
    [0, { board: 8, cell: 0 }], // -> b0
    [1, { board: 0, cell: 7 }], // -> b7
    [0, { board: 7, cell: 0 }], // -> b0
    [1, { board: 0, cell: 6 }], // seat 1 wins sub-board 0 (6,7,8)! -> sends seat 0 to b6
    [0, { board: 6, cell: 0 }], // sends seat 1 to RESOLVED b0 -> free choice!
  ]);
  assert.equal(res.state.macroBoard[0], 1);
  assert.deepEqual(res.state.subWinLines[0], [6, 7, 8]);
  assert.equal(res.state.activeSubBoard, null, 'Sending partner to a won sub-board grants free choice');

  // Seat 1 cannot play inside won sub-board 0
  assert.ok(ttt.handleAction({ state: res.state, seat: 1, action: 'move', payload: { board: 0, cell: 1 }, players }).error);

  // Seat 1 CAN play in any other open sub-board (e.g. board 5)
  const freeMove = ttt.handleAction({ state: res.state, seat: 1, action: 'move', payload: { board: 5, cell: 3 }, players });
  assert.equal(freeMove.error, undefined);
  assert.equal(freeMove.state.activeSubBoard, 3);
});

test('ultimate macro win across three sub-boards', () => {
  // Set up a valid state with two sub-boards already won by seat 0 (boards 0 and 1),
  // and board 2 one move away from being won by seat 0.
  const s = ttt.initState({ settings: { mode: 'ultimate' }, players, starterSeat: 0 });
  s.boards[0][0] = 0; s.boards[0][1] = 0; s.boards[0][2] = 0;
  s.macroBoard[0] = 0;
  s.subWinLines[0] = [0, 1, 2];

  s.boards[1][0] = 0; s.boards[1][1] = 0; s.boards[1][2] = 0;
  s.macroBoard[1] = 0;
  s.subWinLines[1] = [0, 1, 2];

  s.boards[2][0] = 0; s.boards[2][1] = 0;
  s.activeSubBoard = 2;
  s.turnSeat = 0;

  const res = ttt.handleAction({ state: s, seat: 0, action: 'move', payload: { board: 2, cell: 2 }, players });
  assert.equal(res.error, undefined);
  assert.equal(res.finished, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.winnerSeat, 0);
  assert.equal(res.state.isTie, false);
  assert.equal(res.state.activeSubBoard, null);
  assert.deepEqual(res.state.macroWinLine, [0, 1, 2]);
  assert.equal(res.event.subBoardWon, true);
  assert.deepEqual(res.event.macroWinLine, [0, 1, 2]);
  assert.equal(res.result.winnerSeat, 0);
});

test('ultimate macro draw when all sub-boards resolved without 3-in-a-row', () => {
  const s = ttt.initState({ settings: { mode: 'ultimate' }, players, starterSeat: 0 });
  // Resolved 8 boards with no 3-in-a-row:
  // 0: 0, 1: 1, 2: 0
  // 3: 0, 4: 1, 5: 1
  // 6: 1, 7: 0, 8: pending (will be tied)
  s.macroBoard = [0, 1, 0, 0, 1, 1, 1, 0, null];
  s.boards[8] = [0, 1, 0, 0, 0, 1, 1, 0, null];
  s.activeSubBoard = 8;
  s.turnSeat = 1;

  const res = ttt.handleAction({ state: s, seat: 1, action: 'move', payload: { board: 8, cell: 8 }, players });
  assert.equal(res.error, undefined);
  assert.equal(res.finished, true);
  assert.equal(res.state.macroBoard[8], 'tie');
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.winnerSeat, null);
  assert.equal(res.state.isTie, true);
  assert.equal(res.state.macroWinLine, null);
  assert.equal(res.result.isTie, true);
});
