'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { GameRegistry } = require('../server/gameRegistry');
const { BotRegistry } = require('../server/botRegistry');
const { BotRunner } = require('../server/botRunner');
const { HubRoomManager, BOT_NAME, BOT_AVATAR } = require('../server/roomManager');
const { attachSocketHandlers } = require('../server/socketHandlers');

function createMockGame(id = 'mock', metaOverrides = {}) {
  return {
    id,
    meta: {
      id,
      name: `Mock ${id}`,
      category: ['Quick'],
      supportsUndo: true,
      supportsTimer: true,
      order: 1,
      ...metaOverrides,
    },
    defaultSettings: { target: 3 },
    validateSettings(raw) {
      return { target: Number(raw?.target) || 3 };
    },
    initState({ starterSeat }) {
      return {
        status: 'playing',
        turnSeat: starterSeat,
        score: [0, 0],
        secrets: ['alpha', 'beta'],
        extraTurn: false,
        winnerSeat: null,
        isTie: false,
      };
    },
    handleAction({ state, seat, action, payload, settings }) {
      if (action !== 'score') return { error: 'Unknown action' };
      if (state.turnSeat !== seat) return { error: 'Not your turn' };
      const next = { ...state, score: [...state.score], secrets: [...state.secrets] };
      next.score[seat] += 1;
      if (next.score[seat] >= (settings.target || 3)) {
        next.status = 'finished';
        next.turnSeat = null;
        next.winnerSeat = seat;
        return {
          state: next,
          finished: true,
          event: { type: 'score', seat },
          result: { winnerSeat: seat, isTie: false, summary: `Seat ${seat} won!` },
        };
      }
      const keepTurn = Boolean(payload?.keepTurn);
      next.turnSeat = keepTurn ? seat : (seat === 0 ? 1 : 0);
      next.extraTurn = keepTurn;
      return { state: next, event: { type: 'score', seat, keepTurn } };
    },
    serializeForPlayer(state, seat) {
      // Strip opponent's secret to test fair-play viewState enforcement
      return {
        status: state.status,
        turnSeat: state.turnSeat,
        score: [...state.score],
        mySecret: state.secrets[seat],
        extraTurn: state.extraTurn,
        winnerSeat: state.winnerSeat,
      };
    },
  };
}

function createMockSocket(id) {
  const socket = new EventEmitter();
  socket.id = id;
  socket.rooms = new Set();
  socket.emitted = [];
  socket.join = (room) => socket.rooms.add(room);
  socket.leave = (room) => socket.rooms.delete(room);
  const origEmit = socket.emit.bind(socket);
  socket.emit = (event, ...args) => {
    socket.emitted.push({ event, args });
    return origEmit(event, ...args);
  };
  socket.trigger = (event, payload, cb) => origEmit(event, payload, cb);
  return socket;
}

function createMockIo() {
  const socketsMap = new Map();
  const io = new EventEmitter();
  io.sockets = { sockets: socketsMap };
  io.to = (roomCode) => ({
    emit: (event, payload) => {
      for (const s of socketsMap.values()) {
        if (s.rooms.has(roomCode)) s.emit(event, payload);
      }
    },
  });
  io.connect = (id) => {
    const s = createMockSocket(id);
    socketsMap.set(id, s);
    io.emit('connection', s);
    return s;
  };
  return io;
}

test('BotRegistry auto-discovers valid bot plugins and skips invalid/underscored files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'iddaram-bots-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'alpha.js'),
      `module.exports = { id: 'alpha', chooseAction: () => ({ action: 'go', payload: {} }) };`
    );
    fs.writeFileSync(
      path.join(tmpDir, '_helper.js'),
      `module.exports = { id: 'helper', chooseAction: () => null };`
    );
    fs.writeFileSync(
      path.join(tmpDir, 'broken.js'),
      `module.exports = { id: 'broken' };`
    );

    const br = new BotRegistry(tmpDir);
    assert.deepEqual(br.list(), ['alpha']);
    assert.equal(br.has('alpha'), true);
    assert.equal(br.has('helper'), false);
    assert.equal(br.has('broken'), false);
    assert.equal(typeof br.get('alpha').chooseAction, 'function');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HubRoomManager.createBotRoom, addBotToRoom, setBotDifficulty, and joinRoom guard', () => {
  const registry = new GameRegistry('/nonexistent');
  registry.register(createMockGame('mock'));
  registry.register(createMockGame('sketch', { supportsBot: false }));
  const rooms = new HubRoomManager(registry);

  // Rejects supportsBot: false game on createBotRoom
  const badCreate = rooms.createBotRoom({ hostName: 'Hari', preferredGameId: 'sketch', socketId: 's0' });
  assert.equal(badCreate.error, 'This game requires 2 players.');

  // Creates bot room with defaults
  const { room, player: p0, bot } = rooms.createBotRoom({
    hostName: 'Hari',
    hostAvatar: '🦊',
    preferredGameId: 'mock',
    difficulty: 'invalid-level',
    socketId: 's0',
  });

  assert.equal(room.isBotRoom, true);
  assert.equal(room.botDifficulty, 'medium');
  assert.equal(room.turnTimerSec, 0);
  assert.equal(room.players.length, 2);
  assert.equal(bot.seat, 1);
  assert.equal(bot.name, BOT_NAME);
  assert.equal(bot.avatar, BOT_AVATAR);
  assert.equal(bot.uid, null);
  assert.equal(bot.isBot, true);
  assert.equal(bot.difficulty, 'medium');
  assert.equal(bot.connected, true);

  // Explicit turnTimerSec respected
  const timed = rooms.createBotRoom({ hostName: 'Hari', turnTimerSec: 30, socketId: 's2' });
  assert.equal(timed.room.turnTimerSec, 30);

  // Second human blocked from joining bot room
  const intruder = rooms.joinRoom({ code: room.code, name: 'Stranger', socketId: 's3' });
  assert.ok(intruder.error);
  assert.match(intruder.error, /bot/i);

  // Original human can still reconnect by token
  rooms.disconnectSocket('s0');
  const recon = rooms.joinRoom({ code: room.code, token: p0.token, socketId: 's0-new' });
  assert.equal(recon.reconnected, true);

  // setBotDifficulty validates and updates
  assert.ok(rooms.setBotDifficulty(room.code, p0.token, 'impossible').error);
  const diffRes = rooms.setBotDifficulty(room.code, p0.token, 'hard');
  assert.equal(diffRes.difficulty, 'hard');
  assert.equal(room.botDifficulty, 'hard');
  assert.equal(bot.difficulty, 'hard');

  // Guard selectGame & startGame for supportsBot: false
  assert.equal(rooms.selectGame(room.code, p0.token, 'sketch').error, 'This game requires 2 players.');
  assert.equal(rooms.startGame(room.code, p0.token, 'sketch').error, 'This game requires 2 players.');

  // serializeForPlayer exposes bot metadata
  const view = rooms.serializeForPlayer(room, 0, { botThinking: true });
  assert.equal(view.isBotRoom, true);
  assert.equal(view.botDifficulty, 'hard');
  assert.equal(view.botThinking, true);
  assert.equal(view.players[0].isBot, false);
  assert.equal(view.players[1].isBot, true);

  // addBotToRoom converts waiting human room & clears unsupported selected game
  const humanRoomRes = rooms.createRoom({ hostName: 'Priya', preferredGameId: 'sketch', socketId: 's4' });
  const added = rooms.addBotToRoom(humanRoomRes.room.code, humanRoomRes.player.token, { difficulty: 'easy' });
  assert.equal(added.room.isBotRoom, true);
  assert.equal(added.room.botDifficulty, 'easy');
  assert.equal(added.room.selectedGameId, null);
  assert.equal(added.bot.seat, 1);
  assert.equal(added.bot.isBot, true);
  assert.ok(rooms.setBotDifficulty(rooms.createRoom({ hostName: 'X', socketId: 's5' }).room.code, 'bad', 'easy').error);
});

test('Bot room auto-rematch, 2-ply undo, 1-ply undo fallback, leave cleanup, and TTL expiry', () => {
  let now = 1_000_000;
  const registry = new GameRegistry('/nonexistent');
  registry.register(createMockGame('mock'));
  const rooms = new HubRoomManager(registry, { nowFn: () => now });

  const { room, player: p0 } = rooms.createBotRoom({ hostName: 'Hari', preferredGameId: 'mock', socketId: 's0' });
  rooms.startGame(room.code, p0.token, 'mock', { target: 2 });

  // Human moves (0->1), then bot moves (1->2)
  rooms.handleGameAction(room.code, p0.token, 'score');
  assert.equal(room.currentGame.state.turnSeat, 1);
  rooms.handleBotAction(room.code, 'score', {}, 'mock', 1);
  assert.deepEqual(room.currentGame.state.score, [1, 1]);
  assert.equal(room.currentGame.state.turnSeat, 0);

  // 2-ply undo auto-accepts and restores before human's move
  const undoRes = rooms.requestUndo(room.code, p0.token);
  assert.equal(undoRes.autoAccepted, true);
  assert.equal(undoRes.accepted, true);
  assert.deepEqual(room.currentGame.state.score, [0, 0]);
  assert.equal(room.currentGame.state.turnSeat, 0);

  // Play to finish
  rooms.handleGameAction(room.code, p0.token, 'score'); // p0: 1
  rooms.handleBotAction(room.code, 'score', {}, 'mock', 1); // bot: 1
  const fin = rooms.handleGameAction(room.code, p0.token, 'score'); // p0: 2 wins
  assert.equal(fin.finished, true);

  // Single human click triggers instant rematch with swapped starter
  const rematch = rooms.requestRematch(room.code, p0.token);
  assert.equal(rematch.restarted, true);
  assert.equal(rematch.roundNumber, 2);
  assert.equal(rematch.starterSeat, 1); // bot starts round 2

  // Bot moves first; human undoes before moving -> 1-ply fallback
  rooms.handleBotAction(room.code, 'score', {}, 'mock', 2);
  assert.deepEqual(room.currentGame.state.score, [0, 1]);
  const undoFallback = rooms.requestUndo(room.code, p0.token);
  assert.equal(undoFallback.autoAccepted, true);
  assert.deepEqual(room.currentGame.state.score, [0, 0]);
  assert.equal(room.currentGame.state.turnSeat, 1);

  // Leave room deletes bot room immediately
  const leaveRes = rooms.leaveRoom(room.code, p0.token);
  assert.equal(leaveRes.deleted, true);
  assert.equal(rooms.getRoom(room.code), null);

  // Abandoned bot room expires despite bot.connected === true
  const abandoned = rooms.createBotRoom({ hostName: 'Solo', socketId: 's9' });
  rooms.disconnectSocket('s9');
  now += 4 * 60 * 60 * 1000;
  rooms.cleanupExpired();
  assert.equal(rooms.getRoom(abandoned.room.code), null);
});

test('BotRunner enforces fair-play viewState, handles extra turns, and cancels stale timers', async () => {
  const registry = new GameRegistry('/nonexistent');
  registry.register(createMockGame('mock'));
  const botRegistry = new BotRegistry('/nonexistent');

  let seenViewState = null;
  let movesLeft = 2; // First bot move requests keepTurn: true to test chained turn
  botRegistry.register({
    id: 'mock',
    chooseAction({ viewState, seat }) {
      seenViewState = viewState;
      assert.equal(seat, 1);
      // Verify hidden opponent secret was NOT exposed on viewState
      assert.equal(viewState.mySecret, 'beta');
      assert.equal(viewState.secrets, undefined);
      const keepTurn = movesLeft === 2;
      movesLeft -= 1;
      return { action: 'score', payload: { keepTurn }, delayMs: 15 };
    },
  });

  const rooms = new HubRoomManager(registry);
  const events = [];
  const runner = new BotRunner({
    rooms,
    registry,
    botRegistry,
    emitRoomState: (room, eventName, payload) => {
      events.push({ eventName, botThinking: runner.isBotThinking(room.code), score: [...room.currentGame.state.score], payload });
    },
  });

  const { room, player: p0 } = rooms.createBotRoom({ hostName: 'Hari', preferredGameId: 'mock', socketId: 's0' });
  rooms.startGame(room.code, p0.token, 'mock', { target: 5 });

  // Human moves -> triggers bot turn
  rooms.handleGameAction(room.code, p0.token, 'score');
  const scheduled = runner.scheduleIfBotTurn(room);
  assert.equal(scheduled, true);
  assert.equal(runner.isBotThinking(room.code), true);

  await new Promise((r) => setTimeout(r, 80));

  assert.ok(seenViewState);
  assert.equal(runner.isBotThinking(room.code), false);
  // Bot took 2 chained turns!
  assert.deepEqual(room.currentGame.state.score, [1, 2]);
  assert.equal(room.currentGame.state.turnSeat, 0);
  // First emitted bot event should have botThinking: true because second turn was already queued
  assert.equal(events[0].botThinking, true);
  assert.equal(events[1].botThinking, false);

  // Cancel prevents stale timer from firing
  rooms.handleGameAction(room.code, p0.token, 'score'); // turn -> bot
  runner.scheduleIfBotTurn(room);
  assert.equal(runner.isBotThinking(room.code), true);
  runner.cancel(room.code);
  assert.equal(runner.isBotThinking(room.code), false);
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(room.currentGame.state.score, [2, 2]); // bot did not move

  runner.cancelAll();
});

test('socketHandlers wires room:createBot, room:addBot, room:setBotDifficulty, and skips persistFinish', async () => {
  const registry = new GameRegistry('/nonexistent');
  registry.register(createMockGame('mock'));
  registry.register(createMockGame('sketch', { supportsBot: false }));

  const botRegistry = new BotRegistry('/nonexistent');
  botRegistry.register({
    id: 'mock',
    chooseAction() {
      return { action: 'score', payload: {}, delayMs: 10 };
    },
  });

  const recorded = [];
  const mockStore = {
    recordMatch: async (match) => recorded.push(match),
  };

  const rooms = new HubRoomManager(registry);
  const io = createMockIo();
  const mockTokens = new Map([
    ['tok-hari', { uid: 'uid-hari' }],
    ['tok-priya', { uid: 'uid-priya' }],
  ]);
  const { timerInterval, botRunner, destroyRateLimiters } = attachSocketHandlers(io, rooms, mockStore, {
    botRegistry,
    verifyIdToken: async (tok) => mockTokens.get(tok) || null,
  });

  try {
    const s0 = io.connect('s0');

    // room:createBot
    const createCb = await new Promise((resolve) => {
      s0.trigger('room:createBot', { name: 'Hari', avatar: '🦊', idToken: 'tok-hari', gameId: 'mock', difficulty: 'easy', settings: { target: 2 } }, resolve);
    });
    assert.equal(createCb.ok, true);
    assert.equal(createCb.state.isBotRoom, true);
    assert.equal(createCb.state.botDifficulty, 'easy');
    const { code } = createCb.state;
    const token = createCb.token;

    // room:setBotDifficulty
    let diffCb = null;
    s0.trigger('room:setBotDifficulty', { code, token, difficulty: 'hard' }, (res) => {
      diffCb = res;
    });
    assert.equal(diffCb.ok, true);
    assert.equal(rooms.getRoom(code).botDifficulty, 'hard');

    // Start game & play human move -> bot replies
    s0.trigger('game:start', { code, token, gameId: 'mock', settings: { target: 2 } }, () => {});
    s0.trigger('game:action', { code, token, action: 'score', payload: {} }, () => {});
    assert.equal(botRunner.isBotThinking(code), true);

    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(rooms.getRoom(code).currentGame.state.score, [1, 1]);

    // Human undo auto-resolves
    let undoCb = null;
    s0.trigger('game:undoRequest', { code, token }, (res) => {
      undoCb = res;
    });
    assert.equal(undoCb.ok, true);
    assert.equal(undoCb.autoAccepted, true);
    assert.deepEqual(rooms.getRoom(code).currentGame.state.score, [0, 0]);

    // Finish the game and verify persistFinish was SKIPPED
    s0.trigger('game:action', { code, token, action: 'score', payload: {} }, () => {}); // p0:1
    await new Promise((r) => setTimeout(r, 50)); // bot:1
    s0.trigger('game:action', { code, token, action: 'score', payload: {} }, () => {}); // p0:2 wins
    assert.equal(rooms.getRoom(code).status, 'finished');
    assert.equal(recorded.length, 0);

    // Single human rematch restarts immediately
    let rematchCb = null;
    s0.trigger('game:rematch', { code, token }, (res) => {
      rematchCb = res;
    });
    assert.equal(rematchCb.ok, true);
    assert.equal(rematchCb.restarted, true);
    assert.equal(rooms.getRoom(code).status, 'playing');

    // room:addBot converts a normal room
    const s1 = io.connect('s1');
    const normalCreate = await new Promise((resolve) => {
      s1.trigger('room:create', { name: 'Priya', idToken: 'tok-priya' }, resolve);
    });
    const addBotCb = await new Promise((resolve) => {
      s1.trigger('room:addBot', { code: normalCreate.state.code, token: normalCreate.token, difficulty: 'medium' }, resolve);
    });
    assert.equal(addBotCb.ok, true);
    assert.equal(addBotCb.state.isBotRoom, true);
    assert.equal(addBotCb.state.players[1].isBot, true);

    // room:leave deletes bot room and cancels timers
    let leaveCb = null;
    s0.trigger('room:leave', { code, token }, (res) => { leaveCb = res; });
    assert.equal(leaveCb.ok, true);
    assert.equal(leaveCb.deleted, true);
    assert.equal(botRunner.isBotThinking(code), false);
  } finally {
    botRunner.cancelAll();
    destroyRateLimiters();
    clearInterval(timerInterval);
  }
});

test('Missing bot plugin guard rejects botless games and keeps isBotThinking false', () => {
  const registry = new GameRegistry('/nonexistent');
  registry.register(createMockGame('hasbot'));
  registry.register(createMockGame('nobot')); // supportsBot is undefined (not false), but no bot plugin!
  registry.register(createMockGame('sketch', { supportsBot: false }));

  const botRegistry = new BotRegistry('/nonexistent');
  botRegistry.register({
    id: 'hasbot',
    chooseAction: () => ({ action: 'score', payload: {}, delayMs: 25 }),
  });

  const rooms = new HubRoomManager(registry, { botRegistry });

  // createBotRoom distinguishes 2P-only vs missing bot plugin
  assert.equal(
    rooms.createBotRoom({ hostName: 'A', preferredGameId: 'sketch', socketId: 's0' }).error,
    'This game requires 2 players.'
  );
  assert.equal(
    rooms.createBotRoom({ hostName: 'A', preferredGameId: 'nobot', socketId: 's0' }).error,
    'Bot opponent coming soon for this game.'
  );

  // Valid bot room still rejects selecting/starting botless game
  const { room, player } = rooms.createBotRoom({ hostName: 'A', preferredGameId: 'hasbot', socketId: 's0' });
  assert.equal(
    rooms.selectGame(room.code, player.token, 'nobot').error,
    'Bot opponent coming soon for this game.'
  );
  assert.equal(
    rooms.startGame(room.code, player.token, 'nobot').error,
    'Bot opponent coming soon for this game.'
  );

  // addBotToRoom clears pre-selected botless game
  const waiting = rooms.createRoom({ hostName: 'B', preferredGameId: 'nobot', socketId: 's1' });
  const converted = rooms.addBotToRoom(waiting.room.code, waiting.player.token);
  assert.equal(converted.room.isBotRoom, true);
  assert.equal(converted.room.selectedGameId, null);

  // BotRunner: if a botless game is somehow active, scheduleIfBotTurn returns false and isBotThinking stays false
  const runner = new BotRunner({ rooms, registry, botRegistry });
  const unguardedRooms = new HubRoomManager(registry);
  const { room: rawRoom, player: rawP0 } = unguardedRooms.createBotRoom({
    hostName: 'C',
    preferredGameId: 'nobot',
    socketId: 's2',
  });
  unguardedRooms.startGame(rawRoom.code, rawP0.token, 'nobot');
  unguardedRooms.handleGameAction(rawRoom.code, rawP0.token, 'score'); // turn -> bot seat 1
  const scheduled = runner.scheduleIfBotTurn(rawRoom);
  assert.equal(scheduled, false);
  assert.equal(runner.isBotThinking(rawRoom.code), false);
  runner.cancelAll();
});

test('multi-room isolation: memory bot cache, BotRunner.cleanupRoom, and cleanupExpired', () => {
  const memoryBot = require('../server/bots/memory');
  memoryBot.resetMemory();

  // Room A sees 🍎 at index 0 & 1; Room B sees 🍕 at index 0 & 1 on identical grid/deck/round
  const baseView = (cards, flippedIndices) => ({
    status: 'playing',
    turnSeat: 1,
    gridSize: '4x4',
    deck: 'cozy',
    roundNumber: 1,
    turnCount: 2,
    matchedPairs: 0,
    flippedIndices,
    cards,
    lastPair: null,
  });

  const makeCards = (revealedMap) =>
    Array.from({ length: 16 }, (_, i) => ({
      matchedBy: null,
      symbol: revealedMap[i] ?? null,
    }));

  // Teach Room A about index 0=🍎 and index 1=🍎 (via separate reveals)
  memoryBot.chooseAction({
    viewState: baseView(makeCards({ 0: '🍎' }), [0]),
    seat: 1,
    roomCode: 'ROOM_A',
    difficulty: 'hard',
    rng: () => 0.1,
  });
  memoryBot.chooseAction({
    viewState: {
      ...baseView(makeCards({ 2: '🍌' }), [2]),
      turnCount: 3,
      lastPair: { indices: [0, 1], symbols: ['🍎', '🍎'], matched: false },
    },
    seat: 1,
    roomCode: 'ROOM_A',
    difficulty: 'hard',
    rng: () => 0.1,
  });

  // Teach Room B something completely different at index 0 (should NOT clobber Room A)
  memoryBot.chooseAction({
    viewState: baseView(makeCards({ 0: '🍕' }), [0]),
    seat: 1,
    roomCode: 'ROOM_B',
    difficulty: 'hard',
    rng: () => 0.1,
  });

  // Room A still remembers index 0 & 1 are 🍎 and picks one of them on flip 1!
  const moveA = memoryBot.chooseAction({
    viewState: { ...baseView(makeCards({}), []), turnCount: 4 },
    seat: 1,
    roomCode: 'ROOM_A',
    difficulty: 'hard',
    rng: () => 0.9,
  });
  assert.ok(moveA && (moveA.payload.index === 0 || moveA.payload.index === 1));

  // cleanupRoom removes generations, timers, and calls plugin.clearRoom(roomCode)
  const cleared = [];
  const fakeBotReg = new BotRegistry('/nonexistent');
  fakeBotReg.register({
    id: 'memory',
    chooseAction: memoryBot.chooseAction,
    clearRoom: (code) => {
      cleared.push(code);
      memoryBot.clearRoom(code);
    },
  });

  const registry = new GameRegistry('/nonexistent');
  let now = 1000;
  const rooms = new HubRoomManager(registry, { nowFn: () => now });
  const runner = new BotRunner({ rooms, registry, botRegistry: fakeBotReg });
  runner.cancel('ROOM_A');
  assert.equal(runner.generations.has('ROOM_A'), true);
  runner.cleanupRoom('ROOM_A');
  assert.equal(runner.generations.has('ROOM_A'), false);
  assert.equal(runner.timers.has('ROOM_A'), false);
  assert.deepEqual(cleared, ['ROOM_A']);

  // cleanupExpired returns deleted room codes and cleans socketToRoom
  const { room } = rooms.createRoom({ hostName: 'X', socketId: 'sock-exp' });
  rooms.disconnectSocket('sock-exp');
  rooms.socketToRoom.set('sock-stale', { code: room.code, seat: 0 });
  now += 4 * 60 * 60 * 1000; // > 3h TTL
  const deleted = rooms.cleanupExpired();
  assert.deepEqual(deleted, [room.code]);
  assert.equal(rooms.socketToRoom.has('sock-stale'), false);
  memoryBot.resetMemory();
});

