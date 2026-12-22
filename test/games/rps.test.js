'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rps = require('../../server/games/rps');
const { GameRegistry } = require('../../server/gameRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

test('rps plugin metadata, defaults, and validateSettings', () => {
  assert.equal(rps.id, 'rps');
  assert.equal(rps.meta.id, 'rps');
  assert.equal(rps.meta.accent, 'sage');
  assert.equal(rps.meta.supportsUndo, false);
  assert.equal(rps.meta.supportsTimer, false);
  assert.equal(rps.meta.order, 7);
  assert.deepEqual(rps.defaultSettings, { variant: 'classic', bestOf: 3 });

  assert.deepEqual(rps.validateSettings({ variant: 'rpsls', bestOf: 7 }), { variant: 'rpsls', bestOf: 7 });
  assert.deepEqual(rps.validateSettings({ variant: 'rpsls', bestOf: '5' }), { variant: 'rpsls', bestOf: 5 });
  assert.deepEqual(rps.validateSettings({ variant: 'unknown', bestOf: 99 }), { variant: 'classic', bestOf: 3 });

  const st = rps.initState({ settings: { variant: 'classic', bestOf: 5 } });
  assert.equal(st.turnSeat, null);
  assert.equal(st.targetWins, 3);
  assert.deepEqual(st.scores, [0, 0]);
  assert.equal(st.round, 1);
  assert.deepEqual(st.picks, [null, null]);
  assert.deepEqual(st.history, []);
  assert.equal(st.lastRound, null);
  assert.equal(st.status, 'playing');
  assert.equal(st.winnerSeat, null);
  assert.equal(st.isTie, false);
});

test('serializeForPlayer hides opponent unrevealed pick', () => {
  let state = rps.initState({ settings: { variant: 'classic', bestOf: 3 } });

  const res = rps.handleAction({ state, seat: 0, action: 'pick', payload: { choice: 'rock' }, players: PLAYERS });
  assert.equal(res.error, undefined);
  state = res.state;
  assert.equal(res.event.type, 'locked');

  const p0View = rps.serializeForPlayer(state, 0);
  const p1View = rps.serializeForPlayer(state, 1);

  assert.equal(p0View.myPick, 'rock');
  assert.equal(p0View.partnerLocked, false);
  assert.equal('picks' in p0View, false);

  assert.equal(p1View.myPick, null);
  assert.equal(p1View.partnerLocked, true);
  assert.equal('picks' in p1View, false);
  assert.equal(JSON.stringify(p1View).includes('rock'), false);
});

test('classic matrix: all 9 pairs resolve with correct winner and verb phrase', () => {
  const expected = [
    ['rock', 'rock', null, true],
    ['rock', 'paper', 1, false, 'Paper covers Rock'],
    ['rock', 'scissors', 0, false, 'Rock crushes Scissors'],
    ['paper', 'rock', 0, false, 'Paper covers Rock'],
    ['paper', 'paper', null, true],
    ['paper', 'scissors', 1, false, 'Scissors cut Paper'],
    ['scissors', 'rock', 1, false, 'Rock crushes Scissors'],
    ['scissors', 'paper', 0, false, 'Scissors cut Paper'],
    ['scissors', 'scissors', null, true],
  ];

  for (const [p0, p1, winnerSeat, isDraw, phrase] of expected) {
    let state = rps.initState({ settings: { variant: 'classic', bestOf: 3 } });
    state = rps.handleAction({ state, seat: 0, action: 'pick', payload: { choice: p0 }, players: PLAYERS }).state;
    const res = rps.handleAction({ state, seat: 1, action: 'pick', payload: { choice: p1 }, players: PLAYERS });

    assert.equal(res.error, undefined);
    assert.equal(res.state.lastRound.winnerSeat, winnerSeat, `${p0} vs ${p1} winner`);
    assert.equal(res.state.lastRound.isDraw, isDraw, `${p0} vs ${p1} isDraw`);
    assert.deepEqual(res.state.lastRound.picks, [p0, p1]);
    assert.deepEqual(res.state.picks, [null, null]);
    assert.equal(res.state.round, 2);
    if (phrase) {
      assert.equal(res.state.lastRound.phrase, phrase);
    }
    if (isDraw) {
      assert.deepEqual(res.state.scores, [0, 0]);
    } else {
      assert.equal(res.state.scores[winnerSeat], 1);
      assert.equal(res.state.scores[1 - winnerSeat], 0);
    }
  }
});

test('RPSLS variant supports all 10 directed wins and rejects invalid moves in classic', () => {
  const classic = rps.initState({ settings: { variant: 'classic', bestOf: 3 } });
  assert.ok(rps.handleAction({ state: classic, seat: 0, action: 'pick', payload: { choice: 'spock' }, players: PLAYERS }).error);
  assert.ok(rps.handleAction({ state: classic, seat: 0, action: 'pick', payload: { choice: 'lizard' }, players: PLAYERS }).error);

  const pairs = [
    ['rock', 'scissors', 'Rock crushes Scissors'],
    ['rock', 'lizard', 'Rock crushes Lizard'],
    ['paper', 'rock', 'Paper covers Rock'],
    ['paper', 'spock', 'Paper disproves Spock'],
    ['scissors', 'paper', 'Scissors cut Paper'],
    ['scissors', 'lizard', 'Scissors decapitate Lizard'],
    ['lizard', 'spock', 'Lizard poisons Spock'],
    ['lizard', 'paper', 'Lizard eats Paper'],
    ['spock', 'scissors', 'Spock smashes Scissors'],
    ['spock', 'rock', 'Spock vaporizes Rock'],
  ];

  for (const [winnerChoice, loserChoice, phrase] of pairs) {
    // Winner as seat 0
    let st = rps.initState({ settings: { variant: 'rpsls', bestOf: 5 } });
    st = rps.handleAction({ state: st, seat: 0, action: 'pick', payload: { choice: winnerChoice }, players: PLAYERS }).state;
    let res = rps.handleAction({ state: st, seat: 1, action: 'pick', payload: { choice: loserChoice }, players: PLAYERS });
    assert.equal(res.state.lastRound.winnerSeat, 0, `${winnerChoice} beats ${loserChoice}`);
    assert.equal(res.state.lastRound.phrase, phrase);

    // Winner as seat 1
    st = rps.initState({ settings: { variant: 'rpsls', bestOf: 5 } });
    st = rps.handleAction({ state: st, seat: 0, action: 'pick', payload: { choice: loserChoice }, players: PLAYERS }).state;
    res = rps.handleAction({ state: st, seat: 1, action: 'pick', payload: { choice: winnerChoice }, players: PLAYERS });
    assert.equal(res.state.lastRound.winnerSeat, 1, `${loserChoice} loses to ${winnerChoice}`);
    assert.equal(res.state.lastRound.phrase, phrase);
  }
});

test('draw round does not advance score and appends to history', () => {
  let state = rps.initState({ settings: { variant: 'rpsls', bestOf: 3 } });
  state = rps.handleAction({ state, seat: 0, action: 'pick', payload: { choice: 'spock' }, players: PLAYERS }).state;
  const res = rps.handleAction({ state, seat: 1, action: 'pick', payload: { choice: 'spock' }, players: PLAYERS });

  assert.equal(res.finished, undefined);
  assert.equal(res.state.status, 'playing');
  assert.deepEqual(res.state.scores, [0, 0]);
  assert.equal(res.state.round, 2);
  assert.deepEqual(res.state.picks, [null, null]);
  assert.equal(res.state.history.length, 1);
  assert.equal(res.state.history[0].isDraw, true);
  assert.equal(res.state.history[0].winnerSeat, null);
});

test('rejects duplicate lock-in within the same round and invalid actions', () => {
  let state = rps.initState({ settings: { variant: 'classic', bestOf: 3 } });
  assert.ok(rps.handleAction({ state, seat: 0, action: 'nope', payload: {}, players: PLAYERS }).error);
  state = rps.handleAction({ state, seat: 0, action: 'pick', payload: { choice: 'paper' }, players: PLAYERS }).state;
  assert.ok(rps.handleAction({ state, seat: 0, action: 'pick', payload: { choice: 'rock' }, players: PLAYERS }).error);
});

test('best-of-3 match finishes when a player reaches 2 wins', () => {
  let state = rps.initState({ settings: { variant: 'rpsls', bestOf: 3 } });
  assert.equal(state.targetWins, 2);

  // Round 1: seat 0 wins (Spock vaporizes Rock)
  state = rps.handleAction({ state, seat: 0, action: 'pick', payload: { choice: 'spock' }, players: PLAYERS }).state;
  let res = rps.handleAction({ state, seat: 1, action: 'pick', payload: { choice: 'rock' }, players: PLAYERS });
  assert.equal(res.state.status, 'playing');
  assert.deepEqual(res.state.scores, [1, 0]);
  state = res.state;

  // Round 2: draw
  state = rps.handleAction({ state, seat: 0, action: 'pick', payload: { choice: 'lizard' }, players: PLAYERS }).state;
  res = rps.handleAction({ state, seat: 1, action: 'pick', payload: { choice: 'lizard' }, players: PLAYERS });
  assert.equal(res.state.status, 'playing');
  assert.deepEqual(res.state.scores, [1, 0]);
  state = res.state;

  // Round 3: seat 1 wins (Paper eats? No, Lizard eats Paper)
  state = rps.handleAction({ state, seat: 0, action: 'pick', payload: { choice: 'paper' }, players: PLAYERS }).state;
  res = rps.handleAction({ state, seat: 1, action: 'pick', payload: { choice: 'lizard' }, players: PLAYERS });
  assert.equal(res.state.status, 'playing');
  assert.deepEqual(res.state.scores, [1, 1]);
  state = res.state;

  // Round 4: seat 0 wins match (Scissors decapitate Lizard)
  state = rps.handleAction({ state, seat: 0, action: 'pick', payload: { choice: 'scissors' }, players: PLAYERS }).state;
  res = rps.handleAction({ state, seat: 1, action: 'pick', payload: { choice: 'lizard' }, players: PLAYERS });

  assert.equal(res.finished, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.winnerSeat, 0);
  assert.equal(res.state.isTie, false);
  assert.deepEqual(res.state.scores, [2, 1]);
  assert.equal(res.state.history.length, 4);
  assert.equal(res.result.winnerSeat, 0);
  assert.match(res.result.summary, /Hari wins 2–1/);
  assert.match(res.result.summary, /Scissors decapitate Lizard/);

  // Cannot pick after match ends
  assert.ok(rps.handleAction({ state: res.state, seat: 0, action: 'pick', payload: { choice: 'rock' }, players: PLAYERS }).error);
});

test('HubRoomManager integrates rps plugin without leaking opponent picks', () => {
  const registry = new GameRegistry('/nonexistent');
  registry.register(rps);
  const rooms = new HubRoomManager(registry);

  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  const { player: p1 } = rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });
  rooms.startGame(room.code, p0.token, 'rps', { variant: 'rpsls', bestOf: 3 });

  rooms.handleGameAction(room.code, p0.token, 'pick', { choice: 'spock' });
  const serializedP1 = rooms.serializeForPlayer(room, 1);
  assert.equal(serializedP1.game.state.partnerLocked, true);
  assert.equal(serializedP1.game.state.myPick, null);
  assert.equal(JSON.stringify(serializedP1.game.state).includes('spock'), false);

  rooms.handleGameAction(room.code, p1.token, 'pick', { choice: 'rock' });
  const afterRound1 = rooms.serializeForPlayer(room, 1);
  assert.equal(afterRound1.game.state.lastRound.phrase, 'Spock vaporizes Rock');
  assert.deepEqual(afterRound1.game.state.scores, [1, 0]);
});
