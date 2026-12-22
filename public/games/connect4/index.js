const ROWS = 6;
const COLS = 7;

let rootEl = null;
let statusBarEl = null;
let modeBadgeEl = null;
let statusTextEl = null;
let statusDotEl = null;
let previewRowEl = null;
let boardEl = null;
let popRowEl = null;

let previewCells = [];
let slotButtons = [];
let discEls = [];
let popButtons = [];

let currentCtx = null;
let currentState = null;
let hoverCol = null;
let busy = false;
let prevBoardSnapshot = null;
let lastSoundEventSig = null;

function isMyTurn(state, ctx) {
  return Boolean(state && state.status === 'playing' && state.turnSeat === (ctx?.mySeat ?? 0));
}

function isColumnFull(board, col) {
  return !board || board[0][col] !== null;
}

function getWinSet(winCells) {
  const set = new Set();
  if (Array.isArray(winCells)) {
    for (const pair of winCells) {
      if (Array.isArray(pair) && pair.length === 2) {
        set.add(`${pair[0]},${pair[1]}`);
      }
    }
  }
  return set;
}

function snapshotBoard(board) {
  if (!Array.isArray(board)) return '';
  return board.map((row) => row.map((v) => (v === null ? '.' : String(v))).join('')).join('/');
}

function getPlayerLabel(ctx, seat) {
  const p = Array.isArray(ctx?.players) ? ctx.players.find((x) => x.seat === seat) : null;
  return p?.name || `Player ${seat + 1}`;
}

function setHoverCol(col) {
  hoverCol = col;
  syncHighlights();
}

function syncHighlights() {
  const myTurn = isMyTurn(currentState, currentCtx);
  const mySeat = currentCtx?.mySeat ?? 0;
  const board = currentState?.board;

  for (let c = 0; c < COLS; c += 1) {
    const canDrop = myTurn && !busy && !isColumnFull(board, c);
    const active = canDrop && hoverCol === c;

    const previewCell = previewCells[c];
    if (previewCell) {
      previewCell.classList.toggle('is-active', active);
      previewCell.classList.toggle('seat-0', mySeat === 0);
      previewCell.classList.toggle('seat-1', mySeat === 1);
      previewCell.setAttribute('aria-hidden', active ? 'false' : 'true');
    }

    for (let r = 0; r < ROWS; r += 1) {
      const btn = slotButtons[r]?.[c];
      if (!btn) continue;
      btn.classList.toggle('is-col-hover', active);
      btn.disabled = !canDrop;
    }
  }
}

async function handleDrop(col) {
  if (!currentCtx || !currentState || busy) return;
  if (!isMyTurn(currentState, currentCtx)) return;
  if (isColumnFull(currentState.board, col)) return;

  busy = true;
  syncHighlights();
  try {
    await currentCtx.sendAction('drop', { col });
  } finally {
    busy = false;
    syncHighlights();
  }
}

async function handlePop(col) {
  if (!currentCtx || !currentState || busy) return;
  if (currentState.mode !== 'popout') return;
  if (!isMyTurn(currentState, currentCtx)) return;
  if (currentState.board[ROWS - 1][col] !== (currentCtx.mySeat ?? 0)) return;

  busy = true;
  syncHighlights();
  try {
    await currentCtx.sendAction('pop', { col });
  } finally {
    busy = false;
    syncHighlights();
  }
}

function handleKeyDown(e) {
  if (!rootEl || !currentState || !currentCtx) return;
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (!isMyTurn(currentState, currentCtx) || busy) return;

  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    let col = hoverCol === null ? 3 : hoverCol;
    for (let i = 1; i <= COLS; i += 1) {
      const next = (col - i + COLS) % COLS;
      if (!isColumnFull(currentState.board, next)) {
        setHoverCol(next);
        return;
      }
    }
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    let col = hoverCol === null ? 3 : hoverCol;
    for (let i = 1; i <= COLS; i += 1) {
      const next = (col + i) % COLS;
      if (!isColumnFull(currentState.board, next)) {
        setHoverCol(next);
        return;
      }
    }
  } else if (e.key === 'Enter' || e.key === ' ') {
    if (hoverCol !== null && !isColumnFull(currentState.board, hoverCol)) {
      e.preventDefault();
      handleDrop(hoverCol);
    }
  } else if (e.key >= '1' && e.key <= '7') {
    const col = Number(e.key) - 1;
    if (!isColumnFull(currentState.board, col)) {
      setHoverCol(col);
      handleDrop(col);
    }
  }
}

function buildDOM(container) {
  container.innerHTML = '';

  rootEl = document.createElement('div');
  rootEl.className = 'c4-wrap';

  // Status bar
  statusBarEl = document.createElement('div');
  statusBarEl.className = 'c4-status-bar';

  const statusLeft = document.createElement('div');
  statusLeft.className = 'c4-status-left';

  statusDotEl = document.createElement('span');
  statusDotEl.className = 'c4-status-dot';

  statusTextEl = document.createElement('span');
  statusTextEl.className = 'c4-status-text';

  statusLeft.appendChild(statusDotEl);
  statusLeft.appendChild(statusTextEl);

  modeBadgeEl = document.createElement('span');
  modeBadgeEl.className = 'c4-mode-badge';

  statusBarEl.appendChild(statusLeft);
  statusBarEl.appendChild(modeBadgeEl);

  // Stage container (keeps preview, board, and pop buttons perfectly aligned)
  const stageEl = document.createElement('div');
  stageEl.className = 'c4-stage';

  // Preview lane above board
  previewRowEl = document.createElement('div');
  previewRowEl.className = 'c4-preview-row';
  previewCells = [];

  for (let c = 0; c < COLS; c += 1) {
    const cell = document.createElement('div');
    cell.className = 'c4-preview-cell';
    cell.setAttribute('aria-hidden', 'true');

    const ghost = document.createElement('div');
    ghost.className = 'c4-ghost-disc';

    const chevron = document.createElement('span');
    chevron.className = 'c4-preview-arrow';
    chevron.textContent = '▾';

    cell.appendChild(ghost);
    cell.appendChild(chevron);
    cell.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') setHoverCol(c);
    });
    cell.addEventListener('click', () => handleDrop(c));
    previewRowEl.appendChild(cell);
    previewCells.push(cell);
  }

  // Board frame
  const frameEl = document.createElement('div');
  frameEl.className = 'c4-frame';

  boardEl = document.createElement('div');
  boardEl.className = 'c4-board';
  boardEl.setAttribute('role', 'grid');
  boardEl.setAttribute('aria-label', 'Connect Four board');

  boardEl.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') setHoverCol(null);
  });

  slotButtons = [];
  discEls = [];

  for (let r = 0; r < ROWS; r += 1) {
    const rowBtns = [];
    const rowDiscs = [];
    for (let c = 0; c < COLS; c += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'c4-slot';
      btn.dataset.row = String(r);
      btn.dataset.col = String(c);
      btn.setAttribute('aria-label', `Column ${c + 1}, row ${ROWS - r}`);

      const disc = document.createElement('span');
      disc.className = 'c4-disc is-empty';

      btn.appendChild(disc);

      btn.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse') setHoverCol(c);
      });
      btn.addEventListener('focus', () => setHoverCol(c));
      btn.addEventListener('click', () => handleDrop(c));

      boardEl.appendChild(btn);
      rowBtns.push(btn);
      rowDiscs.push(disc);
    }
    slotButtons.push(rowBtns);
    discEls.push(rowDiscs);
  }

  frameEl.appendChild(boardEl);

  // Subtle legs for authentic tabletop feel
  const feetEl = document.createElement('div');
  feetEl.className = 'c4-feet';
  feetEl.innerHTML = '<span class="c4-foot"></span><span class="c4-foot"></span>';

  // PopOut action row below the board
  popRowEl = document.createElement('div');
  popRowEl.className = 'c4-pop-row';
  popButtons = [];

  for (let c = 0; c < COLS; c += 1) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'c4-pop-btn';
    btn.dataset.col = String(c);
    btn.innerHTML = '<span class="c4-pop-icon" aria-hidden="true">↓</span><span>Pop</span>';
    btn.setAttribute('aria-label', `Pop your bottom disc from column ${c + 1}`);
    btn.addEventListener('click', () => handlePop(c));
    popRowEl.appendChild(btn);
    popButtons.push(btn);
  }

  // Disc color legend
  const legendEl = document.createElement('div');
  legendEl.className = 'c4-legend';
  legendEl.innerHTML = `
    <span class="c4-legend-item"><span class="c4-legend-dot seat-0"></span><span class="c4-legend-name" data-seat="0"></span></span>
    <span class="c4-legend-sep">vs</span>
    <span class="c4-legend-item"><span class="c4-legend-dot seat-1"></span><span class="c4-legend-name" data-seat="1"></span></span>
  `;

  stageEl.appendChild(previewRowEl);
  stageEl.appendChild(frameEl);
  stageEl.appendChild(feetEl);
  stageEl.appendChild(popRowEl);

  rootEl.appendChild(statusBarEl);
  rootEl.appendChild(stageEl);
  rootEl.appendChild(legendEl);

  container.appendChild(rootEl);
}

function render(state, event, ctx) {
  if (!rootEl || !state) return;
  currentState = state;
  currentCtx = ctx;

  const board = state.board || [];
  const nextSnap = snapshotBoard(board);
  const boardChanged = prevBoardSnapshot !== null && prevBoardSnapshot !== nextSnap;
  const lastMove = state.lastMove;
  const mySeat = ctx?.mySeat ?? 0;
  const myTurn = isMyTurn(state, ctx);
  const isPopout = state.mode === 'popout';
  const finished = state.status === 'finished';
  const winSet = getWinSet(state.winCells);

  // Trigger audio feedback once per move event
  if (event && (event.type === 'drop' || event.type === 'pop')) {
    const evSig = `${event.type}:${event.row ?? ''}:${event.col}:${event.seat}:${nextSnap}`;
    if (evSig !== lastSoundEventSig) {
      lastSoundEventSig = evSig;
      if (event.type === 'drop') {
        ctx?.audio?.drop?.();
        ctx?.haptics?.(12);
      } else if (event.type === 'pop') {
        ctx?.audio?.pop?.();
        ctx?.haptics?.(16);
      }
    }
  }

  // Update status bar
  modeBadgeEl.textContent = isPopout ? 'PopOut Twist' : 'Classic';
  modeBadgeEl.classList.toggle('is-popout', isPopout);

  statusDotEl.className = 'c4-status-dot';
  if (finished) {
    if (state.isTie) {
      statusDotEl.classList.add('is-tie');
      statusTextEl.textContent = "It's a tie — full board!";
    } else {
      const winnerSeat = state.winnerSeat;
      statusDotEl.classList.add(`seat-${winnerSeat}`);
      statusTextEl.textContent =
        winnerSeat === mySeat
          ? 'You connected four!'
          : `${getPlayerLabel(ctx, winnerSeat)} connected four!`;
    }
  } else {
    statusDotEl.classList.add(`seat-${state.turnSeat}`);
    if (myTurn) {
      statusTextEl.textContent = isPopout
        ? 'Your turn — drop a disc or pop yours below'
        : 'Your turn — pick a column to drop';
    } else {
      statusTextEl.textContent = `${getPlayerLabel(ctx, state.turnSeat)}'s turn…`;
    }
  }

  rootEl.classList.toggle('is-my-turn', myTurn);
  rootEl.classList.toggle('is-finished', finished);

  // Update legend names
  const p0NameEl = rootEl.querySelector('.c4-legend-name[data-seat="0"]');
  const p1NameEl = rootEl.querySelector('.c4-legend-name[data-seat="1"]');
  if (p0NameEl) p0NameEl.textContent = getPlayerLabel(ctx, 0) + (mySeat === 0 ? ' (you)' : '');
  if (p1NameEl) p1NameEl.textContent = getPlayerLabel(ctx, 1) + (mySeat === 1 ? ' (you)' : '');

  // Update board cells
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      const val = board[r]?.[c] ?? null;
      const disc = discEls[r][c];
      const slot = slotButtons[r][c];
      const isWin = winSet.has(`${r},${c}`);
      const isLastDrop =
        !finished && lastMove?.type === 'drop' && lastMove.row === r && lastMove.col === c && val !== null;

      disc.classList.toggle('is-empty', val === null);
      disc.classList.toggle('seat-0', val === 0);
      disc.classList.toggle('seat-1', val === 1);
      disc.classList.toggle('is-winner', isWin);
      disc.classList.toggle('is-dimmed', finished && winSet.size > 0 && !isWin && val !== null);
      disc.classList.toggle('is-last', isLastDrop);

      slot.classList.toggle('is-winner-slot', isWin);

      // Animate newly dropped or shifted discs only when board actually changed
      if (boardChanged) {
        if (lastMove?.type === 'drop' && lastMove.row === r && lastMove.col === c && val !== null) {
          disc.style.setProperty('--drop-rows', String(r + 1));
          disc.classList.remove('is-dropping', 'is-shifting');
          // Force reflow so rapid consecutive drops restart smoothly
          void disc.offsetWidth;
          disc.classList.add('is-dropping');
        } else if (lastMove?.type === 'pop' && lastMove.col === c && val !== null) {
          disc.classList.remove('is-dropping', 'is-shifting');
          void disc.offsetWidth;
          disc.classList.add('is-shifting');
        } else {
          disc.classList.remove('is-dropping', 'is-shifting');
        }
      }
    }
  }

  // Update PopOut button row
  popRowEl.classList.toggle('is-visible', isPopout);
  for (let c = 0; c < COLS; c += 1) {
    const btn = popButtons[c];
    const bottomVal = board[ROWS - 1]?.[c] ?? null;
    const canPop = isPopout && myTurn && !busy && bottomVal === mySeat;
    btn.disabled = !canPop;
    btn.classList.toggle('is-available', canPop);
    btn.classList.toggle('seat-0', canPop && mySeat === 0);
    btn.classList.toggle('seat-1', canPop && mySeat === 1);
  }

  // Clear hover if hovered column became full
  if (hoverCol !== null && isColumnFull(board, hoverCol)) {
    hoverCol = null;
  }

  prevBoardSnapshot = nextSnap;
  syncHighlights();
}

export default {
  mount(container, ctx, state) {
    buildDOM(container);
    prevBoardSnapshot = null;
    lastSoundEventSig = null;
    hoverCol = null;
    busy = false;
    window.addEventListener('keydown', handleKeyDown);
    render(state, null, ctx);
  },

  update(state, event, ctx) {
    render(state, event, ctx);
  },

  unmount() {
    window.removeEventListener('keydown', handleKeyDown);
    rootEl = null;
    statusBarEl = null;
    modeBadgeEl = null;
    statusTextEl = null;
    statusDotEl = null;
    previewRowEl = null;
    boardEl = null;
    popRowEl = null;
    previewCells = [];
    slotButtons = [];
    discEls = [];
    popButtons = [];
    currentCtx = null;
    currentState = null;
    hoverCol = null;
    busy = false;
    prevBoardSnapshot = null;
    lastSoundEventSig = null;
  },
};
