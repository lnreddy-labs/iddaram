'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { GameRegistry } = require('../server/gameRegistry');
const { HubRoomManager } = require('../server/roomManager');
const { attachSocketHandlers } = require('../server/socketHandlers');

const MOCK_TOKENS = new Map([
  ['tok-host', { uid: 'uid-host' }],
  ['tok-guest', { uid: 'uid-guest' }],
  ['tok-signed', { uid: 'uid-signed' }],
  ['tok-late-host', { uid: 'uid-late-host' }],
  ['tok-late-guest', { uid: 'uid-late-guest' }],
]);

async function mockVerifyIdToken(token) {
  return MOCK_TOKENS.get(token) || null;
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

  function connect(id) {
    const handlers = new Map();
    const received = [];
    const volatileReceived = [];
    const sock = {
      id,
      data: {},
      handshake: { headers: {}, address: '127.0.0.1' },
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

async function setupRoom({ hostTokenId = null, guestTokenId = null }) {
  const registry = new GameRegistry(path.join(__dirname, '..', 'server', 'games'));
  const rooms = new HubRoomManager(registry);
  const { io, connect, roomEmits } = createFakeIo();
  const { timerInterval, voiceDisconnectTimers, destroyRateLimiters } = attachSocketHandlers(io, rooms, null, {
    verifyIdToken: mockVerifyIdToken,
  });

  const s0 = connect('sock-host');
  const s1 = connect('sock-guest');
  let code = '';
  let hostToken = '';
  let guestToken = '';

  await s0.trigger('room:create', { name: 'Host', avatar: '🦊', idToken: hostTokenId }, (res) => {
    assert.equal(res.ok, true);
    code = res.state.code;
    hostToken = res.token;
  });

  await s1.trigger('room:join', { code, name: 'Guest', avatar: '🐰', idToken: guestTokenId }, (res) => {
    assert.equal(res.ok, true);
    guestToken = res.token;
  });

  function cleanup() {
    clearInterval(timerInterval);
    destroyRateLimiters();
    for (const t of voiceDisconnectTimers.values()) clearTimeout(t);
  }

  return { registry, rooms, s0, s1, code, hostToken, guestToken, roomEmits, cleanup };
}

test('hub:chat rejects guests with AUTH_REQUIRED and allows signed-in players', async () => {
  const ctx = await setupRoom({ hostTokenId: 'tok-host', guestTokenId: null });
  try {
    let guestRes = null;
    await ctx.s1.trigger('hub:chat', { code: ctx.code, token: ctx.guestToken, text: 'hello' }, (res) => {
      guestRes = res;
    });
    assert.equal(guestRes.ok, false);
    assert.equal(guestRes.code, 'AUTH_REQUIRED');
    assert.equal(ctx.roomEmits.filter((e) => e.ev === 'hub:chat').length, 0);

    let hostRes = null;
    await ctx.s0.trigger('hub:chat', { code: ctx.code, token: ctx.hostToken, text: 'hi there' }, (res) => {
      hostRes = res;
    });
    assert.equal(hostRes.ok, true);
    const chatEmits = ctx.roomEmits.filter((e) => e.ev === 'hub:chat');
    assert.equal(chatEmits.length, 1);
    assert.equal(chatEmits[0].payload.message.text, 'hi there');
  } finally {
    ctx.cleanup();
  }
});

test('playlist:start rejects guests with AUTH_REQUIRED; signed-in host can start and guest can next/end', async () => {
  const ctx = await setupRoom({ hostTokenId: 'tok-host', guestTokenId: null });
  try {
    const gameIds = ctx.registry.listMeta().slice(0, 2).map((g) => g.id);
    assert.ok(gameIds.length >= 2, 'need at least 2 registered games for playlist test');

    let guestStartRes = null;
    await ctx.s1.trigger('playlist:start', { code: ctx.code, token: ctx.guestToken, gameIds }, (res) => {
      guestStartRes = res;
    });
    assert.equal(guestStartRes.ok, false);
    assert.equal(guestStartRes.code, 'AUTH_REQUIRED');

    let hostStartRes = null;
    await ctx.s0.trigger('playlist:start', { code: ctx.code, token: ctx.hostToken, gameIds }, (res) => {
      hostStartRes = res;
    });
    assert.equal(hostStartRes.ok, true);

    // Simulate current game finished so playlist:next advances cleanly
    const room = ctx.rooms.getRoom(ctx.code);
    room.status = 'finished';

    let guestNextRes = null;
    ctx.s1.trigger('playlist:next', { code: ctx.code, token: ctx.guestToken }, (res) => {
      guestNextRes = res;
    });
    assert.equal(guestNextRes.ok, true);
    assert.equal(guestNextRes.ended, false);

    let guestEndRes = null;
    ctx.s1.trigger('playlist:end', { code: ctx.code, token: ctx.guestToken }, (res) => {
      guestEndRes = res;
    });
    assert.equal(guestEndRes.ok, true);
  } finally {
    ctx.cleanup();
  }
});

test('voice signaling/relay events reject guests with AUTH_REQUIRED and do not relay', async () => {
  const ctx = await setupRoom({ hostTokenId: 'tok-host', guestTokenId: null });
  try {
    const gatedCalls = [
      ['voice:invite', { code: ctx.code, token: ctx.guestToken }],
      ['voice:accept', { code: ctx.code, token: ctx.guestToken }],
      ['voice:offer', { code: ctx.code, token: ctx.guestToken, sdp: { type: 'offer', sdp: 'v=0' } }],
      ['voice:answer', { code: ctx.code, token: ctx.guestToken, sdp: { type: 'answer', sdp: 'v=0' } }],
      ['voice:ice', { code: ctx.code, token: ctx.guestToken, candidate: { candidate: 'a=1' } }],
      ['voice:relayStart', { code: ctx.code, token: ctx.guestToken, sampleRate: 16000 }],
      ['voice:pcm', { code: ctx.code, token: ctx.guestToken, pcm: Buffer.alloc(640), sampleRate: 16000 }],
    ];

    const hostReceivedBefore = ctx.s0.received.length;
    const hostVolatileBefore = ctx.s0.volatileReceived.length;

    for (const [ev, payload] of gatedCalls) {
      let cbRes = null;
      await ctx.s1.trigger(ev, payload, (res) => {
        cbRes = res;
      });
      assert.equal(cbRes?.ok, false, `${ev} should reject guest`);
      assert.equal(cbRes?.code, 'AUTH_REQUIRED', `${ev} should return AUTH_REQUIRED`);
    }

    assert.equal(ctx.s0.received.length, hostReceivedBefore, 'no gated voice event should be relayed to host');
    assert.equal(ctx.s0.volatileReceived.length, hostVolatileBefore, 'no gated PCM should be relayed to host');
  } finally {
    ctx.cleanup();
  }
});

test('voice:invite, voice:relayStart, and voice:pcm succeed for signed-in player', async () => {
  const ctx = await setupRoom({ hostTokenId: 'tok-host', guestTokenId: 'tok-guest' });
  try {
    let inviteRes = null;
    await ctx.s0.trigger('voice:invite', { code: ctx.code, token: ctx.hostToken }, (res) => {
      inviteRes = res;
    });
    assert.equal(inviteRes.ok, true);
    assert.ok(ctx.s1.received.some((m) => m.ev === 'voice:invite'));

    await ctx.s0.trigger('voice:relayStart', { code: ctx.code, token: ctx.hostToken, sampleRate: 16000 });
    assert.ok(ctx.s1.received.some((m) => m.ev === 'voice:relayStart'));

    await ctx.s0.trigger('voice:pcm', { code: ctx.code, token: ctx.hostToken, pcm: Buffer.alloc(640), sampleRate: 16000 });
    assert.equal(ctx.s1.volatileReceived.filter((m) => m.ev === 'voice:pcm').length, 1);
  } finally {
    ctx.cleanup();
  }
});

test('guests can still send hub:reaction, voice:decline, and voice:leave', async () => {
  const ctx = await setupRoom({ hostTokenId: 'tok-host', guestTokenId: null });
  try {
    let reactionRes = null;
    ctx.s1.trigger('hub:reaction', { code: ctx.code, item: '❤️' }, (res) => {
      reactionRes = res;
    });
    assert.equal(reactionRes.ok, true);
    assert.equal(ctx.roomEmits.filter((e) => e.ev === 'hub:reaction').length, 1);

    let declineRes = null;
    ctx.s1.trigger('voice:decline', { code: ctx.code, token: ctx.guestToken }, (res) => {
      declineRes = res;
    });
    assert.equal(declineRes.ok, true);
    assert.ok(ctx.s0.received.some((m) => m.ev === 'voice:decline'));

    ctx.s1.trigger('voice:leave', { code: ctx.code, token: ctx.guestToken });
    assert.ok(ctx.s0.received.some((m) => m.ev === 'voice:leave'));
  } finally {
    ctx.cleanup();
  }
});

test('room:createBot and room:addBot reject guests with AUTH_REQUIRED and allow signed-in players', async () => {
  const ctx = await setupRoom({ hostTokenId: null, guestTokenId: null });
  try {
    let createGuestRes = null;
    await ctx.s0.trigger('room:createBot', { name: 'Guest', avatar: '🦊', difficulty: 'medium' }, (res) => {
      createGuestRes = res;
    });
    assert.equal(createGuestRes.ok, false);
    assert.equal(createGuestRes.code, 'AUTH_REQUIRED');

    let addBotGuestRes = null;
    await ctx.s0.trigger('room:addBot', { code: ctx.code, token: ctx.hostToken, difficulty: 'medium' }, (res) => {
      addBotGuestRes = res;
    });
    assert.equal(addBotGuestRes.ok, false);
    assert.equal(addBotGuestRes.code, 'AUTH_REQUIRED');

    let createAuthedRes = null;
    await ctx.s0.trigger('room:createBot', { name: 'Signed', avatar: '🦊', idToken: 'tok-signed', difficulty: 'medium' }, (res) => {
      createAuthedRes = res;
    });
    assert.equal(createAuthedRes.ok, true);
    assert.equal(createAuthedRes.state.isBotRoom, true);
  } finally {
    ctx.cleanup();
  }
});

test('late auth hydration via idToken syncs uid on hub:chat and voice:* without leaking uid or idToken to partner', async () => {
  const ctx = await setupRoom({ hostTokenId: null, guestTokenId: null });
  try {
    let chatRes = null;
    await ctx.s0.trigger('hub:chat', { code: ctx.code, token: ctx.hostToken, idToken: 'tok-late-host', text: 'hey!' }, (res) => {
      chatRes = res;
    });
    assert.equal(chatRes.ok, true);
    assert.equal(ctx.rooms.getRoom(ctx.code).players[0].uid, 'uid-late-host');
    assert.equal(ctx.roomEmits.filter((e) => e.ev === 'hub:chat').length, 1);

    let inviteRes = null;
    await ctx.s1.trigger('voice:invite', { code: ctx.code, token: ctx.guestToken, idToken: 'tok-late-guest' }, (res) => {
      inviteRes = res;
    });
    assert.equal(inviteRes.ok, true);
    assert.equal(ctx.rooms.getRoom(ctx.code).players[1].uid, 'uid-late-guest');

    const inviteEvt = ctx.s0.received.find((m) => m.ev === 'voice:invite');
    assert.ok(inviteEvt, 'host should receive voice:invite');
    assert.equal(inviteEvt.payload.uid, undefined, 'uid must not be forwarded in voice relay payload');
    assert.equal(inviteEvt.payload.idToken, undefined, 'idToken must not be forwarded in voice relay payload');

    await ctx.s1.trigger('voice:pcm', { code: ctx.code, token: ctx.guestToken, idToken: 'tok-late-guest', pcm: Buffer.alloc(640), sampleRate: 16000 });
    assert.equal(ctx.s0.volatileReceived.length, 1);
    assert.equal(ctx.s0.volatileReceived[0].payload.uid, undefined);
    assert.equal(ctx.s0.volatileReceived[0].payload.idToken, undefined);
  } finally {
    ctx.cleanup();
  }
});

test('room:join reconnect with null uid preserves existing uid; clearUid clears it explicitly', async () => {
  const ctx = await setupRoom({ hostTokenId: 'tok-host', guestTokenId: null });
  try {
    const s0Reconnect = ctx.s0;
    let resKeep = null;
    await s0Reconnect.trigger('room:join', { code: ctx.code, token: ctx.hostToken, uid: null }, (res) => {
      resKeep = res;
    });
    assert.equal(resKeep.ok, true);
    assert.equal(ctx.rooms.getRoom(ctx.code).players[0].uid, 'uid-host', 'null uid on reconnect must not erase signed-in uid');

    let resClear = null;
    await s0Reconnect.trigger('room:join', { code: ctx.code, token: ctx.hostToken, uid: null, clearUid: true }, (res) => {
      resClear = res;
    });
    assert.equal(resClear.ok, true);
    assert.equal(ctx.rooms.getRoom(ctx.code).players[0].uid, null, 'explicit clearUid must clear uid');
    assert.equal(s0Reconnect.data.verifiedUid, null, 'explicit clearUid must clear socket verifiedUid');
  } finally {
    ctx.cleanup();
  }
});
