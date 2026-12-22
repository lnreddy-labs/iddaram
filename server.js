'use strict';

const http = require('http');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const { GameRegistry } = require('./server/gameRegistry');
const { HubRoomManager, normalizeRoomCode, DEFAULT_AVATARS } = require('./server/roomManager');
const { HistoryStore } = require('./server/store');
const { attachSocketHandlers } = require('./server/socketHandlers');

function createIddaramServer(options = {}) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: false },
  });

  const registry = new GameRegistry(options.gamesDir);
  const rooms = new HubRoomManager(registry);
  const store = options.store || new HistoryStore({ inMemory: options.inMemory });
  const publicDir = path.join(__dirname, 'public');

  app.use(express.json({ limit: '64kb' }));
  app.use(
    express.static(publicDir, {
      etag: true,
      lastModified: true,
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-cache');
      },
    })
  );

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'iddaram',
      games: registry.games.size,
      activeRooms: rooms.rooms.size,
      dbMode: store.mode,
    });
  });

  app.get('/api/games', (_req, res) => {
    res.json({
      games: registry.listMeta(),
      avatars: DEFAULT_AVATARS,
    });
  });

  app.get('/api/ice', async (_req, res) => {
    const fallbackIce = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ];
    let iceServers = fallbackIce;
    if (process.env.ICE_SERVERS_JSON) {
      try {
        const parsed = JSON.parse(process.env.ICE_SERVERS_JSON);
        if (Array.isArray(parsed) && parsed.length > 0) iceServers = parsed;
      } catch (_) {}
    } else if (process.env.METERED_DOMAIN && process.env.METERED_API_KEY) {
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), 2500);
      try {
        const r = await fetch(
          `https://${process.env.METERED_DOMAIN}/api/v1/turn/credentials?apiKey=${encodeURIComponent(process.env.METERED_API_KEY)}`,
          { signal: ctrl.signal }
        );
        if (r.ok) {
          const creds = await r.json();
          if (Array.isArray(creds) && creds.length > 0) iceServers = [...fallbackIce, ...creds];
        }
      } catch (_) {
      } finally {
        clearTimeout(timeout);
      }
    }
    res.json({ iceServers });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const code = normalizeRoomCode(req.params.code);
    const room = rooms.getRoom(code);
    if (!room) return res.status(404).json({ exists: false });
    return res.json({
      exists: true,
      code: room.code,
      status: room.status,
      playerCount: room.players.length,
      selectedGameId: room.selectedGameId,
      hostName: room.players[0]?.name || null,
      hostAvatar: room.players[0]?.avatar || '🦊',
    });
  });

  app.get('/api/history', async (req, res) => {
    try {
      const coupleKey = String(req.query.coupleKey || '');
      const stats = await store.getStats(coupleKey, Number(req.query.limit) || 25);
      const profile = await store.getProfile(coupleKey);
      res.json({ ok: true, stats, profile });
    } catch (err) {
      res.status(500).json({ ok: false, error: 'Could not load history.' });
    }
  });

  app.post('/api/profile', async (req, res) => {
    try {
      const { coupleKey, favorites, theme } = req.body || {};
      const profile = await store.saveProfile(coupleKey, { favorites, theme });
      res.json({ ok: true, profile });
    } catch (err) {
      res.status(500).json({ ok: false, error: 'Could not save profile.' });
    }
  });

  // SPA fallback for share links like /?room=ABC123&game=connect4
  app.use((_req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  const { timerInterval, voiceDisconnectTimers } = attachSocketHandlers(io, rooms, store);

  const cleanupTimer = setInterval(() => {
    rooms.cleanupExpired();
  }, 10 * 60 * 1000);
  if (cleanupTimer.unref) cleanupTimer.unref();

  return {
    app,
    server,
    io,
    registry,
    rooms,
    store,
    async init() {
      await store.init();
      return store.mode;
    },
    async close() {
      clearInterval(timerInterval);
      clearInterval(cleanupTimer);
      for (const t of voiceDisconnectTimers.values()) clearTimeout(t);
      voiceDisconnectTimers.clear();
      await store.close();
      await new Promise((resolve) => io.close(() => resolve()));
    },
  };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const instance = createIddaramServer();
  instance.init().then((dbMode) => {
    instance.server.listen(port, '0.0.0.0', () => {
      console.log(`Iddaram hub listening on http://localhost:${port} (${instance.registry.games.size} games, db=${dbMode})`);
    });
  });
}

module.exports = { createIddaramServer };
