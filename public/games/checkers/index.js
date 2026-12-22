/* Checkers (Draughts) — Iddaram Hub Plugin */

const SIZE = 8;
const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

const CROWN_SVG = `
  <svg class="ck-crown" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M3 17.5L2 7l5.5 4.2L12 5l4.5 6.2L22 7l-1 10.5H3zm1 2h16v2H4v-2z" />
  </svg>
`;

let rootEl = null;
let statusBarEl = null;
let statusDotEl = null;
let statusTextEl = null;
let ruleBadgeEl = null;
let countersEl = null;
let boardEl = null;

let counterPills = [];
let squareButtons = []; // indexed by visual slot 0..63

let currentState = null;
let currentCtx = null;
let selectedIdx = null;
let busy = false;
let lastBoardSig = null;
let lastMoveSig = null;
let lastSoundSig = null;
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

function getStarterSeat(state) {
  return state && state.starterSeat === 1 ? 1 : 0;
}

function shouldFlip(state, ctx) {
  const mySeat = ctx?.mySeat ?? 0;
  return mySeat !== getStarterSeat(state);
}

function visualToCanonical(vr, vc, flip) {
  const r = flip ? SIZE - 1 - vr : vr;
  const c = flip ? SIZE - 1 - vc : vc;
  return r * SIZE + c;
}

function isCaptureTarget(fromIdx, toIdx) {
  const r1 = Math.floor(fromIdx / SIZE);
  const r2 = Math.floor(toIdx / SIZE);
  return Math.abs(r2 - r1) === 2;
}

function getLegalTargets(state, fromIdx) {
  if (!state || !state.legalMoves || fromIdx === null || fromIdx === undefined) return [];
  const raw = state.legalMoves[fromIdx] ?? state.legalMoves[String(fromIdx)];
  return Array.isArray(raw) ? raw : [];
}

function hasAnyCapture(state) {
  const map = state?.legalMoves;
  if (!map || typeof map !== 'object') return false;
  for (const key of Object.keys(map)) {
    const fromIdx = Number(key);
    const targets = map[key];
    if (!Array.isArray(targets)) continue;
    for (const toIdx of targets) {
      if (isCaptureTarget(fromIdx, toIdx)) return true;
    }
  }
  return false;
}

function getPlayerInfo(ctx, seat) {
  const p = Array.isArray(ctx?.players) ? ctx.players.find((x) => x.seat === seat) : null;
  return {
    name: p?.name || `Player ${seat + 1}`,
    avatar: p?.avatar || (seat === 0 ? '🦊' : '🐰'),
  };
}

function countBoardDetails(board) {
  const pieces = [0, 0];
  const kings = [0, 0];
  if (!Array.isArray(board)) return { pieces, kings };
  for (let i = 0; i < board.length; i += 1) {
    const cell = board[i];
    if (!cell || (cell.seat !== 0 && cell.seat !== 1)) continue;
    pieces[cell.seat] += 1;
    if (cell.king) kings[cell.seat] += 1;
  }
  return { pieces, kings };
}

function snapshotBoard(state) {
  if (!state || !Array.isArray(state.board)) return '';
  return state.board
    .map((p) => (p ? `${p.seat}${p.king ? 'K' : 'm'}` : '.'))
    .join('');
}

function getEffectiveSelected(state, ctx) {
  if (!isMyTurn(state, ctx)) return null;
  if (state.mustContinueFrom !== null && state.mustContinueFrom !== undefined) {
    return state.mustContinueFrom;
  }
  if (selectedIdx === null) return null;
  const targets = getLegalTargets(state, selectedIdx);
  return targets.length > 0 ? selectedIdx : null;
}

async function handleMove(fromIdx, toIdx) {
  if (!currentCtx || !currentState || busy) return;
  if (!isMyTurn(currentState, currentCtx)) return;

  busy = true;
  syncSelectionVisuals();
  try {
    await currentCtx.sendAction('move', { from: fromIdx, to: toIdx });
  } finally {
    busy = false;
    syncSelectionVisuals();
  }
}

function handleSquareClick(canonicalIdx) {
  if (!currentState || !currentCtx || busy) return;
  if (!isMyTurn(currentState, currentCtx)) return;

  const mustFrom =
    currentState.mustContinueFrom === null || currentState.mustContinueFrom === undefined
      ? null
      : currentState.mustContinueFrom;

  const activeSel = getEffectiveSelected(currentState, currentCtx);
  const targets = activeSel !== null ? getLegalTargets(currentState, activeSel) : [];

  // Clicking a valid target moves the selected piece
  if (activeSel !== null && targets.includes(canonicalIdx)) {
    handleMove(activeSel, canonicalIdx);
    return;
  }

  // During a multi-jump chain, selection stays strictly locked on mustContinueFrom
  if (mustFrom !== null) {
    selectedIdx = mustFrom;
    syncSelectionVisuals();
    return;
  }

  // Clicking a movable piece selects (or toggles off) it
  const myTargets = getLegalTargets(currentState, canonicalIdx);
  if (myTargets.length > 0) {
    if (selectedIdx === canonicalIdx) {
      selectedIdx = null;
    } else {
      selectedIdx = canonicalIdx;
      currentCtx?.audio?.click?.();
    }
    syncSelectionVisuals();
    return;
  }

  // Clicking anywhere else clears selection
  if (selectedIdx !== null) {
    selectedIdx = null;
    syncSelectionVisuals();
  }
}

function handleKeyDown(e) {
  if (!rootEl || !currentState || !currentCtx) return;
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.key === 'Escape') {
    const mustFrom =
      currentState.mustContinueFrom === null || currentState.mustContinueFrom === undefined
        ? null
        : currentState.mustContinueFrom;
    if (mustFrom === null && selectedIdx !== null) {
      selectedIdx = null;
      syncSelectionVisuals();
    }
  }
}

function buildDOM(container) {
  container.innerHTML = '';

  rootEl = document.createElement('div');
  rootEl.className = 'ck-wrap';

  // Status Bar
  statusBarEl = document.createElement('div');
  statusBarEl.className = 'ck-status-bar';

  const statusLeft = document.createElement('div');
  statusLeft.className = 'ck-status-left';

  statusDotEl = document.createElement('span');
  statusDotEl.className = 'ck-status-dot';

  statusTextEl = document.createElement('span');
  statusTextEl.className = 'ck-status-text';

  statusLeft.appendChild(statusDotEl);
  statusLeft.appendChild(statusTextEl);

  ruleBadgeEl = document.createElement('span');
  ruleBadgeEl.className = 'ck-rule-badge';

  statusBarEl.appendChild(statusLeft);
  statusBarEl.appendChild(ruleBadgeEl);

  // Live Piece Counters
  countersEl = document.createElement('div');
  countersEl.className = 'ck-counters';
  counterPills = [0, 1].map((seat) => {
    const pill = document.createElement('div');
    pill.className = `ck-counter seat-${seat}`;
    pill.innerHTML = `
      <span class="ck-counter-disc seat-${seat}" aria-hidden="true"></span>
      <span class="ck-counter-name"></span>
      <span class="ck-counter-king" aria-hidden="true" hidden></span>
      <span class="ck-counter-count">12</span>
    `;
    countersEl.appendChild(pill);
    return {
      pill,
      nameEl: pill.querySelector('.ck-counter-name'),
      kingEl: pill.querySelector('.ck-counter-king'),
      countEl: pill.querySelector('.ck-counter-count'),
    };
  });

  // Board Frame
  const frameEl = document.createElement('div');
  frameEl.className = 'ck-frame';

  boardEl = document.createElement('div');
  boardEl.className = 'ck-board';
  boardEl.setAttribute('role', 'grid');
  boardEl.setAttribute('aria-label', 'Checkers board');

  squareButtons = [];
  for (let i = 0; i < SIZE * SIZE; i += 1) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ck-square';
    btn.dataset.slot = String(i);
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.canonical);
      if (Number.isInteger(idx)) handleSquareClick(idx);
    });
    boardEl.appendChild(btn);
    squareButtons.push(btn);
  }

  frameEl.appendChild(boardEl);

  rootEl.appendChild(statusBarEl);
  rootEl.appendChild(countersEl);
  rootEl.appendChild(frameEl);
  container.appendChild(rootEl);
}

function syncSelectionVisuals() {
  if (!rootEl || !currentState) return;
  const myTurn = isMyTurn(currentState, currentCtx);
  const mustFrom =
    currentState.mustContinueFrom === null || currentState.mustContinueFrom === undefined
      ? null
      : currentState.mustContinueFrom;
  const activeSel = getEffectiveSelected(currentState, currentCtx);
  const targetSet = new Set(activeSel !== null ? getLegalTargets(currentState, activeSel) : []);
  const legalMap = currentState.legalMoves || {};

  for (let i = 0; i < squareButtons.length; i += 1) {
    const btn = squareButtons[i];
    const idx = Number(btn.dataset.canonical);
    const pieceTargets = legalMap[idx] ?? legalMap[String(idx)];
    const isSelectable =
      myTurn &&
      !busy &&
      Array.isArray(pieceTargets) &&
      pieceTargets.length > 0 &&
      (mustFrom === null || idx === mustFrom);
    const isSelected = activeSel === idx && myTurn;
    const isChainLock = mustFrom === idx && currentState.status === 'playing';
    const isTarget = myTurn && !busy && targetSet.has(idx);
    const isCapture = isTarget && activeSel !== null && isCaptureTarget(activeSel, idx);

    btn.classList.toggle('is-selectable', isSelectable);
    btn.classList.toggle('is-selected', isSelected);
    btn.classList.toggle('is-chain-lock', isChainLock);
    btn.classList.toggle('is-target', isTarget);
    btn.classList.toggle('is-capture-target', isCapture);
    btn.disabled = !myTurn || busy ? true : !(isSelectable || isTarget);
  }
}

function applyMoveAnimation(btnByCanonical, lastMove) {
  if (!lastMove || prefersReducedMotion()) return;

  const fromBtn = btnByCanonical[lastMove.from];
  const toBtn = btnByCanonical[lastMove.to];
  if (!fromBtn || !toBtn) return;

  const pieceEl = toBtn.querySelector('.ck-piece');
  if (!pieceEl) return;

  const fromRect = fromBtn.getBoundingClientRect();
  const toRect = toBtn.getBoundingClientRect();
  const dx = fromRect.left - toRect.left;
  const dy = fromRect.top - toRect.top;
  const isJump =
    (lastMove.captured !== null && lastMove.captured !== undefined) ||
    isCaptureTarget(lastMove.from, lastMove.to);

  if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
    pieceEl.classList.remove('is-sliding', 'is-hopping', 'is-landing', 'is-crowned');
    pieceEl.style.setProperty('--ck-dx', `${dx}px`);
    pieceEl.style.setProperty('--ck-dy', `${dy}px`);
    void pieceEl.offsetWidth;

    const animClass = isJump ? 'is-hopping' : 'is-sliding';
    toBtn.classList.add('is-anim-dest');
    pieceEl.classList.add(animClass);

    let cleaned = false;
    const cleanupMove = () => {
      if (cleaned) return;
      cleaned = true;
      toBtn.classList.remove('is-anim-dest');
      pieceEl.classList.remove(animClass);
      pieceEl.style.removeProperty('--ck-dx');
      pieceEl.style.removeProperty('--ck-dy');
    };
    pieceEl.addEventListener('animationend', cleanupMove, { once: true });
    scheduleAnimCleanup(cleanupMove, isJump ? 420 : 320);
  }

  // Subtle burst on captured square where opponent's piece was jumped
  if (Number.isInteger(lastMove.captured)) {
    const capBtn = btnByCanonical[lastMove.captured];
    if (capBtn) {
      const capPop = document.createElement('span');
      capPop.className = 'ck-capture-pop';
      capPop.setAttribute('aria-hidden', 'true');
      capBtn.appendChild(capPop);
      scheduleAnimCleanup(() => {
        if (capPop.parentNode) capPop.remove();
      }, 420);
    }
  }

  // Golden crown pop-in + halo burst on newly promoted King
  if (lastMove.promoted) {
    const triggerCrown = () => {
      if (!pieceEl.isConnected) return;
      pieceEl.classList.remove('is-crowned');
      void pieceEl.offsetWidth;
      pieceEl.classList.add('is-crowned');

      const crownEl = pieceEl.querySelector('.ck-crown');
      if (crownEl) {
        crownEl.classList.remove('is-crown-pop');
        void crownEl.offsetWidth;
        crownEl.classList.add('is-crown-pop');
        scheduleAnimCleanup(() => crownEl.classList.remove('is-crown-pop'), 560);
      }

      const burst = document.createElement('span');
      burst.className = 'ck-crown-burst';
      burst.setAttribute('aria-hidden', 'true');
      toBtn.appendChild(burst);
      scheduleAnimCleanup(() => {
        pieceEl.classList.remove('is-crowned');
        if (burst.parentNode) burst.remove();
      }, 620);
    };

    scheduleAnimCleanup(triggerCrown, isJump ? 210 : 150);
  }
}

function render(state, event, ctx) {
  if (!rootEl || !state) return;
  currentState = state;
  currentCtx = ctx;

  const board = Array.isArray(state.board) ? state.board : [];
  const snap = snapshotBoard(state);
  const isInitial = lastBoardSig === null;
  const boardChanged = !isInitial && lastBoardSig !== snap;
  const mySeat = ctx?.mySeat ?? 0;
  const myTurn = isMyTurn(state, ctx);
  const finished = state.status === 'finished';
  const flip = shouldFlip(state, ctx);
  const mustFrom =
    state.mustContinueFrom === null || state.mustContinueFrom === undefined
      ? null
      : state.mustContinueFrom;
  const forcedCapture = state.forcedCapture !== false;
  const captureAvailable = !finished && myTurn && hasAnyCapture(state);
  const lastMove = state.lastMove || null;
  const moveSig =
    lastMove && Number.isInteger(lastMove.from) && Number.isInteger(lastMove.to)
      ? `${lastMove.from}:${lastMove.to}:${lastMove.seat}:${lastMove.captured ?? ''}:${lastMove.promoted ? 1 : 0}:${snap}`
      : null;

  const isUndoEvent = event?.type === 'undo';
  const isMoveEvent = Boolean(event && (event.type === 'move' || event.type === 'capture'));
  const shouldAnimateMove =
    !isInitial &&
    !isUndoEvent &&
    boardChanged &&
    Boolean(lastMove) &&
    Number.isInteger(lastMove.from) &&
    Number.isInteger(lastMove.to) &&
    moveSig !== lastMoveSig &&
    (isMoveEvent || (board[lastMove.from] === null && board[lastMove.to] !== null));

  // Auto-select piece during a multi-jump chain; clear stale selection otherwise
  if (!myTurn || finished) {
    selectedIdx = null;
  } else if (mustFrom !== null) {
    selectedIdx = mustFrom;
  } else if (selectedIdx !== null && getLegalTargets(state, selectedIdx).length === 0) {
    selectedIdx = null;
  }

  // Trigger audio / haptic feedback once per event
  if (isMoveEvent) {
    const evSig = `${event.type}:${event.from}:${event.to}:${event.captured ?? ''}:${event.promoted ? 1 : 0}:${snap}`;
    if (evSig !== lastSoundSig) {
      lastSoundSig = evSig;
      if (event.promoted) {
        ctx?.audio?.score?.();
        ctx?.haptics?.([18, 30, 18]);
      } else if (event.type === 'capture') {
        ctx?.audio?.hit?.();
        ctx?.haptics?.(20);
      } else {
        ctx?.audio?.drop?.();
        ctx?.haptics?.(10);
      }
    }
  }

  // Status bar
  ruleBadgeEl.textContent = forcedCapture ? 'Must Capture' : 'Optional Jumps';
  ruleBadgeEl.classList.toggle('is-forced', forcedCapture);

  statusDotEl.className = 'ck-status-dot';
  statusBarEl.classList.toggle('is-chain', !finished && mustFrom !== null);
  statusBarEl.classList.toggle('is-my-turn', myTurn && !finished);
  statusBarEl.classList.toggle('is-finished', finished);

  if (finished) {
    if (state.isTie) {
      statusDotEl.classList.add('is-tie');
      statusTextEl.textContent = "It's a draw!";
    } else {
      const winner = state.winnerSeat;
      statusDotEl.classList.add(`seat-${winner}`);
      statusTextEl.textContent =
        winner === mySeat
          ? 'You won!'
          : `${getPlayerInfo(ctx, winner).name} won!`;
    }
  } else {
    statusDotEl.classList.add(`seat-${state.turnSeat}`);
    if (myTurn) {
      if (mustFrom !== null) {
        statusTextEl.textContent = 'Chain jump! Keep jumping with that piece';
      } else if (forcedCapture && captureAvailable) {
        statusTextEl.textContent = 'Capture required — jump an opponent';
      } else {
        statusTextEl.textContent = 'Your turn — select a piece to move';
      }
    } else {
      const turnName = getPlayerInfo(ctx, state.turnSeat).name;
      statusTextEl.textContent =
        mustFrom !== null ? `${turnName} is chaining jumps…` : `${turnName}'s turn…`;
    }
  }

  rootEl.classList.toggle('ck-me-1', mySeat === 1);
  rootEl.classList.toggle('is-my-turn', myTurn);
  rootEl.classList.toggle('is-finished', finished);

  // Live piece counters
  const { pieces, kings } = countBoardDetails(board);
  const counts = Array.isArray(state.counts) ? state.counts : pieces;
  for (let seat = 0; seat < 2; seat += 1) {
    const info = getPlayerInfo(ctx, seat);
    const ui = counterPills[seat];
    ui.nameEl.textContent = info.name + (seat === mySeat ? ' (you)' : '');
    ui.countEl.textContent = String(counts[seat] ?? pieces[seat]);
    ui.pill.classList.toggle('is-active', !finished && state.turnSeat === seat);
    ui.pill.classList.toggle('is-winner', finished && !state.isTie && state.winnerSeat === seat);
    if (kings[seat] > 0) {
      ui.kingEl.hidden = false;
      ui.kingEl.textContent = `♛ ${kings[seat]}`;
    } else {
      ui.kingEl.hidden = true;
      ui.kingEl.textContent = '';
    }
  }

  // Render 8x8 board (auto-oriented so viewer's pieces always start at the bottom)
  const btnByCanonical = new Array(SIZE * SIZE);

  for (let vr = 0; vr < SIZE; vr += 1) {
    for (let vc = 0; vc < SIZE; vc += 1) {
      const slot = vr * SIZE + vc;
      const btn = squareButtons[slot];
      const canonical = visualToCanonical(vr, vc, flip);
      btnByCanonical[canonical] = btn;
      const r = Math.floor(canonical / SIZE);
      const c = canonical % SIZE;
      const dark = (r + c) % 2 === 1;
      const piece = board[canonical] || null;
      const isLastFrom = Boolean(lastMove && lastMove.from === canonical);
      const isLastTo = Boolean(lastMove && lastMove.to === canonical);

      btn.dataset.canonical = String(canonical);
      btn.className = 'ck-square';
      btn.classList.add(dark ? 'is-dark' : 'is-light');
      btn.classList.toggle('is-last-from', isLastFrom);
      btn.classList.toggle('is-last-to', isLastTo);
      btn.classList.toggle('has-piece', Boolean(piece));

      const coordLabel = `${FILES[c]}${SIZE - r}`;
      if (piece) {
        const owner = piece.seat === mySeat ? 'Your' : `${getPlayerInfo(ctx, piece.seat).name}'s`;
        btn.setAttribute('aria-label', `${coordLabel}, ${owner} ${piece.king ? 'King' : 'piece'}`);
      } else {
        btn.setAttribute('aria-label', `${coordLabel}, empty square`);
      }

      // Rebuild inner content minimally
      const prevPieceEl = btn.querySelector('.ck-piece');
      if (piece) {
        const needNewPiece =
          !prevPieceEl ||
          prevPieceEl.dataset.seat !== String(piece.seat) ||
          prevPieceEl.dataset.king !== (piece.king ? '1' : '0');

        let pieceEl = prevPieceEl;
        if (needNewPiece) {
          if (prevPieceEl) prevPieceEl.remove();
          pieceEl = document.createElement('span');
          pieceEl.className = `ck-piece seat-${piece.seat}${piece.king ? ' is-king' : ''}`;
          pieceEl.dataset.seat = String(piece.seat);
          pieceEl.dataset.king = piece.king ? '1' : '0';
          if (piece.king) {
            pieceEl.innerHTML = CROWN_SVG;
          }
          btn.appendChild(pieceEl);
        }
      } else if (prevPieceEl) {
        prevPieceEl.remove();
      }

      // Subtle corner coordinate markers
      const showRank = vc === 0;
      const showFile = vr === SIZE - 1;
      let rankEl = btn.querySelector('.ck-coord-rank');
      let fileEl = btn.querySelector('.ck-coord-file');
      if (showRank) {
        if (!rankEl) {
          rankEl = document.createElement('span');
          rankEl.className = 'ck-coord ck-coord-rank';
          rankEl.setAttribute('aria-hidden', 'true');
          btn.appendChild(rankEl);
        }
        rankEl.textContent = String(SIZE - r);
      } else if (rankEl) {
        rankEl.remove();
      }

      if (showFile) {
        if (!fileEl) {
          fileEl = document.createElement('span');
          fileEl.className = 'ck-coord ck-coord-file';
          fileEl.setAttribute('aria-hidden', 'true');
          btn.appendChild(fileEl);
        }
        fileEl.textContent = FILES[c];
      } else if (fileEl) {
        fileEl.remove();
      }

      // Target dot element
      if (!btn.querySelector('.ck-target-dot')) {
        const dot = document.createElement('span');
        dot.className = 'ck-target-dot';
        dot.setAttribute('aria-hidden', 'true');
        btn.appendChild(dot);
      }
    }
  }

  lastBoardSig = snap;
  lastMoveSig = moveSig;
  syncSelectionVisuals();

  if (shouldAnimateMove) {
    applyMoveAnimation(btnByCanonical, lastMove);
  }
}

export default {
  mount(container, ctx, state) {
    buildDOM(container);
    selectedIdx = null;
    busy = false;
    lastBoardSig = null;
    lastMoveSig = null;
    lastSoundSig = null;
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
    ruleBadgeEl = null;
    countersEl = null;
    boardEl = null;
    counterPills = [];
    squareButtons = [];
    currentState = null;
    currentCtx = null;
    selectedIdx = null;
    busy = false;
    lastBoardSig = null;
    lastMoveSig = null;
    lastSoundSig = null;
  },
};
