const SVG_NS = 'http://www.w3.org/2000/svg';
const GRID = 15;
const CELL = 40;
const BOARD_SIZE = GRID * CELL; // 600

const RING_SIZE = 52;
const HOME_STRETCH_START = 51;
const HOME_POS = 56;
const START_OFFSETS = [0, 26];
const SAFE_SQUARES = [0, 8, 13, 21, 26, 34, 39, 47];
const SAFE_SET = new Set(SAFE_SQUARES);

const STORAGE_COLOR_KEY = 'iddaram_ludo_color';

const COLOR_ORDER = ['red', 'blue', 'green', 'yellow', 'purple', 'pink'];
const COLOR_META = {
  red: {
    name: 'Ruby Red',
    short: 'Red',
    main: '#E13F3F',
    light: '#FF7575',
    dark: '#B22222',
    deep: '#7E1414',
    soft: '#FDECEC',
    softDark: 'rgba(225, 63, 63, 0.24)',
    rim: '#F9C4C4',
    glow: 'rgba(225, 63, 63, 0.36)',
    ink: '#FFFFFF',
  },
  blue: {
    name: 'Royal Blue',
    short: 'Blue',
    main: '#2563EB',
    light: '#6AA3FF',
    dark: '#1D4ED8',
    deep: '#12318E',
    soft: '#EAF2FF',
    softDark: 'rgba(37, 99, 235, 0.26)',
    rim: '#BDD6FF',
    glow: 'rgba(37, 99, 235, 0.34)',
    ink: '#FFFFFF',
  },
  green: {
    name: 'Emerald',
    short: 'Green',
    main: '#16A34A',
    light: '#57E089',
    dark: '#117E39',
    deep: '#0B5326',
    soft: '#E7F8EE',
    softDark: 'rgba(22, 163, 74, 0.25)',
    rim: '#B7ECCB',
    glow: 'rgba(22, 163, 74, 0.34)',
    ink: '#FFFFFF',
  },
  yellow: {
    name: 'Solar Gold',
    short: 'Gold',
    main: '#EAB308',
    light: '#FFE26A',
    dark: '#B88300',
    deep: '#7C5600',
    soft: '#FEF7DA',
    softDark: 'rgba(234, 179, 8, 0.24)',
    rim: '#F9E18D',
    glow: 'rgba(234, 179, 8, 0.38)',
    ink: '#4A3100',
  },
  purple: {
    name: 'Amethyst',
    short: 'Plum',
    main: '#8B5CF6',
    light: '#BE9CFF',
    dark: '#6D28D9',
    deep: '#4B169B',
    soft: '#F2ECFF',
    softDark: 'rgba(139, 92, 246, 0.26)',
    rim: '#D7C3FF',
    glow: 'rgba(139, 92, 246, 0.35)',
    ink: '#FFFFFF',
  },
  pink: {
    name: 'Rose',
    short: 'Rose',
    main: '#EC4899',
    light: '#FF8DC6',
    dark: '#BE185D',
    deep: '#880D40',
    soft: '#FDECF4',
    softDark: 'rgba(236, 72, 153, 0.25)',
    rim: '#FBC2DD',
    glow: 'rgba(236, 72, 153, 0.35)',
    ink: '#FFFFFF',
  },
};

const CLASSIC_FILLER_PRIORITY = ['green', 'blue', 'yellow', 'red', 'purple', 'pink'];

// Mirrors server/games/ludo.js exact 52-square clockwise ring [row, col]
const GLOBAL_PATH_COORDS = [
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  [7, 0],
  [6, 0], [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  [0, 7],
  [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
  [7, 14],
  [8, 14], [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
  [14, 7],
  [14, 6],
];

// 5-square colored home stretches (pos 51..55)
const HOME_STRETCH_COORDS = [
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]], // Seat 0 -> bottom
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],     // Seat 1 -> top
];

// Inner yard socket centers (grid units)
const YARD_PADS_4 = [
  [[10.9, 1.9], [10.9, 4.1], [13.1, 1.9], [13.1, 4.1]],
  [[1.9, 10.9], [1.9, 13.1], [4.1, 10.9], [4.1, 13.1]],
];

const YARD_PADS_2 = [
  [[12.0, 2.0], [12.0, 4.0]],
  [[3.0, 11.0], [3.0, 13.0]],
];

// Finished pawn spots inside each player's central home triangle
const HOME_SPOTS_4 = [
  [[8.48, 6.72], [8.48, 7.24], [8.48, 7.76], [8.48, 8.28]],
  [[6.62, 6.72], [6.62, 7.24], [6.62, 7.76], [6.62, 8.28]],
];

const HOME_SPOTS_2 = [
  [[8.44, 7.05], [8.44, 7.95]],
  [[6.66, 7.05], [6.66, 7.95]],
];

// Standard 3x3 grid pip positions for CSS 3D dice faces (1..6)
const FACE_PIPS = {
  1: ['c'],
  2: ['tl', 'br'],
  3: ['tl', 'c', 'br'],
  4: ['tl', 'tr', 'bl', 'br'],
  5: ['tl', 'tr', 'c', 'bl', 'br'],
  6: ['tl', 'tr', 'ml', 'mr', 'bl', 'br'],
};

// Exact rotations to bring each cube face forward (opposite faces sum to 7)
const FACE_ROTATIONS = {
  1: { x: 0, y: 0 },
  2: { x: -90, y: 0 },
  3: { x: 0, y: -90 },
  4: { x: 0, y: 90 },
  5: { x: 90, y: 0 },
  6: { x: 0, y: 180 },
};

let rootEl = null;
let hudEl = null;
let colorPopoverEl = null;
let bannerEl = null;
let boardHost = null;
let dockEl = null;
let cubeEl = null;
let cubeShadowEl = null;
let diceGlowEl = null;
let boardSvg = null;
let previewLayer = null;
let fxLayer = null;
let tokensLayer = null;
let tokenNodes = new Map();
let builtBoardSig = '';
let colorPopoverOpen = false;
let currentState = null;
let currentCtx = null;
let sending = false;
let displayTokens = null;
let displayDice = 6;
let rollToggle = false;
let animTimers = [];
let isAnimatingMove = false;
let lastRenderedMoveCount = -1;
let lastPositionsKey = '';
let lastAnimatedKey = '';

let boardClickHandler = null;
let boardKeyHandler = null;
let boardEnterHandler = null;
let boardLeaveHandler = null;
let dockClickHandler = null;
let hudClickHandler = null;
let docClickHandler = null;

function el(tag, attrs = {}, parent = null) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'className') node.className = v;
    else if (k === 'textContent') node.textContent = v;
    else if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  if (parent) parent.appendChild(node);
  return node;
}

function svgEl(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  if (parent) parent.appendChild(node);
  return node;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cloneTokens(tokens) {
  return [
    Array.isArray(tokens?.[0]) ? [...tokens[0]] : [],
    Array.isArray(tokens?.[1]) ? [...tokens[1]] : [],
  ];
}

function schedule(fn, ms) {
  const id = setTimeout(() => {
    animTimers = animTimers.filter((t) => t !== id);
    fn();
  }, ms);
  animTimers.push(id);
  return id;
}

function clearAnimTimers() {
  for (const id of animTimers) clearTimeout(id);
  animTimers = [];
  isAnimatingMove = false;
}

function getColors(state) {
  if (Array.isArray(state?.colors) && state.colors.length === 2) {
    const c0 = COLOR_META[state.colors[0]] ? state.colors[0] : 'red';
    const c1 = COLOR_META[state.colors[1]] && state.colors[1] !== c0 ? state.colors[1] : (c0 === 'yellow' ? 'red' : 'yellow');
    return [c0, c1];
  }
  return ['red', 'yellow'];
}

function getFillerColors(activeColors) {
  const taken = new Set(activeColors);
  const avail = CLASSIC_FILLER_PRIORITY.filter((c) => !taken.has(c));
  return [avail[0] || 'green', avail[1] || 'blue'];
}

function applyRootColorVars(state) {
  if (!rootEl) return;
  const [c0, c1] = getColors(state);
  const m0 = COLOR_META[c0];
  const m1 = COLOR_META[c1];
  const vars = {
    '--ld-p0': m0.main,
    '--ld-p0-light': m0.light,
    '--ld-p0-dark': m0.dark,
    '--ld-p0-deep': m0.deep,
    '--ld-p0-soft': m0.soft,
    '--ld-p0-soft-dark': m0.softDark,
    '--ld-p0-rim': m0.rim,
    '--ld-p0-glow': m0.glow,
    '--ld-p0-ink': m0.ink,
    '--ld-p1': m1.main,
    '--ld-p1-light': m1.light,
    '--ld-p1-dark': m1.dark,
    '--ld-p1-deep': m1.deep,
    '--ld-p1-soft': m1.soft,
    '--ld-p1-soft-dark': m1.softDark,
    '--ld-p1-rim': m1.rim,
    '--ld-p1-glow': m1.glow,
    '--ld-p1-ink': m1.ink,
  };
  for (const [k, v] of Object.entries(vars)) {
    rootEl.style.setProperty(k, v);
  }
  rootEl.dataset.c0 = c0;
  rootEl.dataset.c1 = c1;
}

function getPlayer(ctx, seat) {
  const fallback = seat === 0
    ? { seat: 0, name: 'Player 1', avatar: '🦊' }
    : { seat: 1, name: 'Player 2', avatar: '🐰' };
  const p = ctx?.players?.[seat];
  return p ? { ...fallback, ...p } : fallback;
}

function getGlobalIndex(seat, pos) {
  if (pos < 0 || pos >= HOME_STRETCH_START) return null;
  return (START_OFFSETS[seat] + pos) % RING_SIZE;
}

function getTokenCenter(seat, tokenIdx, pos, count) {
  if (pos === -1) {
    const pads = count === 2 ? YARD_PADS_2 : YARD_PADS_4;
    const [r, c] = pads[seat][tokenIdx] || pads[seat][0];
    return { x: c * CELL, y: r * CELL, key: `yard-${seat}-${tokenIdx}` };
  }
  if (pos === HOME_POS) {
    const spots = count === 2 ? HOME_SPOTS_2 : HOME_SPOTS_4;
    const [r, c] = spots[seat][tokenIdx] || spots[seat][0];
    return { x: c * CELL, y: r * CELL, key: `home-${seat}-${tokenIdx}` };
  }
  if (pos >= HOME_STRETCH_START) {
    const [r, c] = HOME_STRETCH_COORDS[seat][pos - HOME_STRETCH_START];
    return { x: (c + 0.5) * CELL, y: (r + 0.5) * CELL, key: `stretch-${seat}-${pos}` };
  }
  const gIdx = getGlobalIndex(seat, pos);
  const [r, c] = GLOBAL_PATH_COORDS[gIdx];
  return { x: (c + 0.5) * CELL, y: (r + 0.5) * CELL, key: `ring-${gIdx}` };
}

function getStackOffsets(count) {
  if (count <= 1) return [{ dx: 0, dy: 0, scale: 1 }];
  if (count === 2) return [{ dx: -9, dy: 0, scale: 0.84 }, { dx: 9, dy: 0, scale: 0.84 }];
  if (count === 3) {
    return [
      { dx: 0, dy: -7, scale: 0.78 },
      { dx: -9, dy: 6, scale: 0.78 },
      { dx: 9, dy: 6, scale: 0.78 },
    ];
  }
  if (count === 4) {
    return [
      { dx: -9, dy: -7, scale: 0.72 },
      { dx: 9, dy: -7, scale: 0.72 },
      { dx: -9, dy: 7, scale: 0.72 },
      { dx: 9, dy: 7, scale: 0.72 },
    ];
  }
  const radius = 10.5;
  return Array.from({ length: count }, (_, i) => {
    const angle = (Math.PI * 2 * i) / count - Math.PI / 2;
    return { dx: Math.cos(angle) * radius, dy: Math.sin(angle) * radius, scale: 0.66 };
  });
}

function starPoints(cx, cy, outerR, innerR, spikes = 8) {
  const pts = [];
  const total = spikes * 2;
  for (let i = 0; i < total; i += 1) {
    const angle = (Math.PI / spikes) * i - Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push(`${(cx + Math.cos(angle) * r).toFixed(1)},${(cy + Math.sin(angle) * r).toFixed(1)}`);
  }
  return pts.join(' ');
}

function countHome(tokens) {
  return Array.isArray(tokens) ? tokens.filter((p) => p === HOME_POS).length : 0;
}

function savePreferredColor(color) {
  try {
    localStorage.setItem(STORAGE_COLOR_KEY, color);
  } catch (_) {}
}

function miniPawnSvg(colorKey) {
  const m = COLOR_META[colorKey] || COLOR_META.red;
  return `<svg class="ld-mini-pawn" viewBox="0 0 28 32" aria-hidden="true">
    <ellipse cx="14" cy="27.5" rx="9" ry="3.2" fill="rgba(0,0,0,0.2)"/>
    <path d="M 6.5 25 C 7 18, 10.2 15.5, 11.2 11.5 L 16.8 11.5 C 17.8 15.5, 21 18, 21.5 25 C 21.6 27.6, 18.2 28.8, 14 28.8 C 9.8 28.8, 6.4 27.6, 6.5 25 Z" fill="${m.main}" stroke="#fff" stroke-width="1.8"/>
    <circle cx="14" cy="8.5" r="5.6" fill="${m.light}" stroke="#fff" stroke-width="1.8"/>
    <circle cx="12.2" cy="6.8" r="1.8" fill="rgba(255,255,255,0.75)"/>
  </svg>`;
}

function renderColorPopover(state, ctx) {
  if (!colorPopoverEl) return;
  if (!colorPopoverOpen || state.status !== 'playing') {
    colorPopoverEl.classList.add('is-hidden');
    return;
  }
  const mySeat = ctx?.mySeat ?? 0;
  const oppSeat = mySeat === 0 ? 1 : 0;
  const colors = getColors(state);
  const myColor = colors[mySeat];
  const oppColor = colors[oppSeat];
  const oppPlayer = getPlayer(ctx, oppSeat);

  colorPopoverEl.classList.remove('is-hidden');
  colorPopoverEl.innerHTML = `
    <div class="ld-color-pop-head">
      <span>Pick your pawn color</span>
      <button type="button" class="ld-color-pop-close" data-action="close-colors" aria-label="Close color picker">✕</button>
    </div>
    <div class="ld-color-swatches">
      ${COLOR_ORDER.map((c) => {
        const m = COLOR_META[c];
        const isMine = c === myColor;
        const isOpp = c === oppColor;
        return `<button
          type="button"
          class="ld-color-swatch${isMine ? ' is-mine' : ''}${isOpp ? ' is-taken' : ''}"
          data-color="${c}"
          style="--sw:${m.main};--sw-light:${m.light};--sw-dark:${m.dark};--sw-ink:${m.ink};"
          title="${isOpp ? `${oppPlayer.name} is using ${m.name}` : m.name}"
          aria-label="${isOpp ? `${m.name} (taken by ${oppPlayer.name})` : `Select ${m.name}`}"
        >
          <span class="ld-swatch-orb">
            ${isMine ? '<span class="ld-swatch-check">✓</span>' : isOpp ? `<span class="ld-swatch-lock">${escapeHtml(oppPlayer.avatar || '🔒')}</span>` : ''}
          </span>
          <span class="ld-swatch-label">${escapeHtml(m.short)}</span>
        </button>`;
      }).join('')}
    </div>
  `;
}

function renderHud(state, ctx) {
  const p0 = getPlayer(ctx, 0);
  const p1 = getPlayer(ctx, 1);
  const colors = getColors(state);
  const mySeat = ctx?.mySeat ?? 0;
  const total = state.tokensPerPlayer || 4;
  const h0 = countHome(state.tokens?.[0]);
  const h1 = countHome(state.tokens?.[1]);
  const playing = state.status === 'playing';
  const activeSeat = playing ? state.turnSeat : null;

  const makePips = (homeCount, totalCount) =>
    Array.from({ length: totalCount }, (_, i) =>
      `<span class="ld-home-pip${i < homeCount ? ' is-filled' : ''}"></span>`
    ).join('');

  const colorChip = (seat) => {
    const isMe = seat === mySeat && playing;
    const m = COLOR_META[colors[seat]];
    if (!isMe) {
      return `<span class="ld-color-tag" title="${escapeHtml(m.name)}">${miniPawnSvg(colors[seat])}</span>`;
    }
    return `<button
      type="button"
      class="ld-color-btn${colorPopoverOpen ? ' is-open' : ''}"
      data-action="toggle-colors"
      title="Change your pawn color (${escapeHtml(m.name)})"
      aria-label="Change your pawn color"
    >
      ${miniPawnSvg(colors[seat])}
      <span class="ld-color-caret" aria-hidden="true">▾</span>
    </button>`;
  };

  hudEl.innerHTML = `
    <div class="ld-player-pill p0${activeSeat === 0 ? ' is-active' : ''}${state.winnerSeat === 0 ? ' is-winner' : ''}">
      <span class="ld-pill-avatar-wrap">
        <span class="ld-pill-avatar">${escapeHtml(p0.avatar || '🦊')}</span>
        ${activeSeat === 0 ? '<span class="ld-turn-dot"></span>' : ''}
      </span>
      <div class="ld-pill-info">
        <span class="ld-pill-top">
          <span class="ld-pill-name">${escapeHtml(p0.name)}</span>
          ${colorChip(0)}
        </span>
        <span class="ld-home-badge">
          <span class="ld-home-pips">${makePips(h0, total)}</span>
          <span>${h0}/${total}</span>
        </span>
      </div>
    </div>
    <div class="ld-vs-badge${playing ? ` p${state.turnSeat}` : ''}">
      ${playing
        ? (state.turnSeat === mySeat ? 'Your turn' : `${escapeHtml(getPlayer(ctx, state.turnSeat).name)}’s turn`)
        : 'Finished'}
    </div>
    <div class="ld-player-pill p1${activeSeat === 1 ? ' is-active' : ''}${state.winnerSeat === 1 ? ' is-winner' : ''}">
      <div class="ld-pill-info align-end">
        <span class="ld-pill-top">
          ${colorChip(1)}
          <span class="ld-pill-name">${escapeHtml(p1.name)}</span>
        </span>
        <span class="ld-home-badge">
          <span>${h1}/${total}</span>
          <span class="ld-home-pips">${makePips(h1, total)}</span>
        </span>
      </div>
      <span class="ld-pill-avatar-wrap">
        <span class="ld-pill-avatar">${escapeHtml(p1.avatar || '🐰')}</span>
        ${activeSeat === 1 ? '<span class="ld-turn-dot"></span>' : ''}
      </span>
    </div>
  `;

  renderColorPopover(state, ctx);
}

function renderBanner(state, ctx, override = null) {
  if (override) {
    bannerEl.className = override.cls;
    bannerEl.innerHTML = `<span class="ld-banner-icon">${override.icon}</span><span>${escapeHtml(override.text)}</span>`;
    return;
  }

  const mySeat = ctx?.mySeat ?? 0;
  const ev = state.lastEvent;
  let text = '';
  let cls = 'ld-banner';
  let icon = '';

  if (state.status === 'finished') {
    const winner = getPlayer(ctx, state.winnerSeat);
    icon = '🏆';
    text = state.winnerSeat === mySeat
      ? 'Victory! Every pawn made it home!'
      : `${winner.name} brought every pawn home!`;
    cls += ` p${state.winnerSeat} is-pop`;
  } else if (ev?.type === 'roll' && ev.forfeited) {
    const who = getPlayer(ctx, ev.seat);
    icon = '😅';
    text = ev.seat === mySeat
      ? 'Three 6s in a row — turn forfeited!'
      : `${who.name} rolled three 6s — your turn!`;
    cls += ' is-warn is-pop';
  } else if (ev?.type === 'roll' && ev.passed) {
    const who = getPlayer(ctx, ev.seat);
    icon = '⏭️';
    text = ev.seat === mySeat
      ? `Rolled ${ev.dice} — no moves, turn passed`
      : `${who.name} rolled ${ev.dice} with no moves — your turn!`;
    cls += ' is-neutral is-pop';
  } else if (ev?.captured?.length) {
    const who = getPlayer(ctx, ev.seat);
    icon = '💥';
    text = ev.seat === mySeat
      ? `Captured! Sent ${ev.captured.length > 1 ? `${ev.captured.length} pawns` : 'a pawn'} back — bonus roll!`
      : `${who.name} bumped your pawn — bonus roll!`;
    cls += ` p${ev.seat} is-pop`;
  } else if (ev?.reachedHome) {
    const who = getPlayer(ctx, ev.seat);
    icon = '🏠';
    text = ev.seat === mySeat
      ? 'Pawn reached home! Bonus roll!'
      : `${who.name} brought a pawn home — bonus roll!`;
    cls += ` p${ev.seat} is-pop`;
  } else if (ev?.bonusTurn && ev.bonusReason === 'six') {
    const who = getPlayer(ctx, ev.seat);
    icon = '✨';
    text = ev.autoMoved
      ? (ev.seat === mySeat ? 'Rolled 6 · auto-moved! Bonus roll!' : `${who.name} rolled 6 · bonus roll!`)
      : (ev.seat === mySeat ? 'Rolled a 6 — bonus roll!' : `${who.name} gets a bonus roll!`);
    cls += ` p${ev.seat} is-pop`;
  } else if (ev?.autoMoved) {
    const who = getPlayer(ctx, ev.seat);
    icon = '⚡';
    text = ev.seat === mySeat
      ? `Rolled ${ev.dice} — auto-moved your pawn!`
      : `${who.name} rolled ${ev.dice} — moved automatically`;
    cls += ` p${ev.seat}`;
  } else if (state.phase === 'move' && state.turnSeat === mySeat) {
    icon = '👆';
    text = `Rolled ${state.dice} — pick a glowing pawn to move`;
    cls += ` p${mySeat}`;
  } else {
    bannerEl.className = 'ld-banner is-hidden';
    bannerEl.innerHTML = '';
    return;
  }

  bannerEl.className = cls;
  bannerEl.innerHTML = `<span class="ld-banner-icon">${icon}</span><span>${escapeHtml(text)}</span>`;
}

function buildDefs(svg) {
  const defs = svgEl('defs', {}, svg);

  // Soft board tile shadow
  const tileDrop = svgEl('filter', { id: 'ld-tile-shadow', x: '-10%', y: '-10%', width: '125%', height: '130%' }, defs);
  svgEl('feDropShadow', { dx: 0, dy: 1.4, stdDeviation: 1.1, 'flood-color': '#2B1F12', 'flood-opacity': '0.16' }, tileDrop);

  // Deep yard cushion shadow
  const cardDrop = svgEl('filter', { id: 'ld-card-shadow', x: '-15%', y: '-15%', width: '135%', height: '140%' }, defs);
  svgEl('feDropShadow', { dx: 0, dy: 4, stdDeviation: 4, 'flood-color': '#1A1410', 'flood-opacity': '0.2' }, cardDrop);

  // Medallion glow
  const medDrop = svgEl('filter', { id: 'ld-med-shadow', x: '-30%', y: '-30%', width: '160%', height: '160%' }, defs);
  svgEl('feDropShadow', { dx: 0, dy: 3, stdDeviation: 3, 'flood-color': '#1A1410', 'flood-opacity': '0.28' }, medDrop);

  // Board wood/walnut frame gradient
  const frameGrad = svgEl('linearGradient', { id: 'ld-frame-grad', x1: '0%', y1: '0%', x2: '100%', y2: '100%' }, defs);
  svgEl('stop', { offset: '0%', 'stop-color': '#EFE5D5' }, frameGrad);
  svgEl('stop', { offset: '55%', 'stop-color': '#E3D4BE' }, frameGrad);
  svgEl('stop', { offset: '100%', 'stop-color': '#D2BF9F' }, frameGrad);

  const darkFrameGrad = svgEl('linearGradient', { id: 'ld-frame-grad-dark', x1: '0%', y1: '0%', x2: '100%', y2: '100%' }, defs);
  svgEl('stop', { offset: '0%', 'stop-color': '#353944' }, darkFrameGrad);
  svgEl('stop', { offset: '100%', 'stop-color': '#21242C' }, darkFrameGrad);

  // Golden star metallic gradient
  const goldGrad = svgEl('linearGradient', { id: 'ld-gold-grad', x1: '0%', y1: '0%', x2: '100%', y2: '100%' }, defs);
  svgEl('stop', { offset: '0%', 'stop-color': '#FFE680' }, goldGrad);
  svgEl('stop', { offset: '50%', 'stop-color': '#E8A920' }, goldGrad);
  svgEl('stop', { offset: '100%', 'stop-color': '#B6770E' }, goldGrad);

  // Center jewel badge
  const jewelGrad = svgEl('radialGradient', { id: 'ld-jewel-grad', cx: '38%', cy: '32%', r: '70%' }, defs);
  svgEl('stop', { offset: '0%', 'stop-color': '#FFFDF7' }, jewelGrad);
  svgEl('stop', { offset: '65%', 'stop-color': '#F8EBD0' }, jewelGrad);
  svgEl('stop', { offset: '100%', 'stop-color': '#E6D0A3' }, jewelGrad);

  // Recessed socket radial inner shadow
  const socketGrad = svgEl('radialGradient', { id: 'ld-socket-grad', cx: '50%', cy: '35%', r: '62%' }, defs);
  svgEl('stop', { offset: '0%', 'stop-color': '#FFFFFF', 'stop-opacity': '0.96' }, socketGrad);
  svgEl('stop', { offset: '70%', 'stop-color': '#F2ECE2', 'stop-opacity': '0.96' }, socketGrad);
  svgEl('stop', { offset: '100%', 'stop-color': '#D7CBB8', 'stop-opacity': '1' }, socketGrad);

  // Generate rich enamel gradients for every color option
  for (const key of COLOR_ORDER) {
    const m = COLOR_META[key];

    const yardGrad = svgEl('linearGradient', { id: `ld-yard-${key}`, x1: '0%', y1: '0%', x2: '100%', y2: '100%' }, defs);
    svgEl('stop', { offset: '0%', 'stop-color': m.light }, yardGrad);
    svgEl('stop', { offset: '48%', 'stop-color': m.main }, yardGrad);
    svgEl('stop', { offset: '100%', 'stop-color': m.dark }, yardGrad);

    const triGrad = svgEl('radialGradient', { id: `ld-tri-${key}`, cx: '45%', cy: '40%', r: '80%' }, defs);
    svgEl('stop', { offset: '0%', 'stop-color': m.light }, triGrad);
    svgEl('stop', { offset: '55%', 'stop-color': m.main }, triGrad);
    svgEl('stop', { offset: '100%', 'stop-color': m.dark }, triGrad);

    const laneGrad = svgEl('linearGradient', { id: `ld-lane-${key}`, x1: '0%', y1: '0%', x2: '0%', y2: '100%' }, defs);
    svgEl('stop', { offset: '0%', 'stop-color': m.light }, laneGrad);
    svgEl('stop', { offset: '100%', 'stop-color': m.main }, laneGrad);

    const pawnBodyGrad = svgEl('linearGradient', { id: `ld-pawn-body-${key}`, x1: '18%', y1: '0%', x2: '88%', y2: '100%' }, defs);
    svgEl('stop', { offset: '0%', 'stop-color': m.light }, pawnBodyGrad);
    svgEl('stop', { offset: '42%', 'stop-color': m.main }, pawnBodyGrad);
    svgEl('stop', { offset: '86%', 'stop-color': m.dark }, pawnBodyGrad);
    svgEl('stop', { offset: '100%', 'stop-color': m.deep }, pawnBodyGrad);

    const pawnHeadGrad = svgEl('radialGradient', { id: `ld-pawn-head-${key}`, cx: '34%', cy: '28%', r: '72%' }, defs);
    svgEl('stop', { offset: '0%', 'stop-color': '#FFFFFF', 'stop-opacity': '0.92' }, pawnHeadGrad);
    svgEl('stop', { offset: '26%', 'stop-color': m.light }, pawnHeadGrad);
    svgEl('stop', { offset: '70%', 'stop-color': m.main }, pawnHeadGrad);
    svgEl('stop', { offset: '100%', 'stop-color': m.deep }, pawnHeadGrad);

    const pawnBaseGrad = svgEl('linearGradient', { id: `ld-pawn-base-${key}`, x1: '0%', y1: '0%', x2: '0%', y2: '100%' }, defs);
    svgEl('stop', { offset: '0%', 'stop-color': m.main }, pawnBaseGrad);
    svgEl('stop', { offset: '100%', 'stop-color': m.deep }, pawnBaseGrad);
  }
}

function drawCornerYard(parent, { seat, rowStart, colStart, colorKey, isActivePlayer, count, player }) {
  const x = colStart * CELL;
  const y = rowStart * CELL;
  const w = 6 * CELL;
  const m = COLOR_META[colorKey] || COLOR_META.red;

  const g = svgEl('g', {
    class: `ld-yard${isActivePlayer ? ` p${seat} is-active-yard` : ' is-filler'}`,
  }, parent);

  // Outer rich enamel bevel
  svgEl('rect', {
    class: 'ld-yard-bg',
    x: x + 3,
    y: y + 3,
    width: w - 6,
    height: w - 6,
    rx: 18,
    fill: `url(#ld-yard-${colorKey})`,
    opacity: isActivePlayer ? '1' : '0.42',
  }, g);

  // Glossy diagonal sheen overlay on active yards
  if (isActivePlayer) {
    svgEl('path', {
      d: `M ${x + 20} ${y + 3} L ${x + w - 22} ${y + 3} Q ${x + w - 3} ${y + 3} ${x + w - 3} ${y + 22} L ${x + w - 3} ${y + 62} Q ${x + w * 0.45} ${y + 34} ${x + 3} ${y + 92} L ${x + 3} ${y + 22} Q ${x + 3} ${y + 3} ${x + 20} ${y + 3} Z`,
      fill: '#FFFFFF',
      opacity: '0.16',
    }, g);
  }

  // Inner cushion card
  const inset = isActivePlayer ? 28 : 34;
  svgEl('rect', {
    class: 'ld-yard-card',
    x: x + inset,
    y: y + inset,
    width: w - inset * 2,
    height: w - inset * 2,
    rx: 24,
    filter: isActivePlayer ? 'url(#ld-card-shadow)' : undefined,
    opacity: isActivePlayer ? '1' : '0.84',
  }, g);

  if (!isActivePlayer) {
    // Classic muted ornamental 4-socket motif on unused corners so board feels authentic
    const cx = x + w / 2;
    const cy = y + w / 2;
    svgEl('circle', {
      cx,
      cy,
      r: 52,
      fill: 'none',
      stroke: m.main,
      'stroke-width': 2.2,
      'stroke-dasharray': '7 6',
      opacity: '0.28',
    }, g);
    const decoOffsets = [[-32, -32], [32, -32], [-32, 32], [32, 32]];
    for (const [dx, dy] of decoOffsets) {
      svgEl('circle', {
        cx: cx + dx,
        cy: cy + dy,
        r: 14,
        fill: m.soft,
        stroke: m.main,
        'stroke-width': 1.8,
        opacity: '0.45',
      }, g);
    }
    svgEl('polygon', {
      points: starPoints(cx, cy, 18, 8, 4),
      fill: m.main,
      opacity: '0.28',
    }, g);
    return;
  }

  // Player banner label integrated cleanly inside yard border
  const labelY = seat === 0 ? y + 16 : y + w - 15;
  const label = svgEl('text', {
    class: `ld-yard-label p${seat}`,
    x: x + w / 2,
    y: labelY,
    'text-anchor': 'middle',
    'dominant-baseline': 'central',
    fill: m.ink,
  }, g);
  label.textContent = (player?.name || `P${seat + 1}`).toUpperCase().slice(0, 14);

  // Recessed circular token sockets with crisp colored ring
  const pads = count === 2 ? YARD_PADS_2[seat] : YARD_PADS_4[seat];
  for (const [pr, pc] of pads) {
    const px = pc * CELL;
    const py = pr * CELL;
    svgEl('circle', {
      cx: px,
      cy: py,
      r: 23,
      fill: m.soft,
      stroke: m.main,
      'stroke-width': 3,
      opacity: '0.96',
    }, g);
    svgEl('circle', {
      cx: px,
      cy: py,
      r: 16.5,
      fill: 'url(#ld-socket-grad)',
      stroke: m.rim,
      'stroke-width': 1.6,
    }, g);
    // Subtle inner rim highlight
    svgEl('path', {
      d: `M ${px - 10} ${py - 7} A 13 13 0 0 1 ${px + 10} ${py - 7}`,
      fill: 'none',
      stroke: '#FFFFFF',
      'stroke-width': 1.8,
      'stroke-linecap': 'round',
      opacity: '0.7',
    }, g);
  }
}

function drawTrackBoard(svg, state, ctx) {
  const count = state.tokensPerPlayer || 4;
  const p0 = getPlayer(ctx, 0);
  const p1 = getPlayer(ctx, 1);
  const [c0, c1] = getColors(state);
  const [fTopLeft, fBotRight] = getFillerColors([c0, c1]);
  const m0 = COLOR_META[c0];
  const m1 = COLOR_META[c1];
  const mfL = COLOR_META[fTopLeft];
  const mfR = COLOR_META[fBotRight];

  buildDefs(svg);

  // Outer warm board bezel
  svgEl('rect', {
    class: 'ld-frame',
    x: 0,
    y: 0,
    width: BOARD_SIZE,
    height: BOARD_SIZE,
    rx: 22,
  }, svg);

  // Crisp inner track bed
  svgEl('rect', {
    class: 'ld-bed',
    x: 6,
    y: 6,
    width: BOARD_SIZE - 12,
    height: BOARD_SIZE - 12,
    rx: 18,
  }, svg);

  // 4 Corner Yards (full balanced classic board!)
  const yardsGroup = svgEl('g', { class: 'ld-yards' }, svg);
  drawCornerYard(yardsGroup, { seat: -1, rowStart: 0, colStart: 0, colorKey: fTopLeft, isActivePlayer: false, count, player: null });
  drawCornerYard(yardsGroup, { seat: 1, rowStart: 0, colStart: 9, colorKey: c1, isActivePlayer: true, count, player: p1 });
  drawCornerYard(yardsGroup, { seat: 0, rowStart: 9, colStart: 0, colorKey: c0, isActivePlayer: true, count, player: p0 });
  drawCornerYard(yardsGroup, { seat: -1, rowStart: 9, colStart: 9, colorKey: fBotRight, isActivePlayer: false, count, player: null });

  const cellsGroup = svgEl('g', { class: 'ld-cells' }, svg);

  // Subtle decorative left & right inert home lanes matching filler corners
  for (let c = 1; c <= 5; c += 1) {
    svgEl('rect', {
      class: 'ld-cell is-inert-lane',
      x: c * CELL + 2.2,
      y: 7 * CELL + 2.2,
      width: CELL - 4.4,
      height: CELL - 4.4,
      rx: 7,
      fill: mfL.soft,
      stroke: mfL.rim,
      opacity: '0.52',
    }, cellsGroup);
  }
  for (let c = 9; c <= 13; c += 1) {
    svgEl('rect', {
      class: 'ld-cell is-inert-lane',
      x: c * CELL + 2.2,
      y: 7 * CELL + 2.2,
      width: CELL - 4.4,
      height: CELL - 4.4,
      rx: 7,
      fill: mfR.soft,
      stroke: mfR.rim,
      opacity: '0.52',
    }, cellsGroup);
  }

  // Colored home stretches (Seat 0 bottom, Seat 1 top)
  HOME_STRETCH_COORDS.forEach((coords, seat) => {
    const colorKey = seat === 0 ? c0 : c1;
    const m = seat === 0 ? m0 : m1;
    coords.forEach(([r, c], idx) => {
      const cx = (c + 0.5) * CELL;
      const cy = (r + 0.5) * CELL;
      svgEl('rect', {
        class: `ld-cell is-stretch p${seat}`,
        x: c * CELL + 2,
        y: r * CELL + 2,
        width: CELL - 4,
        height: CELL - 4,
        rx: 7,
        fill: `url(#ld-lane-${colorKey})`,
        stroke: m.dark,
        'stroke-width': 1.15,
        filter: 'url(#ld-tile-shadow)',
      }, cellsGroup);

      // Glossy top sheen inside colored home lane tile
      svgEl('rect', {
        x: c * CELL + 4,
        y: r * CELL + 4,
        width: CELL - 8,
        height: 11,
        rx: 4,
        fill: '#FFFFFF',
        opacity: '0.24',
      }, cellsGroup);

      // Directional chevron pointing toward home center
      const dir = seat === 0 ? -1 : 1;
      svgEl('path', {
        d: `M ${cx - 6.5} ${cy - 2.5 * dir} L ${cx} ${cy + 4.5 * dir} L ${cx + 6.5} ${cy - 2.5 * dir}`,
        fill: 'none',
        stroke: m.ink,
        'stroke-width': 2.5,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        opacity: (0.48 + idx * 0.12).toFixed(2),
      }, cellsGroup);
    });
  });

  // 52-square main ring
  GLOBAL_PATH_COORDS.forEach(([r, c], gIdx) => {
    const isStart0 = gIdx === 0;
    const isStart1 = gIdx === 26;
    const isSafe = SAFE_SET.has(gIdx);
    const x = c * CELL;
    const y = r * CELL;
    const cx = x + CELL / 2;
    const cy = y + CELL / 2;

    if (isStart0 || isStart1) {
      const m = isStart0 ? m0 : m1;
      const ck = isStart0 ? c0 : c1;
      svgEl('rect', {
        class: `ld-cell is-start p${isStart0 ? 0 : 1}`,
        x: x + 2,
        y: y + 2,
        width: CELL - 4,
        height: CELL - 4,
        rx: 8,
        fill: `url(#ld-yard-${ck})`,
        stroke: m.deep,
        'stroke-width': 1.4,
        filter: 'url(#ld-tile-shadow)',
      }, cellsGroup);
      svgEl('polygon', {
        points: starPoints(cx, cy, 12.2, 5.4, 5),
        fill: m.ink,
        opacity: '0.94',
      }, cellsGroup);
      return;
    }

    svgEl('rect', {
      class: `ld-cell${isSafe ? ' is-safe' : ''}`,
      x: x + 2,
      y: y + 2,
      width: CELL - 4,
      height: CELL - 4,
      rx: 7,
      filter: 'url(#ld-tile-shadow)',
    }, cellsGroup);

    // Home-stretch turn entry arrow indicators
    if (gIdx === 50) {
      svgEl('path', {
        d: `M ${cx - 7.5} ${cy + 3.5} L ${cx} ${cy - 5.5} L ${cx + 7.5} ${cy + 3.5}`,
        fill: 'none',
        stroke: m0.main,
        'stroke-width': 3.2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }, cellsGroup);
    } else if (gIdx === 24) {
      svgEl('path', {
        d: `M ${cx - 7.5} ${cy - 3.5} L ${cx} ${cy + 5.5} L ${cx + 7.5} ${cy - 3.5}`,
        fill: 'none',
        stroke: m1.main,
        'stroke-width': 3.2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }, cellsGroup);
    }

    if (isSafe) {
      svgEl('circle', {
        cx,
        cy,
        r: 13.5,
        fill: 'rgba(232, 169, 32, 0.14)',
        stroke: 'rgba(217, 155, 38, 0.45)',
        'stroke-width': 1.2,
      }, cellsGroup);
      svgEl('polygon', {
        points: starPoints(cx, cy, 10.6, 4.7, 5),
        fill: 'url(#ld-gold-grad)',
        stroke: '#9A6306',
        'stroke-width': 0.9,
        'stroke-linejoin': 'round',
      }, cellsGroup);
    }
  });

  // Central 3x3 Lush Home Triangles
  const centerGroup = svgEl('g', { class: 'ld-center' }, svg);
  const left = 6 * CELL;
  const top = 6 * CELL;
  const right = 9 * CELL;
  const bottom = 9 * CELL;
  const mid = 7.5 * CELL;

  svgEl('rect', {
    class: 'ld-center-frame',
    x: left + 1,
    y: top + 1,
    width: 3 * CELL - 2,
    height: 3 * CELL - 2,
    rx: 8,
  }, centerGroup);

  // Neutral filler left & right triangles matching unused corners
  svgEl('polygon', {
    class: 'ld-tri is-filler',
    points: `${left + 1},${top + 1} ${mid},${mid} ${left + 1},${bottom - 1}`,
    fill: mfL.main,
    opacity: '0.32',
  }, centerGroup);
  svgEl('polygon', {
    class: 'ld-tri is-filler',
    points: `${right - 1},${top + 1} ${mid},${mid} ${right - 1},${bottom - 1}`,
    fill: mfR.main,
    opacity: '0.32',
  }, centerGroup);

  // Active top (Seat 1) & bottom (Seat 0) triangles
  svgEl('polygon', {
    class: 'ld-tri p1',
    points: `${left + 1},${top + 1} ${right - 1},${top + 1} ${mid},${mid}`,
    fill: `url(#ld-tri-${c1})`,
  }, centerGroup);
  svgEl('polygon', {
    class: 'ld-tri p0',
    points: `${left + 1},${bottom - 1} ${right - 1},${bottom - 1} ${mid},${mid}`,
    fill: `url(#ld-tri-${c0})`,
  }, centerGroup);

  // Crisp gold/ivory center cross dividers
  svgEl('line', { x1: left + 1, y1: top + 1, x2: right - 1, y2: bottom - 1, stroke: '#FFFFFF', 'stroke-width': 2.2, opacity: '0.92' }, centerGroup);
  svgEl('line', { x1: right - 1, y1: top + 1, x2: left + 1, y2: bottom - 1, stroke: '#FFFFFF', 'stroke-width': 2.2, opacity: '0.92' }, centerGroup);

  // Ornate central crown/star jewel medallion
  svgEl('circle', {
    cx: mid,
    cy: mid,
    r: 17,
    fill: 'url(#ld-jewel-grad)',
    stroke: '#D99B26',
    'stroke-width': 2.6,
    filter: 'url(#ld-med-shadow)',
  }, centerGroup);
  svgEl('polygon', {
    points: starPoints(mid, mid, 10.5, 4.8, 8),
    fill: 'url(#ld-gold-grad)',
  }, centerGroup);
  svgEl('circle', { cx: mid, cy: mid, r: 3, fill: '#FFFDF7' }, centerGroup);
}

// Create a sculpted 3D upright Ludo pawn SVG (glossy enamel pin with crown dome & contact shadow)
function createPersistentToken(seat, idx, colorKey) {
  const g = svgEl('g', {
    class: `ld-token p${seat}`,
    'data-seat': String(seat),
    'data-tidx': String(idx),
  });

  const inner = svgEl('g', { class: 'ld-token-inner' }, g);

  // Animated movable beacon halo underneath pawn foot
  const halo = svgEl('ellipse', {
    class: `ld-token-halo p${seat} is-hidden`,
    cx: 0,
    cy: 7.5,
    rx: 15,
    ry: 7.8,
  }, inner);

  // Subtle dashed ring for last-moved pawn
  const lastRing = svgEl('ellipse', {
    class: `ld-token-last-ring p${seat} is-hidden`,
    cx: 0,
    cy: 7.5,
    rx: 13.5,
    ry: 7,
  }, inner);

  // Ground contact shadow
  svgEl('ellipse', {
    class: 'ld-token-shadow',
    cx: 0,
    cy: 8.8,
    rx: 11.2,
    ry: 5.2,
  }, inner);

  // Sculpted flared base plate
  const baseLip = svgEl('ellipse', {
    class: 'ld-pawn-base',
    cx: 0,
    cy: 6.2,
    rx: 10.6,
    ry: 4.8,
    fill: `url(#ld-pawn-base-${colorKey})`,
    stroke: '#FFFFFF',
    'stroke-width': 1.9,
  }, inner);

  // Sculpted conical enamel body (classic Ludo chess-pin silhouette)
  const torso = svgEl('path', {
    class: 'ld-pawn-body',
    d: 'M -9.2 5.4 C -8.6 -1.5, -5.2 -4.8, -4.1 -9.5 L 4.1 -9.5 C 5.2 -4.8, 8.6 -1.5, 9.2 5.4 C 9.4 7.7, 5.2 9.1, 0 9.1 C -5.2 9.1, -9.4 7.7, -9.2 5.4 Z',
    fill: `url(#ld-pawn-body-${colorKey})`,
    stroke: '#FFFFFF',
    'stroke-width': 1.7,
    'stroke-linejoin': 'round',
  }, inner);

  // Left-side glossy body reflection
  svgEl('path', {
    d: 'M -6.3 4.2 C -6.1 -0.5, -4 -3.2, -3.1 -7.2',
    fill: 'none',
    stroke: '#FFFFFF',
    'stroke-width': 2.2,
    'stroke-linecap': 'round',
    opacity: '0.45',
  }, inner);

  // Subtle neck collar ring
  svgEl('ellipse', {
    cx: 0,
    cy: -8.6,
    rx: 4.8,
    ry: 1.9,
    fill: '#FFFFFF',
    opacity: '0.88',
  }, inner);

  // Round glossy dome head
  const head = svgEl('circle', {
    class: 'ld-pawn-head',
    cx: 0,
    cy: -13.8,
    r: 7.4,
    fill: `url(#ld-pawn-head-${colorKey})`,
    stroke: '#FFFFFF',
    'stroke-width': 1.8,
  }, inner);

  // Specular bubble highlight on dome
  svgEl('ellipse', {
    cx: -2.4,
    cy: -16.4,
    rx: 2.5,
    ry: 1.45,
    fill: '#FFFFFF',
    opacity: '0.82',
    transform: 'rotate(-28 -2.4 -16.4)',
  }, inner);

  // Home crown sparkle (shown once pawn lands in center home!)
  const crown = svgEl('polygon', {
    class: 'ld-pawn-crown is-hidden',
    points: starPoints(0, -13.8, 4.2, 1.9, 5),
    fill: '#FFF6C2',
    stroke: '#A06D00',
    'stroke-width': 0.5,
  }, inner);

  inner.addEventListener('animationend', () => {
    inner.classList.remove('is-hopping', 'is-home-pop');
  });

  return { g, inner, halo, lastRing, baseLip, torso, head, crown, seat, idx };
}

function drawDestinationPreview(tokenIdx) {
  if (!previewLayer || !currentState || !currentCtx) return;
  previewLayer.innerHTML = '';
  const seat = currentCtx.mySeat ?? 0;
  if (currentState.status !== 'playing' || currentState.turnSeat !== seat || currentState.phase !== 'move') return;
  if (!currentState.movableTokens?.includes(tokenIdx)) return;

  const fromPos = currentState.tokens?.[seat]?.[tokenIdx];
  if (typeof fromPos !== 'number') return;
  const dice = currentState.dice;
  const toPos = fromPos === -1 ? 0 : fromPos + dice;
  const count = currentState.tokensPerPlayer || 4;
  const [c0, c1] = getColors(currentState);
  const m = COLOR_META[seat === 0 ? c0 : c1];

  // Subtle breadcrumb path dots along intermediate steps
  if (fromPos >= 0) {
    for (let step = fromPos + 1; step < toPos; step += 1) {
      const mid = getTokenCenter(seat, tokenIdx, step, count);
      svgEl('circle', {
        class: 'ld-preview-crumb',
        cx: mid.x,
        cy: mid.y,
        r: 4,
        fill: m.main,
      }, previewLayer);
    }
  }

  const target = getTokenCenter(seat, tokenIdx, toPos, count);
  const gIdx = getGlobalIndex(seat, toPos);
  const opp = seat === 0 ? 1 : 0;
  const wouldCapture = gIdx !== null && !SAFE_SET.has(gIdx) &&
    currentState.tokens[opp]?.some((p) => p >= 0 && p < HOME_STRETCH_START && getGlobalIndex(opp, p) === gIdx);

  svgEl('circle', {
    class: `ld-preview-ring${wouldCapture ? ' is-capture' : ''}`,
    cx: target.x,
    cy: target.y,
    r: wouldCapture ? 19 : 15,
    stroke: wouldCapture ? '#E11D48' : m.main,
  }, previewLayer);

  if (wouldCapture) {
    svgEl('circle', {
      class: 'ld-preview-dot',
      cx: target.x,
      cy: target.y,
      r: 5,
      fill: '#E11D48',
    }, previewLayer);
  }
}

function clearDestinationPreview() {
  if (previewLayer) previewLayer.innerHTML = '';
}

function spawnBoardBurst(x, y, kind, colorKey) {
  if (!fxLayer) return;
  const color = kind === 'capture' ? '#E11D48' : kind === 'home' ? '#EAB308' : (COLOR_META[colorKey]?.main || '#EAB308');
  const ring = svgEl('circle', {
    class: `ld-fx-ring is-${kind}`,
    cx: x.toFixed(1),
    cy: y.toFixed(1),
    r: kind === 'capture' ? '12' : '10',
    stroke: color,
  }, fxLayer);
  const cleanup = () => {
    if (ring.parentNode) ring.parentNode.removeChild(ring);
  };
  ring.addEventListener('animationend', cleanup, { once: true });
  setTimeout(cleanup, 750);
}

function ensurePersistentBoard(state, ctx) {
  const count = state.tokensPerPlayer || 4;
  const [c0, c1] = getColors(state);
  const p0Name = getPlayer(ctx, 0).name;
  const p1Name = getPlayer(ctx, 1).name;
  const sig = `${count}:${c0}:${c1}:${p0Name}:${p1Name}`;
  if (boardSvg && builtBoardSig === sig) return;

  builtBoardSig = sig;
  tokenNodes.clear();

  boardSvg = svgEl('svg', {
    class: 'ld-svg',
    viewBox: `0 0 ${BOARD_SIZE} ${BOARD_SIZE}`,
    role: 'group',
    'aria-label': 'Ludo 2-player board',
  });

  drawTrackBoard(boardSvg, state, ctx);

  previewLayer = svgEl('g', { class: 'ld-preview-layer' }, boardSvg);
  fxLayer = svgEl('g', { class: 'ld-fx-layer' }, boardSvg);
  tokensLayer = svgEl('g', { class: 'ld-tokens' }, boardSvg);

  for (let seat = 0; seat < 2; seat += 1) {
    const ck = seat === 0 ? c0 : c1;
    for (let idx = 0; idx < count; idx += 1) {
      const node = createPersistentToken(seat, idx, ck);
      tokensLayer.appendChild(node.g);
      tokenNodes.set(`${seat}:${idx}`, node);
    }
  }

  boardHost.innerHTML = '';
  boardHost.appendChild(boardSvg);
}

function renderTokens(state, ctx, tokensOverride = null, { hopTarget = null, suppressMovable = false } = {}) {
  ensurePersistentBoard(state, ctx);

  const tokensToDraw = tokensOverride || displayTokens || state.tokens;
  const mySeat = ctx?.mySeat ?? 0;
  const myTurn = state.status === 'playing' && state.turnSeat === mySeat;
  const canMove = !suppressMovable && !isAnimatingMove && myTurn && state.phase === 'move';
  const movableSet = new Set(canMove ? (state.movableTokens || []) : []);
  const count = state.tokensPerPlayer || 4;

  boardSvg.setAttribute('class', `ld-svg${canMove ? ` is-moving turn-p${mySeat}` : ''}`);

  const groups = new Map();
  for (let seat = 0; seat < 2; seat += 1) {
    const arr = tokensToDraw?.[seat] || [];
    for (let idx = 0; idx < arr.length; idx += 1) {
      const pos = arr[idx];
      const pt = getTokenCenter(seat, idx, pos, count);
      if (!groups.has(pt.key)) groups.set(pt.key, []);
      groups.get(pt.key).push({ seat, idx, pos, x: pt.x, y: pt.y });
    }
  }

  const posSig = JSON.stringify(tokensToDraw || []);
  const positionsChanged = lastPositionsKey !== '' && lastPositionsKey !== posSig;
  lastPositionsKey = posSig;

  const ev = state.lastEvent;
  const moveEv = ev && (ev.type === 'move' || (ev.type === 'roll' && ev.autoMoved)) ? ev : null;
  const sortList = [];

  for (const list of groups.values()) {
    const offsets = getStackOffsets(list.length);
    list.forEach((item, i) => {
      const node = tokenNodes.get(`${item.seat}:${item.idx}`);
      if (!node) return;

      const off = offsets[i];
      const cx = item.x + off.dx;
      const cy = item.y + off.dy - 2; // Slight lift so base sits cleanly inside tile
      const isHome = item.pos === HOME_POS;
      const scale = isHome ? 0.68 : off.scale;
      const isMovable = item.seat === mySeat && movableSet.has(item.idx);
      const isLastMoved = Boolean(moveEv && moveEv.seat === item.seat && moveEv.tokenIdx === item.idx);
      const isHop = Boolean(hopTarget && hopTarget.seat === item.seat && hopTarget.tokenIdx === item.idx);

      node.g.setAttribute(
        'class',
        `ld-token p${item.seat}${isMovable ? ' is-movable' : ''}${isLastMoved ? ' is-last' : ''}${isHome ? ' is-home' : ''}`
      );
      node.g.style.transform = `translate(${cx.toFixed(1)}px, ${cy.toFixed(1)}px) scale(${scale.toFixed(2)})`;

      if (isMovable) {
        node.g.setAttribute('role', 'button');
        node.g.setAttribute('tabindex', '0');
        node.g.setAttribute('data-token-idx', String(item.idx));
        node.g.setAttribute(
          'aria-label',
          item.pos === -1
            ? `Bring pawn ${item.idx + 1} onto the board`
            : `Move pawn ${item.idx + 1} by ${state.dice}`
        );
      } else {
        node.g.removeAttribute('role');
        node.g.removeAttribute('tabindex');
        node.g.removeAttribute('data-token-idx');
        node.g.removeAttribute('aria-label');
      }

      node.halo.classList.toggle('is-hidden', !isMovable);
      node.lastRing.classList.toggle('is-hidden', !(isLastMoved && !isMovable && !isAnimatingMove));
      node.crown.classList.toggle('is-hidden', !isHome);

      if (isHop) {
        node.inner.classList.remove('is-hopping', 'is-home-pop');
        void node.inner.getBoundingClientRect();
        node.inner.classList.add(isHome ? 'is-home-pop' : 'is-hopping');
      }

      sortList.push({ g: node.g, y: cy, boost: isMovable || isHop ? 1000 : 0 });
    });
  }

  // Painter's order: pawns lower on the board & active/movable pawns sit in front
  if (!positionsChanged || hopTarget || !isAnimatingMove) {
    sortList.sort((a, b) => (a.y + a.boost) - (b.y + b.boost));
    for (const item of sortList) {
      tokensLayer.appendChild(item.g);
    }
  }
}

// Build authentic 3D CSS dice cube HTML (6 faces, opposite sum = 7)
function buildCubeFaceHtml(faceNum, faceClass) {
  const pips = FACE_PIPS[faceNum] || [];
  const pipDots = pips.map((pos) => `<span class="ld-pip pos-${pos}"></span>`).join('');
  return `<div class="ld-cube-face ${faceClass}" data-face="${faceNum}">${pipDots}</div>`;
}

function buildDiceCubeHtml() {
  return `
    <div class="ld-cube-stage">
      <div class="ld-dice-glow" aria-hidden="true"></div>
      <div class="ld-cube-shadow" aria-hidden="true"></div>
      <div class="ld-cube" aria-hidden="true">
        ${buildCubeFaceHtml(1, 'face-1')}
        ${buildCubeFaceHtml(6, 'face-6')}
        ${buildCubeFaceHtml(3, 'face-3')}
        ${buildCubeFaceHtml(4, 'face-4')}
        ${buildCubeFaceHtml(2, 'face-2')}
        ${buildCubeFaceHtml(5, 'face-5')}
      </div>
    </div>
  `;
}

function setCubeFace(value, { instant = false } = {}) {
  if (!cubeEl) return;
  const v = value >= 1 && value <= 6 ? value : 6;
  const rot = FACE_ROTATIONS[v];
  // Slight charming isometric resting angle so thickness always feels real
  const tiltX = rot.x - 8;
  const tiltY = rot.y + 10;
  if (instant) {
    cubeEl.style.transition = 'none';
    cubeEl.style.transform = `rotateX(${tiltX}deg) rotateY(${tiltY}deg)`;
    void cubeEl.offsetWidth;
    cubeEl.style.transition = '';
  } else {
    cubeEl.style.transform = `rotateX(${tiltX}deg) rotateY(${tiltY}deg)`;
  }
  displayDice = v;
}

function playDiceRattle(ctx, isSix = false) {
  if (!ctx?.audio) return;
  // Crisp playful wooden dice clatter during tumble
  const delays = [0, 75, 155, 240];
  delays.forEach((d, i) => {
    schedule(() => {
      if (i % 2 === 0) ctx.audio?.tick?.();
      else ctx.audio?.click?.();
    }, d);
  });
  schedule(() => {
    if (isSix) ctx.audio?.turnPing?.();
    else ctx.audio?.drop?.();
  }, 540);
}

function animateDiceRoll(targetFace, ctx, onSettled = null) {
  if (!cubeEl) {
    if (onSettled) onSettled();
    return;
  }
  const v = targetFace >= 1 && targetFace <= 6 ? targetFace : 6;
  const rot = FACE_ROTATIONS[v];
  rollToggle = !rollToggle;

  const isSix = v === 6;
  playDiceRattle(ctx, isSix);

  // Use two alternating keyframe animations so back-to-back rolls always restart cleanly
  const animCls = rollToggle ? 'is-tumbling-a' : 'is-tumbling-b';
  cubeEl.classList.remove('is-tumbling-a', 'is-tumbling-b', 'is-six-land');
  cubeShadowEl?.classList.remove('is-airborne');
  diceGlowEl?.classList.remove('is-burst');
  void cubeEl.offsetWidth;

  // Set CSS custom end angles for the keyframe landing
  cubeEl.style.setProperty('--end-x', `${rot.x - 8}deg`);
  cubeEl.style.setProperty('--end-y', `${rot.y + 10}deg`);
  cubeEl.classList.add(animCls);
  cubeShadowEl?.classList.add('is-airborne');

  schedule(() => {
    cubeEl?.classList.remove('is-tumbling-a', 'is-tumbling-b');
    cubeShadowEl?.classList.remove('is-airborne');
    setCubeFace(v, { instant: true });
    if (isSix) {
      diceGlowEl?.classList.add('is-burst');
      cubeEl?.classList.add('is-six-land');
      ctx?.haptics?.([16, 22, 26]);
    }
    if (onSettled) onSettled();
  }, 600);
}

function ensureDockStructure() {
  if (!dockEl || dockEl.querySelector('.ld-dock-card')) return;
  dockEl.innerHTML = `
    <div class="ld-dock-card">
      <button type="button" class="ld-dice-btn" data-action="roll" aria-label="Roll dice">
        ${buildDiceCubeHtml()}
      </button>
      <div class="ld-dock-copy">
        <div class="ld-dock-title"></div>
        <div class="ld-dock-sub"></div>
      </div>
      <button type="button" class="ld-roll-cta" data-action="roll">Roll Dice</button>
    </div>
  `;
  cubeEl = dockEl.querySelector('.ld-cube');
  cubeShadowEl = dockEl.querySelector('.ld-cube-shadow');
  diceGlowEl = dockEl.querySelector('.ld-dice-glow');
}

function renderDock(state, ctx, { lockRoll = false, customTitle = null, customSub = null } = {}) {
  ensureDockStructure();
  const card = dockEl.querySelector('.ld-dock-card');
  const diceBtn = dockEl.querySelector('.ld-dice-btn');
  const titleEl = dockEl.querySelector('.ld-dock-title');
  const subEl = dockEl.querySelector('.ld-dock-sub');
  const rollBtn = dockEl.querySelector('.ld-roll-cta');

  const mySeat = ctx?.mySeat ?? 0;
  const playing = state.status === 'playing';
  const myTurn = playing && state.turnSeat === mySeat;
  const canRoll = !lockRoll && !isAnimatingMove && myTurn && state.phase === 'roll';
  const canMove = !isAnimatingMove && myTurn && state.phase === 'move';
  const turnSeat = playing ? state.turnSeat : state.winnerSeat ?? 0;
  const activePlayer = getPlayer(ctx, turnSeat);

  let title = customTitle;
  let sub = customSub;

  if (!title) {
    if (!playing) {
      title = state.winnerSeat === mySeat ? 'You won!' : `${activePlayer.name} wins!`;
      sub = 'Every pawn made it home';
    } else if (isAnimatingMove) {
      title = activePlayer.seat === mySeat ? 'Moving your pawn…' : `${activePlayer.name} moving…`;
      sub = `Rolled ${state.lastDice ?? displayDice}`;
    } else if (canRoll) {
      title = state.consecutiveSixes > 0 ? 'Bonus roll!' : 'Your turn!';
      sub = state.consecutiveSixes === 2
        ? 'Careful — a 3rd six forfeits!'
        : 'Tap the 3D die or button to roll';
    } else if (canMove) {
      const n = state.movableTokens?.length || 0;
      title = `Rolled a ${state.dice}!`;
      sub = n === 1
        ? 'Tap your glowing pawn'
        : `Choose 1 of ${n} glowing pawns`;
    } else {
      title = state.phase === 'move'
        ? `${activePlayer.name} rolled ${state.dice}`
        : `${activePlayer.name}’s turn`;
      sub = state.phase === 'move' ? 'Choosing a pawn…' : 'Waiting for partner to roll…';
    }
  }

  const sixPips = playing && state.consecutiveSixes > 0
    ? `<span class="ld-six-streak" title="Consecutive sixes">${'6'.repeat(state.consecutiveSixes)}</span>`
    : '';

  card.className = `ld-dock-card p${turnSeat}${canRoll ? ' is-ready' : ''}`;
  diceBtn.className = `ld-dice-btn p${turnSeat}${canRoll ? ' is-rollable' : ''}`;
  diceBtn.disabled = !canRoll;
  diceBtn.setAttribute('aria-label', canRoll ? 'Roll dice' : `Dice showing ${state.dice ?? state.lastDice ?? displayDice}`);

  titleEl.innerHTML = `${escapeHtml(title)}${sixPips}`;
  subEl.textContent = sub || '';

  rollBtn.className = `ld-roll-cta p${turnSeat}${canRoll ? '' : ' is-hidden'}`;
  rollBtn.disabled = !canRoll;
  rollBtn.textContent = state.consecutiveSixes > 0 ? 'Roll Again!' : 'Roll Dice';
}

// Compute step-by-step hop sequence from fromPos to toPos
function buildHopSteps(fromPos, toPos) {
  if (fromPos === -1) return [0];
  const steps = [];
  for (let p = fromPos + 1; p <= toPos; p += 1) {
    steps.push(p);
  }
  return steps;
}

function runPawnHopSequence({ state, ctx, event, prevTokens, onDone }) {
  const seat = event.seat;
  const tokenIdx = event.tokenIdx;
  const fromPos = event.fromPos;
  const toPos = event.toPos;
  const steps = buildHopSteps(fromPos, toPos);
  const [c0, c1] = getColors(state);
  const moverColor = seat === 0 ? c0 : c1;
  const count = state.tokensPerPlayer || 4;

  // Start from pre-move snapshot so pawn hops visibly square-by-square
  displayTokens = cloneTokens(prevTokens);
  const stepMs = steps.length <= 2 ? 210 : 155;

  steps.forEach((stepPos, i) => {
    schedule(() => {
      displayTokens[seat][tokenIdx] = stepPos;
      renderTokens(state, ctx, displayTokens, {
        hopTarget: { seat, tokenIdx },
        suppressMovable: true,
      });
      if (i < steps.length - 1) {
        ctx.audio?.tick?.();
      }
    }, i * stepMs);
  });

  const landDelay = steps.length * stepMs + 140;
  schedule(() => {
    const landingPt = getTokenCenter(seat, tokenIdx, toPos, count);

    if (event.captured?.length) {
      spawnBoardBurst(landingPt.x, landingPt.y, 'capture', moverColor);
      ctx.audio?.hit?.();
      ctx.haptics?.([24, 34, 40]);
    } else if (event.reachedHome) {
      spawnBoardBurst(landingPt.x, landingPt.y, 'home', moverColor);
      ctx.audio?.score?.();
      ctx.confetti?.(event.finished ? 120 : 40);
      ctx.haptics?.([20, 28, 28]);
    } else if (event.exitedYard) {
      ctx.audio?.pop?.();
      ctx.haptics?.(18);
    } else {
      ctx.audio?.pop?.();
      ctx.haptics?.(12);
    }

    // Apply authoritative final positions (captures slide smoothly back to yard)
    displayTokens = cloneTokens(state.tokens);
    isAnimatingMove = false;
    renderHud(state, ctx);
    renderBanner(state, ctx);
    renderTokens(state, ctx, displayTokens);
    renderDock(state, ctx);

    if (event.finished) {
      if (state.winnerSeat === ctx.mySeat) {
        ctx.audio?.win?.();
        ctx.confetti?.(120);
      } else {
        ctx.audio?.lose?.();
      }
    }

    if (onDone) onDone();
  }, landDelay);
}

function submitRoll() {
  if (sending || isAnimatingMove || !currentState || !currentCtx) return;
  if (currentState.status !== 'playing') return;
  if (currentState.turnSeat !== currentCtx.mySeat) {
    currentCtx.toast?.('Wait for your partner’s turn!');
    return;
  }
  if (currentState.phase !== 'roll') return;

  sending = true;
  colorPopoverOpen = false;
  renderColorPopover(currentState, currentCtx);
  rootEl?.classList.add('is-sending');
  renderDock(currentState, currentCtx, { lockRoll: true, customTitle: 'Rolling…', customSub: 'Tossing the die!' });

  currentCtx.sendAction('roll', {}).finally(() => {
    sending = false;
    rootEl?.classList.remove('is-sending');
  });
}

function submitMove(tokenIdx) {
  if (sending || isAnimatingMove || !currentState || !currentCtx) return;
  if (currentState.status !== 'playing') return;
  if (currentState.turnSeat !== currentCtx.mySeat) {
    currentCtx.toast?.('Wait for your partner’s turn!');
    return;
  }
  if (currentState.phase !== 'move') return;
  if (!currentState.movableTokens?.includes(tokenIdx)) return;

  sending = true;
  rootEl?.classList.add('is-sending');
  clearDestinationPreview();
  currentCtx.sendAction('move', { tokenIdx }).finally(() => {
    sending = false;
    rootEl?.classList.remove('is-sending');
  });
}

function submitColor(colorKey) {
  if (!currentState || !currentCtx || !COLOR_META[colorKey]) return;
  const mySeat = currentCtx.mySeat ?? 0;
  const colors = getColors(currentState);
  if (colors[mySeat] === colorKey) {
    colorPopoverOpen = false;
    renderHud(currentState, currentCtx);
    return;
  }
  if (colors[mySeat === 0 ? 1 : 0] === colorKey) {
    currentCtx.audio?.error?.();
    currentCtx.toast?.('Your partner already picked that color!');
    return;
  }
  savePreferredColor(colorKey);
  colorPopoverOpen = false;
  currentCtx.audio?.click?.();
  currentCtx.sendAction('setColor', { color: colorKey });
}

function renderStatic(state, ctx) {
  if (!rootEl || !state) return;
  currentState = state;
  currentCtx = ctx;
  applyRootColorVars(state);
  displayTokens = cloneTokens(state.tokens);
  renderHud(state, ctx);
  renderBanner(state, ctx);
  renderTokens(state, ctx, displayTokens);
  renderDock(state, ctx);
  setCubeFace(state.dice ?? state.lastDice ?? 6, { instant: true });
}

function handleStateUpdate(state, event, ctx) {
  if (!rootEl || !state) return;

  // Color changes re-tint immediately without interrupting dice or pawn motion
  if (event?.type === 'color') {
    currentState = state;
    currentCtx = ctx;
    applyRootColorVars(state);
    renderHud(state, ctx);
    renderTokens(state, ctx, displayTokens || state.tokens);
    renderDock(state, ctx);
    return;
  }

  const prevTokens = cloneTokens(displayTokens || currentState?.tokens || state.tokens);
  const moveCount = Number(state.moveCount || 0);
  const animKey = `${moveCount}:${event?.type || 'sync'}:${event?.seat ?? ''}:${event?.dice ?? ''}:${event?.tokenIdx ?? ''}`;

  // Avoid replaying the same event on reconnect or duplicate sync
  if (!event || animKey === lastAnimatedKey || moveCount === lastRenderedMoveCount) {
    clearAnimTimers();
    lastRenderedMoveCount = moveCount;
    renderStatic(state, ctx);
    return;
  }

  lastAnimatedKey = animKey;
  lastRenderedMoveCount = moveCount;
  clearAnimTimers();

  currentState = state;
  currentCtx = ctx;
  applyRootColorVars(state);

  // Case 1: Roll with AUTO-MOVE (single legal pawn!) -> tumble dice FIRST, then hop pawn!
  if (event.type === 'roll' && event.autoMoved) {
    isAnimatingMove = true;
    const roller = getPlayer(ctx, event.seat);
    renderHud(state, ctx);
    renderTokens(state, ctx, prevTokens, { suppressMovable: true });
    renderBanner(state, ctx, {
      cls: `ld-banner p${event.seat}`,
      icon: '🎲',
      text: event.seat === ctx.mySeat ? 'Rolling…' : `${roller.name} is rolling…`,
    });
    renderDock(state, ctx, {
      lockRoll: true,
      customTitle: event.seat === ctx.mySeat ? 'Rolling…' : `${roller.name} rolling…`,
      customSub: 'Tossing the die!',
    });

    animateDiceRoll(event.dice, ctx, () => {
      renderBanner(state, ctx, {
        cls: `ld-banner p${event.seat} is-pop`,
        icon: '⚡',
        text: event.seat === ctx.mySeat
          ? `Rolled ${event.dice} — moving your only pawn!`
          : `${roller.name} rolled ${event.dice} — auto-moving!`,
      });
      renderDock(state, ctx, {
        lockRoll: true,
        customTitle: `Rolled a ${event.dice}!`,
        customSub: 'Auto-moving pawn…',
      });
      schedule(() => {
        runPawnHopSequence({ state, ctx, event, prevTokens });
      }, 220);
    });
    return;
  }

  // Case 2: Roll with NO auto-move (pass, forfeit, or >=2 pawns to choose)
  if (event.type === 'roll') {
    isAnimatingMove = true;
    const roller = getPlayer(ctx, event.seat);
    renderHud(state, ctx);
    renderTokens(state, ctx, prevTokens, { suppressMovable: true });
    renderDock(state, ctx, {
      lockRoll: true,
      customTitle: event.seat === ctx.mySeat ? 'Rolling…' : `${roller.name} rolling…`,
      customSub: 'Tossing the die!',
    });

    animateDiceRoll(event.dice, ctx, () => {
      isAnimatingMove = false;
      displayTokens = cloneTokens(state.tokens);
      renderHud(state, ctx);
      renderBanner(state, ctx);
      renderTokens(state, ctx, displayTokens);
      renderDock(state, ctx);
      if (event.forfeited || event.passed) {
        ctx.audio?.miss?.();
        ctx.haptics?.([18, 28, 18]);
      }
    });
    return;
  }

  // Case 3: Manual pawn move -> hop square by square immediately!
  if (event.type === 'move') {
    isAnimatingMove = true;
    renderHud(state, ctx);
    renderDock(state, ctx, {
      lockRoll: true,
      customTitle: event.seat === ctx.mySeat ? 'Moving pawn…' : `${getPlayer(ctx, event.seat).name} moving…`,
      customSub: `Rolled a ${event.dice}`,
    });
    runPawnHopSequence({ state, ctx, event, prevTokens });
    return;
  }

  renderStatic(state, ctx);
}

export default {
  mount(container, ctx, state) {
    rootEl = el('div', { className: 'ld-wrap' }, container);
    const hudWrap = el('div', { className: 'ld-hud-wrap' }, rootEl);
    hudEl = el('div', { className: 'ld-hud' }, hudWrap);
    colorPopoverEl = el('div', { className: 'ld-color-popover is-hidden', role: 'dialog', 'aria-label': 'Pawn color picker' }, hudWrap);
    bannerEl = el('div', { className: 'ld-banner is-hidden' }, rootEl);

    const stage = el('div', { className: 'ld-stage' }, rootEl);
    const card = el('div', { className: 'ld-board-card' }, stage);
    boardHost = el('div', { className: 'ld-board-host' }, card);
    dockEl = el('div', { className: 'ld-dock' }, stage);

    boardClickHandler = (e) => {
      const target = e.target?.closest?.('[data-token-idx]');
      if (!target) return;
      const idx = Number(target.getAttribute('data-token-idx'));
      if (Number.isInteger(idx)) submitMove(idx);
    };

    boardKeyHandler = (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const target = e.target?.closest?.('[data-token-idx]');
      if (!target) return;
      e.preventDefault();
      const idx = Number(target.getAttribute('data-token-idx'));
      if (Number.isInteger(idx)) submitMove(idx);
    };

    boardEnterHandler = (e) => {
      const target = e.target?.closest?.('[data-token-idx]');
      if (!target) return;
      const idx = Number(target.getAttribute('data-token-idx'));
      if (Number.isInteger(idx)) drawDestinationPreview(idx);
    };

    boardLeaveHandler = (e) => {
      const target = e.target?.closest?.('[data-token-idx]');
      if (target) clearDestinationPreview();
    };

    dockClickHandler = (e) => {
      const btn = e.target?.closest?.('[data-action="roll"]');
      if (!btn || btn.disabled) return;
      submitRoll();
    };

    hudClickHandler = (e) => {
      const toggleBtn = e.target?.closest?.('[data-action="toggle-colors"]');
      if (toggleBtn) {
        e.stopPropagation();
        colorPopoverOpen = !colorPopoverOpen;
        ctx.audio?.click?.();
        renderColorPopover(currentState, currentCtx);
        hudEl.querySelector('.ld-color-btn')?.classList.toggle('is-open', colorPopoverOpen);
        return;
      }
      const closeBtn = e.target?.closest?.('[data-action="close-colors"]');
      if (closeBtn) {
        colorPopoverOpen = false;
        renderHud(currentState, currentCtx);
        return;
      }
      const swatch = e.target?.closest?.('[data-color]');
      if (swatch) {
        submitColor(swatch.getAttribute('data-color'));
      }
    };

    docClickHandler = (e) => {
      if (!colorPopoverOpen) return;
      if (hudWrap.contains(e.target)) return;
      colorPopoverOpen = false;
      if (currentState && currentCtx) renderHud(currentState, currentCtx);
    };

    boardHost.addEventListener('click', boardClickHandler);
    boardHost.addEventListener('keydown', boardKeyHandler);
    boardHost.addEventListener('pointerover', boardEnterHandler);
    boardHost.addEventListener('pointerout', boardLeaveHandler);
    boardHost.addEventListener('focusin', boardEnterHandler);
    boardHost.addEventListener('focusout', boardLeaveHandler);
    dockEl.addEventListener('click', dockClickHandler);
    hudWrap.addEventListener('click', hudClickHandler);
    document.addEventListener('click', docClickHandler);

    sending = false;
    colorPopoverOpen = false;
    lastRenderedMoveCount = Number(state?.moveCount || 0);
    lastAnimatedKey = '';
    renderStatic(state, ctx);
  },

  update(state, event, ctx) {
    sending = false;
    rootEl?.classList.remove('is-sending');
    handleStateUpdate(state, event, ctx);
  },

  unmount() {
    clearAnimTimers();
    if (boardHost) {
      if (boardClickHandler) boardHost.removeEventListener('click', boardClickHandler);
      if (boardKeyHandler) boardHost.removeEventListener('keydown', boardKeyHandler);
      if (boardEnterHandler) {
        boardHost.removeEventListener('pointerover', boardEnterHandler);
        boardHost.removeEventListener('focusin', boardEnterHandler);
      }
      if (boardLeaveHandler) {
        boardHost.removeEventListener('pointerout', boardLeaveHandler);
        boardHost.removeEventListener('focusout', boardLeaveHandler);
      }
    }
    if (dockEl && dockClickHandler) {
      dockEl.removeEventListener('click', dockClickHandler);
    }
    if (docClickHandler) {
      document.removeEventListener('click', docClickHandler);
    }
    if (rootEl && rootEl.parentNode) {
      rootEl.parentNode.removeChild(rootEl);
    }
    rootEl = null;
    hudEl = null;
    colorPopoverEl = null;
    bannerEl = null;
    boardHost = null;
    dockEl = null;
    cubeEl = null;
    cubeShadowEl = null;
    diceGlowEl = null;
    boardSvg = null;
    previewLayer = null;
    fxLayer = null;
    tokensLayer = null;
    tokenNodes.clear();
    builtBoardSig = '';
    colorPopoverOpen = false;
    currentState = null;
    currentCtx = null;
    sending = false;
    displayTokens = null;
    lastRenderedMoveCount = -1;
    lastPositionsKey = '';
    lastAnimatedKey = '';
    boardClickHandler = null;
    boardKeyHandler = null;
    boardEnterHandler = null;
    boardLeaveHandler = null;
    dockClickHandler = null;
    hudClickHandler = null;
    docClickHandler = null;
  },
};
