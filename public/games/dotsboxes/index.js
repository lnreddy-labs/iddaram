const SVG_NS = 'http://www.w3.org/2000/svg';
const CELL = 80;
const PAD = 42;
const HIT_INSET = 10;

let rootEl = null;
let boardHost = null;
let hudEl = null;
let bonusEl = null;
let footerEl = null;
let currentCtx = null;
let currentState = null;
let sending = false;
let boardClickHandler = null;
let boardKeyHandler = null;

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

function getBoxMark(player) {
  if (player?.avatar && player.avatar.trim()) return player.avatar.trim();
  const initial = (player?.name || 'P').trim().charAt(0).toUpperCase();
  return initial || 'P';
}

function isLastLine(lastLine, orientation, row, col) {
  return (
    Boolean(lastLine) &&
    lastLine.orientation === orientation &&
    lastLine.row === row &&
    lastLine.col === col
  );
}

function isLastClaimed(lastClaimed, row, col) {
  return Array.isArray(lastClaimed) && lastClaimed.some((b) => b.row === row && b.col === col);
}

function isEndpointOfLastLine(lastLine, r, c) {
  if (!lastLine) return false;
  if (lastLine.orientation === 'h') {
    return r === lastLine.row && (c === lastLine.col || c === lastLine.col + 1);
  }
  return c === lastLine.col && (r === lastLine.row || r === lastLine.row + 1);
}

function submitLine(orientation, row, col) {
  if (sending || !currentState || !currentCtx) return;
  if (currentState.status !== 'playing') return;
  if (currentState.turnSeat !== currentCtx.mySeat) {
    currentCtx.toast?.('Wait for your partner’s turn!');
    return;
  }
  const already =
    orientation === 'h'
      ? currentState.hLines?.[row]?.[col] !== null
      : currentState.vLines?.[row]?.[col] !== null;
  if (already) return;

  sending = true;
  rootEl?.classList.add('is-sending');
  currentCtx.sendAction('line', { orientation, row, col }).finally(() => {
    sending = false;
    rootEl?.classList.remove('is-sending');
  });
}

function renderHud(state, ctx) {
  const p0 = getPlayer(ctx, 0);
  const p1 = getPlayer(ctx, 1);
  const mySeat = ctx?.mySeat ?? 0;
  const s0 = state.scores?.[0] ?? 0;
  const s1 = state.scores?.[1] ?? 0;
  const playing = state.status === 'playing';
  const myTurn = playing && state.turnSeat === mySeat;
  const activeSeat = playing ? state.turnSeat : null;

  let statusText = '';
  let statusCls = 'db-status';
  if (playing) {
    const activePlayer = getPlayer(ctx, activeSeat);
    statusText = myTurn ? 'Your turn' : `${activePlayer.name}’s turn`;
    statusCls += activeSeat === 0 ? ' is-p0' : ' is-p1';
  } else if (state.isTie) {
    statusText = `Tie · ${s0}–${s1}`;
    statusCls += ' is-tie';
  } else {
    const winner = getPlayer(ctx, state.winnerSeat);
    statusText = state.winnerSeat === mySeat ? 'You won!' : `${winner.name} wins!`;
    statusCls += state.winnerSeat === 0 ? ' is-p0' : ' is-p1';
  }

  hudEl.innerHTML = `
    <div class="db-score-pill p0${activeSeat === 0 ? ' is-active' : ''}${state.winnerSeat === 0 ? ' is-winner' : ''}">
      <span class="db-pill-avatar">${escapeHtml(getBoxMark(p0))}</span>
      <span class="db-pill-name">${escapeHtml(p0.name)}</span>
      <strong class="db-pill-score">${s0}</strong>
    </div>
    <div class="${statusCls}">
      <span class="db-status-dot"></span>
      <span>${escapeHtml(statusText)}</span>
    </div>
    <div class="db-score-pill p1${activeSeat === 1 ? ' is-active' : ''}${state.winnerSeat === 1 ? ' is-winner' : ''}">
      <strong class="db-pill-score">${s1}</strong>
      <span class="db-pill-name">${escapeHtml(p1.name)}</span>
      <span class="db-pill-avatar">${escapeHtml(getBoxMark(p1))}</span>
    </div>
  `;
}

function renderBonusBanner(state, ctx) {
  const claimedCount = state.lastClaimed?.length || 0;
  if (state.status !== 'playing' || claimedCount === 0 || !state.lastLine) {
    bonusEl.className = 'db-bonus-banner is-hidden';
    bonusEl.innerHTML = '';
    return;
  }

  const scorerSeat = state.lastLine.seat;
  const isMe = scorerSeat === (ctx?.mySeat ?? 0);
  const scorer = getPlayer(ctx, scorerSeat);
  const boxLabel = claimedCount === 2 ? 'Double box! +2' : '+1 box';
  const headline = isMe
    ? `Bonus turn! ${boxLabel} — go again!`
    : `${scorer.name} gets a bonus turn! (${boxLabel})`;

  bonusEl.className = `db-bonus-banner ${scorerSeat === 0 ? 'p0' : 'p1'}`;
  bonusEl.innerHTML = `<span class="db-bonus-spark">✨</span><span>${escapeHtml(headline)}</span>`;
  // Restart pop animation cleanly on subsequent chains
  void bonusEl.offsetWidth;
  bonusEl.classList.add('is-pop');
}

function renderBoard(state, ctx) {
  const size = state.size || 4;
  const total = PAD * 2 + size * CELL;
  const myTurn = state.status === 'playing' && state.turnSeat === (ctx?.mySeat ?? 0);
  const turnCls = state.turnSeat === 0 ? 'turn-p0' : 'turn-p1';
  const p0 = getPlayer(ctx, 0);
  const p1 = getPlayer(ctx, 1);

  const svg = svgEl('svg', {
    class: `db-svg ${myTurn ? `can-play ${turnCls}` : 'is-waiting'}`,
    viewBox: `0 0 ${total} ${total}`,
    role: 'group',
    'aria-label': `Dots and Boxes ${size} by ${size} grid`,
  });

  // Soft stationery grid backdrop
  svgEl('rect', {
    class: 'db-grid-bg',
    x: PAD - 18,
    y: PAD - 18,
    width: size * CELL + 36,
    height: size * CELL + 36,
    rx: 20,
    ry: 20,
  }, svg);

  // 1. Claimed boxes layer
  const boxesGroup = svgEl('g', { class: 'db-boxes' }, svg);
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const owner = state.boxes?.[r]?.[c];
      if (owner !== 0 && owner !== 1) continue;
      const isNew = isLastClaimed(state.lastClaimed, r, c);
      const x = PAD + c * CELL;
      const y = PAD + r * CELL;
      const cx = x + CELL / 2;
      const cy = y + CELL / 2;
      const inset = 6;
      const ownerPlayer = owner === 0 ? p0 : p1;

      const boxG = svgEl('g', {
        class: `db-box p${owner}${isNew ? ' is-new' : ''}`,
        style: `transform-origin: ${cx}px ${cy}px`,
      }, boxesGroup);

      svgEl('rect', {
        class: 'db-box-fill',
        x: x + inset,
        y: y + inset,
        width: CELL - inset * 2,
        height: CELL - inset * 2,
        rx: 12,
        ry: 12,
      }, boxG);

      const markText = svgEl('text', {
        class: 'db-box-mark',
        x: cx,
        y: cy + 2,
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
        'font-size': size >= 6 ? 24 : size === 5 ? 26 : 30,
      }, boxG);
      markText.textContent = getBoxMark(ownerPlayer);
    }
  }

  // 2. Subtle dashed guide lines for undrawn edges
  const guidesGroup = svgEl('g', { class: 'db-guides' }, svg);
  for (let r = 0; r <= size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (state.hLines?.[r]?.[c] !== null) continue;
      svgEl('line', {
        class: 'db-guide-line',
        x1: PAD + c * CELL,
        y1: PAD + r * CELL,
        x2: PAD + (c + 1) * CELL,
        y2: PAD + r * CELL,
      }, guidesGroup);
    }
  }
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c <= size; c += 1) {
      if (state.vLines?.[r]?.[c] !== null) continue;
      svgEl('line', {
        class: 'db-guide-line',
        x1: PAD + c * CELL,
        y1: PAD + r * CELL,
        x2: PAD + c * CELL,
        y2: PAD + (r + 1) * CELL,
      }, guidesGroup);
    }
  }

  // 3. Drawn player lines layer (with last-line pulse halo)
  const linesGroup = svgEl('g', { class: 'db-lines' }, svg);
  const drawCompletedLine = (orientation, r, c, owner, x1, y1, x2, y2) => {
    const last = isLastLine(state.lastLine, orientation, r, c);
    if (last) {
      svgEl('line', {
        class: `db-line-pulse p${owner}`,
        x1, y1, x2, y2,
      }, linesGroup);
    }
    svgEl('line', {
      class: `db-line p${owner}${last ? ' is-last' : ''}`,
      x1, y1, x2, y2,
    }, linesGroup);
  };

  for (let r = 0; r <= size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const owner = state.hLines?.[r]?.[c];
      if (owner !== 0 && owner !== 1) continue;
      const x1 = PAD + c * CELL;
      const y1 = PAD + r * CELL;
      drawCompletedLine('h', r, c, owner, x1, y1, x1 + CELL, y1);
    }
  }
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c <= size; c += 1) {
      const owner = state.vLines?.[r]?.[c];
      if (owner !== 0 && owner !== 1) continue;
      const x1 = PAD + c * CELL;
      const y1 = PAD + r * CELL;
      drawCompletedLine('v', r, c, owner, x1, y1, x1, y1 + CELL);
    }
  }

  // 4. Interactive wide hit targets + hover preview for undrawn edges
  if (myTurn) {
    const hitsGroup = svgEl('g', { class: 'db-hits' }, svg);
    const addTarget = (orientation, r, c, x1, y1, x2, y2, hx1, hy1, hx2, hy2) => {
      const g = svgEl('g', {
        class: 'db-edge-target',
        role: 'button',
        tabindex: '0',
        'data-o': orientation,
        'data-r': r,
        'data-c': c,
        'aria-label': `Draw ${orientation === 'h' ? 'horizontal' : 'vertical'} line at row ${r + 1}, column ${c + 1}`,
      }, hitsGroup);

      svgEl('line', {
        class: 'db-edge-preview',
        x1, y1, x2, y2,
      }, g);

      svgEl('line', {
        class: 'db-edge-hit',
        x1: hx1, y1: hy1, x2: hx2, y2: hy2,
      }, g);
    };

    for (let r = 0; r <= size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (state.hLines?.[r]?.[c] !== null) continue;
        const x1 = PAD + c * CELL;
        const y = PAD + r * CELL;
        const x2 = x1 + CELL;
        addTarget('h', r, c, x1, y, x2, y, x1 + HIT_INSET, y, x2 - HIT_INSET, y);
      }
    }
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c <= size; c += 1) {
        if (state.vLines?.[r]?.[c] !== null) continue;
        const x = PAD + c * CELL;
        const y1 = PAD + r * CELL;
        const y2 = y1 + CELL;
        addTarget('v', r, c, x, y1, x, y2, x, y1 + HIT_INSET, x, y2 - HIT_INSET);
      }
    }
  }

  // 5. Dots layer (always crisp on top)
  const dotsGroup = svgEl('g', { class: 'db-dots' }, svg);
  const dotRadius = size >= 6 ? 6.2 : size === 5 ? 6.8 : 7.5;
  for (let r = 0; r <= size; r += 1) {
    for (let c = 0; c <= size; c += 1) {
      const lastDot = isEndpointOfLastLine(state.lastLine, r, c);
      svgEl('circle', {
        class: `db-dot${lastDot ? ` is-last p${state.lastLine.seat}` : ''}`,
        cx: PAD + c * CELL,
        cy: PAD + r * CELL,
        r: lastDot ? dotRadius + 1.4 : dotRadius,
      }, dotsGroup);
    }
  }

  boardHost.innerHTML = '';
  boardHost.appendChild(svg);
}

function renderFooter(state) {
  const size = state.size || 4;
  const totalBoxes = size * size;
  const claimed = (state.scores?.[0] ?? 0) + (state.scores?.[1] ?? 0);
  const left = Math.max(0, totalBoxes - claimed);
  const pct = totalBoxes > 0 ? Math.round((claimed / totalBoxes) * 100) : 0;

  footerEl.innerHTML = `
    <div class="db-progress-wrap" aria-hidden="true">
      <div class="db-progress-p0" style="width:${totalBoxes ? ((state.scores?.[0] ?? 0) / totalBoxes) * 100 : 0}%"></div>
      <div class="db-progress-p1" style="width:${totalBoxes ? ((state.scores?.[1] ?? 0) / totalBoxes) * 100 : 0}%"></div>
    </div>
    <span class="db-progress-text">
      ${state.status === 'finished'
        ? `Board complete · ${totalBoxes} of ${totalBoxes} boxes claimed`
        : `${claimed}/${totalBoxes} boxes claimed · ${left} left (${pct}%)`}
    </span>
  `;
}

function render(state, ctx) {
  if (!rootEl || !state) return;
  currentState = state;
  currentCtx = ctx;
  renderHud(state, ctx);
  renderBonusBanner(state, ctx);
  renderBoard(state, ctx);
  renderFooter(state);
}

function playFeedback(state, event, ctx) {
  if (!event || event.type !== 'line' || !ctx) return;
  if (event.finished) {
    if (state.isTie) {
      ctx.audio?.tie?.();
    } else if (state.winnerSeat === ctx.mySeat) {
      ctx.audio?.win?.();
      ctx.confetti?.(90);
    } else {
      ctx.audio?.lose?.();
    }
    return;
  }
  if (event.claimed && event.claimed.length > 0) {
    ctx.audio?.score?.();
    ctx.haptics?.(event.claimed.length > 1 ? [20, 32, 28, 32, 20] : [18, 28, 22]);
  } else {
    ctx.audio?.click?.();
    ctx.haptics?.(12);
  }
}

export default {
  mount(container, ctx, state) {
    rootEl = el('div', { className: 'db-wrap' }, container);
    hudEl = el('div', { className: 'db-hud' }, rootEl);
    bonusEl = el('div', { className: 'db-bonus-banner is-hidden' }, rootEl);
    const card = el('div', { className: 'db-board-card' }, rootEl);
    boardHost = el('div', { className: 'db-board-host' }, card);
    footerEl = el('div', { className: 'db-footer' }, rootEl);

    boardClickHandler = (e) => {
      const target = e.target?.closest?.('.db-edge-target');
      if (!target) return;
      const o = target.getAttribute('data-o');
      const r = Number(target.getAttribute('data-r'));
      const c = Number(target.getAttribute('data-c'));
      if ((o === 'h' || o === 'v') && Number.isInteger(r) && Number.isInteger(c)) {
        submitLine(o, r, c);
      }
    };

    boardKeyHandler = (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const target = e.target?.closest?.('.db-edge-target');
      if (!target) return;
      e.preventDefault();
      const o = target.getAttribute('data-o');
      const r = Number(target.getAttribute('data-r'));
      const c = Number(target.getAttribute('data-c'));
      if ((o === 'h' || o === 'v') && Number.isInteger(r) && Number.isInteger(c)) {
        submitLine(o, r, c);
      }
    };

    boardHost.addEventListener('click', boardClickHandler);
    boardHost.addEventListener('keydown', boardKeyHandler);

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
    if (boardHost && boardClickHandler) {
      boardHost.removeEventListener('click', boardClickHandler);
    }
    if (boardHost && boardKeyHandler) {
      boardHost.removeEventListener('keydown', boardKeyHandler);
    }
    if (rootEl && rootEl.parentNode) {
      rootEl.parentNode.removeChild(rootEl);
    }
    rootEl = null;
    boardHost = null;
    hudEl = null;
    bonusEl = null;
    footerEl = null;
    currentCtx = null;
    currentState = null;
    sending = false;
    boardClickHandler = null;
    boardKeyHandler = null;
  },
};
