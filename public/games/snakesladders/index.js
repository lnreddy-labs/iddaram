const DEFAULT_LADDERS = {
  4: 14,
  9: 31,
  20: 38,
  28: 84,
  40: 59,
  51: 67,
  63: 81,
  71: 91,
};

const DEFAULT_SNAKES = {
  17: 7,
  54: 34,
  62: 19,
  64: 60,
  87: 24,
  93: 73,
  95: 75,
  99: 78,
};

const BOARD_SIZE = 600;
const CELL = BOARD_SIZE / 10; // 60

// Playful storybook palette for snakes (distinct per snake so overlaps stay clear)
const SNAKE_STYLES = {
  17: { body: '#E06B6B', dark: '#A63A3A', belly: '#FAD4CC', stripe: '#F3A89A' },
  54: { body: '#8C6BB1', dark: '#593D7A', belly: '#E6DCF2', stripe: '#BDA6DB' },
  62: { body: '#3B9C8F', dark: '#1F635B', belly: '#D0F0EB', stripe: '#7CCAC0' },
  64: { body: '#E59546', dark: '#9C5C1D', belly: '#FCE6CC', stripe: '#F3C08A' },
  87: { body: '#D85E7E', dark: '#8E2E4A', belly: '#FAD7E1', stripe: '#EE9CB2' },
  93: { body: '#5D8C57', dark: '#365831', belly: '#DCECD9', stripe: '#98BE91' },
  95: { body: '#5280B5', dark: '#2E4E75', belly: '#D6E6F5', stripe: '#8EB2DA' },
  99: { body: '#C85A3F', dark: '#82311E', belly: '#F9D9D0', stripe: '#E49985' },
};

const PIP_LAYOUTS = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[28, 28], [50, 50], [72, 72]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
  6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
};

let rootEl = null;
let currentCtx = null;
let currentState = null;
let pendingRollLock = false;
let animLock = false;
let lastAnimatedRollKey = '';
let displayPositions = [0, 0];
let displayedDice = null;
let isTumbling = false;
let activeSlideTimeout = null;
let activeTumbleTimeout = null;
let activeTumbleInterval = null;
let activeAnimUnlockTimeout = null;
let hopTimeouts = [];
let fxClearTimeout = null;
let lastCalloutHtml = '';

function clearTimers() {
  if (activeSlideTimeout) {
    clearTimeout(activeSlideTimeout);
    activeSlideTimeout = null;
  }
  if (activeTumbleTimeout) {
    clearTimeout(activeTumbleTimeout);
    activeTumbleTimeout = null;
  }
  if (activeTumbleInterval) {
    clearInterval(activeTumbleInterval);
    activeTumbleInterval = null;
  }
  if (activeAnimUnlockTimeout) {
    clearTimeout(activeAnimUnlockTimeout);
    activeAnimUnlockTimeout = null;
  }
  if (fxClearTimeout) {
    clearTimeout(fxClearTimeout);
    fxClearTimeout = null;
  }
  for (const tid of hopTimeouts) clearTimeout(tid);
  hopTimeouts = [];
}

function getRollKey(state) {
  if (!state?.lastRoll) return '';
  const lr = state.lastRoll;
  return `${state.history?.length || 0}:${lr.seat}:${lr.dice}:${lr.from}:${lr.mid}:${lr.to}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getPlayer(players, seat) {
  const fallback = {
    seat,
    name: `Player ${seat + 1}`,
    avatar: seat === 0 ? '🦊' : '🐰',
  };
  if (Array.isArray(players)) {
    return players.find((p) => p && p.seat === seat) || players[seat] || fallback;
  }
  return fallback;
}

function playerTokenContent(player, seat) {
  const av = (player?.avatar || '').trim();
  if (av) return escapeHtml(av);
  const initial = (player?.name || `P${seat + 1}`).trim().charAt(0).toUpperCase();
  return escapeHtml(initial || String(seat + 1));
}

// Convert board square 1..100 to SVG grid cell info (serpentine: 1 bottom-left, 100 top-left)
function squareToGrid(n) {
  const idx = n - 1;
  const rowFromBottom = Math.floor(idx / 10);
  const colInRow = idx % 10;
  const col = rowFromBottom % 2 === 0 ? colInRow : 9 - colInRow;
  const svgRow = 9 - rowFromBottom;
  return {
    col,
    row: svgRow,
    x: col * CELL,
    y: svgRow * CELL,
    cx: col * CELL + CELL / 2,
    cy: svgRow * CELL + CELL / 2,
  };
}

function buildDiceSvg(value, { tumbling = false, empty = false } = {}) {
  const v = value >= 1 && value <= 6 ? value : 1;
  const pips = empty
    ? `<text x="50" y="64" text-anchor="middle" class="snl-die-q">?</text>`
    : (PIP_LAYOUTS[v] || PIP_LAYOUTS[1])
        .map(([cx, cy]) => `<circle class="snl-die-pip" cx="${cx}" cy="${cy}" r="9.2" />`)
        .join('');
  return `
    <svg class="snl-die-svg${tumbling ? ' is-tumbling' : ''}${empty ? ' is-empty' : ''}" viewBox="0 0 100 100" aria-hidden="true">
      <rect class="snl-die-shadow" x="6" y="10" width="88" height="86" rx="22" />
      <rect class="snl-die-face" x="6" y="6" width="88" height="86" rx="22" />
      <rect class="snl-die-sheen" x="12" y="11" width="76" height="24" rx="14" />
      ${pips}
    </svg>
  `;
}

function buildBoardTilesSvg(ladders, snakes) {
  const ladderStarts = new Set(Object.keys(ladders).map(Number));
  const ladderEnds = new Set(Object.values(ladders).map(Number));
  const snakeHeads = new Set(Object.keys(snakes).map(Number));
  const tiles = [];

  for (let n = 1; n <= 100; n += 1) {
    const { col, row, x, y } = squareToGrid(n);
    const toneIndex = (row + col) % 4;
    const isStart = n === 1;
    const isFinish = n === 100;
    const classes = ['snl-tile', `tone-${toneIndex}`];
    if (isStart) classes.push('is-start');
    if (isFinish) classes.push('is-finish');
    if (ladderStarts.has(n)) classes.push('has-ladder-base');
    if (ladderEnds.has(n)) classes.push('has-ladder-top');
    if (snakeHeads.has(n)) classes.push('has-snake-head');

    let badge = '';
    if (isFinish) {
      badge = `<text x="${x + CELL / 2}" y="${y + 42}" text-anchor="middle" class="snl-finish-crown" aria-hidden="true">👑</text>`;
    } else if (isStart) {
      badge = `<text x="${x + CELL / 2}" y="${y + 46}" text-anchor="middle" class="snl-start-tag">START</text>`;
    }

    tiles.push(`
      <g class="${classes.join(' ')}">
        <rect x="${x + 1}" y="${y + 1}" width="${CELL - 2}" height="${CELL - 2}" rx="6" />
        <text x="${x + 7}" y="${y + 17}" class="snl-tile-num">${n}</text>
        ${badge}
      </g>
    `);
  }

  return tiles.join('');
}

function buildLadderSvg(fromSq, toSq) {
  const a = squareToGrid(fromSq);
  const b = squareToGrid(toSq);
  const dx = b.cx - a.cx;
  const dy = b.cy - a.cy;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const halfW = 10.5;
  const ext = 6; // slight overhang past tile center

  const s1x = a.cx - ux * ext + nx * halfW;
  const s1y = a.cy - uy * ext + ny * halfW;
  const e1x = b.cx + ux * ext + nx * halfW;
  const e1y = b.cy + uy * ext + ny * halfW;

  const s2x = a.cx - ux * ext - nx * halfW;
  const s2y = a.cy - uy * ext - ny * halfW;
  const e2x = b.cx + ux * ext - nx * halfW;
  const e2y = b.cy + uy * ext - ny * halfW;

  const rungCount = Math.max(3, Math.floor((len + ext) / 24));
  const rungs = [];
  for (let i = 1; i <= rungCount; i += 1) {
    const t = i / (rungCount + 1);
    const rx = a.cx + dx * t;
    const ry = a.cy + dy * t;
    rungs.push(`
      <line class="snl-ladder-shadow" x1="${(rx + nx * halfW + 2.5).toFixed(1)}" y1="${(ry + ny * halfW + 3).toFixed(1)}" x2="${(rx - nx * halfW + 2.5).toFixed(1)}" y2="${(ry - ny * halfW + 3).toFixed(1)}" />
      <line class="snl-ladder-rung" x1="${(rx + nx * halfW).toFixed(1)}" y1="${(ry + ny * halfW).toFixed(1)}" x2="${(rx - nx * halfW).toFixed(1)}" y2="${(ry - ny * halfW).toFixed(1)}" />
      <line class="snl-ladder-rung-hi" x1="${(rx + nx * (halfW - 2) - ux * 1.2).toFixed(1)}" y1="${(ry + ny * (halfW - 2) - uy * 1.2).toFixed(1)}" x2="${(rx - nx * (halfW - 2) - ux * 1.2).toFixed(1)}" y2="${(ry - ny * (halfW - 2) - uy * 1.2).toFixed(1)}" />
    `);
  }

  return `
    <g class="snl-ladder" data-ladder="${fromSq}-${toSq}" aria-hidden="true">
      <line class="snl-ladder-shadow" x1="${(s1x + 2.5).toFixed(1)}" y1="${(s1y + 3).toFixed(1)}" x2="${(e1x + 2.5).toFixed(1)}" y2="${(e1y + 3).toFixed(1)}" />
      <line class="snl-ladder-shadow" x1="${(s2x + 2.5).toFixed(1)}" y1="${(s2y + 3).toFixed(1)}" x2="${(e2x + 2.5).toFixed(1)}" y2="${(e2y + 3).toFixed(1)}" />
      ${rungs.join('')}
      <line class="snl-ladder-rail-outline" x1="${s1x.toFixed(1)}" y1="${s1y.toFixed(1)}" x2="${e1x.toFixed(1)}" y2="${e1y.toFixed(1)}" />
      <line class="snl-ladder-rail-outline" x1="${s2x.toFixed(1)}" y1="${s2y.toFixed(1)}" x2="${e2x.toFixed(1)}" y2="${e2y.toFixed(1)}" />
      <line class="snl-ladder-rail" x1="${s1x.toFixed(1)}" y1="${s1y.toFixed(1)}" x2="${e1x.toFixed(1)}" y2="${e1y.toFixed(1)}" />
      <line class="snl-ladder-rail" x1="${s2x.toFixed(1)}" y1="${s2y.toFixed(1)}" x2="${e2x.toFixed(1)}" y2="${e2y.toFixed(1)}" />
      <line class="snl-ladder-rail-hi" x1="${(s1x - nx * 1.3).toFixed(1)}" y1="${(s1y - ny * 1.3).toFixed(1)}" x2="${(e1x - nx * 1.3).toFixed(1)}" y2="${(e1y - ny * 1.3).toFixed(1)}" />
      <line class="snl-ladder-rail-hi" x1="${(s2x - nx * 1.3).toFixed(1)}" y1="${(s2y - ny * 1.3).toFixed(1)}" x2="${(e2x - nx * 1.3).toFixed(1)}" y2="${(e2y - ny * 1.3).toFixed(1)}" />
    </g>
  `;
}

function buildSnakeSvg(headSq, tailSq, idx) {
  const h = squareToGrid(headSq);
  const t = squareToGrid(tailSq);
  const dx = t.cx - h.cx;
  const dy = t.cy - h.cy;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;

  const style = SNAKE_STYLES[headSq] || {
    body: '#5D8C57',
    dark: '#365831',
    belly: '#DCECD9',
    stripe: '#98BE91',
  };

  // Sample smooth S-wave spine from head -> tail
  const waves = Math.max(1.2, Math.min(3.2, len / 140));
  const amp = len < 90 ? 15 : Math.min(26, Math.max(17, len * 0.085));
  const phaseSign = idx % 2 === 0 ? 1 : -1;
  const steps = Math.max(14, Math.round(len / 14));
  const pts = [];

  for (let i = 0; i <= steps; i += 1) {
    const f = i / steps;
    const envelope = Math.sin(Math.PI * f); // pin cleanly at head & tail
    const offset = Math.sin(f * waves * Math.PI * 2) * amp * envelope * phaseSign;
    pts.push([
      h.cx + dx * f + nx * offset,
      h.cy + dy * f + ny * offset,
    ]);
  }

  // Convert points to smooth quadratic-midpoint SVG path
  let pathD = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const mx = ((pts[i][0] + pts[i + 1][0]) / 2).toFixed(1);
    const my = ((pts[i][1] + pts[i + 1][1]) / 2).toFixed(1);
    pathD += ` Q ${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)}, ${mx} ${my}`;
  }
  const last = pts[pts.length - 1];
  pathD += ` L ${last[0].toFixed(1)} ${last[1].toFixed(1)}`;

  // Orient head along the first curve tangent (pointing AWAY from body / slightly forward)
  const tx = pts[0][0] - pts[1][0];
  const ty = pts[0][1] - pts[1][1];
  const headAngle = (Math.atan2(ty, tx) * 180) / Math.PI;

  // Tail curl tip dot
  const tailEnd = pts[pts.length - 1];

  return `
    <g class="snl-snake" data-snake="${headSq}-${tailSq}" aria-hidden="true">
      <path class="snl-snake-shadow" d="${pathD}" transform="translate(2.5 3.5)" />
      <path d="${pathD}" fill="none" stroke="${style.dark}" stroke-width="15" stroke-linecap="round" stroke-linejoin="round" />
      <path d="${pathD}" fill="none" stroke="${style.body}" stroke-width="11" stroke-linecap="round" stroke-linejoin="round" />
      <path d="${pathD}" fill="none" stroke="${style.stripe}" stroke-width="5.5" stroke-linecap="round" stroke-dasharray="5 9" stroke-dashoffset="3" />
      <path d="${pathD}" fill="none" stroke="${style.belly}" stroke-width="2" stroke-linecap="round" stroke-dasharray="2 12" opacity="0.7" />
      <circle cx="${tailEnd[0].toFixed(1)}" cy="${tailEnd[1].toFixed(1)}" r="4.2" fill="${style.body}" stroke="${style.dark}" stroke-width="2" />
      <g transform="translate(${h.cx.toFixed(1)} ${h.cy.toFixed(1)}) rotate(${headAngle.toFixed(1)})">
        <path d="M 10 0 L 18 -3.5 M 10 0 L 18 3.5 M 10 0 L 14.5 0" fill="none" stroke="#E04E5D" stroke-width="2.1" stroke-linecap="round" />
        <ellipse cx="1" cy="0" rx="12" ry="9.8" fill="${style.body}" stroke="${style.dark}" stroke-width="2.4" />
        <ellipse cx="0" cy="-2" rx="7" ry="4" fill="${style.stripe}" opacity="0.45" />
        <circle cx="4.5" cy="-4.6" r="3.4" fill="#FFFDF8" stroke="${style.dark}" stroke-width="1.2" />
        <circle cx="5.4" cy="-4.6" r="1.7" fill="#1F2421" />
        <circle cx="4.5" cy="4.6" r="3.4" fill="#FFFDF8" stroke="${style.dark}" stroke-width="1.2" />
        <circle cx="5.4" cy="4.6" r="1.7" fill="#1F2421" />
        <circle cx="8.8" cy="-2" r="0.9" fill="${style.dark}" opacity="0.75" />
        <circle cx="8.8" cy="2" r="0.9" fill="${style.dark}" opacity="0.75" />
      </g>
    </g>
  `;
}

function buildBoardSvg(ladders, snakes) {
  const ladderMarkup = Object.entries(ladders)
    .map(([from, to]) => buildLadderSvg(Number(from), Number(to)))
    .join('');

  const snakeMarkup = Object.entries(snakes)
    .map(([head, tail], idx) => buildSnakeSvg(Number(head), Number(tail), idx))
    .join('');

  return `
    <svg class="snl-board-svg" viewBox="0 0 ${BOARD_SIZE} ${BOARD_SIZE}" role="img" aria-label="Snakes and Ladders 10 by 10 board">
      ${buildBoardTilesSvg(ladders, snakes)}
      <g class="snl-ladders-layer">${ladderMarkup}</g>
      <g class="snl-snakes-layer">${snakeMarkup}</g>
    </svg>
  `;
}

function getPawnPercentCoords(pos, seat, allPositions) {
  const sameSquare = allPositions[0] === allPositions[1];
  if (pos <= 0) {
    // Wait neatly just beneath square 1 in the start corner
    return {
      left: seat === 0 ? 5.2 : 11.4,
      top: 100.5,
      onStartPad: true,
    };
  }
  const { cx, cy } = squareToGrid(Math.min(100, pos));
  const offsetX = sameSquare ? (seat === 0 ? -1.95 : 1.95) : 0;
  const offsetY = sameSquare ? (seat === 0 ? -0.4 : 0.6) : 0;
  return {
    left: (cx / BOARD_SIZE) * 100 + offsetX,
    top: (cy / BOARD_SIZE) * 100 + offsetY,
    onStartPad: false,
  };
}

function renderCallout(state, players) {
  if (isTumbling) {
    const roller = getPlayer(players, state.lastRoll?.seat ?? state.turnSeat ?? 0);
    return `
      <div class="snl-callout is-idle" role="status" aria-live="polite">
        <span class="snl-callout-icon">🎲</span>
        <span>${escapeHtml(roller.name)} is rolling…</span>
      </div>
    `;
  }
  const lr = state.lastRoll;
  if (!lr) {
    return `
      <div class="snl-callout is-idle" role="status" aria-live="polite">
        <span class="snl-callout-icon">✨</span>
        <span>Roll the die to step onto square 1!</span>
      </div>
    `;
  }

  const roller = getPlayer(players, lr.seat);
  const name = escapeHtml(roller.name);
  let cls = 'snl-callout';
  let text = '';

  if (state.status === 'finished' && state.winnerSeat === lr.seat) {
    cls += ' is-win';
    text = `🏆 ${name} reached 100 first!`;
  } else if (lr.overshot) {
    cls += ' is-overshot';
    text = `⚡ ${name} rolled ${lr.dice} — overshot 100, stayed on ${lr.from}`;
  } else if (lr.climbed) {
    cls += ' is-ladder';
    text = `🪜 ${name} climbed ${lr.mid} → ${lr.to}!`;
  } else if (lr.bitten) {
    cls += ' is-snake';
    text = `🐍 Oops! ${name} slid ${lr.mid} → ${lr.to}!`;
  } else {
    cls += ` seat-${lr.seat}`;
    const fromLabel = lr.from === 0 ? 'Start' : lr.from;
    text = `${escapeHtml(roller.avatar || '')} ${name} rolled ${lr.dice} (${fromLabel} → ${lr.to})`;
  }

  const bonusBadge = lr.bonusRoll
    ? `<span class="snl-bonus-pill">🎲 Rolled 6 — ${name} rolls again!</span>`
    : '';

  return `
    <div class="${cls}" role="status" aria-live="polite">
      <span class="snl-callout-text">${text}</span>
      ${bonusBadge}
    </div>
  `;
}

function renderFeed(history, players) {
  if (!Array.isArray(history) || history.length === 0) {
    return `<div class="snl-feed-empty">No rolls yet — first roll starts the race!</div>`;
  }
  const recent = [...history].reverse().slice(0, 12);
  return `
    <div class="snl-feed-list">
      ${recent.map((r, i) => {
        const p = getPlayer(players, r.seat);
        const tag = r.climbed
          ? '🪜'
          : r.bitten
            ? '🐍'
            : r.overshot
              ? '⚡'
              : '';
        const bonus = r.bonusRoll ? ' 🎲' : '';
        const path = r.overshot
          ? `stay ${r.from}`
          : r.climbed || r.bitten
            ? `${r.mid}→${r.to}`
            : `${r.from === 0 ? '0' : r.from}→${r.to}`;
        return `
          <span class="snl-feed-chip seat-${r.seat}${i === 0 ? ' is-latest' : ''}">
            <span class="snl-chip-av">${playerTokenContent(p, r.seat)}</span>
            <strong>${r.dice}</strong>
            <span class="snl-chip-path">${path}</span>
            ${tag || bonus ? `<span class="snl-chip-tag">${tag}${bonus}</span>` : ''}
          </span>
        `;
      }).join('')}
    </div>
  `;
}

function updatePawnNodes() {
  if (!rootEl || !currentState) return;
  for (let seat = 0; seat < 2; seat += 1) {
    const el = rootEl.querySelector(`.snl-pawn[data-seat="${seat}"]`);
    if (!el) continue;
    const coords = getPawnPercentCoords(displayPositions[seat], seat, displayPositions);
    el.style.left = `${coords.left.toFixed(2)}%`;
    el.style.top = `${coords.top.toFixed(2)}%`;
    el.classList.toggle('is-waiting', coords.onStartPad);
  }
}

function buildShell(state, ctx) {
  const mySeat = ctx?.mySeat ?? 0;
  const players = ctx?.players || [];
  const p0 = getPlayer(players, 0);
  const p1 = getPlayer(players, 1);
  const ladders = state.ladders || DEFAULT_LADDERS;
  const snakes = state.snakes || DEFAULT_SNAKES;
  const isPlaying = state.status === 'playing';
  const isMyTurn = isPlaying && state.turnSeat === mySeat;
  const turnPlayer = state.turnSeat === 0 || state.turnSeat === 1 ? getPlayer(players, state.turnSeat) : null;

  const exactLabel = state.settings?.exactFinish === false ? 'Overshoot wins' : 'Exact 100';
  const sixLabel = state.settings?.extraOnSix === false ? 'No bonus on 6' : '6 = Bonus roll';

  let rollBtnLabel = '🎲 Roll Dice';
  if (state.status === 'finished') {
    const winner = getPlayer(players, state.winnerSeat);
    rollBtnLabel = state.winnerSeat === mySeat
      ? '🏆 You Won!'
      : `🏆 ${escapeHtml(winner.name)} Won`;
  } else if (!isMyTurn) {
    rollBtnLabel = `Waiting for ${escapeHtml(turnPlayer?.name || 'Partner')}…`;
  }

  const diceVal = displayedDice ?? state.diceValue;
  const isEmptyDie = !diceVal;

  const p0Coords = getPawnPercentCoords(displayPositions[0], 0, displayPositions);
  const p1Coords = getPawnPercentCoords(displayPositions[1], 1, displayPositions);

  const p0Active = isPlaying && state.turnSeat === 0;
  const p1Active = isPlaying && state.turnSeat === 1;

  return `
    <div class="snl-root">
      <div class="snl-hud">
        <div class="snl-player-pill seat-0${p0Active ? ' is-active' : ''}${state.winnerSeat === 0 ? ' is-winner' : ''}">
          <span class="snl-pill-token seat-0">${playerTokenContent(p0, 0)}</span>
          <div class="snl-pill-meta">
            <span class="snl-pill-name">${escapeHtml(p0.name)}${mySeat === 0 ? ' <em>you</em>' : ''}</span>
            <span class="snl-pill-pos">Square <strong>${state.positions?.[0] ?? 0}</strong>/100</span>
          </div>
        </div>

        <div class="snl-rules-chips">
          <span class="snl-rule-chip">${exactLabel}</span>
          <span class="snl-rule-chip">${sixLabel}</span>
        </div>

        <div class="snl-player-pill seat-1${p1Active ? ' is-active' : ''}${state.winnerSeat === 1 ? ' is-winner' : ''}">
          <div class="snl-pill-meta is-right">
            <span class="snl-pill-name">${escapeHtml(p1.name)}${mySeat === 1 ? ' <em>you</em>' : ''}</span>
            <span class="snl-pill-pos">Square <strong>${state.positions?.[1] ?? 0}</strong>/100</span>
          </div>
          <span class="snl-pill-token seat-1">${playerTokenContent(p1, 1)}</span>
        </div>
      </div>

      ${renderCallout(state, players)}

      <div class="snl-board-frame">
        <div class="snl-board-stage">
          ${buildBoardSvg(ladders, snakes)}
          <div class="snl-pawns-layer" aria-label="Player positions">
            <div class="snl-pawn seat-0${p0Active ? ' is-turn' : ''}${p0Coords.onStartPad ? ' is-waiting' : ''}" data-seat="0" style="left:${p0Coords.left.toFixed(2)}%;top:${p0Coords.top.toFixed(2)}%;" title="${escapeHtml(p0.name)}: square ${displayPositions[0]}">
              <span>${playerTokenContent(p0, 0)}</span>
            </div>
            <div class="snl-pawn seat-1${p1Active ? ' is-turn' : ''}${p1Coords.onStartPad ? ' is-waiting' : ''}" data-seat="1" style="left:${p1Coords.left.toFixed(2)}%;top:${p1Coords.top.toFixed(2)}%;" title="${escapeHtml(p1.name)}: square ${displayPositions[1]}">
              <span>${playerTokenContent(p1, 1)}</span>
            </div>
          </div>
        </div>
      </div>

      <div class="snl-controls">
        <div class="snl-die-wrap${isTumbling ? ' is-rolling' : ''}" aria-label="${diceVal ? `Die showing ${diceVal}` : 'Die ready'}">
          ${buildDiceSvg(diceVal, { tumbling: isTumbling, empty: isEmptyDie })}
        </div>

        <button
          type="button"
          class="snl-roll-btn seat-${isMyTurn ? mySeat : (state.turnSeat ?? mySeat)}${isMyTurn ? ' is-ready' : ''}"
          data-action="roll"
          ${!isMyTurn || pendingRollLock || animLock ? 'disabled' : ''}
        >
          ${rollBtnLabel}
        </button>
      </div>

      <div class="snl-feed-card">
        <div class="snl-feed-head">
          <span>Roll Feed</span>
          <span class="snl-feed-count">${state.history?.length || 0} recent</span>
        </div>
        ${renderFeed(state.history, players)}
      </div>
    </div>
  `;
}

function render(state, ctx) {
  if (!rootEl || !state) return;
  currentState = state;
  currentCtx = ctx;

  // Preserve the static SVG markup on updates when possible, or rebuild cleanly
  const existingSvg = rootEl.querySelector('.snl-board-svg');
  if (!existingSvg) {
    rootEl.innerHTML = buildShell(state, ctx);
    return;
  }

  const mySeat = ctx?.mySeat ?? 0;
  const players = ctx?.players || [];
  const p0 = getPlayer(players, 0);
  const p1 = getPlayer(players, 1);
  const isPlaying = state.status === 'playing';
  const isMyTurn = isPlaying && state.turnSeat === mySeat;
  const turnPlayer = state.turnSeat === 0 || state.turnSeat === 1 ? getPlayer(players, state.turnSeat) : null;

  // Patch HUD pills
  const pill0 = rootEl.querySelector('.snl-player-pill.seat-0');
  const pill1 = rootEl.querySelector('.snl-player-pill.seat-1');
  if (pill0) {
    pill0.classList.toggle('is-active', isPlaying && state.turnSeat === 0);
    pill0.classList.toggle('is-winner', state.winnerSeat === 0);
    const posEl = pill0.querySelector('.snl-pill-pos strong');
    if (posEl) posEl.textContent = String(state.positions?.[0] ?? 0);
  }
  if (pill1) {
    pill1.classList.toggle('is-active', isPlaying && state.turnSeat === 1);
    pill1.classList.toggle('is-winner', state.winnerSeat === 1);
    const posEl = pill1.querySelector('.snl-pill-pos strong');
    if (posEl) posEl.textContent = String(state.positions?.[1] ?? 0);
  }

  // Patch rules chips
  const chips = rootEl.querySelectorAll('.snl-rule-chip');
  if (chips.length >= 2) {
    chips[0].textContent = state.settings?.exactFinish === false ? 'Overshoot wins' : 'Exact 100';
    chips[1].textContent = state.settings?.extraOnSix === false ? 'No bonus on 6' : '6 = Bonus roll';
  }

  // Patch callout only when its markup changes so unrelated updates don't re-trigger animations
  const oldCallout = rootEl.querySelector('.snl-callout');
  const nextCalloutHtml = renderCallout(state, players);
  if (oldCallout && nextCalloutHtml !== lastCalloutHtml) {
    lastCalloutHtml = nextCalloutHtml;
    oldCallout.outerHTML = nextCalloutHtml;
  }

  // Patch pawn active states & positions
  const pawn0 = rootEl.querySelector('.snl-pawn[data-seat="0"]');
  const pawn1 = rootEl.querySelector('.snl-pawn[data-seat="1"]');
  if (pawn0) {
    pawn0.classList.toggle('is-turn', isPlaying && state.turnSeat === 0);
    pawn0.title = `${p0.name}: square ${displayPositions[0]}`;
  }
  if (pawn1) {
    pawn1.classList.toggle('is-turn', isPlaying && state.turnSeat === 1);
    pawn1.title = `${p1.name}: square ${displayPositions[1]}`;
  }
  updatePawnNodes();

  // Patch die
  const dieWrap = rootEl.querySelector('.snl-die-wrap');
  if (dieWrap) {
    const val = displayedDice ?? state.diceValue;
    dieWrap.classList.toggle('is-rolling', isTumbling);
    dieWrap.innerHTML = buildDiceSvg(val, { tumbling: isTumbling, empty: !val });
    dieWrap.setAttribute('aria-label', val ? `Die showing ${val}` : 'Die ready');
  }

  // Patch roll button
  const btn = rootEl.querySelector('.snl-roll-btn');
  if (btn) {
    let label = '🎲 Roll Dice';
    if (state.status === 'finished') {
      const winner = getPlayer(players, state.winnerSeat);
      label = state.winnerSeat === mySeat ? '🏆 You Won!' : `🏆 ${winner.name} Won`;
    } else if (!isMyTurn) {
      label = `Waiting for ${turnPlayer?.name || 'Partner'}…`;
    }
    btn.textContent = label;
    btn.disabled = !isMyTurn || pendingRollLock || animLock;
    btn.className = `snl-roll-btn seat-${isMyTurn ? mySeat : (state.turnSeat ?? mySeat)}${isMyTurn ? ' is-ready' : ''}`;
  }

  // Patch feed
  const feedCard = rootEl.querySelector('.snl-feed-card');
  if (feedCard) {
    const countEl = feedCard.querySelector('.snl-feed-count');
    if (countEl) countEl.textContent = `${state.history?.length || 0} recent`;
    const listWrap = feedCard.querySelector('.snl-feed-list, .snl-feed-empty');
    if (listWrap) listWrap.outerHTML = renderFeed(state.history, players);
  }
}

function playRollFeedback(state, lr, ctx) {
  if (!ctx || !lr) return;
  if (state.status === 'finished') {
    // Hub owns the grand Victory Spotlight & win/lose audio
    return;
  } else if (lr.climbed) {
    ctx.audio?.score?.();
    ctx.haptics?.([18, 28, 22]);
  } else if (lr.bitten) {
    ctx.audio?.lose?.();
    ctx.haptics?.([30, 20, 30]);
  } else if (lr.bonusRoll) {
    ctx.audio?.score?.();
    ctx.haptics?.([16, 20]);
  } else if (lr.seat === ctx.mySeat) {
    ctx.audio?.pop?.();
    ctx.haptics?.(12);
  } else {
    ctx.audio?.click?.();
  }
}

function runRollAnimation(state, ctx) {
  clearTimers();
  const lr = state.lastRoll;
  if (!lr) {
    animLock = false;
    displayPositions = [...(state.positions || [0, 0])];
    displayedDice = state.diceValue;
    isTumbling = false;
    render(state, ctx);
    return;
  }

  // Keep Roll button cleanly locked until dice + step-by-step hop + climb/slide finish!
  animLock = true;
  isTumbling = true;
  let tick = 0;
  displayedDice = ((lr.dice + 2) % 6) + 1;

  // Hold moved pawn at starting square during the dice tumble
  const startPos = [...(state.positions || [0, 0])];
  startPos[lr.seat] = lr.from;
  displayPositions = startPos;

  render(state, ctx);

  activeTumbleInterval = setInterval(() => {
    tick += 1;
    displayedDice = ((lr.dice + tick * 2) % 6) + 1;
    const dieWrap = rootEl?.querySelector('.snl-die-wrap');
    if (dieWrap) {
      dieWrap.innerHTML = buildDiceSvg(displayedDice, { tumbling: true, empty: false });
    }
  }, 80);

  const tumbleMs = 340;
  const stepMs = 95;
  const hopCount = (!lr.overshot && lr.mid > lr.from) ? (lr.mid - lr.from) : 0;
  const hopsFinishMs = tumbleMs + hopCount * stepMs;

  activeTumbleTimeout = setTimeout(() => {
    if (activeTumbleInterval) {
      clearInterval(activeTumbleInterval);
      activeTumbleInterval = null;
    }
    isTumbling = false;
    displayedDice = lr.dice;
    render(state, ctx);

    if (hopCount > 0) {
      for (let step = 1; step <= hopCount; step += 1) {
        const tid = setTimeout(() => {
          const nextPos = [...displayPositions];
          nextPos[lr.seat] = lr.from + step;
          displayPositions = nextPos;
          updatePawnNodes();
          const pawn = rootEl?.querySelector(`.snl-pawn[data-seat="${lr.seat}"]`);
          if (pawn) {
            pawn.classList.remove('is-hop');
            void pawn.offsetWidth;
            pawn.classList.add('is-hop');
          }
          if (step === hopCount && !lr.climbed && !lr.bitten) {
            playRollFeedback(state, lr, ctx);
            if (pawn) {
              pawn.classList.remove('is-landed');
              void pawn.offsetWidth;
              pawn.classList.add('is-landed');
            }
          } else {
            ctx?.audio?.click?.();
          }
        }, (step - 1) * stepMs + 20);
        hopTimeouts.push(tid);
      }
    } else {
      displayPositions = [...(state.positions || [0, 0])];
      updatePawnNodes();
      playRollFeedback(state, lr, ctx);
    }
  }, tumbleMs);

  if (lr.climbed || lr.bitten) {
    activeSlideTimeout = setTimeout(() => {
      // Glow the triggered ladder or snake SVG element
      const sel = lr.climbed
        ? `.snl-ladder[data-ladder="${lr.mid}-${lr.to}"]`
        : `.snl-snake[data-snake="${lr.mid}-${lr.to}"]`;
      const fxNode = rootEl?.querySelector(sel);
      if (fxNode) {
        fxNode.classList.add('is-triggered');
        fxClearTimeout = setTimeout(() => fxNode.classList.remove('is-triggered'), 950);
      }

      displayPositions = [...(state.positions || [0, 0])];
      updatePawnNodes();
      playRollFeedback(state, lr, ctx);
      const pawn = rootEl?.querySelector(`.snl-pawn[data-seat="${lr.seat}"]`);
      if (pawn) {
        pawn.classList.remove('is-hop', 'is-climb', 'is-slide');
        void pawn.offsetWidth;
        pawn.classList.add(lr.climbed ? 'is-climb' : 'is-slide');
      }
    }, hopsFinishMs + 140);
  }

  const totalLockMs = (lr.climbed || lr.bitten) ? (hopsFinishMs + 640) : (hopsFinishMs + 180);
  activeAnimUnlockTimeout = setTimeout(() => {
    activeAnimUnlockTimeout = null;
    animLock = false;
    if (rootEl && currentState && currentCtx) {
      render(currentState, currentCtx);
    }
  }, totalLockMs);
}

function onClick(e) {
  if (!currentState || !currentCtx || pendingRollLock || animLock) return;
  const btn = e.target.closest('button[data-action="roll"]');
  if (!btn || btn.disabled) return;
  if (currentState.status !== 'playing' || currentState.turnSeat !== currentCtx.mySeat) return;

  pendingRollLock = true;
  btn.disabled = true;
  currentCtx.audio?.click?.();
  currentCtx.haptics?.(12);

  Promise.resolve(currentCtx.sendAction('roll', {}))
    .finally(() => {
      pendingRollLock = false;
      if (rootEl && currentState && currentCtx) {
        const b = rootEl.querySelector('button[data-action="roll"]');
        if (b) {
          b.disabled = animLock || currentState.status !== 'playing' || currentState.turnSeat !== currentCtx.mySeat;
        }
      }
    });
}

export default {
  mount(container, ctx, state) {
    clearTimers();
    rootEl = container;
    pendingRollLock = false;
    animLock = false;
    isTumbling = false;
    displayPositions = [...(state?.positions || [0, 0])];
    displayedDice = state?.diceValue ?? null;
    lastAnimatedRollKey = getRollKey(state);
    lastCalloutHtml = renderCallout(state, ctx?.players || []);
    rootEl.addEventListener('click', onClick);
    rootEl.innerHTML = buildShell(state, ctx);
    currentState = state;
    currentCtx = ctx;
  },

  update(state, event, ctx) {
    if (!state) return;

    // Rematch / fresh round reset
    if (state.lastRoll === null && currentState?.lastRoll !== null) {
      clearTimers();
      isTumbling = false;
      animLock = false;
      pendingRollLock = false;
      displayPositions = [...(state.positions || [0, 0])];
      displayedDice = null;
      lastAnimatedRollKey = '';
      render(state, ctx);
      return;
    }

    const rollKey = getRollKey(state);
    const isNewRoll = Boolean(rollKey && rollKey !== lastAnimatedRollKey);

    if (isNewRoll) {
      lastAnimatedRollKey = rollKey;
      runRollAnimation(state, ctx);
    } else if (!animLock) {
      displayPositions = [...(state.positions || [0, 0])];
      displayedDice = state.diceValue ?? null;
      render(state, ctx);
    } else {
      // Keep latest state synced without interrupting active tumble/slide animation
      currentState = state;
      currentCtx = ctx;
    }
  },

  unmount() {
    clearTimers();
    if (rootEl) {
      rootEl.removeEventListener('click', onClick);
    }
    rootEl = null;
    currentCtx = null;
    currentState = null;
    pendingRollLock = false;
    animLock = false;
    isTumbling = false;
    displayPositions = [0, 0];
    displayedDice = null;
    lastAnimatedRollKey = '';
    lastCalloutHtml = '';
  },
};
