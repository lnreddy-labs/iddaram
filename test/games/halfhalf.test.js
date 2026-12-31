'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const halfhalf = require('../../server/games/halfhalf');
const halfhalfBot = require('../../server/bots/halfhalf');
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

test('halfhalf exports metadata, defaultSettings, and validates settings', () => {
  assert.equal(halfhalf.id, 'halfhalf');
  assert.equal(halfhalf.meta.name, 'Half & Half');
  assert.deepEqual(halfhalf.meta.category, ['Originals', 'Quick']);
  assert.equal(halfhalf.meta.order, 4);
  assert.deepEqual(halfhalf.defaultSettings, { rounds: 2 });
  assert.deepEqual(halfhalf.validateSettings({ rounds: 1 }), { rounds: 1 });
  assert.deepEqual(halfhalf.validateSettings({ rounds: 5 }), { rounds: 2 });
});

test('halfhalf extracts seam stubs and hides topStrokes from bottom drawer', () => {
  const rng = createRng(606);
  let s = halfhalf.initState({ settings: { rounds: 2 }, starterSeat: 0, rng });
  assert.equal(s.phase, 'top');
  assert.equal(s.turnSeat, 0);

  const empty = halfhalf.handleAction({ state: s, seat: 0, action: 'submitHalf', payload: { strokes: [] }, players: PLAYERS, rng });
  assert.ok(empty.error);

  const wrongSeat = halfhalf.handleAction({ state: s, seat: 1, action: 'submitHalf', payload: { strokes: [{ color: '#1F2421', size: 5, pts: [[10, 10], [20, 20]] }] }, players: PLAYERS, rng });
  assert.ok(wrongSeat.error);

  const topStrokes = [
    { color: '#E05A47', size: 6, pts: [[38, 60], [38, 96]] },
    { color: '#2A7B76', size: 6, pts: [[62, 60], [62, 98]] },
    { color: '#1F2421', size: 4, pts: [[50, 20], [50, 40]] },
  ];
  const rTop = halfhalf.handleAction({ state: s, seat: 0, action: 'submitHalf', payload: { strokes: topStrokes }, players: PLAYERS, rng });
  assert.equal(rTop.error, undefined);
  assert.equal(rTop.state.phase, 'bottom');
  assert.equal(rTop.state.turnSeat, 1);
  assert.equal(rTop.state.seamStubs.length, 2);

  const bottomView = halfhalf.serializeForPlayer(rTop.state, 1);
  assert.deepEqual(bottomView.topStrokes, []); // strictly hidden!
  assert.equal(bottomView.seamStubs.length, 2);

  const topView = halfhalf.serializeForPlayer(rTop.state, 0);
  assert.equal(topView.topStrokes.length, 3);
});

test('halfhalf sanitizes invalid colors/bounds and completes gallery stitch', () => {
  const rng = createRng(707);
  let s = halfhalf.initState({ settings: { rounds: 1 }, starterSeat: 0, rng });
  const rTop = halfhalf.handleAction({
    state: s,
    seat: 0,
    action: 'submitHalf',
    payload: { strokes: [{ color: 'javascript:alert(1)', size: 999, pts: [[-10, 50], [120, 99]] }] },
    players: PLAYERS,
    rng,
  });
  assert.equal(rTop.state.topStrokes[0].color, '#1F2421');
  assert.equal(rTop.state.topStrokes[0].size, 18);
  assert.deepEqual(rTop.state.topStrokes[0].pts, [[0, 50], [100, 99]]);

  const rBot = halfhalf.handleAction({
    state: rTop.state,
    seat: 1,
    action: 'submitHalf',
    payload: { strokes: [{ color: '#2A7B76', size: 6, pts: [[38, 2], [38, 80]] }] },
    players: PLAYERS,
    rng,
  });
  assert.equal(rBot.finished, true);
  assert.equal(rBot.state.status, 'finished');
  assert.equal(rBot.state.gallery.length, 1);
  assert.equal(rBot.state.lastReveal.topStrokes.length, 1);
  assert.equal(rBot.state.lastReveal.bottomStrokes.length, 1);
});

test('halfhalf integrates with registries and bot completes matches cleanly', () => {
  const registry = new GameRegistry();
  const botRegistry = new BotRegistry();
  assert.equal(registry.has('halfhalf'), true);
  assert.equal(botRegistry.has('halfhalf'), true);

  const rooms = new HubRoomManager(registry);
  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });
  const started = rooms.startGame(room.code, p0.token, 'halfhalf', { rounds: 2 });
  assert.equal(started.gameId, 'halfhalf');

  for (const rounds of [1, 2]) {
    const rng = createRng(800 + rounds);
    let s = halfhalf.initState({ settings: { rounds }, rng });
    let finished = false;
    let steps = 0;
    while (!finished && steps < 10) {
      steps += 1;
      const seat = s.turnSeat;
      const view = halfhalf.serializeForPlayer(s, seat);
      const move = halfhalfBot.chooseAction({ viewState: view, seat, rng });
      assert.ok(move);
      const res = halfhalf.handleAction({ state: s, seat, action: move.action, payload: move.payload, players: PLAYERS, rng });
      assert.equal(res.error, undefined);
      s = res.state;
      finished = Boolean(res.finished);
    }
    assert.equal(finished, true);
    assert.equal(s.gallery.length, rounds);
  }
});
