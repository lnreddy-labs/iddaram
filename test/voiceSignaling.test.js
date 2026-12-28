'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { GameRegistry } = require('../server/gameRegistry');
const { HubRoomManager } = require('../server/roomManager');
const { attachSocketHandlers } = require('../server/socketHandlers');

const MOCK_TOKENS = new Map([
  ['tok-hari', { uid: 'uid-hari' }],
]);

async function mockVerifyIdToken(token) {
  return MOCK_TOKENS.get(token) || null;
}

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

  return { io, connect, sockets };
}

test('voice:relayStart and voice:pcm recover auth via {code, token} and use volatile PCM delivery', async () => {
  const registry = new GameRegistry('/nonexistent');
  const rooms = new HubRoomManager(registry);
  const { io, connect } = createFakeIo();
  const { timerInterval, voiceDisconnectTimers, destroyRateLimiters } = attachSocketHandlers(io, rooms, null, {
    verifyIdToken: mockVerifyIdToken,
  });

  try {
    const s0 = connect('sock-0');
    const s1 = connect('sock-1');

    let roomCode = '';
    let p0Token = '';
    let p1Token = '';

    await s0.trigger('room:create', { name: 'Hari', avatar: '🦊', idToken: 'tok-hari' }, (res) => {
      assert.equal(res.ok, true);
      roomCode = res.state.code;
      p0Token = res.token;
    });

    await s1.trigger('room:join', { code: roomCode, name: 'Priya', avatar: '🐰' }, (res) => {
      assert.equal(res.ok, true);
      p1Token = res.token;
    });

    // Simulate s0 reconnecting on a fresh socket before room:join completes
    const s0New = connect('sock-0-reconnected');
    await s0New.trigger('voice:relayStart', { code: roomCode, token: p0Token, sampleRate: 16000 });

    const relayEvt = s1.received.find((m) => m.ev === 'voice:relayStart');
    assert.ok(relayEvt, 'partner should receive voice:relayStart via token fallback');
    assert.equal(relayEvt.payload.sampleRate, 16000);
    assert.equal(relayEvt.payload.fromSeat, 0);
    assert.equal(relayEvt.payload.token, undefined, 'token must never be forwarded to partner');

    // Send valid PCM chunk -> delivered via volatile channel
    const pcmBuf = Buffer.alloc(1280);
    s0New.trigger('voice:pcm', { code: roomCode, token: p0Token, pcm: pcmBuf, sampleRate: 16000 });
    assert.equal(s1.volatileReceived.length, 1);
    assert.equal(s1.volatileReceived[0].ev, 'voice:pcm');
    assert.equal(s1.volatileReceived[0].payload.sampleRate, 16000);
    assert.equal(s1.volatileReceived[0].payload.token, undefined);

    // Oversized PCM chunk is dropped
    s0New.trigger('voice:pcm', { code: roomCode, token: p0Token, pcm: Buffer.alloc(32768), sampleRate: 16000 });
    assert.equal(s1.volatileReceived.length, 1);

    assert.ok(p1Token);
  } finally {
    clearInterval(timerInterval);
    destroyRateLimiters();
    for (const t of voiceDisconnectTimers.values()) clearTimeout(t);
  }
});

test('transient disconnect does not immediately kill voice call; room:leave ends it immediately', async () => {
  const registry = new GameRegistry('/nonexistent');
  const rooms = new HubRoomManager(registry);
  const { io, connect } = createFakeIo();
  const { timerInterval, voiceDisconnectTimers, destroyRateLimiters } = attachSocketHandlers(io, rooms, null, {
    verifyIdToken: mockVerifyIdToken,
  });

  try {
    const s0 = connect('s0');
    const s1 = connect('s1');
    let code = '';
    let p0Token = '';
    let p1Token = '';

    await s0.trigger('room:create', { name: 'Hari' }, (res) => {
      code = res.state.code;
      p0Token = res.token;
    });
    await s1.trigger('room:join', { code, name: 'Priya' }, (res) => {
      p1Token = res.token;
    });

    // Brief disconnect on s0 should NOT immediately emit voice:leave to s1
    s0.trigger('disconnect');
    assert.equal(s1.received.filter((m) => m.ev === 'voice:leave').length, 0);
    assert.equal(voiceDisconnectTimers.size, 1);

    // Reconnecting with token cancels the grace timer cleanly
    const s0Back = connect('s0-back');
    await s0Back.trigger('room:join', { code, token: p0Token }, (res) => {
      assert.equal(res.ok, true);
    });
    assert.equal(voiceDisconnectTimers.size, 0);
    assert.equal(s1.received.filter((m) => m.ev === 'voice:leave').length, 0);

    // Explicit room:leave DOES immediately emit voice:leave
    s0Back.trigger('room:leave', { code, token: p0Token }, (res) => {
      assert.equal(res.ok, true);
    });
    const leaveEvts = s1.received.filter((m) => m.ev === 'voice:leave');
    assert.equal(leaveEvts.length, 1);
    assert.equal(leaveEvts[0].payload.reason, 'left_room');
    assert.ok(p1Token);
  } finally {
    clearInterval(timerInterval);
    destroyRateLimiters();
    for (const t of voiceDisconnectTimers.values()) clearTimeout(t);
  }
});
