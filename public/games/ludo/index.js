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
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]], // Seat 0 (Coral -> bottom)
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],     // Seat 1 (Teal -> top)
];

// Inner yard pad centers (grid units, cell center = +0.5)
const YARD_PADS_4 = [
  // Seat 0: bottom-left yard (rows 9..14, cols 0..5)
  [[10.95, 1.95], [10.95, 4.05], [13.05, 1.95], [13.05, 4.05]],
  // Seat 1: top-right yard (rows 0..5, cols 9..14)
  [[1.95, 10.95], [1.95, 13.05], [4.05, 10.95], [4.05, 13.05]],
];

const YARD_PADS_2 = [
  [[12.0, 2.05], [12.0, 3.95]],
  [[3.0, 11.05], [3.0, 12.95]],
];

// Finished token spots inside each player's central home triangle
const HOME_SPOTS_4 = [
  [[8.42, 6.82], [8.42, 7.27], [8.42, 7.73], [8.42, 8.18]], // Seat 0 bottom triangle
  [[6.58, 6.82], [6.58, 7.27], [6.58, 7.73], [6.58, 8.18]], // Seat 1 top triangle
];

const HOME_SPOTS_2 = [
  [[8.38, 7.12], [8.38, 7.88]],
  [[6.62, 7.12], [6.62, 7.88]],
];

// Standard die pip positions in 0..100 SVG viewBox
const DIE_PIPS = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[28, 28], [50, 50], [72, 72]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
  6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
};

let rootEl = null;
let hudEl = null;
let bannerEl = null;
let boardHost = null;
let dockEl = null;
let boardSvg = null;
let previewLayer = null;
let fxLayer = null;
let tokensLayer = null;
let tokenNodes = new Map();
let builtBoardSig = '';
let lastBannerKey = '';
let lastMoveFxKey = '';
let lastPositionsKey = '';
let currentState = null;
let currentCtx = null;
let sending = false;
let rollingTimer = null;
let boardClickHandler = null;
let boardKeyHandler = null;
let boardEnterHandler = null;
let boardLeaveHandler = null;
let dockClickHandler = null;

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
  if (count === 2) return [{ dx: -8, dy: 0, scale: 0.8 }, { dx: 8, dy: 0, scale: 0.8 }];
  if (count === 3) {
    return [
      { dx: 0, dy: -7.5, scale: 0.72 },
      { dx: -8, dy: 6.5, scale: 0.72 },
      { dx: 8, dy: 6.5, scale: 0.72 },
    ];
  }
  if (count === 4) {
    return [
      { dx: -8, dy: -8, scale: 0.68 },
      { dx: 8, dy: -8, scale: 0.68 },
      { dx: -8, dy: 8, scale: 0.68 },
      { dx: 8, dy: 8, scale: 0.68 },
    ];
  }
  const radius = 10;
  return Array.from({ length: count }, (_, i) => {
    const angle = (Math.PI * 2 * i) / count - Math.PI / 2;
    return { dx: Math.cos(angle) * radius, dy: Math.sin(angle) * radius, scale: 0.62 };
  });
}

function starPoints(cx, cy, outerR, innerR) {
  const pts = [];
  for (let i = 0; i < 10; i += 1) {
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push(`${(cx + Math.cos(angle) * r).toFixed(1)},${(cy + Math.sin(angle) * r).toFixed(1)}`);
  }
  return pts.join(' ');
}

function buildDieSvg(value, cls = 'ld-die-svg') {
  const face = value >= 1 && value <= 6 ? value : 1;
  const pips = DIE_PIPS[face] || [];
  const dots = pips
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="9.5" class="ld-die-pip" />`)
    .join('');
  return `<svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true">${dots}</svg>`;
}

function countHome(tokens) {
  return Array.isArray(tokens) ? tokens.filter((p) => p === HOME_POS).length : 0;
}

function renderHud(state, ctx) {
  const p0 = getPlayer(ctx, 0);
  const p1 = getPlayer(ctx, 1);
  const total = state.tokensPerPlayer || 4;
  const h0 = countHome(state.tokens?.[0]);
  const h1 = countHome(state.tokens?.[1]);
  const playing = state.status === 'playing';
  const activeSeat = playing ? state.turnSeat : null;

  const makePips = (homeCount, totalCount) =>
    Array.from({ length: totalCount }, (_, i) =>
      `<span class="ld-home-pip${i < homeCount ? ' is-filled' : ''}"></span>`
    ).join('');

  hudEl.innerHTML = `
    <div class="ld-player-pill p0${activeSeat === 0 ? ' is-active' : ''}${state.winnerSeat === 0 ? ' is-winner' : ''}">
      <span class="ld-pill-avatar">${escapeHtml(p0.avatar || '🦊')}</span>
      <div class="ld-pill-info">
        <span class="ld-pill-name">${escapeHtml(p0.name)}</span>
        <span class="ld-home-badge">
          <span class="ld-home-pips">${makePips(h0, total)}</span>
          <span>${h0}/${total} Home</span>
        </span>
      </div>
    </div>
    <div class="ld-vs-badge">
      ${playing
        ? (state.turnSeat === (ctx?.mySeat ?? 0) ? 'Your turn' : `${escapeHtml(getPlayer(ctx, state.turnSeat).name)}’s turn`)
        : 'Finished'}
    </div>
    <div class="ld-player-pill p1${activeSeat === 1 ? ' is-active' : ''}${state.winnerSeat === 1 ? ' is-winner' : ''}">
      <div class="ld-pill-info align-end">
        <span class="ld-pill-name">${escapeHtml(p1.name)}</span>
        <span class="ld-home-badge">
          <span>${h1}/${total} Home</span>
          <span class="ld-home-pips">${makePips(h1, total)}</span>
        </span>
      </div>
      <span class="ld-pill-avatar">${escapeHtml(p1.avatar || '🐰')}</span>
    </div>
  `;
}

function renderBanner(state, ctx) {
  const mySeat = ctx?.mySeat ?? 0;
  const ev = state.lastEvent;
  let text = '';
  let cls = 'ld-banner';
  let icon = '';

  if (state.status === 'finished') {
    const winner = getPlayer(ctx, state.winnerSeat);
    icon = '🏆';
    text = state.winnerSeat === mySeat
      ? 'Victory! All your tokens made it home!'
      : `${winner.name} brought every token home!`;
    cls += state.winnerSeat === 0 ? ' p0 is-pop' : ' p1 is-pop';
  } else if (ev?.type === 'roll' && ev.forfeited) {
    const who = getPlayer(ctx, ev.seat);
    icon = '😅';
    text = ev.seat === mySeat
      ? 'Three 6s in a row — turn forfeited!'
      : `${who.name} rolled three 6s — turn passes to you!`;
    cls += ' is-warn is-pop';
  } else if (ev?.type === 'roll' && ev.passed) {
    const who = getPlayer(ctx, ev.seat);
    icon = '⏭️';
    text = ev.seat === mySeat
      ? `Rolled ${ev.dice} — no moves available, turn passed`
      : `${who.name} rolled ${ev.dice} with no moves — your turn!`;
    cls += ' is-neutral is-pop';
  } else if (ev?.type === 'move' && ev.captured?.length) {
    const who = getPlayer(ctx, ev.seat);
    icon = '💥';
    text = ev.seat === mySeat
      ? `Captured! Sent ${ev.captured.length > 1 ? `${ev.captured.length} tokens` : 'a token'} home — bonus roll!`
      : `${who.name} bumped your token — bonus roll!`;
    cls += ev.seat === 0 ? ' p0 is-pop' : ' p1 is-pop';
  } else if (ev?.type === 'move' && ev.reachedHome) {
    const who = getPlayer(ctx, ev.seat);
    icon = '🏠';
    text = ev.seat === mySeat
      ? 'Token reached home! Bonus roll!'
      : `${who.name} scored a token home — bonus roll!`;
    cls += ev.seat === 0 ? ' p0 is-pop' : ' p1 is-pop';
  } else if (ev?.type === 'move' && ev.bonusTurn && ev.bonusReason === 'six') {
    const who = getPlayer(ctx, ev.seat);
    icon = '✨';
    text = ev.seat === mySeat
      ? 'Rolled a 6 — bonus roll!'
      : `${who.name} gets a bonus roll!`;
    cls += ev.seat === 0 ? ' p0 is-pop' : ' p1 is-pop';
  } else if (state.phase === 'move' && state.turnSeat === mySeat) {
    icon = '👆';
    text = `Rolled ${state.dice} — tap a glowing token to move`;
    cls += mySeat === 0 ? ' p0' : ' p1';
  } else {
    bannerEl.className = 'ld-banner is-hidden';
    bannerEl.innerHTML = '';
    return;
  }

  bannerEl.className = cls;
  bannerEl.innerHTML = `<span class="ld-banner-icon">${icon}</span><span>${escapeHtml(text)}</span>`;
}

function drawCornerYard(parent, seat, rowStart, colStart, isActivePlayer, count, player) {
  const x = colStart * CELL;
  const y = rowStart * CELL;
  const w = 6 * CELL;
  const g = svgEl('g', {
    class: `ld-yard${isActivePlayer ? ` p${seat}` : ' is-neutral'}`,
  }, parent);

  svgEl('rect', {
    class: 'ld-yard-bg',
    x: x + 2,
    y: y + 2,
    width: w - 4,
    height: w - 4,
    rx: 14,
  }, g);

  if (!isActivePlayer) {
    // Delicate minimal emblem on the two unused corners
    const cx = x + w / 2;
    const cy = y + w / 2;
    svgEl('circle', {
      class: 'ld-yard-deco-ring',
      cx,
      cy,
      r: 44,
    }, g);
    svgEl('polygon', {
      class: 'ld-yard-deco-diamond',
      points: `${cx},${cy - 26} ${cx + 26},${cy} ${cx},${cy + 26} ${cx - 26},${cy}`,
    }, g);
    svgEl('circle', {
      class: 'ld-yard-deco-dot',
      cx,
      cy,
      r: 6,
    }, g);
    return;
  }

  // Inner white/surface cushion card
  const inset = 30;
  svgEl('rect', {
    class: 'ld-yard-card',
    x: x + inset,
    y: y + inset,
    width: w - inset * 2,
    height: w - inset * 2,
    rx: 20,
  }, g);

  // Subtle corner label pill
  const labelY = seat === 0 ? y + 17 : y + w - 13;
  const label = svgEl('text', {
    class: `ld-yard-label p${seat}`,
    x: x + w / 2,
    y: labelY,
    'text-anchor': 'middle',
    'dominant-baseline': 'central',
  }, g);
  label.textContent = (player?.name || `P${seat + 1}`).slice(0, 12);

  // Recessed token pads
  const pads = count === 2 ? YARD_PADS_2[seat] : YARD_PADS_4[seat];
  for (const [pr, pc] of pads) {
    svgEl('circle', {
      class: `ld-yard-pad p${seat}`,
      cx: pc * CELL,
      cy: pr * CELL,
      r: 20,
    }, g);
    svgEl('circle', {
      class: `ld-yard-pad-inner p${seat}`,
      cx: pc * CELL,
      cy: pr * CELL,
      r: 14,
    }, g);
  }
}

function drawTrackBoard(svg, state, ctx) {
  const count = state.tokensPerPlayer || 4;
  const p0 = getPlayer(ctx, 0);
  const p1 = getPlayer(ctx, 1);

  // Outer warm frame
  svgEl('rect', {
    class: 'ld-frame',
    x: 0,
    y: 0,
    width: BOARD_SIZE,
    height: BOARD_SIZE,
    rx: 18,
  }, svg);

  // 4 Corner Yards
  const yardsGroup = svgEl('g', { class: 'ld-yards' }, svg);
  drawCornerYard(yardsGroup, -1, 0, 0, false, count, null); // Top-left neutral
  drawCornerYard(yardsGroup, 1, 0, 9, true, count, p1);     // Top-right Teal (Seat 1)
  drawCornerYard(yardsGroup, 0, 9, 0, true, count, p0);     // Bottom-left Coral (Seat 0)
  drawCornerYard(yardsGroup, -1, 9, 9, false, count, null); // Bottom-right neutral

  // Neutral left & right home lanes (visual symmetry)
  const cellsGroup = svgEl('g', { class: 'ld-cells' }, svg);
  for (let c = 1; c <= 5; c += 1) {
    svgEl('rect', {
      class: 'ld-cell is-inert-lane',
      x: c * CELL + 1,
      y: 7 * CELL + 1,
      width: CELL - 2,
      height: CELL - 2,
      rx: 5,
    }, cellsGroup);
  }
  for (let c = 9; c <= 13; c += 1) {
    svgEl('rect', {
      class: 'ld-cell is-inert-lane',
      x: c * CELL + 1,
      y: 7 * CELL + 1,
      width: CELL - 2,
      height: CELL - 2,
      rx: 5,
    }, cellsGroup);
  }

  // Colored home stretches (Seat 0 bottom, Seat 1 top)
  HOME_STRETCH_COORDS.forEach((coords, seat) => {
    coords.forEach(([r, c], idx) => {
      const cx = (c + 0.5) * CELL;
      const cy = (r + 0.5) * CELL;
      svgEl('rect', {
        class: `ld-cell is-stretch p${seat}`,
        x: c * CELL + 1,
        y: r * CELL + 1,
        width: CELL - 2,
        height: CELL - 2,
        rx: 5,
      }, cellsGroup);
      // Small directional chevron pointing toward home triangle
      const dir = seat === 0 ? -1 : 1;
      svgEl('path', {
        class: `ld-stretch-arrow p${seat}`,
        d: `M ${cx - 6} ${cy - 2 * dir} L ${cx} ${cy + 4 * dir} L ${cx + 6} ${cy - 2 * dir}`,
        opacity: 0.45 + idx * 0.1,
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

    let cls = 'ld-cell';
    if (isStart0) cls += ' is-start p0';
    else if (isStart1) cls += ' is-start p1';
    else if (isSafe) cls += ' is-safe';

    svgEl('rect', {
      class: cls,
      x: x + 1,
      y: y + 1,
      width: CELL - 2,
      height: CELL - 2,
      rx: 5,
    }, cellsGroup);

    // Entry arrows on home-turn squares
    if (gIdx === 50) {
      svgEl('path', {
        class: 'ld-entry-arrow p0',
        d: `M ${cx - 7} ${cy + 3} L ${cx} ${cy - 5} L ${cx + 7} ${cy + 3}`,
      }, cellsGroup);
    } else if (gIdx === 24) {
      svgEl('path', {
        class: 'ld-entry-arrow p1',
        d: `M ${cx - 7} ${cy - 3} L ${cx} ${cy + 5} L ${cx + 7} ${cy - 3}`,
      }, cellsGroup);
    }

    if (isStart0 || isStart1) {
      svgEl('polygon', {
        class: `ld-star is-on-start p${isStart0 ? 0 : 1}`,
        points: starPoints(cx, cy, 12.5, 5.6),
      }, cellsGroup);
    } else if (isSafe) {
      svgEl('polygon', {
        class: 'ld-star',
        points: starPoints(cx, cy, 11.5, 5),
      }, cellsGroup);
    }
  });

  // Central 3x3 Home Triangles
  const centerGroup = svgEl('g', { class: 'ld-center' }, svg);
  const left = 6 * CELL;
  const top = 6 * CELL;
  const right = 9 * CELL;
  const bottom = 9 * CELL;
  const mid = 7.5 * CELL;

  svgEl('rect', {
    class: 'ld-center-frame',
    x: left,
    y: top,
    width: 3 * CELL,
    height: 3 * CELL,
    rx: 6,
  }, centerGroup);

  // Neutral left & right triangles
  svgEl('polygon', {
    class: 'ld-tri is-neutral',
    points: `${left},${top} ${mid},${mid} ${left},${bottom}`,
  }, centerGroup);
  svgEl('polygon', {
    class: 'ld-tri is-neutral',
    points: `${right},${top} ${mid},${mid} ${right},${bottom}`,
  }, centerGroup);
  // Teal top triangle (Seat 1)
  svgEl('polygon', {
    class: 'ld-tri p1',
    points: `${left},${top} ${right},${top} ${mid},${mid}`,
  }, centerGroup);
  // Coral bottom triangle (Seat 0)
  svgEl('polygon', {
    class: 'ld-tri p0',
    points: `${left},${bottom} ${right},${bottom} ${mid},${mid}`,
  }, centerGroup);

  // Center jewel badge
  svgEl('circle', {
    class: 'ld-center-medallion',
    cx: mid,
    cy: mid,
    r: 15,
  }, centerGroup);
  svgEl('polygon', {
    class: 'ld-center-star',
    points: starPoints(mid, mid, 9.5, 4.2),
  }, centerGroup);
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
  const target = getTokenCenter(seat, tokenIdx, toPos, count);

  const gIdx = getGlobalIndex(seat, toPos);
  const opp = seat === 0 ? 1 : 0;
  const wouldCapture = gIdx !== null && !SAFE_SET.has(gIdx) &&
    currentState.tokens[opp]?.some((p) => p >= 0 && p < HOME_STRETCH_START && getGlobalIndex(opp, p) === gIdx);

  svgEl('circle', {
    class: `ld-preview-ring p${seat}${wouldCapture ? ' is-capture' : ''}`,
    cx: target.x,
    cy: target.y,
    r: wouldCapture ? 18 : 15,
  }, previewLayer);

  if (wouldCapture) {
    svgEl('circle', {
      class: 'ld-preview-dot is-capture',
      cx: target.x,
      cy: target.y,
      r: 5,
    }, previewLayer);
  }
}

function clearDestinationPreview() {
  if (previewLayer) previewLayer.innerHTML = '';
}

function spawnBoardBurst(x, y, kind, seat) {
  if (!fxLayer) return;
  const ring = svgEl('circle', {
    class: `ld-fx-ring is-${kind} p${seat}`,
    cx: x.toFixed(1),
    cy: y.toFixed(1),
    r: kind === 'capture' ? '12' : '10',
  }, fxLayer);
  const cleanup = () => {
    if (ring.parentNode) ring.parentNode.removeChild(ring);
  };
  ring.addEventListener('animationend', cleanup, { once: true });
  setTimeout(cleanup, 750);
}

function createPersistentToken(seat, idx) {
  const r = 13.5;
  const g = svgEl('g', {
    class: `ld-token p${seat}`,
    'data-seat': String(seat),
    'data-tidx': String(idx),
  });

  const inner = svgEl('g', { class: 'ld-token-inner' }, g);

  const halo = svgEl('circle', {
    class: `ld-token-halo p${seat} is-hidden`,
    cx: 0,
    cy: 0,
    r: r + 5,
  }, inner);

  const lastRing = svgEl('circle', {
    class: `ld-token-last-ring p${seat} is-hidden`,
    cx: 0,
    cy: 0,
    r: r + 3.5,
  }, inner);

  // Soft ground shadow
  svgEl('ellipse', {
    class: 'ld-token-shadow',
    cx: 0,
    cy: 3.5,
    rx: r - 0.5,
    ry: r - 2,
  }, inner);

  // Token outer body
  svgEl('circle', {
    class: `ld-token-body p${seat}`,
    cx: 0,
    cy: 0,
    r,
  }, inner);

  // Inner crisp collar
  svgEl('circle', {
    class: 'ld-token-collar',
    cx: 0,
    cy: -0.5,
    r: r - 4.2,
  }, inner);

  // Center glossy bead
  svgEl('circle', {
    class: `ld-token-core p${seat}`,
    cx: 0,
    cy: -0.5,
    r: r - 6.8,
  }, inner);

  // Specular shine
  svgEl('ellipse', {
    class: 'ld-token-shine',
    cx: -3.5,
    cy: -4.2,
    rx: 3.2,
    ry: 1.9,
    transform: 'rotate(-28 -3.5 -4.2)',
  }, inner);

  inner.addEventListener('animationend', () => {
    inner.classList.remove('is-hopping', 'is-home-pop');
  });

  return { g, inner, halo, lastRing, seat, idx, lastPos: null };
}

function ensurePersistentBoard(state, ctx) {
  const count = state.tokensPerPlayer || 4;
  const p0Name = getPlayer(ctx, 0).name;
  const p1Name = getPlayer(ctx, 1).name;
  const sig = `${count}:${p0Name}:${p1Name}`;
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

  // Destination preview & FX layers (above board, below tokens)
  previewLayer = svgEl('g', { class: 'ld-preview-layer' }, boardSvg);
  fxLayer = svgEl('g', { class: 'ld-fx-layer' }, boardSvg);
  tokensLayer = svgEl('g', { class: 'ld-tokens' }, boardSvg);

  for (let seat = 0; seat < 2; seat += 1) {
    for (let idx = 0; idx < count; idx += 1) {
      const node = createPersistentToken(seat, idx);
      tokensLayer.appendChild(node.g);
      tokenNodes.set(`${seat}:${idx}`, node);
    }
  }

  boardHost.innerHTML = '';
  boardHost.appendChild(boardSvg);
}

function renderBoard(state, ctx) {
  ensurePersistentBoard(state, ctx);

  const mySeat = ctx?.mySeat ?? 0;
  const myTurn = state.status === 'playing' && state.turnSeat === mySeat;
  const canMove = myTurn && state.phase === 'move';
  const movableSet = new Set(canMove ? (state.movableTokens || []) : []);
  const count = state.tokensPerPlayer || 4;

  boardSvg.setAttribute('class', `ld-svg${canMove ? ` is-moving turn-p${mySeat}` : ''}`);

  // Group all tokens by rendered location key for clean stacking
  const groups = new Map();
  for (let seat = 0; seat < 2; seat += 1) {
    const arr = state.tokens?.[seat] || [];
    for (let idx = 0; idx < arr.length; idx += 1) {
      const pos = arr[idx];
      const pt = getTokenCenter(seat, idx, pos, count);
      if (!groups.has(pt.key)) groups.set(pt.key, []);
      groups.get(pt.key).push({ seat, idx, pos, x: pt.x, y: pt.y });
    }
  }

  const posSig = JSON.stringify(state.tokens || []);
  const positionsChanged = lastPositionsKey !== '' && lastPositionsKey !== posSig;
  lastPositionsKey = posSig;

  const moveEv = state.lastEvent?.type === 'move' ? state.lastEvent : null;
  const moveFxKey = moveEv
    ? `${moveEv.seat}:${moveEv.tokenIdx}:${moveEv.from}->${moveEv.to}:${(moveEv.captured || []).length}:${posSig}`
    : '';
  const isNewMoveFx = Boolean(moveFxKey && moveFxKey !== lastMoveFxKey && positionsChanged);
  if (moveFxKey) lastMoveFxKey = moveFxKey;

  const movableNodesToRaise = [];

  for (const list of groups.values()) {
    const offsets = getStackOffsets(list.length);
    list.forEach((item, i) => {
      const node = tokenNodes.get(`${item.seat}:${item.idx}`);
      if (!node) return;

      const off = offsets[i];
      const cx = item.x + off.dx;
      const cy = item.y + off.dy;
      const isHome = item.pos === HOME_POS;
      const scale = isHome ? 0.72 : off.scale;
      const isMovable = item.seat === mySeat && movableSet.has(item.idx);
      const isLastMoved = Boolean(
        moveEv && moveEv.seat === item.seat && moveEv.tokenIdx === item.idx
      );
      const posMoved = node.lastPos !== null && node.lastPos !== item.pos;
      node.lastPos = item.pos;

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
            ? `Bring token ${item.idx + 1} out onto the board`
            : `Move token ${item.idx + 1} by ${state.dice}`
        );
        movableNodesToRaise.push(node.g);
      } else {
        node.g.removeAttribute('role');
        node.g.removeAttribute('tabindex');
        node.g.removeAttribute('data-token-idx');
        node.g.removeAttribute('aria-label');
      }

      node.halo.classList.toggle('is-hidden', !isMovable);
      node.lastRing.classList.toggle('is-hidden', !(isLastMoved && !isMovable));

      if (posMoved) {
        node.inner.classList.remove('is-hopping', 'is-home-pop');
        void node.inner.getBoundingClientRect();
        node.inner.classList.add(isHome ? 'is-home-pop' : 'is-hopping');
      }

      if (isNewMoveFx && isLastMoved) {
        if (moveEv.captured?.length) {
          spawnBoardBurst(item.x, item.y, 'capture', item.seat);
        } else if (moveEv.reachedHome) {
          spawnBoardBurst(item.x, item.y, 'home', item.seat);
        }
      }
    });
  }

  // Keep movable tokens on top for effortless tapping (only raise when not actively moving)
  if (!positionsChanged && movableNodesToRaise.length) {
    for (const g of movableNodesToRaise) {
      tokensLayer.appendChild(g);
    }
  }
}

function renderDock(state, ctx) {
  const mySeat = ctx?.mySeat ?? 0;
  const playing = state.status === 'playing';
  const myTurn = playing && state.turnSeat === mySeat;
  const canRoll = myTurn && state.phase === 'roll';
  const canMove = myTurn && state.phase === 'move';
  const displayDie = state.dice ?? state.lastDice ?? 6;
  const turnSeat = playing ? state.turnSeat : state.winnerSeat ?? 0;
  const activePlayer = getPlayer(ctx, turnSeat);

  let title = '';
  let sub = '';
  if (!playing) {
    title = state.winnerSeat === mySeat ? 'You won!' : `${activePlayer.name} wins!`;
    sub = 'Every token made it home';
  } else if (canRoll) {
    title = state.consecutiveSixes > 0 ? 'Bonus roll!' : 'Your turn to roll';
    sub = state.consecutiveSixes === 2
      ? 'Careful — a 3rd six forfeits your turn!'
      : 'Tap the die to roll';
  } else if (canMove) {
    title = `You rolled a ${state.dice}`;
    const n = state.movableTokens?.length || 0;
    sub = n === 1
      ? 'Tap your glowing token to move'
      : `Choose 1 of ${n} glowing tokens`;
  } else {
    title = state.phase === 'move'
      ? `${activePlayer.name} rolled a ${state.dice}`
      : `${activePlayer.name}’s roll`;
    sub = state.phase === 'move' ? 'Choosing a token…' : 'Waiting for partner to roll…';
  }

  const sixPips = playing && state.consecutiveSixes > 0
    ? `<span class="ld-six-streak" title="Consecutive sixes">${'6'.repeat(state.consecutiveSixes)}</span>`
    : '';

  dockEl.innerHTML = `
    <div class="ld-dock-card p${turnSeat}${canRoll ? ' is-ready' : ''}">
      <button
        type="button"
        class="ld-dice-btn p${turnSeat}${canRoll ? ' is-rollable' : ''}"
        data-action="roll"
        ${canRoll ? '' : 'disabled'}
        aria-label="${canRoll ? 'Roll dice' : `Dice showing ${displayDie}`}"
      >
        <span class="ld-die-face">${buildDieSvg(displayDie)}</span>
      </button>
      <div class="ld-dock-copy">
        <div class="ld-dock-title">${escapeHtml(title)}${sixPips}</div>
        <div class="ld-dock-sub">${escapeHtml(sub)}</div>
      </div>
      <button
        type="button"
        class="ld-roll-cta p${turnSeat}${canRoll ? '' : ' is-hidden'}"
        data-action="roll"
        ${canRoll ? '' : 'disabled'}
      >
        Roll
      </button>
    </div>
  `;
}

function triggerDiceSpin() {
  const dieFace = dockEl?.querySelector('.ld-die-face');
  if (!dieFace) return;
  dieFace.classList.remove('is-rolling');
  void dieFace.offsetWidth;
  dieFace.classList.add('is-rolling');
  if (rollingTimer) clearTimeout(rollingTimer);
  rollingTimer = setTimeout(() => {
    dieFace.classList.remove('is-rolling');
  }, 460);
}

function submitRoll() {
  if (sending || !currentState || !currentCtx) return;
  if (currentState.status !== 'playing') return;
  if (currentState.turnSeat !== currentCtx.mySeat) {
    currentCtx.toast?.('Wait for your partner’s turn!');
    return;
  }
  if (currentState.phase !== 'roll') return;

  sending = true;
  rootEl?.classList.add('is-sending');
  triggerDiceSpin();
  currentCtx.audio?.drop?.();
  currentCtx.sendAction('roll', {}).finally(() => {
    sending = false;
    rootEl?.classList.remove('is-sending');
  });
}

function submitMove(tokenIdx) {
  if (sending || !currentState || !currentCtx) return;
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

function playFeedback(state, event, ctx) {
  if (!event || !ctx) return;
  if (event.type === 'roll') {
    triggerDiceSpin();
    if (event.forfeited || event.passed) {
      ctx.audio?.miss?.();
      ctx.haptics?.([18, 28, 18]);
    } else if (event.dice === 6) {
      ctx.audio?.turnPing?.();
      ctx.haptics?.([16, 20, 22]);
    } else if (event.seat !== ctx.mySeat) {
      ctx.audio?.click?.();
    }
    return;
  }

  if (event.type === 'move') {
    if (event.finished) {
      if (state.winnerSeat === ctx.mySeat) {
        ctx.audio?.win?.();
        ctx.confetti?.(110);
      } else {
        ctx.audio?.lose?.();
      }
      return;
    }
    if (event.captured?.length) {
      ctx.audio?.hit?.();
      ctx.haptics?.([22, 30, 36]);
    } else if (event.reachedHome) {
      ctx.audio?.score?.();
      ctx.confetti?.(34);
      ctx.haptics?.([18, 26, 24]);
    } else {
      ctx.audio?.pop?.();
      ctx.haptics?.(14);
    }
  }
}

function render(state, ctx) {
  if (!rootEl || !state) return;
  currentState = state;
  currentCtx = ctx;
  renderHud(state, ctx);
  renderBanner(state, ctx);
  renderBoard(state, ctx);
  renderDock(state, ctx);
}

export default {
  mount(container, ctx, state) {
    rootEl = el('div', { className: 'ld-wrap' }, container);
    hudEl = el('div', { className: 'ld-hud' }, rootEl);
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

    boardHost.addEventListener('click', boardClickHandler);
    boardHost.addEventListener('keydown', boardKeyHandler);
    boardHost.addEventListener('pointerover', boardEnterHandler);
    boardHost.addEventListener('pointerout', boardLeaveHandler);
    boardHost.addEventListener('focusin', boardEnterHandler);
    boardHost.addEventListener('focusout', boardLeaveHandler);
    dockEl.addEventListener('click', dockClickHandler);

    sending = false;
    render(state, ctx);
  },

  update(state, event, ctx) {
    sending = false;
    rootEl?.classList.remove('is-sending');
    render(state, ctx);
    playFeedback(state, event, ctx);
  },

  unmount() {
    if (rollingTimer) {
      clearTimeout(rollingTimer);
      rollingTimer = null;
    }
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
    if (rootEl && rootEl.parentNode) {
      rootEl.parentNode.removeChild(rootEl);
    }
    rootEl = null;
    hudEl = null;
    bannerEl = null;
    boardHost = null;
    dockEl = null;
    boardSvg = null;
    previewLayer = null;
    fxLayer = null;
    tokensLayer = null;
    tokenNodes.clear();
    builtBoardSig = '';
    lastBannerKey = '';
    lastMoveFxKey = '';
    lastPositionsKey = '';
    currentState = null;
    currentCtx = null;
    sending = false;
    boardClickHandler = null;
    boardKeyHandler = null;
    boardEnterHandler = null;
    boardLeaveHandler = null;
    dockClickHandler = null;
  },
};
