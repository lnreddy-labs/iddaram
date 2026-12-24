'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

const ludo = require('../../server/games/ludo');
const { GameRegistry } = require('../../server/gameRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

function withForcedRolls(rolls, fn) {
  const original = crypto.randomInt;
  let i = 0;
  crypto.randomInt = (min, max) => {
    assert.equal(min, 1);
    assert.equal(max, 7);
    if (i >= rolls.length) {
      throw new Error(`Ran out of mocked dice rolls after ${i}`);
    }
    return rolls[i++];
  };
  try {
    return fn();
  } finally {
    crypto.randomInt = original;
  }
}

function roll(state, seat) {
  return ludo.handleAction({ state, seat, action: 'roll', payload: {}, players: PLAYERS });
}

function move(state, seat, tokenIdx) {
  return ludo.handleAction({ state, seat, action: 'move', payload: { tokenIdx }, players: PLAYERS });
}

function setColor(state, seat, color) {
  return ludo.handleAction({ state, seat, action: 'setColor', payload: { color }, players: PLAYERS });
}

test('metadata, settings validation, track geometry, and initial state (2 & 4 pawns)', () => {
  assert.equal(ludo.id, 'ludo');
  assert.equal(ludo.meta.id, 'ludo');
  assert.equal(ludo.meta.name, 'Ludo');
  assert.equal(ludo.meta.accent, 'coral');
  assert.equal(ludo.meta.supportsUndo, false);
  assert.equal(ludo.meta.supportsTimer, true);
  assert.equal(ludo.meta.order, 13);
  assert.deepEqual(ludo.defaultSettings, { tokensPerPlayer: 4, starterColor: 'red' });
  assert.deepEqual(ludo.SAFE_SQUARES, [0, 8, 13, 21, 26, 34, 39, 47]);

  // Verify 52-square ring continuity around the 3x3 center box
  assert.equal(ludo.GLOBAL_PATH_COORDS.length, 52);
  const innerCorners = new Set([4, 17, 30, 43]);
  const seen = new Set();
  for (let i = 0; i < 52; i += 1) {
    const [r1, c1] = ludo.GLOBAL_PATH_COORDS[i];
    const [r2, c2] = ludo.GLOBAL_PATH_COORDS[(i + 1) % 52];
    const key = `${r1},${c1}`;
    assert.equal(seen.has(key), false, `Duplicate ring coordinate at ${i}: ${key}`);
    seen.add(key);
    const dr = Math.abs(r1 - r2);
    const dc = Math.abs(c1 - c2);
    assert.equal(Math.max(dr, dc), 1, `Gap between ring index ${i} and ${(i + 1) % 52}`);
    const expectedManhattan = innerCorners.has(i) ? 2 : 1;
    assert.equal(dr + dc, expectedManhattan, `Unexpected step shape between ring index ${i} and ${(i + 1) % 52}`);
  }
  assert.deepEqual(ludo.GLOBAL_PATH_COORDS[0], [13, 6]);
  assert.deepEqual(ludo.GLOBAL_PATH_COORDS[26], [1, 8]);

  // Home stretches connect smoothly from global 50 & 24
  assert.deepEqual(ludo.GLOBAL_PATH_COORDS[50], [14, 7]);
  assert.deepEqual(ludo.HOME_STRETCH_COORDS[0][0], [13, 7]);
  assert.deepEqual(ludo.GLOBAL_PATH_COORDS[24], [0, 7]);
  assert.deepEqual(ludo.HOME_STRETCH_COORDS[1][0], [1, 7]);

  // Validate settings normalization (tokens + starterColor)
  assert.deepEqual(ludo.validateSettings({ tokensPerPlayer: 2 }), { tokensPerPlayer: 2, starterColor: 'red' });
  assert.deepEqual(ludo.validateSettings({ tokensPerPlayer: '2', starterColor: 'blue' }), { tokensPerPlayer: 2, starterColor: 'blue' });
  assert.deepEqual(ludo.validateSettings({ tokensPerPlayer: 4, starterColor: 'PURPLE' }), { tokensPerPlayer: 4, starterColor: 'purple' });
  assert.deepEqual(ludo.validateSettings({ tokensPerPlayer: 9, starterColor: 'invalid' }), { tokensPerPlayer: 4, starterColor: 'red' });
  assert.deepEqual(ludo.validateSettings({}), { tokensPerPlayer: 4, starterColor: 'red' });

  // Init 4-pawn default
  const s4 = ludo.initState({ starterSeat: 0 });
  assert.equal(s4.tokensPerPlayer, 4);
  assert.deepEqual(s4.colors, ['red', 'yellow']);
  assert.deepEqual(s4.tokens, [[-1, -1, -1, -1], [-1, -1, -1, -1]]);
  assert.equal(s4.turnSeat, 0);
  assert.equal(s4.phase, 'roll');
  assert.equal(s4.dice, null);
  assert.deepEqual(s4.movableTokens, []);
  assert.equal(s4.consecutiveSixes, 0);
  assert.equal(s4.status, 'playing');

  // Init 2-token quick mode with custom starter color -> automatic opposite pairing
  const s2 = ludo.initState({ settings: { tokensPerPlayer: 2, starterColor: 'blue' }, starterSeat: 1 });
  assert.equal(s2.tokensPerPlayer, 2);
  assert.deepEqual(s2.colors, ['blue', 'green']);
  assert.deepEqual(s2.tokens, [[-1, -1], [-1, -1]]);
  assert.equal(s2.turnSeat, 1);
  assert.equal(ludo.serializeForPlayer(s2), s2);
});

test('color selection enforces unique colors and works anytime during play', () => {
  const s0 = ludo.initState({ settings: { tokensPerPlayer: 2, starterColor: 'red' }, starterSeat: 0 });
  assert.deepEqual(s0.colors, ['red', 'yellow']);

  // Seat 1 can change color even when it is NOT their turn
  const c1 = setColor(s0, 1, 'blue');
  assert.equal(c1.error, undefined);
  assert.deepEqual(c1.state.colors, ['red', 'blue']);
  assert.equal(c1.state.turnSeat, 0, 'Changing color must not pass the turn');
  assert.equal(c1.state.phase, 'roll');
  assert.equal(c1.undoable, false);
  assert.deepEqual(c1.event, { type: 'color', seat: 1, color: 'blue' });

  // Seat 0 cannot pick partner's current color ('blue')
  const conflict = setColor(c1.state, 0, 'blue');
  assert.ok(conflict.error);

  // Invalid color rejected
  assert.ok(setColor(c1.state, 0, 'neon-rainbow').error);

  // Picking an open color succeeds cleanly
  const c0 = setColor(c1.state, 0, 'purple');
  assert.equal(c0.error, undefined);
  assert.deepEqual(c0.state.colors, ['purple', 'blue']);

  // Re-picking own current color is a harmless no-op
  const same = setColor(c0.state, 0, 'purple');
  assert.equal(same.error, undefined);
  assert.deepEqual(same.state.colors, ['purple', 'blue']);

  // Now 'red' is free again for Seat 1!
  const freed = setColor(c0.state, 1, 'red');
  assert.equal(freed.error, undefined);
  assert.deepEqual(freed.state.colors, ['purple', 'red']);
});

test('exiting yard on 6, auto-pass when stuck, bonus roll on 6, and auto-move for single legal pawn', () => {
  const s0 = ludo.initState({ settings: { tokensPerPlayer: 2 }, starterSeat: 0 });

  withForcedRolls([5, 6, 3], () => {
    // Seat 0 rolls 5 with all pawns in yard -> auto-pass to seat 1
    const r1 = roll(s0, 0);
    assert.equal(r1.error, undefined);
    assert.equal(r1.event.passed, true);
    assert.equal(r1.event.autoMoved, false);
    assert.equal(r1.state.turnSeat, 1);
    assert.equal(r1.state.phase, 'roll');
    assert.equal(r1.state.dice, null);
    assert.equal(r1.state.lastDice, 5);
    assert.deepEqual(r1.state.tokens[0], [-1, -1]);

    // Wrong turn & invalid move rejected
    assert.ok(roll(r1.state, 0).error);
    assert.ok(move(r1.state, 1, 0).error);

    // Seat 1 rolls 6 -> both yard pawns can exit (2 choices -> waits for manual pick)
    const r2 = roll(r1.state, 1);
    assert.equal(r2.state.phase, 'move');
    assert.equal(r2.state.dice, 6);
    assert.deepEqual(r2.state.movableTokens, [0, 1]);
    assert.equal(r2.event.autoMoved, false);
    assert.equal(r2.state.consecutiveSixes, 1);
    assert.ok(roll(r2.state, 1).error);

    // Exit pawn 0 -> moves to pos 0, keeps bonus turn because dice === 6
    const m1 = move(r2.state, 1, 0);
    assert.equal(m1.error, undefined);
    assert.equal(m1.state.tokens[1][0], 0);
    assert.equal(m1.state.turnSeat, 1);
    assert.equal(m1.state.phase, 'roll');
    assert.equal(m1.event.bonusTurn, true);
    assert.equal(m1.event.bonusReason, 'six');

    // Bonus roll is 3 -> only pawn 0 is outside -> AUTO-MOVES to pos 3 and passes turn to seat 0!
    const r3 = roll(m1.state, 1);
    assert.equal(r3.error, undefined);
    assert.equal(r3.event.type, 'roll');
    assert.equal(r3.event.dice, 3);
    assert.equal(r3.event.autoMoved, true);
    assert.equal(r3.event.tokenIdx, 0);
    assert.equal(r3.event.fromPos, 0);
    assert.equal(r3.event.toPos, 3);
    assert.equal(r3.state.tokens[1][0], 3);
    assert.equal(r3.state.phase, 'roll');
    assert.equal(r3.state.dice, null);
    assert.equal(r3.state.turnSeat, 0);
    assert.equal(r3.state.consecutiveSixes, 0);
  });
});

test('three consecutive sixes forfeit turn', () => {
  const base = {
    ...ludo.initState({ settings: { tokensPerPlayer: 2 }, starterSeat: 0 }),
    tokens: [[4, 10], [0, -1]],
    consecutiveSixes: 2,
  };

  withForcedRolls([6], () => {
    const res = roll(base, 0);
    assert.equal(res.error, undefined);
    assert.equal(res.event.forfeited, true);
    assert.equal(res.event.passed, true);
    assert.equal(res.event.autoMoved, false);
    assert.equal(res.state.turnSeat, 1);
    assert.equal(res.state.phase, 'roll');
    assert.equal(res.state.consecutiveSixes, 0);
    assert.equal(res.state.lastDice, 6);
    assert.deepEqual(res.state.tokens[0], [4, 10]);
  });
});

test('auto-move captures opponent pawn and grants bonus turn', () => {
  // Seat 1 pawn 0 at pos 4 -> global (26 + 4) % 52 = 30 (NOT safe)
  // Seat 0 pawn 0 at pos 27 -> global 27; roll 3 auto-moves & lands on global 30!
  const base = {
    ...ludo.initState({ settings: { tokensPerPlayer: 2 }, starterSeat: 0 }),
    tokens: [[27, -1], [4, 12]],
  };

  withForcedRolls([3], () => {
    const r = roll(base, 0);
    assert.equal(r.error, undefined);
    assert.equal(r.event.autoMoved, true);
    assert.equal(r.event.tokenIdx, 0);
    assert.equal(r.state.tokens[0][0], 30);
    assert.equal(r.state.tokens[1][0], -1, 'Opponent pawn must be sent back to yard');
    assert.equal(r.state.tokens[1][1], 12, 'Other opponent pawn must be untouched');
    assert.equal(r.event.captured.length, 1);
    assert.deepEqual(r.event.captured[0], { seat: 1, tokenIdx: 0, globalIdx: 30 });
    assert.equal(r.event.bonusTurn, true);
    assert.equal(r.event.bonusReason, 'capture');
    assert.equal(r.state.turnSeat, 0);
    assert.equal(r.state.phase, 'roll');
  });
});

test('safe squares protect opponent pawns from capture', () => {
  // Seat 1 pawn 0 at pos 8 -> global (26 + 8) % 52 = 34 (STAR safe square)
  // Seat 0 pawn 0 at pos 32; roll 2 auto-moves to global 34
  const base = {
    ...ludo.initState({ settings: { tokensPerPlayer: 2 }, starterSeat: 0 }),
    tokens: [[32, -1], [8, -1]],
  };

  withForcedRolls([2], () => {
    const r = roll(base, 0);
    assert.equal(r.event.autoMoved, true);
    assert.equal(r.state.tokens[0][0], 34);
    assert.equal(r.state.tokens[1][0], 8, 'Pawn on safe square must NOT be captured');
    assert.equal(r.event.captured.length, 0);
    assert.equal(r.event.bonusTurn, false);
    assert.equal(r.state.turnSeat, 1);
  });

  // Also test Seat 1's start square (global 26)
  const onStart = {
    ...ludo.initState({ settings: { tokensPerPlayer: 2 }, starterSeat: 0 }),
    tokens: [[25, -1], [0, -1]],
  };
  withForcedRolls([1], () => {
    const r = roll(onStart, 0);
    assert.equal(r.event.autoMoved, true);
    assert.equal(r.state.tokens[0][0], 26);
    assert.equal(r.state.tokens[1][0], 0);
    assert.equal(r.event.captured.length, 0);
  });
});

test('exact finish at 56 grants bonus roll on non-final pawn and auto-wins on last pawn', () => {
  // Pawn 0 at 54 (needs 2), Pawn 1 at 53 (needs 3)
  const base = {
    ...ludo.initState({ settings: { tokensPerPlayer: 2 }, starterSeat: 0 }),
    tokens: [[54, 53], [10, 12]],
  };

  withForcedRolls([4, 3, 2, 2], () => {
    // Roll 4 overshoots both 54 and 53 -> auto-pass
    const rOvershoot = roll(base, 0);
    assert.equal(rOvershoot.event.passed, true);
    assert.equal(rOvershoot.state.turnSeat, 1);

    // Seat 1 rolls 3 with 2 pawns outside -> manual move
    const r1 = roll(rOvershoot.state, 1);
    const m1 = move(r1.state, 1, 0);
    assert.equal(m1.state.turnSeat, 0);

    // Seat 0 rolls 2 -> both pawns fit (54->56 and 53->55) -> manual choice
    const r2 = roll(m1.state, 0);
    assert.deepEqual(r2.state.movableTokens, [0, 1]);
    const m2 = move(r2.state, 0, 0);
    assert.equal(m2.state.tokens[0][0], 56);
    assert.equal(m2.event.reachedHome, true);
    assert.equal(m2.event.bonusTurn, true);
    assert.equal(m2.event.bonusReason, 'home');
    assert.equal(m2.state.turnSeat, 0);

    // Last pawn at 54 -> rolling 2 AUTO-MOVES into home and wins!
    const almostWon = { ...m2.state, tokens: [[56, 54], m2.state.tokens[1]] };
    const rWin = roll(almostWon, 0);
    assert.equal(rWin.event.autoMoved, true);
    assert.equal(rWin.event.tokenIdx, 1);
    assert.equal(rWin.finished, true);
    assert.equal(rWin.state.status, 'finished');
    assert.equal(rWin.state.winnerSeat, 0);
    assert.equal(rWin.state.turnSeat, null);
    assert.equal(rWin.result.winnerSeat, 0);
    assert.equal(rWin.result.isTie, false);
    assert.equal(rWin.result.finishReason, 'all_home');
    assert.match(rWin.result.summary, /Hari/);

    // Rejects actions after game finishes
    assert.ok(roll(rWin.state, 0).error);
  });
});

test('auto-move also triggers when rolling a 6 with only one movable pawn remaining', () => {
  const base = {
    ...ludo.initState({ settings: { tokensPerPlayer: 2 }, starterSeat: 0 }),
    tokens: [[56, 12], [4, 10]],
  };

  withForcedRolls([6], () => {
    const r = roll(base, 0);
    assert.equal(r.event.autoMoved, true);
    assert.equal(r.event.tokenIdx, 1);
    assert.equal(r.state.tokens[0][1], 18);
    assert.equal(r.event.bonusTurn, true);
    assert.equal(r.event.bonusReason, 'six');
    assert.equal(r.state.turnSeat, 0);
    assert.equal(r.state.phase, 'roll');
  });
});

test('HubRoomManager discovers and runs Ludo end-to-end with colors & auto-move', () => {
  const registry = new GameRegistry(path.join(__dirname, '../../server/games'));
  assert.equal(registry.has('ludo'), true);
  const rooms = new HubRoomManager(registry);

  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', hostAvatar: '🦊', socketId: 's0' });
  const { player: p1 } = rooms.joinRoom({ code: room.code, name: 'Priya', avatar: '🐰', socketId: 's1' });

  const started = rooms.startGame(room.code, p0.token, 'ludo', { tokensPerPlayer: 2, starterColor: 'green' });
  assert.equal(started.error, undefined);
  assert.equal(room.status, 'playing');
  assert.equal(room.currentGame.id, 'ludo');
  assert.equal(room.currentGame.state.tokensPerPlayer, 2);
  assert.deepEqual(room.currentGame.state.colors, ['green', 'blue']);

  // Partner picks 'pink' anytime
  const colorRes = rooms.handleGameAction(room.code, p1.token, 'setColor', { color: 'pink' });
  assert.equal(colorRes.error, undefined);
  assert.deepEqual(room.currentGame.state.colors, ['green', 'pink']);

  // Partner blocked from picking Seat 0's color
  assert.ok(rooms.handleGameAction(room.code, p1.token, 'setColor', { color: 'green' }).error);

  withForcedRolls([6, 2], () => {
    const rollRes = rooms.handleGameAction(room.code, p0.token, 'roll', {});
    assert.equal(rollRes.error, undefined);
    assert.equal(rollRes.event.dice, 6);
    assert.equal(room.currentGame.state.phase, 'move');

    const moveRes = rooms.handleGameAction(room.code, p0.token, 'move', { tokenIdx: 0 });
    assert.equal(moveRes.error, undefined);
    assert.equal(room.currentGame.state.tokens[0][0], 0);
    assert.equal(room.currentGame.state.turnSeat, 0, 'Rolling 6 keeps bonus turn');

    // Partner cannot roll out of turn
    assert.ok(rooms.handleGameAction(room.code, p1.token, 'roll', {}).error);

    // Seat 0 takes bonus roll 2 -> AUTO-MOVES pawn 0 to pos 2 and passes turn to Seat 1!
    const bonusRoll = rooms.handleGameAction(room.code, p0.token, 'roll', {});
    assert.equal(bonusRoll.error, undefined);
    assert.equal(bonusRoll.event.dice, 2);
    assert.equal(bonusRoll.event.autoMoved, true);
    assert.equal(room.currentGame.state.tokens[0][0], 2);
    assert.equal(room.currentGame.state.turnSeat, 1);
  });
});
