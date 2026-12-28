'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const bingoGame = require('../../server/games/bingo');
const slGame = require('../../server/games/snakesladders');
const ludoGame = require('../../server/games/ludo');

const bingoBot = require('../../server/bots/bingo');
const slBot = require('../../server/bots/snakesladders');
const ludoBot = require('../../server/bots/ludo');

const DIFFICULTIES = ['easy', 'medium', 'hard'];
const PLAYERS = [
  { seat: 0, name: 'Bot A' },
  { seat: 1, name: 'Bot B' },
];

function createRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeForbiddenStateProxy() {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        throw new Error(`Bot illegally accessed raw state property: ${String(prop)}`);
      },
      has(_target, prop) {
        throw new Error(`Bot illegally checked raw state property: ${String(prop)}`);
      },
      ownKeys() {
        throw new Error('Bot illegally enumerated raw state keys');
      },
    }
  );
}

function runTurnBasedSimulation({ game, bot, settings, diff0, diff1, seed, maxMoves }) {
  const rng0 = createRng(seed);
  const rng1 = createRng(seed + 1013);
  const normalized = game.validateSettings(settings);
  let state = game.initState({ settings: normalized, starterSeat: seed % 2 });
  let moves = 0;

  while (state.status === 'playing') {
    assert.ok(moves < maxMoves, `${game.id} (${JSON.stringify(normalized)}) exceeded ${maxMoves} moves`);
    const seat = state.turnSeat;
    const otherSeat = 1 - seat;
    const viewState = game.serializeForPlayer(state, seat);
    const otherView = game.serializeForPlayer(state, otherSeat);
    const activeRng = seat === 0 ? rng0 : rng1;
    const difficulty = seat === 0 ? diff0 : diff1;

    // Inactive seat must return null
    const idleDecision = bot.chooseAction({
      viewState: otherView,
      state: makeForbiddenStateProxy(),
      seat: otherSeat,
      settings: normalized,
      difficulty,
      rng: activeRng,
    });
    assert.equal(idleDecision, null, `${game.id}: inactive seat ${otherSeat} must return null`);

    const decision = bot.chooseAction({
      viewState,
      state: makeForbiddenStateProxy(),
      seat,
      settings: normalized,
      difficulty,
      rng: activeRng,
    });

    assert.ok(decision && typeof decision === 'object', `${game.id}: expected action object`);
    assert.equal(typeof decision.action, 'string');
    assert.ok(decision.payload && typeof decision.payload === 'object');

    const res = game.handleAction({
      state,
      seat,
      action: decision.action,
      payload: decision.payload,
      players: PLAYERS,
      settings: normalized,
    });

    assert.equal(
      res.error,
      undefined,
      `${game.id} illegal move by seat ${seat} (${difficulty}): ${res.error} | decision=${JSON.stringify(decision)}`
    );
    state = res.state;
    moves += 1;
  }

  assert.equal(state.status, 'finished');
  for (const s of [0, 1]) {
    const doneDecision = bot.chooseAction({
      viewState: game.serializeForPlayer(state, s),
      state: makeForbiddenStateProxy(),
      seat: s,
      settings: normalized,
      difficulty: 'hard',
      rng: rng0,
    });
    assert.equal(doneDecision, null, `${game.id}: finished state must return null`);
  }

  return { state, moves };
}

describe('bots-phase2-luck exports', () => {
  it('exports id and chooseAction for bingo, snakesladders, and ludo', () => {
    assert.equal(bingoBot.id, 'bingo');
    assert.equal(typeof bingoBot.chooseAction, 'function');
    assert.equal(slBot.id, 'snakesladders');
    assert.equal(typeof slBot.chooseAction, 'function');
    assert.equal(ludoBot.id, 'ludo');
    assert.equal(typeof ludoBot.chooseAction, 'function');
  });
});

describe('bingo bot', () => {
  for (const gridSize of [5, 9]) {
    const maxNumber = gridSize === 5 ? 25 : 81;
    for (const d0 of DIFFICULTIES) {
      for (const d1 of DIFFICULTIES) {
        it(`completes ${gridSize}x${gridSize} game cleanly (${d0} vs ${d1})`, () => {
          runTurnBasedSimulation({
            game: bingoGame,
            bot: bingoBot,
            settings: { gridSize, maxNumber, targetLines: 5 },
            diff0: d0,
            diff1: d1,
            seed: 1000 + gridSize * 37 + d0.length * 13 + d1.length * 19,
            maxMoves: gridSize * gridSize + 2,
          });
        });
      }
    }
  }

  it('medium and hard complete a 1-away row immediately', () => {
    const board = Array.from({ length: 25 }, (_, i) => i + 1);
    // Row 0 is [1, 2, 3, 4, 5]; mark 1, 2, 3, 4
    const calledNumbers = [1, 2, 3, 4];
    const viewState = {
      status: 'playing',
      turnSeat: 0,
      gridSize: 5,
      maxNumber: 25,
      targetLines: 5,
      board,
      boards: [board, null],
      calledNumbers,
      myCrossedNumbers: calledNumbers,
    };

    for (const difficulty of ['medium', 'hard']) {
      const move = bingoBot.chooseAction({
        viewState,
        state: makeForbiddenStateProxy(),
        seat: 0,
        difficulty,
        rng: createRng(42),
      });
      assert.deepEqual(move, { action: 'call', payload: { number: 5 } });
    }
  });

  it('hard prefers an intersection cell that completes two lines at once', () => {
    const board = Array.from({ length: 25 }, (_, i) => i + 1);
    // Row 0: [1,2,3,4,5], Col 0: [1,6,11,16,21]
    // Mark everything in row 0 and col 0 except #1 (intersection!)
    const calledNumbers = [2, 3, 4, 5, 6, 11, 16, 21];
    const viewState = {
      status: 'playing',
      turnSeat: 0,
      gridSize: 5,
      maxNumber: 25,
      targetLines: 5,
      board,
      boards: [board, null],
      calledNumbers,
      myCrossedNumbers: calledNumbers,
    };

    const move = bingoBot.chooseAction({
      viewState,
      state: makeForbiddenStateProxy(),
      seat: 0,
      difficulty: 'hard',
      rng: createRng(99),
    });
    assert.deepEqual(move, { action: 'call', payload: { number: 1 } });
  });
});

describe('snakesladders bot', () => {
  for (const exactFinish of [true, false]) {
    for (const d0 of DIFFICULTIES) {
      for (const d1 of DIFFICULTIES) {
        it(`completes game cleanly (exactFinish=${exactFinish}, ${d0} vs ${d1})`, () => {
          runTurnBasedSimulation({
            game: slGame,
            bot: slBot,
            settings: { exactFinish, extraOnSix: true },
            diff0: d0,
            diff1: d1,
            seed: 2000 + (exactFinish ? 10 : 20) + d0.length * 7 + d1.length * 11,
            maxMoves: 600,
          });
        });
      }
    }
  }
});

describe('ludo bot', () => {
  for (const tokensPerPlayer of [2, 4]) {
    for (const d0 of DIFFICULTIES) {
      for (const d1 of DIFFICULTIES) {
        it(`completes ${tokensPerPlayer}-token game cleanly (${d0} vs ${d1})`, () => {
          runTurnBasedSimulation({
            game: ludoGame,
            bot: ludoBot,
            settings: { tokensPerPlayer },
            diff0: d0,
            diff1: d1,
            seed: 3000 + tokensPerPlayer * 53 + d0.length * 17 + d1.length * 23,
            maxMoves: 1000,
          });
        });
      }
    }
  }

  it('medium and hard prioritize capturing an opponent pawn', () => {
    // Seat 0 offset=0, Seat 1 offset=26
    // Seat 0 token 0 at pos 10 (global 10); dice 4 -> pos 14 (global 14)
    // Seat 1 token 0 at pos 40 (global (26+40)%52 = 14!) -> vulnerable capture
    // Seat 0 token 1 at pos 2 (global 2) -> safe boring move to pos 6
    const viewState = {
      status: 'playing',
      turnSeat: 0,
      phase: 'move',
      dice: 4,
      tokens: [
        [10, 2, -1, -1],
        [40, -1, -1, -1],
      ],
      movableTokens: [0, 1],
    };

    for (const difficulty of ['medium', 'hard']) {
      const move = ludoBot.chooseAction({
        viewState,
        state: makeForbiddenStateProxy(),
        seat: 0,
        difficulty,
        rng: createRng(7),
      });
      assert.deepEqual(move, { action: 'move', payload: { tokenIdx: 0 } });
    }
  });

  it('medium and hard prioritize leaving yard on a 6 when no capture or home move', () => {
    const viewState = {
      status: 'playing',
      turnSeat: 0,
      phase: 'move',
      dice: 6,
      tokens: [
        [10, -1, -1, -1],
        [-1, -1, -1, -1],
      ],
      movableTokens: [0, 1],
    };

    for (const difficulty of ['medium', 'hard']) {
      const move = ludoBot.chooseAction({
        viewState,
        state: makeForbiddenStateProxy(),
        seat: 0,
        difficulty,
        rng: createRng(13),
      });
      assert.deepEqual(move, { action: 'move', payload: { tokenIdx: 1 } });
    }
  });

  it('medium and hard prioritize reaching home immediately', () => {
    const viewState = {
      status: 'playing',
      turnSeat: 0,
      phase: 'move',
      dice: 3,
      tokens: [
        [53, 20, -1, -1],
        [-1, -1, -1, -1],
      ],
      movableTokens: [0, 1],
    };

    for (const difficulty of ['medium', 'hard']) {
      const move = ludoBot.chooseAction({
        viewState,
        state: makeForbiddenStateProxy(),
        seat: 0,
        difficulty,
        rng: createRng(21),
      });
      assert.deepEqual(move, { action: 'move', payload: { tokenIdx: 0 } });
    }
  });
});
