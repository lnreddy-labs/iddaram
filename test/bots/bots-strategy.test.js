'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const sosGame = require('../../server/games/sos');
const othelloGame = require('../../server/games/othello');
const dotsboxesGame = require('../../server/games/dotsboxes');

const sosBot = require('../../server/bots/sos');
const othelloBot = require('../../server/bots/othello');
const dotsboxesBot = require('../../server/bots/dotsboxes');

const DIFFICULTIES = ['easy', 'medium', 'hard'];
const PLAYERS = [
  { seat: 0, name: 'Bot Alpha' },
  { seat: 1, name: 'Bot Beta' },
];

function createSeededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function simulateBotGame({ game, bot, settings, diff0, diff1, seed, maxMoves = 300, starterSeat = 0 }) {
  const rng = createSeededRng(seed);
  let state = game.initState({ settings, starterSeat });
  let moves = 0;

  while (state.status === 'playing') {
    assert.ok(moves < maxMoves, `${game.id} (${diff0} vs ${diff1}, seed=${seed}) exceeded ${maxMoves} moves`);
    const seat = state.turnSeat;
    assert.ok(seat === 0 || seat === 1, `Invalid turnSeat: ${seat}`);

    // Strictly pass only serializeForPlayer output (cloned so bots cannot mutate engine state).
    const viewState = deepClone(game.serializeForPlayer(state, seat));
    const difficulty = seat === 0 ? diff0 : diff1;
    const decision = bot.chooseAction({
      viewState,
      seat,
      settings,
      difficulty,
      rng,
    });

    assert.ok(decision && typeof decision === 'object', `${game.id} bot returned null/invalid on active turn`);
    assert.equal(typeof decision.action, 'string', `${game.id} bot missing action string`);
    assert.ok(decision.payload && typeof decision.payload === 'object', `${game.id} bot missing payload`);

    const result = game.handleAction({
      state,
      seat,
      action: decision.action,
      payload: decision.payload,
      players: PLAYERS,
    });

    assert.equal(result.error, undefined, `${game.id} illegal move by ${difficulty}: ${result.error}`);
    assert.ok(result.state, `${game.id} handleAction returned no next state`);

    state = result.state;
    moves += 1;
  }

  assert.equal(state.status, 'finished', `${game.id} did not finish cleanly`);
  return { state, moves };
}

test('bot plugins follow the export contract', () => {
  for (const [bot, expectedId] of [
    [sosBot, 'sos'],
    [othelloBot, 'othello'],
    [dotsboxesBot, 'dotsboxes'],
  ]) {
    assert.equal(bot.id, expectedId);
    assert.equal(typeof bot.chooseAction, 'function');
  }
});

test('bots return null when waiting or game is finished', () => {
  for (const [game, bot, settings] of [
    [sosGame, sosBot, { size: 5 }],
    [othelloGame, othelloBot, { showHints: true }],
    [dotsboxesGame, dotsboxesBot, { size: 3 }],
  ]) {
    const initial = game.initState({ settings, starterSeat: 0 });
    const view = deepClone(game.serializeForPlayer(initial, 1));
    assert.equal(bot.chooseAction({ viewState: view, seat: 1, settings, difficulty: 'hard' }), null);

    const finishedView = { ...view, status: 'finished', turnSeat: null };
    assert.equal(bot.chooseAction({ viewState: finishedView, seat: 0, settings, difficulty: 'hard' }), null);
  }
});

test('othello bot returns null when no legal move exists', () => {
  const board = Array(64).fill(null);
  board[0] = 0;
  board[63] = 1;
  const viewState = {
    board,
    validMoves: [],
    turnSeat: 0,
    status: 'playing',
  };
  assert.equal(othelloBot.chooseAction({ viewState, seat: 0, difficulty: 'hard' }), null);
});

for (const [name, game, bot, settings, maxMoves] of [
  ['sos (5x5)', sosGame, sosBot, { size: 5 }, 30],
  ['sos (7x7)', sosGame, sosBot, { size: 7 }, 60],
  ['othello (8x8)', othelloGame, othelloBot, { showHints: true }, 70],
  ['dotsboxes (3x3)', dotsboxesGame, dotsboxesBot, { size: 3 }, 30],
  ['dotsboxes (4x4)', dotsboxesGame, dotsboxesBot, { size: 4 }, 50],
]) {
  test(`${name} bot-vs-bot completes cleanly across easy/medium/hard`, () => {
    let seed = 101;
    for (const d0 of DIFFICULTIES) {
      for (const d1 of DIFFICULTIES) {
        const { state } = simulateBotGame({
          game,
          bot,
          settings,
          diff0: d0,
          diff1: d1,
          seed: seed++,
          maxMoves,
          starterSeat: seed % 2,
        });
        assert.equal(state.status, 'finished');
      }
    }
  });
}

test('sos medium and hard take an immediate scoring SOS move', () => {
  const state = sosGame.initState({ settings: { size: 5 }, starterSeat: 0 });
  state.board[0] = 'S';
  state.board[1] = 'O';
  // Cell 2 with 'S' completes S-O-S at [0, 1, 2].
  for (const difficulty of ['medium', 'hard']) {
    const viewState = deepClone(sosGame.serializeForPlayer(state, 0));
    const move = sosBot.chooseAction({
      viewState,
      seat: 0,
      difficulty,
      rng: createSeededRng(7),
    });
    assert.deepEqual(move, { action: 'place', payload: { index: 2, letter: 'S' } });
  }
});

test('sos hard avoids giving the opponent an immediate SOS when safe moves exist', () => {
  const state = sosGame.initState({ settings: { size: 5 }, starterSeat: 0 });
  state.board[12] = 'S'; // center of 5x5
  const rng = createSeededRng(42);

  for (let trial = 0; trial < 20; trial += 1) {
    const viewState = deepClone(sosGame.serializeForPlayer(state, 0));
    const move = sosBot.chooseAction({ viewState, seat: 0, difficulty: 'hard', rng });
    assert.ok(move);
    const next = sosGame.handleAction({
      state,
      seat: 0,
      action: move.action,
      payload: move.payload,
      players: PLAYERS,
    });
    assert.equal(next.error, undefined);

    // Confirm opponent has no immediate scoring move right after.
    const nextState = next.state;
    const oppMove = sosBot.chooseAction({
      viewState: deepClone(sosGame.serializeForPlayer(nextState, 1)),
      seat: 1,
      difficulty: 'hard',
      rng: createSeededRng(99),
    });
    const oppResult = sosGame.handleAction({
      state: nextState,
      seat: 1,
      action: oppMove.action,
      payload: oppMove.payload,
      players: PLAYERS,
    });
    assert.equal(oppResult.event.scored, 0, 'hard SOS bot should not hand over an immediate SOS');
  }
});

test('othello hard prefers corner over X-square', () => {
  const board = Array(64).fill(null);
  // Corner (0) flips (1) -> (2) is seat 0
  board[1] = 1;
  board[2] = 0;
  // X-square (9) flips (18) -> (27) is seat 0
  board[18] = 1;
  board[27] = 0;

  const viewState = {
    board,
    validMoves: [0, 9],
    turnSeat: 0,
    status: 'playing',
  };
  const move = othelloBot.chooseAction({
    viewState,
    seat: 0,
    difficulty: 'hard',
    rng: createSeededRng(12),
  });
  assert.deepEqual(move, { action: 'place', payload: { index: 0 } });
});

test('dotsboxes medium and hard immediately close a 3-sided box', () => {
  const state = dotsboxesGame.initState({ settings: { size: 3 }, starterSeat: 0 });
  // Box (0,0) has 3 sides drawn; missing bottom edge hLines[1][0].
  state.hLines[0][0] = 0;
  state.vLines[0][0] = 1;
  state.vLines[0][1] = 0;

  for (const difficulty of ['medium', 'hard']) {
    const viewState = deepClone(dotsboxesGame.serializeForPlayer(state, 0));
    const move = dotsboxesBot.chooseAction({
      viewState,
      seat: 0,
      difficulty,
      rng: createSeededRng(5),
    });
    assert.deepEqual(move, {
      action: 'line',
      payload: { orientation: 'h', row: 1, col: 0 },
    });
  }
});

test('dotsboxes hard sacrifices the shorter chain when forced', () => {
  const size = 3;
  const state = dotsboxesGame.initState({ settings: { size }, starterSeat: 0 });

  // Build two completely separated corridors (all internal walls open only within each chain):
  // - Chain A (length 1): box (0,0) isolated, needs 2 more edges (v[0][0] and h[1][0]).
  //   Drawing either leaves a 1-box chain.
  // - Chain B (length 2): boxes (2,0) and (2,1) connected across v[2][1].
  //   Every outer edge drawn leaves a 2-box chain.
  // Fill all other edges so every remaining edge is a sacrifice.
  for (let r = 0; r <= size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      state.hLines[r][c] = 0;
    }
  }
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c <= size; c += 1) {
      state.vLines[r][c] = 0;
    }
  }

  // Open Chain A (1 box: (0,0)) — 2 outer boundary edges so neither closes immediately.
  state.vLines[0][0] = null;
  state.hLines[0][0] = null;

  // Open Chain B (2 boxes: (2,0) & (2,1)) — shared wall v[2][1] open, plus bottom boundary edges.
  state.vLines[2][1] = null;
  state.hLines[3][0] = null;
  state.hLines[3][1] = null;

  const viewState = deepClone(dotsboxesGame.serializeForPlayer(state, 0));
  const rng = createSeededRng(123);

  for (let trial = 0; trial < 10; trial += 1) {
    const move = dotsboxesBot.chooseAction({
      viewState,
      seat: 0,
      difficulty: 'hard',
      rng,
    });
    const { orientation, row, col } = move.payload;
    const isShortChain =
      (orientation === 'v' && row === 0 && col === 0) ||
      (orientation === 'h' && row === 0 && col === 0);
    assert.ok(isShortChain, `Expected hard bot to sacrifice 1-box chain, got ${JSON.stringify(move.payload)}`);
  }
});
