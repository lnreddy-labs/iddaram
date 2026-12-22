'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const othello = require('../../server/games/othello');
const { GameRegistry } = require('../../server/gameRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

function idx(r, c) {
  return r * 8 + c;
}

function makeState({ board, turnSeat = 0, starterSeat = 0, settings = {} } = {}) {
  const counts = [0, 0];
  for (let i = 0; i < 64; i += 1) {
    if (board[i] === 0) counts[0] += 1;
    else if (board[i] === 1) counts[1] += 1;
  }
  const base = othello.initState({ settings, starterSeat });
  return {
    ...base,
    board: board.slice(),
    counts,
    turnSeat,
    lastMove: null,
    lastFlipped: [],
    lastPassedSeat: null,
  };
}

function place(state, seat, index) {
  return othello.handleAction({
    state,
    seat,
    action: 'place',
    payload: { index },
    players: PLAYERS,
  });
}

test('Othello metadata, settingSchema, validateSettings, and initial 4-disc setup', () => {
  assert.equal(othello.id, 'othello');
  assert.equal(othello.meta.id, 'othello');
  assert.equal(othello.meta.name, 'Othello');
  assert.equal(othello.meta.accent, 'teal');
  assert.equal(othello.meta.supportsUndo, true);
  assert.equal(othello.meta.supportsTimer, true);
  assert.equal(othello.meta.order, 11);
  assert.deepEqual(othello.defaultSettings, { showHints: true });
  assert.equal(othello.settingSchema[0].key, 'showHints');

  assert.deepEqual(othello.validateSettings({ showHints: true }), { showHints: true });
  assert.deepEqual(othello.validateSettings({ showHints: false }), { showHints: false });
  assert.deepEqual(othello.validateSettings({ showHints: 'false' }), { showHints: false });
  assert.deepEqual(othello.validateSettings({}), { showHints: true });

  const s0 = othello.initState({ settings: { showHints: true }, starterSeat: 0 });
  assert.equal(s0.board.length, 64);
  assert.equal(s0.board[idx(3, 3)], 1); // d4 = other
  assert.equal(s0.board[idx(3, 4)], 0); // e4 = starter
  assert.equal(s0.board[idx(4, 3)], 0); // d5 = starter
  assert.equal(s0.board[idx(4, 4)], 1); // e5 = other
  assert.deepEqual(s0.counts, [2, 2]);
  assert.deepEqual(s0.validMoves, [idx(2, 3), idx(3, 2), idx(4, 5), idx(5, 4)]);
  assert.equal(s0.lastMove, null);
  assert.deepEqual(s0.lastFlipped, []);
  assert.equal(s0.lastPassedSeat, null);
  assert.equal(s0.turnSeat, 0);
  assert.equal(s0.status, 'playing');
  assert.equal(s0.winnerSeat, null);
  assert.equal(s0.isTie, false);
  assert.strictEqual(othello.serializeForPlayer(s0), s0);

  // When starterSeat is 1, starter still moves first and occupies e4/d5
  const s1 = othello.initState({ settings: {}, starterSeat: 1 });
  assert.equal(s1.board[idx(3, 3)], 0);
  assert.equal(s1.board[idx(3, 4)], 1);
  assert.equal(s1.board[idx(4, 3)], 1);
  assert.equal(s1.board[idx(4, 4)], 0);
  assert.equal(s1.turnSeat, 1);
  assert.equal(s1.blackSeat, 1);
  assert.deepEqual(s1.validMoves, [idx(2, 3), idx(3, 2), idx(4, 5), idx(5, 4)]);
});

test('single-direction flipping (horizontal, vertical, diagonal) and immutability', () => {
  // Opening move d3 (row 2, col 3) flips d4 (row 3, col 3) vertically
  const s0 = othello.initState({ settings: {}, starterSeat: 0 });
  const r1 = place(s0, 0, idx(2, 3));
  assert.equal(r1.error, undefined);
  assert.equal(r1.finished, false);
  assert.equal(r1.state.board[idx(2, 3)], 0);
  assert.equal(r1.state.board[idx(3, 3)], 0);
  assert.deepEqual(r1.state.lastFlipped, [idx(3, 3)]);
  assert.deepEqual(r1.state.lastMove, { index: idx(2, 3), seat: 0, flippedCount: 1 });
  assert.deepEqual(r1.state.counts, [4, 1]);
  assert.equal(r1.state.turnSeat, 1);
  assert.equal(r1.state.lastPassedSeat, null);
  // Original state was not mutated
  assert.equal(s0.board[idx(2, 3)], null);
  assert.equal(s0.board[idx(3, 3)], 1);

  // Diagonal follow-up by seat 1 at c3 (row 2, col 2) flips d4 (row 3, col 3)
  const r2 = place(r1.state, 1, idx(2, 2));
  assert.equal(r2.error, undefined);
  assert.equal(r2.state.board[idx(2, 2)], 1);
  assert.equal(r2.state.board[idx(3, 3)], 1);
  assert.deepEqual(r2.state.lastFlipped, [idx(3, 3)]);
  assert.deepEqual(r2.state.counts, [3, 3]);
  assert.equal(r2.state.turnSeat, 0);
});

test('multi-direction flipping flips all bracketed lines in one move', () => {
  const board = Array(64).fill(null);
  // Anchor seat 0 discs along N, E, S, W, NE, SW from center (3,3)
  // Horizontal right: (3,4)=1, (3,5)=0
  board[idx(3, 4)] = 1;
  board[idx(3, 5)] = 0;
  // Vertical down: (4,3)=1, (5,3)=1, (6,3)=0
  board[idx(4, 3)] = 1;
  board[idx(5, 3)] = 1;
  board[idx(6, 3)] = 0;
  // Diagonal up-left: (2,2)=1, (1,1)=0
  board[idx(2, 2)] = 1;
  board[idx(1, 1)] = 0;
  // Unbracketed line (should NOT flip): (2,3)=1 with (1,3)=null
  board[idx(2, 3)] = 1;

  const state = makeState({ board, turnSeat: 0 });
  const res = place(state, 0, idx(3, 3));
  assert.equal(res.error, undefined);
  assert.equal(res.state.board[idx(3, 3)], 0);
  assert.equal(res.state.board[idx(3, 4)], 0);
  assert.equal(res.state.board[idx(4, 3)], 0);
  assert.equal(res.state.board[idx(5, 3)], 0);
  assert.equal(res.state.board[idx(2, 2)], 0);
  // Unbracketed disc remains seat 1
  assert.equal(res.state.board[idx(2, 3)], 1);
  assert.equal(res.state.lastFlipped.length, 4);
  assert.deepEqual(
    res.state.lastFlipped.slice().sort((a, b) => a - b),
    [idx(2, 2), idx(3, 4), idx(4, 3), idx(5, 3)].sort((a, b) => a - b)
  );
  assert.deepEqual(res.state.counts, [8, 1]);
});

test('rejects invalid moves, wrong turns, occupied cells, and non-flanking squares', () => {
  const s0 = othello.initState({ settings: {}, starterSeat: 0 });

  assert.ok(othello.handleAction({ state: s0, seat: 1, action: 'place', payload: { index: idx(2, 3) }, players: PLAYERS }).error);
  assert.ok(othello.handleAction({ state: s0, seat: 0, action: 'drop', payload: { index: idx(2, 3) }, players: PLAYERS }).error);
  assert.ok(othello.handleAction({ state: s0, seat: 0, action: 'place', payload: { index: -1 }, players: PLAYERS }).error);
  assert.ok(othello.handleAction({ state: s0, seat: 0, action: 'place', payload: { index: 64 }, players: PLAYERS }).error);
  assert.ok(othello.handleAction({ state: s0, seat: 0, action: 'place', payload: { index: 3.5 }, players: PLAYERS }).error);
  assert.ok(place(s0, 0, idx(3, 3)).error); // occupied
  assert.ok(place(s0, 0, idx(0, 0)).error); // empty but flips nothing
  assert.ok(place(s0, 0, idx(2, 2)).error); // adjacent diagonally but flips nothing
});

test('auto-passes when opponent has no valid moves while current player can still move', () => {
  const board = Array(64).fill(null);
  // Seat 0 plays (0,2) flipping (0,1) to 0.
  board[idx(0, 0)] = 0;
  board[idx(0, 1)] = 1;
  // Remaining seat 1 disc at (3,1) is bordered by (3,0)=0 on the board edge (no flank possible for seat 1),
  // while seat 0 can still legally play (3,2) to flip (3,1).
  board[idx(3, 0)] = 0;
  board[idx(3, 1)] = 1;

  const state = makeState({ board, turnSeat: 0 });
  const res = place(state, 0, idx(0, 2));
  assert.equal(res.error, undefined);
  assert.equal(res.finished, false);
  assert.equal(res.state.status, 'playing');
  assert.equal(res.state.lastPassedSeat, 1);
  assert.equal(res.event.passedSeat, 1);
  assert.equal(res.state.turnSeat, 0, 'Seat 0 must retain turn on opponent auto-pass');
  assert.deepEqual(res.state.validMoves, [idx(3, 2)]);
  assert.deepEqual(res.state.counts, [4, 1]);
});

test('double-pass ends game early when neither player has legal moves', () => {
  const board = Array(64).fill(null);
  // After seat 0 plays (0,2), seat 1 still has an isolated disc at (7,7),
  // leaving the board mostly empty but with zero legal moves for either side.
  board[idx(0, 0)] = 0;
  board[idx(0, 1)] = 1;
  board[idx(7, 7)] = 1;

  const state = makeState({ board, turnSeat: 0 });
  const res = place(state, 0, idx(0, 2));
  assert.equal(res.error, undefined);
  assert.equal(res.finished, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.turnSeat, null);
  assert.equal(res.state.winnerSeat, 0);
  assert.equal(res.state.isTie, false);
  assert.equal(res.state.finishReason, 'double-pass');
  assert.deepEqual(res.state.validMoves, []);
  assert.deepEqual(res.state.counts, [3, 1]);
  assert.match(res.result.summary, /Hari wins 3–1/);

  // Actions after finished are rejected
  assert.ok(place(res.state, 0, idx(1, 0)).error);
});

test('full-board finish detects winner and exact 32-32 tie', () => {
  // Winner case: 63 discs filled (32 seat 0, 31 seat 1), empty at (7,7); placing at (7,7) flips (7,6)
  const winBoard = Array(64).fill(0);
  for (let i = 0; i < 30; i += 1) winBoard[i] = 1;
  winBoard[idx(7, 6)] = 1;
  winBoard[idx(7, 7)] = null;

  const winState = makeState({ board: winBoard, turnSeat: 0 });
  const winRes = place(winState, 0, idx(7, 7));
  assert.equal(winRes.finished, true);
  assert.equal(winRes.state.finishReason, 'full-board');
  assert.equal(winRes.state.winnerSeat, 0);
  assert.equal(winRes.state.isTie, false);
  assert.deepEqual(winRes.state.counts, [34, 30]);
  assert.match(winRes.result.summary, /Hari wins 34–30/);

  // Tie case: 63 discs filled (30 seat 0, 33 seat 1), empty at (7,7); seat 0 flips 1 disc -> 32-32!
  const tieBoard = Array(64).fill(0);
  for (let i = 0; i < 32; i += 1) tieBoard[i] = 1;
  tieBoard[idx(7, 6)] = 1;
  tieBoard[idx(7, 7)] = null;

  const tieState = makeState({ board: tieBoard, turnSeat: 0 });
  const tieRes = place(tieState, 0, idx(7, 7));
  assert.equal(tieRes.finished, true);
  assert.equal(tieRes.state.finishReason, 'full-board');
  assert.equal(tieRes.state.winnerSeat, null);
  assert.equal(tieRes.state.isTie, true);
  assert.equal(tieRes.result.isTie, true);
  assert.deepEqual(tieRes.state.counts, [32, 32]);
  assert.match(tieRes.result.summary, /tie — 32–32/);
});

test('HubRoomManager auto-discovers and runs Othello with undo support', () => {
  const registry = new GameRegistry();
  assert.equal(registry.has('othello'), true);

  const manager = new HubRoomManager(registry);
  const created = manager.createRoom({
    hostName: 'Hari',
    hostAvatar: '🦊',
    socketId: 'sock-0',
    preferredGameId: 'othello',
  });
  const { code } = created.room;
  const token0 = created.player.token;

  const joined = manager.joinRoom({
    code,
    name: 'Priya',
    avatar: '🐰',
    socketId: 'sock-1',
  });
  const token1 = joined.player.token;

  const started = manager.startGame(code, token0, 'othello', { showHints: false });
  assert.equal(started.error, undefined);
  assert.equal(started.room.currentGame.id, 'othello');
  assert.equal(started.room.currentGame.state.showHints, false);
  assert.equal(started.room.currentGame.state.turnSeat, 0);

  // Invalid move through HubRoomManager
  const badMove = manager.handleGameAction(code, token0, 'place', { index: 0 });
  assert.ok(badMove.error);

  // Valid move through HubRoomManager
  const move1 = manager.handleGameAction(code, token0, 'place', { index: idx(2, 3) });
  assert.equal(move1.error, undefined);
  assert.equal(move1.room.currentGame.state.turnSeat, 1);
  assert.deepEqual(move1.room.currentGame.state.counts, [4, 1]);

  // Serialized payload includes validMoves and counts
  const serialized = manager.serializeForPlayer(move1.room, 1);
  assert.deepEqual(serialized.game.state.counts, [4, 1]);
  assert.ok(Array.isArray(serialized.game.state.validMoves));
  assert.ok(serialized.game.state.validMoves.length > 0);

  // Undo restores previous board
  const undoReq = manager.requestUndo(code, token0);
  assert.equal(undoReq.error, undefined);
  const undoResp = manager.respondUndo(code, token1, true);
  assert.equal(undoResp.error, undefined);
  assert.deepEqual(undoResp.room.currentGame.state.counts, [2, 2]);
  assert.equal(undoResp.room.currentGame.state.turnSeat, 0);
});
