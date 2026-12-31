'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const perfectcut = require('../../server/games/perfectcut');
const perfectcutBot = require('../../server/bots/perfectcut');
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

test('perfectcut exports metadata, defaultSettings, and validates settings', () => {
  assert.equal(perfectcut.id, 'perfectcut');
  assert.equal(perfectcut.meta.name, 'Perfect Cut');
  assert.deepEqual(perfectcut.meta.category, ['Originals', 'Quick']);
  assert.equal(perfectcut.meta.order, 3);
  assert.deepEqual(perfectcut.defaultSettings, { rounds: 5 });
  assert.deepEqual(perfectcut.validateSettings({ rounds: 3 }), { rounds: 3 });
  assert.deepEqual(perfectcut.validateSettings({ rounds: 9 }), { rounds: 5 });
});

test('perfectcut scoring math rewards precision across all 5 challenge types', () => {
  // Perfect circle
  const circlePts = [];
  for (let i = 0; i <= 40; i += 1) {
    const a = (i / 40) * Math.PI * 2;
    circlePts.push([50 + Math.cos(a) * 30, 50 + Math.sin(a) * 30]);
  }
  assert.ok(perfectcut.scoreCircle(circlePts).score >= 98);
  assert.equal(perfectcut.scoreCircle([[10, 10], [11, 11]]).score, 0);

  // Exact 50/50 cake slice vs missed cake
  assert.equal(perfectcut.scoreSlice([[10, 50], [90, 50]]).score, 100);
  assert.equal(perfectcut.scoreSlice([[5, 5], [95, 5]]).score, 0);

  // Blind 4.00s hold
  assert.equal(perfectcut.scoreHold(4000, 4000).score, 100);
  assert.ok(perfectcut.scoreHold(4500, 4000).score < 100);
  assert.equal(perfectcut.scoreHold(50, 4000).score, 0);

  // Exact 90° angle
  const anglePts = [[20, 20], [20, 40], [20, 60], [40, 60], [60, 60]];
  assert.equal(perfectcut.scoreAngle(anglePts, 90).score, 100);

  // Midpoint tap
  assert.equal(perfectcut.scoreMidpoint(50, 50).score, 100);
  assert.ok(perfectcut.scoreMidpoint(20, 50).score < 20);
});

test('perfectcut masks opponent submission until both submit', () => {
  const s = perfectcut.initState({ settings: { rounds: 3 } });
  assert.equal(s.turnSeat, null);
  assert.equal(s.totalRounds, 3);

  const r0 = perfectcut.handleAction({
    state: s,
    seat: 0,
    action: 'submit',
    payload: { points: [[10, 50], [90, 50]] },
    players: PLAYERS,
  });
  assert.equal(r0.error, undefined);

  const oppView = perfectcut.serializeForPlayer(r0.state, 1);
  assert.equal(oppView.opponentSubmitted, true);
  assert.equal(oppView.submissions[0], null);

  const dup = perfectcut.handleAction({ state: r0.state, seat: 0, action: 'submit', payload: { points: [] }, players: PLAYERS });
  assert.ok(dup.error);
});

test('perfectcut integrates with registries and bot completes 3 & 5 round matches', () => {
  const registry = new GameRegistry();
  const botRegistry = new BotRegistry();
  assert.equal(registry.has('perfectcut'), true);
  assert.equal(botRegistry.has('perfectcut'), true);

  const rooms = new HubRoomManager(registry);
  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });
  const started = rooms.startGame(room.code, p0.token, 'perfectcut', { rounds: 5 });
  assert.equal(started.gameId, 'perfectcut');

  for (const rounds of [3, 5]) {
    for (const difficulty of ['easy', 'medium', 'hard']) {
      const rng = createRng(rounds * 1000 + difficulty.length);
      let s = perfectcut.initState({ settings: { rounds }, rng });
      let finished = false;
      let steps = 0;
      while (!finished && steps < 25) {
        steps += 1;
        for (const seat of [0, 1]) {
          if (finished) break;
          const view = perfectcut.serializeForPlayer(s, seat);
          const move = perfectcutBot.chooseAction({ viewState: view, seat, difficulty, rng });
          if (!move) continue;
          const res = perfectcut.handleAction({ state: s, seat, action: move.action, payload: move.payload, players: PLAYERS });
          assert.equal(res.error, undefined, `Error in ${rounds}/${difficulty}: ${res.error}`);
          s = res.state;
          finished = Boolean(res.finished);
        }
      }
      assert.equal(finished, true);
      assert.equal(s.status, 'finished');
      assert.equal(s.history.length, rounds);
    }
  }
});
