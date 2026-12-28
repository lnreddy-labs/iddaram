'use strict';

const fs = require('fs');
const path = require('path');
const { BotRegistry } = require('./botRegistry');
const { BotRunner } = require('./botRunner');
const { sanitizeUid } = require('./roomManager');
const { createFirebaseTokenVerifier } = require('./authVerifier');
const { createRateLimiter } = require('./rateLimit');

const REACTION_WHITELIST = ['❤️', '😂', '🔥', '👏', '🎉', '🥺', '😜', '😮', '🏆', '☕', 'Your turn!', 'Nice move!', 'Ooh close!', 'Rematch!'];

function loadDefaultProjectId() {
  try {
    const cfgPath = path.join(__dirname, '..', 'firebase-applet-config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    return typeof cfg?.projectId === 'string' ? cfg.projectId.trim() : '';
  } catch (_) {
    return '';
  }
}

function getSocketIp(socket) {
  const xff = socket?.handshake?.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    // Behind Cloud Run (single trusted proxy), the last entry is the proxy-appended client IP
    const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return socket?.handshake?.address || socket?.conn?.remoteAddress || 'unknown';
}

function attachSocketHandlers(io, rooms, store, options = {}) {
  const VOICE_DISCONNECT_GRACE_MS = 8000;
  const MAX_VOICE_PCM_BYTES = 16384;
  // Keyed by `${roomCode}:${seat}` so brief mobile reconnects don't kill live voice calls
  const voiceDisconnectTimers = new Map();
  const botRegistry = options.botRegistry || new BotRegistry();

  const verifyIdToken = typeof options.verifyIdToken === 'function'
    ? options.verifyIdToken
    : createFirebaseTokenVerifier({ projectId: options.projectId || loadDefaultProjectId() });

  const rlCfg = options.rateLimits || {};
  const rateLimiters = {
    roomCreateIp: createRateLimiter({ windowMs: 60_000, max: 10, ...(rlCfg.roomCreateIp || {}) }),
    roomCreateSocket: createRateLimiter({ windowMs: 60_000, max: 6, ...(rlCfg.roomCreateSocket || {}) }),
    roomJoinSocket: createRateLimiter({ windowMs: 60_000, max: 20, ...(rlCfg.roomJoinSocket || {}) }),
    hubChatSocket: createRateLimiter({ windowMs: 60_000, max: 30, ...(rlCfg.hubChatSocket || {}) }),
    hubReactionSocket: createRateLimiter({ windowMs: 60_000, max: 40, ...(rlCfg.hubReactionSocket || {}) }),
    gameActionSocket: createRateLimiter({ windowMs: 60_000, max: 120, ...(rlCfg.gameActionSocket || {}) }),
    voiceInviteSocket: createRateLimiter({ windowMs: 60_000, max: 10, ...(rlCfg.voiceInviteSocket || {}) }),
    voicePcmSocket: createRateLimiter({ windowMs: 1_000, max: 40, ...(rlCfg.voicePcmSocket || {}) }),
    authVerifySocket: createRateLimiter({ windowMs: 60_000, max: 30, ...(rlCfg.authVerifySocket || {}) }),
    freeBotTrialIp: createRateLimiter({ windowMs: 24 * 60 * 60 * 1000, max: 3, ...(rlCfg.freeBotTrialIp || {}) }),
  };

  function destroyRateLimiters() {
    for (const rl of Object.values(rateLimiters)) {
      rl.destroy();
    }
  }

  function clearSocketRateLimits(socketId) {
    rateLimiters.roomCreateSocket.delete(socketId);
    rateLimiters.roomJoinSocket.delete(socketId);
    rateLimiters.hubChatSocket.delete(socketId);
    rateLimiters.hubReactionSocket.delete(socketId);
    rateLimiters.gameActionSocket.delete(socketId);
    rateLimiters.voiceInviteSocket.delete(socketId);
    rateLimiters.voicePcmSocket.delete(socketId);
    rateLimiters.authVerifySocket.delete(socketId);
  }

  function clearVoiceDisconnectTimer(code, seat) {
    const key = `${code}:${seat}`;
    const timer = voiceDisconnectTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      voiceDisconnectTimers.delete(key);
    }
  }

  function resolvePlayerByToken(code, token) {
    if (!code || !token) return null;
    const room = rooms.getRoom(code);
    if (!room) return null;
    return room.players.find((p) => p.token === token) || null;
  }

  function isSignedIn(player) {
    return Boolean(player && player.uid);
  }

  async function verifyToken(rawToken) {
    if (typeof rawToken !== 'string') return null;
    const trimmed = rawToken.trim();
    if (!trimmed) return null;
    try {
      const result = await verifyIdToken(trimmed);
      if (!result || typeof result.uid !== 'string') return null;
      return sanitizeUid(result.uid);
    } catch (_) {
      return null;
    }
  }

  function hasIdToken(payload) {
    return Boolean(payload && typeof payload.idToken === 'string' && payload.idToken.trim());
  }

  // Derives verified UID strictly from idToken verification or prior socket verification.
  // Never trusts bare unverified payload.uid.
  async function resolveVerifiedUid(socket, payload) {
    if (hasIdToken(payload)) {
      const uid = await verifyToken(payload.idToken);
      if (uid) {
        socket.data.verifiedUid = uid;
        return uid;
      }
      return null;
    }
    return socket.data.verifiedUid || null;
  }

  let botRunner = null;

  function serializeForSeat(room, seat) {
    return rooms.serializeForPlayer(room, seat, {
      botThinking: botRunner ? botRunner.isBotThinking(room.code) : false,
    });
  }

  function emitRoomState(room, extraEvent, extraPayload) {
    for (const player of room.players) {
      if (!player.socketId) continue;
      const target = io.sockets.sockets.get(player.socketId);
      if (!target) continue;
      const serialized = serializeForSeat(room, player.seat);
      if (extraEvent) {
        // Atomic single emit: carries serialized state inside the event payload
        // so clients NEVER run a double update() (first with event=null, then event).
        target.emit(extraEvent, { ...(extraPayload || {}), state: serialized });
      } else {
        target.emit('room:state', serialized);
      }
    }
  }

  async function persistFinish(room, result) {
    if (!store || !room.currentGame || room.isBotRoom) return;
    try {
      await store.recordMatch({
        coupleKey: room.coupleKey || room.code,
        roomCode: room.code,
        gameId: room.currentGame.id,
        p0Name: room.players[0]?.name || 'Player 1',
        p1Name: room.players[1]?.name || 'Player 2',
        winnerSeat: result.winnerSeat,
        isTie: result.isTie,
        summary: result.summary,
        settings: room.gameSettings,
        durationSec: result.durationSec,
      });
    } catch (err) {
      console.warn('[store] Failed to record match:', err.message);
    }
  }

  botRunner = new BotRunner({
    rooms,
    registry: rooms.registry,
    botRegistry,
    emitRoomState,
    onGameFinished: persistFinish,
  });

  // Poll turn timers every second
  const timerInterval = setInterval(() => {
    const expired = rooms.checkTimeouts();
    for (const item of expired) {
      if (item.finished && item.result) {
        botRunner.cancel(item.room.code);
        persistFinish(item.room, item.result);
      }
      emitRoomState(item.room, 'game:event', {
        gameId: item.room.currentGame?.id,
        event: item.event,
        finished: item.finished,
        result: item.result,
      });
    }
  }, 1000);
  if (timerInterval.unref) timerInterval.unref();

  io.on('connection', (socket) => {
    if (!socket.data || typeof socket.data !== 'object') {
      socket.data = {};
    }
    const clientIp = getSocketIp(socket);

    socket.on('auth:verify', async (payload = {}, cb) => {
      if (!rateLimiters.authVerifySocket.allow(socket.id)) {
        return cb?.({ ok: false, error: 'Too many requests. Please slow down.', code: 'RATE_LIMITED' });
      }
      if (!hasIdToken(payload)) {
        return cb?.({ ok: false, error: 'Sign-in token is required.', code: 'AUTH_REQUIRED' });
      }
      const uid = await verifyToken(payload.idToken);
      if (!uid) {
        return cb?.({ ok: false, error: 'Invalid or expired sign-in token.', code: 'AUTH_INVALID' });
      }
      socket.data.verifiedUid = uid;
      if (payload.code && payload.token) {
        const player = resolvePlayerByToken(payload.code, payload.token);
        if (player) {
          player.uid = uid;
        }
      }
      return cb?.({ ok: true, uid });
    });

    socket.on('room:create', async (payload = {}, cb) => {
      if (!rateLimiters.roomCreateSocket.allow(socket.id) || !rateLimiters.roomCreateIp.allow(clientIp)) {
        if (typeof cb === 'function') {
          cb({ ok: false, error: 'Too many rooms created. Please wait a moment.', code: 'RATE_LIMITED' });
        }
        return;
      }
      try {
        const hostUid = await resolveVerifiedUid(socket, payload);
        const res = rooms.createRoom({
          hostName: payload.name,
          hostAvatar: payload.avatar,
          hostUid,
          coupleKey: payload.coupleKey,
          preferredGameId: payload.gameId,
          turnTimerSec: payload.turnTimerSec,
          socketId: socket.id,
        });
        if (res.error) {
          if (typeof cb === 'function') cb({ ok: false, error: res.error });
          return;
        }
        const { room, player } = res;
        socket.join(room.code);
        if (typeof cb === 'function') {
          cb({ ok: true, token: player.token, state: serializeForSeat(room, player.seat) });
        }
      } catch (err) {
        if (typeof cb === 'function') cb({ ok: false, error: 'Could not create room.' });
      }
    });

    socket.on('room:createBot', async (payload = {}, cb) => {
      if (!rateLimiters.roomCreateSocket.allow(socket.id) || !rateLimiters.roomCreateIp.allow(clientIp)) {
        if (typeof cb === 'function') {
          cb({ ok: false, error: 'Too many rooms created. Please wait a moment.', code: 'RATE_LIMITED' });
        }
        return;
      }
      try {
        const hostUid = await resolveVerifiedUid(socket, payload);
        let isFreeTrial = false;
        if (!hostUid) {
          if (payload?.freeTrial === true) {
            if (!rateLimiters.freeBotTrialIp.allow(clientIp)) {
              if (typeof cb === 'function') {
                cb({
                  ok: false,
                  error: 'Sign in with Google for unlimited matches against Iddaram Bot.',
                  code: 'AUTH_REQUIRED',
                });
              }
              return;
            }
            isFreeTrial = true;
          } else {
            if (typeof cb === 'function') {
              cb({ ok: false, error: 'Sign in with Google to play against Iddaram Bot.', code: 'AUTH_REQUIRED' });
            }
            return;
          }
        }
        const res = rooms.createBotRoom({
          hostName: payload.name,
          hostAvatar: payload.avatar,
          hostUid,
          coupleKey: payload.coupleKey,
          preferredGameId: payload.gameId,
          settings: payload.settings,
          difficulty: payload.difficulty,
          turnTimerSec: payload.turnTimerSec,
          isFreeTrial,
          socketId: socket.id,
        });
        if (res.error) {
          if (typeof cb === 'function') cb({ ok: false, error: res.error });
          return;
        }
        socket.join(res.room.code);
        if (typeof cb === 'function') {
          const reply = { ok: true, token: res.player.token, state: serializeForSeat(res.room, res.player.seat) };
          if (isFreeTrial) reply.freeTrial = true;
          cb(reply);
        }
      } catch (err) {
        if (typeof cb === 'function') cb({ ok: false, error: 'Could not create bot room.' });
      }
    });

    socket.on('room:addBot', async (payload = {}, cb) => {
      try {
        const player = resolvePlayerByToken(payload.code, payload.token);
        const verifiedUid = await resolveVerifiedUid(socket, payload);
        if (player && verifiedUid && !isSignedIn(player)) {
          player.uid = verifiedUid;
        }
        if (player && !isSignedIn(player)) {
          if (typeof cb === 'function') {
            cb({ ok: false, error: 'Sign in with Google to play against Iddaram Bot.', code: 'AUTH_REQUIRED' });
          }
          return;
        }
        const res = rooms.addBotToRoom(payload.code, payload.token, { difficulty: payload.difficulty });
        if (res.error) {
          if (typeof cb === 'function') cb({ ok: false, error: res.error });
          return;
        }
        const bot = res.bot;
        emitRoomState(res.room, 'player:joined', {
          seat: bot?.seat ?? 1,
          name: bot?.name || 'Iddaram Bot',
          avatar: bot?.avatar || '🤖',
          isBot: true,
        });
        if (typeof cb === 'function') {
          cb({ ok: true, state: serializeForSeat(res.room, 0) });
        }
      } catch (err) {
        if (typeof cb === 'function') cb({ ok: false, error: 'Could not add bot.' });
      }
    });

    socket.on('room:setBotDifficulty', (payload = {}, cb) => {
      const res = rooms.setBotDifficulty(payload.code, payload.token, payload.difficulty);
      if (res.error) return cb?.({ ok: false, error: res.error });
      emitRoomState(res.room);
      cb?.({ ok: true });
    });

    socket.on('room:join', async (payload = {}, cb) => {
      if (!rateLimiters.roomJoinSocket.allow(socket.id)) {
        if (typeof cb === 'function') {
          cb({ ok: false, error: 'Too many requests. Please slow down.', code: 'RATE_LIMITED' });
        }
        return;
      }
      try {
        const clearUid = Boolean(payload.clearUid);
        const prevPlayer = clearUid ? resolvePlayerByToken(payload.code, payload.token) : null;
        const prevUid = prevPlayer?.uid || null;
        const verifiedUid = clearUid ? null : await resolveVerifiedUid(socket, payload);

        const result = rooms.joinRoom({
          code: payload.code,
          name: payload.name,
          avatar: payload.avatar,
          uid: verifiedUid,
          clearUid,
          token: payload.token,
          socketId: socket.id,
        });
        if (result.error) {
          if (typeof cb === 'function') cb({ ok: false, error: result.error });
          return;
        }
        const { room, player, reconnected, joinedNow, silentSync } = result;
        if (clearUid && (!prevUid || socket.data.verifiedUid === prevUid)) {
          socket.data.verifiedUid = null;
        }
        clearVoiceDisconnectTimer(room.code, player.seat);
        socket.join(room.code);
        if (typeof cb === 'function') {
          cb({ ok: true, token: player.token, reconnected, state: rooms.serializeForPlayer(room, player.seat) });
        }
        if (!silentSync) {
          emitRoomState(
            room,
            joinedNow ? 'player:joined' : reconnected ? 'player:reconnected' : null,
            { seat: player.seat, name: player.name, avatar: player.avatar }
          );
        }
      } catch (err) {
        if (typeof cb === 'function') cb({ ok: false, error: 'Could not join room.' });
      }
    });

    socket.on('room:profile', (payload = {}, cb) => {
      const res = rooms.updateProfile(payload.code, payload.token, payload);
      if (res.error) return cb?.({ ok: false, error: res.error });
      emitRoomState(res.room);
      cb?.({ ok: true });
    });

    socket.on('room:options', (payload = {}, cb) => {
      const res = rooms.updateHubOptions(payload.code, payload.token, payload);
      if (res.error) return cb?.({ ok: false, error: res.error });
      emitRoomState(res.room);
      cb?.({ ok: true });
    });

    socket.on('game:select', (payload = {}, cb) => {
      const res = rooms.selectGame(payload.code, payload.token, payload.gameId, payload.settings);
      if (res.error) return cb?.({ ok: false, error: res.error });
      emitRoomState(res.room, 'hub:gameSelected', { gameId: payload.gameId });
      cb?.({ ok: true });
    });

    socket.on('game:settings', (payload = {}, cb) => {
      const res = rooms.updateGameSettings(payload.code, payload.token, payload.gameId, payload.settings);
      if (res.error) return cb?.({ ok: false, error: res.error });
      emitRoomState(res.room);
      cb?.({ ok: true });
    });

    socket.on('game:start', (payload = {}, cb) => {
      const res = rooms.startGame(payload.code, payload.token, payload.gameId, payload.settings);
      if (res.error) return cb?.({ ok: false, error: res.error });
      botRunner.cancel(res.room.code);
      botRunner.scheduleIfBotTurn(res.room);
      emitRoomState(res.room, 'game:started', {
        gameId: res.gameId,
        roundNumber: res.roundNumber,
        starterSeat: res.starterSeat,
      });
      cb?.({ ok: true });
    });

    socket.on('game:action', (payload = {}, cb) => {
      if (!rateLimiters.gameActionSocket.allow(socket.id)) {
        return cb?.({ ok: false, error: 'Too many moves too quickly. Please slow down.', code: 'RATE_LIMITED' });
      }
      const res = rooms.handleGameAction(payload.code, payload.token, payload.action, payload.payload);
      if (res.error) return cb?.({ ok: false, error: res.error });
      if (res.finished && res.result) {
        botRunner.cancel(res.room.code);
        persistFinish(res.room, res.result);
      } else {
        botRunner.scheduleIfBotTurn(res.room);
      }
      emitRoomState(res.room, 'game:event', {
        gameId: res.gameId,
        event: res.event,
        finished: res.finished,
        result: res.result,
      });
      cb?.({ ok: true });
    });

    socket.on('game:rematch', (payload = {}, cb) => {
      const res = rooms.requestRematch(payload.code, payload.token);
      if (res.error) return cb?.({ ok: false, error: res.error });
      if (res.restarted) {
        botRunner.cancel(res.room.code);
        botRunner.scheduleIfBotTurn(res.room);
      }
      emitRoomState(
        res.room,
        res.restarted ? 'game:started' : null,
        res.restarted ? { gameId: res.gameId, roundNumber: res.roundNumber, starterSeat: res.starterSeat } : null
      );
      cb?.({ ok: true, restarted: res.restarted });
    });

    socket.on('game:lobby', (payload = {}, cb) => {
      const res = rooms.returnToLobby(payload.code, payload.token);
      if (res.error) return cb?.({ ok: false, error: res.error });
      botRunner.cancel(res.room.code);
      emitRoomState(res.room, 'hub:returnedToLobby', {});
      cb?.({ ok: true });
    });

    socket.on('game:undoRequest', (payload = {}, cb) => {
      const res = rooms.requestUndo(payload.code, payload.token);
      if (res.error) return cb?.({ ok: false, error: res.error });
      if (res.autoAccepted) {
        botRunner.cancel(res.room.code);
        botRunner.scheduleIfBotTurn(res.room);
        emitRoomState(res.room, 'game:undoResolved', { accepted: true, autoAccepted: true });
        cb?.({ ok: true, accepted: true, autoAccepted: true });
        return;
      }
      emitRoomState(res.room, 'game:undoRequested', { fromSeat: res.fromSeat });
      cb?.({ ok: true });
    });

    socket.on('game:undoRespond', (payload = {}, cb) => {
      const res = rooms.respondUndo(payload.code, payload.token, payload.accept);
      if (res.error) return cb?.({ ok: false, error: res.error });
      emitRoomState(res.room, 'game:undoResolved', { accepted: res.accepted });
      cb?.({ ok: true, accepted: res.accepted });
    });

    socket.on('playlist:start', async (payload = {}, cb) => {
      try {
        const player = resolvePlayerByToken(payload.code, payload.token);
        const verifiedUid = await resolveVerifiedUid(socket, payload);
        if (player && verifiedUid && !isSignedIn(player)) {
          player.uid = verifiedUid;
        }
        if (player && !isSignedIn(player)) {
          return cb?.({ ok: false, error: 'Sign in with Google to host a Game Night.', code: 'AUTH_REQUIRED' });
        }
        const res = rooms.startPlaylist(payload.code, payload.token, payload.gameIds, payload.stake);
        if (res.error) return cb?.({ ok: false, error: res.error });
        botRunner.cancel(res.room.code);
        botRunner.scheduleIfBotTurn(res.room);
        emitRoomState(res.room, 'game:started', {
          gameId: res.gameId,
          roundNumber: res.roundNumber,
          starterSeat: res.starterSeat,
        });
        cb?.({ ok: true });
      } catch (err) {
        cb?.({ ok: false, error: 'Could not start playlist.' });
      }
    });

    socket.on('playlist:next', (payload = {}, cb) => {
      const res = rooms.nextPlaylistGame(payload.code, payload.token);
      if (res.error) return cb?.({ ok: false, error: res.error });
      botRunner.cancel(res.room.code);
      if (!res.ended) {
        botRunner.scheduleIfBotTurn(res.room);
      }
      emitRoomState(
        res.room,
        res.ended ? 'hub:returnedToLobby' : 'game:started',
        res.ended ? {} : { gameId: res.gameId, roundNumber: res.roundNumber, starterSeat: res.starterSeat }
      );
      cb?.({ ok: true, ended: Boolean(res.ended) });
    });

    socket.on('playlist:end', (payload = {}, cb) => {
      const res = rooms.endPlaylist(payload.code, payload.token);
      if (res.error) return cb?.({ ok: false, error: res.error });
      emitRoomState(res.room);
      cb?.({ ok: true });
    });

    socket.on('hub:wheelSpin', (payload = {}, cb) => {
      const ref = rooms.findBySocket(socket.id);
      if (!ref || ref.room.code !== String(payload.code || '').toUpperCase()) {
        return cb?.({ ok: false, error: 'Not in room.' });
      }
      const candidates = (Array.isArray(payload.candidates) ? payload.candidates : []).slice(0, 20);
      if (candidates.length === 0) return cb?.({ ok: false, error: 'No games to spin.' });
      const chosenIndex = Math.floor(Math.random() * candidates.length);
      const chosenGameId = candidates[chosenIndex];
      io.to(ref.room.code).emit('hub:wheelResult', {
        chosenGameId,
        chosenIndex,
        candidates,
        byName: ref.player.name,
        bySeat: ref.player.seat,
      });
      cb?.({ ok: true, chosenGameId, chosenIndex });
    });

    socket.on('hub:reaction', (payload = {}, cb) => {
      if (!rateLimiters.hubReactionSocket.allow(socket.id)) {
        return cb?.({ ok: false, code: 'RATE_LIMITED' });
      }
      const ref = rooms.findBySocket(socket.id);
      if (!ref || ref.room.code !== String(payload.code || '').toUpperCase()) {
        return cb?.({ ok: false });
      }
      const item = String(payload.item || '');
      if (!REACTION_WHITELIST.includes(item)) return cb?.({ ok: false });
      io.to(ref.room.code).emit('hub:reaction', {
        item,
        seat: ref.player.seat,
        name: ref.player.name,
        ts: Date.now(),
      });
      cb?.({ ok: true });
    });

    socket.on('hub:chat', async (payload = {}, cb) => {
      if (!rateLimiters.hubChatSocket.allow(socket.id)) {
        return cb?.({ ok: false, error: 'Slow down a little!', code: 'RATE_LIMITED' });
      }
      try {
        const player = resolvePlayerByToken(payload.code, payload.token);
        const verifiedUid = await resolveVerifiedUid(socket, payload);
        if (player && verifiedUid && !isSignedIn(player)) {
          player.uid = verifiedUid;
        }
        if (player && !isSignedIn(player)) {
          return cb?.({ ok: false, error: 'Sign in with Google to send messages.', code: 'AUTH_REQUIRED' });
        }
        const res = rooms.addChatMessage(payload.code, payload.token, payload.text);
        if (res.error) return cb?.({ ok: false, error: res.error });
        io.to(res.room.code).emit('hub:chat', { message: res.message });
        cb?.({ ok: true });
      } catch (err) {
        cb?.({ ok: false, error: 'Could not send message.' });
      }
    });

    // WebRTC peer-to-peer live voice chat signaling + cross-network PCM relay (room-scoped)
    const resolveVoiceRef = (payload = {}, { bindSocket = true } = {}) => {
      let ref = rooms.findBySocket(socket.id);
      // Fallback auth by { code, token } in case mobile socket reconnected during mic prompt
      if (!ref && payload.code && payload.token) {
        const room = rooms.getRoom(payload.code);
        const player = room?.players?.find((p) => p.token === payload.token);
        if (room && player) {
          if (bindSocket) {
            if (player.socketId && player.socketId !== socket.id) {
              rooms.socketToRoom.delete(player.socketId);
            }
            player.socketId = socket.id;
            player.connected = true;
            rooms.socketToRoom.set(socket.id, { code: room.code, seat: player.seat });
            clearVoiceDisconnectTimer(room.code, player.seat);
            socket.join(room.code);
          }
          ref = { room, player };
        }
      }
      return ref;
    };

    const requireVoiceAuth = async (payload, cb) => {
      const ref = resolveVoiceRef(payload, { bindSocket: false });
      if (!ref) {
        cb?.({ ok: false, error: 'Sign in with Google to use live voice.', code: 'AUTH_REQUIRED' });
        return false;
      }
      if (isSignedIn(ref.player)) {
        return true;
      }
      if (hasIdToken(payload)) {
        const uid = await verifyToken(payload.idToken);
        if (uid) {
          socket.data.verifiedUid = uid;
          ref.player.uid = uid;
          return true;
        }
        cb?.({ ok: false, error: 'Sign in with Google to use live voice.', code: 'AUTH_REQUIRED' });
        return false;
      }
      if (socket.data.verifiedUid) {
        ref.player.uid = socket.data.verifiedUid;
        return true;
      }
      cb?.({ ok: false, error: 'Sign in with Google to use live voice.', code: 'AUTH_REQUIRED' });
      return false;
    };

    const relayVoice = (eventName, payload = {}, { volatile = false } = {}) => {
      const ref = resolveVoiceRef(payload, { bindSocket: true });
      if (!ref) return false;
      const partner = ref.room.players.find((p) => p.seat !== ref.player.seat && p.socketId);
      if (!partner) return false;
      const target = io.sockets.sockets.get(partner.socketId);
      if (!target) return false;
      // Never forward room credentials or auth tokens to partners
      const { code: _c, token: _t, uid: _u, idToken: _it, ...clean } = payload;
      const emitter = volatile ? target.volatile : target;
      emitter.emit(eventName, {
        ...clean,
        fromSeat: ref.player.seat,
        fromName: ref.player.name,
        fromAvatar: ref.player.avatar,
      });
      return true;
    };

    socket.on('voice:invite', async (payload = {}, cb) => {
      if (!rateLimiters.voiceInviteSocket.allow(socket.id)) {
        return cb?.({ ok: false, error: 'Too many call invites. Please wait a moment.', code: 'RATE_LIMITED' });
      }
      if (!(await requireVoiceAuth(payload, cb))) return;
      const ok = relayVoice('voice:invite', payload);
      cb?.({ ok });
    });
    socket.on('voice:accept', async (payload = {}, cb) => {
      if (!(await requireVoiceAuth(payload, cb))) return;
      const ok = relayVoice('voice:accept', payload);
      cb?.({ ok });
    });
    socket.on('voice:decline', (payload = {}, cb) => {
      const ok = relayVoice('voice:decline', payload);
      cb?.({ ok });
    });
    socket.on('voice:offer', async (payload = {}, cb) => {
      if (!(await requireVoiceAuth(payload, cb))) return;
      if (!payload || !payload.sdp) return;
      relayVoice('voice:offer', payload);
    });
    socket.on('voice:answer', async (payload = {}, cb) => {
      if (!(await requireVoiceAuth(payload, cb))) return;
      if (!payload || !payload.sdp) return;
      relayVoice('voice:answer', payload);
    });
    socket.on('voice:ice', async (payload = {}, cb) => {
      if (!(await requireVoiceAuth(payload, cb))) return;
      if (!payload || !payload.candidate) return;
      relayVoice('voice:ice', payload);
    });
    socket.on('voice:mute', (payload = {}) => {
      relayVoice('voice:mute', payload);
    });
    socket.on('voice:leave', (payload = {}) => {
      relayVoice('voice:leave', payload);
    });
    // Universal cross-network live audio relay fallback (binary Int16 PCM chunks, room-scoped)
    socket.on('voice:relayStart', async (payload = {}, cb) => {
      if (!(await requireVoiceAuth(payload, cb))) return;
      relayVoice('voice:relayStart', {
        code: payload.code,
        token: payload.token,
        sampleRate: Number(payload.sampleRate) || 16000,
      });
    });
    socket.on('voice:pcm', (payload = {}, cb) => {
      if (!rateLimiters.voicePcmSocket.allow(socket.id)) return;
      const ref = resolveVoiceRef(payload, { bindSocket: false });
      const emitPcm = () => {
        if (!payload || !payload.pcm) return;
        const byteLen = payload.pcm.byteLength ?? payload.pcm.length ?? 0;
        if (byteLen < 2 || byteLen > MAX_VOICE_PCM_BYTES) return;
        relayVoice(
          'voice:pcm',
          {
            code: payload.code,
            token: payload.token,
            pcm: payload.pcm,
            sampleRate: Number(payload.sampleRate) || 16000,
          },
          { volatile: true }
        );
      };
      // Hot path: synchronous once player or socket is already verified (no async verify per chunk)
      if (ref && (isSignedIn(ref.player) || socket.data.verifiedUid)) {
        if (!isSignedIn(ref.player) && socket.data.verifiedUid) {
          ref.player.uid = socket.data.verifiedUid;
        }
        emitPcm();
        return;
      }
      // Fallback: only verify asynchronously when unverified AND an idToken is supplied
      if (ref && hasIdToken(payload)) {
        requireVoiceAuth(payload, cb).then((ok) => {
          if (ok) emitPcm();
        });
        return;
      }
      cb?.({ ok: false, error: 'Sign in with Google to use live voice.', code: 'AUTH_REQUIRED' });
    });

    socket.on('room:leave', (payload = {}, cb) => {
      const leavingRef = rooms.findBySocket(socket.id);
      if (leavingRef) {
        clearVoiceDisconnectTimer(leavingRef.room.code, leavingRef.player.seat);
      }
      relayVoice('voice:leave', { code: payload.code, token: payload.token, reason: 'left_room' });
      const res = rooms.leaveRoom(payload.code, payload.token);
      if (res.error) return cb?.({ ok: false, error: res.error });
      if (res.deleted) {
        botRunner.cleanupRoom(res.code);
      } else {
        botRunner.cancel(res.code);
      }
      socket.leave(res.code);
      if (!res.deleted && res.room) {
        emitRoomState(res.room, 'player:left', {
          name: res.leftName,
          avatar: res.leftAvatar,
        });
      }
      cb?.({ ok: true, deleted: Boolean(res.deleted) });
    });

    socket.on('disconnect', () => {
      clearSocketRateLimits(socket.id);
      const info = rooms.disconnectSocket(socket.id);
      if (info) {
        const roomCode = info.room.code;
        const leftSeat = info.player.seat;
        const leftName = info.player.name;
        const leftAvatar = info.player.avatar;

        if (info.room.isBotRoom) {
          botRunner.cancel(roomCode);
        }

        clearVoiceDisconnectTimer(roomCode, leftSeat);
        const timer = setTimeout(() => {
          voiceDisconnectTimers.delete(`${roomCode}:${leftSeat}`);
          const room = rooms.getRoom(roomCode);
          if (!room) return;
          const player = room.players.find((p) => p.seat === leftSeat);
          if (player && player.connected) return; // Reconnected in time — keep call alive!
          const partner = room.players.find((p) => p.seat !== leftSeat && p.socketId);
          if (!partner) return;
          const target = io.sockets.sockets.get(partner.socketId);
          if (target) {
            target.emit('voice:leave', {
              reason: 'disconnected',
              fromSeat: leftSeat,
              fromName: leftName,
              fromAvatar: leftAvatar,
            });
          }
        }, VOICE_DISCONNECT_GRACE_MS);
        if (timer.unref) timer.unref();
        voiceDisconnectTimers.set(`${roomCode}:${leftSeat}`, timer);

        emitRoomState(info.room, 'player:disconnected', {
          seat: info.player.seat,
          name: info.player.name,
        });
      }
    });
  });

  return {
    emitRoomState,
    timerInterval,
    voiceDisconnectTimers,
    botRunner,
    rateLimiters,
    destroyRateLimiters,
  };
}

module.exports = { attachSocketHandlers, REACTION_WHITELIST };
