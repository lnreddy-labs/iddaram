'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const chess = require('../../server/games/chess');
const { GameRegistry } = require('../../server/gameRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const FILES = 'abcdefgh';
const PLAYERS = [
  { seat: 0, name: 'Hari' },
  { seat: 1, name: 'Priya' },
];

function sq(name) {
  const col = FILES.indexOf(name[0]);
  const rank = Number(name[1]);
  assert.ok(col >= 0 && col < 8 && rank >= 1 && rank <= 8, `Invalid square: ${name}`);
  return (8 - rank) * 8 + col;
}

function emptyBoard() {
  return Array(64).fill(null);
}

function place(board, name, color, type) {
  board[sq(name)] = { color, type };
}

function makeCustomState({
  board,
  turnColor = 'w',
  whiteSeat = 0,
  blackSeat = 1,
  castling = { wK: false, wQ: false, bK: false, bQ: false },
  enPassant = null,
  halfMoveClock = 0,
} = {}) {
  return {
    board,
    castling,
    enPassant,
    halfMoveClock,
    history: [],
    captured: { w: [], b: [] },
    inCheck: false,
    checkKingIdx: null,
    lastMove: null,
    turnColor,
    turnSeat: turnColor === 'w' ? whiteSeat : blackSeat,
    whiteSeat,
    blackSeat,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    finishReason: '',
    summary: '',
  };
}

function move(state, seat, fromName, toName, promotion) {
  const payload = promotion ? { from: sq(fromName), to: sq(toName), promotion } : { from: sq(fromName), to: sq(toName) };
  const res = chess.handleAction({ state, seat, action: 'move', payload, players: PLAYERS });
  assert.equal(res.error, undefined, `Unexpected error for ${fromName}->${toName}: ${res.error}`);
  return res;
}

function rejectMove(state, seat, fromName, toName, promotion) {
  const payload = promotion ? { from: sq(fromName), to: sq(toName), promotion } : { from: sq(fromName), to: sq(toName) };
  const res = chess.handleAction({ state, seat, action: 'move', payload, players: PLAYERS });
  assert.ok(res.error, `Expected error for illegal move ${fromName}->${toName}`);
  return res;
}

test('plugin exports required metadata, settings, and initial setup', () => {
  assert.equal(chess.id, 'chess');
  assert.equal(chess.meta.id, 'chess');
  assert.equal(chess.meta.name, 'Chess');
  assert.equal(chess.meta.accent, 'plum');
  assert.equal(chess.meta.supportsUndo, true);
  assert.equal(chess.meta.supportsTimer, true);
  assert.equal(chess.meta.order, 9);
  assert.deepEqual(chess.defaultSettings, { showHints: true });
  assert.deepEqual(chess.validateSettings({ showHints: false }), { showHints: false });
  assert.deepEqual(chess.validateSettings({ showHints: 'false' }), { showHints: false });
  assert.deepEqual(chess.validateSettings({}), { showHints: true });

  const state0 = chess.initState({ settings: {}, starterSeat: 0 });
  assert.equal(state0.board.length, 64);
  assert.deepEqual(state0.board[sq('a8')], { color: 'b', type: 'r' });
  assert.deepEqual(state0.board[sq('e8')], { color: 'b', type: 'k' });
  assert.deepEqual(state0.board[sq('e1')], { color: 'w', type: 'k' });
  assert.deepEqual(state0.board[sq('h1')], { color: 'w', type: 'r' });
  assert.equal(state0.turnSeat, 0);
  assert.equal(state0.whiteSeat, 0);
  assert.equal(state0.blackSeat, 1);
  assert.deepEqual(state0.castling, { wK: true, wQ: true, bK: true, bQ: true });
  assert.equal(state0.enPassant, null);
  assert.equal(state0.halfMoveClock, 0);
  assert.equal(state0.inCheck, false);
  assert.equal(state0.lastMove, null);
  assert.equal(state0.status, 'playing');

  // Starter seat 1 plays White
  const state1 = chess.initState({ settings: {}, starterSeat: 1 });
  assert.equal(state1.whiteSeat, 1);
  assert.equal(state1.blackSeat, 0);
  assert.equal(state1.turnSeat, 1);

  // Starting position has 20 legal moves for White (16 pawn + 4 knight)
  const legal = chess.getLegalMoves(state0);
  const totalMoves = Object.values(legal).reduce((sum, arr) => sum + arr.length, 0);
  assert.equal(totalMoves, 20);

  // serializeForPlayer attaches legalMoves only to active player
  const activeView = chess.serializeForPlayer(state0, 0, PLAYERS, { showHints: true });
  const waitingView = chess.serializeForPlayer(state0, 1, PLAYERS, { showHints: true });
  assert.equal(Object.keys(activeView.legalMoves).length, 10);
  assert.deepEqual(waitingView.legalMoves, {});
  assert.equal(activeView.checkKingIdx, null);
  assert.equal(activeView.whiteSeat, 0);
  assert.equal(activeView.blackSeat, 1);
});

test('supports pawn, knight, bishop, rook, queen, and king legal moves and keeps state immutable', () => {
  const s0 = chess.initState({ starterSeat: 0 });
  const snapshot = JSON.stringify(s0);

  // Wrong turn / opponent piece rejected
  rejectMove(s0, 1, 'e7', 'e5');
  rejectMove(s0, 0, 'e7', 'e5');

  // White pawn e2->e4
  const r1 = move(s0, 0, 'e2', 'e4');
  assert.equal(JSON.stringify(s0), snapshot, 'Initial state must remain unmutated');
  assert.equal(r1.state.enPassant, sq('e3'));
  assert.deepEqual(r1.state.lastMove, { from: sq('e2'), to: sq('e4') });
  assert.equal(r1.state.history[0], 'e2→e4');

  // Black knight g8->f6
  const r2 = move(r1.state, 1, 'g8', 'f6');
  assert.equal(r2.state.history[1], 'Nf6');
  assert.equal(r2.state.enPassant, null);

  // White bishop f1->c4
  const r3 = move(r2.state, 0, 'f1', 'c4');
  assert.equal(r3.state.history[2], 'Bc4');

  // Custom rook, queen, king movement check
  const b = emptyBoard();
  place(b, 'e1', 'w', 'k');
  place(b, 'e8', 'b', 'k');
  place(b, 'a1', 'w', 'r');
  place(b, 'd4', 'w', 'q');
  const cs = makeCustomState({ board: b });
  const lm = chess.getLegalMoves(cs);
  assert.ok(lm[sq('a1')].includes(sq('a8')));
  assert.ok(lm[sq('a1')].includes(sq('d1')));
  assert.ok(lm[sq('d4')].includes(sq('h8')));
  assert.ok(lm[sq('d4')].includes(sq('d1')));
  assert.ok(lm[sq('e1')].includes(sq('f2')));
});

test('enforces pins and check evasion', () => {
  const b = emptyBoard();
  place(b, 'e1', 'w', 'k');
  place(b, 'e2', 'w', 'r'); // pinned along e-file by black rook
  place(b, 'e8', 'b', 'r');
  place(b, 'a8', 'b', 'k');

  const pinnedState = makeCustomState({ board: b, turnColor: 'w' });
  // Pinned rook cannot leave e-file
  rejectMove(pinnedState, 0, 'e2', 'd2');
  // Pinned rook CAN move along the e-file
  const alongFile = move(pinnedState, 0, 'e2', 'e5');
  assert.equal(alongFile.state.board[sq('e5')].type, 'r');

  // Direct check evasion: White king on e1 checked by Black queen on e4
  const b2 = emptyBoard();
  place(b2, 'e1', 'w', 'k');
  place(b2, 'd2', 'w', 'b');
  place(b2, 'a2', 'w', 'r');
  place(b2, 'e4', 'b', 'q');
  place(b2, 'h8', 'b', 'k');
  const checkState = makeCustomState({ board: b2, turnColor: 'w' });
  // Unrelated rook move cannot ignore check
  rejectMove(checkState, 0, 'a2', 'a3');
  // King stepping onto still-attacked square rejected
  rejectMove(checkState, 0, 'e1', 'e2');
  // Blocking check with bishop on e3 is legal
  const block = move(checkState, 0, 'd2', 'e3');
  assert.equal(block.state.inCheck, false);
});

test('handles kingside and queenside castling and rejects blocked or attacked paths', () => {
  const b = emptyBoard();
  place(b, 'e1', 'w', 'k');
  place(b, 'a1', 'w', 'r');
  place(b, 'h1', 'w', 'r');
  place(b, 'e8', 'b', 'k');
  place(b, 'a8', 'b', 'r');
  place(b, 'h8', 'b', 'r');

  const base = makeCustomState({
    board: b,
    castling: { wK: true, wQ: true, bK: true, bQ: true },
  });

  // White kingside O-O
  const wk = move(base, 0, 'e1', 'g1');
  assert.deepEqual(wk.state.board[sq('g1')], { color: 'w', type: 'k' });
  assert.deepEqual(wk.state.board[sq('f1')], { color: 'w', type: 'r' });
  assert.equal(wk.state.castling.wK, false);
  assert.equal(wk.state.castling.wQ, false);
  assert.equal(wk.state.history[0], 'O-O');

  // Black queenside O-O-O
  const bq = move(wk.state, 1, 'e8', 'c8');
  assert.deepEqual(bq.state.board[sq('c8')], { color: 'b', type: 'k' });
  assert.deepEqual(bq.state.board[sq('d8')], { color: 'b', type: 'r' });
  assert.equal(bq.state.castling.bK, false);
  assert.equal(bq.state.castling.bQ, false);
  assert.equal(bq.state.history[1], 'O-O-O');

  // Blocked kingside rejected
  const blockedBoard = emptyBoard();
  place(blockedBoard, 'e1', 'w', 'k');
  place(blockedBoard, 'h1', 'w', 'r');
  place(blockedBoard, 'f1', 'w', 'b');
  place(blockedBoard, 'e8', 'b', 'k');
  const blocked = makeCustomState({ board: blockedBoard, castling: { wK: true, wQ: false, bK: false, bQ: false } });
  rejectMove(blocked, 0, 'e1', 'g1');

  // Passing through attacked square rejected (Black rook covers f1)
  const throughBoard = emptyBoard();
  place(throughBoard, 'e1', 'w', 'k');
  place(throughBoard, 'h1', 'w', 'r');
  place(throughBoard, 'f8', 'b', 'r');
  place(throughBoard, 'a8', 'b', 'k');
  const through = makeCustomState({ board: throughBoard, castling: { wK: true, wQ: false, bK: false, bQ: false } });
  rejectMove(through, 0, 'e1', 'g1');

  // Currently in check rejected
  const inCheckBoard = emptyBoard();
  place(inCheckBoard, 'e1', 'w', 'k');
  place(inCheckBoard, 'h1', 'w', 'r');
  place(inCheckBoard, 'e8', 'b', 'r');
  place(inCheckBoard, 'a8', 'b', 'k');
  const inCheckState = makeCustomState({ board: inCheckBoard, castling: { wK: true, wQ: false, bK: false, bQ: false } });
  rejectMove(inCheckState, 0, 'e1', 'g1');

  // Landing in check rejected (Black rook covers g1)
  const landingBoard = emptyBoard();
  place(landingBoard, 'e1', 'w', 'k');
  place(landingBoard, 'h1', 'w', 'r');
  place(landingBoard, 'g8', 'b', 'r');
  place(landingBoard, 'a8', 'b', 'k');
  const landing = makeCustomState({ board: landingBoard, castling: { wK: true, wQ: false, bK: false, bQ: false } });
  rejectMove(landing, 0, 'e1', 'g1');
});

test('handles en passant capture and rejects illegal horizontal en passant pin', () => {
  let state = chess.initState({ starterSeat: 0 });
  state = move(state, 0, 'e2', 'e4').state;
  state = move(state, 1, 'a7', 'a6').state;
  state = move(state, 0, 'e4', 'e5').state;
  state = move(state, 1, 'd7', 'd5').state;

  assert.equal(state.enPassant, sq('d6'));
  const ep = move(state, 0, 'e5', 'd6');
  assert.deepEqual(ep.state.board[sq('d6')], { color: 'w', type: 'p' });
  assert.equal(ep.state.board[sq('d5')], null);
  assert.deepEqual(ep.state.captured.w, ['p']);
  assert.equal(ep.state.enPassant, null);

  // Horizontal pin: White king a5, White pawn d5, Black pawn e5 (just double-pushed), Black rook h5
  const b = emptyBoard();
  place(b, 'a5', 'w', 'k');
  place(b, 'd5', 'w', 'p');
  place(b, 'e5', 'b', 'p');
  place(b, 'h5', 'b', 'r');
  place(b, 'h8', 'b', 'k');
  const pinEp = makeCustomState({ board: b, turnColor: 'w', enPassant: sq('e6') });
  rejectMove(pinEp, 0, 'd5', 'e6');
});

test('handles pawn promotion (default queen, explicit knight, invalid rejected)', () => {
  const b = emptyBoard();
  place(b, 'e1', 'w', 'k');
  place(b, 'h8', 'b', 'k');
  place(b, 'a7', 'w', 'p');
  const cs = makeCustomState({ board: b, turnColor: 'w' });

  // Invalid promotion rejected
  rejectMove(cs, 0, 'a7', 'a8', 'k');

  // Default promotion -> Queen
  const promoQ = move(cs, 0, 'a7', 'a8');
  assert.deepEqual(promoQ.state.board[sq('a8')], { color: 'w', type: 'q' });
  assert.match(promoQ.state.history[0], /=Q/);

  // Explicit Knight promotion
  const promoN = move(cs, 0, 'a7', 'a8', 'n');
  assert.deepEqual(promoN.state.board[sq('a8')], { color: 'w', type: 'n' });
  assert.match(promoN.state.history[0], /=N/);
});

test("detects Scholar's Mate checkmate", () => {
  let s = chess.initState({ starterSeat: 0 });
  s = move(s, 0, 'e2', 'e4').state;
  s = move(s, 1, 'e7', 'e5').state;
  s = move(s, 0, 'd1', 'h5').state;
  s = move(s, 1, 'b8', 'c6').state;
  s = move(s, 0, 'f1', 'c4').state;
  s = move(s, 1, 'g8', 'f6').state;
  const mate = move(s, 0, 'h5', 'f7');

  assert.equal(mate.finished, true);
  assert.equal(mate.state.status, 'finished');
  assert.equal(mate.state.winnerSeat, 0);
  assert.equal(mate.state.isTie, false);
  assert.equal(mate.state.finishReason, 'checkmate');
  assert.equal(mate.state.inCheck, true);
  assert.equal(mate.state.checkKingIdx, sq('e8'));
  assert.equal(mate.state.history[mate.state.history.length - 1], 'Qxf7#');
});

test('detects stalemate, insufficient material, 50-move draw, and resign', () => {
  // Stalemate: Black king on h8, White queen moves g5->g6, White king on f7
  const sb = emptyBoard();
  place(sb, 'f7', 'w', 'k');
  place(sb, 'g5', 'w', 'q');
  place(sb, 'h8', 'b', 'k');
  const staleRes = move(makeCustomState({ board: sb, turnColor: 'w' }), 0, 'g5', 'g6');
  assert.equal(staleRes.finished, true);
  assert.equal(staleRes.state.isTie, true);
  assert.equal(staleRes.state.finishReason, 'stalemate');

  // Insufficient material: K captures last piece -> K vs K draw
  const ib = emptyBoard();
  place(ib, 'd4', 'w', 'k');
  place(ib, 'h8', 'b', 'k');
  place(ib, 'd5', 'b', 'q');
  const kvk = move(makeCustomState({ board: ib, turnColor: 'w' }), 0, 'd4', 'd5');
  assert.equal(kvk.finished, true);
  assert.equal(kvk.state.isTie, true);
  assert.equal(kvk.state.finishReason, 'insufficient_material');

  // K + B vs K
  const ib2 = emptyBoard();
  place(ib2, 'a1', 'w', 'k');
  place(ib2, 'c1', 'w', 'b');
  place(ib2, 'h8', 'b', 'k');
  const kbk = move(makeCustomState({ board: ib2, turnColor: 'w' }), 0, 'c1', 'd2');
  assert.equal(kbk.finished, true);
  assert.equal(kbk.state.isTie, true);
  assert.equal(kbk.state.finishReason, 'insufficient_material');

  // 50-move draw
  const fb = emptyBoard();
  place(fb, 'a1', 'w', 'k');
  place(fb, 'h8', 'b', 'k');
  place(fb, 'c2', 'w', 'r');
  const fifty = move(makeCustomState({ board: fb, turnColor: 'w', halfMoveClock: 99 }), 0, 'c2', 'c3');
  assert.equal(fifty.finished, true);
  assert.equal(fifty.state.isTie, true);
  assert.equal(fifty.state.finishReason, 'fifty_move');

  // Resign works even when it's not caller's turn
  const playing = chess.initState({ starterSeat: 0 });
  const resign = chess.handleAction({ state: playing, seat: 1, action: 'resign', payload: {}, players: PLAYERS });
  assert.equal(resign.finished, true);
  assert.equal(resign.undoable, false);
  assert.equal(resign.state.winnerSeat, 0);
  assert.equal(resign.state.finishReason, 'resign');
});

test('integrates cleanly with HubRoomManager (start, move, undo, resign, rematch)', () => {
  const registry = new GameRegistry();
  assert.ok(registry.has('chess'), 'Registry should auto-discover chess plugin');

  const manager = new HubRoomManager(registry);
  const { room, player: p0 } = manager.createRoom({ hostName: 'Hari', socketId: 's0', preferredGameId: 'chess' });
  const { player: p1 } = manager.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });

  const started = manager.startGame(room.code, p0.token, 'chess', { showHints: true });
  assert.equal(started.error, undefined);
  assert.equal(room.currentGame.state.whiteSeat, 0);

  // Move e2->e4
  const act1 = manager.handleGameAction(room.code, p0.token, 'move', { from: sq('e2'), to: sq('e4') });
  assert.equal(act1.error, undefined);
  assert.equal(room.currentGame.state.turnSeat, 1);

  // Undo request & accept restores previous position cleanly
  const reqUndo = manager.requestUndo(room.code, p0.token);
  assert.equal(reqUndo.error, undefined);
  const accUndo = manager.respondUndo(room.code, p1.token, true);
  assert.equal(accUndo.accepted, true);
  assert.equal(room.currentGame.state.turnSeat, 0);
  assert.deepEqual(room.currentGame.state.board[sq('e2')], { color: 'w', type: 'p' });
  assert.equal(room.currentGame.state.board[sq('e4')], null);

  // Resign finishes game and updates room score
  const resignRes = manager.handleGameAction(room.code, p0.token, 'resign', {});
  assert.equal(resignRes.finished, true);
  assert.equal(room.status, 'finished');
  assert.equal(room.score.wins[1], 1);

  // Rematch swaps White/Black starter seat
  manager.requestRematch(room.code, p0.token);
  const rematch = manager.requestRematch(room.code, p1.token);
  assert.equal(rematch.restarted, true);
  assert.equal(room.currentGame.state.whiteSeat, 1);
  assert.equal(room.currentGame.state.blackSeat, 0);
  assert.equal(room.currentGame.state.turnSeat, 1);
});
