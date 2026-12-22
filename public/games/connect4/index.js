/* Connect Four — Persistent-DOM Tabletop Plugin for Iddaram
 * Gravity disc-drop bounce, ghost preview + landing slot target,
 * golden 4-in-a-row glow + SVG connecting shine, and PopOut cues.
 */

const ROWS = 6;
const COLS = 7;
const SVG_NS = 'http://www.w3.org/2000/svg';
const WIN_DIRS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

let rootEl = null;
let statusBarEl = null;
let turnBadgeEl = null;
let statusTextEl = null;
let modeBadgeEl = null;
let previewRowEl = null;
let boardWrapEl = null;
let boardEl = null;
let winOverlayEl = null;
let popRowEl = null;

let previewCells = [];
let slotButtons = [];
let discEls = [];
let popButtons = [];

let currentCtx = null;
let currentState = null;
let hoverCol = null;
let hoverPopCol = null;
let busy = false;
let prevBoard = null;
let lastSoundEventSig = null;
let renderedWinSig = '';

function isMyTurn(state, ctx) {
  return Boolean(state && state.status === 'playing' && state.turnSeat === (ctx?.mySeat ?? 0));
}

function isColumnFull(board, col) {
  return !board || board[0]?.[col] !== null;
}

function findLowestEmptyRow(board, col) {
  if (!board) return -1;
  for (let r = ROWS - 1; r >= 0; r -= 1) {
    if (board[r]?.[col] === null) return r;
  }
  return -1;
}

function cloneBoard(board) {
  if (!Array.isArray(board)) return null;
  return board.map((row) => (Array.isArray(row) ? row.slice() : Array(COLS).fill(null)));
}

function countDiscs(board) {
  if (!Array.isArray(board)) return 0;
  let total = 0;
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      if (board[r]?.[c] !== null && board[r]?.[c] !== undefined) total += 1;
    }
  }
  return total;
}

function boardsDiffer(a, b) {
  if (!a || !b) return false;
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      if ((a[r]?.[c] ?? null) !== (b[r]?.[c] ?? null)) return true;
    }
  }
  return false;
}

function columnChanged(a, b, col) {
  if (!a || !b) return false;
  for (let r = 0; r < ROWS; r += 1) {
    if ((a[r]?.[col] ?? null) !== (b[r]?.[col] ?? null)) return true;
  }
  return false;
}

function snapshotBoard(board) {
  if (!Array.isArray(board)) return '';
  return board.map((row) => row.map((v) => (v === null ? '.' : String(v))).join('')).join('/');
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

function getPlayerLabel(ctx, seat) {
  const p = Array.isArray(ctx?.players) ? ctx.players.find((x) => x.seat === seat) : null;
  return p?.name || `Player ${seat + 1}`;
}

/**
 * Extracts clean straight winning segments (>= 4 in a row) from winCells
 * so the SVG connecting shine draws crisp beams even on double-4 intersections.
 */
function extractWinSegments(winCells, board) {
  if (!Array.isArray(winCells) || winCells.length < 4 || !board) return [];
  const winSet = getWinSet(winCells);
  const segments = [];

  for (const [r, c] of winCells) {
    const seat = board[r]?.[c];
    if (seat === null || seat === undefined) continue;

    for (const [dr, dc] of WIN_DIRS) {
      // Only start a maximal segment if the previous cell in this direction is not part of this winning line
      const pr = r - dr;
      const pc = c - dc;
      if (winSet.has(`${pr},${pc}`) && board[pr]?.[pc] === seat) continue;

      let endR = r;
      let endC = c;
      let len = 1;
      while (true) {
        const nr = endR + dr;
        const nc = endC + dc;
        if (!winSet.has(`${nr},${nc}`) || board[nr]?.[nc] !== seat) break;
        endR = nr;
        endC = nc;
        len += 1;
      }

      if (len >= 4) {
        segments.push({ r1: r, c1: c, r2: endR, c2: endC });
      }
    }
  }

  return segments;
}

function renderWinOverlay(winCells, board) {
  if (!winOverlayEl) return;
  const sig = Array.isArray(winCells) && winCells.length
    ? winCells.map(([r, c]) => `${r},${c}`).sort().join('|')
    : '';

  if (sig === renderedWinSig) return;
  renderedWinSig = sig;
  winOverlayEl.innerHTML = '';

  if (!sig) return;

  const segments = extractWinSegments(winCells, board);
  const gapRatio = 0.14;
  const totalCols = COLS + (COLS - 1) * gapRatio;
  const totalRows = ROWS + (ROWS - 1) * gapRatio;
  const centerX = (col) => ((col * (1 + gapRatio) + 0.5) / totalCols) * 700;
  const centerY = (row) => ((row * (1 + gapRatio) + 0.5) / totalRows) * 600;

  for (const seg of segments) {
    // Map cell centers accurately into the 700x600 viewBox accounting for grid gaps
    const x1 = centerX(seg.c1);
    const y1 = centerY(seg.r1);
    const x2 = centerX(seg.c2);
    const y2 = centerY(seg.r2);
    const length = Math.hypot(x2 - x1, y2 - y1);

    const glowLine = document.createElementNS(SVG_NS, 'line');
    glowLine.setAttribute('class', 'c4-win-beam-glow');
    glowLine.setAttribute('x1', x1.toFixed(1));
    glowLine.setAttribute('y1', y1.toFixed(1));
    glowLine.setAttribute('x2', x2.toFixed(1));
    glowLine.setAttribute('y2', y2.toFixed(1));
    glowLine.style.setProperty('--beam-len', length.toFixed(1));

    const coreLine = document.createElementNS(SVG_NS, 'line');
    coreLine.setAttribute('class', 'c4-win-beam-core');
    coreLine.setAttribute('x1', x1.toFixed(1));
    coreLine.setAttribute('y1', y1.toFixed(1));
    coreLine.setAttribute('x2', x2.toFixed(1));
    coreLine.setAttribute('y2', y2.toFixed(1));
    coreLine.style.setProperty('--beam-len', length.toFixed(1));

    winOverlayEl.appendChild(glowLine);
    winOverlayEl.appendChild(coreLine);
  }
}

function setHoverCol(col) {
  if (hoverCol === col) return;
  hoverCol = col;
  syncHighlights();
}

function setHoverPopCol(col) {
  if (hoverPopCol === col) return;
  hoverPopCol = col;
  syncHighlights();
}

function syncHighlights() {
  if (!currentState) return;
  const myTurn = isMyTurn(currentState, currentCtx);
  const mySeat = currentCtx?.mySeat ?? 0;
  const board = currentState.board;
  const isPopout = currentState.mode === 'popout';

  for (let c = 0; c < COLS; c += 1) {
    const landingRow = findLowestEmptyRow(board, c);
    const canDrop = myTurn && !busy && landingRow !== -1;
    const active = canDrop && hoverCol === c;

    const previewCell = previewCells[c];
    if (previewCell) {
      previewCell.classList.toggle('is-active', active);
      previewCell.classList.toggle('seat-0', mySeat === 0);
      previewCell.classList.toggle('seat-1', mySeat === 1);
      previewCell.setAttribute('aria-hidden', active ? 'false' : 'true');
    }

    const canPopCol = isPopout && myTurn && !busy && board?.[ROWS - 1]?.[c] === mySeat;

    for (let r = 0; r < ROWS; r += 1) {
      const btn = slotButtons[r]?.[c];
      const disc = discEls[r]?.[c];
      if (!btn || !disc) continue;

      const isTarget = active && r === landingRow;
      btn.classList.toggle('is-col-hover', active);
      btn.classList.toggle('is-target-slot', isTarget);
      btn.classList.toggle('target-seat-0', isTarget && mySeat === 0);
      btn.classList.toggle('target-seat-1', isTarget && mySeat === 1);
      btn.disabled = !canDrop;

      const isBottomPop = r === ROWS - 1 && canPopCol;
      disc.classList.toggle('is-poppable', isBottomPop);
      disc.classList.toggle('is-pop-target', isBottomPop && hoverPopCol === c);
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
  if (currentState.board?.[ROWS - 1]?.[col] !== (currentCtx.mySeat ?? 0)) return;

  busy = true;
  hoverPopCol = null;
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
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT' || e.target.isContentEditable)) {
    return;
  }
  if (!isMyTurn(currentState, currentCtx) || busy) return;

  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    const col = hoverCol === null ? 3 : hoverCol;
    for (let i = 1; i <= COLS; i += 1) {
      const next = (col - i + COLS) % COLS;
      if (!isColumnFull(currentState.board, next)) {
        setHoverCol(next);
        return;
      }
    }
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    const col = hoverCol === null ? 3 : hoverCol;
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

  turnBadgeEl = document.createElement('span');
  turnBadgeEl.className = 'c4-turn-badge';

  statusTextEl = document.createElement('span');
  statusTextEl.className = 'c4-status-text';

  statusLeft.appendChild(turnBadgeEl);
  statusLeft.appendChild(statusTextEl);

  modeBadgeEl = document.createElement('span');
  modeBadgeEl.className = 'c4-mode-badge';

  statusBarEl.appendChild(statusLeft);
  statusBarEl.appendChild(modeBadgeEl);

  // Stage container (keeps preview, wooden board, and pop buttons aligned)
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

  // Sculpted cozy wooden board frame
  const frameEl = document.createElement('div');
  frameEl.className = 'c4-frame';

  boardWrapEl = document.createElement('div');
  boardWrapEl.className = 'c4-board-wrap';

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
      disc.addEventListener('animationend', (e) => {
        if (e.animationName === 'c4-drop-bounce') {
          disc.classList.remove('is-dropping');
        } else if (e.animationName === 'c4-shift-down') {
          disc.classList.remove('is-shifting');
        }
      });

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

  // SVG connecting shine overlay for winning 4-in-a-row
  winOverlayEl = document.createElementNS(SVG_NS, 'svg');
  winOverlayEl.setAttribute('class', 'c4-win-overlay');
  winOverlayEl.setAttribute('viewBox', '0 0 700 600');
  winOverlayEl.setAttribute('preserveAspectRatio', 'none');
  winOverlayEl.setAttribute('aria-hidden', 'true');

  boardWrapEl.appendChild(boardEl);
  boardWrapEl.appendChild(winOverlayEl);
  frameEl.appendChild(boardWrapEl);

  // Tabletop wooden feet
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
    btn.innerHTML = '<span class="c4-pop-icon" aria-hidden="true">↓</span><span class="c4-pop-label">Pop</span>';
    btn.setAttribute('aria-label', `Pop your bottom disc from column ${c + 1}`);
    btn.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') setHoverPopCol(c);
    });
    btn.addEventListener('pointerleave', () => {
      if (hoverPopCol === c) setHoverPopCol(null);
    });
    btn.addEventListener('focus', () => setHoverPopCol(c));
    btn.addEventListener('blur', () => {
      if (hoverPopCol === c) setHoverPopCol(null);
    });
    btn.addEventListener('click', () => handlePop(c));
    popRowEl.appendChild(btn);
    popButtons.push(btn);
  }

  // Disc color legend
  const legendEl = document.createElement('div');
  legendEl.className = 'c4-legend';
  legendEl.innerHTML = `
    <span class="c4-legend-item" data-seat-wrap="0"><span class="c4-legend-dot seat-0"></span><span class="c4-legend-name" data-seat="0"></span></span>
    <span class="c4-legend-sep">vs</span>
    <span class="c4-legend-item" data-seat-wrap="1"><span class="c4-legend-dot seat-1"></span><span class="c4-legend-name" data-seat="1"></span></span>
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
  const boardChanged = prevBoard !== null && boardsDiffer(prevBoard, board);
  const prevCount = countDiscs(prevBoard);
  const nextCount = countDiscs(board);
  const isReset = prevBoard !== null && nextCount === 0 && prevCount > 0;
  const lastMove = state.lastMove;
  const mySeat = ctx?.mySeat ?? 0;
  const myTurn = isMyTurn(state, ctx);
  const isPopout = state.mode === 'popout';
  const finished = state.status === 'finished';
  const winSet = getWinSet(state.winCells);

  // Trigger audio & haptics once per move event
  if (event && (event.type === 'drop' || event.type === 'pop')) {
    const evSig = `${event.type}:${event.row ?? ''}:${event.col}:${event.seat}:${snapshotBoard(board)}`;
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

  // Seat class for semantic --me / --partner tokens
  rootEl.classList.toggle('c4-me-1', mySeat === 1);
  rootEl.classList.toggle('is-my-turn', myTurn);
  rootEl.classList.toggle('is-finished', finished);

  // Update status bar
  statusBarEl.classList.toggle('is-my-turn', !finished && myTurn);
  statusBarEl.classList.toggle('is-partner-turn', !finished && !myTurn);
  statusBarEl.classList.toggle('is-finished', finished);
  statusBarEl.classList.toggle('is-win', finished && !state.isTie && state.winnerSeat === mySeat);

  modeBadgeEl.textContent = isPopout ? 'PopOut Twist' : 'Classic';
  modeBadgeEl.classList.toggle('is-popout', isPopout);

  turnBadgeEl.className = 'c4-turn-badge';
  if (finished) {
    if (state.isTie) {
      turnBadgeEl.classList.add('is-tie');
      turnBadgeEl.textContent = 'Tie';
      statusTextEl.textContent = 'Full board — nobody connected four!';
    } else {
      const winnerSeat = state.winnerSeat;
      turnBadgeEl.classList.add(`seat-${winnerSeat}`);
      turnBadgeEl.textContent = winnerSeat === mySeat ? 'You Win' : 'Winner';
      statusTextEl.textContent =
        winnerSeat === mySeat
          ? 'You connected four!'
          : `${getPlayerLabel(ctx, winnerSeat)} connected four!`;
    }
  } else {
    turnBadgeEl.classList.add(`seat-${state.turnSeat}`);
    if (myTurn) {
      turnBadgeEl.textContent = 'Your Turn';
      statusTextEl.textContent = isPopout
        ? 'Drop a disc or pop yours below'
        : 'Pick a column to drop';
    } else {
      turnBadgeEl.textContent = `${getPlayerLabel(ctx, state.turnSeat)}`;
      statusTextEl.textContent = 'Waiting for move…';
    }
  }

  // Update legend names & active turn indicator
  const p0NameEl = rootEl.querySelector('.c4-legend-name[data-seat="0"]');
  const p1NameEl = rootEl.querySelector('.c4-legend-name[data-seat="1"]');
  const p0Wrap = rootEl.querySelector('[data-seat-wrap="0"]');
  const p1Wrap = rootEl.querySelector('[data-seat-wrap="1"]');
  if (p0NameEl) p0NameEl.textContent = getPlayerLabel(ctx, 0) + (mySeat === 0 ? ' (you)' : '');
  if (p1NameEl) p1NameEl.textContent = getPlayerLabel(ctx, 1) + (mySeat === 1 ? ' (you)' : '');
  p0Wrap?.classList.toggle('is-active', !finished && state.turnSeat === 0);
  p1Wrap?.classList.toggle('is-active', !finished && state.turnSeat === 1);

  // Detect whether this change is a genuine forward drop or pop (not an undo or unrelated update)
  const isNewDrop =
    boardChanged &&
    lastMove?.type === 'drop' &&
    lastMove.row >= 0 &&
    lastMove.row < ROWS &&
    lastMove.col >= 0 &&
    lastMove.col < COLS &&
    board[lastMove.row]?.[lastMove.col] !== null &&
    prevBoard[lastMove.row]?.[lastMove.col] === null;

  const isNewPop =
    boardChanged &&
    lastMove?.type === 'pop' &&
    lastMove.col >= 0 &&
    lastMove.col < COLS &&
    nextCount < prevCount &&
    columnChanged(prevBoard, board, lastMove.col);

  // Update persistent board cells in-place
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

      if (isReset || val === null) {
        disc.classList.remove('is-dropping', 'is-shifting');
      } else if (isNewDrop && lastMove.row === r && lastMove.col === c) {
        const dropRows = r + 1;
        disc.style.setProperty('--drop-rows', String(dropRows));
        disc.classList.remove('is-dropping', 'is-shifting');
        void disc.offsetWidth;
        disc.classList.add('is-dropping');
      } else if (isNewPop && lastMove.col === c) {
        disc.classList.remove('is-dropping', 'is-shifting');
        void disc.offsetWidth;
        disc.classList.add('is-shifting');
      }
    }
  }

  // Render SVG connecting shine beam on win
  renderWinOverlay(finished ? state.winCells : null, board);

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

  // Clear hover if hovered column became full or game ended
  if (finished || (hoverCol !== null && isColumnFull(board, hoverCol))) {
    hoverCol = null;
  }
  if (!isPopout || finished || !myTurn) {
    hoverPopCol = null;
  }

  prevBoard = cloneBoard(board);
  syncHighlights();
}

export default {
  mount(container, ctx, state) {
    buildDOM(container);
    prevBoard = null;
    lastSoundEventSig = null;
    renderedWinSig = '';
    hoverCol = null;
    hoverPopCol = null;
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
    turnBadgeEl = null;
    statusTextEl = null;
    modeBadgeEl = null;
    previewRowEl = null;
    boardWrapEl = null;
    boardEl = null;
    winOverlayEl = null;
    popRowEl = null;
    previewCells = [];
    slotButtons = [];
    discEls = [];
    popButtons = [];
    currentCtx = null;
    currentState = null;
    hoverCol = null;
    hoverPopCol = null;
    busy = false;
    prevBoard = null;
    lastSoundEventSig = null;
    renderedWinSig = '';
  },
};
