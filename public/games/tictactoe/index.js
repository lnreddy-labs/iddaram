function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function markForSeat(seat, starterSeat) {
  return seat === starterSeat ? 'X' : 'O';
}

function createMarkSvg(mark, { animate = false, className = '' } = {}) {
  const cls = ['ttt-mark', `is-${mark.toLowerCase()}`, animate ? 'is-animate' : '', className]
    .filter(Boolean)
    .join(' ');
  if (mark === 'X') {
    return `
      <svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true">
        <line class="ttt-stroke ttt-x-1" x1="22" y1="22" x2="78" y2="78" />
        <line class="ttt-stroke ttt-x-2" x1="78" y1="22" x2="22" y2="78" />
      </svg>
    `;
  }
  return `
    <svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true">
      <circle class="ttt-stroke ttt-o-ring" cx="50" cy="50" r="30" />
    </svg>
  `;
}

function lineCoords(line) {
  const start = line[0];
  const end = line[2];
  const x1 = ((start % 3) + 0.5) * (100 / 3);
  const y1 = (Math.floor(start / 3) + 0.5) * (100 / 3);
  const x2 = ((end % 3) + 0.5) * (100 / 3);
  const y2 = (Math.floor(end / 3) + 0.5) * (100 / 3);
  return { x1, y1, x2, y2 };
}

function createWinLineSvg(line, winnerSeat, { animate = false, macro = false } = {}) {
  if (!Array.isArray(line) || line.length !== 3) return '';
  const { x1, y1, x2, y2 } = lineCoords(line);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const pad = macro ? 4.5 : 6;
  const ux = dx / len;
  const uy = dy / len;
  const px1 = (x1 - ux * pad).toFixed(2);
  const py1 = (y1 - uy * pad).toFixed(2);
  const px2 = (x2 + ux * pad).toFixed(2);
  const py2 = (y2 + uy * pad).toFixed(2);
  const cls = [
    'ttt-win-line',
    macro ? 'is-macro' : '',
    winnerSeat === 0 ? 'p0' : 'p1',
    animate ? 'is-animate' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return `
    <svg class="${cls}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <line class="ttt-win-glow" x1="${px1}" y1="${py1}" x2="${px2}" y2="${py2}" />
      <line class="ttt-win-core" x1="${px1}" y1="${py1}" x2="${px2}" y2="${py2}" />
    </svg>
  `;
}

function countMacroWins(macroBoard) {
  let w0 = 0;
  let w1 = 0;
  for (const v of macroBoard || []) {
    if (v === 0) w0 += 1;
    else if (v === 1) w1 += 1;
  }
  return [w0, w1];
}

let rootEl = null;
let currentCtx = null;
let currentState = null;
let pendingClickLock = false;
let lastAnimatedMoveKey = null;
let lastAnimatedSubWinKey = null;
let lastAnimatedWinLineKey = null;

// Persistent DOM references
let builtMode = null;
let dom = null;

function getPlayer(players, seat) {
  if (Array.isArray(players)) {
    return players.find((p) => p && p.seat === seat) || players[seat] || { seat, name: `Player ${seat + 1}`, avatar: seat === 0 ? '🦊' : '🐰' };
  }
  return { seat, name: `Player ${seat + 1}`, avatar: seat === 0 ? '🦊' : '🐰' };
}

function moveKey(state) {
  const lm = state?.lastMove;
  if (!lm) return null;
  return state.mode === 'ultimate' ? `u:${lm.board}:${lm.cell}:${lm.seat}` : `c:${lm.cell}:${lm.seat}`;
}

function buildShell(mode) {
  builtMode = mode;
  const isUltimate = mode === 'ultimate';

  rootEl.innerHTML = `
    <div class="ttt-shell ${isUltimate ? 'mode-ultimate' : 'mode-classic'}">
      <div class="ttt-hud">
        <div class="ttt-legend">
          <div class="ttt-pill p0" data-role="pill-0">
            <span class="ttt-pill-mark" data-role="mark-0">X</span>
            <span class="ttt-pill-avatar" data-role="avatar-0"></span>
            <span class="ttt-pill-name" data-role="name-0"></span>
            ${isUltimate ? '<span class="ttt-pill-count" data-role="count-0">0</span>' : ''}
          </div>
          <span class="ttt-mode-chip">${isUltimate ? 'Ultimate 9×9' : 'Classic 3×3'}</span>
          <div class="ttt-pill p1" data-role="pill-1">
            ${isUltimate ? '<span class="ttt-pill-count" data-role="count-1">0</span>' : ''}
            <span class="ttt-pill-name" data-role="name-1"></span>
            <span class="ttt-pill-avatar" data-role="avatar-1"></span>
            <span class="ttt-pill-mark" data-role="mark-1">O</span>
          </div>
        </div>
        <div class="ttt-status-banner" data-role="status" role="status" aria-live="polite"></div>
      </div>
      <div class="ttt-board-wrap ${isUltimate ? 'is-ultimate' : 'is-classic'}">
        <div class="${isUltimate ? 'ttt-ultimate-board' : 'ttt-classic-board'}" data-role="board"></div>
        ${isUltimate ? '<div class="ttt-ult-hint" data-role="ult-hint"></div>' : ''}
      </div>
    </div>
  `;

  const boardEl = rootEl.querySelector('[data-role="board"]');
  const winHost = document.createElement('div');
  winHost.className = 'ttt-win-host';

  if (!isUltimate) {
    const cells = [];
    for (let idx = 0; idx < 9; idx += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ttt-cell';
      btn.dataset.cell = String(idx);

      const markSlot = document.createElement('span');
      markSlot.className = 'ttt-mark-slot';
      const ghost = document.createElement('span');
      ghost.className = 'ttt-ghost';
      ghost.setAttribute('aria-hidden', 'true');
      const lastDot = document.createElement('span');
      lastDot.className = 'ttt-last-dot is-hidden';
      lastDot.setAttribute('aria-hidden', 'true');

      btn.appendChild(markSlot);
      btn.appendChild(ghost);
      btn.appendChild(lastDot);
      boardEl.appendChild(btn);
      cells.push({ btn, markSlot, ghost, lastDot, renderedKey: null });
    }
    boardEl.appendChild(winHost);

    dom = {
      isUltimate: false,
      pill0: rootEl.querySelector('[data-role="pill-0"]'),
      pill1: rootEl.querySelector('[data-role="pill-1"]'),
      mark0: rootEl.querySelector('[data-role="mark-0"]'),
      mark1: rootEl.querySelector('[data-role="mark-1"]'),
      avatar0: rootEl.querySelector('[data-role="avatar-0"]'),
      avatar1: rootEl.querySelector('[data-role="avatar-1"]'),
      name0: rootEl.querySelector('[data-role="name-0"]'),
      name1: rootEl.querySelector('[data-role="name-1"]'),
      status: rootEl.querySelector('[data-role="status"]'),
      boardEl,
      cells,
      winHost,
      renderedWinKey: null,
    };
  } else {
    const subBoards = [];
    for (let bIdx = 0; bIdx < 9; bIdx += 1) {
      const subEl = document.createElement('div');
      subEl.className = 'ttt-subboard';
      subEl.dataset.subboard = String(bIdx);

      const idxLabel = document.createElement('span');
      idxLabel.className = 'ttt-sub-index';
      idxLabel.setAttribute('aria-hidden', 'true');
      idxLabel.textContent = String(bIdx + 1);

      const miniGrid = document.createElement('div');
      miniGrid.className = 'ttt-mini-grid';

      const miniCells = [];
      for (let cIdx = 0; cIdx < 9; cIdx += 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ttt-mini-cell';
        btn.dataset.board = String(bIdx);
        btn.dataset.cell = String(cIdx);

        const markSlot = document.createElement('span');
        markSlot.className = 'ttt-mark-slot';
        const ghost = document.createElement('span');
        ghost.className = 'ttt-mini-ghost';
        ghost.setAttribute('aria-hidden', 'true');
        const lastDot = document.createElement('span');
        lastDot.className = 'ttt-last-dot is-mini is-hidden';
        lastDot.setAttribute('aria-hidden', 'true');

        btn.appendChild(markSlot);
        btn.appendChild(ghost);
        btn.appendChild(lastDot);
        miniGrid.appendChild(btn);
        miniCells.push({ btn, markSlot, ghost, lastDot, renderedKey: null });
      }

      const overlayHost = document.createElement('div');
      overlayHost.className = 'ttt-overlay-host';

      subEl.appendChild(idxLabel);
      subEl.appendChild(miniGrid);
      subEl.appendChild(overlayHost);
      boardEl.appendChild(subEl);
      subBoards.push({ subEl, miniCells, overlayHost, renderedOutcome: null });
    }
    boardEl.appendChild(winHost);

    dom = {
      isUltimate: true,
      pill0: rootEl.querySelector('[data-role="pill-0"]'),
      pill1: rootEl.querySelector('[data-role="pill-1"]'),
      mark0: rootEl.querySelector('[data-role="mark-0"]'),
      mark1: rootEl.querySelector('[data-role="mark-1"]'),
      avatar0: rootEl.querySelector('[data-role="avatar-0"]'),
      avatar1: rootEl.querySelector('[data-role="avatar-1"]'),
      name0: rootEl.querySelector('[data-role="name-0"]'),
      name1: rootEl.querySelector('[data-role="name-1"]'),
      count0: rootEl.querySelector('[data-role="count-0"]'),
      count1: rootEl.querySelector('[data-role="count-1"]'),
      status: rootEl.querySelector('[data-role="status"]'),
      ultHint: rootEl.querySelector('[data-role="ult-hint"]'),
      boardEl,
      subBoards,
      winHost,
      renderedWinKey: null,
    };
  }
}

function patchHud(state, ctx) {
  const mySeat = ctx?.mySeat ?? 0;
  const players = ctx?.players || [];
  const p0 = getPlayer(players, 0);
  const p1 = getPlayer(players, 1);
  const m0 = markForSeat(0, state.starterSeat);
  const m1 = markForSeat(1, state.starterSeat);
  const myMark = markForSeat(mySeat, state.starterSeat);
  const isMyTurn = state.status === 'playing' && state.turnSeat === mySeat;
  const turnPlayer = state.turnSeat === 0 || state.turnSeat === 1 ? getPlayer(players, state.turnSeat) : null;
  const isUltimate = state.mode === 'ultimate';

  dom.pill0.classList.toggle('is-active', state.status === 'playing' && state.turnSeat === 0);
  dom.pill1.classList.toggle('is-active', state.status === 'playing' && state.turnSeat === 1);
  dom.mark0.textContent = m0;
  dom.mark1.textContent = m1;
  dom.avatar0.textContent = p0.avatar;
  dom.avatar1.textContent = p1.avatar;
  dom.name0.innerHTML = `${escapeHtml(p0.name)}${mySeat === 0 ? ' <em>you</em>' : ''}`;
  dom.name1.innerHTML = `${escapeHtml(p1.name)}${mySeat === 1 ? ' <em>you</em>' : ''}`;

  if (isUltimate) {
    const macroWins = countMacroWins(state.macroBoard);
    dom.count0.textContent = String(macroWins[0]);
    dom.count1.textContent = String(macroWins[1]);
  }

  let statusText = '';
  let statusCls = 'ttt-status-banner';

  if (state.status === 'finished') {
    if (state.isTie) {
      statusText = isUltimate ? "All boards decided — it's a draw!" : "It's a tie — evenly matched!";
      statusCls += ' is-tie';
    } else if (state.winnerSeat === mySeat) {
      statusText = isUltimate ? `You conquered the meta-board with ${myMark}!` : `You got three ${myMark}s in a row!`;
      statusCls += ' is-win';
    } else {
      const winner = getPlayer(players, state.winnerSeat);
      const winMark = markForSeat(state.winnerSeat, state.starterSeat);
      statusText = `${winner.name} won with ${winMark}!`;
      statusCls += ' is-lose';
    }
  } else if (isUltimate) {
    const isFree = state.activeSubBoard === null || state.macroBoard[state.activeSubBoard] !== null;
    if (isMyTurn) {
      statusText = isFree
        ? `Your turn (${myMark}) — free choice! Any glowing board`
        : `Your turn (${myMark}) — play in highlighted board #${state.activeSubBoard + 1}`;
      statusCls += ' is-mine';
      if (isFree) statusCls += ' is-free';
    } else {
      const oppMark = markForSeat(state.turnSeat, state.starterSeat);
      statusText = isFree
        ? `${turnPlayer?.name || 'Partner'} (${oppMark}) has free choice`
        : `${turnPlayer?.name || 'Partner'} (${oppMark}) plays in board #${state.activeSubBoard + 1}`;
    }
  } else if (isMyTurn) {
    statusText = `Your turn — place your ${myMark}`;
    statusCls += ' is-mine';
  } else {
    const oppMark = markForSeat(state.turnSeat, state.starterSeat);
    statusText = `Waiting for ${turnPlayer?.name || 'Partner'} (${oppMark})…`;
  }

  dom.status.className = statusCls;
  dom.status.textContent = statusText;
}

function patchClassicBoard(state, ctx, animateLastMove, animateWinLine, winLineKey) {
  const mySeat = ctx?.mySeat ?? 0;
  const myMark = markForSeat(mySeat, state.starterSeat);
  const canInteract = state.status === 'playing' && state.turnSeat === mySeat;
  const winSet = new Set(state.winLine || []);
  const lm = state.lastMove;

  dom.boardEl.classList.toggle('is-my-turn', canInteract);
  dom.boardEl.dataset.mySeat = String(mySeat);

  for (let idx = 0; idx < 9; idx += 1) {
    const cell = dom.cells[idx];
    const owner = state.board[idx];
    const isOccupied = owner === 0 || owner === 1;
    const isLast = Boolean(lm && lm.cell === idx);
    const isWinCell = winSet.has(idx);
    const seatCls = owner === 0 ? 'p0' : owner === 1 ? 'p1' : '';

    cell.btn.className = [
      'ttt-cell',
      seatCls,
      isOccupied ? 'is-filled' : '',
      isLast ? 'is-last' : '',
      isWinCell ? 'is-win' : '',
      canInteract && !isOccupied ? 'is-playable' : '',
    ].filter(Boolean).join(' ');

    cell.btn.disabled = !canInteract || isOccupied;
    cell.btn.setAttribute(
      'aria-label',
      `Square ${idx + 1}${isOccupied ? `, ${markForSeat(owner, state.starterSeat)}` : ''}`
    );

    const mark = isOccupied ? markForSeat(owner, state.starterSeat) : null;
    const nextKey = isOccupied ? `${owner}:${mark}` : null;
    if (cell.renderedKey !== nextKey) {
      cell.renderedKey = nextKey;
      cell.markSlot.innerHTML = isOccupied
        ? createMarkSvg(mark, { animate: Boolean(animateLastMove && isLast) })
        : '';
    }
    cell.ghost.textContent = !isOccupied && canInteract ? myMark : '';
    cell.lastDot.classList.toggle('is-hidden', !isLast);
  }

  if (dom.renderedWinKey !== winLineKey) {
    dom.renderedWinKey = winLineKey;
    dom.winHost.innerHTML = state.winLine
      ? createWinLineSvg(state.winLine, state.winnerSeat, { animate: animateWinLine, macro: false })
      : '';
  }
}

function patchUltimateBoard(state, ctx, animateLastMove, animateSubWinBoard, animateMacroWin, winLineKey) {
  const mySeat = ctx?.mySeat ?? 0;
  const myMark = markForSeat(mySeat, state.starterSeat);
  const isMyTurn = state.status === 'playing' && state.turnSeat === mySeat;
  const forcedBoard =
    state.status === 'playing' &&
    state.activeSubBoard !== null &&
    state.macroBoard[state.activeSubBoard] === null
      ? state.activeSubBoard
      : null;
  const isFreeChoice = state.status === 'playing' && forcedBoard === null;
  const macroWinSet = new Set(state.macroWinLine || []);
  const lm = state.lastMove;
  const subWinLines = Array.isArray(state.subWinLines) ? state.subWinLines : [];

  dom.boardEl.classList.toggle('is-my-turn', isMyTurn);
  dom.boardEl.dataset.mySeat = String(mySeat);

  for (let bIdx = 0; bIdx < 9; bIdx += 1) {
    const sb = dom.subBoards[bIdx];
    const cells = state.boards[bIdx] || [];
    const outcome = state.macroBoard[bIdx];
    const isResolved = outcome !== null;
    const isOpen = !isResolved;
    const isTargeted = state.status === 'playing' && isOpen && (forcedBoard === bIdx || isFreeChoice);
    const isMacroWin = macroWinSet.has(bIdx);
    const outcomeCls = outcome === 0 ? 'won-p0' : outcome === 1 ? 'won-p1' : outcome === 'tie' ? 'won-tie' : '';

    sb.subEl.className = [
      'ttt-subboard',
      outcomeCls,
      isTargeted ? 'is-active-target' : '',
      isTargeted && isMyTurn ? 'is-my-target' : '',
      isTargeted && isFreeChoice ? 'is-free-target' : '',
      state.status === 'playing' && isOpen && !isTargeted ? 'is-muted' : '',
      isMacroWin ? 'is-macro-win' : '',
    ].filter(Boolean).join(' ');

    const subWinSet = new Set(subWinLines[bIdx] || []);

    for (let cIdx = 0; cIdx < 9; cIdx += 1) {
      const cell = sb.miniCells[cIdx];
      const owner = cells[cIdx];
      const isOccupied = owner === 0 || owner === 1;
      const isLast = Boolean(lm && lm.board === bIdx && lm.cell === cIdx);
      const canPlay = isMyTurn && isTargeted && !isOccupied;
      const seatCls = owner === 0 ? 'p0' : owner === 1 ? 'p1' : '';

      cell.btn.className = [
        'ttt-mini-cell',
        seatCls,
        isOccupied ? 'is-filled' : '',
        isLast ? 'is-last' : '',
        subWinSet.has(cIdx) ? 'is-sub-win' : '',
        canPlay ? 'is-playable' : '',
      ].filter(Boolean).join(' ');

      cell.btn.disabled = !canPlay;
      cell.btn.setAttribute(
        'aria-label',
        `Board ${bIdx + 1}, square ${cIdx + 1}${isOccupied ? `, ${markForSeat(owner, state.starterSeat)}` : ''}`
      );

      const mark = isOccupied ? markForSeat(owner, state.starterSeat) : null;
      const nextKey = isOccupied ? `${owner}:${mark}` : null;
      if (cell.renderedKey !== nextKey) {
        cell.renderedKey = nextKey;
        cell.markSlot.innerHTML = isOccupied
          ? createMarkSvg(mark, { animate: Boolean(animateLastMove && isLast) })
          : '';
      }
      cell.ghost.textContent = !isOccupied && canPlay ? myMark : '';
      cell.lastDot.classList.toggle('is-hidden', !isLast);
    }

    const outcomeKey = outcome === null ? null : `${outcome}:${state.starterSeat}`;
    if (sb.renderedOutcome !== outcomeKey) {
      sb.renderedOutcome = outcomeKey;
      if (outcome === 0 || outcome === 1) {
        const winMark = markForSeat(outcome, state.starterSeat);
        const animateOverlay = animateSubWinBoard === bIdx;
        sb.overlayHost.innerHTML = `
          <div class="ttt-sub-overlay ${outcome === 0 ? 'p0' : 'p1'} ${animateOverlay ? 'is-pop' : ''}" aria-label="Board ${bIdx + 1} won by ${winMark}">
            ${createMarkSvg(winMark, { animate: animateOverlay, className: 'ttt-overlay-mark' })}
          </div>
        `;
      } else if (outcome === 'tie') {
        sb.overlayHost.innerHTML = `
          <div class="ttt-sub-overlay is-tie ${animateSubWinBoard === bIdx ? 'is-pop' : ''}" aria-label="Board ${bIdx + 1} tied">
            <span class="ttt-tie-badge">—</span>
          </div>
        `;
      } else {
        sb.overlayHost.innerHTML = '';
      }
    }
  }

  if (dom.renderedWinKey !== winLineKey) {
    dom.renderedWinKey = winLineKey;
    dom.winHost.innerHTML = state.macroWinLine
      ? createWinLineSvg(state.macroWinLine, state.winnerSeat, { animate: animateMacroWin, macro: true })
      : '';
  }

  dom.ultHint.textContent = isFreeChoice && state.status === 'playing'
    ? 'Open choice: pick any glowing sub-board'
    : state.status === 'playing'
      ? 'Your cell sends your partner to that matching board'
      : 'Win 3 boards in a row to claim the match';
}

function render(state, event, ctx, { isInitialMount = false } = {}) {
  if (!rootEl || !state) return;
  currentState = state;
  currentCtx = ctx;

  const mode = state.mode === 'ultimate' ? 'ultimate' : 'classic';
  if (!dom || builtMode !== mode || !rootEl.contains(dom.boardEl)) {
    buildShell(mode);
  }

  const isMoveEvent = !isInitialMount && event && event.type === 'move';
  const curMoveKey = moveKey(state);
  const animateLastMove = Boolean(isMoveEvent && curMoveKey && curMoveKey !== lastAnimatedMoveKey);
  if (curMoveKey) lastAnimatedMoveKey = curMoveKey;
  else lastAnimatedMoveKey = null;

  let animateSubWinBoard = null;
  if (isMoveEvent && mode === 'ultimate' && (event.subBoardWon || event.subBoardTied)) {
    const key = `${event.board}:${state.macroBoard[event.board]}`;
    if (key !== lastAnimatedSubWinKey) {
      animateSubWinBoard = event.board;
      lastAnimatedSubWinKey = key;
    }
  } else if (isInitialMount && mode === 'ultimate') {
    lastAnimatedSubWinKey = null;
  }

  const winLineArr = mode === 'ultimate' ? state.macroWinLine : state.winLine;
  const winLineKey = winLineArr ? `${mode}:${winLineArr.join(',')}:${state.winnerSeat}` : null;
  const animateWinLine = Boolean(isMoveEvent && winLineKey && winLineKey !== lastAnimatedWinLineKey);
  lastAnimatedWinLineKey = winLineKey;

  patchHud(state, ctx);
  if (mode === 'ultimate') {
    patchUltimateBoard(state, ctx, animateLastMove, animateSubWinBoard, animateWinLine, winLineKey);
  } else {
    patchClassicBoard(state, ctx, animateLastMove, animateWinLine, winLineKey);
  }

  // Play tactile feedback for live events (not on initial reconnect mount)
  if (isMoveEvent && ctx) {
    if (state.status === 'finished') {
      if (state.isTie) {
        ctx.audio?.tie?.();
      } else if (state.winnerSeat === ctx.mySeat) {
        ctx.audio?.win?.();
        ctx.confetti?.(90);
        ctx.haptics?.([24, 30, 40]);
      } else {
        ctx.audio?.lose?.();
      }
    } else if (event.subBoardWon) {
      ctx.audio?.score?.();
      ctx.haptics?.(26);
    } else if (event.seat === ctx.mySeat) {
      ctx.audio?.pop?.();
      ctx.haptics?.(14);
    } else {
      ctx.audio?.click?.();
    }
  }
}

function onClick(e) {
  if (!currentState || !currentCtx || pendingClickLock) return;
  if (currentState.status !== 'playing' || currentState.turnSeat !== currentCtx.mySeat) return;

  const btn = e.target.closest('button[data-cell]');
  if (!btn || btn.disabled) return;

  const cell = Number(btn.dataset.cell);
  if (!Number.isInteger(cell)) return;

  let payload;
  if (currentState.mode === 'ultimate') {
    const board = Number(btn.dataset.board);
    if (!Number.isInteger(board)) return;
    payload = { board, cell };
  } else {
    payload = { cell };
  }

  pendingClickLock = true;
  currentCtx.sendAction('move', payload).finally(() => {
    pendingClickLock = false;
  });
}

export default {
  mount(container, ctx, state) {
    this.unmount();
    rootEl = container;
    pendingClickLock = false;
    lastAnimatedMoveKey = null;
    lastAnimatedSubWinKey = null;
    lastAnimatedWinLineKey = null;
    rootEl.addEventListener('click', onClick);
    render(state, null, ctx, { isInitialMount: true });
  },

  update(state, event, ctx) {
    // Handle rematch / fresh round cleanly
    if (state && currentState && state.lastMove === null && currentState.lastMove !== null) {
      lastAnimatedMoveKey = null;
      lastAnimatedSubWinKey = null;
      lastAnimatedWinLineKey = null;
    }
    render(state, event, ctx, { isInitialMount: false });
  },

  unmount() {
    if (rootEl) {
      rootEl.removeEventListener('click', onClick);
    }
    rootEl = null;
    builtMode = null;
    dom = null;
    currentCtx = null;
    currentState = null;
    pendingClickLock = false;
  },
};
