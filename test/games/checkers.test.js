'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const checkers = require('../../server/games/checkers');
const { GameRegistry } = require('../../server/gameRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const PLAYERS = [
  { seat: 0, name: 'Hari' },
  { seat: 1, name: 'Priya' },
];

const idx = (r, c) => r * 8 + c;

function makeCustomState({ pieces, turnSeat = 0, starterSeat = 0, forcedCapture = true, mustContinueFrom = null }) {
  const board = Array(64).fill(null);
  const counts = [0, 0];
  for (const [r, c, seat, king = false] of pieces) {
    board[idx(r, c)] = { seat, king };
    counts[seat] += 1;
  }
  return {
    board,
    forcedCapture,
    starterSeat,
    mustContinueFrom,
    counts,
    lastMove: null,
    turnSeat,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
  };
}

function move(state, seat, fromRC, toRC, settings) {
  return checkers.handleAction({
    state,
    seat,
    action: 'move',
    payload: { from: idx(fromRC[0], fromRC[1]), to: idx(toRC[0], toRC[1]) },
    players: PLAYERS,
    settings,
  });
}

test('metadata, settingSchema, validateSettings, and 12v12 dark-square setup', () => {
  assert.equal(checkers.id, 'checkers');
  assert.equal(checkers.meta.id, 'checkers');
  assert.equal(checkers.meta.name, 'Checkers');
  assert.equal(checkers.meta.accent, 'coral');
  assert.equal(checkers.meta.supportsUndo, true);
  assert.equal(checkers.meta.supportsTimer, true);
  assert.equal(checkers.meta.order, 10);
  assert.deepEqual(checkers.defaultSettings, { forcedCapture: true });
  assert.equal(checkers.settingSchema[0].key, 'forcedCapture');

  assert.deepEqual(checkers.validateSettings({ forcedCapture: true }), { forcedCapture: true });
  assert.deepEqual(checkers.validateSettings({ forcedCapture: false }), { forcedCapture: false });
  assert.deepEqual(checkers.validateSettings({ forcedCapture: 'false' }), { forcedCapture: false });
  assert.deepEqual(checkers.validateSettings({}), { forcedCapture: true });

  for (const starterSeat of [0, 1]) {
    const otherSeat = starterSeat === 0 ? 1 : 0;
    const state = checkers.initState({ settings: { forcedCapture: true }, starterSeat });

    assert.equal(state.board.length, 64);
    assert.deepEqual(state.counts, [12, 12]);
    assert.equal(state.mustContinueFrom, null);
    assert.equal(state.lastMove, null);
    assert.equal(state.turnSeat, starterSeat);
    assert.equal(state.status, 'playing');
    assert.equal(state.winnerSeat, null);
    assert.equal(state.isTie, false);

    let starterCount = 0;
    let otherCount = 0;
    for (let r = 0; r < 8; r += 1) {
      for (let c = 0; c < 8; c += 1) {
        const piece = state.board[idx(r, c)];
        if ((r + c) % 2 === 0) {
          assert.equal(piece, null, `Light square (${r},${c}) must be empty`);
        } else if (r <= 2) {
          assert.deepEqual(piece, { seat: otherSeat, king: false });
          otherCount += 1;
        } else if (r >= 5) {
          assert.deepEqual(piece, { seat: starterSeat, king: false });
          starterCount += 1;
        } else {
          assert.equal(piece, null);
        }
      }
    }
    assert.equal(starterCount, 12);
    assert.equal(otherCount, 12);

    const view = checkers.serializeForPlayer(state, starterSeat);
    assert.ok(view.legalMoves && typeof view.legalMoves === 'object');
    assert.equal(Object.keys(view.legalMoves).length, 4); // front row (row 5) has 4 movable pieces
    assert.equal(state.legalMoves, undefined); // original state not mutated
  }
});

test('diagonal moves and input validation', () => {
  const s0 = checkers.initState({ settings: { forcedCapture: true }, starterSeat: 0 });

  // Wrong turn, unknown action, invalid square
  assert.ok(move(s0, 1, [2, 1], [3, 0]).error);
  assert.ok(checkers.handleAction({ state: s0, seat: 0, action: 'jump', payload: { from: 40, to: 33 } }).error);
  assert.ok(checkers.handleAction({ state: s0, seat: 0, action: 'move', payload: { from: -1, to: 33 } }).error);

  // Move (5,0) -> (4,1)
  const r1 = move(s0, 0, [5, 0], [4, 1]);
  assert.equal(r1.error, undefined);
  assert.equal(r1.finished, false);
  assert.equal(r1.state.board[idx(5, 0)], null);
  assert.deepEqual(r1.state.board[idx(4, 1)], { seat: 0, king: false });
  assert.equal(r1.state.turnSeat, 1);
  assert.deepEqual(r1.state.counts, [12, 12]);
  assert.deepEqual(r1.state.lastMove, {
    from: idx(5, 0),
    to: idx(4, 1),
    seat: 0,
    captured: null,
    promoted: false,
    chain: false,
  });

  // Original state immutable
  assert.deepEqual(s0.board[idx(5, 0)], { seat: 0, king: false });
  assert.equal(s0.board[idx(4, 1)], null);

  // Non-king backward move rejected
  const sBack = makeCustomState({ pieces: [[4, 1, 0], [1, 0, 1]], turnSeat: 0 });
  assert.ok(move(sBack, 0, [4, 1], [5, 0]).error);

  // Occupied square rejected
  const sOcc = makeCustomState({ pieces: [[4, 1, 0], [3, 2, 1]], turnSeat: 0 });
  assert.ok(move(sOcc, 0, [4, 1], [3, 2]).error);
});

test('forcedCapture ON enforces jumps; forcedCapture OFF allows simple moves', () => {
  const pieces = [
    [5, 0, 0], // can capture (4,1) -> (3,2)
    [4, 1, 1], // opponent piece
    [5, 4, 0], // has simple moves (4,3) & (4,5)
  ];

  // forcedCapture: true
  const sForced = makeCustomState({ pieces, turnSeat: 0, forcedCapture: true });
  const forcedView = checkers.serializeForPlayer(sForced, 0);
  assert.deepEqual(forcedView.legalMoves, { [idx(5, 0)]: [idx(3, 2)] });

  const rejectedSimple = move(sForced, 0, [5, 4], [4, 3]);
  assert.ok(rejectedSimple.error);

  const okJump = move(sForced, 0, [5, 0], [3, 2]);
  assert.equal(okJump.error, undefined);
  assert.equal(okJump.state.board[idx(4, 1)], null);
  assert.deepEqual(okJump.state.counts, [2, 0]);
  assert.equal(okJump.finished, true);
  assert.equal(okJump.state.winnerSeat, 0);

  // forcedCapture: false
  const sOptional = makeCustomState({ pieces, turnSeat: 0, forcedCapture: false });
  const optView = checkers.serializeForPlayer(sOptional, 0);
  assert.deepEqual(optView.legalMoves[idx(5, 0)], [idx(3, 2)]);
  assert.deepEqual(optView.legalMoves[idx(5, 4)].sort((a, b) => a - b), [idx(4, 3), idx(4, 5)]);

  const okSimple = move(sOptional, 0, [5, 4], [4, 3]);
  assert.equal(okSimple.error, undefined);
  assert.equal(okSimple.finished, false);
  assert.equal(okSimple.state.turnSeat, 1);
  assert.deepEqual(okSimple.state.counts, [2, 1]);
});

test('single capture removes jumped piece, updates counts, and swaps turn', () => {
  const state = makeCustomState({
    pieces: [
      [5, 2, 0],
      [4, 3, 1],
      [1, 0, 1],
    ],
    turnSeat: 0,
  });

  const res = move(state, 0, [5, 2], [3, 4]);
  assert.equal(res.error, undefined);
  assert.equal(res.finished, false);
  assert.equal(res.state.board[idx(5, 2)], null);
  assert.equal(res.state.board[idx(4, 3)], null);
  assert.deepEqual(res.state.board[idx(3, 4)], { seat: 0, king: false });
  assert.deepEqual(res.state.counts, [1, 1]);
  assert.equal(res.state.mustContinueFrom, null);
  assert.equal(res.state.turnSeat, 1);
  assert.equal(res.event.type, 'capture');
  assert.equal(res.event.captured, idx(4, 3));
  assert.equal(res.event.chain, false);
});

test('multi-jump chain retains turn, locks to mustContinueFrom, and completes after last jump', () => {
  const state = makeCustomState({
    pieces: [
      [6, 1, 0], // jumps (5,2) -> (4,3), then (3,4) -> (2,5)
      [5, 2, 1],
      [3, 4, 1],
      [0, 1, 1], // keeps game alive after double jump
      [6, 5, 0], // distraction piece that MUST NOT move during chain
    ],
    turnSeat: 0,
    forcedCapture: false, // chain lock applies even when forcedCapture is false!
  });

  const step1 = move(state, 0, [6, 1], [4, 3]);
  assert.equal(step1.error, undefined);
  assert.equal(step1.finished, false);
  assert.equal(step1.state.turnSeat, 0);
  assert.equal(step1.state.mustContinueFrom, idx(4, 3));
  assert.equal(step1.state.lastMove.chain, true);
  assert.deepEqual(step1.state.counts, [2, 2]);

  // legalMoves strictly locked to continuation jump from (4,3) -> (2,5)
  const midView = checkers.serializeForPlayer(step1.state, 0);
  assert.deepEqual(midView.legalMoves, { [idx(4, 3)]: [idx(2, 5)] });

  // Moving another piece is rejected during chain
  const otherMove = move(step1.state, 0, [6, 5], [5, 6]);
  assert.ok(otherMove.error);

  const step2 = move(step1.state, 0, [4, 3], [2, 5]);
  assert.equal(step2.error, undefined);
  assert.equal(step2.finished, false);
  assert.equal(step2.state.mustContinueFrom, null);
  assert.equal(step2.state.turnSeat, 1);
  assert.equal(step2.state.board[idx(3, 4)], null);
  assert.deepEqual(step2.state.counts, [2, 1]);
  assert.equal(step2.state.lastMove.chain, false);
});

test('king promotion allows backward movement/capture and stops chain on promotion', () => {
  // Reaching row 0 promotes seat 0 and stops a chain even though another capture (as king) exists!
  const state = makeCustomState({
    pieces: [
      [2, 1, 0], // captures (1,2) -> (0,3) and promotes!
      [1, 2, 1],
      [1, 4, 1], // would be capturable backward (0,3)->(2,5) if chain did not stop
      [6, 7, 1], // keeps game alive
    ],
    turnSeat: 0,
  });

  const promo = move(state, 0, [2, 1], [0, 3]);
  assert.equal(promo.error, undefined);
  assert.equal(promo.finished, false);
  assert.deepEqual(promo.state.board[idx(0, 3)], { seat: 0, king: true });
  assert.equal(promo.state.lastMove.promoted, true);
  assert.equal(promo.state.mustContinueFrom, null);
  assert.equal(promo.state.turnSeat, 1);

  // Move seat 1 piece harmlessly, then verify king can capture backward (0,3) -> (2,5)
  const opp = move(promo.state, 1, [6, 7], [7, 6]);
  assert.equal(opp.error, undefined);

  const kingView = checkers.serializeForPlayer(opp.state, 0);
  assert.deepEqual(kingView.legalMoves, { [idx(0, 3)]: [idx(2, 5)] });

  const kingCap = move(opp.state, 0, [0, 3], [2, 5]);
  assert.equal(kingCap.error, undefined);
  assert.equal(kingCap.state.board[idx(1, 4)], null);
  assert.deepEqual(kingCap.state.board[idx(2, 5)], { seat: 0, king: true });
  assert.deepEqual(kingCap.state.counts, [1, 1]);
});

test('win by elimination', () => {
  const state = makeCustomState({
    pieces: [
      [4, 3, 0],
      [3, 4, 1],
    ],
    turnSeat: 0,
  });

  const res = move(state, 0, [4, 3], [2, 5]);
  assert.equal(res.error, undefined);
  assert.equal(res.finished, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.winnerSeat, 0);
  assert.equal(res.state.isTie, false);
  assert.equal(res.state.turnSeat, null);
  assert.equal(res.state.finishReason, 'elimination');
  assert.deepEqual(res.state.counts, [1, 0]);
  assert.deepEqual(checkers.serializeForPlayer(res.state, 0).legalMoves, {});
});

test('win by no legal moves left', () => {
  // Seat 1 piece at (4,7) moves DOWN: only path is through (5,6) and jumping onto (6,5).
  // Seat 0 moves (7,4) -> (6,5) to plug the landing square, leaving seat 1 with 0 legal moves.
  const state = makeCustomState({
    pieces: [
      [4, 7, 1],
      [5, 6, 0],
      [7, 4, 0],
    ],
    turnSeat: 0,
  });

  const res = move(state, 0, [7, 4], [6, 5]);
  assert.equal(res.error, undefined);
  assert.equal(res.finished, true);
  assert.equal(res.state.status, 'finished');
  assert.equal(res.state.winnerSeat, 0);
  assert.equal(res.state.isTie, false);
  assert.equal(res.state.finishReason, 'no_moves');
  assert.deepEqual(res.state.counts, [2, 1]);
});

test('HubRoomManager integration with auto-discovered Checkers plugin', () => {
  const registry = new GameRegistry(path.join(__dirname, '../../server/games'));
  assert.equal(registry.has('checkers'), true);

  const mgr = new HubRoomManager(registry);
  const created = mgr.createRoom({ hostName: 'Hari', hostAvatar: '🦊', socketId: 's0', preferredGameId: 'checkers' });
  const code = created.room.code;
  const p0Token = created.player.token;

  const joined = mgr.joinRoom({ code, name: 'Priya', avatar: '🐰', socketId: 's1' });
  assert.equal(joined.error, undefined);
  const p1Token = joined.player.token;

  const started = mgr.startGame(code, p0Token, 'checkers', { forcedCapture: true });
  assert.equal(started.error, undefined);
  assert.equal(created.room.status, 'playing');

  const view0 = mgr.serializeForPlayer(created.room, 0);
  assert.equal(view0.game.id, 'checkers');
  assert.deepEqual(view0.game.state.counts, [12, 12]);
  assert.ok(Object.keys(view0.game.state.legalMoves).length === 4);

  // Player 0 moves (5,0) -> (4,1)
  const act1 = mgr.handleGameAction(code, p0Token, 'move', { from: idx(5, 0), to: idx(4, 1) });
  assert.equal(act1.error, undefined);
  assert.equal(act1.finished, false);
  assert.equal(created.room.currentGame.state.turnSeat, 1);

  // Player 0 tries to move out of turn -> rejected
  const badTurn = mgr.handleGameAction(code, p0Token, 'move', { from: idx(5, 2), to: idx(4, 3) });
  assert.ok(badTurn.error);

  // Player 1 moves (2,1) -> (3,0)
  const act2 = mgr.handleGameAction(code, p1Token, 'move', { from: idx(2, 1), to: idx(3, 0) });
  assert.equal(act2.error, undefined);
  assert.equal(created.room.currentGame.state.turnSeat, 0);

  // Undo flow works because supportsUndo is true
  const undoReq = mgr.requestUndo(code, p1Token);
  assert.equal(undoReq.error, undefined);
  const undoResp = mgr.respondUndo(code, p0Token, true);
  assert.equal(undoResp.error, undefined);
  assert.equal(created.room.currentGame.state.turnSeat, 1);
  assert.equal(created.room.currentGame.state.board[idx(3, 0)], null);
});
