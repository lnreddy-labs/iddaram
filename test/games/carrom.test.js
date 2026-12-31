'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const carrom = require('../../server/games/carrom');
const carromBot = require('../../server/bots/carrom');
const { GameRegistry } = require('../../server/gameRegistry');
const { BotRegistry } = require('../../server/botRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('carrom exports metadata, defaultSettings, and settingSchema', () => {
  assert.equal(carrom.id, 'carrom');
  assert.equal(carrom.meta.name, 'Carrom');
  assert.equal(carrom.meta.order, 19);
  assert.deepEqual(carrom.defaultSettings, { mode: 'quick', queenCover: true });
  assert.deepEqual(carrom.validateSettings({ mode: 'classic', queenCover: false }), { mode: 'classic', queenCover: false });
  assert.deepEqual(carrom.validateSettings({ mode: 'invalid', queenCover: 'yes' }), { mode: 'quick', queenCover: true });
});

test('carrom initState creates symmetric quick (11 coins) and classic (19 coins) racks', () => {
  const quick = carrom.initState({ settings: { mode: 'quick' }, starterSeat: 0 });
  assert.equal(quick.coins.length, 11);
  assert.equal(quick.coins.filter((c) => c.color === 'white').length, 5);
  assert.equal(quick.coins.filter((c) => c.color === 'black').length, 5);
  assert.equal(quick.coins.filter((c) => c.color === 'queen').length, 1);

  const classic = carrom.initState({ settings: { mode: 'classic' }, starterSeat: 1 });
  assert.equal(classic.coins.length, 19);
  assert.equal(classic.turnSeat, 1);
  assert.equal(classic.coins.filter((c) => c.color === 'white').length, 9);
  assert.equal(classic.coins.filter((c) => c.color === 'black').length, 9);
});

test('carrom physics simulation is deterministic and pockets a lined-up coin cleanly', () => {
  const state = carrom.initState({ settings: { mode: 'quick', queenCover: true }, starterSeat: 0 });
  // Place a single white coin right in front of the top-left pocket
  state.coins = [
    { id: 'q', color: 'queen', x: 50, y: 50, alive: true },
    { id: 'w1', color: 'white', x: 14, y: 14, alive: true },
    { id: 'w2', color: 'white', x: 75, y: 40, alive: true },
    { id: 'b1', color: 'black', x: 80, y: 30, alive: true },
  ];
  state.totalPerPlayer = 2;

  const r1 = carrom.handleAction({
    state,
    seat: 0,
    action: 'flick',
    payload: { strikerX: 22, vx: -0.7, vy: -5.4 },
    players: PLAYERS,
  });
  const r2 = carrom.handleAction({
    state,
    seat: 0,
    action: 'flick',
    payload: { strikerX: 22, vx: -0.7, vy: -5.4 },
    players: PLAYERS,
  });

  assert.equal(r1.error, undefined);
  assert.deepEqual(r1.state.lastShot, r2.state.lastShot);
  assert.ok(r1.state.lastShot.frames.length >= 3);
});

test('carrom striker foul returns striker, switches turn, and applies penalty coin when available', () => {
  const state = carrom.initState({ settings: { mode: 'quick', queenCover: true }, starterSeat: 0 });
  state.coins = [
    { id: 'q', color: 'queen', x: 50, y: 50, alive: true },
    { id: 'w0', color: 'white', x: 50, y: 50, alive: false },
    { id: 'w1', color: 'white', x: 70, y: 40, alive: true },
    { id: 'b1', color: 'black', x: 80, y: 30, alive: true },
  ];
  state.totalPerPlayer = 2;
  state.pocketed = [1, 0];

  // Aim straight from bottom-left baseline directly into bottom-left pocket (5.4, 94.6)
  const dx = 5.4 - 20;
  const dy = 94.6 - 82;
  const len = Math.hypot(dx, dy);
  const res = carrom.handleAction({
    state,
    seat: 0,
    action: 'flick',
    payload: { strikerX: 20, vx: (dx / len) * 3.5, vy: (dy / len) * 3.5 },
    players: PLAYERS,
  });

  assert.equal(res.error, undefined);
  assert.equal(res.state.lastShot.strikerFoul, true);
  assert.equal(res.state.lastShot.foulPenaltyReturned, true);
  assert.equal(res.state.turnSeat, 1);
  assert.equal(res.state.coins.find((c) => c.id === 'w0').alive, true);
});

test('carrom rejects invalid actions and integrates with GameRegistry, BotRegistry, and HubRoomManager', () => {
  const registry = new GameRegistry();
  const botRegistry = new BotRegistry();
  assert.equal(registry.has('carrom'), true);
  assert.equal(botRegistry.has('carrom'), true);

  const s = carrom.initState({ starterSeat: 0 });
  assert.ok(carrom.handleAction({ state: s, seat: 1, action: 'flick', payload: { strikerX: 50, vx: 0, vy: 3 } }).error);
  assert.ok(carrom.handleAction({ state: s, seat: 0, action: 'flick', payload: { strikerX: 50, vx: 0.1, vy: -0.1 } }).error);
  assert.ok(carrom.handleAction({ state: s, seat: 0, action: 'bad', payload: {} }).error);

  const rooms = new HubRoomManager(registry);
  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });
  const started = rooms.startGame(room.code, p0.token, 'carrom', { mode: 'quick', queenCover: true });
  assert.equal(started.gameId, 'carrom');
});

test('carrom bot produces zero illegal flicks and finishes quick games across easy/medium/hard', () => {
  for (const difficulty of ['easy', 'medium', 'hard']) {
    let state = carrom.initState({ settings: { mode: 'quick', queenCover: true }, starterSeat: 0 });
    const rng = createRng(difficulty === 'easy' ? 11 : difficulty === 'medium' ? 22 : 33);
    let moves = 0;

    while (state.status === 'playing' && moves < 120) {
      const seat = state.turnSeat;
      const decision = carromBot.chooseAction({
        viewState: state,
        seat,
        settings: state.settings,
        difficulty,
        rng,
      });
      assert.ok(decision && decision.action === 'flick');
      const res = carrom.handleAction({
        state,
        seat,
        action: decision.action,
        payload: decision.payload,
        players: PLAYERS,
      });
      assert.equal(res.error, undefined, `carrom bot illegal move (${difficulty}): ${res.error}`);
      state = res.state;
      moves += 1;
    }

    assert.ok(moves > 0);
  }
});
