'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const blindrank = require('../../server/games/blindrank');
const blindrankBot = require('../../server/bots/blindrank');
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

test('blindrank exports metadata, defaultSettings, and validates settings', () => {
  assert.equal(blindrank.id, 'blindrank');
  assert.equal(blindrank.meta.name, 'Blind Rank 1–5');
  assert.deepEqual(blindrank.meta.category, ['Originals', 'Quick']);
  assert.equal(blindrank.meta.order, 2);
  assert.deepEqual(blindrank.defaultSettings, { pack: 'random' });
  assert.deepEqual(blindrank.validateSettings({ pack: 'food' }), { pack: 'food' });
  assert.deepEqual(blindrank.validateSettings({ pack: 'unknown' }), { pack: 'random' });
});

test('blindrank hides future items and opponent rankings until both finish', () => {
  const rng = createRng(303);
  let s = blindrank.initState({ settings: { pack: 'food' }, rng });
  assert.equal(s.items.length, 5);
  assert.equal(s.turnSeat, null);

  const v0 = blindrank.serializeForPlayer(s, 0);
  assert.equal(typeof v0.items[0], 'string');
  assert.deepEqual(v0.items.slice(1), [null, null, null, null]); // blind!

  const r1 = blindrank.handleAction({ state: s, seat: 0, action: 'place', payload: { slot: 0 }, players: PLAYERS });
  assert.equal(r1.error, undefined);
  assert.equal(r1.finished, false);

  const dup = blindrank.handleAction({ state: r1.state, seat: 0, action: 'place', payload: { slot: 0 }, players: PLAYERS });
  assert.ok(dup.error);

  const v1 = blindrank.serializeForPlayer(r1.state, 1);
  assert.equal(v1.opponentCount, 1);
  assert.deepEqual(v1.ranks[0], [null, null, null, null, null]); // opponent board masked!

  const badSlot = blindrank.handleAction({ state: r1.state, seat: 1, action: 'place', payload: { slot: 5 }, players: PLAYERS });
  assert.ok(badSlot.error);
});

test('blindrank computes 100% match for identical rankings and 0% for exact reverse', () => {
  const rng = createRng(404);
  let same = blindrank.initState({ settings: { pack: 'dates' }, rng });
  for (let i = 0; i < 5; i += 1) {
    same = blindrank.handleAction({ state: same, seat: 0, action: 'place', payload: { slot: i }, players: PLAYERS }).state;
    const res = blindrank.handleAction({ state: same, seat: 1, action: 'place', payload: { slot: i }, players: PLAYERS });
    same = res.state;
    if (i === 4) {
      assert.equal(res.finished, true);
      assert.equal(same.matchStats.matchPct, 100);
      assert.equal(same.matchStats.exactMatches, 5);
    }
  }

  let rev = blindrank.initState({ settings: { pack: 'superpowers' }, rng });
  for (let i = 0; i < 5; i += 1) {
    rev = blindrank.handleAction({ state: rev, seat: 0, action: 'place', payload: { slot: i }, players: PLAYERS }).state;
    const res = blindrank.handleAction({ state: rev, seat: 1, action: 'place', payload: { slot: 4 - i }, players: PLAYERS });
    rev = res.state;
    if (i === 4) {
      assert.equal(res.finished, true);
      assert.equal(rev.matchStats.matchPct, 0);
      assert.equal(rev.matchStats.totalDiff, 12);
      assert.equal(rev.matchStats.biggest.diff, 4);
    }
  }
});

test('blindrank integrates with registries and bot completes matches across difficulties', () => {
  const registry = new GameRegistry();
  const botRegistry = new BotRegistry();
  assert.equal(registry.has('blindrank'), true);
  assert.equal(botRegistry.has('blindrank'), true);

  const rooms = new HubRoomManager(registry);
  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });
  const started = rooms.startGame(room.code, p0.token, 'blindrank', { pack: 'weekend' });
  assert.equal(started.gameId, 'blindrank');

  for (const difficulty of ['easy', 'medium', 'hard']) {
    const rng = createRng(500 + difficulty.length);
    let s = blindrank.initState({ settings: { pack: 'random' }, rng });
    let finished = false;
    let steps = 0;
    while (!finished && steps < 20) {
      steps += 1;
      for (const seat of [0, 1]) {
        if (finished) break;
        const view = blindrank.serializeForPlayer(s, seat);
        const move = blindrankBot.chooseAction({ viewState: view, seat, difficulty, rng });
        if (!move) continue;
        const res = blindrank.handleAction({ state: s, seat, action: move.action, payload: move.payload, players: PLAYERS });
        assert.equal(res.error, undefined);
        s = res.state;
        finished = Boolean(res.finished);
      }
    }
    assert.equal(finished, true);
    assert.equal(s.status, 'finished');
    assert.ok(s.matchStats.matchPct >= 0 && s.matchStats.matchPct <= 100);
  }
});
