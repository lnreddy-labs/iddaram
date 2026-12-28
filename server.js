'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const { GameRegistry } = require('./server/gameRegistry');
const { BotRegistry } = require('./server/botRegistry');
const { HubRoomManager, normalizeRoomCode, DEFAULT_AVATARS } = require('./server/roomManager');
const { HistoryStore } = require('./server/store');
const { attachSocketHandlers } = require('./server/socketHandlers');

function computeBuildVersion(publicDir) {
  const envCommit = (
    process.env.K_REVISION ||
    process.env.GIT_COMMIT ||
    ''
  ).trim();
  if (envCommit) return envCommit.slice(0, 24);

  // Local fallback: deterministic short hash of key public asset mtimes & sizes
  const hash = crypto.createHash('sha1');
  const keyFiles = [
    'index.html',
    'sw.js',
    'manifest.json',
    'css/tokens.css',
    'css/hub.css',
    'js/app.js',
    'js/firebase-bundle.js',
    'js/voice.js',
    'js/pwa.js',
    'js/audio.js',
  ];
  for (const rel of keyFiles) {
    try {
      const st = fs.statSync(path.join(publicDir, rel));
      hash.update(`${rel}:${st.size}:${Math.floor(st.mtimeMs)};`);
    } catch (_) {}
  }
  return hash.digest('hex').slice(0, 10);
}

function renderVersionedHtml(rawHtml, version) {
  const v = encodeURIComponent(version);
  const withVersionedAssets = rawHtml.replace(
    /((?:href|src)=["'])(\/(?:css|js|manifest\.json)[^"']*?)(["'])/g,
    (full, prefix, url, suffix) => {
      if (url.includes('?')) return full;
      return `${prefix}${url}?v=${v}${suffix}`;
    }
  );
  const versionScript = `<script>window.__IDDARAM_VERSION__=${JSON.stringify(version)};</script>`;
  if (withVersionedAssets.includes('</head>')) {
    return withVersionedAssets.replace('</head>', `  ${versionScript}\n</head>`);
  }
  return `${versionScript}\n${withVersionedAssets}`;
}

function createIddaramServer(options = {}) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: false },
  });

  const registry = new GameRegistry(options.gamesDir);
  const botRegistry = new BotRegistry(options.botsDir);
  const rooms = new HubRoomManager(registry, { botRegistry });
  const store = options.store || new HistoryStore({ inMemory: options.inMemory });
  const publicDir = path.join(__dirname, 'public');
  const buildVersion = options.version || computeBuildVersion(publicDir);

  const indexPath = path.join(publicDir, 'index.html');
  const swPath = path.join(publicDir, 'sw.js');

  let firebaseAuthOrigin = '';
  try {
    const fbCfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8'));
    if (fbCfg?.authDomain) {
      firebaseAuthOrigin = `https://${fbCfg.authDomain}`;
    }
  } catch (_) {}

  async function proxyFirebaseAuth(req, res) {
    if (!firebaseAuthOrigin) {
      return res.status(404).send('Firebase auth proxy not configured.');
    }
    try {
      const targetUrl = `${firebaseAuthOrigin}${req.originalUrl}`;
      const headers = {};
      for (const h of ['accept', 'accept-language', 'content-type', 'cookie', 'user-agent']) {
        if (req.headers[h]) headers[h] = req.headers[h];
      }
      const init = {
        method: req.method,
        headers,
        redirect: 'manual',
      };
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        if (chunks.length) init.body = Buffer.concat(chunks);
      }
      const upstream = await fetch(targetUrl, init);
      res.status(upstream.status);
      upstream.headers.forEach((value, key) => {
        const lower = key.toLowerCase();
        if (['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(lower)) return;
        if (lower === 'set-cookie') return;
        res.setHeader(key, value);
      });
      if (typeof upstream.headers.getSetCookie === 'function') {
        const cookies = upstream.headers.getSetCookie();
        if (cookies && cookies.length) res.setHeader('set-cookie', cookies);
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      return res.send(buf);
    } catch (err) {
      console.error('[auth-proxy] Failed:', err.message);
      return res.status(502).send('Auth proxy error.');
    }
  }

  // Same-origin Firebase Auth helper proxy (fixes installed Android/iOS PWA OAuth loops)
  app.use('/__/auth', proxyFirebaseAuth);
  app.get('/__/firebase/init.json', proxyFirebaseAuth);

  // Metered TURN cache + automatic 5-minute outage circuit breaker
  let meteredCache = null; // { servers, expiresAt }
  let meteredBackoffUntil = 0;

  function isMeteredEnabled() {
    const flag = String(process.env.METERED_ENABLED ?? 'true').trim().toLowerCase();
    if (flag === 'false' || flag === '0' || flag === 'off' || flag === 'no') return false;
    return Boolean(process.env.METERED_DOMAIN && process.env.METERED_API_KEY);
  }

  function sendIndexHtml(_req, res) {
    try {
      const raw = fs.readFileSync(indexPath, 'utf8');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.send(renderVersionedHtml(raw, buildVersion));
    } catch (_) {
      res.sendFile(indexPath);
    }
  }

  app.use(express.json({ limit: '64kb' }));

  // Always serve index.html & sw.js uncached with automatic build-version injection
  app.get(['/', '/index.html'], sendIndexHtml);
  app.get('/sw.js', (_req, res) => {
    try {
      const raw = fs.readFileSync(swPath, 'utf8');
      const stamped = raw.replace(/__IDDARAM_VERSION__/g, buildVersion);
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.send(stamped);
    } catch (_) {
      res.sendFile(swPath);
    }
  });

  app.use(
    express.static(publicDir, {
      etag: true,
      lastModified: true,
      setHeaders: (res, filePath) => {
        if (/\.(html|js|css|json)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=86400');
        }
      },
    })
  );

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const turnMode = process.env.ICE_SERVERS_JSON
      ? 'custom'
      : isMeteredEnabled()
        ? (Date.now() < meteredBackoffUntil ? 'metered-backoff' : 'metered')
        : 'stun-only';
    res.json({
      ok: true,
      app: 'iddaram',
      version: buildVersion,
      games: registry.games.size,
      activeRooms: rooms.rooms.size,
      dbMode: store.mode,
      turnMode,
    });
  });

  app.get('/api/games', (_req, res) => {
    const games = registry.listMeta().map((g) => ({
      ...g,
      supportsBot: g.supportsBot !== false,
      hasBot: botRegistry.has(g.id),
    }));
    res.json({
      games,
      avatars: DEFAULT_AVATARS,
    });
  });

  app.get('/api/ice', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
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
    } else if (isMeteredEnabled()) {
      const now = Date.now();
      if (meteredCache && now < meteredCache.expiresAt) {
        iceServers = [...fallbackIce, ...meteredCache.servers];
      } else if (now >= meteredBackoffUntil) {
        const ctrl = new AbortController();
        const timeout = setTimeout(() => ctrl.abort(), 2500);
        try {
          const r = await fetch(
            `https://${process.env.METERED_DOMAIN}/api/v1/turn/credentials?apiKey=${encodeURIComponent(process.env.METERED_API_KEY)}`,
            { signal: ctrl.signal }
          );
          if (r.ok) {
            const creds = await r.json();
            if (Array.isArray(creds) && creds.length > 0) {
              meteredCache = { servers: creds, expiresAt: now + 5 * 60 * 1000 };
              meteredBackoffUntil = 0;
              iceServers = [...fallbackIce, ...creds];
            } else {
              meteredBackoffUntil = now + 5 * 60 * 1000;
            }
          } else {
            meteredBackoffUntil = now + 5 * 60 * 1000;
          }
        } catch (_) {
          meteredBackoffUntil = now + 5 * 60 * 1000;
        } finally {
          clearTimeout(timeout);
        }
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
  app.use(sendIndexHtml);

  const { timerInterval, voiceDisconnectTimers, botRunner } = attachSocketHandlers(io, rooms, store);

  const cleanupTimer = setInterval(() => {
    const deletedCodes = rooms.cleanupExpired();
    if (Array.isArray(deletedCodes) && deletedCodes.length) {
      for (const code of deletedCodes) {
        botRunner?.cleanupRoom(code);
        for (const key of voiceDisconnectTimers.keys()) {
          if (key.startsWith(`${code}:`)) {
            clearTimeout(voiceDisconnectTimers.get(key));
            voiceDisconnectTimers.delete(key);
          }
        }
      }
    }
  }, 10 * 60 * 1000);
  if (cleanupTimer.unref) cleanupTimer.unref();

  return {
    app,
    server,
    io,
    registry,
    rooms,
    store,
    version: buildVersion,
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
