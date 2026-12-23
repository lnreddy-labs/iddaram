const SIZE = 8;
const CELL_COUNT = SIZE * SIZE;
const COL_LABELS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const DIRECTIONS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

// Decorative star-point dots placed at bottom-right corners of these cells (standard 8x8 board)
const STAR_POINT_CELLS = new Set([
  1 * SIZE + 1,
  1 * SIZE + 5,
  5 * SIZE + 1,
  5 * SIZE + 5,
]);

let rootEl = null;
let statusDotEl = null;
let statusTextEl = null;
let hintBadgeEl = null;
let passBannerEl = null;
let scoreCount0El = null;
let scoreCount1El = null;
let scoreName0El = null;
let scoreName1El = null;
let scoreToken0El = null;
let scoreToken1El = null;
let tugFill0El = null;
let tugFill1El = null;
let boardEl = null;
let cellButtons = [];
let discEls = [];
let discBackEls = [];
let discFrontEls = [];
let hintDotEls = [];
let flipBadgeEls = [];

let currentCtx = null;
let currentState = null;
let hoverIndex = null;
let busy = false;
let prevBoardSnapshot = null;
let prevEventSig = null;
let prevPassSig = null;
let flipTimers = [];

function clearFlipTimers() {
  for (const id of flipTimers) clearTimeout(id);
  flipTimers = [];
}

function getPlayerLabel(ctx, seat) {
  const p = Array.isArray(ctx?.players) ? ctx.players.find((x) => x.seat === seat) : null;
  return p?.name || `Player ${seat + 1}`;
}

function isMyTurn(state, ctx) {
  return Boolean(state && state.status === 'playing' && state.turnSeat === (ctx?.mySeat ?? 0));
}

function snapshotBoard(board) {
  if (!Array.isArray(board)) return '';
  return board.map((v) => (v === null ? '.' : String(v))).join('');
}

function getFlips(board, index, seat) {
  if (!Array.isArray(board) || !Number.isInteger(index) || index < 0 || index >= CELL_COUNT) return [];
  if (board[index] !== null) return [];

  const opponent = seat === 0 ? 1 : 0;
  const row = Math.floor(index / SIZE);
  const col = index % SIZE;
  const flipped = [];

  for (const [dr, dc] of DIRECTIONS) {
    let r = row + dr;
    let c = col + dc;
    const line = [];
    while (r >= 0 && r < SIZE && c >= 0 && c < SIZE) {
      const idx = r * SIZE + c;
      const cell = board[idx];
      if (cell === opponent) {
        line.push(idx);
      } else if (cell === seat) {
        if (line.length > 0) {
          for (const fi of line) flipped.push(fi);
        }
        break;
      } else {
        break;
      }
      r += dr;
      c += dc;
    }
  }
  return flipped;
}

function discToneClass(seat, blackSeat) {
  return seat === blackSeat ? 'is-dark' : 'is-light';
}

function syncHoverPreview() {
  const state = currentState;
  const ctx = currentCtx;
  if (!state || !boardEl) return;

  const myTurn = isMyTurn(state, ctx);
  const mySeat = ctx?.mySeat ?? 0;
  const showHints = state.showHints !== false;
  const validSet = new Set(Array.isArray(state.validMoves) ? state.validMoves : []);
  const previewFlips = new Set();
  let hoveredValid = false;

  if (myTurn && !busy && showHints && hoverIndex !== null && validSet.has(hoverIndex)) {
    hoveredValid = true;
    const flips = getFlips(state.board, hoverIndex, mySeat);
    for (const fi of flips) previewFlips.add(fi);
  }

  for (let i = 0; i < CELL_COUNT; i += 1) {
    const btn = cellButtons[i];
    const badge = flipBadgeEls[i];
    if (!btn) continue;

    const isHoverTarget = hoveredValid && i === hoverIndex;
    const isPreviewFlip = previewFlips.has(i);
    btn.classList.toggle('is-hover-valid', isHoverTarget);
    btn.classList.toggle('is-preview-flip', isPreviewFlip);

    if (badge) {
      if (isHoverTarget && previewFlips.size > 0) {
        badge.textContent = `+${previewFlips.size}`;
        badge.classList.add('is-visible');
      } else {
        badge.textContent = '';
        badge.classList.remove('is-visible');
      }
    }
  }
}

function setHoverIndex(idx) {
  if (hoverIndex === idx) return;
  hoverIndex = idx;
  syncHoverPreview();
}

async function handlePlace(index) {
  if (!currentCtx || !currentState || busy) return;
  if (!isMyTurn(currentState, currentCtx)) return;
  if (currentState.board?.[index] !== null) return;

  // If hints are on, silently ignore clicks on non-valid empty cells for smoother feel
  const validSet = new Set(Array.isArray(currentState.validMoves) ? currentState.validMoves : []);
  if (currentState.showHints !== false && !validSet.has(index)) return;

  busy = true;
  syncInteractiveState();
  try {
    await currentCtx.sendAction('place', { index });
  } finally {
    busy = false;
    syncInteractiveState();
  }
}

function syncInteractiveState() {
  const state = currentState;
  const ctx = currentCtx;
  if (!state) return;

  const myTurn = isMyTurn(state, ctx);
  const showHints = state.showHints !== false;
  const validSet = new Set(Array.isArray(state.validMoves) ? state.validMoves : []);

  for (let i = 0; i < CELL_COUNT; i += 1) {
    const btn = cellButtons[i];
    if (!btn) continue;
    const empty = state.board?.[i] === null;
    const isValid = myTurn && validSet.has(i);
    const clickable = myTurn && !busy && empty && (showHints ? isValid : true);
    btn.disabled = !clickable;
    btn.classList.toggle('is-valid', showHints && isValid);
  }
  syncHoverPreview();
}

function handleKeyDown(e) {
  if (!rootEl || !currentState || !currentCtx) return;
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (!isMyTurn(currentState, currentCtx) || busy) return;

  const moves = Array.isArray(currentState.validMoves) ? currentState.validMoves : [];
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (moves.length === 0) return;
    e.preventDefault();
    const cur = hoverIndex === null ? moves[0] : hoverIndex;
    const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? SIZE : -SIZE;
    const nextIdx = (cur + delta + CELL_COUNT) % CELL_COUNT;
    setHoverIndex(nextIdx);
    cellButtons[nextIdx]?.focus?.();
  } else if (e.key === 'Enter' || e.key === ' ') {
    if (hoverIndex !== null && currentState.board?.[hoverIndex] === null) {
      e.preventDefault();
      handlePlace(hoverIndex);
    }
  }
}

function buildDOM(container) {
  container.innerHTML = '';

  rootEl = document.createElement('div');
  rootEl.className = 'oth-wrap';

  // Status bar
  const statusBar = document.createElement('div');
  statusBar.className = 'oth-status-bar';

  const statusLeft = document.createElement('div');
  statusLeft.className = 'oth-status-left';

  statusDotEl = document.createElement('span');
  statusDotEl.className = 'oth-status-dot';

  statusTextEl = document.createElement('span');
  statusTextEl.className = 'oth-status-text';

  statusLeft.appendChild(statusDotEl);
  statusLeft.appendChild(statusTextEl);

  hintBadgeEl = document.createElement('span');
  hintBadgeEl.className = 'oth-mode-badge';

  statusBar.appendChild(statusLeft);
  statusBar.appendChild(hintBadgeEl);

  // Auto-pass inline banner
  passBannerEl = document.createElement('div');
  passBannerEl.className = 'oth-pass-banner';
  passBannerEl.setAttribute('role', 'status');
  passBannerEl.setAttribute('aria-live', 'polite');

  // Territory tug-of-war progress bar
  const territoryEl = document.createElement('div');
  territoryEl.className = 'oth-territory';

  const labelsRow = document.createElement('div');
  labelsRow.className = 'oth-territory-labels';

  const side0 = document.createElement('div');
  side0.className = 'oth-score-side is-seat-0';
  scoreToken0El = document.createElement('span');
  scoreToken0El.className = 'oth-mini-disc seat-0';
  scoreName0El = document.createElement('span');
  scoreName0El.className = 'oth-score-name';
  scoreCount0El = document.createElement('span');
  scoreCount0El.className = 'oth-score-count';
  side0.appendChild(scoreToken0El);
  side0.appendChild(scoreName0El);
  side0.appendChild(scoreCount0El);

  const side1 = document.createElement('div');
  side1.className = 'oth-score-side is-seat-1';
  scoreCount1El = document.createElement('span');
  scoreCount1El.className = 'oth-score-count';
  scoreName1El = document.createElement('span');
  scoreName1El.className = 'oth-score-name';
  scoreToken1El = document.createElement('span');
  scoreToken1El.className = 'oth-mini-disc seat-1';
  side1.appendChild(scoreCount1El);
  side1.appendChild(scoreName1El);
  side1.appendChild(scoreToken1El);

  labelsRow.appendChild(side0);
  labelsRow.appendChild(side1);

  const barTrack = document.createElement('div');
  barTrack.className = 'oth-tug-track';

  tugFill0El = document.createElement('div');
  tugFill0El.className = 'oth-tug-fill is-seat-0';

  tugFill1El = document.createElement('div');
  tugFill1El.className = 'oth-tug-fill is-seat-1';

  const midline = document.createElement('span');
  midline.className = 'oth-tug-midline';
  midline.setAttribute('aria-hidden', 'true');

  barTrack.appendChild(tugFill0El);
  barTrack.appendChild(tugFill1El);
  barTrack.appendChild(midline);

  territoryEl.appendChild(labelsRow);
  territoryEl.appendChild(barTrack);

  // Tabletop wooden-sage frame + coordinate labels
  const stageEl = document.createElement('div');
  stageEl.className = 'oth-stage';

  const frameEl = document.createElement('div');
  frameEl.className = 'oth-frame';

  const colHeader = document.createElement('div');
  colHeader.className = 'oth-coords-top';
  colHeader.setAttribute('aria-hidden', 'true');
  for (const label of COL_LABELS) {
    const span = document.createElement('span');
    span.textContent = label;
    colHeader.appendChild(span);
  }

  const rowHeader = document.createElement('div');
  rowHeader.className = 'oth-coords-left';
  rowHeader.setAttribute('aria-hidden', 'true');
  for (let r = 0; r < SIZE; r += 1) {
    const span = document.createElement('span');
    span.textContent = String(r + 1);
    rowHeader.appendChild(span);
  }

  boardEl = document.createElement('div');
  boardEl.className = 'oth-board';
  boardEl.setAttribute('role', 'grid');
  boardEl.setAttribute('aria-label', 'Othello 8 by 8 board');
  boardEl.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') setHoverIndex(null);
  });

  cellButtons = [];
  discEls = [];
  discBackEls = [];
  discFrontEls = [];
  hintDotEls = [];
  flipBadgeEls = [];

  for (let i = 0; i < CELL_COUNT; i += 1) {
    const r = Math.floor(i / SIZE);
    const c = i % SIZE;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'oth-cell';
    btn.dataset.index = String(i);
    btn.setAttribute('aria-label', `Square ${COL_LABELS[c]}${r + 1}`);

    if (STAR_POINT_CELLS.has(i)) {
      const star = document.createElement('span');
      star.className = 'oth-star-dot';
      star.setAttribute('aria-hidden', 'true');
      btn.appendChild(star);
    }

    const hintDot = document.createElement('span');
    hintDot.className = 'oth-hint-dot';
    hintDot.setAttribute('aria-hidden', 'true');

    const flipBadge = document.createElement('span');
    flipBadge.className = 'oth-flip-badge';
    flipBadge.setAttribute('aria-hidden', 'true');

    const disc = document.createElement('span');
    disc.className = 'oth-disc is-empty';
    disc.setAttribute('aria-hidden', 'true');

    const discInner = document.createElement('span');
    discInner.className = 'oth-disc-inner';

    const faceBack = document.createElement('span');
    faceBack.className = 'oth-disc-face oth-disc-back';

    const faceFront = document.createElement('span');
    faceFront.className = 'oth-disc-face oth-disc-front';

    discInner.appendChild(faceBack);
    discInner.appendChild(faceFront);
    disc.appendChild(discInner);

    disc.addEventListener('animationend', () => {
      disc.classList.remove('is-placing');
    });
    discInner.addEventListener('animationend', () => {
      disc.classList.remove('is-flipping');
      disc.style.removeProperty('--flip-delay');
    });
    btn.addEventListener('animationend', () => {
      btn.classList.remove('is-corner-burst', 'is-place-ripple');
    });

    btn.appendChild(hintDot);
    btn.appendChild(disc);
    btn.appendChild(flipBadge);

    btn.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') setHoverIndex(i);
    });
    btn.addEventListener('focus', () => setHoverIndex(i));
    btn.addEventListener('blur', () => {
      if (hoverIndex === i) setHoverIndex(null);
    });
    btn.addEventListener('click', () => handlePlace(i));

    boardEl.appendChild(btn);
    cellButtons.push(btn);
    discEls.push(disc);
    discBackEls.push(faceBack);
    discFrontEls.push(faceFront);
    hintDotEls.push(hintDot);
    flipBadgeEls.push(flipBadge);
  }

  frameEl.appendChild(colHeader);
  frameEl.appendChild(rowHeader);
  frameEl.appendChild(boardEl);
  stageEl.appendChild(frameEl);

  rootEl.appendChild(statusBar);
  rootEl.appendChild(passBannerEl);
  rootEl.appendChild(territoryEl);
  rootEl.appendChild(stageEl);

  container.appendChild(rootEl);
}

function render(state, event, ctx) {
  if (!rootEl || !state) return;
  currentState = state;
  currentCtx = ctx;

  const board = Array.isArray(state.board) ? state.board : [];
  const nextSnap = snapshotBoard(board);
  const boardChanged = prevBoardSnapshot !== null && prevBoardSnapshot !== nextSnap;
  const mySeat = ctx?.mySeat ?? 0;
  const blackSeat = state.blackSeat === 1 ? 1 : 0;
  const myTurn = isMyTurn(state, ctx);
  const finished = state.status === 'finished';
  const showHints = state.showHints !== false;
  const counts = Array.isArray(state.counts) ? state.counts : [0, 0];
  const lastMove = state.lastMove;
  const lastFlipped = Array.isArray(state.lastFlipped) ? state.lastFlipped : [];
  const flippedSet = new Set(lastFlipped);
  const passedSeat = state.lastPassedSeat ?? event?.passedSeat ?? null;

  // Audio & toast feedback once per distinct move
  const evSig = lastMove ? `${lastMove.index}:${lastMove.seat}:${lastFlipped.join(',')}:${nextSnap}` : null;
  if (boardChanged && evSig && evSig !== prevEventSig) {
    prevEventSig = evSig;
    ctx?.audio?.drop?.();
    ctx?.haptics?.(12);

    if (lastFlipped.length > 0) {
      const cap = Math.min(lastFlipped.length, 4);
      for (let i = 0; i < cap; i += 1) {
        const tid = setTimeout(() => {
          ctx?.audio?.pop?.();
        }, 120 + i * 70);
        flipTimers.push(tid);
      }
    }
  }

  // Friendly auto-pass toast (once per pass)
  if (passedSeat !== null && !finished) {
    const passSig = `${passedSeat}:${nextSnap}`;
    if (passSig !== prevPassSig) {
      prevPassSig = passSig;
      const passedName = getPlayerLabel(ctx, passedSeat);
      const nextName = getPlayerLabel(ctx, state.turnSeat);
      const msg =
        passedSeat === mySeat
          ? `No legal moves — your turn passes to ${nextName}.`
          : `No legal moves for ${passedName} — turn passes back to ${state.turnSeat === mySeat ? 'you' : nextName}!`;
      if (boardChanged || event?.passedSeat !== undefined) {
        ctx?.toast?.(msg);
        ctx?.audio?.miss?.();
      }
    }
    passBannerEl.textContent =
      passedSeat === mySeat
        ? `No valid moves for you — ${getPlayerLabel(ctx, state.turnSeat)} plays again`
        : `${getPlayerLabel(ctx, passedSeat)} passed (no valid moves) — ${state.turnSeat === mySeat ? 'your bonus turn!' : `${getPlayerLabel(ctx, state.turnSeat)} plays again`}`;
    passBannerEl.classList.add('is-visible');
  } else {
    passBannerEl.classList.remove('is-visible');
    passBannerEl.textContent = '';
  }

  // Status bar
  hintBadgeEl.textContent = showHints ? 'Hints On' : 'No Hints';
  hintBadgeEl.classList.toggle('is-no-hints', !showHints);

  statusDotEl.className = 'oth-status-dot';
  if (finished) {
    if (state.isTie) {
      statusDotEl.classList.add('is-tie');
      statusTextEl.textContent = `It's a tie — ${counts[0]}–${counts[1]}!`;
    } else {
      const winnerSeat = state.winnerSeat;
      statusDotEl.classList.add(`seat-${winnerSeat}`, discToneClass(winnerSeat, blackSeat));
      const loserSeat = winnerSeat === 0 ? 1 : 0;
      statusTextEl.textContent =
        winnerSeat === mySeat
          ? `You win ${counts[winnerSeat]}–${counts[loserSeat]}!`
          : `${getPlayerLabel(ctx, winnerSeat)} wins ${counts[winnerSeat]}–${counts[loserSeat]}!`;
    }
  } else {
    statusDotEl.classList.add(`seat-${state.turnSeat}`, discToneClass(state.turnSeat, blackSeat));
    if (myTurn) {
      statusTextEl.textContent = `Your turn — ${state.validMoves?.length || 0} valid move${state.validMoves?.length === 1 ? '' : 's'}`;
    } else {
      statusTextEl.textContent = `${getPlayerLabel(ctx, state.turnSeat)}'s turn…`;
    }
  }

  // Territory tug-of-war progress bar
  const totalDiscs = counts[0] + counts[1];
  const pct0 = totalDiscs > 0 ? (counts[0] / totalDiscs) * 100 : 50;
  const pct1 = totalDiscs > 0 ? (counts[1] / totalDiscs) * 100 : 50;

  scoreToken0El.className = `oth-mini-disc seat-0 ${discToneClass(0, blackSeat)}`;
  scoreToken1El.className = `oth-mini-disc seat-1 ${discToneClass(1, blackSeat)}`;
  scoreName0El.textContent = getPlayerLabel(ctx, 0) + (mySeat === 0 ? ' (you)' : '');
  scoreName1El.textContent = getPlayerLabel(ctx, 1) + (mySeat === 1 ? ' (you)' : '');
  if (scoreCount0El.textContent !== String(counts[0])) {
    scoreCount0El.textContent = String(counts[0]);
    if (boardChanged) {
      scoreCount0El.classList.remove('is-score-pop');
      void scoreCount0El.offsetWidth;
      scoreCount0El.classList.add('is-score-pop');
    }
  }
  if (scoreCount1El.textContent !== String(counts[1])) {
    scoreCount1El.textContent = String(counts[1]);
    if (boardChanged) {
      scoreCount1El.classList.remove('is-score-pop');
      void scoreCount1El.offsetWidth;
      scoreCount1El.classList.add('is-score-pop');
    }
  }

  tugFill0El.style.width = `${pct0}%`;
  tugFill1El.style.width = `${pct1}%`;
  tugFill0El.classList.toggle('is-leading', counts[0] > counts[1]);
  tugFill1El.classList.toggle('is-leading', counts[1] > counts[0]);

  rootEl.classList.toggle('is-my-turn', myTurn);
  rootEl.classList.toggle('is-finished', finished);
  rootEl.classList.toggle('my-tone-dark', mySeat === blackSeat);
  rootEl.classList.toggle('my-tone-light', mySeat !== blackSeat);
  rootEl.classList.toggle('my-seat-0', mySeat === 0);
  rootEl.classList.toggle('my-seat-1', mySeat === 1);

  // Build ordered stagger map for flipped discs
  const flipOrder = new Map();
  lastFlipped.forEach((idx, pos) => flipOrder.set(idx, pos));

  // Update cells and discs
  for (let i = 0; i < CELL_COUNT; i += 1) {
    const val = board[i] ?? null;
    const disc = discEls[i];
    const faceBack = discBackEls[i];
    const faceFront = discFrontEls[i];
    const btn = cellButtons[i];

    const isLastPlaced = !finished && lastMove && lastMove.index === i && val !== null;
    const isFlipped = boardChanged && flippedSet.has(i) && val !== null;

    disc.classList.toggle('is-empty', val === null);
    disc.classList.toggle('seat-0', val === 0);
    disc.classList.toggle('seat-1', val === 1);
    disc.classList.toggle('is-dark', val !== null && val === blackSeat);
    disc.classList.toggle('is-light', val !== null && val !== blackSeat);
    disc.classList.toggle('is-last', isLastPlaced);
    btn.classList.toggle('is-last-cell', isLastPlaced);

    if (val !== null) {
      const prevVal = val === 0 ? 1 : 0;
      const newTone = discToneClass(val, blackSeat);
      const oldTone = discToneClass(prevVal, blackSeat);

      faceFront.className = `oth-disc-face oth-disc-front seat-${val} ${newTone}`;
      faceBack.className = `oth-disc-face oth-disc-back seat-${prevVal} ${oldTone}`;
    }

    if (boardChanged) {
      disc.classList.remove('is-placing', 'is-flipping');
      disc.style.removeProperty('--flip-delay');

      if (lastMove && lastMove.index === i && val !== null) {
        void disc.offsetWidth;
        disc.classList.add('is-placing');
        btn.classList.remove('is-place-ripple', 'is-corner-burst');
        void btn.offsetWidth;
        const isCorner = i === 0 || i === 7 || i === 56 || i === 63;
        btn.classList.add(isCorner ? 'is-corner-burst' : 'is-place-ripple');
      } else if (isFlipped) {
        const order = flipOrder.get(i) ?? 0;
        const delayMs = Math.min(order * 48, 340);
        disc.style.setProperty('--flip-delay', `${delayMs}ms`);
        void disc.offsetWidth;
        disc.classList.add('is-flipping');
      }
    }

    // Update hint dot tone to match current player's disc color
    const hintDot = hintDotEls[i];
    if (hintDot) {
      hintDot.className = `oth-hint-dot seat-${mySeat} ${discToneClass(mySeat, blackSeat)}`;
    }
  }

  // Clear hover if hovered cell is no longer empty
  if (hoverIndex !== null && board[hoverIndex] !== null) {
    hoverIndex = null;
  }

  prevBoardSnapshot = nextSnap;
  syncInteractiveState();
}

export default {
  mount(container, ctx, state) {
    buildDOM(container);
    clearFlipTimers();
    prevBoardSnapshot = null;
    prevEventSig = null;
    prevPassSig = null;
    hoverIndex = null;
    busy = false;
    window.addEventListener('keydown', handleKeyDown);
    render(state, null, ctx);
  },

  update(state, event, ctx) {
    render(state, event, ctx);
  },

  unmount() {
    clearFlipTimers();
    window.removeEventListener('keydown', handleKeyDown);
    rootEl = null;
    statusDotEl = null;
    statusTextEl = null;
    hintBadgeEl = null;
    passBannerEl = null;
    scoreCount0El = null;
    scoreCount1El = null;
    scoreName0El = null;
    scoreName1El = null;
    scoreToken0El = null;
    scoreToken1El = null;
    tugFill0El = null;
    tugFill1El = null;
    boardEl = null;
    cellButtons = [];
    discEls = [];
    discBackEls = [];
    discFrontEls = [];
    hintDotEls = [];
    flipBadgeEls = [];
    currentCtx = null;
    currentState = null;
    hoverIndex = null;
    busy = false;
    prevBoardSnapshot = null;
    prevEventSig = null;
    prevPassSig = null;
  },
};
