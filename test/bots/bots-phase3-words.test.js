'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const wordduelGame = require('../../server/games/wordduel');
const triviaGame = require('../../server/games/trivia');

const wordduelBot = require('../../server/bots/wordduel');
const triviaBot = require('../../server/bots/trivia');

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

function runWordDuelSimulation({ mode, diff0, diff1, seed, maxGuesses = 6 }) {
  const rng0 = createRng(seed);
  const rng1 = createRng(seed + 1511);
  const settings = wordduelGame.validateSettings({ mode, maxGuesses });
  let state = wordduelGame.initState({ settings, starterSeat: seed % 2 });
  let actions = 0;
  const maxActions = 30;

  while (state.status === 'playing') {
    assert.ok(actions < maxActions, `wordduel (${mode}) exceeded ${maxActions} actions`);

    if (mode === 'custom' && state.phase === 'set_word') {
      const setter = state.setterSeat;
      const guesser = state.guesserSeat;
      const guesserDecision = wordduelBot.chooseAction({
        viewState: wordduelGame.serializeForPlayer(state, guesser),
        state: makeForbiddenStateProxy(),
        seat: guesser,
        settings,
        difficulty: guesser === 0 ? diff0 : diff1,
        rng: guesser === 0 ? rng0 : rng1,
      });
      assert.equal(guesserDecision, null, 'guesser must return null during set_word phase');

      const setterDecision = wordduelBot.chooseAction({
        viewState: wordduelGame.serializeForPlayer(state, setter),
        state: makeForbiddenStateProxy(),
        seat: setter,
        settings,
        difficulty: setter === 0 ? diff0 : diff1,
        rng: setter === 0 ? rng0 : rng1,
      });
      assert.ok(setterDecision && setterDecision.action === 'set_word');
      assert.ok(Number.isFinite(setterDecision.delayMs) && setterDecision.delayMs > 0);
      const res = wordduelGame.handleAction({
        state,
        seat: setter,
        action: setterDecision.action,
        payload: setterDecision.payload,
        players: PLAYERS,
      });
      assert.equal(res.error, undefined, `wordduel set_word error: ${res.error}`);
      state = res.state;
      actions += 1;
      continue;
    }

    const seats = mode === 'custom' ? [state.guesserSeat] : (actions % 2 === 0 ? [0, 1] : [1, 0]);
    if (mode === 'custom') {
      const setter = state.setterSeat;
      const setterIdle = wordduelBot.chooseAction({
        viewState: wordduelGame.serializeForPlayer(state, setter),
        state: makeForbiddenStateProxy(),
        seat: setter,
        settings,
        difficulty: setter === 0 ? diff0 : diff1,
        rng: setter === 0 ? rng0 : rng1,
      });
      assert.equal(setterIdle, null, 'setter must return null during guessing phase');
    }

    for (const seat of seats) {
      if (state.status !== 'playing') break;
      const viewState = wordduelGame.serializeForPlayer(state, seat);
      const difficulty = seat === 0 ? diff0 : diff1;
      const rng = seat === 0 ? rng0 : rng1;

      if (viewState.mySolved || viewState.myExhausted) {
        const idle = wordduelBot.chooseAction({
          viewState,
          state: makeForbiddenStateProxy(),
          seat,
          settings,
          difficulty,
          rng,
        });
        assert.equal(idle, null, 'solved/exhausted seat must return null');
        continue;
      }

      const decision = wordduelBot.chooseAction({
        viewState,
        state: makeForbiddenStateProxy(),
        seat,
        settings,
        difficulty,
        rng,
      });
      assert.ok(decision && decision.action === 'guess');
      assert.match(decision.payload.word, /^[A-Z]{5}$/);
      assert.ok(Number.isFinite(decision.delayMs) && decision.delayMs >= 1000);

      const res = wordduelGame.handleAction({
        state,
        seat,
        action: decision.action,
        payload: decision.payload,
        players: PLAYERS,
      });
      assert.equal(res.error, undefined, `wordduel illegal guess: ${res.error}`);
      state = res.state;
      actions += 1;
    }
  }

  assert.equal(state.status, 'finished');
  for (const s of [0, 1]) {
    const doneDecision = wordduelBot.chooseAction({
      viewState: wordduelGame.serializeForPlayer(state, s),
      state: makeForbiddenStateProxy(),
      seat: s,
      settings,
      difficulty: 'hard',
      rng: rng0,
    });
    assert.equal(doneDecision, null);
  }
  return { state, actions };
}

function runTriviaSimulation({ rounds, diff0, diff1, seed }) {
  const rng0 = createRng(seed);
  const rng1 = createRng(seed + 2203);
  const settings = triviaGame.validateSettings({ rounds, vibe: 'mix' });
  let state = triviaGame.initState({ settings, starterSeat: seed % 2 });
  let actions = 0;

  while (state.status === 'playing') {
    assert.ok(actions < rounds * 6, 'trivia exceeded action bound');

    if (state.phase === 'answering') {
      const seats = actions % 2 === 0 ? [0, 1] : [1, 0];
      for (const seat of seats) {
        if (state.phase !== 'answering') break;
        const viewState = triviaGame.serializeForPlayer(state, seat);
        const difficulty = seat === 0 ? diff0 : diff1;
        const rng = seat === 0 ? rng0 : rng1;

        const decision = triviaBot.chooseAction({
          viewState,
          state: makeForbiddenStateProxy(),
          seat,
          settings,
          difficulty,
          rng,
        });

        assert.ok(decision && decision.action === 'answer');
        assert.ok(Number.isInteger(decision.payload.optionIndex));
        assert.ok(decision.payload.optionIndex >= 0 && decision.payload.optionIndex <= 3);
        assert.ok(decision.delayMs >= 1200 && decision.delayMs <= 2800);

        const res = triviaGame.handleAction({
          state,
          seat,
          action: decision.action,
          payload: decision.payload,
          players: PLAYERS,
        });
        assert.equal(res.error, undefined, `trivia illegal answer: ${res.error}`);
        state = res.state;
        actions += 1;

        // Immediately after answering, bot must return null
        const afterAnswer = triviaBot.chooseAction({
          viewState: triviaGame.serializeForPlayer(state, seat),
          state: makeForbiddenStateProxy(),
          seat,
          settings,
          difficulty,
          rng,
        });
        assert.equal(afterAnswer, null, 'trivia bot must return null once answered or in reveal');
      }
    } else if (state.phase === 'reveal') {
      // Bots should wait patiently during reveal so human can read results
      for (const s of [0, 1]) {
        const waitDecision = triviaBot.chooseAction({
          viewState: triviaGame.serializeForPlayer(state, s),
          state: makeForbiddenStateProxy(),
          seat: s,
          settings,
          difficulty: s === 0 ? diff0 : diff1,
          rng: s === 0 ? rng0 : rng1,
        });
        assert.equal(waitDecision, null, 'trivia bot must return null during reveal phase');
      }
      // Advance round as host/human would
      const res = triviaGame.handleAction({
        state,
        seat: 0,
        action: 'next',
        payload: {},
        players: PLAYERS,
      });
      assert.equal(res.error, undefined);
      state = res.state;
      actions += 1;
    }
  }

  assert.equal(state.status, 'finished');
  for (const s of [0, 1]) {
    const doneDecision = triviaBot.chooseAction({
      viewState: triviaGame.serializeForPlayer(state, s),
      state: makeForbiddenStateProxy(),
      seat: s,
      settings,
      difficulty: 'hard',
      rng: rng0,
    });
    assert.equal(doneDecision, null);
  }
  return { state, actions };
}

describe('bots-phase3-words exports', () => {
  it('exports id and chooseAction for wordduel and trivia', () => {
    assert.equal(wordduelBot.id, 'wordduel');
    assert.equal(typeof wordduelBot.chooseAction, 'function');
    assert.equal(triviaBot.id, 'trivia');
    assert.equal(typeof triviaBot.chooseAction, 'function');
  });
});

describe('wordduel bot', () => {
  for (const mode of ['race', 'custom']) {
    for (const d0 of DIFFICULTIES) {
      for (const d1 of DIFFICULTIES) {
        it(`completes ${mode} game cleanly (${d0} vs ${d1})`, () => {
          runWordDuelSimulation({
            mode,
            diff0: d0,
            diff1: d1,
            seed: (mode === 'race' ? 4000 : 5000) + d0.length * 13 + d1.length * 29,
          });
        });
      }
    }
  }

  it('medium and hard guesses strictly respect previous green/yellow/gray feedback', () => {
    const secret = 'HEART';
    const firstGuess = 'PEARL';
    const pattern = wordduelGame.scoreGuess(firstGuess, secret);
    const viewState = {
      status: 'playing',
      mode: 'race',
      phase: 'guessing',
      maxGuesses: 6,
      turnSeat: null,
      setterSeat: null,
      guesserSeat: null,
      secretWord: null,
      mySeat: 0,
      myGuesses: [{ word: firstGuess, pattern }],
      mySolved: false,
      myExhausted: false,
    };

    for (const difficulty of ['medium', 'hard']) {
      const decision = wordduelBot.chooseAction({
        viewState,
        state: makeForbiddenStateProxy(),
        seat: 0,
        difficulty,
        rng: createRng(77),
      });
      assert.equal(decision.action, 'guess');
      const recomputed = wordduelGame.scoreGuess(firstGuess, decision.payload.word);
      assert.deepEqual(
        recomputed,
        pattern,
        `${difficulty} guess ${decision.payload.word} violates feedback ${JSON.stringify(pattern)}`
      );
    }
  });
});

describe('trivia bot', () => {
  for (const rounds of [4, 6]) {
    for (const d0 of DIFFICULTIES) {
      for (const d1 of DIFFICULTIES) {
        it(`completes ${rounds}-round game cleanly (${d0} vs ${d1})`, () => {
          runTriviaSimulation({
            rounds,
            diff0: d0,
            diff1: d1,
            seed: 6000 + rounds * 17 + d0.length * 11 + d1.length * 19,
          });
        });
      }
    }
  }
});
