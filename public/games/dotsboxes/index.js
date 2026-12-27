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

// Persistent SVG board nodes
let builtSize = 0;
let boardSvg = null;
let boxNodes = new Map();
let edgeNodes = new Map();
let dotNodes = new Map();
let lastMoveSig = '';
let lastBonusSig = '';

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
    lastBonusSig = '';
    bonusEl.className = 'db-bonus-banner is-hidden';
    bonusEl.innerHTML = '';
    return;
  }

  const ll = state.lastLine;
  const sig = `${ll.orientation}:${ll.row}:${ll.col}:${ll.seat}:${claimedCount}`;
  const isNewBonus = sig !== lastBonusSig;
  lastBonusSig = sig;

  const scorerSeat = ll.seat;
  const isMe = scorerSeat === (ctx?.mySeat ?? 0);
  const scorer = getPlayer(ctx, scorerSeat);
  const boxLabel = claimedCount === 2 ? 'Double box! +2' : '+1 box';
  const headline = isMe
    ? `Bonus turn! ${boxLabel} — go again!`
    : `${scorer.name} gets a bonus turn! (${boxLabel})`;

  bonusEl.className = `db-bonus-banner ${scorerSeat === 0 ? 'p0' : 'p1'}`;
  bonusEl.innerHTML = `<span class="db-bonus-spark">✨</span><span>${escapeHtml(headline)}</span>`;
  if (isNewBonus) {
    void bonusEl.offsetWidth;
    bonusEl.classList.add('is-pop');
  }
}

function ensureBoardSvg(size) {
  if (boardSvg && builtSize === size && boardHost && boardHost.contains(boardSvg)) return;
  builtSize = size;
  boxNodes.clear();
  edgeNodes.clear();
  dotNodes.clear();

  const total = PAD * 2 + size * CELL;
  boardSvg = svgEl('svg', {
    class: 'db-svg is-waiting',
    viewBox: `0 0 ${total} ${total}`,
    role: 'group',
    'aria-label': `Dots and Boxes ${size} by ${size} grid`,
  });

  svgEl('rect', {
    class: 'db-grid-bg',
    x: PAD - 18,
    y: PAD - 18,
    width: size * CELL + 36,
    height: size * CELL + 36,
    rx: 20,
    ry: 20,
  }, boardSvg);

  const boxesGroup = svgEl('g', { class: 'db-boxes' }, boardSvg);
  const guidesGroup = svgEl('g', { class: 'db-guides' }, boardSvg);
  const linesGroup = svgEl('g', { class: 'db-lines' }, boardSvg);
  const hitsGroup = svgEl('g', { class: 'db-hits' }, boardSvg);
  const dotsGroup = svgEl('g', { class: 'db-dots' }, boardSvg);

  // 1. Pre-create persistent boxes
  const inset = 6;
  const markSize = size >= 6 ? 24 : size === 5 ? 26 : 30;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const x = PAD + c * CELL;
      const y = PAD + r * CELL;
      const cx = x + CELL / 2;
      const cy = y + CELL / 2;

      const g = svgEl('g', {
        class: 'db-box is-empty',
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
      }, g);

      const mark = svgEl('text', {
        class: 'db-box-mark',
        x: cx,
        y: cy + 2,
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
        'font-size': markSize,
      }, g);

      g.addEventListener('animationend', () => g.classList.remove('is-new'));
      boxNodes.set(`${r}:${c}`, { g, mark, owner: null });
    }
  }

  // 2–4. Pre-create persistent edge guides, ink lines, pulse halos, and hit targets
  const registerEdge = (orientation, r, c, x1, y1, x2, y2, hx1, hy1, hx2, hy2) => {
    const guide = svgEl('line', { class: 'db-guide-line', x1, y1, x2, y2 }, guidesGroup);
    const pulse = svgEl('line', { class: 'db-line-pulse is-hidden', x1, y1, x2, y2 }, linesGroup);
    const line = svgEl('line', {
      class: 'db-line is-hidden',
      x1,
      y1,
      x2,
      y2,
      pathLength: '100',
    }, linesGroup);
    line.addEventListener('animationend', () => line.classList.remove('is-drawing'));

    const hitGroup = svgEl('g', {
      class: 'db-edge-target is-hidden',
      role: 'button',
      tabindex: '0',
      'data-o': orientation,
      'data-r': r,
      'data-c': c,
      'aria-label': `Draw ${orientation === 'h' ? 'horizontal' : 'vertical'} line at row ${r + 1}, column ${c + 1}`,
    }, hitsGroup);
    svgEl('line', { class: 'db-edge-preview', x1, y1, x2, y2 }, hitGroup);
    svgEl('line', { class: 'db-edge-hit', x1: hx1, y1: hy1, x2: hx2, y2: hy2 }, hitGroup);

    edgeNodes.set(`${orientation}:${r}:${c}`, { guide, pulse, line, hitGroup, owner: null });
  };

  for (let r = 0; r <= size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const x1 = PAD + c * CELL;
      const y = PAD + r * CELL;
      const x2 = x1 + CELL;
      registerEdge('h', r, c, x1, y, x2, y, x1 + HIT_INSET, y, x2 - HIT_INSET, y);
    }
  }
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c <= size; c += 1) {
      const x = PAD + c * CELL;
      const y1 = PAD + r * CELL;
      const y2 = y1 + CELL;
      registerEdge('v', r, c, x, y1, x, y2, x, y1 + HIT_INSET, x, y2 - HIT_INSET);
    }
  }

  // 5. Pre-create persistent dots on top
  const dotRadius = size >= 6 ? 6.2 : size === 5 ? 6.8 : 7.5;
  for (let r = 0; r <= size; r += 1) {
    for (let c = 0; c <= size; c += 1) {
      const dot = svgEl('circle', {
        class: 'db-dot',
        cx: PAD + c * CELL,
        cy: PAD + r * CELL,
        r: dotRadius,
      }, dotsGroup);
      dotNodes.set(`${r}:${c}`, { dot, baseRadius: dotRadius });
    }
  }

  boardHost.innerHTML = '';
  boardHost.appendChild(boardSvg);
}

function renderBoard(state, ctx) {
  const size = state.size || 4;
  ensureBoardSvg(size);

  const myTurn = state.status === 'playing' && state.turnSeat === (ctx?.mySeat ?? 0);
  const turnCls = state.turnSeat === 0 ? 'turn-p0' : 'turn-p1';
  const p0 = getPlayer(ctx, 0);
  const p1 = getPlayer(ctx, 1);

  const ll = state.lastLine;
  const moveSig = ll ? `${ll.orientation}:${ll.row}:${ll.col}:${ll.seat}` : '';
  const isFreshMove = Boolean(moveSig && moveSig !== lastMoveSig && lastMoveSig !== '__INIT__');
  if (lastMoveSig === '') {
    lastMoveSig = moveSig || '__INIT__';
  } else {
    lastMoveSig = moveSig || '__INIT__';
  }

  boardSvg.setAttribute('class', `db-svg ${myTurn ? `can-play ${turnCls}` : 'is-waiting'}`);

  // Patch boxes in place
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const node = boxNodes.get(`${r}:${c}`);
      if (!node) continue;
      const owner = state.boxes?.[r]?.[c];
      const validOwner = owner === 0 || owner === 1 ? owner : null;
      const newlyClaimed = validOwner !== null && node.owner === null && isFreshMove && isLastClaimed(state.lastClaimed, r, c);
      node.owner = validOwner;

      if (validOwner === null) {
        node.g.setAttribute('class', 'db-box is-empty');
        node.mark.textContent = '';
      } else {
        const ownerPlayer = validOwner === 0 ? p0 : p1;
        node.mark.textContent = getBoxMark(ownerPlayer);
        node.g.setAttribute('class', `db-box p${validOwner}`);
        if (newlyClaimed) {
          void node.g.getBoundingClientRect();
          node.g.classList.add('is-new');
        }
      }
    }
  }

  // Patch edges in place
  const updateEdge = (orientation, r, c, ownerRaw) => {
    const node = edgeNodes.get(`${orientation}:${r}:${c}`);
    if (!node) return;
    const owner = ownerRaw === 0 || ownerRaw === 1 ? ownerRaw : null;
    const newlyDrawn = owner !== null && node.owner === null && isFreshMove;
    node.owner = owner;

    const isUndrawn = owner === null;
    const last = !isUndrawn && isLastLine(state.lastLine, orientation, r, c);

    node.guide.classList.toggle('is-hidden', !isUndrawn);
    node.hitGroup.classList.toggle('is-hidden', !(isUndrawn && myTurn));

    if (isUndrawn) {
      node.line.setAttribute('class', 'db-line is-hidden');
      node.pulse.setAttribute('class', 'db-line-pulse is-hidden');
    } else {
      node.line.setAttribute('class', `db-line p${owner}${last ? ' is-last' : ''}`);
      if (newlyDrawn) {
        void node.line.getBoundingClientRect();
        node.line.classList.add('is-drawing');
      }
      node.pulse.setAttribute('class', last ? `db-line-pulse p${owner}` : 'db-line-pulse is-hidden');
    }
  };

  for (let r = 0; r <= size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      updateEdge('h', r, c, state.hLines?.[r]?.[c]);
    }
  }
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c <= size; c += 1) {
      updateEdge('v', r, c, state.vLines?.[r]?.[c]);
    }
  }

  // Patch dots in place
  for (let r = 0; r <= size; r += 1) {
    for (let c = 0; c <= size; c += 1) {
      const node = dotNodes.get(`${r}:${c}`);
      if (!node) continue;
      const lastDot = isEndpointOfLastLine(state.lastLine, r, c);
      node.dot.setAttribute('class', `db-dot${lastDot ? ` is-last p${state.lastLine.seat}` : ''}`);
      node.dot.setAttribute('r', String(lastDot ? node.baseRadius + 1.4 : node.baseRadius));
    }
  }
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
    this.unmount();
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
    builtSize = 0;
    boardSvg = null;
    boxNodes.clear();
    edgeNodes.clear();
    dotNodes.clear();
    lastMoveSig = '';
    lastBonusSig = '';
    currentCtx = null;
    currentState = null;
    sending = false;
    boardClickHandler = null;
    boardKeyHandler = null;
  },
};
