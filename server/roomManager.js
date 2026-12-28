'use strict';

const crypto = require('crypto');
const { normalizeCoupleKey } = require('./store');

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;
const ROOM_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours inactivity
const DEFAULT_MAX_ROOMS = 500;
const MAX_CHAT_MESSAGES = 60;
const TIMER_OPTIONS = [0, 15, 30, 60];
const BOT_DIFFICULTIES = ['easy', 'medium', 'hard'];
const DEFAULT_BOT_DIFFICULTY = 'medium';
const BOT_NAME = 'Iddaram Bot';
const BOT_AVATAR = '🤖';

function resolveMaxRooms(optionVal) {
  const raw = optionVal !== undefined ? optionVal : process.env.MAX_ROOMS;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_ROOMS;
}

const DEFAULT_AVATARS = ['🦊', '🐻', '🐼', '🐰', '🐱', '🐶', '🐨', '🦋', '🌸', '🍓', '☕', '🌙', '⭐', '🔥', '🎮', '💖'];

function normalizeDifficulty(difficulty, fallback = DEFAULT_BOT_DIFFICULTY) {
  if (typeof difficulty !== 'string') return fallback;
  const cleaned = difficulty.toLowerCase().trim();
  return BOT_DIFFICULTIES.includes(cleaned) ? cleaned : fallback;
}

function sanitizeName(name, fallback = '') {
  if (typeof name !== 'string') return fallback;
  const cleaned = name.replace(/\s+/g, ' ').trim().slice(0, 20);
  return cleaned || fallback;
}

function sanitizeAvatar(avatar, fallback = '🦊') {
  if (typeof avatar !== 'string') return fallback;
  const trimmed = avatar.trim().slice(0, 8);
  return trimmed || fallback;
}

function sanitizeStake(stake) {
  if (typeof stake !== 'string') return '';
  return stake.replace(/\s+/g, ' ').trim().slice(0, 80);
}

function sanitizeUid(uid) {
  if (typeof uid !== 'string') return null;
  const trimmed = uid.trim().slice(0, 128);
  return trimmed || null;
}

function normalizeRoomCode(code) {
  if (typeof code !== 'string') return '';
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, ROOM_CODE_LENGTH);
}

function generateRoomCode(existingCodes) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const bytes = crypto.randomBytes(ROOM_CODE_LENGTH);
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
      code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
    }
    if (!existingCodes || !existingCodes.has(code)) {
      return code;
    }
  }
  return crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, ROOM_CODE_LENGTH);
}

function generateToken() {
  return crypto.randomBytes(16).toString('hex');
}

function cloneState(obj) {
  return obj === undefined ? undefined : JSON.parse(JSON.stringify(obj));
}

class HubRoomManager {
  constructor(registry, options = {}) {
    this.registry = registry;
    this.botRegistry = options.botRegistry || null;
    this.hasBotFn = typeof options.hasBotFn === 'function'
      ? options.hasBotFn
      : (this.botRegistry ? (id) => this.botRegistry.has(id) : null);
    this.rooms = new Map();
    this.socketToRoom = new Map(); // socketId -> { code, seat }
    this.nowFn = options.nowFn || (() => Date.now());
    this.maxRooms = resolveMaxRooms(options.maxRooms);
  }

  _checkBotSupport(gameId) {
    const plugin = this.registry.get(gameId);
    if (!plugin) return { error: 'Unknown game selected.' };
    if (plugin.meta?.supportsBot === false) {
      return { error: 'This game requires 2 players.' };
    }
    if (this.hasBotFn && !this.hasBotFn(gameId)) {
      return { error: 'Bot opponent coming soon for this game.' };
    }
    return null;
  }

  _touch(room) {
    room.updatedAt = this.nowFn();
  }

  getRoom(code) {
    return this.rooms.get(normalizeRoomCode(code)) || null;
  }

  findBySocket(socketId) {
    const ref = this.socketToRoom.get(socketId);
    if (!ref) return null;
    const room = this.rooms.get(ref.code);
    if (!room) {
      this.socketToRoom.delete(socketId);
      return null;
    }
    const player = room.players[ref.seat];
    if (!player) return null;
    return { room, player };
  }

  createRoom({ hostName, hostAvatar, hostUid, coupleKey, socketId, preferredGameId, turnTimerSec } = {}) {
    if (this.rooms.size >= this.maxRooms) {
      this.cleanupExpired();
      if (this.rooms.size >= this.maxRooms) {
        return { error: 'Server is full right now. Please try again in a moment.' };
      }
    }
    const code = generateRoomCode(this.rooms);
    const now = this.nowFn();
    const player = {
      seat: 0,
      name: sanitizeName(hostName, 'Player 1'),
      avatar: sanitizeAvatar(hostAvatar, '🦊'),
      uid: sanitizeUid(hostUid),
      token: generateToken(),
      socketId: socketId || null,
      connected: Boolean(socketId),
      rematchReady: false,
      joinedAt: now,
    };

    const validGame = preferredGameId && this.registry.has(preferredGameId) ? preferredGameId : null;
    const initialTimer = TIMER_OPTIONS.includes(Number(turnTimerSec)) ? Number(turnTimerSec) : 0;

    const room = {
      code,
      coupleKey: normalizeCoupleKey(coupleKey || ''),
      status: 'lobby', // 'lobby' | 'playing' | 'finished'
      isBotRoom: false,
      isFreeTrial: false,
      botDifficulty: null,
      players: [player],
      selectedGameId: validGame,
      gameSettings: validGame ? this._normalizeSettings(validGame, {}) : {},
      turnTimerSec: initialTimer,
      turnDeadline: null,
      turnStarterSeat: 0,
      currentGame: null, // { id, state, previousState, previousHumanState, startedAt, roundNumber, result }
      score: { wins: [0, 0], ties: 0, streakSeat: null, streakCount: 0, gamesPlayed: 0 },
      playlist: null, // { active, totalGames, games: [gameId], currentIndex, wins: [0,0], ties: 0 }
      pendingUndo: null, // { fromSeat }
      vote: null, // { [seat]: gameId }
      chat: [],
      createdAt: now,
      updatedAt: now,
    };

    this.rooms.set(code, room);
    if (socketId) {
      this.socketToRoom.set(socketId, { code, seat: 0 });
    }
    return { room, player };
  }

  _makeBotPlayer(difficulty) {
    return {
      seat: 1,
      name: BOT_NAME,
      avatar: BOT_AVATAR,
      uid: null,
      isBot: true,
      difficulty: normalizeDifficulty(difficulty),
      token: generateToken(),
      socketId: null,
      connected: true,
      rematchReady: false,
      joinedAt: this.nowFn(),
    };
  }

  createBotRoom({
    hostName,
    hostAvatar,
    hostUid,
    coupleKey,
    preferredGameId,
    settings,
    difficulty,
    turnTimerSec,
    isFreeTrial = false,
    socketId,
  } = {}) {
    const validGame = preferredGameId && this.registry.has(preferredGameId) ? preferredGameId : null;
    if (validGame) {
      const botErr = this._checkBotSupport(validGame);
      if (botErr) return botErr;
    }

    const diff = normalizeDifficulty(difficulty);
    const initialTimer = turnTimerSec !== undefined && TIMER_OPTIONS.includes(Number(turnTimerSec))
      ? Number(turnTimerSec)
      : 0;

    const created = this.createRoom({
      hostName,
      hostAvatar,
      hostUid,
      coupleKey,
      preferredGameId: validGame,
      turnTimerSec: initialTimer,
      socketId,
    });
    if (created.error) return created;
    const { room, player } = created;

    room.isBotRoom = true;
    room.isFreeTrial = Boolean(isFreeTrial);
    room.botDifficulty = diff;
    if (validGame && settings && typeof settings === 'object') {
      room.gameSettings = this._normalizeSettings(validGame, settings);
    }

    const bot = this._makeBotPlayer(diff);
    room.players.push(bot);
    this._touch(room);
    return { room, player, bot };
  }

  addBotToRoom(code, token, { difficulty } = {}) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room } = auth;
    if (room.isBotRoom) {
      return { room, bot: room.players.find((p) => p.isBot) || null };
    }
    if (room.players.length >= 2) {
      return { error: 'This room already has two players.' };
    }

    const diff = normalizeDifficulty(difficulty);
    if (room.selectedGameId) {
      const botErr = this._checkBotSupport(room.selectedGameId);
      if (botErr) {
        room.selectedGameId = null;
        room.gameSettings = {};
      }
    }

    room.isBotRoom = true;
    room.botDifficulty = diff;
    const bot = this._makeBotPlayer(diff);
    room.players.push(bot);
    this._touch(room);
    return { room, bot };
  }

  setBotDifficulty(code, token, difficulty) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room } = auth;
    if (!room.isBotRoom) {
      return { error: 'This is not a bot room.' };
    }
    if (typeof difficulty !== 'string' || !BOT_DIFFICULTIES.includes(difficulty.toLowerCase().trim())) {
      return { error: 'Invalid bot difficulty. Choose easy, medium, or hard.' };
    }
    const normalized = difficulty.toLowerCase().trim();
    room.botDifficulty = normalized;
    const bot = room.players.find((p) => p.isBot);
    if (bot) bot.difficulty = normalized;
    this._touch(room);
    return { room, difficulty: normalized };
  }

  joinRoom({ code, name, avatar, uid, clearUid = false, token, socketId } = {}) {
    const normalized = normalizeRoomCode(code);
    const room = this.rooms.get(normalized);
    if (!room) return { error: 'Room not found. Double-check the code or link.' };

    // 1. Reconnect by token
    if (token) {
      const existing = room.players.find((p) => p.token === token);
      if (existing) {
        const wasConnected = existing.connected && existing.socketId === socketId;
        if (existing.socketId && existing.socketId !== socketId) {
          this.socketToRoom.delete(existing.socketId);
        }
        existing.socketId = socketId || null;
        existing.connected = Boolean(socketId);
        if (name) existing.name = sanitizeName(name, existing.name);
        if (avatar) existing.avatar = sanitizeAvatar(avatar, existing.avatar);
        const cleanedUid = sanitizeUid(uid);
        if (clearUid) {
          existing.uid = null;
        } else if (cleanedUid) {
          existing.uid = cleanedUid;
        }
        if (socketId) {
          this.socketToRoom.set(socketId, { code: room.code, seat: existing.seat });
        }
        this._touch(room);
        return { room, player: existing, reconnected: !wasConnected, joinedNow: false, silentSync: wasConnected };
      }
    }

    // 2. Block second human from joining a bot room
    if (room.isBotRoom) {
      return { error: 'This is a private game against Iddaram Bot.' };
    }

    // 3. Room full
    if (room.players.length >= 2) {
      return { error: 'This room already has two players.' };
    }

    // 4. Join as Player 2
    const player = {
      seat: 1,
      name: sanitizeName(name, 'Player 2'),
      avatar: sanitizeAvatar(avatar, '🐰'),
      uid: sanitizeUid(uid),
      token: generateToken(),
      socketId: socketId || null,
      connected: Boolean(socketId),
      rematchReady: false,
      joinedAt: this.nowFn(),
    };
    room.players.push(player);
    if (socketId) {
      this.socketToRoom.set(socketId, { code: room.code, seat: 1 });
    }
    this._touch(room);
    return { room, player, reconnected: false, joinedNow: true };
  }

  _auth(code, token) {
    const room = this.getRoom(code);
    if (!room) return { error: 'Room not found.' };
    const player = room.players.find((p) => p.token === token);
    if (!player) return { error: 'Not authorized for this room.' };
    return { room, player };
  }

  _normalizeSettings(gameId, raw) {
    const plugin = this.registry.get(gameId);
    if (!plugin) return {};
    if (typeof plugin.validateSettings === 'function') {
      return plugin.validateSettings(raw);
    }
    return { ...(plugin.defaultSettings || {}), ...(raw && typeof raw === 'object' ? raw : {}) };
  }

  updateProfile(code, token, { name, avatar, coupleKey } = {}) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room, player } = auth;
    if (name !== undefined) player.name = sanitizeName(name, player.name);
    if (avatar !== undefined) player.avatar = sanitizeAvatar(avatar, player.avatar);
    if (coupleKey !== undefined && player.seat === 0) {
      room.coupleKey = normalizeCoupleKey(coupleKey);
    }
    this._touch(room);
    return { room, player };
  }

  updateHubOptions(code, token, { turnTimerSec, coupleKey } = {}) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room } = auth;
    if (turnTimerSec !== undefined) {
      const n = Number(turnTimerSec);
      room.turnTimerSec = TIMER_OPTIONS.includes(n) ? n : 0;
      this._refreshDeadline(room);
    }
    if (coupleKey !== undefined) {
      room.coupleKey = normalizeCoupleKey(coupleKey);
    }
    this._touch(room);
    return { room };
  }

  selectGame(code, token, gameId, settings) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room } = auth;
    const plugin = this.registry.get(gameId);
    if (!plugin) {
      return { error: 'Unknown game selected.' };
    }
    if (room.isBotRoom) {
      const botErr = this._checkBotSupport(gameId);
      if (botErr) return botErr;
    }
    room.selectedGameId = gameId;
    room.gameSettings = this._normalizeSettings(gameId, settings || {});
    room.vote = null;
    this._touch(room);
    return { room };
  }

  updateGameSettings(code, token, gameId, settings) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room } = auth;
    const targetId = gameId || room.selectedGameId || room.currentGame?.id;
    if (!targetId || !this.registry.has(targetId)) {
      return { error: 'No game selected.' };
    }
    room.selectedGameId = targetId;
    room.gameSettings = this._normalizeSettings(targetId, settings);
    this._touch(room);
    return { room };
  }

  startGame(code, token, gameId, settings) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room } = auth;
    if (room.players.length < 2) {
      return { error: 'Wait for your partner to join first!' };
    }
    const targetId = gameId || room.selectedGameId;
    const plugin = this.registry.get(targetId);
    if (!plugin) {
      return { error: 'Please pick a game first.' };
    }
    if (room.isBotRoom) {
      const botErr = this._checkBotSupport(targetId);
      if (botErr) return botErr;
    }

    const normalizedSettings = settings
      ? this._normalizeSettings(targetId, settings)
      : room.selectedGameId === targetId
        ? this._normalizeSettings(targetId, room.gameSettings)
        : this._normalizeSettings(targetId, {});

    room.selectedGameId = targetId;
    room.gameSettings = normalizedSettings;

    const roundNumber = room.currentGame && room.currentGame.id === targetId
      ? (room.currentGame.roundNumber || 1) + 1
      : 1;

    const starterSeat = roundNumber === 1
      ? room.turnStarterSeat % 2
      : (room.currentGame.starterSeat === 0 ? 1 : 0);

    room.turnStarterSeat = starterSeat;

    const state = plugin.initState({
      settings: normalizedSettings,
      players: room.players.map((p) => ({ seat: p.seat, name: p.name, avatar: p.avatar })),
      starterSeat,
      roundNumber,
    });

    room.currentGame = {
      id: targetId,
      state,
      previousState: null,
      previousHumanState: null,
      starterSeat,
      roundNumber,
      startedAt: this.nowFn(),
      result: null,
    };
    room.players.forEach((p) => { p.rematchReady = false; });
    room.pendingUndo = null;
    room.status = 'playing';
    this._refreshDeadline(room);
    this._touch(room);

    return { room, gameId: targetId, roundNumber, starterSeat };
  }

  _refreshDeadline(room) {
    const plugin = room.currentGame ? this.registry.get(room.currentGame.id) : null;
    const gameSupportsTimer = plugin?.meta?.supportsTimer !== false;
    if (
      room.status === 'playing' &&
      room.turnTimerSec > 0 &&
      gameSupportsTimer &&
      room.currentGame &&
      room.currentGame.state &&
      (room.currentGame.state.turnSeat === 0 || room.currentGame.state.turnSeat === 1)
    ) {
      room.turnDeadline = this.nowFn() + room.turnTimerSec * 1000;
    } else {
      room.turnDeadline = null;
    }
  }

  _applyFinish(room, result) {
    room.status = 'finished';
    room.turnDeadline = null;
    room.pendingUndo = null;
    const durationSec = room.currentGame
      ? Math.max(0, Math.round((this.nowFn() - room.currentGame.startedAt) / 1000))
      : 0;

    const normalized = {
      winnerSeat: result.winnerSeat === 0 || result.winnerSeat === 1 ? result.winnerSeat : null,
      isTie: Boolean(result.isTie || (result.winnerSeat !== 0 && result.winnerSeat !== 1)),
      summary: String(result.summary || ''),
      finishReason: result.finishReason || '',
      durationSec,
    };

    room.currentGame.result = normalized;
    room.score.gamesPlayed += 1;

    if (normalized.isTie) {
      room.score.ties += 1;
      room.score.streakSeat = null;
      room.score.streakCount = 0;
    } else {
      room.score.wins[normalized.winnerSeat] += 1;
      if (room.score.streakSeat === normalized.winnerSeat) {
        room.score.streakCount += 1;
      } else {
        room.score.streakSeat = normalized.winnerSeat;
        room.score.streakCount = 1;
      }
    }

    if (room.playlist && room.playlist.active) {
      if (normalized.isTie) {
        room.playlist.ties += 1;
      } else {
        room.playlist.wins[normalized.winnerSeat] += 1;
      }
      if (room.playlist.currentIndex + 1 >= room.playlist.totalGames) {
        room.playlist.completed = true;
      }
    }

    return normalized;
  }

  handleGameAction(code, token, action, payload) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room, player } = auth;
    if (room.status !== 'playing' || !room.currentGame) {
      return { error: 'No active game right now.' };
    }
    const plugin = this.registry.get(room.currentGame.id);
    if (!plugin) return { error: 'Game plugin missing.' };

    const snapshotBefore = plugin.meta.supportsUndo ? cloneState(room.currentGame.state) : null;
    const res = plugin.handleAction({
      state: room.currentGame.state,
      seat: player.seat,
      action,
      payload: payload || {},
      players: room.players.map((p) => ({ seat: p.seat, name: p.name, avatar: p.avatar })),
      settings: room.gameSettings,
    });

    if (!res || res.error) {
      return { error: res?.error || 'Invalid move.' };
    }

    if (plugin.meta.supportsUndo && res.undoable !== false) {
      room.currentGame.previousState = snapshotBefore;
      if (room.isBotRoom && !player.isBot) {
        room.currentGame.previousHumanState = snapshotBefore;
      }
    }
    room.currentGame.state = res.state;
    room.pendingUndo = null;

    let finishedResult = null;
    if (res.finished || res.state?.status === 'finished') {
      finishedResult = this._applyFinish(room, res.result || {
        winnerSeat: res.state?.winnerSeat ?? null,
        isTie: Boolean(res.state?.isTie),
        summary: res.state?.summary || '',
        finishReason: res.state?.finishReason || '',
      });
    } else {
      this._refreshDeadline(room);
    }

    this._touch(room);
    return {
      room,
      gameId: room.currentGame.id,
      event: res.event || null,
      finished: Boolean(finishedResult),
      result: finishedResult,
    };
  }

  handleBotAction(roomCode, action, payload, expectedGameId, expectedRoundNumber) {
    const room = this.getRoom(roomCode);
    if (!room || !room.isBotRoom || room.status !== 'playing' || !room.currentGame) {
      return { stale: true };
    }
    if (expectedGameId && room.currentGame.id !== expectedGameId) {
      return { stale: true };
    }
    if (expectedRoundNumber !== undefined && room.currentGame.roundNumber !== expectedRoundNumber) {
      return { stale: true };
    }
    const bot = room.players.find((p) => p.isBot);
    if (!bot) return { error: 'Bot player missing.' };
    return this.handleGameAction(room.code, bot.token, action, payload);
  }

  handleTimeout(room) {
    if (room.status !== 'playing' || !room.currentGame) return null;
    const plugin = this.registry.get(room.currentGame.id);
    if (!plugin) return null;
    const turnSeat = room.currentGame.state?.turnSeat;
    if (turnSeat !== 0 && turnSeat !== 1) return null;

    if (typeof plugin.handleTimeout === 'function') {
      const res = plugin.handleTimeout({
        state: room.currentGame.state,
        seat: turnSeat,
        players: room.players.map((p) => ({ seat: p.seat, name: p.name, avatar: p.avatar })),
        settings: room.gameSettings,
      });
      if (res && !res.error) {
        room.currentGame.state = res.state;
        let finishedResult = null;
        if (res.finished || res.state?.status === 'finished') {
          finishedResult = this._applyFinish(room, res.result || {
            winnerSeat: res.state?.winnerSeat ?? null,
            isTie: Boolean(res.state?.isTie),
            summary: res.state?.summary || 'Time ran out!',
            finishReason: 'timeout',
          });
        } else {
          this._refreshDeadline(room);
        }
        this._touch(room);
        return { room, finished: Boolean(finishedResult), result: finishedResult, event: res.event || { type: 'timeout', seat: turnSeat } };
      }
    }

    // Default timeout: partner wins the round (gentle forfeit)
    const winnerSeat = turnSeat === 0 ? 1 : 0;
    const winnerName = room.players[winnerSeat]?.name || 'Partner';
    const timeoutSummary = `${winnerName} wins on time!`;
    room.currentGame.state.status = 'finished';
    room.currentGame.state.turnSeat = null;
    room.currentGame.state.winnerSeat = winnerSeat;
    room.currentGame.state.isTie = false;
    room.currentGame.state.summary = timeoutSummary;
    room.currentGame.state.finishReason = 'timeout';
    const finishedResult = this._applyFinish(room, {
      winnerSeat,
      isTie: false,
      summary: timeoutSummary,
      finishReason: 'timeout',
    });
    this._touch(room);
    return { room, finished: true, result: finishedResult, event: { type: 'timeout', seat: turnSeat } };
  }

  requestUndo(code, token) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room, player } = auth;
    if (room.status !== 'playing' || !room.currentGame) return { error: 'No active game.' };
    const plugin = this.registry.get(room.currentGame.id);
    if (!plugin?.meta?.supportsUndo) return { error: 'Undo is not available in this game.' };

    if (room.isBotRoom) {
      const rollbackState = room.currentGame.previousHumanState || room.currentGame.previousState;
      if (!rollbackState) return { error: 'Nothing to undo yet.' };
      room.currentGame.state = typeof plugin?.applyUndo === 'function'
        ? plugin.applyUndo({ state: room.currentGame.state, previousState: rollbackState })
        : rollbackState;
      room.currentGame.previousState = null;
      room.currentGame.previousHumanState = null;
      room.pendingUndo = null;
      this._refreshDeadline(room);
      this._touch(room);
      return { room, fromSeat: player.seat, autoAccepted: true, accepted: true };
    }

    if (!room.currentGame.previousState) return { error: 'Nothing to undo yet.' };
    room.pendingUndo = { fromSeat: player.seat };
    this._touch(room);
    return { room, fromSeat: player.seat };
  }

  respondUndo(code, token, accept) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room, player } = auth;
    if (!room.pendingUndo) return { error: 'No undo request pending.' };
    if (room.pendingUndo.fromSeat === player.seat) {
      return { error: 'Wait for your partner to respond.' };
    }
    const accepted = Boolean(accept);
    if (accepted && room.currentGame && room.currentGame.previousState) {
      const plugin = this.registry.get(room.currentGame.id);
      room.currentGame.state = typeof plugin?.applyUndo === 'function'
        ? plugin.applyUndo({ state: room.currentGame.state, previousState: room.currentGame.previousState })
        : room.currentGame.previousState;
      room.currentGame.previousState = null;
      this._refreshDeadline(room);
    }
    room.pendingUndo = null;
    this._touch(room);
    return { room, accepted };
  }

  requestRematch(code, token) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room, player } = auth;
    if (room.status !== 'finished' || !room.currentGame) {
      return { error: 'Game is not finished yet.' };
    }
    player.rematchReady = true;
    if (room.isBotRoom) {
      const bot = room.players.find((p) => p.isBot);
      if (bot) bot.rematchReady = true;
    }
    const bothReady = room.players.length === 2 && room.players.every((p) => p.rematchReady);
    if (bothReady) {
      const started = this.startGame(code, token, room.currentGame.id, room.gameSettings);
      return { ...started, restarted: true };
    }
    this._touch(room);
    return { room, restarted: false };
  }

  returnToLobby(code, token) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room } = auth;
    room.status = 'lobby';
    room.turnDeadline = null;
    room.pendingUndo = null;
    room.players.forEach((p) => { p.rematchReady = false; });
    this._touch(room);
    return { room };
  }

  startPlaylist(code, token, gameIds, stake = '') {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room } = auth;
    if (room.players.length < 2) return { error: 'Wait for your partner to join first!' };
    const valid = (Array.isArray(gameIds) ? gameIds : [])
      .filter((id) => this.registry.has(id))
      .slice(0, 7);
    if (valid.length < 2) return { error: 'Pick at least 2 games for a playlist.' };

    room.playlist = {
      active: true,
      completed: false,
      totalGames: valid.length,
      games: valid,
      currentIndex: 0,
      wins: [0, 0],
      ties: 0,
      stake: sanitizeStake(stake),
    };
    const started = this.startGame(code, token, valid[0]);
    return started;
  }

  nextPlaylistGame(code, token) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room } = auth;
    if (!room.playlist || !room.playlist.active) return { error: 'No active playlist.' };
    if (room.playlist.completed) {
      room.playlist = null;
      room.status = 'lobby';
      this._touch(room);
      return { room, ended: true };
    }
    room.playlist.currentIndex += 1;
    const nextGameId = room.playlist.games[room.playlist.currentIndex];
    if (!nextGameId) {
      room.playlist = null;
      room.status = 'lobby';
      return { room, ended: true };
    }
    return this.startGame(code, token, nextGameId);
  }

  endPlaylist(code, token) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    auth.room.playlist = null;
    this._touch(auth.room);
    return { room: auth.room };
  }

  addChatMessage(code, token, text) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room, player } = auth;
    const cleaned = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 220) : '';
    if (!cleaned) return { error: 'Empty message.' };

    const msg = {
      id: crypto.randomBytes(6).toString('hex'),
      seat: player.seat,
      name: player.name,
      avatar: player.avatar,
      text: cleaned,
      ts: this.nowFn(),
    };
    room.chat.push(msg);
    if (room.chat.length > MAX_CHAT_MESSAGES) {
      room.chat.splice(0, room.chat.length - MAX_CHAT_MESSAGES);
    }
    this._touch(room);
    return { room, message: msg };
  }

  disconnectSocket(socketId) {
    const ref = this.socketToRoom.get(socketId);
    if (!ref) return null;
    this.socketToRoom.delete(socketId);
    const room = this.rooms.get(ref.code);
    if (!room) return null;
    const player = room.players.find((p) => p.seat === ref.seat);
    if (!player || player.socketId !== socketId) return null;
    player.connected = false;
    player.socketId = null;
    this._touch(room);
    return { room, player };
  }

  leaveRoom(code, token) {
    const auth = this._auth(code, token);
    if (auth.error) return auth;
    const { room, player } = auth;
    const leftName = player.name;
    const leftAvatar = player.avatar;
    const leftSocketId = player.socketId;

    if (leftSocketId) {
      this.socketToRoom.delete(leftSocketId);
    }

    // Remove departing player
    room.players = room.players.filter((p) => p.token !== token);

    // If room is now empty, or only a bot remains, delete it immediately
    if (room.players.length === 0 || (room.isBotRoom && room.players.every((p) => p.isBot))) {
      this.rooms.delete(room.code);
      return { deleted: true, code: room.code, leftName, leftAvatar, leftSocketId };
    }

    // Promote remaining player cleanly to seat 0 and reset room back to waiting lobby
    const remaining = room.players[0];
    remaining.seat = 0;
    remaining.rematchReady = false;
    if (remaining.socketId) {
      this.socketToRoom.set(remaining.socketId, { code: room.code, seat: 0 });
    }

    room.status = 'lobby';
    room.currentGame = null;
    room.turnDeadline = null;
    room.pendingUndo = null;
    room.vote = null;
    room.playlist = null;
    room.turnStarterSeat = 0;
    room.score = { wins: [0, 0], ties: 0, streakSeat: null, streakCount: 0, gamesPlayed: 0 };
    this._touch(room);

    return { deleted: false, room, code: room.code, leftName, leftAvatar, leftSocketId };
  }

  serializeForPlayer(room, seat, options = {}) {
    const plugin = room.currentGame ? this.registry.get(room.currentGame.id) : null;
    const playersPublic = room.players.map((p) => ({
      seat: p.seat,
      name: p.name,
      avatar: p.avatar,
      uid: p.uid || null,
      isBot: Boolean(p.isBot),
      connected: p.connected,
      rematchReady: p.rematchReady,
    }));

    return {
      code: room.code,
      coupleKey: room.coupleKey,
      status: room.status,
      mySeat: seat,
      isBotRoom: Boolean(room.isBotRoom),
      isFreeTrial: Boolean(room.isFreeTrial),
      botDifficulty: room.isBotRoom ? (room.botDifficulty || DEFAULT_BOT_DIFFICULTY) : null,
      botThinking: Boolean(options.botThinking),
      players: playersPublic,
      selectedGameId: room.selectedGameId,
      gameSettings: room.gameSettings,
      turnTimerSec: room.turnTimerSec,
      turnDeadline: room.turnDeadline,
      turnRemainingMs: room.turnDeadline ? Math.max(0, room.turnDeadline - this.nowFn()) : null,
      score: room.score,
      playlist: room.playlist,
      pendingUndo: room.pendingUndo,
      chat: room.chat.slice(-30),
      game: room.currentGame && plugin
        ? {
            id: room.currentGame.id,
            meta: { ...plugin.meta, id: plugin.id },
            roundNumber: room.currentGame.roundNumber,
            starterSeat: room.currentGame.starterSeat,
            result: room.currentGame.result,
            state: plugin.serializeForPlayer(room.currentGame.state, seat, playersPublic, room.gameSettings),
          }
        : null,
    };
  }

  cleanupExpired() {
    const now = this.nowFn();
    const deletedCodes = [];
    for (const [code, room] of this.rooms.entries()) {
      const anyHumanConnected = room.players.some((p) => p.connected && !p.isBot);
      if (!anyHumanConnected && now - room.updatedAt > ROOM_TTL_MS) {
        this.rooms.delete(code);
        deletedCodes.push(code);
      }
    }
    if (deletedCodes.length) {
      const deletedSet = new Set(deletedCodes);
      for (const [socketId, ref] of this.socketToRoom.entries()) {
        if (deletedSet.has(ref.code)) {
          this.socketToRoom.delete(socketId);
        }
      }
    }
    return deletedCodes;
  }

  checkTimeouts() {
    const now = this.nowFn();
    const expired = [];
    for (const room of this.rooms.values()) {
      if (room.status === 'playing' && room.turnDeadline && now >= room.turnDeadline) {
        const res = this.handleTimeout(room);
        if (res) expired.push(res);
      }
    }
    return expired;
  }
}

module.exports = {
  HubRoomManager,
  normalizeRoomCode,
  normalizeDifficulty,
  sanitizeName,
  sanitizeStake,
  sanitizeUid,
  DEFAULT_AVATARS,
  DEFAULT_MAX_ROOMS,
  TIMER_OPTIONS,
  BOT_DIFFICULTIES,
  DEFAULT_BOT_DIFFICULTY,
  BOT_NAME,
  BOT_AVATAR,
};
