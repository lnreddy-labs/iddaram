'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const wordduel = require('../../server/games/wordduel');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

test('metadata, settings validation, and curated word list integrity', () => {
  assert.equal(wordduel.id, 'wordduel');
  assert.equal(wordduel.meta.id, 'wordduel');
  assert.equal(wordduel.meta.name, 'Word Duel');
  assert.equal(wordduel.meta.supportsUndo, false);
  assert.equal(wordduel.meta.supportsTimer, false);
  assert.equal(wordduel.meta.order, 6);

  assert.deepEqual(wordduel.defaultSettings, { mode: 'race', maxGuesses: 6 });
  assert.deepEqual(wordduel.validateSettings({ mode: 'custom', maxGuesses: 7 }), { mode: 'custom', maxGuesses: 7 });
  assert.deepEqual(wordduel.validateSettings({ mode: 'invalid', maxGuesses: 99 }), { mode: 'race', maxGuesses: 6 });

  assert.ok(wordduel.WORD_LIST.length >= 180, `Expected 180+ words, got ${wordduel.WORD_LIST.length}`);
  for (const w of wordduel.WORD_LIST) {
    assert.match(w, /^[A-Z]{5}$/, `Invalid word in WORD_LIST: ${w}`);
  }
  assert.equal(new Set(wordduel.WORD_LIST).size, wordduel.WORD_LIST.length, 'WORD_LIST should not contain duplicates');
});

test('scoreGuess handles duplicate letters accurately', () => {
  // SPEED vs ERASE: S present, P absent, E present, E present, D absent
  assert.deepEqual(
    wordduel.scoreGuess('SPEED', 'ERASE'),
    ['present', 'absent', 'present', 'present', 'absent']
  );

  // APPLE vs ALLEY: A correct, P absent, P absent, L present, E present
  assert.deepEqual(
    wordduel.scoreGuess('APPLE', 'ALLEY'),
    ['correct', 'absent', 'absent', 'present', 'present']
  );

  // Extra duplicate should NOT be marked present once secret count is exhausted
  assert.deepEqual(
    wordduel.scoreGuess('SPEED', 'ABIDE'),
    ['absent', 'absent', 'present', 'absent', 'present']
  );

  // Exact match steals priority from an earlier duplicate
  assert.deepEqual(
    wordduel.scoreGuess('LEVEL', 'STEEL'),
    ['absent', 'present', 'absent', 'correct', 'correct']
  );

  // Full match
  assert.deepEqual(
    wordduel.scoreGuess('HEART', 'HEART'),
    ['correct', 'correct', 'correct', 'correct', 'correct']
  );

  // All absent
  assert.deepEqual(
    wordduel.scoreGuess('CLOUD', 'PRINT'),
    ['absent', 'absent', 'absent', 'absent', 'absent']
  );
});

test('race mode: simultaneous play, no secret leak, spoiler-free opponent color grid, and win', () => {
  let state = wordduel.initState({ settings: { mode: 'race', maxGuesses: 6 }, starterSeat: 0 });
  assert.equal(state.turnSeat, null);
  assert.equal(state.phase, 'guessing');
  const secret = state.secretWord;
  assert.match(secret, /^[A-Z]{5}$/);

  const wrongWord = wordduel.WORD_LIST.find((w) => w !== secret);

  // Seat 0 makes a wrong guess
  const r1 = wordduel.handleAction({ state, seat: 0, action: 'guess', payload: { word: wrongWord }, players: PLAYERS });
  assert.ok(!r1.error);
  assert.equal(Boolean(r1.finished), false);
  state = r1.state;

  // Verify seat 1 cannot see secretWord OR seat 0's guessed letters
  const s1View = wordduel.serializeForPlayer(state, 1);
  assert.equal(s1View.secretWord, null);
  assert.equal(JSON.stringify(s1View).includes(secret), false);
  assert.equal(JSON.stringify(s1View).includes(wrongWord), false);
  assert.equal(s1View.opponentGuessCount, 1);
  assert.equal(s1View.opponentProgress.length, 1);
  assert.equal(s1View.opponentProgress[0].length, 5);
  for (const cell of s1View.opponentProgress[0]) {
    assert.ok(['correct', 'present', 'absent'].includes(cell));
  }

  // Event also must not leak guessed letters or secret word
  assert.equal(JSON.stringify(r1.event).includes(wrongWord), false);
  assert.equal(JSON.stringify(r1.event).includes(secret), false);

  // Seat 1 cracks it first
  const r2 = wordduel.handleAction({ state, seat: 1, action: 'guess', payload: { word: secret }, players: PLAYERS });
  assert.equal(r2.finished, true);
  assert.equal(r2.result.winnerSeat, 1);
  assert.equal(r2.result.isTie, false);
  state = r2.state;

  // Secret word revealed to both when finished
  assert.equal(wordduel.serializeForPlayer(state, 0).secretWord, secret);
  assert.equal(wordduel.serializeForPlayer(state, 1).secretWord, secret);
});

test('race mode: both exhausting maxGuesses ends in a tie and reveals secret', () => {
  let state = wordduel.initState({ settings: { mode: 'race', maxGuesses: 6 }, starterSeat: 0 });
  const secret = state.secretWord;
  const wrongWord = wordduel.WORD_LIST.find((w) => w !== secret);

  // Seat 0 exhausts all 6 guesses
  for (let i = 0; i < 6; i += 1) {
    const res = wordduel.handleAction({ state, seat: 0, action: 'guess', payload: { word: wrongWord }, players: PLAYERS });
    assert.ok(!res.error);
    assert.equal(Boolean(res.finished), false);
    state = res.state;
  }
  assert.equal(state.exhaustedBy[0], true);
  assert.equal(wordduel.serializeForPlayer(state, 0).secretWord, null);

  // Seat 1 makes 5 wrong guesses — still playing
  for (let i = 0; i < 5; i += 1) {
    const res = wordduel.handleAction({ state, seat: 1, action: 'guess', payload: { word: wrongWord }, players: PLAYERS });
    assert.ok(!res.error);
    assert.equal(Boolean(res.finished), false);
    state = res.state;
  }

  // Seat 1's 6th wrong guess triggers tie
  const last = wordduel.handleAction({ state, seat: 1, action: 'guess', payload: { word: wrongWord }, players: PLAYERS });
  assert.equal(last.finished, true);
  assert.equal(last.result.isTie, true);
  assert.equal(last.result.winnerSeat, null);
  assert.equal(wordduel.serializeForPlayer(last.state, 0).secretWord, secret);
  assert.equal(wordduel.serializeForPlayer(last.state, 1).secretWord, secret);
});

test('custom mode: setter sets secret word, hides from guesser, guesser wins', () => {
  let state = wordduel.initState({ settings: { mode: 'custom', maxGuesses: 6 }, starterSeat: 0 });
  assert.equal(state.phase, 'set_word');
  assert.equal(state.setterSeat, 0);
  assert.equal(state.guesserSeat, 1);

  // Guesser cannot set the word
  assert.ok(wordduel.handleAction({ state, seat: 1, action: 'set_word', payload: { word: 'MOCHA' }, players: PLAYERS }).error);
  // Invalid length rejected
  assert.ok(wordduel.handleAction({ state, seat: 0, action: 'set_word', payload: { word: 'HI' }, players: PLAYERS }).error);
  // Cannot guess before word is set
  assert.ok(wordduel.handleAction({ state, seat: 1, action: 'guess', payload: { word: 'MOCHA' }, players: PLAYERS }).error);

  // Setter sets word + clue
  const setRes = wordduel.handleAction({
    state,
    seat: 0,
    action: 'set_word',
    payload: { word: 'mocha', clue: '  our   cafe   spot  ' },
    players: PLAYERS,
  });
  assert.ok(!setRes.error);
  state = setRes.state;
  assert.equal(state.phase, 'guessing');
  assert.equal(state.clue, 'our cafe spot');
  assert.equal(state.turnSeat, 1);

  // Setter sees secret, guesser does NOT
  assert.equal(wordduel.serializeForPlayer(state, 0).secretWord, 'MOCHA');
  const gView = wordduel.serializeForPlayer(state, 1);
  assert.equal(gView.secretWord, null);
  assert.equal(gView.clue, 'our cafe spot');
  assert.equal(JSON.stringify(gView).includes('MOCHA'), false);

  // Setter cannot guess
  assert.ok(wordduel.handleAction({ state, seat: 0, action: 'guess', payload: { word: 'MOCHA' }, players: PLAYERS }).error);

  // Guesser tries wrong word, then cracks it
  const g1 = wordduel.handleAction({ state, seat: 1, action: 'guess', payload: { word: 'LATTE' }, players: PLAYERS });
  assert.equal(Boolean(g1.finished), false);
  state = g1.state;
  assert.equal(wordduel.serializeForPlayer(state, 0).guesserGuesses[0].word, 'LATTE');

  const g2 = wordduel.handleAction({ state, seat: 1, action: 'guess', payload: { word: 'MOCHA' }, players: PLAYERS });
  assert.equal(g2.finished, true);
  assert.equal(g2.result.winnerSeat, 1);
  assert.equal(g2.result.isTie, false);
  assert.equal(wordduel.serializeForPlayer(g2.state, 1).secretWord, 'MOCHA');
});

test('custom mode: setter wins if guesser exhausts maxGuesses', () => {
  let state = wordduel.initState({ settings: { mode: 'custom', maxGuesses: 7 }, starterSeat: 1 });
  const setRes = wordduel.handleAction({
    state,
    seat: 1,
    action: 'set_word',
    payload: { word: 'TOKYO', clue: 'dream trip' },
    players: PLAYERS,
  });
  state = setRes.state;
  assert.equal(state.guesserSeat, 0);

  for (let i = 0; i < 6; i += 1) {
    const res = wordduel.handleAction({ state, seat: 0, action: 'guess', payload: { word: 'APPLE' }, players: PLAYERS });
    assert.equal(Boolean(res.finished), false);
    state = res.state;
  }

  const final = wordduel.handleAction({ state, seat: 0, action: 'guess', payload: { word: 'APPLE' }, players: PLAYERS });
  assert.equal(final.finished, true);
  assert.equal(final.result.winnerSeat, 1);
  assert.equal(final.result.isTie, false);
  assert.equal(wordduel.serializeForPlayer(final.state, 0).secretWord, 'TOKYO');
});
