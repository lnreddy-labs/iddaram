'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const tttGame = require('../../server/games/tictactoe');
const c4Game = require('../../server/games/connect4');
const rpsGame = require('../../server/games/rps');

const tttBot = require('../../server/bots/tictactoe');
const c4Bot = require('../../server/bots/connect4');
const rpsBot = require('../../server/bots/rps');

const DIFFICULTIES = ['easy', 'medium', 'hard'];
const PLAYERS = [
  { seat: 0, name: 'Bot A' },
  { seat: 1, name: 'Bot B' },
];

// Deterministic mulberry32 PRNG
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

// Throws if a bot tries to read raw server state instead of viewState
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
  const rng1 = createRng(seed + 997);
  const normalized = game.validateSettings(settings);
  let state = game.initState({ settings: normalized, starterSeat: seed % 2 });
  let moves = 0;

  while (state.status === 'playing') {
    assert.ok(moves < maxMoves, `${game.id} (${JSON.stringify(normalized)}) exceeded ${maxMoves} moves`);
    const seat = state.turnSeat;
    const otherSeat = 1 - seat;
    const viewState = game.serializeForPlayer(state, seat);
    const otherView = game.serializeForPlayer(state, otherSeat);
    const activeBotRng = seat === 0 ? rng0 : rng1;
    const difficulty = seat === 0 ? diff0 : diff1;

    // Inactive seat should return null
    const idleMove = bot.chooseAction({
      viewState: otherView,
      state: makeForbiddenStateProxy(),
      seat: otherSeat,
      settings: normalized,
      difficulty,
      rng: activeBotRng,
    });
    assert.equal(idleMove, null, `${game.id}: inactive seat ${otherSeat} must return null`);

    const decision = bot.chooseAction({
      viewState,
      state: makeForbiddenStateProxy(),
      seat,
      settings: normalized,
      difficulty,
      rng: activeBotRng,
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
    });

    assert.equal(
      res.error,
      undefined,
      `${game.id} illegal move by seat ${seat} (${difficulty}): ${res.error} | payload=${JSON.stringify(decision)}`
    );
    state = res.state;
    moves += 1;
  }

  assert.equal(state.status, 'finished');
  // Finished game must return null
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

function runRpsSimulation({ settings, diff0, diff1, seed, maxActions }) {
  const rng0 = createRng(seed);
  const rng1 = createRng(seed + 1337);
  const normalized = rpsGame.validateSettings(settings);
  let state = rpsGame.initState({ settings: normalized });
  let actions = 0;

  while (state.status === 'playing') {
    assert.ok(actions < maxActions, `rps (${JSON.stringify(normalized)}) exceeded ${maxActions} actions`);

    const seats = actions % 2 === 0 ? [0, 1] : [1, 0];
    for (const seat of seats) {
      if (state.status !== 'playing') break;
      const viewState = rpsGame.serializeForPlayer(state, seat);
      const difficulty = seat === 0 ? diff0 : diff1;
      const rng = seat === 0 ? rng0 : rng1;

      const decision = rpsBot.chooseAction({
        viewState,
        state: makeForbiddenStateProxy(),
        seat,
        settings: normalized,
        difficulty,
        rng,
      });

      assert.ok(decision && decision.action === 'pick');
      const res = rpsGame.handleAction({
        state,
        seat,
        action: decision.action,
        payload: decision.payload,
        players: PLAYERS,
      });
      assert.equal(res.error, undefined, `rps illegal move: ${res.error}`);
      state = res.state;
      actions += 1;

      // Immediately after locking in (if opponent hasn't locked yet), bot must return null
      if (state.status === 'playing' && state.picks[seat] !== null) {
        const lockedDecision = rpsBot.chooseAction({
          viewState: rpsGame.serializeForPlayer(state, seat),
          state: makeForbiddenStateProxy(),
          seat,
          settings: normalized,
          difficulty,
          rng,
        });
        assert.equal(lockedDecision, null, 'rps bot must return null when already locked');
      }
    }
  }

  assert.equal(state.status, 'finished');
  for (const s of [0, 1]) {
    const doneDecision = rpsBot.chooseAction({
      viewState: rpsGame.serializeForPlayer(state, s),
      state: makeForbiddenStateProxy(),
      seat: s,
      settings: normalized,
      difficulty: 'hard',
      rng: rng0,
    });
    assert.equal(doneDecision, null);
  }

  return { state, actions };
}

describe('bots-fast exports', () => {
  it('exports id and chooseAction for tictactoe, connect4, and rps', () => {
    assert.equal(tttBot.id, 'tictactoe');
    assert.equal(typeof tttBot.chooseAction, 'function');
    assert.equal(c4Bot.id, 'connect4');
    assert.equal(typeof c4Bot.chooseAction, 'function');
    assert.equal(rpsBot.id, 'rps');
    assert.equal(typeof rpsBot.chooseAction, 'function');
  });
});

describe('tictactoe bot', () => {
  for (const mode of ['classic', 'ultimate']) {
    for (const d0 of DIFFICULTIES) {
      for (const d1 of DIFFICULTIES) {
        it(`completes ${mode} game cleanly (${d0} vs ${d1})`, () => {
          const seed = mode === 'classic' ? 100 : 200;
          runTurnBasedSimulation({
            game: tttGame,
            bot: tttBot,
            settings: { mode },
            diff0: d0,
            diff1: d1,
            seed: seed + d0.length * 13 + d1.length * 29,
            maxMoves: mode === 'classic' ? 9 : 81,
          });
        });
      }
    }
  }

  it('hard vs hard in classic mode always draws across multiple seeds', () => {
    for (let seed = 1; seed <= 10; seed += 1) {
      const { state } = runTurnBasedSimulation({
        game: tttGame,
        bot: tttBot,
        settings: { mode: 'classic' },
        diff0: 'hard',
        diff1: 'hard',
        seed,
        maxMoves: 9,
      });
      assert.equal(state.isTie, true, `seed ${seed} should draw`);
      assert.equal(state.winnerSeat, null);
    }
  });

  it('takes immediate winning move on classic medium and hard', () => {
    const viewState = {
      mode: 'classic',
      board: [0, 0, null, 1, 1, null, null, null, null],
      turnSeat: 0,
      status: 'playing',
    };
    for (const difficulty of ['medium', 'hard']) {
      const move = tttBot.chooseAction({
        viewState,
        state: makeForbiddenStateProxy(),
        seat: 0,
        difficulty,
        rng: createRng(42),
      });
      assert.deepEqual(move, { action: 'move', payload: { cell: 2 } });
    }
  });

  it('blocks opponent immediate win on classic medium and hard', () => {
    const viewState = {
      mode: 'classic',
      board: [1, 1, null, 0, null, null, null, null, null],
      turnSeat: 0,
      status: 'playing',
    };
    for (const difficulty of ['medium', 'hard']) {
      const move = tttBot.chooseAction({
        viewState,
        state: makeForbiddenStateProxy(),
        seat: 0,
        difficulty,
        rng: createRng(42),
      });
      assert.deepEqual(move, { action: 'move', payload: { cell: 2 } });
    }
  });

  it('takes immediate macro win on ultimate hard', () => {
    const boards = Array.from({ length: 9 }, () => Array(9).fill(null));
    boards[2][0] = 0;
    boards[2][1] = 0;
    const viewState = {
      mode: 'ultimate',
      boards,
      macroBoard: [0, 0, null, 1, null, 1, null, null, null],
      activeSubBoard: 2,
      turnSeat: 0,
      status: 'playing',
    };
    const move = tttBot.chooseAction({
      viewState,
      state: makeForbiddenStateProxy(),
      seat: 0,
      difficulty: 'hard',
      rng: createRng(7),
    });
    assert.deepEqual(move, { action: 'move', payload: { board: 2, cell: 2 } });
  });
});

describe('connect4 bot', () => {
  for (const mode of ['classic', 'popout']) {
    for (const d0 of DIFFICULTIES) {
      for (const d1 of DIFFICULTIES) {
        it(`completes ${mode} game cleanly (${d0} vs ${d1})`, () => {
          const seed = mode === 'classic' ? 300 : 400;
          runTurnBasedSimulation({
            game: c4Game,
            bot: c4Bot,
            settings: { mode },
            diff0: d0,
            diff1: d1,
            seed: seed + d0.length * 17 + d1.length * 31,
            maxMoves: mode === 'classic' ? 42 : 400,
          });
        });
      }
    }
  }

  it('takes immediate winning drop on medium and hard', () => {
    const board = Array.from({ length: 6 }, () => Array(7).fill(null));
    board[5][0] = 0;
    board[5][1] = 0;
    board[5][2] = 0;
    board[4][0] = 1;
    board[4][1] = 1;
    const viewState = {
      mode: 'classic',
      board,
      turnSeat: 0,
      status: 'playing',
    };
    for (const difficulty of ['medium', 'hard']) {
      const move = c4Bot.chooseAction({
        viewState,
        state: makeForbiddenStateProxy(),
        seat: 0,
        difficulty,
        rng: createRng(99),
      });
      assert.deepEqual(move, { action: 'drop', payload: { col: 3 } });
    }
  });

  it('blocks opponent immediate winning drop on medium and hard', () => {
    const board = Array.from({ length: 6 }, () => Array(7).fill(null));
    board[5][0] = 0;
    board[5][1] = 1;
    board[5][2] = 1;
    board[5][3] = 1;
    board[4][1] = 0;
    const viewState = {
      mode: 'classic',
      board,
      turnSeat: 0,
      status: 'playing',
    };
    for (const difficulty of ['medium', 'hard']) {
      const move = c4Bot.chooseAction({
        viewState,
        state: makeForbiddenStateProxy(),
        seat: 0,
        difficulty,
        rng: createRng(101),
      });
      assert.deepEqual(move, { action: 'drop', payload: { col: 4 } });
    }
  });
});

describe('rps bot', () => {
  for (const variant of ['classic', 'rpsls']) {
    for (const d0 of DIFFICULTIES) {
      for (const d1 of DIFFICULTIES) {
        it(`completes ${variant} game cleanly (${d0} vs ${d1})`, () => {
          const seed = variant === 'classic' ? 500 : 600;
          runRpsSimulation({
            settings: { variant, bestOf: 3 },
            diff0: d0,
            diff1: d1,
            seed: seed + d0.length * 11 + d1.length * 23,
            maxActions: 200,
          });
        });
      }
    }
  }

  it('completes bestOf 5 rpsls cleanly', () => {
    runRpsSimulation({
      settings: { variant: 'rpsls', bestOf: 5 },
      diff0: 'hard',
      diff1: 'medium',
      seed: 777,
      maxActions: 300,
    });
  });

  it('hard tracks opponent pattern from revealed history', () => {
    const history = Array.from({ length: 6 }, (_, i) => ({
      round: i + 1,
      picks: ['scissors', 'rock'],
      winnerSeat: 1,
      isDraw: false,
      phrase: 'Rock crushes Scissors',
    }));
    const viewState = {
      status: 'playing',
      turnSeat: null,
      variant: 'classic',
      bestOf: 7,
      myPick: null,
      partnerLocked: false,
      scores: [0, 3],
      targetWins: 4,
      round: 7,
      history,
    };

    let paperCount = 0;
    const trials = 100;
    const rng = createRng(12345);
    for (let i = 0; i < trials; i += 1) {
      const move = rpsBot.chooseAction({
        viewState,
        state: makeForbiddenStateProxy(),
        seat: 0,
        difficulty: 'hard',
        rng,
      });
      assert.equal(move.action, 'pick');
      if (move.payload.choice === 'paper') paperCount += 1;
    }
    assert.ok(paperCount > 60, `Expected hard bot to counter rock with paper frequently, got ${paperCount}/100`);
  });
});
