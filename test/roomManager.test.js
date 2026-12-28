'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { GameRegistry } = require('../server/gameRegistry');
const { HubRoomManager, sanitizeUid } = require('../server/roomManager');
const { HistoryStore } = require('../server/store');

function createMockPlugin(id = 'mock') {
  return {
    id,
    meta: { id, name: 'Mock Game', category: ['Quick'], supportsUndo: true, order: 1 },
    defaultSettings: { target: 2 },
    validateSettings(raw) {
      return { target: Number(raw?.target) || 2 };
    },
    initState({ starterSeat }) {
      return { status: 'playing', turnSeat: starterSeat, score: [0, 0], winnerSeat: null, isTie: false };
    },
    handleAction({ state, seat, action, settings }) {
      if (action !== 'score') return { error: 'Unknown action' };
      if (state.turnSeat !== seat) return { error: 'Not your turn' };
      const next = { ...state, score: [...state.score] };
      next.score[seat] += 1;
      if (next.score[seat] >= settings.target) {
        next.status = 'finished';
        next.turnSeat = null;
        next.winnerSeat = seat;
        return { state: next, finished: true, result: { winnerSeat: seat, isTie: false, summary: `Seat ${seat} won!` } };
      }
      next.turnSeat = seat === 0 ? 1 : 0;
      return { state: next };
    },
    serializeForPlayer(state) {
      return state;
    },
  };
}

test('HubRoomManager lifecycle: create, join, start, play, undo, rematch', () => {
  const registry = new GameRegistry('/nonexistent');
  registry.register(createMockPlugin('mock'));
  const rooms = new HubRoomManager(registry);

  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', hostAvatar: '🦊', coupleKey: 'hari-priya', socketId: 's0' });
  assert.equal(room.code.length, 6);
  assert.equal(room.status, 'lobby');
  assert.equal(room.coupleKey, 'hari-priya');

  // Cannot start with 1 player
  assert.ok(rooms.startGame(room.code, p0.token, 'mock').error);

  const joinRes = rooms.joinRoom({ code: room.code, name: 'Priya', avatar: '🐰', socketId: 's1' });
  assert.equal(joinRes.joinedNow, true);
  const p1 = joinRes.player;

  // Start game
  const startRes = rooms.startGame(room.code, p0.token, 'mock', { target: 2 });
  assert.equal(room.status, 'playing');
  assert.equal(startRes.starterSeat, 0);

  // Move by seat 0
  let act = rooms.handleGameAction(room.code, p0.token, 'score');
  assert.equal(act.finished, false);
  assert.equal(room.currentGame.state.turnSeat, 1);

  // Undo request + accept
  const reqUndo = rooms.requestUndo(room.code, p0.token);
  assert.equal(reqUndo.fromSeat, 0);
  assert.ok(rooms.respondUndo(room.code, p0.token, true).error);
  const respUndo = rooms.respondUndo(room.code, p1.token, true);
  assert.equal(respUndo.accepted, true);
  assert.equal(room.currentGame.state.turnSeat, 0);
  assert.deepEqual(room.currentGame.state.score, [0, 0]);

  // Play to finish
  rooms.handleGameAction(room.code, p0.token, 'score'); // p0:1
  rooms.handleGameAction(room.code, p1.token, 'score'); // p1:1
  act = rooms.handleGameAction(room.code, p0.token, 'score'); // p0:2 wins
  assert.equal(act.finished, true);
  assert.equal(room.status, 'finished');
  assert.deepEqual(room.score.wins, [1, 0]);
  assert.equal(room.score.streakSeat, 0);
  assert.equal(room.score.streakCount, 1);

  // Rematch requires both
  const r1 = rooms.requestRematch(room.code, p0.token);
  assert.equal(r1.restarted, false);
  const r2 = rooms.requestRematch(room.code, p1.token);
  assert.equal(r2.restarted, true);
  assert.equal(r2.starterSeat, 1); // swapped starter!
  assert.equal(r2.roundNumber, 2);
});

test('HubRoomManager reconnects player by token', () => {
  const registry = new GameRegistry('/nonexistent');
  const rooms = new HubRoomManager(registry);
  const { room, player } = rooms.createRoom({ hostName: 'A', socketId: 'old-sock' });
  rooms.disconnectSocket('old-sock');
  assert.equal(player.connected, false);

  const recon = rooms.joinRoom({ code: room.code, token: player.token, socketId: 'new-sock' });
  assert.equal(recon.reconnected, true);
  assert.equal(player.connected, true);
  assert.equal(player.socketId, 'new-sock');
});

test('HubRoomManager leaveRoom promotes remaining player and deletes empty rooms', () => {
  const registry = new GameRegistry('/nonexistent');
  registry.register(createMockPlugin('mock'));
  const rooms = new HubRoomManager(registry);

  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  const { player: p1 } = rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });
  rooms.startGame(room.code, p0.token, 'mock');

  // Host leaves while playing -> Priya promoted to seat 0, room returns to lobby
  const res1 = rooms.leaveRoom(room.code, p0.token);
  assert.equal(res1.deleted, false);
  assert.equal(room.players.length, 1);
  assert.equal(room.players[0].name, 'Priya');
  assert.equal(room.players[0].seat, 0);
  assert.equal(room.status, 'lobby');
  assert.equal(room.currentGame, null);
  assert.equal(rooms.findBySocket('s0'), null);
  assert.equal(rooms.findBySocket('s1').player.seat, 0);

  // Someone new can now join the vacated seat!
  const rejoin = rooms.joinRoom({ code: room.code, name: 'Guest', socketId: 's2' });
  assert.equal(rejoin.joinedNow, true);
  assert.equal(room.players.length, 2);

  // Leave both -> room is deleted cleanly
  rooms.leaveRoom(room.code, rejoin.player.token);
  const resLast = rooms.leaveRoom(room.code, p1.token);
  assert.equal(resLast.deleted, true);
  assert.equal(rooms.getRoom(room.code), null);
});

test('HistoryStore memory fallback records and aggregates stats', async () => {
  const store = new HistoryStore({ inMemory: true });
  await store.init();
  assert.equal(store.mode, 'memory');

  await store.recordMatch({
    coupleKey: 'us-two',
    roomCode: 'ABC123',
    gameId: 'connect4',
    p0Name: 'Hari',
    p1Name: 'Priya',
    winnerSeat: 0,
    isTie: false,
    summary: 'Four in a row!',
  });
  await store.recordMatch({
    coupleKey: 'us-two',
    roomCode: 'ABC123',
    gameId: 'connect4',
    p0Name: 'Hari',
    p1Name: 'Priya',
    winnerSeat: 1,
    isTie: false,
  });
  await store.recordMatch({
    coupleKey: 'us-two',
    roomCode: 'ABC123',
    gameId: 'tictactoe',
    p0Name: 'Hari',
    p1Name: 'Priya',
    winnerSeat: null,
    isTie: true,
  });

  const stats = await store.getStats('us-two');
  assert.equal(stats.total, 3);
  assert.equal(stats.ties, 1);
  assert.equal(stats.byPlayer.Hari, 1);
  assert.equal(stats.byPlayer.Priya, 1);
  assert.equal(stats.byGame.connect4.played, 2);
});

test('Turn timer: createRoom default, turnRemainingMs, supportsTimer=false exemption, and timeout cleanup', () => {
  let now = 1_000_000;
  const registry = new GameRegistry('/nonexistent');
  registry.register(createMockPlugin('timed'));
  const untimed = createMockPlugin('untimed');
  untimed.meta.supportsTimer = false;
  registry.register(untimed);

  const rooms = new HubRoomManager(registry, { nowFn: () => now });
  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0', turnTimerSec: 15 });
  assert.equal(room.turnTimerSec, 15);
  rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });

  // Untimed game should never receive a deadline
  rooms.startGame(room.code, p0.token, 'untimed');
  assert.equal(room.turnDeadline, null);

  // Timed game receives deadline and accurate turnRemainingMs
  rooms.startGame(room.code, p0.token, 'timed');
  assert.equal(room.turnDeadline, now + 15000);
  now += 4000;
  const serialized = rooms.serializeForPlayer(room, 0);
  assert.equal(serialized.turnRemainingMs, 11000);

  // Move refreshes deadline for next turn
  rooms.handleGameAction(room.code, p0.token, 'score');
  assert.equal(room.turnDeadline, now + 15000);
  assert.equal(room.currentGame.state.turnSeat, 1);

  // Expire seat 1's turn -> seat 0 wins cleanly, turnSeat cleared, summary set
  now += 16000;
  const expired = rooms.checkTimeouts();
  assert.equal(expired.length, 1);
  assert.equal(expired[0].finished, true);
  assert.equal(expired[0].result.winnerSeat, 0);
  assert.equal(room.currentGame.state.turnSeat, null);
  assert.match(room.currentGame.state.summary, /Hari wins on time/);
  assert.equal(room.turnDeadline, null);
});

test('Playlist stake: sanitization, 80-char cap, persistence across playlist games, and completion', () => {
  const registry = new GameRegistry('/nonexistent');
  registry.register(createMockPlugin('mock1'));
  registry.register(createMockPlugin('mock2'));
  const rooms = new HubRoomManager(registry);

  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  const { player: p1 } = rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });

  // Trims whitespace and caps at 80 chars
  const longStake = `   Loser   makes   chai ☕ ${'x'.repeat(100)}   `;
  const started = rooms.startPlaylist(room.code, p0.token, ['mock1', 'mock2'], longStake);
  assert.equal(started.error, undefined);
  assert.equal(room.playlist.active, true);
  assert.equal(room.playlist.stake.length, 80);
  assert.ok(room.playlist.stake.startsWith('Loser makes chai ☕ '));

  // Serialized for both players
  const s0 = rooms.serializeForPlayer(room, 0);
  const s1 = rooms.serializeForPlayer(room, 1);
  assert.equal(s0.playlist.stake, room.playlist.stake);
  assert.equal(s1.playlist.stake, room.playlist.stake);

  // Finish game 1 and advance to game 2 -> stake persists
  rooms.handleGameAction(room.code, p0.token, 'score');
  rooms.handleGameAction(room.code, p1.token, 'score');
  rooms.handleGameAction(room.code, p0.token, 'score'); // p0 wins mock1
  assert.equal(room.playlist.completed, false);
  const nextRes = rooms.nextPlaylistGame(room.code, p0.token);
  assert.equal(nextRes.gameId, 'mock2');
  assert.equal(room.playlist.stake.length, 80);

  // Finish game 2 -> playlist completed, stake still intact for celebration
  const starterToken = room.currentGame.starterSeat === 0 ? p0.token : p1.token;
  const otherToken = room.currentGame.starterSeat === 0 ? p1.token : p0.token;
  rooms.handleGameAction(room.code, starterToken, 'score');
  rooms.handleGameAction(room.code, otherToken, 'score');
  rooms.handleGameAction(room.code, starterToken, 'score');
  assert.equal(room.playlist.completed, true);
  assert.equal(room.playlist.stake.length, 80);

  // Non-string / blank stake defaults cleanly to empty string
  const blankStart = rooms.startPlaylist(room.code, p0.token, ['mock1', 'mock2'], '   ');
  assert.equal(blankStart.error, undefined);
  assert.equal(room.playlist.stake, '');

  const nonStringStart = rooms.startPlaylist(room.code, p0.token, ['mock1', 'mock2'], 12345);
  assert.equal(nonStringStart.error, undefined);
  assert.equal(room.playlist.stake, '');
});

test('Change rules on rematch: updateGameSettings while finished applies to next rematch round', () => {
  const registry = new GameRegistry('/nonexistent');
  registry.register(createMockPlugin('mock'));
  const rooms = new HubRoomManager(registry);

  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  const { player: p1 } = rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });

  // Round 1 with target: 2
  rooms.startGame(room.code, p0.token, 'mock', { target: 2 });
  rooms.handleGameAction(room.code, p0.token, 'score');
  rooms.handleGameAction(room.code, p1.token, 'score');
  const fin = rooms.handleGameAction(room.code, p0.token, 'score');
  assert.equal(fin.finished, true);
  assert.equal(room.status, 'finished');
  assert.deepEqual(room.gameSettings, { target: 2 });

  // Player 1 requests rematch first, then Player 2 updates rules during 'finished'
  const r1 = rooms.requestRematch(room.code, p0.token);
  assert.equal(r1.restarted, false);
  assert.equal(p0.rematchReady, true);

  const upd = rooms.updateGameSettings(room.code, p1.token, undefined, { target: 3 });
  assert.equal(upd.error, undefined);
  assert.equal(room.status, 'finished');
  assert.deepEqual(room.gameSettings, { target: 3 });
  assert.equal(p0.rematchReady, true);

  // Player 2 accepts rematch -> Round 2 starts with target: 3!
  const r2 = rooms.requestRematch(room.code, p1.token);
  assert.equal(r2.restarted, true);
  assert.equal(r2.roundNumber, 2);
  assert.deepEqual(room.gameSettings, { target: 3 });

  // Seat 1 starts round 2; reaching score 2 should NOT finish the game now (target is 3)
  rooms.handleGameAction(room.code, p1.token, 'score'); // p1:1
  rooms.handleGameAction(room.code, p0.token, 'score'); // p0:1
  const atTwo = rooms.handleGameAction(room.code, p1.token, 'score'); // p1:2
  assert.equal(atTwo.finished, false);
  assert.equal(room.status, 'playing');

  rooms.handleGameAction(room.code, p0.token, 'score'); // p0:2
  const atThree = rooms.handleGameAction(room.code, p1.token, 'score'); // p1:3 wins!
  assert.equal(atThree.finished, true);
  assert.equal(atThree.result.winnerSeat, 1);
});

test('Player uid: sanitizeUid, guest null uid, and serializeForPlayer in mixed signed-in + guest room', () => {
  // sanitizeUid unit checks
  assert.equal(sanitizeUid('  firebase-uid-123  '), 'firebase-uid-123');
  assert.equal(sanitizeUid('   '), null);
  assert.equal(sanitizeUid(''), null);
  assert.equal(sanitizeUid(null), null);
  assert.equal(sanitizeUid(undefined), null);
  assert.equal(sanitizeUid(12345), null);
  const longUid = 'u'.repeat(200);
  assert.equal(sanitizeUid(longUid).length, 128);

  const registry = new GameRegistry('/nonexistent');
  const rooms = new HubRoomManager(registry);

  // Signed-in host creates room with padded uid
  const { room, player: p0 } = rooms.createRoom({
    hostName: 'Hari',
    hostAvatar: '🦊',
    hostUid: '  uid-host-abc  ',
    socketId: 's0',
  });
  assert.equal(p0.uid, 'uid-host-abc');

  // Guest joins without uid
  const joinRes = rooms.joinRoom({
    code: room.code,
    name: 'Guest Friend',
    avatar: '🐰',
    socketId: 's1',
  });
  assert.equal(joinRes.joinedNow, true);
  assert.equal(joinRes.player.uid, null);

  // serializeForPlayer exposes uid cleanly for both seats
  const view0 = rooms.serializeForPlayer(room, 0);
  const view1 = rooms.serializeForPlayer(room, 1);
  assert.equal(view0.players[0].uid, 'uid-host-abc');
  assert.equal(view0.players[1].uid, null);
  assert.equal(view1.players[0].uid, 'uid-host-abc');
  assert.equal(view1.players[1].uid, null);

  // Reconnect without passing uid preserves existing uid; passing uid updates it
  rooms.disconnectSocket('s0');
  const reconPreserve = rooms.joinRoom({ code: room.code, token: p0.token, socketId: 's0-new' });
  assert.equal(reconPreserve.player.uid, 'uid-host-abc');

  const reconSignIn = rooms.joinRoom({
    code: room.code,
    token: joinRes.player.token,
    uid: '  uid-guest-upgraded  ',
    socketId: 's1-new',
  });
  assert.equal(reconSignIn.player.uid, 'uid-guest-upgraded');
  assert.equal(rooms.serializeForPlayer(room, 0).players[1].uid, 'uid-guest-upgraded');
});
