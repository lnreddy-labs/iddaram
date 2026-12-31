'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const airhockey = require('../../server/games/airhockey');
const { GameRegistry } = require('../../server/gameRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

test('airhockey exports required metadata, defaultSettings, and settingSchema', () => {
  assert.equal(airhockey.id, 'airhockey');
  assert.equal(airhockey.meta.id, 'airhockey');
  assert.equal(airhockey.meta.name, 'Air Hockey');
  assert.equal(airhockey.meta.icon, '🏒');
  assert.equal(airhockey.meta.accent, 'teal');
  assert.deepEqual(airhockey.meta.category, ['Quick', 'Board']);
  assert.equal(airhockey.meta.duration, '3–5 min');
  assert.equal(airhockey.meta.players, '2 Players');
  assert.equal(airhockey.meta.supportsUndo, false);
  assert.equal(airhockey.meta.supportsTimer, true);
  assert.equal(airhockey.meta.order, 18);

  assert.deepEqual(airhockey.defaultSettings, {
    targetGoals: 3,
    tableStyle: 'classic',
  });
  assert.deepEqual(
    airhockey.settingSchema.map((s) => s.key),
    ['targetGoals', 'tableStyle']
  );
  assert.deepEqual(
    airhockey.settingSchema[0].options.map((o) => o.value),
    [3, 5, 7]
  );
  assert.deepEqual(
    airhockey.settingSchema[1].options.map((o) => o.value),
    ['classic', 'bumpers']
  );
});

test('validateSettings normalizes valid values and falls back on invalid inputs', () => {
  assert.deepEqual(airhockey.validateSettings({}), {
    targetGoals: 3,
    tableStyle: 'classic',
  });
  assert.deepEqual(
    airhockey.validateSettings({ targetGoals: 5, tableStyle: 'bumpers' }),
    { targetGoals: 5, tableStyle: 'bumpers' }
  );
  assert.deepEqual(
    airhockey.validateSettings({ targetGoals: '7', tableStyle: 'classic' }),
    { targetGoals: 7, tableStyle: 'classic' }
  );
  assert.deepEqual(
    airhockey.validateSettings({ targetGoals: 99, tableStyle: 'neon' }),
    { targetGoals: 3, tableStyle: 'classic' }
  );
  assert.deepEqual(airhockey.validateSettings(null), {
    targetGoals: 3,
    tableStyle: 'classic',
  });
});

test('initState initializes table geometry, home positions, and bumpers correctly', () => {
  const classic = airhockey.initState({ starterSeat: 0 });
  assert.deepEqual(classic.puck, { x: 50, y: 80 });
  assert.deepEqual(classic.strikers, [
    { x: 50, y: 128 },
    { x: 50, y: 32 },
  ]);
  assert.deepEqual(classic.scores, [0, 0]);
  assert.equal(classic.turnSeat, 0);
  assert.equal(classic.status, 'playing');
  assert.equal(classic.winnerSeat, null);
  assert.equal(classic.lastShot, null);
  assert.equal(classic.table.width, 100);
  assert.equal(classic.table.height, 160);
  assert.equal(classic.table.goalMinX, 33);
  assert.equal(classic.table.goalMaxX, 67);
  assert.equal(classic.table.strikerRadius, 7.5);
  assert.equal(classic.table.puckRadius, 5.5);
  assert.deepEqual(classic.table.bumpers, []);

  const bumpers = airhockey.initState({
    starterSeat: 1,
    settings: { targetGoals: 5, tableStyle: 'bumpers' },
  });
  assert.equal(bumpers.turnSeat, 1);
  assert.equal(bumpers.settings.targetGoals, 5);
  assert.equal(bumpers.settings.tableStyle, 'bumpers');
  assert.equal(bumpers.table.bumpers.length, 2);
});

test('physics simulation is 100% deterministic for identical inputs', () => {
  const s = airhockey.initState({ starterSeat: 0, settings: { tableStyle: 'bumpers' } });
  const r1 = airhockey.handleAction({
    state: s,
    seat: 0,
    action: 'flick',
    payload: { vx: 2.35, vy: -3.75 },
    players: PLAYERS,
  });
  const r2 = airhockey.handleAction({
    state: s,
    seat: 0,
    action: 'flick',
    payload: { vx: 2.35, vy: -3.75 },
    players: PLAYERS,
  });

  assert.equal(r1.error, undefined);
  assert.deepEqual(r1.state.lastShot, r2.state.lastShot);
  assert.deepEqual(r1.state.puck, r2.state.puck);
  assert.deepEqual(r1.state.strikers, r2.state.strikers);
  assert.ok(r1.state.lastShot.frames.length >= 4);
  assert.ok(Array.isArray(r1.state.lastShot.frames[0].p));
  assert.ok(Array.isArray(r1.state.lastShot.frames[0].s0));
  assert.ok(Array.isArray(r1.state.lastShot.frames[0].s1));
});

test('straight shot into top goal scores for Seat 0, resets table, and gives kickoff to Seat 1', () => {
  // Position Seat 1 striker out of the center lane so Seat 0 has a clean straight shot
  const state = {
    ...airhockey.initState({ starterSeat: 0, settings: { targetGoals: 3, tableStyle: 'classic' } }),
    strikers: [
      { x: 50, y: 128 },
      { x: 20, y: 32 },
    ],
  };

  const res = airhockey.handleAction({
    state,
    seat: 0,
    action: 'flick',
    payload: { vx: 0, vy: -4.6 },
    players: PLAYERS,
  });

  assert.equal(res.error, undefined);
  assert.equal(res.finished, false);
  assert.deepEqual(res.state.scores, [1, 0]);
  assert.equal(res.state.lastShot.goalSeat, 0);
  assert.equal(res.state.lastShot.ownGoal, false);
  assert.ok(res.state.lastShot.impacts.some((imp) => imp.kind === 'puck'));
  assert.ok(res.state.lastShot.impacts.some((imp) => imp.kind === 'goal'));

  // After goal: table resets and conceded player (Seat 1) gets kickoff
  assert.deepEqual(res.state.puck, { x: 50, y: 80 });
  assert.deepEqual(res.state.strikers, [
    { x: 50, y: 128 },
    { x: 50, y: 32 },
  ]);
  assert.equal(res.state.turnSeat, 1);
});

test('straight shot into bottom goal scores for Seat 1 and own-goals count for opponent', () => {
  const s1State = {
    ...airhockey.initState({ starterSeat: 1, settings: { targetGoals: 3, tableStyle: 'classic' } }),
    strikers: [
      { x: 82, y: 128 },
      { x: 50, y: 32 },
    ],
  };

  const s1Res = airhockey.handleAction({
    state: s1State,
    seat: 1,
    action: 'flick',
    payload: { vx: 0, vy: 4.6 },
    players: PLAYERS,
  });
  assert.equal(s1Res.error, undefined);
  assert.deepEqual(s1Res.state.scores, [0, 1]);
  assert.equal(s1Res.state.lastShot.goalSeat, 1);
  assert.equal(s1Res.state.lastShot.ownGoal, false);
  assert.equal(s1Res.state.turnSeat, 0);

  // Own goal: Seat 0 blasts puck downward into their own bottom goal
  const ownGoalState = {
    ...airhockey.initState({ starterSeat: 0, settings: { targetGoals: 3 } }),
    puck: { x: 50, y: 120 },
    strikers: [
      { x: 50, y: 95 },
      { x: 20, y: 30 },
    ],
  };
  const ownRes = airhockey.handleAction({
    state: ownGoalState,
    seat: 0,
    action: 'flick',
    payload: { vx: 0, vy: 4.6 },
    players: PLAYERS,
  });
  assert.equal(ownRes.error, undefined);
  assert.deepEqual(ownRes.state.scores, [0, 1]);
  assert.equal(ownRes.state.lastShot.goalSeat, 1);
  assert.equal(ownRes.state.lastShot.ownGoal, true);
  assert.equal(ownRes.state.turnSeat, 0);
});

test('wall bank shot bounces off side rail, records wall impact, swaps turn, and preserves non-overlapping rest state', () => {
  const state = airhockey.initState({ starterSeat: 0, settings: { tableStyle: 'classic' } });

  // Shoot sideways into right wall without scoring
  const res = airhockey.handleAction({
    state,
    seat: 0,
    action: 'flick',
    payload: { vx: 4.2, vy: -0.6 },
    players: PLAYERS,
  });

  assert.equal(res.error, undefined);
  assert.equal(res.finished, false);
  assert.equal(res.state.lastShot.goalSeat, null);
  assert.equal(res.state.turnSeat, 1);
  assert.ok(res.state.lastShot.impacts.some((imp) => imp.kind === 'wall'));

  // Striker 0 must have moved from home and remain cleanly inside table bounds
  assert.notDeepEqual(res.state.strikers[0], { x: 50, y: 128 });
  assert.ok(res.state.strikers[0].x >= airhockey.STRIKER_RADIUS);
  assert.ok(res.state.strikers[0].x <= airhockey.TABLE_WIDTH - airhockey.STRIKER_RADIUS);
  assert.ok(res.state.strikers[0].y >= airhockey.STRIKER_RADIUS);
  assert.ok(res.state.strikers[0].y <= airhockey.TABLE_HEIGHT - airhockey.STRIKER_RADIUS);

  // Verify no overlap between puck and strikers
  const d0 = Math.hypot(
    res.state.puck.x - res.state.strikers[0].x,
    res.state.puck.y - res.state.strikers[0].y
  );
  const d1 = Math.hypot(
    res.state.puck.x - res.state.strikers[1].x,
    res.state.puck.y - res.state.strikers[1].y
  );
  assert.ok(d0 >= airhockey.STRIKER_RADIUS + airhockey.PUCK_RADIUS - 0.15);
  assert.ok(d1 >= airhockey.STRIKER_RADIUS + airhockey.PUCK_RADIUS - 0.15);
});

test('bumper collision triggers in bumpers mode and separates bodies cleanly', () => {
  const state = {
    ...airhockey.initState({
      starterSeat: 0,
      settings: { targetGoals: 3, tableStyle: 'bumpers' },
    }),
    strikers: [
      { x: 24, y: 120 },
      { x: 50, y: 32 },
    ],
  };

  // Shoot straight up into the left bumper at (24, 80)
  const res = airhockey.handleAction({
    state,
    seat: 0,
    action: 'flick',
    payload: { vx: 0.15, vy: -4.2 },
    players: PLAYERS,
  });

  assert.equal(res.error, undefined);
  assert.ok(res.state.lastShot.bumperHits >= 1);
  assert.ok(res.state.lastShot.impacts.some((imp) => imp.kind === 'bumper'));

  // Striker must not remain overlapping the bumper
  const bumper = res.state.table.bumpers[0];
  const dist = Math.hypot(
    res.state.strikers[0].x - bumper.x,
    res.state.strikers[0].y - bumper.y
  );
  assert.ok(dist >= airhockey.STRIKER_RADIUS + bumper.r - 0.15);
});

test('handleAction clamps excessive speed and rejects micro-taps, invalid velocity, out-of-turn, and finished state', () => {
  const state = airhockey.initState({ starterSeat: 0 });

  // Out of turn
  assert.ok(airhockey.handleAction({ state, seat: 1, action: 'flick', payload: { vx: 0, vy: 3 } }).error);
  // Unsupported action
  assert.ok(airhockey.handleAction({ state, seat: 0, action: 'push', payload: { vx: 0, vy: -3 } }).error);
  // Invalid seat
  assert.ok(airhockey.handleAction({ state, seat: 2, action: 'flick', payload: { vx: 0, vy: -3 } }).error);
  // Invalid / non-finite velocity
  assert.ok(airhockey.handleAction({ state, seat: 0, action: 'flick', payload: { vx: 'abc', vy: -2 } }).error);
  assert.ok(airhockey.handleAction({ state, seat: 0, action: 'flick', payload: { vx: Infinity, vy: 0 } }).error);
  // Micro-tap below MIN_LAUNCH_SPEED (0.4)
  assert.ok(airhockey.handleAction({ state, seat: 0, action: 'flick', payload: { vx: 0.1, vy: -0.1 } }).error);

  // Excessive velocity is clamped cleanly to MAX_LAUNCH_SPEED (4.6)
  const clamped = airhockey.handleAction({
    state,
    seat: 0,
    action: 'flick',
    payload: { vx: 30, vy: -40 },
    players: PLAYERS,
  });
  assert.equal(clamped.error, undefined);
  const recordedSpeed = Math.hypot(clamped.state.lastShot.vx, clamped.state.lastShot.vy);
  assert.ok(Math.abs(recordedSpeed - airhockey.MAX_LAUNCH_SPEED) < 0.01);

  // Reject actions on finished match
  const finishedState = { ...clamped.state, status: 'finished', turnSeat: null };
  assert.ok(
    airhockey.handleAction({ state: finishedState, seat: 1, action: 'flick', payload: { vx: 0, vy: 2 } }).error
  );
});

test('match finishes when a player reaches targetGoals', () => {
  const state = {
    ...airhockey.initState({ starterSeat: 0, settings: { targetGoals: 3, tableStyle: 'classic' } }),
    scores: [2, 1],
    strikers: [
      { x: 50, y: 128 },
      { x: 18, y: 30 },
    ],
  };

  const res = airhockey.handleAction({
    state,
    seat: 0,
    action: 'flick',
    payload: { vx: 0, vy: -4.6 },
    players: PLAYERS,
  });

  assert.equal(res.error, undefined);
  assert.equal(res.finished, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.winnerSeat, 0);
  assert.equal(res.state.isTie, false);
  assert.equal(res.state.turnSeat, null);
  assert.deepEqual(res.state.scores, [3, 1]);
  assert.equal(res.result.winnerSeat, 0);
  assert.equal(res.result.isTie, false);
  assert.match(res.result.summary, /Hari/);
  assert.match(res.result.summary, /3–1/);
});

test('airhockey integrates cleanly with GameRegistry and HubRoomManager', () => {
  const registry = new GameRegistry();
  assert.equal(registry.has('airhockey'), true);

  const metaEntry = registry.listMeta().find((m) => m.id === 'airhockey');
  assert.ok(metaEntry);
  assert.equal(metaEntry.order, 18);

  const rooms = new HubRoomManager(registry);
  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  const { player: p1 } = rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });

  const start = rooms.startGame(room.code, p0.token, 'airhockey', {
    targetGoals: 5,
    tableStyle: 'bumpers',
  });
  assert.equal(start.gameId, 'airhockey');
  assert.deepEqual(room.gameSettings, { targetGoals: 5, tableStyle: 'bumpers' });

  // Out-of-turn flick rejected through HubRoomManager
  const badTurn = rooms.handleGameAction(room.code, p1.token, 'flick', { vx: 0, vy: 3 });
  assert.ok(badTurn.error);

  // Micro-tap rejected through HubRoomManager
  const microTap = rooms.handleGameAction(room.code, p0.token, 'flick', { vx: 0.05, vy: -0.05 });
  assert.ok(microTap.error);

  // Valid flick succeeds and advances state
  const ok = rooms.handleGameAction(room.code, p0.token, 'flick', { vx: 1.5, vy: -3.8 });
  assert.equal(ok.error, undefined);
  assert.equal(room.currentGame.state.shotCount, 1);
  assert.ok(room.currentGame.state.lastShot.frames.length >= 2);

  const s0View = rooms.serializeForPlayer(room, 0);
  const s1View = rooms.serializeForPlayer(room, 1);
  assert.equal(s0View.game.state.shotCount, 1);
  assert.equal(s1View.game.state.shotCount, 1);
  assert.deepEqual(s0View.game.state.lastShot, s1View.game.state.lastShot);
});

test('airhockey bot avoids own-goal suicide when puck is behind its striker', () => {
  const airhockeyBot = require('../../server/bots/airhockey');
  const state = {
    ...airhockey.initState({ starterSeat: 1, settings: { targetGoals: 3, tableStyle: 'classic' } }),
    puck: { x: 50, y: 18 },
    strikers: [
      { x: 50, y: 128 },
      { x: 50, y: 42 },
    ],
  };

  for (const difficulty of ['easy', 'medium', 'hard']) {
    for (let i = 0; i < 10; i += 1) {
      const seedRng = () => ((i * 37 + 13) % 100) / 100;
      const decision = airhockeyBot.chooseAction({
        viewState: state,
        seat: 1,
        settings: state.settings,
        difficulty,
        rng: seedRng,
      });
      assert.ok(decision && decision.action === 'flick');
      const res = airhockey.handleAction({
        state,
        seat: 1,
        action: decision.action,
        payload: decision.payload,
        players: PLAYERS,
      });
      assert.equal(res.error, undefined);
      assert.equal(res.state.lastShot.ownGoal, false, `${difficulty} bot scored own goal when puck was behind striker`);
    }
  }
});
