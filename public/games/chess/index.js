const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_NAMES = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' };
const PROMOTION_ORDER = ['q', 'r', 'b', 'n'];

// Crisp Staunton-style inline SVG paths (viewBox 0 0 45 45)
function pieceSvg(color, type) {
  const isWhite = color === 'w';
  const fill = isWhite ? '#FFFDF7' : '#241F1C';
  const stroke = isWhite ? '#231D18' : '#14110F';
  const detail = isWhite ? '#231D18' : '#E8DCC8';
  const baseLine = isWhite ? '#231D18' : '#D9CCB7';
  const cls = `ch-piece-svg ${isWhite ? 'is-white' : 'is-black'}`;

  let inner = '';
  switch (type) {
    case 'p':
      inner = `
        <path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z"
          fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      `;
      break;
    case 'r':
      inner = `
        <g fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5"/>
          <path d="M34 14l-3 3H14l-3-3"/>
          <path d="M31 17v12.5H14V17"/>
          <path d="M31 29.5l1.5 2.5h-20l1.5-2.5"/>
          <path d="M11 14h23" fill="none" stroke="${detail}" stroke-width="1.4"/>
          <path d="M14 17h17M14 29.5h17" fill="none" stroke="${detail}" stroke-width="1.3"/>
        </g>
      `;
      break;
    case 'n':
      inner = `
        <g fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/>
          <path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3"/>
          <circle cx="9.5" cy="25.5" r="0.9" fill="${detail}" stroke="none"/>
          <path d="M15 15.5c-.3 1.2-.8 2.2-1.5 2.9" fill="none" stroke="${detail}" stroke-width="1.4"/>
          <path d="M24.5 10.6C33 13 36.2 21.5 35.8 39" fill="none" stroke="${detail}" stroke-width="1.2" opacity="0.55"/>
        </g>
      `;
      break;
    case 'b':
      inner = `
        <g fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.94 3-2 3-2z"/>
          <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/>
          <circle cx="22.5" cy="8" r="2.5"/>
          <path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" fill="none" stroke="${detail}" stroke-width="1.5"/>
        </g>
      `;
      break;
    case 'q':
      inner = `
        <g fill="${fill}" stroke="${stroke}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="6" cy="12" r="2"/>
          <circle cx="14" cy="9" r="2"/>
          <circle cx="22.5" cy="8" r="2"/>
          <circle cx="31" cy="9" r="2"/>
          <circle cx="39" cy="12" r="2"/>
          <path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"/>
          <path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/>
          <path d="M11 30c3.5-1 19.5-1 23 0M12 33.5c6-1 15-1 21 0M11.5 36.5c6.5-1 15.5-1 22 0" fill="none" stroke="${baseLine}" stroke-width="1.3"/>
        </g>
      `;
      break;
    case 'k':
      inner = `
        <g fill="${fill}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22.5 11.63V6M20 8h5" fill="none" stroke="${stroke}" stroke-width="2.1"/>
          <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5"/>
          <path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z"/>
          <path d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0M11.5 37c5.5-3 15.5-3 21 0" fill="none" stroke="${baseLine}" stroke-width="1.4"/>
        </g>
      `;
      break;
    default:
      inner = '';
  }

  return `<svg class="${cls}" viewBox="0 0 45 45" aria-hidden="true" focusable="false">${inner}</svg>`;
}

let rootEl = null;
let statusBarEl = null;
let statusDotEl = null;
let statusTextEl = null;
let alertBadgeEl = null;
let topBarEl = null;
let bottomBarEl = null;
let boardEl = null;
let historyListEl = null;
let historyCountEl = null;
let resignBtnEl = null;
let resignConfirmEl = null;
let promoModalEl = null;
let promoChoicesEl = null;

let squareBtns = [];
let currentCtx = null;
let currentState = null;
let selectedIdx = null;
let pendingPromotion = null; // { from, to, color }
let resignConfirmOpen = false;
let busy = false;
let lastHistoryLen = -1;
let lastSoundSig = null;

// Animation trackers — ensure FLIP glide & capture burst fire ONLY on new forward moves
let lastSeenMoveCount = null;
let lastSeenMoveSig = null;
let lastCapturedTotal = null;
let activeAnimTimers = [];

function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function clearAnimTimers() {
  for (const id of activeAnimTimers) {
    clearTimeout(id);
  }
  activeAnimTimers = [];
}

function scheduleAnimCleanup(fn, ms) {
  const id = setTimeout(() => {
    activeAnimTimers = activeAnimTimers.filter((t) => t !== id);
    fn();
  }, ms);
  activeAnimTimers.push(id);
  return id;
}

function isMyTurn(state, ctx) {
  return Boolean(state && state.status === 'playing' && state.turnSeat === (ctx?.mySeat ?? 0));
}

function getPlayerBySeat(ctx, seat) {
  const players = Array.isArray(ctx?.players) ? ctx.players : [];
  return players.find((p) => p.seat === seat) || { seat, name: `Player ${seat + 1}`, avatar: seat === 0 ? '🦊' : '🐰' };
}

function getMyColor(state, ctx) {
  const mySeat = ctx?.mySeat ?? 0;
  return mySeat === state?.blackSeat ? 'b' : 'w';
}

function getShowHints(state, ctx) {
  if (ctx?.settings && typeof ctx.settings.showHints === 'boolean') {
    return ctx.settings.showHints;
  }
  return state?.showHints !== false;
}

function sortCaptured(list) {
  const order = { q: 0, r: 1, b: 2, n: 3, p: 4 };
  return (Array.isArray(list) ? list.slice() : []).sort((a, b) => (order[a] ?? 9) - (order[b] ?? 9));
}

function sumMaterial(list) {
  return (Array.isArray(list) ? list : []).reduce((acc, t) => acc + (PIECE_VALUES[t] || 0), 0);
}

function getLegalTargets(state, fromIdx) {
  if (fromIdx === null || !state?.legalMoves) return [];
  const targets = state.legalMoves[fromIdx] || state.legalMoves[String(fromIdx)];
  return Array.isArray(targets) ? targets : [];
}

function idxToRow(idx) {
  return Math.floor(idx / 8);
}

function idxToCol(idx) {
  return idx % 8;
}

function idxToSquareName(idx) {
  return `${FILES[idxToCol(idx)]}${8 - idxToRow(idx)}`;
}

async function submitMove(from, to, promotion) {
  if (!currentCtx || !currentState || busy) return;
  busy = true;
  selectedIdx = null;
  pendingPromotion = null;
  hidePromotionModal();
  renderBoard();
  try {
    const payload = promotion ? { from, to, promotion } : { from, to };
    await currentCtx.sendAction('move', payload);
  } finally {
    busy = false;
    renderBoard();
  }
}

async function submitResign() {
  if (!currentCtx || !currentState || busy) return;
  if (currentState.status !== 'playing') return;
  busy = true;
  resignConfirmOpen = false;
  syncResignUi();
  try {
    await currentCtx.sendAction('resign', {});
  } finally {
    busy = false;
  }
}

function showPromotionModal(from, to, color) {
  pendingPromotion = { from, to, color };
  if (!promoModalEl || !promoChoicesEl) return;
  promoChoicesEl.innerHTML = '';
  for (const type of PROMOTION_ORDER) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ch-promo-btn';
    btn.setAttribute('aria-label', `Promote to ${PIECE_NAMES[type]}`);
    btn.innerHTML = `${pieceSvg(color, type)}<span>${PIECE_NAMES[type]}</span>`;
    btn.addEventListener('click', () => {
      currentCtx?.audio?.click?.();
      submitMove(from, to, type);
    });
    promoChoicesEl.appendChild(btn);
  }
  promoModalEl.classList.remove('hidden');
}

function hidePromotionModal() {
  pendingPromotion = null;
  if (promoModalEl) promoModalEl.classList.add('hidden');
}

function handleKeyDown(e) {
  if (!rootEl || !currentState || !currentCtx) return;
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.key === 'Escape') {
    if (pendingPromotion) {
      hidePromotionModal();
      renderBoard();
    } else if (selectedIdx !== null) {
      selectedIdx = null;
      renderBoard();
    }
  }
}

function handleSquareClick(idx) {
  if (!currentState || !currentCtx || busy || pendingPromotion) return;
  if (!isMyTurn(currentState, currentCtx)) return;

  const myColor = getMyColor(currentState, currentCtx);
  const clickedPiece = currentState.board?.[idx] || null;
  const currentTargets = getLegalTargets(currentState, selectedIdx);

  if (selectedIdx !== null && currentTargets.includes(idx)) {
    const movingPiece = currentState.board?.[selectedIdx];
    const destRow = idxToRow(idx);
    const isPromotion = movingPiece?.type === 'p' && ((myColor === 'w' && destRow === 0) || (myColor === 'b' && destRow === 7));
    if (isPromotion) {
      currentCtx.audio?.click?.();
      showPromotionModal(selectedIdx, idx, myColor);
      return;
    }
    submitMove(selectedIdx, idx);
    return;
  }

  if (selectedIdx === idx) {
    selectedIdx = null;
    renderBoard();
    return;
  }

  if (clickedPiece && clickedPiece.color === myColor) {
    const targets = getLegalTargets(currentState, idx);
    selectedIdx = idx;
    if (targets.length > 0) {
      currentCtx.audio?.click?.();
    }
    renderBoard();
    return;
  }

  selectedIdx = null;
  renderBoard();
}

function syncResignUi() {
  if (!resignBtnEl || !resignConfirmEl) return;
  const playing = currentState?.status === 'playing';
  resignBtnEl.classList.toggle('hidden', !playing || resignConfirmOpen);
  resignConfirmEl.classList.toggle('hidden', !playing || !resignConfirmOpen);
}

function renderPlayerBar(barEl, color, isSelf) {
  if (!barEl || !currentState || !currentCtx) return;
  const seat = color === 'w' ? currentState.whiteSeat : currentState.blackSeat;
  const player = getPlayerBySeat(currentCtx, seat);
  const isTurn = currentState.status === 'playing' && currentState.turnSeat === seat;
  const isCheck = Boolean(currentState.inCheck && currentState.turnColor === color && currentState.status === 'playing');

  const oppColor = color === 'w' ? 'b' : 'w';
  const myCaptured = sortCaptured(currentState.captured?.[color] || []);
  const oppCaptured = currentState.captured?.[oppColor] || [];
  const matDiff = sumMaterial(myCaptured) - sumMaterial(oppCaptured);

  const capHtml = myCaptured
    .map((type) => `<span class="ch-cap-piece" title="${PIECE_NAMES[type]}">${pieceSvg(oppColor, type)}</span>`)
    .join('');

  barEl.classList.toggle('is-active', isTurn);
  barEl.classList.toggle('is-in-check', isCheck);
  barEl.classList.toggle('is-self', isSelf);
  barEl.innerHTML = `
    <div class="ch-player-info">
      <span class="ch-color-chip ${color === 'w' ? 'is-white' : 'is-black'}" aria-label="${color === 'w' ? 'White' : 'Black'}"></span>
      <span class="ch-player-avatar" aria-hidden="true">${player.avatar || ''}</span>
      <span class="ch-player-name">${escapeText(player.name)}${isSelf ? ' <span class="ch-you-tag">(you)</span>' : ''}</span>
      <span class="ch-player-side">${color === 'w' ? 'White' : 'Black'}</span>
    </div>
    <div class="ch-captured-tray">
      ${capHtml}
      ${matDiff > 0 ? `<span class="ch-mat-adv">+${matDiff}</span>` : ''}
    </div>
  `;
}

function escapeText(str) {
  return String(str || '').replace(/[&<>"']/g, (ch) => {
    if (ch === '&') return '&amp;';
    if (ch === '<') return '&lt;';
    if (ch === '>') return '&gt;';
    if (ch === '"') return '&quot;';
    return '&#39;';
  });
}

function applyMoveAnimations(btnByIdx, animInfo) {
  if (!animInfo || prefersReducedMotion()) return;

  const glidePiece = (fromIdx, toIdx, isPromo) => {
    const fromBtn = btnByIdx[fromIdx];
    const toBtn = btnByIdx[toIdx];
    if (!fromBtn || !toBtn) return;
    const pieceWrap = toBtn.querySelector('.ch-piece-wrap');
    if (!pieceWrap) return;

    const fromRect = fromBtn.getBoundingClientRect();
    const toRect = toBtn.getBoundingClientRect();
    const dx = fromRect.left - toRect.left;
    const dy = fromRect.top - toRect.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;

    pieceWrap.style.setProperty('--ch-dx', `${dx}px`);
    pieceWrap.style.setProperty('--ch-dy', `${dy}px`);
    toBtn.classList.add('is-glide-dest');
    pieceWrap.classList.add('is-gliding');
    if (isPromo) pieceWrap.classList.add('is-promoted');

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      toBtn.classList.remove('is-glide-dest');
      pieceWrap.classList.remove('is-gliding', 'is-promoted');
      pieceWrap.style.removeProperty('--ch-dx');
      pieceWrap.style.removeProperty('--ch-dy');
    };
    pieceWrap.addEventListener('animationend', cleanup, { once: true });
    scheduleAnimCleanup(cleanup, 380);
  };

  glidePiece(animInfo.from, animInfo.to, animInfo.isPromotion);

  if (Number.isInteger(animInfo.rookFrom) && Number.isInteger(animInfo.rookTo)) {
    glidePiece(animInfo.rookFrom, animInfo.rookTo, false);
  }

  if (animInfo.isCapture) {
    const burstIdx = Number.isInteger(animInfo.epCapturedIdx) ? animInfo.epCapturedIdx : animInfo.to;
    const burstBtn = btnByIdx[burstIdx];
    if (burstBtn) {
      const burst = document.createElement('span');
      burst.className = 'ch-capture-burst';
      burst.setAttribute('aria-hidden', 'true');
      burstBtn.appendChild(burst);
      scheduleAnimCleanup(() => {
        if (burst.parentNode) burst.remove();
      }, 460);
    }
  }
}

function renderBoard(animInfo = null) {
  if (!boardEl || !currentState || !currentCtx) return;

  const board = currentState.board || [];
  const myColor = getMyColor(currentState, currentCtx);
  const flipped = myColor === 'b';
  const myTurn = isMyTurn(currentState, currentCtx);
  const showHints = getShowHints(currentState, currentCtx);
  const legalTargets = myTurn && selectedIdx !== null ? new Set(getLegalTargets(currentState, selectedIdx)) : new Set();
  const lastMove = currentState.lastMove || null;
  const checkKingIdx = currentState.inCheck ? currentState.checkKingIdx : null;

  boardEl.classList.toggle('is-flipped', flipped);
  boardEl.classList.toggle('is-my-turn', myTurn && !busy);

  const btnByIdx = new Array(64);

  for (let dRow = 0; dRow < 8; dRow += 1) {
    for (let dCol = 0; dCol < 8; dCol += 1) {
      const r = flipped ? 7 - dRow : dRow;
      const c = flipped ? 7 - dCol : dCol;
      const idx = r * 8 + c;
      const btn = squareBtns[dRow][dCol];
      btnByIdx[idx] = btn;
      const piece = board[idx] || null;

      const isLight = (r + c) % 2 === 0;
      const isSelected = selectedIdx === idx;
      const isLastFrom = lastMove && lastMove.from === idx;
      const isLastTo = lastMove && lastMove.to === idx;
      const isTarget = legalTargets.has(idx);
      const isEnPassantTarget = isTarget && !piece && currentState.enPassant === idx && currentState.board?.[selectedIdx]?.type === 'p';
      const isCaptureTarget = isTarget && (Boolean(piece) || isEnPassantTarget);
      const isCheckSquare = checkKingIdx === idx;
      const canSelect = myTurn && !busy && piece && piece.color === myColor;

      btn.dataset.idx = String(idx);
      btn.className = `ch-sq ${isLight ? 'is-light' : 'is-dark'}`;
      if (isLastFrom || isLastTo) btn.classList.add('is-last');
      if (isLastFrom) btn.classList.add('is-last-from');
      if (isLastTo) btn.classList.add('is-last-to');
      if (isSelected) btn.classList.add('is-selected');
      if (isCheckSquare) btn.classList.add('is-check');
      if (showHints && isTarget && !isCaptureTarget) btn.classList.add('is-hint-dot');
      if (showHints && isCaptureTarget) btn.classList.add('is-hint-capture');
      if (canSelect || isTarget) btn.classList.add('is-interactive');

      const sqName = idxToSquareName(idx);
      const pieceLabel = piece ? `${piece.color === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[piece.type]}` : 'empty';
      btn.setAttribute('aria-label', `${sqName}, ${pieceLabel}${isTarget ? ', legal move' : ''}`);

      let content = '';
      if (dCol === 0) {
        content += `<span class="ch-coord ch-coord-rank" aria-hidden="true">${8 - r}</span>`;
      }
      if (dRow === 7) {
        content += `<span class="ch-coord ch-coord-file" aria-hidden="true">${FILES[c]}</span>`;
      }
      if (isCheckSquare) {
        content += '<span class="ch-check-halo" aria-hidden="true"></span>';
      }
      if (piece) {
        content += `<span class="ch-piece-wrap">${pieceSvg(piece.color, piece.type)}</span>`;
      }
      if (showHints && isTarget && !isCaptureTarget) {
        content += '<span class="ch-dot" aria-hidden="true"></span>';
      }
      if (showHints && isCaptureTarget) {
        content += '<span class="ch-capture-ring" aria-hidden="true"></span>';
      }

      btn.innerHTML = content;
    }
  }

  if (animInfo) {
    applyMoveAnimations(btnByIdx, animInfo);
  }
}

function renderHistory() {
  if (!historyListEl || !historyCountEl || !currentState) return;
  const history = Array.isArray(currentState.history) ? currentState.history : [];
  historyCountEl.textContent = history.length ? `${history.length} ${history.length === 1 ? 'move' : 'moves'}` : 'No moves yet';

  if (history.length === 0) {
    historyListEl.innerHTML = '<span class="ch-history-empty">White moves first</span>';
    lastHistoryLen = 0;
    return;
  }

  let html = '';
  for (let i = 0; i < history.length; i += 2) {
    const moveNum = Math.floor(i / 2) + 1;
    const wMove = history[i];
    const bMove = history[i + 1];
    const wLatest = i === history.length - 1;
    const bLatest = i + 1 === history.length - 1;
    html += `
      <span class="ch-move-pair">
        <span class="ch-move-num">${moveNum}.</span>
        <span class="ch-move-san${wLatest ? ' is-latest' : ''}">${escapeText(wMove)}</span>
        ${bMove ? `<span class="ch-move-san${bLatest ? ' is-latest' : ''}">${escapeText(bMove)}</span>` : ''}
      </span>
    `;
  }
  historyListEl.innerHTML = html;

  if (history.length !== lastHistoryLen) {
    lastHistoryLen = history.length;
    historyListEl.scrollLeft = historyListEl.scrollWidth;
    historyListEl.scrollTop = historyListEl.scrollHeight;
  }
}

function renderStatus() {
  if (!statusBarEl || !statusDotEl || !statusTextEl || !alertBadgeEl || !currentState || !currentCtx) return;

  const mySeat = currentCtx.mySeat ?? 0;
  const myTurn = isMyTurn(currentState, currentCtx);
  const finished = currentState.status === 'finished';
  const activeColor = currentState.turnColor === 'b' ? 'b' : 'w';
  const inCheck = Boolean(currentState.inCheck) && !finished;

  statusBarEl.classList.toggle('is-my-turn', myTurn && !finished);
  statusBarEl.classList.toggle('is-in-check', inCheck);
  statusBarEl.classList.toggle('is-finished', finished);

  statusDotEl.className = 'ch-status-dot';
  alertBadgeEl.className = 'ch-alert-badge hidden';
  alertBadgeEl.textContent = '';

  if (finished) {
    if (currentState.isTie) {
      statusDotEl.classList.add('is-tie');
      statusTextEl.textContent = currentState.summary || "It's a draw!";
      alertBadgeEl.textContent = currentState.finishReason === 'stalemate' ? 'Stalemate' : 'Draw';
      alertBadgeEl.className = 'ch-alert-badge is-draw';
    } else {
      const winnerSeat = currentState.winnerSeat;
      const winner = getPlayerBySeat(currentCtx, winnerSeat);
      const winnerColor = winnerSeat === currentState.blackSeat ? 'b' : 'w';
      statusDotEl.classList.add(winnerColor === 'w' ? 'is-white' : 'is-black');
      statusTextEl.textContent =
        winnerSeat === mySeat
          ? 'You won!'
          : `${winner.name} won!`;
      if (currentState.finishReason === 'checkmate') {
        alertBadgeEl.textContent = 'Checkmate';
        alertBadgeEl.className = 'ch-alert-badge is-mate';
      } else if (currentState.finishReason === 'resign') {
        alertBadgeEl.textContent = 'Resigned';
        alertBadgeEl.className = 'ch-alert-badge is-draw';
      }
    }
  } else {
    statusDotEl.classList.add(activeColor === 'w' ? 'is-white' : 'is-black');
    const turnPlayer = getPlayerBySeat(currentCtx, currentState.turnSeat);
    if (myTurn) {
      statusTextEl.textContent = inCheck ? 'Your king is in check!' : 'Your turn';
    } else {
      statusTextEl.textContent = inCheck ? `${turnPlayer.name} is in check` : `${turnPlayer.name}'s turn…`;
    }
    if (inCheck) {
      alertBadgeEl.textContent = 'Check!';
      alertBadgeEl.className = 'ch-alert-badge is-check';
    }
  }
}

function buildDOM(container) {
  container.innerHTML = '';

  rootEl = document.createElement('div');
  rootEl.className = 'ch-wrap';

  // Status bar
  statusBarEl = document.createElement('div');
  statusBarEl.className = 'ch-status-bar';

  const statusLeft = document.createElement('div');
  statusLeft.className = 'ch-status-left';

  statusDotEl = document.createElement('span');
  statusDotEl.className = 'ch-status-dot';

  statusTextEl = document.createElement('span');
  statusTextEl.className = 'ch-status-text';

  statusLeft.appendChild(statusDotEl);
  statusLeft.appendChild(statusTextEl);

  alertBadgeEl = document.createElement('span');
  alertBadgeEl.className = 'ch-alert-badge hidden';

  statusBarEl.appendChild(statusLeft);
  statusBarEl.appendChild(alertBadgeEl);

  // Top player bar (opponent)
  topBarEl = document.createElement('div');
  topBarEl.className = 'ch-player-bar';

  // Board frame
  const boardFrame = document.createElement('div');
  boardFrame.className = 'ch-board-frame';

  boardEl = document.createElement('div');
  boardEl.className = 'ch-board';
  boardEl.setAttribute('role', 'grid');
  boardEl.setAttribute('aria-label', 'Chess board');

  squareBtns = [];
  for (let dRow = 0; dRow < 8; dRow += 1) {
    const rowBtns = [];
    for (let dCol = 0; dCol < 8; dCol += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ch-sq';
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        if (Number.isInteger(idx)) handleSquareClick(idx);
      });
      boardEl.appendChild(btn);
      rowBtns.push(btn);
    }
    squareBtns.push(rowBtns);
  }

  // Promotion modal overlay inside board frame
  promoModalEl = document.createElement('div');
  promoModalEl.className = 'ch-promo-overlay hidden';
  promoModalEl.setAttribute('role', 'dialog');
  promoModalEl.setAttribute('aria-modal', 'true');
  promoModalEl.setAttribute('aria-label', 'Choose pawn promotion piece');

  const promoCard = document.createElement('div');
  promoCard.className = 'ch-promo-card';
  promoCard.innerHTML = '<div class="ch-promo-title">Promote Pawn</div>';

  promoChoicesEl = document.createElement('div');
  promoChoicesEl.className = 'ch-promo-choices';
  promoCard.appendChild(promoChoicesEl);

  const promoCancel = document.createElement('button');
  promoCancel.type = 'button';
  promoCancel.className = 'ch-promo-cancel';
  promoCancel.textContent = 'Cancel';
  promoCancel.addEventListener('click', () => {
    hidePromotionModal();
    renderBoard();
  });
  promoCard.appendChild(promoCancel);

  promoModalEl.appendChild(promoCard);
  boardFrame.appendChild(boardEl);
  boardFrame.appendChild(promoModalEl);

  // Bottom player bar (self)
  bottomBarEl = document.createElement('div');
  bottomBarEl.className = 'ch-player-bar';

  // Footer: Move history + subtle Resign button
  const footer = document.createElement('div');
  footer.className = 'ch-footer';

  const historyCard = document.createElement('div');
  historyCard.className = 'ch-history-card';

  const historyHead = document.createElement('div');
  historyHead.className = 'ch-history-head';
  historyHead.innerHTML = '<span class="ch-history-label">Moves</span>';

  historyCountEl = document.createElement('span');
  historyCountEl.className = 'ch-history-count';
  historyHead.appendChild(historyCountEl);

  historyListEl = document.createElement('div');
  historyListEl.className = 'ch-history-list';

  historyCard.appendChild(historyHead);
  historyCard.appendChild(historyListEl);

  const actions = document.createElement('div');
  actions.className = 'ch-actions';

  resignBtnEl = document.createElement('button');
  resignBtnEl.type = 'button';
  resignBtnEl.className = 'ch-resign-btn';
  resignBtnEl.textContent = 'Resign';
  resignBtnEl.addEventListener('click', () => {
    resignConfirmOpen = true;
    syncResignUi();
  });

  resignConfirmEl = document.createElement('div');
  resignConfirmEl.className = 'ch-resign-confirm hidden';
  resignConfirmEl.innerHTML = '<span class="ch-resign-prompt">Forfeit game?</span>';

  const yesBtn = document.createElement('button');
  yesBtn.type = 'button';
  yesBtn.className = 'ch-resign-yes';
  yesBtn.textContent = 'Yes, resign';
  yesBtn.addEventListener('click', submitResign);

  const noBtn = document.createElement('button');
  noBtn.type = 'button';
  noBtn.className = 'ch-resign-no';
  noBtn.textContent = 'Cancel';
  noBtn.addEventListener('click', () => {
    resignConfirmOpen = false;
    syncResignUi();
  });

  resignConfirmEl.appendChild(yesBtn);
  resignConfirmEl.appendChild(noBtn);

  actions.appendChild(resignBtnEl);
  actions.appendChild(resignConfirmEl);

  footer.appendChild(historyCard);
  footer.appendChild(actions);

  rootEl.appendChild(statusBarEl);
  rootEl.appendChild(topBarEl);
  rootEl.appendChild(boardFrame);
  rootEl.appendChild(bottomBarEl);
  rootEl.appendChild(footer);

  container.appendChild(rootEl);
}

function handleMoveAudio(event, state, ctx) {
  if (!event || event.type !== 'move') return;
  const sig = `${state?.history?.length || 0}:${event.from}:${event.to}:${event.notation || ''}`;
  if (sig === lastSoundSig) return;
  lastSoundSig = sig;

  if (event.checkmate) {
    ctx?.haptics?.([25, 40, 25]);
  } else if (event.check) {
    ctx?.audio?.turnPing?.();
    ctx?.haptics?.([18, 25, 18]);
  } else if (event.castle) {
    ctx?.audio?.score?.();
    ctx?.haptics?.(16);
  } else if (event.promotion) {
    ctx?.audio?.score?.();
    ctx?.haptics?.(18);
  } else if (event.capture) {
    ctx?.audio?.pop?.();
    ctx?.haptics?.(14);
  } else {
    ctx?.audio?.drop?.();
    ctx?.haptics?.(10);
  }
}

function detectNewMoveAnimation(state, event) {
  const historyLen = Array.isArray(state.history) ? state.history.length : 0;
  const totalCaptured = (state.captured?.w?.length || 0) + (state.captured?.b?.length || 0);
  const lm = state.lastMove || null;
  const moveSig = lm && Number.isInteger(lm.from) && Number.isInteger(lm.to)
    ? `${historyLen}:${lm.from}:${lm.to}`
    : null;

  let animInfo = null;
  const isInitial = lastSeenMoveCount === null;
  const moveAdvanced = !isInitial && moveSig !== null && historyLen > lastSeenMoveCount && moveSig !== lastSeenMoveSig;

  if (moveAdvanced && event?.type !== 'undo') {
    const from = lm.from;
    const to = lm.to;
    const movedPiece = state.board?.[to] || null;
    const isCapture = Boolean(event?.capture) || (lastCapturedTotal !== null && totalCaptured > lastCapturedTotal);
    const isPromotion = Boolean(event?.promotion);

    let rookFrom = null;
    let rookTo = null;
    if (movedPiece?.type === 'k' && Math.abs(idxToCol(to) - idxToCol(from)) === 2) {
      const row = idxToRow(from);
      if (idxToCol(to) === 6) {
        rookFrom = row * 8 + 7;
        rookTo = row * 8 + 5;
      } else if (idxToCol(to) === 2) {
        rookFrom = row * 8 + 0;
        rookTo = row * 8 + 3;
      }
    }

    let epCapturedIdx = null;
    if (event?.enPassant) {
      epCapturedIdx = idxToRow(from) * 8 + idxToCol(to);
    }

    animInfo = {
      from,
      to,
      isCapture,
      isPromotion,
      rookFrom,
      rookTo,
      epCapturedIdx,
    };
  }

  lastSeenMoveCount = historyLen;
  lastSeenMoveSig = moveSig;
  lastCapturedTotal = totalCaptured;
  return animInfo;
}

function render(state, event, ctx) {
  if (!rootEl || !state) return;
  currentState = state;
  currentCtx = ctx;

  rootEl.classList.toggle('ch-me-1', (ctx?.mySeat ?? 0) === 1);

  // Clear stale selection if it's no longer our turn or piece changed
  if (!isMyTurn(state, ctx)) {
    selectedIdx = null;
    if (pendingPromotion) hidePromotionModal();
  } else if (selectedIdx !== null) {
    const piece = state.board?.[selectedIdx];
    const myColor = getMyColor(state, ctx);
    if (!piece || piece.color !== myColor) {
      selectedIdx = null;
    }
  }

  if (state.status !== 'playing') {
    resignConfirmOpen = false;
  }

  const animInfo = detectNewMoveAnimation(state, event);
  handleMoveAudio(event, state, ctx);

  const myColor = getMyColor(state, ctx);
  const oppColor = myColor === 'w' ? 'b' : 'w';

  renderStatus();
  renderPlayerBar(topBarEl, oppColor, false);
  renderPlayerBar(bottomBarEl, myColor, true);
  renderBoard(animInfo);
  renderHistory();
  syncResignUi();
}

export default {
  mount(container, ctx, state) {
    buildDOM(container);
    selectedIdx = null;
    pendingPromotion = null;
    resignConfirmOpen = false;
    busy = false;
    lastHistoryLen = -1;
    lastSoundSig = null;
    lastSeenMoveCount = null;
    lastSeenMoveSig = null;
    lastCapturedTotal = null;
    clearAnimTimers();
    window.addEventListener('keydown', handleKeyDown);
    render(state, null, ctx);
  },

  update(state, event, ctx) {
    render(state, event, ctx);
  },

  unmount() {
    window.removeEventListener('keydown', handleKeyDown);
    clearAnimTimers();
    rootEl = null;
    statusBarEl = null;
    statusDotEl = null;
    statusTextEl = null;
    alertBadgeEl = null;
    topBarEl = null;
    bottomBarEl = null;
    boardEl = null;
    historyListEl = null;
    historyCountEl = null;
    resignBtnEl = null;
    resignConfirmEl = null;
    promoModalEl = null;
    promoChoicesEl = null;
    squareBtns = [];
    currentCtx = null;
    currentState = null;
    selectedIdx = null;
    pendingPromotion = null;
    resignConfirmOpen = false;
    busy = false;
    lastHistoryLen = -1;
    lastSoundSig = null;
    lastSeenMoveCount = null;
    lastSeenMoveSig = null;
    lastCapturedTotal = null;
  },
};
