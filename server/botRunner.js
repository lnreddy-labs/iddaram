'use strict';

const DEFAULT_MIN_DELAY_MS = 500;
const DEFAULT_MAX_DELAY_MS = 900;
const MAX_BOT_DELAY_MS = 5000;

class BotRunner {
  constructor({
    rooms,
    registry,
    botRegistry,
    emitRoomState,
    onGameFinished,
    rng,
    delayFn,
  } = {}) {
    this.rooms = rooms;
    this.registry = registry;
    this.botRegistry = botRegistry;
    this.emitRoomState = typeof emitRoomState === 'function' ? emitRoomState : () => {};
    this.onGameFinished = typeof onGameFinished === 'function' ? onGameFinished : () => {};
    this.rng = typeof rng === 'function' ? rng : Math.random;
    this.delayFn = typeof delayFn === 'function' ? delayFn : null;

    // Map<roomCode, { timer: Timeout, gen: number }>
    this.timers = new Map();
    // Map<roomCode, number> monotonic generation counter per room to reject stale timers
    this.generations = new Map();
    // Avoid spamming warnings when a game without a bot plugin is checked
    this._warnedMissingBots = new Set();
  }

  isBotThinking(roomCode) {
    return this.timers.has(roomCode);
  }

  _nextGen(roomCode) {
    const next = (this.generations.get(roomCode) || 0) + 1;
    this.generations.set(roomCode, next);
    return next;
  }

  cancel(roomCode) {
    if (!roomCode) return;
    const entry = this.timers.get(roomCode);
    if (entry) {
      clearTimeout(entry.timer);
      this.timers.delete(roomCode);
    }
    this._nextGen(roomCode);
  }

  cleanupRoom(roomCode) {
    if (!roomCode) return;
    const entry = this.timers.get(roomCode);
    if (entry) {
      clearTimeout(entry.timer);
      this.timers.delete(roomCode);
    }
    this.generations.delete(roomCode);
    const plugins = this.botRegistry?.bots instanceof Map
      ? this.botRegistry.bots.values()
      : [];
    for (const plugin of plugins) {
      if (plugin && typeof plugin.clearRoom === 'function') {
        try {
          plugin.clearRoom(roomCode);
        } catch (err) {
          console.warn(`[botRunner] clearRoom failed for ${plugin.id}:`, err.message);
        }
      }
    }
  }

  cancelAll() {
    for (const [code, entry] of this.timers.entries()) {
      clearTimeout(entry.timer);
      this._nextGen(code);
    }
    this.timers.clear();
  }

  _resolveDelay(move) {
    if (this.delayFn) {
      const custom = Number(this.delayFn(move));
      if (Number.isFinite(custom) && custom >= 0) return custom;
    }
    if (typeof move.delayMs === 'number' && Number.isFinite(move.delayMs) && move.delayMs >= 0) {
      return Math.min(MAX_BOT_DELAY_MS, move.delayMs);
    }
    const span = DEFAULT_MAX_DELAY_MS - DEFAULT_MIN_DELAY_MS;
    return DEFAULT_MIN_DELAY_MS + Math.floor(this.rng() * span);
  }

  scheduleIfBotTurn(room) {
    if (!room || !room.isBotRoom || room.status !== 'playing' || !room.currentGame) {
      if (room?.code) this.cancel(room.code);
      return false;
    }

    const bot = room.players.find((p) => p.isBot);
    if (!bot) {
      this.cancel(room.code);
      return false;
    }

    const gameId = room.currentGame.id;
    const roundNumber = room.currentGame.roundNumber;
    const state = room.currentGame.state;
    if (!state || state.status === 'finished') {
      this.cancel(room.code);
      return false;
    }

    // Strict turn-based games: if turnSeat is explicitly the human's seat, cancel & wait.
    if (state.turnSeat !== undefined && state.turnSeat !== null && state.turnSeat !== bot.seat) {
      this.cancel(room.code);
      return false;
    }

    const gamePlugin = this.registry.get(gameId);
    const botPlugin = this.botRegistry ? this.botRegistry.get(gameId) : null;
    if (!gamePlugin) {
      this.cancel(room.code);
      return false;
    }
    if (!botPlugin) {
      if (!this._warnedMissingBots.has(gameId)) {
        this._warnedMissingBots.add(gameId);
        console.warn(`[botRunner] No bot plugin registered for game "${gameId}".`);
      }
      this.cancel(room.code);
      return false;
    }

    const playersPublic = room.players.map((p) => ({
      seat: p.seat,
      name: p.name,
      avatar: p.avatar,
      uid: p.uid || null,
      isBot: Boolean(p.isBot),
      connected: p.connected,
      rematchReady: p.rematchReady,
    }));

    // Fair play: pass serialized viewState for the bot's seat so hidden opponent state is stripped.
    const viewState = typeof gamePlugin.serializeForPlayer === 'function'
      ? gamePlugin.serializeForPlayer(state, bot.seat, playersPublic, room.gameSettings)
      : state;

    let move = null;
    try {
      move = botPlugin.chooseAction({
        viewState,
        state,
        seat: bot.seat,
        roomCode: room.code,
        settings: room.gameSettings,
        difficulty: room.botDifficulty || bot.difficulty || 'medium',
        rng: this.rng,
      });
    } catch (err) {
      console.error(`[botRunner] chooseAction failed for ${gameId}:`, err);
      this.cancel(room.code);
      return false;
    }

    if (!move || !move.action) {
      this.cancel(room.code);
      return false;
    }

    // Cancel any previous timer for this room and allocate a fresh generation token.
    this.cancel(room.code);
    const roomCode = room.code;
    const gen = this.generations.get(roomCode);
    const delayMs = this._resolveDelay(move);

    const timer = setTimeout(() => {
      // Ignore stale timers from prior turns, rounds, or cancelled rooms.
      if (this.generations.get(roomCode) !== gen) return;
      this.timers.delete(roomCode);

      const currentRoom = this.rooms.getRoom(roomCode);
      if (
        !currentRoom ||
        !currentRoom.isBotRoom ||
        currentRoom.status !== 'playing' ||
        !currentRoom.currentGame ||
        currentRoom.currentGame.id !== gameId ||
        currentRoom.currentGame.roundNumber !== roundNumber
      ) {
        return;
      }

      const res = this.rooms.handleBotAction(
        roomCode,
        move.action,
        move.payload || {},
        gameId,
        roundNumber
      );

      if (!res || res.stale) return;
      if (res.error) {
        console.warn(`[botRunner] Invalid bot move for ${gameId} in ${roomCode}: ${res.error}`);
        this.emitRoomState(currentRoom);
        return;
      }

      if (res.finished && res.result) {
        this.onGameFinished(res.room, res.result);
      } else {
        // Schedule chained/extra bot turns BEFORE emitting so botThinking is accurate atomically.
        this.scheduleIfBotTurn(res.room);
      }

      this.emitRoomState(res.room, 'game:event', {
        gameId: res.gameId,
        event: res.event,
        finished: res.finished,
        result: res.result,
      });
    }, delayMs);

    if (timer.unref) timer.unref();
    this.timers.set(roomCode, { timer, gen });
    return true;
  }
}

module.exports = { BotRunner, DEFAULT_MIN_DELAY_MS, DEFAULT_MAX_DELAY_MS };
