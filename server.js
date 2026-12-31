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
const { createRateLimiter } = require('./server/rateLimit');

const TELEMETRY_EVENTS = new Set([
  'page_view',
  'room_created',
  'invite_shared',
  'partner_joined',
  'game_started',
  'game_finished',
  'rematch_requested',
  'signin_completed',
  'client_error',
  'unhandled_rejection',
]);

const TELEMETRY_META_KEYS = new Set([
  'path',
  'standalone',
  'gameId',
  'mode',
  'channel',
  'method',
  'difficulty',
  'isBot',
  'isBotRoom',
  'isTie',
  'winner',
  'reason',
  'durationSec',
  'roundNumber',
  'playerCount',
  'playlist',
  'timerSec',
  'source',
  'step',
  'count',
  'reconnected',
  'hasVoice',
  'hasRoom',
  'draw',
  'errorName',
  'kind',
  'type',
  'status',
  'message',
  'file',
  'filename',
  'line',
  'lineno',
  'col',
  'colno',
  'provider',
]);

const MAX_TELEMETRY_KEYS = 12;
const MAX_TELEMETRY_STR = 120;

function sanitizeTelemetryValue(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const cleaned = value
      .split(/[?#]/)[0]
      .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted]')
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted]')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_TELEMETRY_STR);
    return cleaned;
  }
  return undefined;
}

function sanitizeTelemetryMeta(rawMeta) {
  if (!rawMeta || typeof rawMeta !== 'object' || Array.isArray(rawMeta)) return {};
  const meta = {};
  let count = 0;
  for (const [key, val] of Object.entries(rawMeta)) {
    if (count >= MAX_TELEMETRY_KEYS) break;
    if (!TELEMETRY_META_KEYS.has(key)) continue;
    const cleanVal = sanitizeTelemetryValue(val);
    if (cleanVal === undefined) continue;
    meta[key] = cleanVal;
    count += 1;
  }
  return meta;
}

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

const DEFAULT_PUBLIC_ORIGIN = 'https://iddaram.cloud.run';

function getPublicOrigin(options = {}) {
  const raw = String(options.publicOrigin || process.env.PUBLIC_ORIGIN || DEFAULT_PUBLIC_ORIGIN).trim();
  return (raw || DEFAULT_PUBLIC_ORIGIN).replace(/\/+$/, '');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(str) {
  return escapeHtml(str);
}

function safeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function injectBeforeHeadClose(html, snippet) {
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, () => `  ${snippet}\n</head>`);
  }
  return `${snippet}\n${html}`;
}

function replaceOrInsertTitle(html, title) {
  const tag = `<title>${escapeHtml(title)}</title>`;
  if (/<title\b[^>]*>[\s\S]*?<\/title>/i.test(html)) {
    return html.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, () => tag);
  }
  return injectBeforeHeadClose(html, tag);
}

function replaceOrInsertMeta(html, attrName, attrValue, content) {
  const escapedAttr = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tag = `<meta ${attrName}="${attrValue}" content="${escapeHtml(content)}" />`;
  const re = new RegExp(
    `<meta\\b[^>]*\\b${attrName}\\s*=\\s*["']${escapedAttr}["'][^>]*\\/?>`,
    'i'
  );
  if (re.test(html)) {
    return html.replace(re, () => tag);
  }
  return injectBeforeHeadClose(html, tag);
}

function replaceOrInsertCanonical(html, href) {
  const tag = `<link rel="canonical" href="${escapeHtml(href)}" />`;
  const re = /<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*\/?>/i;
  if (re.test(html)) {
    return html.replace(re, () => tag);
  }
  return injectBeforeHeadClose(html, tag);
}

function injectNoscriptSummary(html, noscriptHtml) {
  if (/<body\b[^>]*>/i.test(html)) {
    return html.replace(/<body\b[^>]*>/i, (match) => `${match}\n  ${noscriptHtml}`);
  }
  return `${html}\n${noscriptHtml}`;
}

function renderPageHtml(rawHtml, version, { gameMeta = null, canonicalUrl = '', origin = DEFAULT_PUBLIC_ORIGIN, roomCode = '', gameCount = 20 } = {}) {
  const siteOrigin = String(origin || DEFAULT_PUBLIC_ORIGIN).replace(/\/+$/, '');
  const ogImage = `${siteOrigin}/icons/og-card.png`;
  const cleanRoomCode = normalizeRoomCode(String(roomCode || ''));
  const v = encodeURIComponent(version);

  let html = rawHtml.replace(
    /((?:href|src)=["'])(\/(?:css|js|manifest\.json)[^"']*?)(["'])/g,
    (full, prefix, url, suffix) => {
      if (url.includes('?')) return full;
      return `${prefix}${url}?v=${v}${suffix}`;
    }
  );

  let title = cleanRoomCode
    ? 'Join my match on Iddaram!'
    : `Iddaram — Play ${gameCount} Two-Player Games Together`;
  let description = cleanRoomCode
    ? 'Tap to join — no download needed. Play cozy real-time two-player games together with live voice chat.'
    : `One link, no download. Play Carrom, Cup Pong 3D, Air Hockey, SOS, Ludo, Word Duel, Bingo, Chess and more cozy games with friends, couples, and family.`;
  let canonical = canonicalUrl || `${siteOrigin}/`;
  let ogUrl = canonical;
  const scripts = [`window.__IDDARAM_VERSION__=${safeJsonForScript(version)};`];
  let jsonLdTag = '';
  let noscriptTag = '';

  if (gameMeta && gameMeta.id) {
    const gameId = String(gameMeta.id);
    const gameName = String(gameMeta.name || gameId);
    const gameTagline = String(gameMeta.tagline || '');
    const gameDesc = String(gameMeta.description || gameTagline);
    canonical = `${siteOrigin}/play/${encodeURIComponent(gameId)}`;

    if (cleanRoomCode) {
      title = `Join my ${gameName} match on Iddaram!`;
      description = gameTagline
        ? `${gameTagline}. Tap to join — no download needed.`
        : `Tap to join my ${gameName} match on Iddaram — no download needed.`;
      ogUrl = `${siteOrigin}/?room=${encodeURIComponent(cleanRoomCode)}&game=${encodeURIComponent(gameId)}`;
    } else {
      title = `Play ${gameName} Online with a Friend — Iddaram`;
      description = gameDesc
        ? `${gameDesc} One link, no download.`
        : `Play ${gameName} online with a friend, partner, or family member. One link, no download.`;
      ogUrl = canonical;
    }

    scripts.push(`window.__IDDARAM_INITIAL_GAME__=${safeJsonForScript(gameId)};`);

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'VideoGame',
      name: `${gameName} — Iddaram`,
      description: gameDesc || gameTagline || description,
      url: canonical,
      image: ogImage,
      gamePlatform: 'Web Browser',
      applicationCategory: 'Game',
      playMode: ['MultiPlayer', 'CoOp'],
      numberOfPlayers: {
        '@type': 'QuantitativeValue',
        minValue: 2,
        maxValue: 2,
      },
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
      genre: Array.isArray(gameMeta.category) && gameMeta.category.length > 0
        ? gameMeta.category
        : ['Two-Player', 'Casual'],
    };
    jsonLdTag = `<script type="application/ld+json">${safeJsonForScript(jsonLd)}</script>`;
    noscriptTag = `<noscript><main style="max-width:640px;margin:24px auto;padding:16px;font-family:system-ui,sans-serif"><h1>Play ${escapeHtml(gameName)} Online — Iddaram</h1><p>${escapeHtml(description)}</p><p><a href="${escapeHtml(siteOrigin)}/">Browse all ${escapeHtml(String(gameCount))} two-player games on Iddaram</a></p></main></noscript>`;
  } else if (cleanRoomCode) {
    ogUrl = `${siteOrigin}/?room=${encodeURIComponent(cleanRoomCode)}`;
  }

  html = replaceOrInsertTitle(html, title);
  html = replaceOrInsertMeta(html, 'name', 'description', description);
  html = replaceOrInsertCanonical(html, canonical);
  html = replaceOrInsertMeta(html, 'property', 'og:type', 'website');
  html = replaceOrInsertMeta(html, 'property', 'og:site_name', 'Iddaram');
  html = replaceOrInsertMeta(html, 'property', 'og:title', title);
  html = replaceOrInsertMeta(html, 'property', 'og:description', description);
  html = replaceOrInsertMeta(html, 'property', 'og:url', ogUrl);
  html = replaceOrInsertMeta(html, 'property', 'og:image', ogImage);
  html = replaceOrInsertMeta(html, 'property', 'og:image:width', '1200');
  html = replaceOrInsertMeta(html, 'property', 'og:image:height', '630');
  html = replaceOrInsertMeta(html, 'name', 'twitter:card', 'summary_large_image');
  html = replaceOrInsertMeta(html, 'name', 'twitter:title', title);
  html = replaceOrInsertMeta(html, 'name', 'twitter:description', description);
  html = replaceOrInsertMeta(html, 'name', 'twitter:image', ogImage);

  html = injectBeforeHeadClose(html, `<script>${scripts.join('')}</script>`);
  if (jsonLdTag) {
    html = injectBeforeHeadClose(html, jsonLdTag);
  }
  if (noscriptTag) {
    html = injectNoscriptSummary(html, noscriptTag);
  }
  return html;
}

function renderVersionedHtml(rawHtml, version) {
  return renderPageHtml(rawHtml, version);
}

function createIddaramServer(options = {}) {
  const app = express();
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    // SAMEORIGIN (not DENY) so Firebase Auth /__/auth same-origin helper iframe works
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
    next();
  });

  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: false },
  });

  const registry = new GameRegistry(options.gamesDir);
  const botRegistry = new BotRegistry(options.botsDir);
  const rooms = new HubRoomManager(registry, { botRegistry, maxRooms: options.maxRooms });
  const store = options.store || new HistoryStore({ inMemory: options.inMemory });
  const apiRateLimiter = createRateLimiter({ windowMs: 60_000, max: 120, ...(options.apiRateLimit || {}) });
  const telemetryRateLimiter = createRateLimiter({ windowMs: 60_000, max: 60, ...(options.telemetryRateLimit || {}) });
  const publicDir = path.join(__dirname, 'public');
  const buildVersion = options.version || computeBuildVersion(publicDir);
  const siteOrigin = getPublicOrigin(options);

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

  function lookupGame(rawGameId) {
    if (typeof rawGameId !== 'string') return null;
    const trimmed = rawGameId.trim();
    if (!trimmed) return null;
    return registry.get(trimmed) || registry.get(trimmed.toLowerCase()) || null;
  }

  function sendRenderedHtml(res, { gameMeta = null, canonicalUrl = '', roomCode = '', status = 200 } = {}) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    try {
      const raw = fs.readFileSync(indexPath, 'utf8');
      return res.status(status).send(
        renderPageHtml(raw, buildVersion, {
          gameMeta,
          canonicalUrl: canonicalUrl || `${siteOrigin}/`,
          origin: siteOrigin,
          roomCode,
          gameCount: registry.games.size,
        })
      );
    } catch (_) {
      return res.status(status).sendFile(indexPath);
    }
  }

  function sendIndexHtml(req, res) {
    const plugin = lookupGame(req?.query?.game);
    const gameMeta = plugin ? { id: plugin.id, ...plugin.meta } : null;
    const roomCode = typeof req?.query?.room === 'string' ? req.query.room : '';
    return sendRenderedHtml(res, {
      gameMeta,
      canonicalUrl: `${siteOrigin}/`,
      roomCode,
    });
  }

  // Strictly rate-limited telemetry endpoint (max 4kb body, allowlisted events & keys)
  app.post(
    '/api/telemetry',
    (req, res, next) => {
      const ip = req.ip || req.socket?.remoteAddress || 'unknown';
      if (!telemetryRateLimiter.allow(ip)) {
        return res.status(429).json({ ok: false, error: 'Too many requests.' });
      }
      return next();
    },
    express.json({ limit: '4kb' }),
    (err, _req, res, next) => {
      if (!err) return next();
      if (err.type === 'entity.too.large') {
        return res.status(413).json({ ok: false, error: 'Payload too large.' });
      }
      return res.status(400).json({ ok: false, error: 'Invalid JSON payload.' });
    },
    (req, res) => {
      const event = typeof req.body?.event === 'string' ? req.body.event.trim() : '';
      if (!TELEMETRY_EVENTS.has(event)) {
        return res.status(400).json({ ok: false, error: 'Invalid event.' });
      }
      const meta = sanitizeTelemetryMeta(req.body?.meta);
      const isErr = event === 'client_error' || event === 'unhandled_rejection';
      console.log(JSON.stringify({
        severity: isErr ? 'WARNING' : 'INFO',
        type: 'iddaram_telemetry',
        event,
        meta,
        ts: new Date().toISOString(),
      }));
      return res.status(204).end();
    }
  );

  // Light HTTP rate limit on /api/* (exempt /api/health and /api/telemetry which has its own limit)
  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.path === '/telemetry') return next();
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    if (!apiRateLimiter.allow(ip)) {
      return res.status(429).json({ ok: false, error: 'Too many requests.' });
    }
    return next();
  });

  app.use(express.json({ limit: '64kb' }));

  // Dynamic XML sitemap for SEO
  app.get('/sitemap.xml', (_req, res) => {
    const urls = [
      { loc: `${siteOrigin}/`, changefreq: 'weekly', priority: '1.0' },
      ...registry.listMeta().map((g) => ({
        loc: `${siteOrigin}/play/${encodeURIComponent(g.id)}`,
        changefreq: 'weekly',
        priority: '0.8',
      })),
      { loc: `${siteOrigin}/privacy.html`, changefreq: 'monthly', priority: '0.3' },
      { loc: `${siteOrigin}/terms.html`, changefreq: 'monthly', priority: '0.3' },
    ];
    const body = urls
      .map(
        (u) =>
          `  <url><loc>${escapeXml(u.loc)}</loc><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`
      )
      .join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(xml);
  });

  // Dedicated SSR/OG landing pages per game (/play/sos, /play/ludo, etc.)
  app.get('/play/:gameId', (req, res) => {
    const plugin = lookupGame(req.params.gameId);
    if (!plugin) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      return res
        .status(404)
        .send(
          `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>Game not found — Iddaram</title></head><body style="font-family:system-ui,sans-serif;max-width:520px;margin:64px auto;padding:0 20px;text-align:center;background:#FAF7F2;color:#22252A"><h1>Game not found</h1><p>We could not find that game on Iddaram.</p><p><a href="/" style="color:#E05A47;font-weight:700;text-decoration:none">← Browse all games</a></p></body></html>`
        );
    }
    const gameMeta = { id: plugin.id, ...plugin.meta };
    const roomCode = typeof req.query?.room === 'string' ? req.query.room : '';
    return sendRenderedHtml(res, {
      gameMeta,
      canonicalUrl: `${siteOrigin}/play/${encodeURIComponent(plugin.id)}`,
      roomCode,
    });
  });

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

  // Return JSON 404 for unknown /api/* routes instead of SPA index.html fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false, error: 'Not found.' });
  });

  // SPA fallback for share links like /?room=ABC123&game=connect4
  app.use(sendIndexHtml);

  const { timerInterval, voiceDisconnectTimers, botRunner, destroyRateLimiters } = attachSocketHandlers(io, rooms, store, {
    botRegistry,
    verifyIdToken: options.verifyIdToken,
    rateLimits: options.rateLimits,
  });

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
      apiRateLimiter.destroy();
      telemetryRateLimiter.destroy();
      if (typeof destroyRateLimiters === 'function') destroyRateLimiters();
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

module.exports = { createIddaramServer, renderPageHtml };
