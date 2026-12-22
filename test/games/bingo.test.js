'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const bingo = require('../../server/games/bingo');
const { GameRegistry } = require('../../server/gameRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

test('bingo plugin exports required metadata and schema', () => {
  assert.equal(bingo.id, 'bingo');
  assert.equal(bingo.meta.id, 'bingo');
  assert.equal(bingo.meta.name, 'Duo Bingo');
  assert.equal(bingo.meta.supportsUndo, false);
  assert.equal(bingo.meta.supportsTimer, true);
  assert.deepEqual(bingo.defaultSettings, { gridSize: 5, maxNumber: 25, targetLines: 5 });
  assert.ok(Array.isArray(bingo.settingSchema));
  assert.deepEqual(
    bingo.settingSchema.map((f) => f.key),
    ['gridSize', 'targetLines', 'maxNumber']
  );
});

test('validateSettings enforces grid/range/target constraints', () => {
  assert.deepEqual(bingo.validateSettings({}), { gridSize: 5, maxNumber: 25, targetLines: 5 });
  assert.deepEqual(
    bingo.validateSettings({ gridSize: 5, maxNumber: 75, targetLines: 3 }),
    { gridSize: 5, maxNumber: 75, targetLines: 3 }
  );
  // 5x5 clamps targetLines <= 5
  assert.deepEqual(
    bingo.validateSettings({ gridSize: 5, maxNumber: 50, targetLines: 9 }),
    { gridSize: 5, maxNumber: 50, targetLines: 5 }
  );
  // 5x5 rejects 9x9-only range 150
  assert.deepEqual(
    bingo.validateSettings({ gridSize: 5, maxNumber: 150, targetLines: 1 }),
    { gridSize: 5, maxNumber: 25, targetLines: 1 }
  );
  // 9x9 forces maxNumber >= 81
  assert.deepEqual(
    bingo.validateSettings({ gridSize: 9, maxNumber: 25, targetLines: 9 }),
    { gridSize: 9, maxNumber: 81, targetLines: 9 }
  );
  assert.deepEqual(
    bingo.validateSettings({ gridSize: 9, maxNumber: 120, targetLines: 9 }),
    { gridSize: 9, maxNumber: 120, targetLines: 9 }
  );
  // Unknown values fall back safely
  assert.deepEqual(
    bingo.validateSettings({ gridSize: 7, maxNumber: -5, targetLines: 99 }),
    { gridSize: 5, maxNumber: 25, targetLines: 5 }
  );
});

test('generateBoard creates unique valid boards for 5x5 and 9x9', () => {
  const b5 = bingo.generateBoard(5, 25);
  assert.equal(b5.length, 25);
  assert.equal(new Set(b5).size, 25);
  assert.ok(b5.every((n) => Number.isInteger(n) && n >= 1 && n <= 25));

  const b5Wide = bingo.generateBoard(5, 99);
  assert.equal(b5Wide.length, 25);
  assert.equal(new Set(b5Wide).size, 25);
  assert.ok(b5Wide.every((n) => Number.isInteger(n) && n >= 1 && n <= 99));

  const b9 = bingo.generateBoard(9, 150);
  assert.equal(b9.length, 81);
  assert.equal(new Set(b9).size, 81);
  assert.ok(b9.every((n) => Number.isInteger(n) && n >= 1 && n <= 150));
});

test('computeCompletedLines detects rows, columns, and both diagonals', () => {
  const board = Array.from({ length: 25 }, (_, i) => i + 1);
  // Row 0 + Col 0 + Main diag + Anti diag
  const crossed = new Set([
    1, 2, 3, 4, 5,       // row 0
    6, 11, 16, 21,       // col 0
    7, 13, 19, 25,       // diag-main
    9, 17,               // diag-anti (5, 9, 13, 17, 21)
  ]);
  const lines = bingo.computeCompletedLines(board, crossed, 5);
  const ids = lines.map((l) => l.id).sort();
  assert.deepEqual(ids, ['col-0', 'diag-anti', 'diag-main', 'row-0']);
});

test('auto-cross updates both boards and hides partner grid during play', () => {
  const state = bingo.initState({
    settings: { gridSize: 5, maxNumber: 25, targetLines: 5 },
    players: PLAYERS,
    starterSeat: 0,
    roundNumber: 1,
  });

  // In 5x5 range 1..25 every number appears on both boards
  const picked = state.boards[0][0];
  const res = bingo.handleAction({
    state,
    seat: 0,
    action: 'call',
    payload: { number: picked },
    players: PLAYERS,
    settings: bingo.defaultSettings,
  });

  assert.equal(res.finished, false);
  assert.equal(res.event.type, 'call');
  assert.equal(res.event.lastCall.number, picked);
  assert.equal(res.event.lastCall.hits[0], true);
  assert.equal(res.event.lastCall.hits[1], true);
  assert.equal(res.state.turnSeat, 1);
  assert.deepEqual(res.state.calledNumbers, [picked]);
  assert.ok(res.state.crossedNumbers[0].includes(picked));
  assert.ok(res.state.crossedNumbers[1].includes(picked));

  // Verify hidden partner grid for seat 0
  const view0 = bingo.serializeForPlayer(res.state, 0, PLAYERS, bingo.defaultSettings);
  assert.equal(view0.boards[0].length, 25);
  assert.equal(view0.boards[1], null);
  assert.equal(view0.players[1].board, undefined);
  assert.equal(view0.players[1].crossedNumbers, undefined);
  assert.equal(view0.players[1].crossedCount, 1);
  assert.equal(view0.players[1].completedLinesCount, 0);
  assert.deepEqual(view0.players[1].completedLines, []);
  assert.equal(view0.partner.crossedCount, 1);
  assert.equal(view0.partner.board, undefined);

  // Verify hidden partner grid for seat 1
  const view1 = bingo.serializeForPlayer(res.state, 1, PLAYERS, bingo.defaultSettings);
  assert.equal(view1.boards[1].length, 25);
  assert.equal(view1.boards[0], null);
});

test('auto-cross records miss when wide-range number is not on partner board', () => {
  const board0 = Array.from({ length: 25 }, (_, i) => i + 1); // 1..25
  const board1 = Array.from({ length: 25 }, (_, i) => i + 26); // 26..50
  const state = {
    status: 'playing',
    turnSeat: 0,
    winnerSeat: null,
    winnerSeats: [],
    isTie: false,
    summary: '',
    boards: [board0, board1],
    crossedNumbers: [[], []],
    completedLines: [[], []],
    calledNumbers: [],
    lastCall: null,
    gridSize: 5,
    maxNumber: 50,
    targetLines: 1,
    roundNumber: 1,
  };

  const res = bingo.handleAction({
    state,
    seat: 0,
    action: 'call',
    payload: { number: 1 },
    players: PLAYERS,
  });
  assert.equal(res.event.lastCall.hits[0], true);
  assert.equal(res.event.lastCall.hits[1], false);
  assert.deepEqual(res.state.crossedNumbers[0], [1]);
  assert.deepEqual(res.state.crossedNumbers[1], []);
});

test('win detection ends game and reveals both boards', () => {
  const board0 = Array.from({ length: 25 }, (_, i) => i + 1);
  const board1 = [
    25, 24, 23, 22, 21,
    20, 19, 18, 17, 16,
    15, 14, 13, 12, 11,
    10, 9, 8, 7, 6,
    5, 1, 2, 3, 4,
  ];
  const state = {
    status: 'playing',
    turnSeat: 0,
    winnerSeat: null,
    winnerSeats: [],
    isTie: false,
    summary: '',
    boards: [board0, board1],
    crossedNumbers: [[1, 2, 3, 4], [1, 2, 3, 4]],
    completedLines: [[], []],
    calledNumbers: [1, 2, 3, 4],
    lastCall: null,
    gridSize: 5,
    maxNumber: 25,
    targetLines: 1,
    roundNumber: 1,
  };

  // Put 5 in a different row/column/diagonal from 1..4 for seat 1 so only seat 0 wins
  state.boards[1] = [
    1, 24, 23, 22, 21,
    2, 19, 18, 17, 16,
    3, 14, 13, 12, 11,
    4, 9, 8, 7, 6,
    20, 5, 25, 15, 10,
  ];

  const res = bingo.handleAction({
    state,
    seat: 0,
    action: 'call',
    payload: { number: 5 },
    players: PLAYERS,
  });

  assert.equal(res.finished, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.turnSeat, null);
  assert.equal(res.result.winnerSeat, 0);
  assert.equal(res.result.isTie, false);
  assert.match(res.result.summary, /Hari hit BINGO/);
  assert.equal(res.event.lastCall.newLines[0], 1);
  assert.equal(res.event.lastCall.newLines[1], 0);

  // Side-by-side reveal: both boards exposed!
  const view0 = bingo.serializeForPlayer(res.state, 0, PLAYERS);
  const view1 = bingo.serializeForPlayer(res.state, 1, PLAYERS);
  assert.deepEqual(view0.boards[0], board0);
  assert.deepEqual(view0.boards[1], state.boards[1]);
  assert.deepEqual(view1.players[0].board, board0);
  assert.deepEqual(view1.players[1].board, state.boards[1]);
});

test('Double BINGO tie detection when both players hit targetLines together', () => {
  const board0 = Array.from({ length: 25 }, (_, i) => i + 1);
  const board1 = [
    1, 2, 3, 4, 5,
    11, 12, 13, 14, 15,
    6, 7, 8, 9, 10,
    16, 17, 18, 19, 20,
    21, 22, 23, 24, 25,
  ];
  const state = {
    status: 'playing',
    turnSeat: 1,
    winnerSeat: null,
    winnerSeats: [],
    isTie: false,
    summary: '',
    boards: [board0, board1],
    crossedNumbers: [[1, 2, 3, 4], [1, 2, 3, 4]],
    completedLines: [[], []],
    calledNumbers: [1, 2, 3, 4],
    lastCall: null,
    gridSize: 5,
    maxNumber: 25,
    targetLines: 1,
    roundNumber: 1,
  };

  const res = bingo.handleAction({
    state,
    seat: 1,
    action: 'call',
    payload: { number: 5 },
    players: PLAYERS,
  });

  assert.equal(res.finished, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.result.winnerSeat, null);
  assert.equal(res.result.isTie, true);
  assert.deepEqual(res.state.winnerSeats, [0, 1]);
  assert.match(res.result.summary, /Double BINGO/);
});

test('invalid calls are rejected cleanly', () => {
  const board0 = Array.from({ length: 25 }, (_, i) => i + 1);
  const board1 = Array.from({ length: 25 }, (_, i) => i + 26);
  const state = {
    status: 'playing',
    turnSeat: 0,
    winnerSeat: null,
    winnerSeats: [],
    isTie: false,
    summary: '',
    boards: [board0, board1],
    crossedNumbers: [[1], []],
    completedLines: [[], []],
    calledNumbers: [1],
    lastCall: null,
    gridSize: 5,
    maxNumber: 50,
    targetLines: 5,
    roundNumber: 1,
  };

  // Unknown action
  assert.ok(bingo.handleAction({ state, seat: 0, action: 'pass', payload: {} }).error);
  // Wrong turn
  assert.ok(bingo.handleAction({ state, seat: 1, action: 'call', payload: { number: 26 } }).error);
  // Out of bounds / non-integer
  assert.ok(bingo.handleAction({ state, seat: 0, action: 'call', payload: { number: 0 } }).error);
  assert.ok(bingo.handleAction({ state, seat: 0, action: 'call', payload: { number: 51 } }).error);
  assert.ok(bingo.handleAction({ state, seat: 0, action: 'call', payload: { number: 2.5 } }).error);
  // Not on caller's board
  assert.ok(bingo.handleAction({ state, seat: 0, action: 'call', payload: { number: 30 } }).error);
  // Already called
  assert.ok(bingo.handleAction({ state, seat: 0, action: 'call', payload: { number: 1 } }).error);
  // Finished game
  const finishedState = { ...state, status: 'finished', turnSeat: null };
  assert.ok(bingo.handleAction({ state: finishedState, seat: 0, action: 'call', payload: { number: 2 } }).error);
});

test('bingo plugin integrates cleanly with GameRegistry and HubRoomManager', () => {
  const registry = new GameRegistry();
  assert.equal(registry.has('bingo'), true);

  const rooms = new HubRoomManager(registry);
  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  const { player: p1 } = rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });

  const start = rooms.startGame(room.code, p0.token, 'bingo', { gridSize: 9, maxNumber: 25, targetLines: 9 });
  assert.equal(start.gameId, 'bingo');
  assert.equal(room.gameSettings.maxNumber, 81); // coerced >= 81

  const s0View = rooms.serializeForPlayer(room, 0);
  assert.equal(s0View.game.state.boards[0].length, 81);
  assert.equal(s0View.game.state.boards[1], null);

  const callNum = room.currentGame.state.boards[0][0];
  const act = rooms.handleGameAction(room.code, p0.token, 'call', { number: callNum });
  assert.equal(act.finished, false);
  assert.equal(room.currentGame.state.turnSeat, 1);

  const s1View = rooms.serializeForPlayer(room, 1);
  assert.equal(s1View.game.state.lastCall.number, callNum);
  assert.equal(s1View.game.state.starterSeat, 0);
  assert.deepEqual(s1View.game.state.callHistory, [{ number: callNum, bySeat: 0 }]);
  assert.equal(s1View.game.state.partner.crossedCount, 1);
  assert.equal(s1View.game.state.boards[0], null);
  assert.ok(p1.token);
});

test('bingo callHistory tracks alternating caller seats accurately', () => {
  const state = bingo.initState({
    settings: { gridSize: 5, maxNumber: 25, targetLines: 5 },
    players: PLAYERS,
    starterSeat: 1,
    roundNumber: 2,
  });
  assert.equal(state.starterSeat, 1);
  assert.deepEqual(state.callHistory, []);

  const n1 = state.boards[1][0];
  const r1 = bingo.handleAction({ state, seat: 1, action: 'call', payload: { number: n1 }, players: PLAYERS });
  assert.deepEqual(r1.state.callHistory, [{ number: n1, bySeat: 1 }]);

  const n2 = r1.state.boards[0].find((n) => n !== n1);
  const r2 = bingo.handleAction({ state: r1.state, seat: 0, action: 'call', payload: { number: n2 }, players: PLAYERS });
  assert.deepEqual(r2.state.callHistory, [
    { number: n1, bySeat: 1 },
    { number: n2, bySeat: 0 },
  ]);

  const view0 = bingo.serializeForPlayer(r2.state, 0);
  assert.equal(view0.starterSeat, 1);
  assert.deepEqual(view0.callHistory, [
    { number: n1, bySeat: 1 },
    { number: n2, bySeat: 0 },
  ]);
});
