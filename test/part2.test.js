'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createIddaramServer, renderPageHtml } = require('../server');
const { GameRegistry } = require('../server/gameRegistry');
const { HubRoomManager } = require('../server/roomManager');
const { attachSocketHandlers } = require('../server/socketHandlers');

function createFakeIo() {
  const sockets = new Map();
  let connHandler = null;

  const io = {
    sockets: { sockets },
    on(event, fn) {
      if (event === 'connection') connHandler = fn;
    },
    to() {
      return { emit() {} };
    },
  };

  function connect(id, opts = {}) {
    const handlers = new Map();
    const sock = {
      id,
      data: {},
      handshake: {
        headers: opts.headers || {},
        address: opts.address || '127.0.0.1',
      },
      on(ev, fn) {
        handlers.set(ev, fn);
      },
      join() {},
      leave() {},
      emit() {},
      volatile: { emit() {} },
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

  return { io, connect };
}

test('GET /play/:gameId, /?room=...&game=..., 404 unknown game, XSS escaping, and /sitemap.xml', async () => {
  const srv = createIddaramServer({
    inMemory: true,
    publicOrigin: 'https://iddaram.cloud.run',
  });
  await srv.init();
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const { port } = srv.server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Plain / returns default OG/Twitter/canonical tags
    const homeRes = await fetch(`${base}/`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.match(homeHtml, /<link rel="canonical" href="https:\/\/iddaram\.cloud\.run\/" \/>/);
    assert.match(homeHtml, /<meta property="og:image" content="https:\/\/iddaram\.cloud\.run\/icons\/og-card\.png" \/>/);
    assert.match(homeHtml, /<meta name="twitter:card" content="summary_large_image" \/>/);

    // GET /play/sos returns game-specific SEO/OG/JSON-LD/noscript & initial game
    const sosRes = await fetch(`${base}/play/sos`);
    assert.equal(sosRes.status, 200);
    const sosHtml = await sosRes.text();
    assert.match(sosHtml, /<title>Play SOS Online with a Friend — Iddaram<\/title>/);
    assert.match(sosHtml, /<meta property="og:title" content="Play SOS Online with a Friend — Iddaram" \/>/);
    assert.match(sosHtml, /<link rel="canonical" href="https:\/\/iddaram\.cloud\.run\/play\/sos" \/>/);
    assert.match(sosHtml, /<meta property="og:image" content="https:\/\/iddaram\.cloud\.run\/icons\/og-card\.png" \/>/);
    assert.match(sosHtml, /window\.__IDDARAM_INITIAL_GAME__="sos";/);
    assert.match(sosHtml, /<noscript>/);

    const ldMatch = sosHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert.ok(ldMatch, 'expected VideoGame JSON-LD block');
    const jsonLd = JSON.parse(ldMatch[1]);
    assert.equal(jsonLd['@type'], 'VideoGame');
    assert.equal(jsonLd.url, 'https://iddaram.cloud.run/play/sos');
    assert.equal(jsonLd.image, 'https://iddaram.cloud.run/icons/og-card.png');

    // GET /play/nonexistent-game returns 404 (no soft-404)
    const missingRes = await fetch(`${base}/play/nonexistent-game`);
    assert.equal(missingRes.status, 404);
    const missingHtml = await missingRes.text();
    assert.match(missingHtml, /Game not found/i);

    // GET /?room=ABC123&game=bingo returns inviting join OG title & canonical /play/bingo
    const inviteRes = await fetch(`${base}/?room=ABC123&game=bingo`);
    assert.equal(inviteRes.status, 200);
    const inviteHtml = await inviteRes.text();
    assert.match(inviteHtml, /<meta property="og:title" content="Join my .*Bingo.* match on Iddaram!" \/>/i);
    assert.match(inviteHtml, /Tap to join — no download needed\./);
    assert.match(inviteHtml, /<link rel="canonical" href="https:\/\/iddaram\.cloud\.run\/play\/bingo" \/>/);
    assert.match(inviteHtml, /window\.__IDDARAM_INITIAL_GAME__="bingo";/);

    // XSS safety on weird query params
    const xssRes = await fetch(`${base}/?room=${encodeURIComponent('"><script>alert(1)</script>')}&game=${encodeURIComponent('<img src=x onerror=alert(1)>')}`);
    assert.equal(xssRes.status, 200);
    const xssHtml = await xssRes.text();
    assert.ok(!xssHtml.includes('<script>alert(1)</script>'));
    assert.ok(!xssHtml.includes('<img src=x onerror=alert(1)>'));
    assert.ok(!xssHtml.includes('__IDDARAM_INITIAL_GAME__'));

    // Also unit-test renderPageHtml escaping of malicious game metadata
    const escaped = renderPageHtml(
      '<html><head><title>Old</title></head><body></body></html>',
      'v1',
      {
        origin: 'https://iddaram.cloud.run',
        gameMeta: {
          id: 'evil',
          name: 'Bad </script><script>alert(1)</script> "Game"',
          tagline: 'Tag <with> & "quotes"',
          description: 'Desc </script>',
          category: ['Test'],
        },
      }
    );
    assert.ok(!escaped.includes('</script><script>alert(1)</script>'));
    assert.ok(escaped.includes('\\u003c/script\\u003e'));
    assert.ok(escaped.includes('&quot;Game&quot;'));

    // GET /sitemap.xml lists /, /privacy.html, /terms.html, and all 20 games
    const sitemapRes = await fetch(`${base}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200);
    assert.match(sitemapRes.headers.get('content-type') || '', /application\/xml/i);
    const xml = await sitemapRes.text();
    assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    assert.ok(xml.includes('<loc>https://iddaram.cloud.run/</loc>'));
    assert.ok(xml.includes('<loc>https://iddaram.cloud.run/privacy.html</loc>'));
    assert.ok(xml.includes('<loc>https://iddaram.cloud.run/terms.html</loc>'));
    const allGames = srv.registry.listMeta();
    assert.equal(allGames.length, 20);
    for (const g of allGames) {
      assert.ok(
        xml.includes(`<loc>https://iddaram.cloud.run/play/${encodeURIComponent(g.id)}</loc>`),
        `sitemap missing /play/${g.id}`
      );
    }
  } finally {
    await srv.close();
  }
});

test('room:createBot rejects guests by default, allows freeTrial up to IP cap, then returns AUTH_REQUIRED', async () => {
  const registry = new GameRegistry(path.join(__dirname, '..', 'server', 'games'));
  const rooms = new HubRoomManager(registry);
  const { io, connect } = createFakeIo();
  const { timerInterval, voiceDisconnectTimers, destroyRateLimiters } = attachSocketHandlers(io, rooms, null, {
    verifyIdToken: async (tok) => (tok === 'valid-tok' ? { uid: 'uid-real' } : null),
    rateLimits: {
      freeBotTrialIp: { windowMs: 24 * 60 * 60 * 1000, max: 2 },
      roomCreateSocket: { windowMs: 60_000, max: 10 },
      roomCreateIp: { windowMs: 60_000, max: 20 },
    },
  });

  try {
    const sGuest = connect('g1', { address: '203.0.113.10' });
    const sOtherIp = connect('g2', { address: '203.0.113.11' });

    // Without freeTrial: true -> rejected
    let noTrial = null;
    await sGuest.trigger('room:createBot', { name: 'Guest', avatar: '🦊', difficulty: 'medium' }, (r) => {
      noTrial = r;
    });
    assert.equal(noTrial.ok, false);
    assert.equal(noTrial.code, 'AUTH_REQUIRED');

    // First & second freeTrial from same IP -> allowed
    let t1 = null;
    await sGuest.trigger('room:createBot', { name: 'Guest', avatar: '🦊', difficulty: 'easy', freeTrial: true }, (r) => {
      t1 = r;
    });
    assert.equal(t1.ok, true);
    assert.equal(t1.freeTrial, true);
    assert.equal(t1.state.isBotRoom, true);
    assert.equal(t1.state.isFreeTrial, true);
    assert.equal(t1.state.players[0].uid, null);

    let t2 = null;
    await sGuest.trigger('room:createBot', { name: 'Guest', avatar: '🦊', difficulty: 'medium', freeTrial: true }, (r) => {
      t2 = r;
    });
    assert.equal(t2.ok, true);
    assert.equal(t2.freeTrial, true);

    // 3rd freeTrial from same IP -> quota exhausted -> AUTH_REQUIRED
    let t3 = null;
    await sGuest.trigger('room:createBot', { name: 'Guest', avatar: '🦊', difficulty: 'hard', freeTrial: true }, (r) => {
      t3 = r;
    });
    assert.equal(t3.ok, false);
    assert.equal(t3.code, 'AUTH_REQUIRED');
    assert.match(t3.error, /unlimited/i);

    // Different IP still has its own quota
    let otherTrial = null;
    await sOtherIp.trigger('room:createBot', { name: 'Other', avatar: '🐰', freeTrial: true }, (r) => {
      otherTrial = r;
    });
    assert.equal(otherTrial.ok, true);
    assert.equal(otherTrial.freeTrial, true);

    // Signed-in user on exhausted IP still succeeds unlimited
    let authed = null;
    await sGuest.trigger('room:createBot', { name: 'Signed', idToken: 'valid-tok', difficulty: 'hard' }, (r) => {
      authed = r;
    });
    assert.equal(authed.ok, true);
    assert.equal(authed.state.isFreeTrial, false);
    assert.equal(authed.state.players[0].uid, 'uid-real');

    // room:addBot remains strictly gated even with freeTrial: true
    let normalRoom = null;
    await sGuest.trigger('room:create', { name: 'Anon' }, (r) => { normalRoom = r; });
    assert.equal(normalRoom.ok, true);
    // Clear verifiedUid from the signed-in call above so this tests a true guest
    sGuest.data.verifiedUid = null;
    rooms.getRoom(normalRoom.state.code).players[0].uid = null;

    let addBotTrial = null;
    await sGuest.trigger('room:addBot', { code: normalRoom.state.code, token: normalRoom.token, freeTrial: true }, (r) => {
      addBotTrial = r;
    });
    assert.equal(addBotTrial.ok, false);
    assert.equal(addBotTrial.code, 'AUTH_REQUIRED');
  } finally {
    clearInterval(timerInterval);
    destroyRateLimiters();
    for (const t of voiceDisconnectTimers.values()) clearTimeout(t);
  }
});
