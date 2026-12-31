'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mindsync = require('../../server/games/mindsync');
const mindsyncBot = require('../../server/bots/mindsync');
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

test('mindsync exports metadata, defaultSettings, and validates settings', () => {
  assert.equal(mindsync.id, 'mindsync');
  assert.equal(mindsync.meta.name, 'Mind Sync');
  assert.deepEqual(mindsync.meta.category, ['Originals', 'Quick']);
  assert.equal(mindsync.meta.order, 1);
  assert.deepEqual(mindsync.defaultSettings, { mode: 'samebrain', rounds: 5 });
  assert.deepEqual(mindsync.validateSettings({ mode: 'clue', rounds: 7 }), { mode: 'clue', rounds: 7 });
  assert.deepEqual(mindsync.validateSettings({ mode: 'invalid', rounds: 99 }), { mode: 'samebrain', rounds: 5 });
});

test('mindsync samebrain mode hides opponent pick until reveal and computes sync %', () => {
  const rng = createRng(101);
  let s = mindsync.initState({ settings: { mode: 'samebrain', rounds: 5 }, rng });
  assert.equal(s.turnSeat, null);

  const r1 = mindsync.handleAction({ state: s, seat: 0, action: 'lock', payload: { value: 70 }, players: PLAYERS, rng });
  assert.equal(r1.error, undefined);
  assert.equal(r1.finished, false);

  const oppView = mindsync.serializeForPlayer(r1.state, 1);
  assert.equal(oppView.opponentLocked, true);
  assert.equal(oppView.picks[0], null); // no peeking!

  const selfView = mindsync.serializeForPlayer(r1.state, 0);
  assert.equal(selfView.picks[0], 70);

  const dup = mindsync.handleAction({ state: r1.state, seat: 0, action: 'lock', payload: { value: 30 }, players: PLAYERS, rng });
  assert.ok(dup.error);

  const r2 = mindsync.handleAction({ state: r1.state, seat: 1, action: 'lock', payload: { value: 65 }, players: PLAYERS, rng });
  assert.equal(r2.error, undefined);
  assert.equal(r2.state.round, 2);
  assert.equal(r2.state.lastReveal.diff, 5);
  assert.equal(r2.state.lastReveal.syncPct, 95);
  assert.equal(r2.state.lastReveal.label, 'TELEPATHIC!');
});

test('mindsync clue mode hides target from guesser and alternates clue giver', () => {
  const rng = createRng(202);
  let s = mindsync.initState({ settings: { mode: 'clue', rounds: 5 }, starterSeat: 0, rng });
  const giverView = mindsync.serializeForPlayer(s, 0);
  const guesserView = mindsync.serializeForPlayer(s, 1);
  assert.equal(typeof giverView.target, 'number');
  assert.equal(guesserView.target, null); // zero spoiler!

  const badClue = mindsync.handleAction({ state: s, seat: 0, action: 'clue', payload: { clue: '   ' }, players: PLAYERS, rng });
  assert.ok(badClue.error);

  const c1 = mindsync.handleAction({ state: s, seat: 0, action: 'clue', payload: { clue: 'Warm tea' }, players: PLAYERS, rng });
  assert.equal(c1.error, undefined);
  assert.equal(c1.state.phase, 'guess');
  assert.equal(c1.state.turnSeat, 1);
  assert.equal(mindsync.serializeForPlayer(c1.state, 1).target, null);

  const target = c1.state.target;
  const g1 = mindsync.handleAction({ state: c1.state, seat: 1, action: 'guess', payload: { value: target }, players: PLAYERS, rng });
  assert.equal(g1.error, undefined);
  assert.equal(g1.state.lastReveal.pts, 4);
  assert.equal(g1.state.lastReveal.label, 'BULLSEYE!');
  assert.equal(g1.state.scores[1], 4);
  assert.equal(g1.state.scores[0], 2);
  assert.equal(g1.state.clueGiverSeat, 1);
  assert.equal(g1.state.phase, 'clue');
});

test('mindsync integrates with registries and bot completes both modes across difficulties', () => {
  const registry = new GameRegistry();
  const botRegistry = new BotRegistry();
  assert.equal(registry.has('mindsync'), true);
  assert.equal(botRegistry.has('mindsync'), true);

  const rooms = new HubRoomManager(registry);
  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });
  const started = rooms.startGame(room.code, p0.token, 'mindsync', { mode: 'samebrain', rounds: 5 });
  assert.equal(started.gameId, 'mindsync');

  for (const mode of ['samebrain', 'clue']) {
    for (const difficulty of ['easy', 'medium', 'hard']) {
      const rng = createRng(mode.length * 100 + difficulty.length);
      let s = mindsync.initState({ settings: { mode, rounds: 5 }, rng });
      let steps = 0;
      let finished = false;
      while (!finished && steps < 40) {
        steps += 1;
        let acted = false;
        for (const seat of [0, 1]) {
          if (finished) break;
          const view = mindsync.serializeForPlayer(s, seat);
          const move = mindsyncBot.chooseAction({ viewState: view, seat, difficulty, rng });
          if (!move) continue;
          acted = true;
          const res = mindsync.handleAction({ state: s, seat, action: move.action, payload: move.payload, players: PLAYERS, rng });
          assert.equal(res.error, undefined, `Unexpected error in ${mode}/${difficulty}: ${res.error}`);
          s = res.state;
          finished = Boolean(res.finished);
        }
        assert.ok(acted, `Stalled in ${mode}/${difficulty}`);
      }
      assert.equal(finished, true, `${mode}/${difficulty} should finish cleanly`);
      assert.equal(s.status, 'finished');
      assert.equal(s.syncHistory.length, 5);
    }
  }
});
