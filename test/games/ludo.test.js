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

test('metadata, settings validation, track geometry, and initial state (2 & 4 tokens)', () => {
  assert.equal(ludo.id, 'ludo');
  assert.equal(ludo.meta.id, 'ludo');
  assert.equal(ludo.meta.name, 'Ludo');
  assert.equal(ludo.meta.accent, 'coral');
  assert.equal(ludo.meta.supportsUndo, false);
  assert.equal(ludo.meta.supportsTimer, true);
  assert.equal(ludo.meta.order, 13);
  assert.deepEqual(ludo.defaultSettings, { tokensPerPlayer: 4 });
  assert.deepEqual(ludo.SAFE_SQUARES, [0, 8, 13, 21, 26, 34, 39, 47]);

  // Verify 52-square ring continuity around the 3x3 center box:
  // orthogonal steps (Manhattan 1) everywhere, diagonal corner wrap (Manhattan 2, Chebyshev 1) at indices 4, 17, 30, 43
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

  // Validate settings normalization
  assert.deepEqual(ludo.validateSettings({ tokensPerPlayer: 2 }), { tokensPerPlayer: 2 });
  assert.deepEqual(ludo.validateSettings({ tokensPerPlayer: '2' }), { tokensPerPlayer: 2 });
  assert.deepEqual(ludo.validateSettings({ tokensPerPlayer: 4 }), { tokensPerPlayer: 4 });
  assert.deepEqual(ludo.validateSettings({ tokensPerPlayer: 9 }), { tokensPerPlayer: 4 });
  assert.deepEqual(ludo.validateSettings({}), { tokensPerPlayer: 4 });

  // Init 4-token default
  const s4 = ludo.initState({ starterSeat: 0 });
  assert.equal(s4.tokensPerPlayer, 4);
  assert.deepEqual(s4.tokens, [[-1, -1, -1, -1], [-1, -1, -1, -1]]);
  assert.equal(s4.turnSeat, 0);
  assert.equal(s4.phase, 'roll');
  assert.equal(s4.dice, null);
  assert.deepEqual(s4.movableTokens, []);
  assert.equal(s4.consecutiveSixes, 0);
  assert.equal(s4.status, 'playing');

  // Init 2-token quick mode
  const s2 = ludo.initState({ settings: { tokensPerPlayer: 2 }, starterSeat: 1 });
  assert.equal(s2.tokensPerPlayer, 2);
  assert.deepEqual(s2.tokens, [[-1, -1], [-1, -1]]);
  assert.equal(s2.turnSeat, 1);
  assert.equal(ludo.serializeForPlayer(s2), s2);
});

test('exiting yard only on 6, auto-pass when no movable tokens, and bonus roll on 6', () => {
  const s0 = ludo.initState({ settings: { tokensPerPlayer: 2 }, starterSeat: 0 });

  withForcedRolls([5, 6, 3], () => {
    // Seat 0 rolls 5 with all tokens in yard -> auto-pass to seat 1
    const r1 = roll(s0, 0);
    assert.equal(r1.error, undefined);
    assert.equal(r1.event.passed, true);
    assert.equal(r1.state.turnSeat, 1);
    assert.equal(r1.state.phase, 'roll');
    assert.equal(r1.state.dice, null);
    assert.equal(r1.state.lastDice, 5);
    assert.deepEqual(r1.state.tokens[0], [-1, -1]);

    // Wrong turn & invalid move rejected
    assert.ok(roll(r1.state, 0).error);
    assert.ok(move(r1.state, 1, 0).error);

    // Seat 1 rolls 6 -> both yard tokens can exit
    const r2 = roll(r1.state, 1);
    assert.equal(r2.state.phase, 'move');
    assert.equal(r2.state.dice, 6);
    assert.deepEqual(r2.state.movableTokens, [0, 1]);
    assert.equal(r2.state.consecutiveSixes, 1);
    // Cannot roll again before moving
    assert.ok(roll(r2.state, 1).error);

    // Exit token 0 -> moves to pos 0, keeps bonus turn because dice === 6
    const m1 = move(r2.state, 1, 0);
    assert.equal(m1.error, undefined);
    assert.equal(m1.state.tokens[1][0], 0);
    assert.equal(m1.state.turnSeat, 1);
    assert.equal(m1.state.phase, 'roll');
    assert.equal(m1.event.bonusTurn, true);
    assert.equal(m1.event.bonusReason, 'six');

    // Bonus roll is 3 -> only token 0 (at 0) can move, not yard token 1
    const r3 = roll(m1.state, 1);
    assert.deepEqual(r3.state.movableTokens, [0]);
    assert.ok(move(r3.state, 1, 1).error);

    // Move token 0 to pos 3 -> turn passes to seat 0
    const m2 = move(r3.state, 1, 0);
    assert.equal(m2.state.tokens[1][0], 3);
    assert.equal(m2.state.turnSeat, 0);
    assert.equal(m2.state.consecutiveSixes, 0);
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
    assert.equal(res.state.turnSeat, 1);
    assert.equal(res.state.phase, 'roll');
    assert.equal(res.state.consecutiveSixes, 0);
    assert.equal(res.state.lastDice, 6);
    assert.deepEqual(res.state.tokens[0], [4, 10]);
  });
});

test('capturing opponent token sends it back to yard and grants bonus turn', () => {
  // Seat 1 token 0 at pos 4 -> global (26 + 4) % 52 = 30 (NOT safe)
  // Seat 0 token 0 at pos 27 -> global 27; roll 3 lands on global 30!
  const base = {
    ...ludo.initState({ settings: { tokensPerPlayer: 2 }, starterSeat: 0 }),
    tokens: [[27, -1], [4, 12]],
  };

  withForcedRolls([3], () => {
    const r = roll(base, 0);
    assert.deepEqual(r.state.movableTokens, [0]);

    const m = move(r.state, 0, 0);
    assert.equal(m.error, undefined);
    assert.equal(m.state.tokens[0][0], 30);
    assert.equal(m.state.tokens[1][0], -1, 'Opponent token must be sent back to yard');
    assert.equal(m.state.tokens[1][1], 12, 'Other opponent token must be untouched');
    assert.equal(m.event.captured.length, 1);
    assert.deepEqual(m.event.captured[0], { seat: 1, tokenIdx: 0, globalIdx: 30 });
    assert.equal(m.event.bonusTurn, true);
    assert.equal(m.event.bonusReason, 'capture');
    assert.equal(m.state.turnSeat, 0);
    assert.equal(m.state.phase, 'roll');
  });
});

test('safe squares protect opponent tokens from capture', () => {
  // Seat 1 token 0 at pos 8 -> global (26 + 8) % 52 = 34 (STAR safe square)
  // Seat 0 token 0 at pos 32; roll 2 lands on global 34
  const base = {
    ...ludo.initState({ settings: { tokensPerPlayer: 2 }, starterSeat: 0 }),
    tokens: [[32, -1], [8, -1]],
  };

  withForcedRolls([2], () => {
    const r = roll(base, 0);
    const m = move(r.state, 0, 0);
    assert.equal(m.state.tokens[0][0], 34);
    assert.equal(m.state.tokens[1][0], 8, 'Token on safe square must NOT be captured');
    assert.equal(m.event.captured.length, 0);
    assert.equal(m.event.bonusTurn, false);
    assert.equal(m.state.turnSeat, 1);
  });

  // Also test Seat 1's start square (global 26)
  const onStart = {
    ...ludo.initState({ settings: { tokensPerPlayer: 2 }, starterSeat: 0 }),
    tokens: [[25, -1], [0, -1]],
  };
  withForcedRolls([1], () => {
    const r = roll(onStart, 0);
    const m = move(r.state, 0, 0);
    assert.equal(m.state.tokens[0][0], 26);
    assert.equal(m.state.tokens[1][0], 0);
    assert.equal(m.event.captured.length, 0);
  });
});

test('exact finish at 56 grants bonus roll on non-final token and wins on last token', () => {
  // Token 0 at 54 (needs 2), Token 1 at 53 (needs 3)
  const base = {
    ...ludo.initState({ settings: { tokensPerPlayer: 2 }, starterSeat: 0 }),
    tokens: [[54, 53], [10, 12]],
  };

  withForcedRolls([4, 3, 2, 2], () => {
    // Roll 4 overshoots both 54 and 53 -> auto-pass
    const rOvershoot = roll(base, 0);
    assert.equal(rOvershoot.event.passed, true);
    assert.equal(rOvershoot.state.turnSeat, 1);

    // Move seat 1 token 0 forward by 3 so turn returns to seat 0
    const r1 = roll(rOvershoot.state, 1);
    const m1 = move(r1.state, 1, 0);
    assert.equal(m1.state.turnSeat, 0);

    // Seat 0 rolls 2 -> token 0 fits exact 56 and token 1 can advance to 55
    const r2 = roll(m1.state, 0);
    assert.deepEqual(r2.state.movableTokens, [0, 1]);
    const m2 = move(r2.state, 0, 0);
    assert.equal(m2.state.tokens[0][0], 56);
    assert.equal(m2.event.reachedHome, true);
    assert.equal(m2.event.bonusTurn, true);
    assert.equal(m2.event.bonusReason, 'home');
    assert.equal(m2.state.turnSeat, 0);

    // Now simulate last token reaching home: put token 1 at 54
    const almostWon = { ...m2.state, tokens: [[56, 54], m2.state.tokens[1]] };
    const rWin = roll(almostWon, 0);
    assert.deepEqual(rWin.state.movableTokens, [1]);
    const mWin = move(rWin.state, 0, 1);
    assert.equal(mWin.finished, true);
    assert.equal(mWin.state.status, 'finished');
    assert.equal(mWin.state.winnerSeat, 0);
    assert.equal(mWin.state.turnSeat, null);
    assert.equal(mWin.result.winnerSeat, 0);
    assert.equal(mWin.result.isTie, false);
    assert.equal(mWin.result.finishReason, 'all_home');
    assert.match(mWin.result.summary, /Hari/);

    // Rejects actions after game finishes
    assert.ok(roll(mWin.state, 0).error);
  });
});

test('HubRoomManager discovers and runs Ludo end-to-end', () => {
  const registry = new GameRegistry(path.join(__dirname, '../../server/games'));
  assert.equal(registry.has('ludo'), true);
  const rooms = new HubRoomManager(registry);

  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', hostAvatar: '🦊', socketId: 's0' });
  const { player: p1 } = rooms.joinRoom({ code: room.code, name: 'Priya', avatar: '🐰', socketId: 's1' });

  const started = rooms.startGame(room.code, p0.token, 'ludo', { tokensPerPlayer: 2 });
  assert.equal(started.error, undefined);
  assert.equal(room.status, 'playing');
  assert.equal(room.currentGame.id, 'ludo');
  assert.equal(room.currentGame.state.tokensPerPlayer, 2);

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

    // Seat 0 takes bonus roll
    const bonusRoll = rooms.handleGameAction(room.code, p0.token, 'roll', {});
    assert.equal(bonusRoll.error, undefined);
    assert.equal(bonusRoll.event.dice, 2);

    const bonusMove = rooms.handleGameAction(room.code, p0.token, 'move', { tokenIdx: 0 });
    assert.equal(bonusMove.error, undefined);
    assert.equal(room.currentGame.state.tokens[0][0], 2);
    assert.equal(room.currentGame.state.turnSeat, 1);
  });
});
