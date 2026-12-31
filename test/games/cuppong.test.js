'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const cuppong = require('../../server/games/cuppong');
const cuppongBot = require('../../server/bots/cuppong');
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

function solveArc(cup, flightTime = 0.9) {
  const dx = cup.x - cuppong.LAUNCH_POS.x;
  const dz = cup.z - cuppong.LAUNCH_POS.z;
  const dy = cuppong.CUP_HEIGHT - cuppong.LAUNCH_POS.y;
  return {
    vx: dx / flightTime,
    vz: dz / flightTime,
    vy: (dy - 0.5 * cuppong.GRAVITY * flightTime * flightTime) / flightTime,
  };
}

test('cuppong exports metadata, defaultSettings, and validates settings', () => {
  assert.equal(cuppong.id, 'cuppong');
  assert.equal(cuppong.meta.name, 'Cup Pong 3D');
  assert.deepEqual(cuppong.meta.category, ['3D', 'Quick']);
  assert.equal(cuppong.meta.order, 20);
  assert.deepEqual(cuppong.defaultSettings, { cupCount: 6, bounceBonus: false });
  assert.deepEqual(cuppong.validateSettings({ cupCount: 10, bounceBonus: true }), { cupCount: 10, bounceBonus: true });
  assert.deepEqual(cuppong.validateSettings({ cupCount: 99, bounceBonus: '' }), { cupCount: 6, bounceBonus: false });
});

test('cuppong builds 6-cup and 10-cup triangular racks', () => {
  const six = cuppong.initState({ settings: { cupCount: 6 } });
  assert.equal(six.racks[0].length, 6);
  assert.equal(six.racks[1].length, 6);
  const ten = cuppong.initState({ settings: { cupCount: 10 } });
  assert.equal(ten.racks[0].length, 10);
  assert.equal(ten.racks[1].length, 10);
});

test('cuppong sinks a well-aimed arc shot, keeps turn, and bounceBonus clears 2 cups', () => {
  const s = cuppong.initState({ settings: { cupCount: 6, bounceBonus: false }, starterSeat: 0 });
  const target = s.racks[1][0];
  const arc = solveArc(target, 0.9);
  const res = cuppong.handleAction({ state: s, seat: 0, action: 'throw', payload: arc, players: PLAYERS });

  assert.equal(res.error, undefined);
  assert.equal(res.state.lastShot.sunkCupIds.length, 1);
  assert.equal(res.state.scores[0], 1);
  assert.equal(res.state.turnSeat, 0); // shooter keeps turn on sink!
  assert.ok(res.state.lastShot.frames.length >= 4);

  // Test bounce bonus: aim low so ball bounces on table into the front cup
  const bounceState = cuppong.initState({ settings: { cupCount: 6, bounceBonus: true }, starterSeat: 0 });
  // Find a bounce shot that lands in cup 0 using deterministic search
  let foundBounce = null;
  for (let vz = -10.5; vz <= -6.0 && !foundBounce; vz += 0.25) {
    for (let vy = 1.6; vy <= 4.6 && !foundBounce; vy += 0.15) {
      const sim = cuppong.simulateThrow({ targetRack: bounceState.racks[1], vx: 0, vy, vz });
      if (sim.bouncedTable && sim.hitCupId !== null) {
        foundBounce = { vx: 0, vy, vz };
      }
    }
  }
  assert.ok(foundBounce, 'Expected to find a valid bounce-in shot');
  const bRes = cuppong.handleAction({ state: bounceState, seat: 0, action: 'throw', payload: foundBounce, players: PLAYERS });
  assert.equal(bRes.error, undefined);
  assert.equal(bRes.state.lastShot.bounceBonusTriggered, true);
  assert.equal(bRes.state.lastShot.sunkCupIds.length, 2);
  assert.equal(bRes.state.scores[0], 2);
});

test('cuppong finishes match when last cup is cleared and integrates with registries', () => {
  const registry = new GameRegistry();
  const botRegistry = new BotRegistry();
  assert.equal(registry.has('cuppong'), true);
  assert.equal(botRegistry.has('cuppong'), true);

  const s = cuppong.initState({ settings: { cupCount: 6 }, starterSeat: 0 });
  // Leave only 1 cup on opponent's rack
  s.racks[1] = s.racks[1].map((c, idx) => ({ ...c, alive: idx === 0 }));
  const res = cuppong.handleAction({
    state: s,
    seat: 0,
    action: 'throw',
    payload: solveArc(s.racks[1][0], 0.9),
    players: PLAYERS,
  });

  assert.equal(res.finished, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.winnerSeat, 0);
  assert.equal(res.state.turnSeat, null);
  assert.match(res.result.summary, /Cup Pong 3D/);

  const rooms = new HubRoomManager(registry);
  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });
  const started = rooms.startGame(room.code, p0.token, 'cuppong', { cupCount: 6, bounceBonus: false });
  assert.equal(started.gameId, 'cuppong');
});

test('cuppong bot completes matches cleanly across easy/medium/hard with zero illegal throws', () => {
  for (const difficulty of ['easy', 'medium', 'hard']) {
    let state = cuppong.initState({ settings: { cupCount: 6, bounceBonus: difficulty === 'hard' }, starterSeat: 0 });
    const rng = createRng(difficulty === 'easy' ? 101 : difficulty === 'medium' ? 202 : 303);
    let moves = 0;

    while (state.status === 'playing' && moves < 80) {
      const seat = state.turnSeat;
      const decision = cuppongBot.chooseAction({
        viewState: state,
        seat,
        settings: state.settings,
        difficulty,
        rng,
      });
      assert.ok(decision && decision.action === 'throw');
      const res = cuppong.handleAction({
        state,
        seat,
        action: decision.action,
        payload: decision.payload,
        players: PLAYERS,
      });
      assert.equal(res.error, undefined, `cuppong bot illegal move (${difficulty}): ${res.error}`);
      state = res.state;
      moves += 1;
    }

    assert.equal(state.status, 'finished', `cuppong bot match (${difficulty}) should finish`);
  }
});
