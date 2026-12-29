'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sketch = require('../../server/games/sketch');
const { GameRegistry } = require('../../server/gameRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

test('sketch plugin exports required metadata, schema, and curated word bank', () => {
  assert.equal(sketch.id, 'sketch');
  assert.equal(sketch.meta.id, 'sketch');
  assert.equal(sketch.meta.name, 'Sketch & Guess');
  assert.equal(sketch.meta.icon, '🎨');
  assert.equal(sketch.meta.accent, 'coral');
  assert.equal(sketch.meta.supportsUndo, false);
  assert.equal(sketch.meta.supportsTimer, false);
  assert.equal(sketch.meta.order, 15);
  assert.deepEqual(sketch.meta.category, ['Quick', 'Word']);
  assert.deepEqual(sketch.defaultSettings, { rounds: 4, category: 'mixed' });
  assert.deepEqual(
    sketch.settingSchema.map((f) => f.key),
    ['rounds', 'category']
  );

  // Curated word bank has >= 80 unique drawable words and zero duplicates across categories
  assert.ok(sketch.ALL_WORDS.length >= 80, `Expected >= 80 words, got ${sketch.ALL_WORDS.length}`);
  const lowerAll = sketch.ALL_WORDS.map((w) => w.toLowerCase());
  assert.equal(new Set(lowerAll).size, lowerAll.length, 'Word bank should have no duplicates');
  for (const cat of ['food', 'animals', 'everyday', 'romance']) {
    assert.ok(sketch.WORD_BANK[cat].length >= 24, `Category ${cat} should support full rounds with 5 choices`);
  }
});

test('validateSettings handles valid and invalid inputs safely', () => {
  assert.deepEqual(sketch.validateSettings(), { rounds: 4, category: 'mixed' });
  assert.deepEqual(sketch.validateSettings({}), { rounds: 4, category: 'mixed' });
  assert.deepEqual(sketch.validateSettings({ rounds: 6, category: 'food' }), { rounds: 6, category: 'food' });
  assert.deepEqual(sketch.validateSettings({ rounds: '8', category: 'ROMANCE' }), { rounds: 8, category: 'romance' });
  assert.deepEqual(sketch.validateSettings({ rounds: 5, category: 'invalid' }), { rounds: 4, category: 'mixed' });
  assert.deepEqual(sketch.validateSettings({ rounds: 100, category: null }), { rounds: 4, category: 'mixed' });
});

test('initState deals 5 unique choices and enforces anti-cheat during choosing and drawing', () => {
  const state = sketch.initState({
    settings: { rounds: 4, category: 'animals' },
    players: PLAYERS,
    starterSeat: 0,
  });

  assert.equal(state.status, 'playing');
  assert.equal(state.phase, 'choosing');
  assert.equal(state.drawerSeat, 0);
  assert.equal(state.guesserSeat, 1);
  assert.equal(state.turnSeat, 0);
  assert.equal(state.wordChoices.length, 5);
  assert.equal(new Set(state.wordChoices).size, 5);
  for (const w of state.wordChoices) {
    assert.ok(sketch.WORD_BANK.animals.includes(w));
  }

  // CRITICAL ANTI-CHEAT during choosing: drawer sees choices, guesser sees NOTHING
  const drawerChooseView = sketch.serializeForPlayer(state, 0);
  const guesserChooseView = sketch.serializeForPlayer(state, 1);

  assert.deepEqual(drawerChooseView.wordChoices, state.wordChoices);
  assert.equal(drawerChooseView.secretWord, null);
  assert.equal(guesserChooseView.wordChoices, null);
  assert.equal(guesserChooseView.secretWord, null);
  assert.equal(guesserChooseView.usedWords, undefined);

  // Guesser cannot choose word
  assert.ok(
    sketch.handleAction({ state, seat: 1, action: 'chooseWord', payload: { word: state.wordChoices[0] }, players: PLAYERS }).error
  );
  // Drawer cannot choose a word not offered
  assert.ok(
    sketch.handleAction({ state, seat: 0, action: 'chooseWord', payload: { word: 'not-offered-word' }, players: PLAYERS }).error
  );

  // Drawer chooses word
  const chosen = state.wordChoices[1];
  const res = sketch.handleAction({
    state,
    seat: 0,
    action: 'chooseWord',
    payload: { word: chosen.toUpperCase() },
    players: PLAYERS,
  });
  assert.equal(res.error, undefined);
  assert.equal(res.state.phase, 'drawing');
  assert.equal(res.state.secretWord, chosen);
  assert.equal(res.state.turnSeat, 1);
  // Event must NEVER leak secretWord during drawing
  assert.equal(res.event.secretWord, undefined);
  assert.equal(res.event.word, undefined);

  // CRITICAL ANTI-CHEAT during drawing: drawer sees secretWord, guesser sees ONLY maskedWord & length
  const drawerDrawView = sketch.serializeForPlayer(res.state, 0);
  const guesserDrawView = sketch.serializeForPlayer(res.state, 1);

  assert.equal(drawerDrawView.secretWord, chosen);
  assert.equal(drawerDrawView.wordChoices, null);
  assert.equal(guesserDrawView.secretWord, null);
  assert.equal(guesserDrawView.wordChoices, null);
  assert.equal(guesserDrawView.wordLength, chosen.replace(/\s+/g, '').length);
  assert.ok(guesserDrawView.maskedWord.includes('_'));
  assert.equal(guesserDrawView.maskedWord.toLowerCase().includes(chosen.toLowerCase()), false);
});

test('strokes, coordinate clamping, undoStroke (single & grouped), clearCanvas, and stroke cap work cleanly', () => {
  let state = sketch.initState({ settings: { rounds: 4, category: 'food' }, starterSeat: 0 });
  const chosen = state.wordChoices[0];
  state = sketch.handleAction({ state, seat: 0, action: 'chooseWord', payload: { word: chosen }, players: PLAYERS }).state;

  // Guesser cannot draw
  assert.ok(
    sketch.handleAction({
      state,
      seat: 1,
      action: 'stroke',
      payload: { stroke: { color: '#E05A47', width: 6, points: [[0.1, 0.2]] } },
    }).error
  );

  // Invalid stroke rejected
  assert.ok(sketch.handleAction({ state, seat: 0, action: 'stroke', payload: { stroke: { points: [] } } }).error);

  // Out-of-range coordinates are clamped to 0..1 and invalid color falls back safely
  let r = sketch.handleAction({
    state,
    seat: 0,
    action: 'stroke',
    payload: {
      stroke: {
        color: 'javascript:alert(1)',
        width: 999,
        points: [[-0.5, 1.8], [0.5123456, 0.25]],
      },
    },
  });
  state = r.state;
  assert.equal(state.strokes.length, 1);
  assert.equal(state.strokes[0].color, '#1F2421');
  assert.equal(state.strokes[0].width, 40);
  assert.deepEqual(state.strokes[0].points, [[0, 1], [0.5123, 0.25]]);

  // Grouped multi-chunk stroke undoes all chunks in one undoStroke
  state = sketch.handleAction({
    state,
    seat: 0,
    action: 'stroke',
    payload: { stroke: { color: 'eraser', width: 12, groupId: 'drag-1', points: [[0.2, 0.2], [0.3, 0.3]] } },
  }).state;
  state = sketch.handleAction({
    state,
    seat: 0,
    action: 'stroke',
    payload: { stroke: { color: 'eraser', width: 12, groupId: 'drag-1', points: [[0.3, 0.3], [0.4, 0.4]] } },
  }).state;
  assert.equal(state.strokes.length, 3);
  assert.equal(state.strokes[1].color, 'eraser');

  state = sketch.handleAction({ state, seat: 0, action: 'undoStroke' }).state;
  assert.equal(state.strokes.length, 1);

  // Clear canvas empties strokes
  state = sketch.handleAction({ state, seat: 0, action: 'clearCanvas' }).state;
  assert.equal(state.strokes.length, 0);
  assert.ok(sketch.handleAction({ state, seat: 0, action: 'undoStroke' }).error);

  // Stroke cap enforced at MAX_STROKES (250)
  const cappedState = {
    ...state,
    strokes: Array.from({ length: sketch.MAX_STROKES }, (_, i) => ({
      id: i + 1,
      color: '#1F2421',
      width: 4,
      points: [[0.1, 0.1]],
    })),
  };
  assert.ok(
    sketch.handleAction({
      state: cappedState,
      seat: 0,
      action: 'stroke',
      payload: { stroke: { color: '#E05A47', width: 5, points: [[0.5, 0.5]] } },
    }).error
  );
});

test('hints reveal up to 2 letters, update maskedWord, and reduce solve points from 2 to 1', () => {
  let state = sketch.initState({ settings: { rounds: 4, category: 'mixed' }, starterSeat: 0 });
  state = sketch.handleAction({
    state,
    seat: 0,
    action: 'chooseWord',
    payload: { word: state.wordChoices[0] },
    players: PLAYERS,
  }).state;

  // Force a known multi-word secret for deterministic verification
  state.secretWord = 'ice cream';
  state.revealedIndices = [];
  state.hintsUsed = 0;

  // Guesser cannot trigger hint
  assert.ok(sketch.handleAction({ state, seat: 1, action: 'hint', players: PLAYERS }).error);

  // Hint 1
  const h1 = sketch.handleAction({ state, seat: 0, action: 'hint', players: PLAYERS });
  state = h1.state;
  assert.equal(state.hintsUsed, 1);
  assert.equal(state.revealedIndices.length, 1);
  const gView1 = sketch.serializeForPlayer(state, 1);
  assert.equal(gView1.secretWord, null);
  assert.equal(gView1.wordLength, 8);
  assert.deepEqual(gView1.wordLetterCounts, [3, 5]);
  assert.ok(/[A-Z]/.test(gView1.maskedWord));

  // Hint 2
  const h2 = sketch.handleAction({ state, seat: 0, action: 'hint', players: PLAYERS });
  state = h2.state;
  assert.equal(state.hintsUsed, 2);
  assert.equal(state.revealedIndices.length, 2);

  // Hint 3 rejected (max 2)
  assert.ok(sketch.handleAction({ state, seat: 0, action: 'hint', players: PLAYERS }).error);

  // Solving after hints awards 1 pt instead of 2 pts
  const solve = sketch.handleAction({
    state,
    seat: 1,
    action: 'guess',
    payload: { text: '  ICE   CREAM ' },
    players: PLAYERS,
  });
  assert.equal(solve.state.phase, 'roundOver');
  assert.equal(solve.state.scores[1], 1);
  assert.equal(solve.event.correct, true);
  assert.equal(solve.event.pointsAwarded, 1);

  // During roundOver, secretWord IS revealed to guesser
  const gRoundOver = sketch.serializeForPlayer(solve.state, 1);
  assert.equal(gRoundOver.secretWord, 'ice cream');
});

test('close-guess detection flags 1-edit-distance guesses and exact match awards 2 pts without hints', () => {
  assert.equal(sketch.levenshtein('pizza', 'piza'), 1);
  assert.equal(sketch.levenshtein('pizza', 'pizzo'), 1);
  assert.equal(sketch.levenshtein('pizza', 'pizzza'), 1);
  assert.equal(sketch.isCloseGuess('piza', 'pizza'), true);
  assert.equal(sketch.isCloseGuess('pizzo', 'pizza'), true);
  assert.equal(sketch.isCloseGuess('burger', 'pizza'), false);
  assert.equal(sketch.isCloseGuess('pizza', 'pizza'), false);
  assert.equal(sketch.isExactGuess('icecream', 'ice cream'), true);

  let state = sketch.initState({ settings: { rounds: 4, category: 'food' }, starterSeat: 0 });
  state = sketch.handleAction({
    state,
    seat: 0,
    action: 'chooseWord',
    payload: { word: state.wordChoices[0] },
    players: PLAYERS,
  }).state;
  state.secretWord = 'pizza';

  // Drawer cannot guess
  assert.ok(sketch.handleAction({ state, seat: 0, action: 'guess', payload: { text: 'pizza' }, players: PLAYERS }).error);

  // Wrong far guess
  const g1 = sketch.handleAction({ state, seat: 1, action: 'guess', payload: { text: 'banana' }, players: PLAYERS });
  state = g1.state;
  assert.equal(g1.event.correct, false);
  assert.equal(g1.event.close, false);
  assert.equal(state.guesses[0].close, false);

  // Close guess (1 edit distance)
  const g2 = sketch.handleAction({ state, seat: 1, action: 'guess', payload: { text: 'piza' }, players: PLAYERS });
  state = g2.state;
  assert.equal(g2.event.correct, false);
  assert.equal(g2.event.close, true);
  assert.equal(state.guesses[1].close, true);

  // Exact match with 0 hints awards 2 points
  const g3 = sketch.handleAction({ state, seat: 1, action: 'guess', payload: { text: 'PiZzA' }, players: PLAYERS });
  state = g3.state;
  assert.equal(g3.event.correct, true);
  assert.equal(g3.event.pointsAwarded, 2);
  assert.equal(state.scores[1], 2);
  assert.equal(state.phase, 'roundOver');
  assert.equal(state.turnSeat, null);
});

test('full 4-round match swaps drawers, avoids duplicate words, and finishes with winner or tie', () => {
  // 1) Match where Seat 1 wins (2 - 0)
  let state = sketch.initState({ settings: { rounds: 4, category: 'everyday' }, starterSeat: 0 });
  const seenChoices = new Set();

  for (let r = 1; r <= 4; r += 1) {
    assert.equal(state.currentRound, r);
    const expectedDrawer = r % 2 === 1 ? 0 : 1;
    const expectedGuesser = 1 - expectedDrawer;
    assert.equal(state.drawerSeat, expectedDrawer);
    assert.equal(state.guesserSeat, expectedGuesser);
    assert.equal(state.phase, 'choosing');

    for (const w of state.wordChoices) {
      assert.equal(seenChoices.has(w), false, `Duplicate word offered: ${w}`);
      seenChoices.add(w);
    }

    const picked = state.wordChoices[0];
    state = sketch.handleAction({
      state,
      seat: expectedDrawer,
      action: 'chooseWord',
      payload: { word: picked },
      players: PLAYERS,
    }).state;

    if (r === 1) {
      // Seat 1 guesses right with no hints (+2 pts)
      state = sketch.handleAction({
        state,
        seat: expectedGuesser,
        action: 'guess',
        payload: { text: picked },
        players: PLAYERS,
      }).state;
    } else {
      // Remaining rounds skipped (0 pts)
      const skipRes = sketch.handleAction({
        state,
        seat: expectedGuesser,
        action: 'skip',
        players: PLAYERS,
      });
      state = skipRes.state;
      assert.equal(skipRes.event.word, picked);
    }

    assert.equal(state.phase, 'roundOver');
    const nextRes = sketch.handleAction({ state, seat: expectedDrawer, action: 'nextRound', players: PLAYERS });
    state = nextRes.state;

    if (r < 4) {
      assert.equal(nextRes.finished, false);
    } else {
      assert.equal(nextRes.finished, true);
      assert.equal(state.status, 'finished');
      assert.equal(state.phase, 'finished');
      assert.equal(nextRes.result.winnerSeat, 1);
      assert.equal(nextRes.result.isTie, false);
      assert.match(nextRes.result.summary, /Priya wins Sketch & Guess \(2–0\)/);
    }
  }

  // 2) Tie match (both score 2 - 2 across 4 rounds)
  let tieState = sketch.initState({ settings: { rounds: 4, category: 'mixed' }, starterSeat: 0 });
  for (let r = 1; r <= 4; r += 1) {
    const drawer = tieState.drawerSeat;
    const guesser = tieState.guesserSeat;
    const word = tieState.wordChoices[0];
    tieState = sketch.handleAction({ state: tieState, seat: drawer, action: 'chooseWord', payload: { word }, players: PLAYERS }).state;
    if (r <= 2) {
      tieState = sketch.handleAction({ state: tieState, seat: guesser, action: 'guess', payload: { text: word }, players: PLAYERS }).state;
    } else {
      tieState = sketch.handleAction({ state: tieState, seat: drawer, action: 'skip', players: PLAYERS }).state;
    }
    const nextRes = sketch.handleAction({ state: tieState, seat: guesser, action: 'nextRound', players: PLAYERS });
    tieState = nextRes.state;
    if (r === 4) {
      assert.equal(nextRes.finished, true);
      assert.equal(nextRes.result.winnerSeat, null);
      assert.equal(nextRes.result.isTie, true);
      assert.match(nextRes.result.summary, /2–2 tie/);
    }
  }
});

test('sketch plugin integrates cleanly with GameRegistry and HubRoomManager', () => {
  const registry = new GameRegistry();
  assert.equal(registry.has('sketch'), true);

  const rooms = new HubRoomManager(registry);
  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  const { player: p1 } = rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });

  const start = rooms.startGame(room.code, p0.token, 'sketch', { rounds: 4, category: 'romance' });
  assert.equal(start.gameId, 'sketch');
  assert.deepEqual(room.gameSettings, { rounds: 4, category: 'romance' });

  const view0Before = rooms.serializeForPlayer(room, 0);
  const view1Before = rooms.serializeForPlayer(room, 1);
  assert.equal(view0Before.game.state.wordChoices.length, 5);
  assert.equal(view1Before.game.state.wordChoices, null);
  assert.equal(view1Before.game.state.secretWord, null);

  const chosen = view0Before.game.state.wordChoices[0];
  const pick = rooms.handleGameAction(room.code, p0.token, 'chooseWord', { word: chosen });
  assert.equal(pick.error, undefined);
  assert.equal(pick.finished, false);

  // Verify anti-cheat through HubRoomManager serializer
  const view0Draw = rooms.serializeForPlayer(room, 0);
  const view1Draw = rooms.serializeForPlayer(room, 1);
  assert.equal(view0Draw.game.state.secretWord, chosen);
  assert.equal(view1Draw.game.state.secretWord, null);
  assert.equal(view1Draw.game.state.wordChoices, null);
  assert.ok(view1Draw.game.state.maskedWord.length > 0);

  // Drawer draws a stroke, guesser solves
  const strokeAct = rooms.handleGameAction(room.code, p0.token, 'stroke', {
    stroke: { color: '#E05A47', width: 8, points: [[0.1, 0.2], [0.4, 0.5]] },
  });
  assert.equal(strokeAct.error, undefined);
  assert.equal(rooms.serializeForPlayer(room, 1).game.state.strokes.length, 1);

  const guessAct = rooms.handleGameAction(room.code, p1.token, 'guess', { text: chosen });
  assert.equal(guessAct.error, undefined);
  assert.equal(guessAct.event.correct, true);
  assert.equal(rooms.serializeForPlayer(room, 1).game.state.secretWord, chosen);
  assert.deepEqual(rooms.serializeForPlayer(room, 1).game.state.scores, [0, 2]);
});
