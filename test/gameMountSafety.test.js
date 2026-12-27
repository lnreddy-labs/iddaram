'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');

class FakeClassList {
  constructor(node) {
    this.node = node;
    this.set = new Set();
  }
  syncFrom(str) {
    this.set = new Set(String(str || '').split(/\s+/).filter(Boolean));
  }
  add(...names) {
    for (const n of names) if (n) this.set.add(n);
    this.node._className = Array.from(this.set).join(' ');
  }
  remove(...names) {
    for (const n of names) this.set.delete(n);
    this.node._className = Array.from(this.set).join(' ');
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this.set.has(name)) this.set.delete(name);
      else this.set.add(name);
    } else if (force) {
      this.set.add(name);
    } else {
      this.set.delete(name);
    }
    this.node._className = Array.from(this.set).join(' ');
  }
  contains(name) {
    return this.set.has(name);
  }
}

class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName || 'div').toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.dataset = {};
    this.style = {
      setProperty() {},
      removeProperty() {},
    };
    this._className = '';
    this._textContent = '';
    this._innerHTML = '';
    this.classList = new FakeClassList(this);
    this.disabled = false;
  }
  get className() {
    return this._className;
  }
  set className(val) {
    this._className = String(val || '');
    this.classList.syncFrom(this._className);
  }
  get textContent() {
    return this._textContent;
  }
  set textContent(val) {
    this._textContent = String(val ?? '');
  }
  get innerHTML() {
    return this._innerHTML;
  }
  set innerHTML(val) {
    this._innerHTML = String(val ?? '');
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    const tagRe = /<([a-z0-9-]+)([^>]*)>/gi;
    let match;
    while ((match = tagRe.exec(this._innerHTML)) !== null) {
      const clsMatch = match[2].match(/class="([^"]+)"/i);
      if (clsMatch) {
        const stub = new FakeElement(match[1]);
        stub.className = clsMatch[1];
        this.appendChild(stub);
      }
    }
  }
  get offsetWidth() {
    return 100;
  }
  getBoundingClientRect() {
    return { x: 0, y: 0, width: 100, height: 100, top: 0, left: 0, right: 100, bottom: 100 };
  }
  setAttribute(k, v) {
    const s = String(v);
    this.attributes.set(k, s);
    if (k === 'class') this.className = s;
  }
  getAttribute(k) {
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  removeAttribute(k) {
    this.attributes.delete(k);
  }
  appendChild(child) {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) this.children.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  contains(node) {
    if (!node) return false;
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  addEventListener() {}
  removeEventListener() {}
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  querySelectorAll(selector) {
    const out = [];
    const visit = (node) => {
      for (const ch of node.children) {
        if (matchesSimple(ch, selector)) out.push(ch);
        visit(ch);
      }
    };
    visit(this);
    return out;
  }
  findByTag(tag) {
    const want = tag.toUpperCase();
    const out = [];
    const visit = (node) => {
      for (const ch of node.children) {
        if (ch.tagName === want) out.push(ch);
        visit(ch);
      }
    };
    visit(this);
    return out;
  }
}

function matchesSimple(el, selector) {
  if (selector.startsWith('.')) {
    return el.classList.contains(selector.slice(1));
  }
  return el.tagName === selector.toUpperCase();
}

function installFakeDom() {
  const prev = {
    document: global.document,
    window: global.window,
    localStorage: global.localStorage,
  };
  global.document = {
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (_ns, tag) => new FakeElement(tag),
    addEventListener() {},
    removeEventListener() {},
  };
  global.window = {
    addEventListener() {},
    removeEventListener() {},
  };
  global.localStorage = {
    getItem: () => null,
    setItem() {},
  };
  return () => {
    global.document = prev.document;
    global.window = prev.window;
    global.localStorage = prev.localStorage;
  };
}

function makeCtx(mySeat = 1) {
  return {
    mySeat,
    players: [
      { seat: 0, name: 'NR', avatar: '🐶' },
      { seat: 1, name: 'Bb', avatar: '🦊' },
    ],
    settings: {},
    audio: {},
    haptics() {},
    confetti() {},
    toast() {},
    sendAction: async () => ({ ok: true }),
  };
}

test('app.js syncGameMount serializes in-flight mounts and cancels stale loads', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
  assert.match(src, /mountingGameId:\s*null/);
  assert.match(src, /mountSeq:\s*0/);
  assert.match(src, /if\s*\(state\.mountingGameId === g\.id\)\s*return;/);
  assert.match(src, /if\s*\(seq !== state\.mountSeq \|\| state\.room\?\.game\?\.id !== g\.id\)\s*return;/);
});

test('Ludo board SVG is present even if mount() is called twice without unmount()', async () => {
  const restore = installFakeDom();
  try {
    const ludoServer = require('../server/games/ludo');
    const mod = (await import(pathToFileURL(path.join(ROOT, 'public/games/ludo/index.js')).href)).default;
    const gameState = ludoServer.serializeForPlayer(ludoServer.initState({ tokensPerPlayer: 2 }), 1);

    const container = new FakeElement('div');
    mod.mount(container, makeCtx(1), gameState);
    assert.equal(container.querySelectorAll('.ld-svg').length, 1, 'first mount renders board SVG');

    // Simulate wiped container + second mount without calling unmount()
    container.innerHTML = '';
    mod.mount(container, makeCtx(1), gameState);
    assert.equal(container.querySelectorAll('.ld-svg').length, 1, 'second mount still renders board SVG');
    mod.unmount();
  } finally {
    restore();
  }
});

test('Dots and Boxes SVG is present even if mount() is called twice without unmount()', async () => {
  const restore = installFakeDom();
  try {
    const dbServer = require('../server/games/dotsboxes');
    const mod = (await import(pathToFileURL(path.join(ROOT, 'public/games/dotsboxes/index.js')).href)).default;
    const gameState = dbServer.serializeForPlayer(dbServer.initState({ size: 4 }), 1);

    const container = new FakeElement('div');
    mod.mount(container, makeCtx(1), gameState);
    assert.equal(container.findByTag('svg').length, 1);

    container.innerHTML = '';
    mod.mount(container, makeCtx(1), gameState);
    assert.equal(container.findByTag('svg').length, 1);
    mod.unmount();
  } finally {
    restore();
  }
});

test('Mancala board DOM is present even if mount() is called twice without unmount()', async () => {
  const restore = installFakeDom();
  try {
    const mcServer = require('../server/games/mancala');
    const mod = (await import(pathToFileURL(path.join(ROOT, 'public/games/mancala/index.js')).href)).default;
    const gameState = mcServer.serializeForPlayer(mcServer.initState({}), 1);

    const container = new FakeElement('div');
    mod.mount(container, makeCtx(1), gameState);
    assert.equal(container.querySelectorAll('.mc-board').length, 1);

    container.innerHTML = '';
    mod.mount(container, makeCtx(1), gameState);
    assert.equal(container.querySelectorAll('.mc-board').length, 1);
    mod.unmount();
  } finally {
    restore();
  }
});

test('RPS, SOS, and Tic-Tac-Toe mount() calls unmount() and guards detached DOM', () => {
  for (const game of ['rps', 'sos', 'tictactoe']) {
    const src = fs.readFileSync(path.join(ROOT, 'public/games', game, 'index.js'), 'utf8');
    assert.match(src, /mount\([^)]*\)\s*\{\s*this\.unmount\(\);/, `${game} mount() should call this.unmount()`);
    assert.match(src, /\.contains\(dom\./, `${game} render() should verify cached dom is still attached`);
  }
});
