'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { createFirebaseTokenVerifier } = require('../server/authVerifier');
const { createRateLimiter } = require('../server/rateLimit');
const { GameRegistry } = require('../server/gameRegistry');
const { HubRoomManager } = require('../server/roomManager');
const { attachSocketHandlers } = require('../server/socketHandlers');
const { createIddaramServer } = require('../server');

function signJwt({ header, payload, privateKey }) {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${h}.${p}`);
  signer.end();
  const sig = signer.sign(privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
}

function createFakeIo() {
  const sockets = new Map();
  const roomEmits = [];
  let connHandler = null;

  const io = {
    sockets: { sockets },
    on(event, fn) {
      if (event === 'connection') connHandler = fn;
    },
    to(room) {
      return {
        emit(ev, payload) {
          roomEmits.push({ room, ev, payload });
        },
      };
    },
  };

  function connect(id, opts = {}) {
    const handlers = new Map();
    const received = [];
    const volatileReceived = [];
    const sock = {
      id,
      data: {},
      handshake: {
        headers: opts.headers || {},
        address: opts.address || '127.0.0.1',
      },
      received,
      volatileReceived,
      on(ev, fn) {
        handlers.set(ev, fn);
      },
      join() {},
      leave() {},
      emit(ev, payload) {
        received.push({ ev, payload });
      },
      volatile: {
        emit(ev, payload) {
          volatileReceived.push({ ev, payload });
        },
      },
      trigger(ev, payload, cb) {
        const fn = handlers.get(ev);
        if (fn) return fn(payload, cb);
        return undefined;
      },
    };
    sockets.set(id, sock);
    connHandler(sock);
    return sock;
  }

  return { io, connect, sockets, roomEmits };
}

test('authVerifier verifies valid RS256 Firebase ID tokens, caches certs, and rejects bad claims/signatures', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const otherKeys = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const projectId = 'test-project-123';
  let nowMs = 1_700_000_000_000;
  const nowSec = Math.floor(nowMs / 1000);
  let fetchCalls = 0;

  const verifyIdToken = createFirebaseTokenVerifier({
    projectId,
    nowFn: () => nowMs,
    fetchFn: async () => {
      fetchCalls += 1;
      return {
        ok: true,
        status: 200,
        headers: { get: (name) => (name.toLowerCase() === 'cache-control' ? 'public, max-age=3600' : null) },
        json: async () => ({ 'kid-1': publicKey }),
      };
    },
  });

  const baseHeader = { alg: 'RS256', kid: 'kid-1', typ: 'JWT' };
  const basePayload = {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    sub: 'firebase-uid-abc',
    iat: nowSec - 10,
    exp: nowSec + 3600,
  };

  // Valid token
  const validTok = signJwt({ header: baseHeader, payload: basePayload, privateKey });
  assert.deepEqual(await verifyIdToken(validTok), { uid: 'firebase-uid-abc' });
  assert.equal(fetchCalls, 1);

  // Subsequent verify uses cache
  assert.deepEqual(await verifyIdToken(validTok), { uid: 'firebase-uid-abc' });
  assert.equal(fetchCalls, 1);

  // Bad issuer
  assert.equal(
    await verifyIdToken(signJwt({ header: baseHeader, payload: { ...basePayload, iss: 'https://evil.example' }, privateKey })),
    null
  );
  // Bad audience
  assert.equal(
    await verifyIdToken(signJwt({ header: baseHeader, payload: { ...basePayload, aud: 'wrong-proj' }, privateKey })),
    null
  );
  // Expired
  assert.equal(
    await verifyIdToken(signJwt({ header: baseHeader, payload: { ...basePayload, exp: nowSec - 1 }, privateKey })),
    null
  );
  // Future iat > +60s
  assert.equal(
    await verifyIdToken(signJwt({ header: baseHeader, payload: { ...basePayload, iat: nowSec + 61 }, privateKey })),
    null
  );
  // Empty sub
  assert.equal(
    await verifyIdToken(signJwt({ header: baseHeader, payload: { ...basePayload, sub: '' }, privateKey })),
    null
  );
  // Too long sub (>128)
  assert.equal(
    await verifyIdToken(signJwt({ header: baseHeader, payload: { ...basePayload, sub: 'a'.repeat(129) }, privateKey })),
    null
  );
  // Wrong alg
  assert.equal(
    await verifyIdToken(signJwt({ header: { ...baseHeader, alg: 'HS256' }, payload: basePayload, privateKey })),
    null
  );
  // Unknown kid
  assert.equal(
    await verifyIdToken(signJwt({ header: { ...baseHeader, kid: 'unknown' }, payload: basePayload, privateKey })),
    null
  );
  // Wrong signature key
  assert.equal(
    await verifyIdToken(signJwt({ header: baseHeader, payload: basePayload, privateKey: otherKeys.privateKey })),
    null
  );
  // Tampered payload
  const parts = validTok.split('.');
  const fakePayload = Buffer.from(JSON.stringify({ ...basePayload, sub: 'victim-uid' })).toString('base64url');
  assert.equal(await verifyIdToken(`${parts[0]}.${fakePayload}.${parts[2]}`), null);

  // Cache expires after max-age
  nowMs += 3601 * 1000;
  const refreshedTok = signJwt({
    header: baseHeader,
    payload: { ...basePayload, iat: Math.floor(nowMs / 1000) - 5, exp: Math.floor(nowMs / 1000) + 300 },
    privateKey,
  });
  assert.deepEqual(await verifyIdToken(refreshedTok), { uid: 'firebase-uid-abc' });
  assert.equal(fetchCalls, 2);
});

test('rateLimit enforces sliding window, cleans up stale keys, and caps maxKeys', () => {
  let now = 1000;
  const rl = createRateLimiter({ windowMs: 1000, max: 2, maxKeys: 3, cleanupIntervalMs: 0, nowFn: () => now });
  try {
    assert.equal(rl.allow('a'), true);
    assert.equal(rl.allow('a'), true);
    assert.equal(rl.allow('a'), false);

    // Advances past window -> allowed again
    now += 1001;
    rl.cleanup();
    assert.equal(rl.size(), 0);
    assert.equal(rl.allow('a'), true);

    // Bounded maxKeys eviction
    rl.allow('k1');
    rl.allow('k2');
    rl.allow('k3');
    assert.equal(rl.size(), 3);
    rl.allow('k4');
    assert.equal(rl.size(), 3);
  } finally {
    rl.destroy();
  }
});

test('socket handlers reject spoofed bare uid, accept valid idToken, support auth:verify, strip creds in relayVoice, and keep voice:pcm sync', async () => {
  const registry = new GameRegistry(path.join(__dirname, '..', 'server', 'games'));
  const rooms = new HubRoomManager(registry);
  const { io, connect } = createFakeIo();
  let verifyCalls = 0;

  const verifyIdToken = async (tok) => {
    verifyCalls += 1;
    if (tok === 'valid-host-jwt') return { uid: 'real-host-uid' };
    if (tok === 'valid-guest-jwt') return { uid: 'real-guest-uid' };
    return null;
  };

  const { timerInterval, voiceDisconnectTimers, destroyRateLimiters } = attachSocketHandlers(io, rooms, null, {
    verifyIdToken,
  });

  try {
    const s0 = connect('s0');
    const s1 = connect('s1');

    // Bare uid spoof on room:create is ignored
    let createRes = null;
    await s0.trigger('room:create', { name: 'Host', uid: 'spoofed-uid' }, (res) => { createRes = res; });
    assert.equal(createRes.ok, true);
    const code = createRes.state.code;
    const hostToken = createRes.token;
    assert.equal(rooms.getRoom(code).players[0].uid, null);

    // Bare uid spoof on room:createBot is rejected
    let botRes = null;
    await s0.trigger('room:createBot', { name: 'Host', uid: 'spoofed-uid' }, (res) => { botRes = res; });
    assert.equal(botRes.ok, false);
    assert.equal(botRes.code, 'AUTH_REQUIRED');

    // Bare uid spoof on room:join is ignored
    let joinRes = null;
    await s1.trigger('room:join', { code, name: 'Guest', uid: 'spoofed-guest' }, (res) => { joinRes = res; });
    assert.equal(joinRes.ok, true);
    const guestToken = joinRes.token;
    assert.equal(rooms.getRoom(code).players[1].uid, null);

    // Bare uid spoof on hub:chat, playlist:start, room:addBot, voice:invite all rejected
    for (const [ev, payload] of [
      ['hub:chat', { code, token: hostToken, uid: 'spoof', text: 'hi' }],
      ['playlist:start', { code, token: hostToken, uid: 'spoof', gameIds: ['tictactoe', 'connect4'] }],
      ['room:addBot', { code, token: hostToken, uid: 'spoof' }],
      ['voice:invite', { code, token: hostToken, uid: 'spoof' }],
    ]) {
      let res = null;
      await s0.trigger(ev, payload, (r) => { res = r; });
      assert.equal(res.ok, false, `${ev} should reject bare uid`);
      assert.equal(res.code, 'AUTH_REQUIRED', `${ev} should return AUTH_REQUIRED`);
    }

    // auth:verify rejects missing/invalid tokens
    let badAuth = null;
    await s0.trigger('auth:verify', { idToken: 'bogus', code, token: hostToken }, (r) => { badAuth = r; });
    assert.equal(badAuth.ok, false);
    assert.equal(badAuth.code, 'AUTH_INVALID');

    // auth:verify accepts valid token and updates player.uid
    let goodAuth = null;
    await s0.trigger('auth:verify', { idToken: 'valid-host-jwt', code, token: hostToken }, (r) => { goodAuth = r; });
    assert.deepEqual(goodAuth, { ok: true, uid: 'real-host-uid' });
    assert.equal(s0.data.verifiedUid, 'real-host-uid');
    assert.equal(rooms.getRoom(code).players[0].uid, 'real-host-uid');

    // Guest authenticates via idToken on voice:invite; relayVoice strips BOTH uid and idToken
    let inviteRes = null;
    await s1.trigger('voice:invite', {
      code,
      token: guestToken,
      uid: 'spoofed-ignore-me',
      idToken: 'valid-guest-jwt',
      meta: 'ok',
    }, (r) => { inviteRes = r; });
    assert.equal(inviteRes.ok, true);
    assert.equal(rooms.getRoom(code).players[1].uid, 'real-guest-uid');

    const relayed = s0.received.find((m) => m.ev === 'voice:invite');
    assert.ok(relayed);
    assert.equal(relayed.payload.uid, undefined);
    assert.equal(relayed.payload.idToken, undefined);
    assert.equal(relayed.payload.code, undefined);
    assert.equal(relayed.payload.token, undefined);
    assert.equal(relayed.payload.meta, 'ok');

    // voice:pcm MUST be synchronous and NOT call verifyIdToken on every chunk once verified
    const verifyCallsBeforePcm = verifyCalls;
    const pcmRet = s1.trigger('voice:pcm', {
      code,
      token: guestToken,
      idToken: 'valid-guest-jwt',
      pcm: Buffer.alloc(640),
      sampleRate: 16000,
    });
    assert.equal(pcmRet, undefined, 'voice:pcm hot path must not return a Promise');
    assert.equal(verifyCalls, verifyCallsBeforePcm, 'voice:pcm must not re-verify idToken per chunk');
    assert.equal(s0.volatileReceived.length, 1);
    assert.equal(s0.volatileReceived[0].payload.uid, undefined);
    assert.equal(s0.volatileReceived[0].payload.idToken, undefined);
  } finally {
    clearInterval(timerInterval);
    destroyRateLimiters();
    for (const t of voiceDisconnectTimers.values()) clearTimeout(t);
  }
});

test('MAX_ROOMS is enforced on createRoom and createBotRoom without crashing socketHandlers', async () => {
  const registry = new GameRegistry(path.join(__dirname, '..', 'server', 'games'));
  const rooms = new HubRoomManager(registry, { maxRooms: 2 });
  const { io, connect } = createFakeIo();
  const { timerInterval, voiceDisconnectTimers, destroyRateLimiters } = attachSocketHandlers(io, rooms, null, {
    verifyIdToken: async (tok) => (tok === 'ok' ? { uid: 'u1' } : null),
  });

  try {
    const s0 = connect('s0');
    const s1 = connect('s1');
    const s2 = connect('s2');

    let r1 = null;
    await s0.trigger('room:create', { name: 'A' }, (r) => { r1 = r; });
    assert.equal(r1.ok, true);

    let r2 = null;
    await s1.trigger('room:create', { name: 'B' }, (r) => { r2 = r; });
    assert.equal(r2.ok, true);

    // 3rd normal room fails cleanly
    let r3 = null;
    await s2.trigger('room:create', { name: 'C' }, (r) => { r3 = r; });
    assert.equal(r3.ok, false);
    assert.equal(r3.error, 'Server is full right now. Please try again in a moment.');

    // Bot room also fails cleanly
    let rb = null;
    await s2.trigger('room:createBot', { name: 'C', idToken: 'ok' }, (r) => { rb = r; });
    assert.equal(rb.ok, false);
    assert.equal(rb.error, 'Server is full right now. Please try again in a moment.');
  } finally {
    clearInterval(timerInterval);
    destroyRateLimiters();
    for (const t of voiceDisconnectTimers.values()) clearTimeout(t);
  }
});

test('socket rate limits trigger on room:create, hub:chat, voice:invite, and voice:pcm', async () => {
  const registry = new GameRegistry(path.join(__dirname, '..', 'server', 'games'));
  const rooms = new HubRoomManager(registry);
  const { io, connect } = createFakeIo();
  const { timerInterval, voiceDisconnectTimers, destroyRateLimiters } = attachSocketHandlers(io, rooms, null, {
    verifyIdToken: async (tok) => (tok === 'ok' ? { uid: 'u1' } : null),
    rateLimits: {
      roomCreateSocket: { windowMs: 60_000, max: 2 },
      hubChatSocket: { windowMs: 60_000, max: 2 },
      hubReactionSocket: { windowMs: 60_000, max: 1 },
      voiceInviteSocket: { windowMs: 60_000, max: 1 },
      voicePcmSocket: { windowMs: 1_000, max: 2 },
    },
  });

  try {
    const s0 = connect('s0');
    const s1 = connect('s1');
    const sCreate = connect('sCreate');

    let c1 = null;
    await s0.trigger('room:create', { name: 'A', idToken: 'ok' }, (r) => { c1 = r; });
    assert.equal(c1.ok, true);
    const code = c1.state.code;
    const token = c1.token;

    await s1.trigger('room:join', { code, name: 'B' }, () => {});

    // room:create rate limit (per socket)
    let sc1 = null; let sc2 = null; let sc3 = null;
    await sCreate.trigger('room:create', { name: 'C1' }, (r) => { sc1 = r; });
    await sCreate.trigger('room:create', { name: 'C2' }, (r) => { sc2 = r; });
    await sCreate.trigger('room:create', { name: 'C3' }, (r) => { sc3 = r; });
    assert.equal(sc1.ok, true);
    assert.equal(sc2.ok, true);
    assert.equal(sc3.ok, false);
    assert.equal(sc3.code, 'RATE_LIMITED');

    // hub:chat rate limit
    let m1 = null; let m2 = null; let m3 = null;
    await s0.trigger('hub:chat', { code, token, text: '1' }, (r) => { m1 = r; });
    await s0.trigger('hub:chat', { code, token, text: '2' }, (r) => { m2 = r; });
    await s0.trigger('hub:chat', { code, token, text: '3' }, (r) => { m3 = r; });
    assert.equal(m1.ok, true);
    assert.equal(m2.ok, true);
    assert.equal(m3.ok, false);
    assert.equal(m3.code, 'RATE_LIMITED');

    // hub:reaction rate limit
    let rx1 = null; let rx2 = null;
    s0.trigger('hub:reaction', { code, item: '❤️' }, (r) => { rx1 = r; });
    s0.trigger('hub:reaction', { code, item: '❤️' }, (r) => { rx2 = r; });
    assert.equal(rx1.ok, true);
    assert.equal(rx2.ok, false);
    assert.equal(rx2.code, 'RATE_LIMITED');

    // voice:invite rate limit
    let v1 = null; let v2 = null;
    await s0.trigger('voice:invite', { code, token }, (r) => { v1 = r; });
    await s0.trigger('voice:invite', { code, token }, (r) => { v2 = r; });
    assert.equal(v1.ok, true);
    assert.equal(v2.ok, false);
    assert.equal(v2.code, 'RATE_LIMITED');

    // voice:pcm rate limit drops packets over max/sec
    s0.trigger('voice:pcm', { code, token, pcm: Buffer.alloc(640), sampleRate: 16000 });
    s0.trigger('voice:pcm', { code, token, pcm: Buffer.alloc(640), sampleRate: 16000 });
    s0.trigger('voice:pcm', { code, token, pcm: Buffer.alloc(640), sampleRate: 16000 });
    assert.equal(s1.volatileReceived.length, 2);
  } finally {
    clearInterval(timerInterval);
    destroyRateLimiters();
    for (const t of voiceDisconnectTimers.values()) clearTimeout(t);
  }
});

test('HTTP security headers, removed legacy endpoints (404), and POST /api/telemetry validation/rate-limit', async () => {
  const srv = createIddaramServer({
    inMemory: true,
    telemetryRateLimit: { windowMs: 60_000, max: 3 },
  });
  await srv.init();
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const { port } = srv.server.address();
  const base = `http://127.0.0.1:${port}`;

  const logged = [];
  const origLog = console.log;
  console.log = (...args) => logged.push(args.join(' '));

  try {
    // Security headers on /api/health
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(healthRes.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(healthRes.headers.get('permissions-policy'), 'camera=(), geolocation=(), microphone=(self)');

    // Removed legacy endpoints return 404 JSON
    const historyRes = await fetch(`${base}/api/history`);
    assert.equal(historyRes.status, 404);
    const profileRes = await fetch(`${base}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coupleKey: 'abc' }),
    });
    assert.equal(profileRes.status, 404);

    // Valid telemetry event returns 204 and strips unexpected/PII keys & query strings
    const okRes = await fetch(`${base}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'room_created',
        meta: {
          gameId: 'connect4',
          hasRoom: true,
          draw: false,
          errorName: 'TypeError',
          path: '/play?room=SECRET123&token=abc',
          email: 'user@example.com',
          uid: 'secret-uid',
          roomCode: 'XYZ999',
          message: 'contact test@example.com Bearer supersecret123 now',
        },
      }),
    });
    assert.equal(okRes.status, 204);

    const parsed = JSON.parse(logged[logged.length - 1]);
    assert.equal(parsed.severity, 'INFO');
    assert.equal(parsed.type, 'iddaram_telemetry');
    assert.equal(parsed.event, 'room_created');
    assert.equal(parsed.meta.gameId, 'connect4');
    assert.equal(parsed.meta.hasRoom, true);
    assert.equal(parsed.meta.draw, false);
    assert.equal(parsed.meta.errorName, 'TypeError');
    assert.equal(parsed.meta.path, '/play');
    assert.equal(parsed.meta.email, undefined);
    assert.equal(parsed.meta.uid, undefined);
    assert.equal(parsed.meta.roomCode, undefined);
    assert.ok(!parsed.meta.message.includes('test@example.com'));
    assert.ok(!parsed.meta.message.includes('supersecret123'));
    assert.ok(parsed.meta.message.includes('Bearer [redacted]'));
    assert.ok(parsed.ts);

    // Bad event name rejected with 400
    const badEvtRes = await fetch(`${base}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'not_allowed', meta: {} }),
    });
    assert.equal(badEvtRes.status, 400);

    // Oversized body (>4kb) rejected with 413
    const bigRes = await fetch(`${base}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'page_view', meta: { message: 'x'.repeat(5000) } }),
    });
    assert.equal(bigRes.status, 413);

    // 4th request exceeds telemetry rate limit (max: 3) -> 429
    const limitedRes = await fetch(`${base}/api/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'page_view', meta: {} }),
    });
    assert.equal(limitedRes.status, 429);
  } finally {
    console.log = origLog;
    await srv.close();
  }
});
