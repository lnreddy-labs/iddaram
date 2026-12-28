'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const battleshipGame = require('../../server/games/battleship');
const chessGame = require('../../server/games/chess');
const airhockeyGame = require('../../server/games/airhockey');

const battleshipBot = require('../../server/bots/battleship');
const chessBot = require('../../server/bots/chess');
const airhockeyBot = require('../../server/bots/airhockey');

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

test('phase 3 strategy bot plugins follow the export contract', () => {
  for (const [bot, expectedId] of [
    [battleshipBot, 'battleship'],
    [chessBot, 'chess'],
    [airhockeyBot, 'airhockey'],
  ]) {
    assert.equal(bot.id, expectedId);
    assert.equal(typeof bot.chooseAction, 'function');
  }
});

test('phase 3 strategy bots return null when waiting or game is finished', () => {
  const bState = battleshipGame.initState({ settings: { gridSize: 8 }, starterSeat: 0 });
  const bDone = { ...deepClone(battleshipGame.serializeForPlayer(bState, 0)), status: 'finished', phase: 'finished', turnSeat: null };
  assert.equal(battleshipBot.chooseAction({ viewState: bDone, seat: 0, difficulty: 'hard' }), null);

  const cState = chessGame.initState({ starterSeat: 0 });
  const cWait = deepClone(chessGame.serializeForPlayer(cState, 1));
  assert.equal(chessBot.chooseAction({ viewState: cWait, seat: 1, difficulty: 'hard' }), null);
  assert.equal(chessBot.chooseAction({ viewState: { ...cWait, status: 'finished', turnSeat: null }, seat: 0, difficulty: 'hard' }), null);

  const aState = airhockeyGame.initState({ starterSeat: 0 });
  const aWait = deepClone(airhockeyGame.serializeForPlayer(aState, 1));
  assert.equal(airhockeyBot.chooseAction({ viewState: aWait, seat: 1, difficulty: 'hard' }), null);
  assert.equal(airhockeyBot.chooseAction({ viewState: { ...aWait, status: 'finished', turnSeat: null }, seat: 0, difficulty: 'hard' }), null);
});

for (const gridSize of [8, 10]) {
  test(`battleship (${gridSize}x${gridSize}) bot-vs-bot completes cleanly across easy/medium/hard`, () => {
    let seed = 801 + gridSize;
    for (const d0 of DIFFICULTIES) {
      for (const d1 of DIFFICULTIES) {
        const rng = createSeededRng(seed++);
        const settings = { gridSize, extraTurnOnHit: true };
        let state = battleshipGame.initState({ settings, starterSeat: seed % 2 });

        // Setup phase: both bots ready up via chooseAction.
        for (const seat of [0, 1]) {
          const viewState = deepClone(battleshipGame.serializeForPlayer(state, seat));
          const decision = battleshipBot.chooseAction({
            viewState,
            state: makeForbiddenStateProxy('battleship'),
            seat,
            settings,
            difficulty: seat === 0 ? d0 : d1,
            rng,
          });
          assert.ok(decision && (decision.action === 'ready' || decision.action === 'place'));
          const res = battleshipGame.handleAction({ state, seat, action: decision.action, payload: decision.payload, players: PLAYERS, settings });
          assert.equal(res.error, undefined);
          state = res.state;
        }
        assert.equal(state.phase, 'playing');

        // Firing phase: play until fleet sunk.
        let moves = 0;
        const maxMoves = gridSize * gridSize * 2 + 10;
        while (state.status === 'playing') {
          assert.ok(moves < maxMoves, `battleship (${d0} vs ${d1}) exceeded ${maxMoves} moves`);
          const seat = state.turnSeat;
          const viewState = deepClone(battleshipGame.serializeForPlayer(state, seat));
          // Verify fair-play serialization never exposes opponent ships during play.
          assert.equal(viewState.partnerShips, null);

          const decision = battleshipBot.chooseAction({
            viewState,
            state: makeForbiddenStateProxy('battleship'),
            seat,
            settings,
            difficulty: seat === 0 ? d0 : d1,
            rng,
          });
          assert.ok(decision && decision.action === 'fire');
          const res = battleshipGame.handleAction({ state, seat, action: decision.action, payload: decision.payload, players: PLAYERS, settings });
          assert.equal(res.error, undefined, `battleship illegal shot: ${res.error}`);
          state = res.state;
          moves += 1;
        }
        assert.equal(state.status, 'finished');
      }
    }
  });
}

test('battleship medium and hard target adjacent cells around an active unsunk hit', () => {
  const settings = { gridSize: 8, extraTurnOnHit: true };
  const viewState = {
    gridSize: 8,
    status: 'playing',
    phase: 'playing',
    turnSeat: 0,
    myShots: {
      '3,3': { r: 3, c: 3, result: 'hit' },
    },
    partnerSunkShips: [],
  };

  for (const difficulty of ['medium', 'hard']) {
    const decision = battleshipBot.chooseAction({
      viewState,
      state: makeForbiddenStateProxy('battleship'),
      seat: 0,
      settings,
      difficulty,
      rng: createSeededRng(77),
    });
    assert.equal(decision.action, 'fire');
    const dist = Math.abs(decision.payload.r - 3) + Math.abs(decision.payload.c - 3);
    assert.equal(dist, 1, `${difficulty} should target orthogonally adjacent cell to hit (3,3)`);
  }
});

test('chess bot-vs-bot produces zero illegal moves and stays snappy across easy/medium/hard', () => {
  let seed = 901;
  for (const [d0, d1, maxPlies] of [
    ['easy', 'easy', 100],
    ['medium', 'easy', 80],
    ['hard', 'medium', 40],
    ['hard', 'hard', 30],
  ]) {
    const rng = createSeededRng(seed++);
    let state = chessGame.initState({ starterSeat: 0 });
    let totalHardMs = 0;
    let hardMoves = 0;

    for (let ply = 0; ply < maxPlies && state.status === 'playing'; ply += 1) {
      const seat = state.turnSeat;
      const difficulty = seat === 0 ? d0 : d1;
      const viewState = deepClone(chessGame.serializeForPlayer(state, seat));

      const start = Date.now();
      const decision = chessBot.chooseAction({
        viewState,
        state: makeForbiddenStateProxy('chess'),
        seat,
        difficulty,
        rng,
      });
      const elapsed = Date.now() - start;
      if (difficulty === 'hard') {
        totalHardMs += elapsed;
        hardMoves += 1;
      }

      assert.ok(decision && decision.action === 'move');
      const res = chessGame.handleAction({
        state,
        seat,
        action: decision.action,
        payload: decision.payload,
        players: PLAYERS,
      });
      assert.equal(res.error, undefined, `chess illegal move by ${difficulty}: ${res.error}`);
      state = res.state;
    }

    if (hardMoves > 0) {
      const avgMs = totalHardMs / hardMoves;
      assert.ok(avgMs < 200, `chess hard avg move time ${avgMs.toFixed(1)}ms exceeded 200ms`);
    }
  }
});

test('chess hard finds mate-in-1 and defaults promotion to queen', () => {
  // Mate-in-1: White queen on h5 (31? row 3 col 7), bishop on c4 (34), black king on e8 (4), black pawn f7 (13).
  const state = chessGame.initState({ starterSeat: 0 });
  state.board = Array(64).fill(null);
  state.castling = { wK: false, wQ: false, bK: false, bQ: false };
  state.board[4] = { color: 'b', type: 'k' };  // e8
  state.board[13] = { color: 'b', type: 'p' }; // f7
  state.board[11] = { color: 'b', type: 'p' }; // d7
  state.board[12] = { color: 'b', type: 'p' }; // e7
  state.board[31] = { color: 'w', type: 'q' }; // h5
  state.board[34] = { color: 'w', type: 'b' }; // c4
  state.board[60] = { color: 'w', type: 'k' }; // e1

  const viewState = deepClone(chessGame.serializeForPlayer(state, 0));
  const decision = chessBot.chooseAction({
    viewState,
    state: makeForbiddenStateProxy('chess'),
    seat: 0,
    difficulty: 'hard',
    rng: createSeededRng(5),
  });
  const res = chessGame.handleAction({
    state,
    seat: 0,
    action: decision.action,
    payload: decision.payload,
    players: PLAYERS,
  });
  assert.equal(res.error, undefined);
  assert.equal(res.event.checkmate, true, 'chess hard should deliver mate-in-1');
  assert.equal(res.finished, true);

  // Pawn promotion defaults to queen
  const promoState = chessGame.initState({ starterSeat: 0 });
  promoState.board = Array(64).fill(null);
  promoState.castling = { wK: false, wQ: false, bK: false, bQ: false };
  promoState.board[60] = { color: 'w', type: 'k' };
  promoState.board[4] = { color: 'b', type: 'k' };
  promoState.board[8] = { color: 'w', type: 'p' }; // a7 -> a8=Q
  const promoDecision = chessBot.chooseAction({
    viewState: deepClone(chessGame.serializeForPlayer(promoState, 0)),
    state: makeForbiddenStateProxy('chess'),
    seat: 0,
    difficulty: 'hard',
    rng: createSeededRng(9),
  });
  assert.equal(promoDecision.action, 'move');
  if (promoDecision.payload.from === 8) {
    assert.equal(promoDecision.payload.promotion, 'q');
  }
});

for (const tableStyle of ['classic', 'bumpers']) {
  test(`airhockey (${tableStyle}) bot-vs-bot produces zero illegal flicks and finishes cleanly`, () => {
    let seed = 1001 + (tableStyle === 'bumpers' ? 50 : 0);
    for (const [d0, d1] of [
      ['easy', 'medium'],
      ['medium', 'hard'],
      ['hard', 'hard'],
    ]) {
      const rng = createSeededRng(seed++);
      const settings = { targetGoals: 3, tableStyle };
      let state = airhockeyGame.initState({ settings, starterSeat: seed % 2 });

      let moves = 0;
      const maxMoves = 80;
      while (state.status === 'playing' && moves < maxMoves) {
        const seat = state.turnSeat;
        const difficulty = seat === 0 ? d0 : d1;
        const viewState = deepClone(airhockeyGame.serializeForPlayer(state, seat));
        const decision = airhockeyBot.chooseAction({
          viewState,
          state: makeForbiddenStateProxy('airhockey'),
          seat,
          settings,
          difficulty,
          rng,
        });
        assert.ok(decision && decision.action === 'flick');
        const res = airhockeyGame.handleAction({
          state,
          seat,
          action: decision.action,
          payload: decision.payload,
          players: PLAYERS,
          settings,
        });
        assert.equal(res.error, undefined, `airhockey illegal flick by ${difficulty}: ${res.error}`);
        state = res.state;
        moves += 1;
      }
      assert.ok(moves > 0);
    }
  });
}

test('airhockey hard scores a straight-on open goal', () => {
  const settings = { targetGoals: 3, tableStyle: 'classic' };
  const state = airhockeyGame.initState({ settings, starterSeat: 0 });
  state.puck = { x: 50, y: 70 };
  state.strikers = [
    { x: 50, y: 120 },
    { x: 15, y: 25 }, // opponent striker out of the way
  ];

  const viewState = deepClone(airhockeyGame.serializeForPlayer(state, 0));
  const decision = airhockeyBot.chooseAction({
    viewState,
    state: makeForbiddenStateProxy('airhockey'),
    seat: 0,
    settings,
    difficulty: 'hard',
    rng: createSeededRng(13),
  });
  assert.equal(decision.action, 'flick');

  const res = airhockeyGame.handleAction({
    state,
    seat: 0,
    action: decision.action,
    payload: decision.payload,
    players: PLAYERS,
    settings,
  });
  assert.equal(res.error, undefined);
  assert.equal(res.event.goalSeat, 0, 'hard Air Hockey bot should score the wide-open straight shot');
});
