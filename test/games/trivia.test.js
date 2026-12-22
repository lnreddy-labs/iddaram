'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const trivia = require('../../server/games/trivia');
const { GameRegistry } = require('../../server/gameRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

test('trivia plugin metadata, defaultSettings, settingSchema, and validateSettings', () => {
  assert.equal(trivia.id, 'trivia');
  assert.equal(trivia.meta.id, 'trivia');
  assert.equal(trivia.meta.name, 'Couple Trivia');
  assert.equal(trivia.meta.icon, '💬');
  assert.equal(trivia.meta.accent, 'gold');
  assert.deepEqual(trivia.meta.category, ['Quick', 'Classic']);
  assert.equal(trivia.meta.supportsUndo, false);
  assert.equal(trivia.meta.supportsTimer, false);
  assert.equal(trivia.meta.order, 17);

  assert.deepEqual(trivia.defaultSettings, { rounds: 6, vibe: 'mix' });
  assert.equal(Array.isArray(trivia.settingSchema), true);
  assert.equal(trivia.settingSchema.length, 2);

  assert.deepEqual(trivia.validateSettings(), { rounds: 6, vibe: 'mix' });
  assert.deepEqual(trivia.validateSettings({ rounds: 10, vibe: 'funny' }), { rounds: 10, vibe: 'funny' });
  assert.deepEqual(trivia.validateSettings({ rounds: '8', vibe: 'datenight' }), { rounds: 8, vibe: 'datenight' });
  assert.deepEqual(trivia.validateSettings({ rounds: '4', vibe: 'favorites' }), { rounds: 4, vibe: 'favorites' });
  assert.deepEqual(trivia.validateSettings({ rounds: 99, vibe: 'invalid' }), { rounds: 6, vibe: 'mix' });

  const state = trivia.initState({ settings: { rounds: 6, vibe: 'mix' } });
  assert.equal(state.status, 'playing');
  assert.equal(state.phase, 'answering');
  assert.equal(state.turnSeat, null);
  assert.equal(state.round, 1);
  assert.equal(state.roundIndex, 0);
  assert.equal(state.spotlightSeat, 0);
  assert.equal(state.guesserSeat, 1);
  assert.deepEqual(state.picks, [null, null]);
  assert.deepEqual(state.scores, [0, 0]);
  assert.equal(state.matches, 0);
  assert.equal(state.compatibility, 0);
  assert.equal(state.deck.length, 6);
});

test('curated prompt bank has 50+ unique prompts with 4 crisp choices and no repeats per match', () => {
  assert.ok(trivia.PROMPTS.length >= 50, `Expected >= 50 prompts, got ${trivia.PROMPTS.length}`);

  const ids = new Set();
  const promptTexts = new Set();
  const byVibe = { favorites: 0, datenight: 0, funny: 0 };

  for (const item of trivia.PROMPTS) {
    assert.ok(item.id && typeof item.id === 'string');
    assert.equal(ids.has(item.id), false, `Duplicate prompt id: ${item.id}`);
    ids.add(item.id);

    assert.ok(item.prompt && typeof item.prompt === 'string');
    assert.equal(promptTexts.has(item.prompt), false, `Duplicate prompt text: ${item.prompt}`);
    promptTexts.add(item.prompt);

    assert.ok(item.vibe in byVibe, `Unexpected vibe: ${item.vibe}`);
    byVibe[item.vibe] += 1;

    assert.equal(Array.isArray(item.options), true);
    assert.equal(item.options.length, 4, `Prompt ${item.id} must have 4 options`);
    const uniqueOpts = new Set(item.options.map((o) => o.trim()));
    assert.equal(uniqueOpts.size, 4, `Prompt ${item.id} options must be distinct`);
  }

  for (const vibe of ['favorites', 'datenight', 'funny']) {
    assert.ok(byVibe[vibe] >= 10, `Expected >= 10 prompts for vibe ${vibe}, got ${byVibe[vibe]}`);
    const st = trivia.initState({ settings: { rounds: 10, vibe } });
    assert.equal(st.deck.length, 10);
    assert.equal(new Set(st.deck.map((q) => q.id)).size, 10);
    assert.equal(st.deck.every((q) => q.vibe === vibe), true);
  }

  const mixState = trivia.initState({ settings: { rounds: 10, vibe: 'mix' } });
  assert.equal(mixState.deck.length, 10);
  assert.equal(new Set(mixState.deck.map((q) => q.id)).size, 10);
});

test('anti-cheat: serializeForPlayer hides partner pick while answering in both lock-in orders', () => {
  // Order A: spotlight (seat 0) locks in first
  let state = trivia.initState({ settings: { rounds: 4, vibe: 'mix' }, starterSeat: 0 });
  const r1 = trivia.handleAction({ state, seat: 0, action: 'answer', payload: { optionIndex: 2 }, players: PLAYERS });
  assert.equal(r1.error, undefined);
  assert.equal(r1.event.type, 'locked');
  assert.equal('optionIndex' in r1.event, false);
  state = r1.state;

  const p0View = trivia.serializeForPlayer(state, 0);
  const p1View = trivia.serializeForPlayer(state, 1);

  assert.equal(p0View.phase, 'answering');
  assert.equal(p0View.myRole, 'spotlight');
  assert.equal(p0View.myPick, 2);
  assert.equal(p0View.partnerPick, null);
  assert.equal(p0View.partnerLocked, false);
  assert.equal('picks' in p0View, false);
  assert.equal('deck' in p0View, false);

  assert.equal(p1View.phase, 'answering');
  assert.equal(p1View.myRole, 'guesser');
  assert.equal(p1View.myPick, null);
  assert.equal(p1View.partnerPick, null);
  assert.equal(p1View.partnerLocked, true);
  assert.equal('picks' in p1View, false);
  assert.equal('deck' in p1View, false);

  // Order B: guesser (seat 1) locks in first
  let stateB = trivia.initState({ settings: { rounds: 4, vibe: 'funny' }, starterSeat: 0 });
  const rB = trivia.handleAction({ state: stateB, seat: 1, action: 'answer', payload: { optionIndex: 3 }, players: PLAYERS });
  assert.equal(rB.error, undefined);
  assert.equal(rB.event.type, 'locked');
  stateB = rB.state;

  const p0ViewB = trivia.serializeForPlayer(stateB, 0);
  const p1ViewB = trivia.serializeForPlayer(stateB, 1);

  assert.equal(p0ViewB.myPick, null);
  assert.equal(p0ViewB.partnerPick, null);
  assert.equal(p0ViewB.partnerLocked, true);
  assert.equal(p1ViewB.myPick, 3);
  assert.equal(p1ViewB.partnerPick, null);
  assert.equal(p1ViewB.partnerLocked, false);

  // Once both lock in, reveal exposes both picks cleanly
  const rB2 = trivia.handleAction({ state: stateB, seat: 0, action: 'answer', payload: { optionIndex: 3 }, players: PLAYERS });
  assert.equal(rB2.error, undefined);
  assert.equal(rB2.event.type, 'reveal');
  assert.equal(rB2.event.matched, true);

  const revealP0 = trivia.serializeForPlayer(rB2.state, 0);
  const revealP1 = trivia.serializeForPlayer(rB2.state, 1);
  assert.equal(revealP0.phase, 'reveal');
  assert.equal(revealP0.myPick, 3);
  assert.equal(revealP0.partnerPick, 3);
  assert.equal(revealP1.myPick, 3);
  assert.equal(revealP1.partnerPick, 3);
  assert.equal(revealP0.lastRound.spotlightPick, 3);
  assert.equal(revealP0.lastRound.guesserPick, 3);
  assert.equal(revealP0.lastRound.matched, true);
});

test('rejects invalid inputs, duplicate lock-ins, and out-of-phase actions', () => {
  let state = trivia.initState({ settings: { rounds: 4, vibe: 'mix' } });

  assert.ok(trivia.handleAction({ state, seat: 2, action: 'answer', payload: { optionIndex: 0 }, players: PLAYERS }).error);
  assert.ok(trivia.handleAction({ state, seat: 0, action: 'unknown', payload: {}, players: PLAYERS }).error);
  assert.ok(trivia.handleAction({ state, seat: 0, action: 'next', payload: {}, players: PLAYERS }).error);

  for (const bad of [-1, 4, 1.5, '0', null, undefined, true, NaN]) {
    assert.ok(
      trivia.handleAction({ state, seat: 0, action: 'answer', payload: { optionIndex: bad }, players: PLAYERS }).error,
      `Expected error for optionIndex=${String(bad)}`
    );
  }

  state = trivia.handleAction({ state, seat: 0, action: 'answer', payload: { optionIndex: 1 }, players: PLAYERS }).state;
  // Duplicate lock-in rejected
  assert.ok(trivia.handleAction({ state, seat: 0, action: 'answer', payload: { optionIndex: 2 }, players: PLAYERS }).error);

  // Partner locks in -> enters reveal
  state = trivia.handleAction({ state, seat: 1, action: 'answer', payload: { optionIndex: 0 }, players: PLAYERS }).state;
  assert.equal(state.phase, 'reveal');

  // Cannot answer during reveal
  assert.ok(trivia.handleAction({ state, seat: 0, action: 'answer', payload: { optionIndex: 0 }, players: PLAYERS }).error);
});

test('scoring, alternating spotlight, and full match finish with a clear winner', () => {
  let state = trivia.initState({ settings: { rounds: 4, vibe: 'datenight' }, starterSeat: 0 });

  // Round 1: spotlight=0, guesser=1 -> match! (seat 1 scores: [0, 1])
  state = trivia.handleAction({ state, seat: 1, action: 'answer', payload: { optionIndex: 2 }, players: PLAYERS }).state;
  let res = trivia.handleAction({ state, seat: 0, action: 'answer', payload: { optionIndex: 2 }, players: PLAYERS });
  assert.equal(res.state.phase, 'reveal');
  assert.equal(res.state.lastRound.matched, true);
  assert.deepEqual(res.state.scores, [0, 1]);
  assert.equal(res.state.matches, 1);
  assert.equal(res.state.compatibility, 100);

  // Either player can click next -> swaps spotlight to seat 1
  res = trivia.handleAction({ state: res.state, seat: 0, action: 'next', payload: {}, players: PLAYERS });
  assert.equal(res.event.type, 'next_round');
  assert.equal(res.state.round, 2);
  assert.equal(res.state.spotlightSeat, 1);
  assert.equal(res.state.guesserSeat, 0);
  assert.equal(res.state.phase, 'answering');
  state = res.state;

  // Round 2: spotlight=1, guesser=0 -> miss! (scores stay [0, 1], compat = 50%)
  state = trivia.handleAction({ state, seat: 1, action: 'answer', payload: { optionIndex: 0 }, players: PLAYERS }).state;
  res = trivia.handleAction({ state, seat: 0, action: 'answer', payload: { optionIndex: 3 }, players: PLAYERS });
  assert.equal(res.state.lastRound.matched, false);
  assert.deepEqual(res.state.scores, [0, 1]);
  assert.equal(res.state.matches, 1);
  assert.equal(res.state.compatibility, 50);

  // Advance to Round 3 (spotlight=0, guesser=1) -> match! (scores [0, 2], compat = 67%)
  state = trivia.handleAction({ state: res.state, seat: 1, action: 'next', payload: {}, players: PLAYERS }).state;
  assert.equal(state.spotlightSeat, 0);
  state = trivia.handleAction({ state, seat: 0, action: 'answer', payload: { optionIndex: 1 }, players: PLAYERS }).state;
  res = trivia.handleAction({ state, seat: 1, action: 'answer', payload: { optionIndex: 1 }, players: PLAYERS });
  assert.deepEqual(res.state.scores, [0, 2]);
  assert.equal(res.state.matches, 2);
  assert.equal(res.state.compatibility, 67);

  // Advance to Round 4 (spotlight=1, guesser=0) -> match! (scores [1, 2], compat = 75%)
  state = trivia.handleAction({ state: res.state, seat: 0, action: 'next', payload: {}, players: PLAYERS }).state;
  assert.equal(state.spotlightSeat, 1);
  state = trivia.handleAction({ state, seat: 0, action: 'answer', payload: { optionIndex: 3 }, players: PLAYERS }).state;
  res = trivia.handleAction({ state, seat: 1, action: 'answer', payload: { optionIndex: 3 }, players: PLAYERS });
  assert.equal(res.state.phase, 'reveal');
  assert.deepEqual(res.state.scores, [1, 2]);
  assert.equal(res.state.matches, 3);
  assert.equal(res.state.compatibility, 75);

  // Next after last round finishes match
  const finalRes = trivia.handleAction({ state: res.state, seat: 1, action: 'next', payload: {}, players: PLAYERS });
  assert.equal(finalRes.finished, true);
  assert.equal(finalRes.state.status, 'finished');
  assert.equal(finalRes.state.phase, 'finished');
  assert.equal(finalRes.state.winnerSeat, 1);
  assert.equal(finalRes.state.isTie, false);
  assert.equal(finalRes.state.compatibility, 75);
  assert.equal(finalRes.state.history.length, 4);
  assert.equal(finalRes.result.winnerSeat, 1);
  assert.equal(finalRes.result.isTie, false);
  assert.match(finalRes.result.summary, /Priya/);
  assert.match(finalRes.result.summary, /75%/);

  // Actions rejected after finished
  assert.ok(trivia.handleAction({ state: finalRes.state, seat: 0, action: 'next', payload: {}, players: PLAYERS }).error);
});

test('full match finish supports ties (100% tie and 0% tie)', () => {
  // 100% compatibility tie (2-2)
  let state = trivia.initState({ settings: { rounds: 4, vibe: 'favorites' }, starterSeat: 0 });
  for (let r = 0; r < 4; r += 1) {
    state = trivia.handleAction({ state, seat: 0, action: 'answer', payload: { optionIndex: r % 4 }, players: PLAYERS }).state;
    state = trivia.handleAction({ state, seat: 1, action: 'answer', payload: { optionIndex: r % 4 }, players: PLAYERS }).state;
    const step = trivia.handleAction({ state, seat: r % 2, action: 'next', payload: {}, players: PLAYERS });
    state = step.state;
    if (r === 3) {
      assert.equal(step.finished, true);
      assert.equal(step.result.isTie, true);
      assert.equal(step.result.winnerSeat, null);
    }
  }
  assert.deepEqual(state.scores, [2, 2]);
  assert.equal(state.matches, 4);
  assert.equal(state.compatibility, 100);
  assert.equal(state.isTie, true);
  assert.equal(state.winnerSeat, null);

  // 0% compatibility tie (0-0)
  let zeroState = trivia.initState({ settings: { rounds: 4, vibe: 'mix' }, starterSeat: 1 });
  assert.equal(zeroState.spotlightSeat, 1);
  for (let r = 0; r < 4; r += 1) {
    zeroState = trivia.handleAction({ state: zeroState, seat: 0, action: 'answer', payload: { optionIndex: 0 }, players: PLAYERS }).state;
    zeroState = trivia.handleAction({ state: zeroState, seat: 1, action: 'answer', payload: { optionIndex: 1 }, players: PLAYERS }).state;
    zeroState = trivia.handleAction({ state: zeroState, seat: 0, action: 'next', payload: {}, players: PLAYERS }).state;
  }
  assert.equal(zeroState.status, 'finished');
  assert.deepEqual(zeroState.scores, [0, 0]);
  assert.equal(zeroState.matches, 0);
  assert.equal(zeroState.compatibility, 0);
  assert.equal(zeroState.isTie, true);
});

test('HubRoomManager integrates trivia plugin end-to-end without leaking picks', () => {
  const registry = new GameRegistry('/nonexistent');
  registry.register(trivia);
  const rooms = new HubRoomManager(registry);

  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  const { player: p1 } = rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });
  const started = rooms.startGame(room.code, p0.token, 'trivia', { rounds: 4, vibe: 'mix' });
  assert.equal(started.error, undefined);

  // Round 1: seat 0 answers first; seat 1 view must NOT see seat 0's pick
  rooms.handleGameAction(room.code, p0.token, 'answer', { optionIndex: 2 });
  const p1Mid = rooms.serializeForPlayer(room, 1);
  assert.equal(p1Mid.game.state.phase, 'answering');
  assert.equal(p1Mid.game.state.partnerLocked, true);
  assert.equal(p1Mid.game.state.partnerPick, null);
  assert.equal(p1Mid.game.state.myPick, null);
  assert.equal('picks' in p1Mid.game.state, false);
  assert.equal('deck' in p1Mid.game.state, false);

  // Seat 1 matches seat 0 -> reveal!
  const revealRes = rooms.handleGameAction(room.code, p1.token, 'answer', { optionIndex: 2 });
  assert.equal(revealRes.event.type, 'reveal');
  assert.equal(revealRes.event.matched, true);

  const p0Reveal = rooms.serializeForPlayer(room, 0);
  assert.equal(p0Reveal.game.state.phase, 'reveal');
  assert.equal(p0Reveal.game.state.myPick, 2);
  assert.equal(p0Reveal.game.state.partnerPick, 2);
  assert.deepEqual(p0Reveal.game.state.scores, [0, 1]);

  // Complete remaining 3 rounds with misses so seat 1 wins 1-0 (25% compatibility)
  rooms.handleGameAction(room.code, p0.token, 'next', {});
  for (let i = 0; i < 3; i += 1) {
    rooms.handleGameAction(room.code, p0.token, 'answer', { optionIndex: 0 });
    rooms.handleGameAction(room.code, p1.token, 'answer', { optionIndex: 1 });
    rooms.handleGameAction(room.code, p1.token, 'next', {});
  }

  assert.equal(room.status, 'finished');
  assert.equal(room.currentGame.result.winnerSeat, 1);
  assert.equal(room.currentGame.result.isTie, false);
  assert.deepEqual(room.score.wins, [0, 1]);
  assert.equal(room.score.gamesPlayed, 1);

  const finalView = rooms.serializeForPlayer(room, 0);
  assert.equal(finalView.game.state.phase, 'finished');
  assert.equal(finalView.game.state.compatibility, 25);
  assert.equal(finalView.game.state.history.length, 4);
});
