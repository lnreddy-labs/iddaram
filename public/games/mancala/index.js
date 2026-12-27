const STORE_0 = 6;
const STORE_1 = 13;
const TOTAL_PITS = 14;
const MAX_PIT_SEEDS_DRAWN = 16;
const MAX_STORE_SEEDS_DRAWN = 28;

// Distinct river-stone / glass pebble palettes
const PEBBLE_STYLES = [
  'pebble-coral',
  'pebble-teal',
  'pebble-amber',
  'pebble-sage',
  'pebble-plum',
  'pebble-pearl',
  'pebble-clay',
  'pebble-sky',
];

let rootEl = null;
let hudEl = null;
let bannerEl = null;
let boardHost = null;
let previewEl = null;
let footerEl = null;

let currentCtx = null;
let currentState = null;
let sending = false;
let hoveredPit = null;
let activeEvent = null;
let clearAnimTimer = null;

// Persistent wooden board DOM nodes
let builtMySeat = null;
let boardEl = null;
let oppLabelEl = null;
let myLabelEl = null;
let pitNodes = new Map();
let prevCounts = null;

let clickHandler = null;
let keyHandler = null;
let pointerOverHandler = null;
let pointerOutHandler = null;
let focusInHandler = null;
let focusOutHandler = null;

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

function getAvatar(player) {
  if (player?.avatar && player.avatar.trim()) return player.avatar.trim();
  return (player?.name || 'P').trim().charAt(0).toUpperCase() || 'P';
}

function isOwnPit(seat, pit) {
  return seat === 0 ? (pit >= 0 && pit <= 5) : (pit >= 7 && pit <= 12);
}

function getBoardPerspective(mySeat) {
  // Bottom row = YOUR 6 pits left -> right, leading to YOUR store on the right.
  // Top row = OPPONENT's 6 pits left -> right, directly opposite your pits.
  if (mySeat === 1) {
    return {
      mySeat: 1,
      oppSeat: 0,
      myStore: STORE_1,
      oppStore: STORE_0,
      myPits: [7, 8, 9, 10, 11, 12],
      oppPits: [5, 4, 3, 2, 1, 0],
    };
  }
  return {
    mySeat: 0,
    oppSeat: 1,
    myStore: STORE_0,
    oppStore: STORE_1,
    myPits: [0, 1, 2, 3, 4, 5],
    oppPits: [12, 11, 10, 9, 8, 7],
  };
}

function simulateMove(state, seat, pit) {
  if (!state || !isOwnPit(seat, pit)) return null;
  const count = state.pits?.[pit] ?? 0;
  if (count <= 0) return null;

  const pits = [...state.pits];
  let seeds = pits[pit];
  pits[pit] = 0;

  const ownStore = seat === 0 ? STORE_0 : STORE_1;
  const oppStore = seat === 0 ? STORE_1 : STORE_0;
  const path = [];
  let idx = pit;

  while (seeds > 0) {
    idx = (idx + 1) % TOTAL_PITS;
    if (idx === oppStore) continue;
    pits[idx] += 1;
    path.push(idx);
    seeds -= 1;
  }

  const lastIndex = path[path.length - 1];
  const extraTurn = lastIndex === ownStore;
  let captured = null;

  if (isOwnPit(seat, lastIndex) && pits[lastIndex] === 1) {
    const oppPit = 12 - lastIndex;
    if (pits[oppPit] > 0) {
      captured = {
        fromPit: lastIndex,
        oppositePit: oppPit,
        count: 1 + pits[oppPit],
      };
    }
  }

  return {
    pit,
    seeds: count,
    path,
    pathSet: new Set(path),
    lastIndex,
    extraTurn,
    captured,
  };
}

// Deterministic pseudo-random helper so pebbles sit naturally inside wells without jittering
function hashUnit(a, b, salt) {
  let h = (a * 374761393 + b * 668265263 + salt * 2147483647) | 0;
  h = (h ^ (h >> 13)) * 1274126177;
  h = h ^ (h >> 16);
  return ((h >>> 0) % 1000) / 1000;
}

function buildPebblesHtml(pitIndex, count, isStore) {
  const maxShown = isStore ? MAX_STORE_SEEDS_DRAWN : MAX_PIT_SEEDS_DRAWN;
  const shown = Math.min(Math.max(0, count), maxShown);
  if (shown === 0) return '';

  let html = '';
  for (let i = 0; i < shown; i += 1) {
    const styleCls = PEBBLE_STYLES[(pitIndex * 3 + i * 5) % PEBBLE_STYLES.length];
    const r1 = hashUnit(pitIndex, i, 1);
    const r2 = hashUnit(pitIndex, i, 2);
    const rot = Math.round(hashUnit(pitIndex, i, 3) * 180);

    let leftPct;
    let topPct;

    if (shown === 1) {
      leftPct = 50;
      topPct = 50;
    } else if (isStore) {
      // Spread vertically across the sculpted store tray
      const colSpread = 48;
      const rowSpread = 62;
      const goldenAngle = i * 2.3999632 + pitIndex * 0.6;
      const t = Math.sqrt((i + 0.5) / shown);
      leftPct = 50 + Math.cos(goldenAngle) * colSpread * 0.68 * t + (r1 - 0.5) * 8;
      topPct = 50 + Math.sin(goldenAngle) * rowSpread * 0.72 * t + (r2 - 0.5) * 8;
      leftPct = Math.max(20, Math.min(80, leftPct));
      topPct = Math.max(18, Math.min(82, topPct));
    } else {
      // Cozy spiral cluster inside the circular pit well
      const goldenAngle = i * 2.3999632 + pitIndex * 0.8;
      const radius = Math.sqrt((i + 0.4) / shown) * 29;
      leftPct = 50 + Math.cos(goldenAngle) * radius + (r1 - 0.5) * 6;
      topPct = 50 + Math.sin(goldenAngle) * radius + (r2 - 0.5) * 6;
      leftPct = Math.max(22, Math.min(78, leftPct));
      topPct = Math.max(22, Math.min(78, topPct));
    }

    html += `<span class="mc-pebble ${styleCls}" style="left:${leftPct.toFixed(1)}%;top:${topPct.toFixed(1)}%;--peb-rot:${rot}deg"></span>`;
  }
  return html;
}

function submitSow(pit) {
  if (sending || !currentState || !currentCtx) return;
  if (currentState.status !== 'playing') return;
  const mySeat = currentCtx.mySeat ?? 0;
  if (currentState.turnSeat !== mySeat) {
    currentCtx.toast?.('Wait for your partner’s turn!');
    return;
  }
  if (!isOwnPit(mySeat, pit)) return;
  if ((currentState.pits?.[pit] ?? 0) <= 0) {
    currentCtx.toast?.('Pick a pit with seeds!');
    return;
  }

  hoveredPit = null;
  sending = true;
  rootEl?.classList.add('is-sending');
  currentCtx.sendAction('sow', { pit }).finally(() => {
    sending = false;
    rootEl?.classList.remove('is-sending');
  });
}

function renderHud(state, ctx) {
  const p0 = getPlayer(ctx, 0);
  const p1 = getPlayer(ctx, 1);
  const mySeat = ctx?.mySeat ?? 0;
  const s0 = state.pits?.[STORE_0] ?? 0;
  const s1 = state.pits?.[STORE_1] ?? 0;
  const playing = state.status === 'playing';
  const activeSeat = playing ? state.turnSeat : null;
  const myTurn = playing && activeSeat === mySeat;

  let statusText = '';
  let statusCls = 'mc-status';
  if (playing) {
    const active = getPlayer(ctx, activeSeat);
    statusText = myTurn ? 'Your turn' : `${active.name}’s turn`;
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
    <div class="mc-score-pill p0${activeSeat === 0 ? ' is-active' : ''}${state.winnerSeat === 0 ? ' is-winner' : ''}">
      <span class="mc-pill-avatar">${escapeHtml(getAvatar(p0))}</span>
      <span class="mc-pill-name">${escapeHtml(p0.name)}</span>
      <strong class="mc-pill-score">${s0}</strong>
    </div>
    <div class="${statusCls}">
      <span class="mc-status-dot"></span>
      <span>${escapeHtml(statusText)}</span>
    </div>
    <div class="mc-score-pill p1${activeSeat === 1 ? ' is-active' : ''}${state.winnerSeat === 1 ? ' is-winner' : ''}">
      <strong class="mc-pill-score">${s1}</strong>
      <span class="mc-pill-name">${escapeHtml(p1.name)}</span>
      <span class="mc-pill-avatar">${escapeHtml(getAvatar(p1))}</span>
    </div>
  `;
}

function renderBanner(state, ctx, isFresh) {
  const move = state.lastMove;
  if (!move) {
    bannerEl.className = 'mc-banner is-hidden';
    bannerEl.innerHTML = '';
    return;
  }

  const mySeat = ctx?.mySeat ?? 0;
  const actor = getPlayer(ctx, move.seat);
  const isMe = move.seat === mySeat;
  let kind = '';
  let icon = '';
  let text = '';

  if (state.status === 'finished' && move.swept) {
    kind = 'is-sweep';
    icon = '🌾';
    text = 'Final seeds swept home!';
  } else if (move.captured) {
    kind = 'is-capture';
    icon = '✨';
    text = isMe
      ? `Captured ${move.captured.count} seeds!`
      : `${actor.name} captured ${move.captured.count} seeds!`;
  } else if (move.extraTurn && state.status === 'playing') {
    kind = 'is-free-turn';
    icon = '⭐';
    text = isMe
      ? 'Free Turn! Go again!'
      : `${actor.name} earned a Free Turn!`;
  }

  if (!text) {
    bannerEl.className = 'mc-banner is-hidden';
    bannerEl.innerHTML = '';
    return;
  }

  bannerEl.className = `mc-banner ${kind} p${move.seat}`;
  bannerEl.innerHTML = `<span class="mc-banner-icon" aria-hidden="true">${icon}</span><span>${escapeHtml(text)}</span>`;
  if (isFresh) {
    void bannerEl.offsetWidth;
    bannerEl.classList.add('is-pop');
  }
}

function renderPreviewBar(preview) {
  if (!previewEl) return;
  if (!preview) {
    const myTurn = currentState?.status === 'playing' && currentState?.turnSeat === (currentCtx?.mySeat ?? 0);
    previewEl.className = 'mc-preview is-idle';
    previewEl.textContent = currentState?.status === 'finished'
      ? 'Round finished — compare your stores!'
      : myTurn
        ? 'Hover or tap one of your bottom pits to sow counter-clockwise →'
        : 'Watching your partner’s move…';
    return;
  }

  const tags = [];
  if (preview.extraTurn) tags.push('⭐ Free Turn!');
  if (preview.captured) tags.push(`✨ Capture +${preview.captured.count}!`);

  let summary = `Sow ${preview.seeds} seed${preview.seeds === 1 ? '' : 's'}`;
  if (tags.length > 0) {
    summary += ` · ${tags.join(' ')}`;
  }

  previewEl.className = `mc-preview is-active${preview.extraTurn ? ' is-free' : ''}${preview.captured ? ' is-capture' : ''}`;
  previewEl.textContent = summary;
}

function applyPreviewClasses(preview) {
  if (!boardHost) return;
  const nodes = boardHost.querySelectorAll('[data-pit]');
  nodes.forEach((node) => {
    const idx = Number(node.getAttribute('data-pit'));
    node.classList.remove(
      'is-preview-origin',
      'is-preview-path',
      'is-preview-land',
      'is-preview-free',
      'is-preview-capture',
      'is-preview-opp'
    );
    if (!preview) return;
    if (idx === preview.pit) node.classList.add('is-preview-origin');
    if (preview.pathSet.has(idx)) node.classList.add('is-preview-path');
    if (idx === preview.lastIndex) {
      node.classList.add('is-preview-land');
      if (preview.extraTurn) node.classList.add('is-preview-free');
      if (preview.captured) node.classList.add('is-preview-capture');
    }
    if (preview.captured && idx === preview.captured.oppositePit) {
      node.classList.add('is-preview-opp');
    }
  });
  renderPreviewBar(preview);
}

function ensureBoardDOM(state, ctx) {
  const mySeat = ctx?.mySeat ?? 0;
  if (boardEl && builtMySeat === mySeat && boardHost && boardHost.contains(boardEl)) return;

  builtMySeat = mySeat;
  pitNodes.clear();
  prevCounts = null;
  const persp = getBoardPerspective(mySeat);
  const myPlayer = getPlayer(ctx, persp.mySeat);
  const oppPlayer = getPlayer(ctx, persp.oppSeat);

  boardHost.innerHTML = '';
  oppLabelEl = el('div', { className: 'mc-side-label is-opp', textContent: `${oppPlayer.name}’s side ←` }, boardHost);
  boardEl = el('div', { className: 'mc-board', role: 'group', 'aria-label': 'Mancala wooden Kalah board' }, boardHost);
  myLabelEl = el('div', { className: 'mc-side-label is-mine', textContent: `→ Your side (${myPlayer.name})` }, boardHost);

  const buildStoreNode = (pitIndex, areaName, player, isMine, seat) => {
    const store = el('div', {
      className: `mc-store p${seat} ${isMine ? 'is-mine' : 'is-opp'}`,
      'data-pit': pitIndex,
    }, boardEl);
    store.style.gridArea = areaName;

    const head = el('div', { className: 'mc-store-head' }, store);
    const avatarEl = el('span', { className: 'mc-store-avatar', 'aria-hidden': 'true', textContent: getAvatar(player) }, head);
    const labelEl = el('span', { className: 'mc-store-label', textContent: isMine ? 'You' : player.name }, head);

    const well = el('div', { className: 'mc-store-well' }, store);
    const pebbles = el('div', { className: 'mc-pebbles-layer', 'aria-hidden': 'true' }, well);
    const countEl = el('div', { className: 'mc-store-count', textContent: '0' }, well);

    well.addEventListener('animationend', () => {
      store.classList.remove('is-sown-step', 'is-captured-into');
    });
    countEl.addEventListener('animationend', () => {
      countEl.classList.remove('is-count-pop');
    });

    pitNodes.set(pitIndex, { root: store, well, pebbles, countEl, avatarEl, labelEl, isStore: true, isMine, seat });
  };

  const buildPitNode = (pitIndex, areaName, isMine, seat) => {
    const pit = el(isMine ? 'button' : 'div', {
      className: `mc-pit p${seat} ${isMine ? 'is-mine' : 'is-opp'}`,
      'data-pit': pitIndex,
      ...(isMine ? { type: 'button' } : {}),
    }, boardEl);
    pit.style.gridArea = areaName;

    const well = el('div', { className: 'mc-pit-well' }, pit);
    const pebbles = el('div', { className: 'mc-pebbles-layer', 'aria-hidden': 'true' }, well);
    const countEl = el('span', { className: 'mc-pit-badge', textContent: '0' }, well);

    well.addEventListener('animationend', () => {
      pit.classList.remove('is-sown-step');
    });
    countEl.addEventListener('animationend', () => {
      countEl.classList.remove('is-count-pop');
    });

    pitNodes.set(pitIndex, { root: pit, well, pebbles, countEl, isStore: false, isMine, seat });
  };

  buildStoreNode(persp.oppStore, 'store-opp', oppPlayer, false, persp.oppSeat);
  persp.oppPits.forEach((pitIdx, col) => buildPitNode(pitIdx, `opp-${col}`, false, persp.oppSeat));
  persp.myPits.forEach((pitIdx, col) => buildPitNode(pitIdx, `me-${col}`, true, persp.mySeat));
  buildStoreNode(persp.myStore, 'store-me', myPlayer, true, persp.mySeat);
}

function renderBoard(state, ctx) {
  ensureBoardDOM(state, ctx);

  const mySeat = ctx?.mySeat ?? 0;
  const persp = getBoardPerspective(mySeat);
  const myPlayer = getPlayer(ctx, persp.mySeat);
  const oppPlayer = getPlayer(ctx, persp.oppSeat);
  const myTurn = state.status === 'playing' && state.turnSeat === mySeat;
  const pits = state.pits || Array(TOTAL_PITS).fill(0);

  oppLabelEl.textContent = `${oppPlayer.name}’s side ←`;
  myLabelEl.textContent = `→ Your side (${myPlayer.name})`;
  boardEl.className = [
    'mc-board',
    myTurn ? 'is-my-turn' : 'is-waiting',
    `turn-p${state.turnSeat ?? mySeat}`,
  ].join(' ');

  const move = state.lastMove || null;
  const animMap = new Map();
  if (activeEvent && Array.isArray(activeEvent.sownPath)) {
    activeEvent.sownPath.forEach((pitIdx, stepIdx) => {
      if (!animMap.has(pitIdx)) animMap.set(pitIdx, stepIdx);
    });
  }

  for (const [pitIndex, node] of pitNodes.entries()) {
    const count = pits[pitIndex] ?? 0;
    const prevCount = prevCounts ? prevCounts[pitIndex] : null;
    const countChanged = prevCount !== null && prevCount !== count;
    const inAnim = animMap.has(pitIndex);
    const isLastLand = Boolean(move && move.lastIndex === pitIndex);

    if (node.isStore) {
      const player = node.isMine ? myPlayer : oppPlayer;
      const isCapturedTarget = Boolean(activeEvent && move?.captured?.intoStore === pitIndex);
      node.avatarEl.textContent = getAvatar(player);
      node.labelEl.textContent = node.isMine ? 'You' : player.name;
      node.root.className = [
        'mc-store',
        `p${node.seat}`,
        node.isMine ? 'is-mine' : 'is-opp',
        state.status === 'playing' && state.turnSeat === node.seat ? 'is-turn-side' : '',
        isLastLand ? 'is-last-land' : '',
      ].filter(Boolean).join(' ');
      node.root.setAttribute('aria-label', `${node.isMine ? 'Your Store' : player.name} store: ${count} seeds`);

      if (inAnim) {
        node.root.style.setProperty('--step-delay', `${animMap.get(pitIndex) * 70}ms`);
        node.root.classList.remove('is-sown-step');
        void node.well.offsetWidth;
        node.root.classList.add('is-sown-step');
      } else {
        node.root.style.removeProperty('--step-delay');
      }

      if (isCapturedTarget) {
        node.root.classList.remove('is-captured-into');
        void node.well.offsetWidth;
        node.root.classList.add('is-captured-into');
      }
    } else {
      const playable = node.isMine && myTurn && count > 0;
      const isOrigin = Boolean(move && move.pit === pitIndex);
      const isCapturedFrom = Boolean(move?.captured && move.captured.fromPit === pitIndex);
      const isCapturedOpp = Boolean(move?.captured && move.captured.oppositePit === pitIndex);

      node.root.className = [
        'mc-pit',
        `p${node.seat}`,
        node.isMine ? 'is-mine' : 'is-opp',
        count === 0 ? 'is-empty' : '',
        playable ? 'is-playable' : '',
        isOrigin ? 'is-origin' : '',
        isLastLand ? 'is-last-land' : '',
        isCapturedFrom ? 'is-captured-from' : '',
        isCapturedOpp ? 'is-captured-opp' : '',
      ].filter(Boolean).join(' ');

      if (node.isMine) {
        node.root.disabled = !playable;
      }
      const sideText = node.isMine ? 'Your pit' : 'Opponent pit';
      node.root.setAttribute('aria-label', `${sideText}, ${count} seed${count === 1 ? '' : 's'}${playable ? '. Click to sow.' : ''}`);

      if (inAnim) {
        node.root.style.setProperty('--step-delay', `${animMap.get(pitIndex) * 70}ms`);
        node.root.classList.remove('is-sown-step');
        void node.well.offsetWidth;
        node.root.classList.add('is-sown-step');
      } else {
        node.root.style.removeProperty('--step-delay');
      }
    }

    if (prevCount === null || countChanged) {
      node.pebbles.innerHTML = buildPebblesHtml(pitIndex, count, node.isStore);
      node.countEl.textContent = String(count);
      if (countChanged) {
        node.countEl.classList.remove('is-count-pop');
        void node.countEl.offsetWidth;
        node.countEl.classList.add('is-count-pop');
      }
    }
  }

  prevCounts = [...pits];

  if (myTurn && hoveredPit !== null && isOwnPit(mySeat, hoveredPit) && (pits[hoveredPit] ?? 0) > 0) {
    applyPreviewClasses(simulateMove(state, mySeat, hoveredPit));
  } else {
    hoveredPit = null;
    renderPreviewBar(null);
  }
}

function renderFooter(state) {
  const pits = state.pits || Array(TOTAL_PITS).fill(0);
  const s0 = pits[STORE_0] ?? 0;
  const s1 = pits[STORE_1] ?? 0;
  const totalSeeds = pits.reduce((acc, n) => acc + n, 0) || ((state.seedsPerPit || 4) * 12);
  const capturedTotal = s0 + s1;
  const p0Pct = totalSeeds ? (s0 / totalSeeds) * 100 : 0;
  const p1Pct = totalSeeds ? (s1 / totalSeeds) * 100 : 0;

  footerEl.innerHTML = `
    <div class="mc-progress-wrap" aria-hidden="true">
      <div class="mc-progress-p0" style="width:${p0Pct.toFixed(1)}%"></div>
      <div class="mc-progress-p1" style="width:${p1Pct.toFixed(1)}%"></div>
    </div>
    <span class="mc-progress-text">
      ${state.status === 'finished'
        ? `Game complete · ${s0}–${s1} seeds`
        : `${capturedTotal}/${totalSeeds} seeds banked · ${state.seedsPerPit || 4} per pit`}
    </span>
  `;
}

function render(state, ctx, isFreshEvent = false) {
  if (!rootEl || !state) return;
  currentState = state;
  currentCtx = ctx;
  renderHud(state, ctx);
  renderBanner(state, ctx, isFreshEvent);
  renderBoard(state, ctx);
  renderFooter(state);
}

function playFeedback(state, event, ctx) {
  if (!event || event.type !== 'sow' || !ctx) return;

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

  if (event.captured) {
    ctx.audio?.score?.();
    ctx.haptics?.([18, 30, 26]);
  } else if (event.extraTurn) {
    ctx.audio?.turnPing?.();
    ctx.haptics?.([16, 22, 16]);
  } else {
    ctx.audio?.drop?.();
    ctx.haptics?.(12);
  }
}

export default {
  mount(container, ctx, state) {
    this.unmount();
    rootEl = el('div', { className: 'mc-wrap' }, container);
    hudEl = el('div', { className: 'mc-hud' }, rootEl);
    bannerEl = el('div', { className: 'mc-banner is-hidden' }, rootEl);
    const frame = el('div', { className: 'mc-board-shell' }, rootEl);
    boardHost = el('div', { className: 'mc-board-host' }, frame);
    previewEl = el('div', { className: 'mc-preview is-idle' }, rootEl);
    footerEl = el('div', { className: 'mc-footer' }, rootEl);

    clickHandler = (e) => {
      const pitBtn = e.target?.closest?.('.mc-pit.is-playable');
      if (!pitBtn) return;
      const pit = Number(pitBtn.getAttribute('data-pit'));
      if (Number.isInteger(pit)) submitSow(pit);
    };

    keyHandler = (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const pitBtn = e.target?.closest?.('.mc-pit.is-playable');
      if (!pitBtn) return;
      e.preventDefault();
      const pit = Number(pitBtn.getAttribute('data-pit'));
      if (Number.isInteger(pit)) submitSow(pit);
    };

    pointerOverHandler = (e) => {
      const pitBtn = e.target?.closest?.('.mc-pit.is-playable');
      if (!pitBtn || !currentState || !currentCtx) return;
      const pit = Number(pitBtn.getAttribute('data-pit'));
      if (pit === hoveredPit) return;
      hoveredPit = pit;
      applyPreviewClasses(simulateMove(currentState, currentCtx.mySeat ?? 0, pit));
    };

    pointerOutHandler = (e) => {
      const fromBtn = e.target?.closest?.('.mc-pit.is-playable');
      if (!fromBtn) return;
      const toBtn = e.relatedTarget?.closest?.('.mc-pit.is-playable');
      if (toBtn === fromBtn) return;
      if (!toBtn) {
        hoveredPit = null;
        applyPreviewClasses(null);
      }
    };

    focusInHandler = (e) => {
      const pitBtn = e.target?.closest?.('.mc-pit.is-playable');
      if (!pitBtn || !currentState || !currentCtx) return;
      const pit = Number(pitBtn.getAttribute('data-pit'));
      hoveredPit = pit;
      applyPreviewClasses(simulateMove(currentState, currentCtx.mySeat ?? 0, pit));
    };

    focusOutHandler = (e) => {
      const fromBtn = e.target?.closest?.('.mc-pit.is-playable');
      if (!fromBtn) return;
      const toBtn = e.relatedTarget?.closest?.('.mc-pit.is-playable');
      if (!toBtn) {
        hoveredPit = null;
        applyPreviewClasses(null);
      }
    };

    boardHost.addEventListener('click', clickHandler);
    boardHost.addEventListener('keydown', keyHandler);
    boardHost.addEventListener('pointerover', pointerOverHandler);
    boardHost.addEventListener('pointerout', pointerOutHandler);
    boardHost.addEventListener('focusin', focusInHandler);
    boardHost.addEventListener('focusout', focusOutHandler);

    sending = false;
    hoveredPit = null;
    activeEvent = null;
    render(state, ctx, false);
  },

  update(state, event, ctx) {
    sending = false;
    hoveredPit = null;
    rootEl?.classList.remove('is-sending');

    if (clearAnimTimer) {
      clearTimeout(clearAnimTimer);
      clearAnimTimer = null;
    }

    const isSowEvent = Boolean(event && event.type === 'sow');
    activeEvent = isSowEvent ? event : null;

    render(state, ctx, isSowEvent);
    playFeedback(state, event, ctx);

    if (isSowEvent && Array.isArray(event.sownPath)) {
      const durationMs = Math.max(520, event.sownPath.length * 70 + 380);
      clearAnimTimer = setTimeout(() => {
        activeEvent = null;
        boardHost?.querySelectorAll('.is-sown-step').forEach((n) => n.classList.remove('is-sown-step'));
        clearAnimTimer = null;
      }, durationMs);
    }
  },

  unmount() {
    if (clearAnimTimer) {
      clearTimeout(clearAnimTimer);
      clearAnimTimer = null;
    }
    if (boardHost) {
      if (clickHandler) boardHost.removeEventListener('click', clickHandler);
      if (keyHandler) boardHost.removeEventListener('keydown', keyHandler);
      if (pointerOverHandler) boardHost.removeEventListener('pointerover', pointerOverHandler);
      if (pointerOutHandler) boardHost.removeEventListener('pointerout', pointerOutHandler);
      if (focusInHandler) boardHost.removeEventListener('focusin', focusInHandler);
      if (focusOutHandler) boardHost.removeEventListener('focusout', focusOutHandler);
    }
    if (rootEl && rootEl.parentNode) {
      rootEl.parentNode.removeChild(rootEl);
    }
    rootEl = null;
    hudEl = null;
    bannerEl = null;
    boardHost = null;
    previewEl = null;
    footerEl = null;
    builtMySeat = null;
    boardEl = null;
    oppLabelEl = null;
    myLabelEl = null;
    pitNodes.clear();
    prevCounts = null;
    currentCtx = null;
    currentState = null;
    sending = false;
    hoveredPit = null;
    activeEvent = null;
    clickHandler = null;
    keyHandler = null;
    pointerOverHandler = null;
    pointerOutHandler = null;
    focusInHandler = null;
    focusOutHandler = null;
  },
};
