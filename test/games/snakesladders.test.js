'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const snakesLadders = require('../../server/games/snakesladders');
const { GameRegistry } = require('../../server/gameRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

test('snakesladders exports required metadata, schema, and classic board', () => {
  assert.equal(snakesLadders.id, 'snakesladders');
  assert.equal(snakesLadders.meta.id, 'snakesladders');
  assert.equal(snakesLadders.meta.name, 'Snakes & Ladders');
  assert.equal(snakesLadders.meta.icon, '🐍');
  assert.equal(snakesLadders.meta.accent, 'sage');
  assert.equal(snakesLadders.meta.supportsUndo, false);
  assert.equal(snakesLadders.meta.supportsTimer, true);
  assert.equal(snakesLadders.meta.order, 14);

  assert.deepEqual(snakesLadders.defaultSettings, { exactFinish: true, extraOnSix: true });
  assert.deepEqual(
    snakesLadders.settingSchema.map((f) => f.key),
    ['exactFinish', 'extraOnSix']
  );

  assert.deepEqual(snakesLadders.LADDERS, {
    4: 14,
    9: 31,
    20: 38,
    28: 84,
    40: 59,
    51: 67,
    63: 81,
    71: 91,
  });
  assert.deepEqual(snakesLadders.SNAKES, {
    17: 7,
    54: 34,
    62: 19,
    64: 60,
    87: 24,
    93: 73,
    95: 75,
    99: 78,
  });
});

test('validateSettings normalizes booleans and defaults invalid values', () => {
  assert.deepEqual(snakesLadders.validateSettings({}), {
    exactFinish: true,
    extraOnSix: true,
  });
  assert.deepEqual(
    snakesLadders.validateSettings({ exactFinish: false, extraOnSix: false }),
    { exactFinish: false, extraOnSix: false }
  );
  assert.deepEqual(
    snakesLadders.validateSettings({ exactFinish: 'nope', extraOnSix: 123 }),
    { exactFinish: true, extraOnSix: true }
  );
  assert.deepEqual(snakesLadders.validateSettings(null), {
    exactFinish: true,
    extraOnSix: true,
  });
});

test('initState initializes clean board state honoring starterSeat', () => {
  const s0 = snakesLadders.initState({ starterSeat: 0 });
  assert.deepEqual(s0.positions, [0, 0]);
  assert.equal(s0.lastRoll, null);
  assert.equal(s0.diceValue, null);
  assert.equal(s0.turnSeat, 0);
  assert.equal(s0.status, 'playing');
  assert.equal(s0.winnerSeat, null);
  assert.equal(s0.isTie, false);
  assert.deepEqual(s0.history, []);

  const s1 = snakesLadders.initState({ starterSeat: 1, settings: { exactFinish: false } });
  assert.equal(s1.turnSeat, 1);
  assert.deepEqual(s1.settings, { exactFinish: false, extraOnSix: true });
});

test('ladder climb promotes player from bottom to top', () => {
  const state = {
    ...snakesLadders.initState({ starterSeat: 0 }),
    positions: [25, 10],
  };

  const res = snakesLadders.applyRoll(state, 0, 3, { players: PLAYERS });
  assert.equal(res.finished, false);
  assert.deepEqual(res.state.positions, [84, 10]);
  assert.equal(res.state.diceValue, 3);
  assert.equal(res.state.turnSeat, 1);
  assert.deepEqual(res.state.lastRoll, {
    seat: 0,
    dice: 3,
    from: 25,
    mid: 28,
    to: 84,
    climbed: true,
    bitten: false,
    overshot: false,
    bonusRoll: false,
  });
  assert.equal(res.state.history.length, 1);
});

test('snake slide drops player from head to tail', () => {
  const state = {
    ...snakesLadders.initState({ starterSeat: 1 }),
    positions: [40, 96],
  };

  const res = snakesLadders.applyRoll(state, 1, 3, { players: PLAYERS });
  assert.equal(res.finished, false);
  assert.deepEqual(res.state.positions, [40, 78]);
  assert.equal(res.state.turnSeat, 0);
  assert.deepEqual(res.state.lastRoll, {
    seat: 1,
    dice: 3,
    from: 96,
    mid: 99,
    to: 78,
    climbed: false,
    bitten: true,
    overshot: false,
    bonusRoll: false,
  });
});

test('exactFinish stays put on overshoot while overshoot-wins clamps to 100 and wins', () => {
  const baseExact = {
    ...snakesLadders.initState({ starterSeat: 0, settings: { exactFinish: true, extraOnSix: true } }),
    positions: [98, 50],
  };
  const overshootRes = snakesLadders.applyRoll(baseExact, 0, 4, { players: PLAYERS });
  assert.equal(overshootRes.finished, false);
  assert.deepEqual(overshootRes.state.positions, [98, 50]);
  assert.equal(overshootRes.state.turnSeat, 1);
  assert.deepEqual(overshootRes.state.lastRoll, {
    seat: 0,
    dice: 4,
    from: 98,
    mid: 98,
    to: 98,
    climbed: false,
    bitten: false,
    overshot: true,
    bonusRoll: false,
  });

  const baseClamp = {
    ...snakesLadders.initState({ starterSeat: 0, settings: { exactFinish: false, extraOnSix: true } }),
    positions: [98, 50],
  };
  const winRes = snakesLadders.applyRoll(baseClamp, 0, 4, { players: PLAYERS });
  assert.equal(winRes.finished, true);
  assert.equal(winRes.state.status, 'finished');
  assert.equal(winRes.state.winnerSeat, 0);
  assert.equal(winRes.state.turnSeat, null);
  assert.deepEqual(winRes.state.positions, [100, 50]);
  assert.equal(winRes.state.lastRoll.overshot, false);
  assert.equal(winRes.state.lastRoll.to, 100);
  assert.equal(winRes.state.lastRoll.bonusRoll, false);
});

test('extraOnSix grants bonus roll when enabled and passes turn when disabled', () => {
  const bonusState = snakesLadders.initState({
    starterSeat: 0,
    settings: { exactFinish: true, extraOnSix: true },
  });
  const rBonus = snakesLadders.applyRoll(bonusState, 0, 6, { players: PLAYERS });
  assert.equal(rBonus.state.lastRoll.bonusRoll, true);
  assert.equal(rBonus.state.turnSeat, 0);
  assert.deepEqual(rBonus.state.positions, [6, 0]);

  const noBonusState = snakesLadders.initState({
    starterSeat: 0,
    settings: { exactFinish: true, extraOnSix: false },
  });
  const rNoBonus = snakesLadders.applyRoll(noBonusState, 0, 6, { players: PLAYERS });
  assert.equal(rNoBonus.state.lastRoll.bonusRoll, false);
  assert.equal(rNoBonus.state.turnSeat, 1);
  assert.deepEqual(rNoBonus.state.positions, [6, 0]);
});

test('exact landing on 100 wins immediately without bonus roll even on a 6', () => {
  const state = {
    ...snakesLadders.initState({ starterSeat: 1, settings: { exactFinish: true, extraOnSix: true } }),
    positions: [90, 94],
  };

  const res = snakesLadders.applyRoll(state, 1, 6, { players: PLAYERS });
  assert.equal(res.finished, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.winnerSeat, 1);
  assert.equal(res.state.isTie, false);
  assert.equal(res.state.turnSeat, null);
  assert.equal(res.state.lastRoll.bonusRoll, false);
  assert.equal(res.result.winnerSeat, 1);
  assert.match(res.result.summary, /Priya/);
});

test('handleAction rolls 1..6 and rejects out-of-turn, bad action, or finished state', () => {
  const state = snakesLadders.initState({ starterSeat: 0 });

  assert.ok(snakesLadders.handleAction({ state, seat: 1, action: 'roll' }).error);
  assert.ok(snakesLadders.handleAction({ state, seat: 0, action: 'jump' }).error);
  assert.ok(snakesLadders.handleAction({ state, seat: 2, action: 'roll' }).error);

  const ok = snakesLadders.handleAction({ state, seat: 0, action: 'roll', players: PLAYERS });
  assert.equal(ok.error, undefined);
  assert.ok(ok.state.diceValue >= 1 && ok.state.diceValue <= 6);
  assert.equal(ok.state.history.length, 1);

  const finished = { ...ok.state, status: 'finished', turnSeat: null };
  assert.ok(snakesLadders.handleAction({ state: finished, seat: 0, action: 'roll' }).error);
});

test('snakesladders integrates cleanly with GameRegistry and HubRoomManager', () => {
  const registry = new GameRegistry();
  assert.equal(registry.has('snakesladders'), true);

  const rooms = new HubRoomManager(registry);
  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  const { player: p1 } = rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });

  const start = rooms.startGame(room.code, p0.token, 'snakesladders', {
    exactFinish: false,
    extraOnSix: true,
  });
  assert.equal(start.gameId, 'snakesladders');
  assert.deepEqual(room.gameSettings, { exactFinish: false, extraOnSix: true });

  // Out-of-turn roll rejected through HubRoomManager
  const bad = rooms.handleGameAction(room.code, p1.token, 'roll', {});
  assert.ok(bad.error);

  // Valid roll succeeds and advances state
  const act = rooms.handleGameAction(room.code, p0.token, 'roll', {});
  assert.equal(act.error, undefined);
  assert.ok(room.currentGame.state.diceValue >= 1 && room.currentGame.state.diceValue <= 6);
  assert.equal(room.currentGame.state.history.length, 1);

  const s0View = rooms.serializeForPlayer(room, 0);
  assert.equal(s0View.game.state.lastRoll.dice, room.currentGame.state.diceValue);
  assert.ok(s0View.game.state.positions[0] >= 1);
});
