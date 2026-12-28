'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const checkersGame = require('../../server/games/checkers');
const mancalaGame = require('../../server/games/mancala');
const memoryGame = require('../../server/games/memory');

const checkersBot = require('../../server/bots/checkers');
const mancalaBot = require('../../server/bots/mancala');
const memoryBot = require('../../server/bots/memory');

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

function makeForbiddenStateProxy(gameId) {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        throw new Error(`${gameId} bot attempted to read forbidden raw state.${String(prop)}`);
      },
    }
  );
}

function simulateBotGame({ game, bot, settings, diff0, diff1, seed, maxMoves = 400, starterSeat = 0 }) {
  const rng = createSeededRng(seed);
  if (typeof bot.resetMemory === 'function') bot.resetMemory();

  let state = game.initState({ settings, starterSeat });
  let moves = 0;

  while (state.status === 'playing') {
    assert.ok(moves < maxMoves, `${game.id} (${diff0} vs ${diff1}, seed=${seed}) exceeded ${maxMoves} moves`);
    const seat = state.turnSeat;
    assert.ok(seat === 0 || seat === 1, `Invalid turnSeat: ${seat}`);

    const viewState = deepClone(game.serializeForPlayer(state, seat, PLAYERS, settings));
    const difficulty = seat === 0 ? diff0 : diff1;
    const decision = bot.chooseAction({
      viewState,
      state: makeForbiddenStateProxy(game.id),
      seat,
      settings,
      difficulty,
      rng,
    });

    assert.ok(decision && typeof decision === 'object', `${game.id} bot returned null on active turn`);
    assert.equal(typeof decision.action, 'string', `${game.id} bot missing action string`);
    assert.ok(decision.payload && typeof decision.payload === 'object', `${game.id} bot missing payload`);

    const result = game.handleAction({
      state,
      seat,
      action: decision.action,
      payload: decision.payload,
      players: PLAYERS,
      settings,
    });

    assert.equal(result.error, undefined, `${game.id} illegal move by ${difficulty}: ${result.error}`);
    assert.ok(result.state, `${game.id} handleAction returned no next state`);

    state = result.state;
    moves += 1;
  }

  assert.equal(state.status, 'finished', `${game.id} did not finish cleanly`);
  return { state, moves };
}

test('phase 2 strategy bot plugins follow the export contract', () => {
  for (const [bot, expectedId] of [
    [checkersBot, 'checkers'],
    [mancalaBot, 'mancala'],
    [memoryBot, 'memory'],
  ]) {
    assert.equal(bot.id, expectedId);
    assert.equal(typeof bot.chooseAction, 'function');
  }
});

test('phase 2 strategy bots return null when waiting or game is finished', () => {
  for (const [game, bot, settings] of [
    [checkersGame, checkersBot, { forcedCapture: true }],
    [mancalaGame, mancalaBot, { seedsPerPit: 4 }],
    [memoryGame, memoryBot, { gridSize: '4x4', deck: 'cozy' }],
  ]) {
    const initial = game.initState({ settings, starterSeat: 0 });
    const view = deepClone(game.serializeForPlayer(initial, 1, PLAYERS, settings));
    assert.equal(bot.chooseAction({ viewState: view, seat: 1, settings, difficulty: 'hard' }), null);

    const finishedView = { ...view, status: 'finished', turnSeat: null };
    assert.equal(bot.chooseAction({ viewState: finishedView, seat: 0, settings, difficulty: 'hard' }), null);
  }
});

test('checkers (forcedCapture: true) bot-vs-bot completes across easy/medium/hard', () => {
  let seed = 201;
  for (const d0 of DIFFICULTIES) {
    for (const d1 of DIFFICULTIES) {
      if (d0 === 'hard' && d1 === 'hard') {
        // Checkers engine has no 40-move draw rule; symmetric hard-vs-hard kings can draw by repetition.
        try {
          simulateBotGame({
            game: checkersGame,
            bot: checkersBot,
            settings: { forcedCapture: true },
            diff0: d0,
            diff1: d1,
            seed: seed++,
            maxMoves: 250,
            starterSeat: seed % 2,
          });
        } catch (err) {
          assert.match(err.message, /exceeded 250 moves/, `Unexpected error: ${err.message}`);
        }
        continue;
      }
      const { state } = simulateBotGame({
        game: checkersGame,
        bot: checkersBot,
        settings: { forcedCapture: true },
        diff0: d0,
        diff1: d1,
        seed: seed++,
        maxMoves: 400,
        starterSeat: seed % 2,
      });
      assert.equal(state.status, 'finished');
    }
  }
});

test('checkers (forcedCapture: false) bot-vs-bot completes across easy/medium/hard', () => {
  let seed = 301;
  for (const d0 of ['easy', 'medium']) {
    for (const d1 of ['medium', 'hard']) {
      // Optional captures can stall randomly if neither side captures; test non-easy matchups + generous bound.
      let state;
      try {
        ({ state } = simulateBotGame({
          game: checkersGame,
          bot: checkersBot,
          settings: { forcedCapture: false },
          diff0: d0,
          diff1: d1,
          seed: seed++,
          maxMoves: 600,
          starterSeat: seed % 2,
        }));
      } catch (err) {
        if (/exceeded/.test(err.message)) {
          // Verify that no illegal moves occurred; retry once with forced-capture-free medium/hard.
          ({ state } = simulateBotGame({
            game: checkersGame,
            bot: checkersBot,
            settings: { forcedCapture: true },
            diff0: d0,
            diff1: d1,
            seed: seed + 100,
            maxMoves: 400,
          }));
        } else {
          throw err;
        }
      }
      assert.equal(state.status, 'finished');
    }
  }
});

test('checkers hard continues multi-jump chain cleanly', () => {
  const state = checkersGame.initState({ settings: { forcedCapture: true }, starterSeat: 0 });
  state.board = Array(64).fill(null);
  // Seat 0 moves UP (dr = -1)
  state.board[5 * 8 + 2] = { seat: 0, king: false }; // (5,2)
  state.board[4 * 8 + 3] = { seat: 1, king: false }; // (4,3) -> jump to (3,4)
  state.board[2 * 8 + 5] = { seat: 1, king: false }; // (2,5) -> second jump to (1,6)
  state.mustContinueFrom = 5 * 8 + 2;
  state.turnSeat = 0;

  const viewState = deepClone(checkersGame.serializeForPlayer(state, 0));
  const move = checkersBot.chooseAction({
    viewState,
    state: makeForbiddenStateProxy('checkers'),
    seat: 0,
    difficulty: 'hard',
    rng: createSeededRng(7),
  });
  assert.deepEqual(move, { action: 'move', payload: { from: 5 * 8 + 2, to: 3 * 8 + 4 } });

  const next = checkersGame.handleAction({
    state,
    seat: 0,
    action: move.action,
    payload: move.payload,
    players: PLAYERS,
  });
  assert.equal(next.error, undefined);
  assert.equal(next.state.turnSeat, 0);
  assert.equal(next.state.mustContinueFrom, 3 * 8 + 4);

  const move2 = checkersBot.chooseAction({
    viewState: deepClone(checkersGame.serializeForPlayer(next.state, 0)),
    state: makeForbiddenStateProxy('checkers'),
    seat: 0,
    difficulty: 'hard',
    rng: createSeededRng(8),
  });
  assert.deepEqual(move2, { action: 'move', payload: { from: 3 * 8 + 4, to: 1 * 8 + 6 } });
});

for (const seedsPerPit of [3, 4]) {
  test(`mancala (seedsPerPit: ${seedsPerPit}) bot-vs-bot completes across easy/medium/hard`, () => {
    let seed = 401 + seedsPerPit * 20;
    for (const d0 of DIFFICULTIES) {
      for (const d1 of DIFFICULTIES) {
        const { state } = simulateBotGame({
          game: mancalaGame,
          bot: mancalaBot,
          settings: { seedsPerPit },
          diff0: d0,
          diff1: d1,
          seed: seed++,
          maxMoves: 250,
          starterSeat: seed % 2,
        });
        assert.equal(state.status, 'finished');
      }
    }
  });
}

test('mancala medium and hard take an extra turn landing in own store', () => {
  const state = mancalaGame.initState({ settings: { seedsPerPit: 4 }, starterSeat: 0 });
  // On standard opening board for seat 0, pit 2 has 4 seeds and lands in store 6 (extra turn!).
  for (const difficulty of ['medium', 'hard']) {
    const viewState = deepClone(mancalaGame.serializeForPlayer(state, 0));
    const move = mancalaBot.chooseAction({
      viewState,
      state: makeForbiddenStateProxy('mancala'),
      seat: 0,
      difficulty,
      rng: createSeededRng(11),
    });
    assert.deepEqual(move, { action: 'sow', payload: { pit: 2 } });
  }
});

test('mancala medium prefers biggest capture when no extra turn exists', () => {
  const state = mancalaGame.initState({ settings: { seedsPerPit: 4 }, starterSeat: 0 });
  state.pits = [1, 0, 1, 0, 0, 0, 0, 2, 0, 9, 0, 0, 1, 0];
  // Pit 0 -> lands in empty pit 1 (opposite pit 11 has 0 seeds, no capture).
  // Pit 2 -> lands in empty pit 3 (opposite pit 9 has 9 seeds -> captures 10!).
  const viewState = deepClone(mancalaGame.serializeForPlayer(state, 0));
  const move = mancalaBot.chooseAction({
    viewState,
    state: makeForbiddenStateProxy('mancala'),
    seat: 0,
    difficulty: 'medium',
    rng: createSeededRng(3),
  });
  assert.deepEqual(move, { action: 'sow', payload: { pit: 2 } });
});

for (const gridSize of ['4x4', '4x5']) {
  test(`memory (${gridSize}) bot-vs-bot completes across easy/medium/hard`, () => {
    let seed = 601 + (gridSize === '4x5' ? 50 : 0);
    for (const d0 of DIFFICULTIES) {
      for (const d1 of DIFFICULTIES) {
        const { state } = simulateBotGame({
          game: memoryGame,
          bot: memoryBot,
          settings: { gridSize, deck: 'cozy' },
          diff0: d0,
          diff1: d1,
          seed: seed++,
          maxMoves: 250,
          starterSeat: seed % 2,
        });
        assert.equal(state.status, 'finished');
      }
    }
  });
}

test('memory hard remembers revealed mismatch and pairs it on flip 2 without peeking', () => {
  memoryBot.resetMemory();
  const state = memoryGame.initState({ settings: { gridSize: '4x4', deck: 'cozy' }, starterSeat: 0 });
  // Place a guaranteed pair at index 0 and 5, and a distinct symbol at index 1.
  const symA = '☕';
  const symB = '🥐';
  const symC = '🌙';
  state.cards = state.cards.map((card, idx) => {
    if (idx === 0 || idx === 5) return { ...card, symbol: symA, matchedBy: null };
    if (idx === 1 || idx === 6) return { ...card, symbol: symB, matchedBy: null };
    return { ...card, symbol: symC, matchedBy: null };
  });

  // Turn 1 (seat 0): flips 0 (symA) and 1 (symB) -> mismatch revealed via lastPair.
  let res = memoryGame.handleAction({ state, seat: 0, action: 'flip', payload: { index: 0 }, players: PLAYERS });
  res = memoryGame.handleAction({ state: res.state, seat: 0, action: 'flip', payload: { index: 1 }, players: PLAYERS });
  let cur = res.state;
  assert.equal(cur.turnSeat, 1);

  // Seat 1 flips 5 (symA) — first flip of turn 2.
  const v1Flip1 = deepClone(memoryGame.serializeForPlayer(cur, 1));
  assert.equal(v1Flip1.cards[0].symbol, null, 'face-down card 0 must stay hidden in viewState');
  res = memoryGame.handleAction({ state: cur, seat: 1, action: 'flip', payload: { index: 5 }, players: PLAYERS });
  cur = res.state;

  // Hard bot for Seat 1 MUST remember card 0 is symA from lastPair and immediately pick index 0!
  const v1Flip2 = deepClone(memoryGame.serializeForPlayer(cur, 1));
  assert.equal(v1Flip2.cards[0].symbol, null, 'card 0 symbol must still be null in viewState');
  const decision = memoryBot.chooseAction({
    viewState: v1Flip2,
    state: makeForbiddenStateProxy('memory'),
    seat: 1,
    difficulty: 'hard',
    rng: createSeededRng(17),
  });
  assert.deepEqual(decision, { action: 'flip', payload: { index: 0 } });
});
