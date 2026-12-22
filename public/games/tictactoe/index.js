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

function renderStatusBar(state, ctx) {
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
      statusText = `${escapeHtml(winner.name)} won with ${winMark}!`;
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
        ? `${escapeHtml(turnPlayer?.name || 'Partner')} (${oppMark}) has free choice`
        : `${escapeHtml(turnPlayer?.name || 'Partner')} (${oppMark}) plays in board #${state.activeSubBoard + 1}`;
    }
  } else if (isMyTurn) {
    statusText = `Your turn — place your ${myMark}`;
    statusCls += ' is-mine';
  } else {
    const oppMark = markForSeat(state.turnSeat, state.starterSeat);
    statusText = `Waiting for ${escapeHtml(turnPlayer?.name || 'Partner')} (${oppMark})…`;
  }

  const macroWins = isUltimate ? countMacroWins(state.macroBoard) : null;

  return `
    <div class="ttt-hud">
      <div class="ttt-legend">
        <div class="ttt-pill p0 ${state.status === 'playing' && state.turnSeat === 0 ? 'is-active' : ''}">
          <span class="ttt-pill-mark">${m0}</span>
          <span class="ttt-pill-avatar">${escapeHtml(p0.avatar)}</span>
          <span class="ttt-pill-name">${escapeHtml(p0.name)}${mySeat === 0 ? ' <em>you</em>' : ''}</span>
          ${macroWins ? `<span class="ttt-pill-count">${macroWins[0]}</span>` : ''}
        </div>
        <span class="ttt-mode-chip">${isUltimate ? 'Ultimate 9×9' : 'Classic 3×3'}</span>
        <div class="ttt-pill p1 ${state.status === 'playing' && state.turnSeat === 1 ? 'is-active' : ''}">
          ${macroWins ? `<span class="ttt-pill-count">${macroWins[1]}</span>` : ''}
          <span class="ttt-pill-name">${escapeHtml(p1.name)}${mySeat === 1 ? ' <em>you</em>' : ''}</span>
          <span class="ttt-pill-avatar">${escapeHtml(p1.avatar)}</span>
          <span class="ttt-pill-mark">${m1}</span>
        </div>
      </div>
      <div class="${statusCls}" role="status" aria-live="polite">${statusText}</div>
    </div>
  `;
}

function renderClassicBoard(state, ctx, animateLastMove, animateWinLine) {
  const mySeat = ctx?.mySeat ?? 0;
  const myMark = markForSeat(mySeat, state.starterSeat);
  const canInteract = state.status === 'playing' && state.turnSeat === mySeat;
  const winSet = new Set(state.winLine || []);
  const lm = state.lastMove;

  const cellsHtml = state.board
    .map((owner, idx) => {
      const isOccupied = owner === 0 || owner === 1;
      const isLast = lm && lm.cell === idx;
      const isWinCell = winSet.has(idx);
      const seatCls = owner === 0 ? 'p0' : owner === 1 ? 'p1' : '';
      const cls = [
        'ttt-cell',
        seatCls,
        isOccupied ? 'is-filled' : '',
        isLast ? 'is-last' : '',
        isWinCell ? 'is-win' : '',
        canInteract && !isOccupied ? 'is-playable' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const markHtml = isOccupied
        ? createMarkSvg(markForSeat(owner, state.starterSeat), {
            animate: Boolean(animateLastMove && isLast),
          })
        : canInteract
          ? `<span class="ttt-ghost" aria-hidden="true">${myMark}</span>`
          : '';
      return `
        <button
          type="button"
          class="${cls}"
          data-cell="${idx}"
          aria-label="Square ${idx + 1}${isOccupied ? `, ${markForSeat(owner, state.starterSeat)}` : ''}"
          ${!canInteract || isOccupied ? 'disabled' : ''}
        >
          ${markHtml}
          ${isLast ? '<span class="ttt-last-dot" aria-hidden="true"></span>' : ''}
        </button>
      `;
    })
    .join('');

  const winOverlay = state.winLine
    ? createWinLineSvg(state.winLine, state.winnerSeat, { animate: animateWinLine, macro: false })
    : '';

  return `
    <div class="ttt-board-wrap is-classic">
      <div class="ttt-classic-board ${canInteract ? 'is-my-turn' : ''}" data-my-seat="${mySeat}">
        ${cellsHtml}
        ${winOverlay}
      </div>
    </div>
  `;
}

function renderUltimateBoard(state, ctx, animateLastMove, animateSubWinBoard, animateMacroWin) {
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

  const subBoardsHtml = state.boards
    .map((cells, bIdx) => {
      const outcome = state.macroBoard[bIdx];
      const isResolved = outcome !== null;
      const isOpen = !isResolved;
      const isTargeted = state.status === 'playing' && isOpen && (forcedBoard === bIdx || isFreeChoice);
      const isMacroWin = macroWinSet.has(bIdx);
      const outcomeCls = outcome === 0 ? 'won-p0' : outcome === 1 ? 'won-p1' : outcome === 'tie' ? 'won-tie' : '';
      const subCls = [
        'ttt-subboard',
        outcomeCls,
        isTargeted ? 'is-active-target' : '',
        isTargeted && isMyTurn ? 'is-my-target' : '',
        isTargeted && isFreeChoice ? 'is-free-target' : '',
        state.status === 'playing' && isOpen && !isTargeted ? 'is-muted' : '',
        isMacroWin ? 'is-macro-win' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const subLine = subWinLines[bIdx];
      const subWinSet = new Set(subLine || []);

      const cellsHtml = cells
        .map((owner, cIdx) => {
          const isOccupied = owner === 0 || owner === 1;
          const isLast = lm && lm.board === bIdx && lm.cell === cIdx;
          const canPlay = isMyTurn && isTargeted && !isOccupied;
          const seatCls = owner === 0 ? 'p0' : owner === 1 ? 'p1' : '';
          const cCls = [
            'ttt-mini-cell',
            seatCls,
            isOccupied ? 'is-filled' : '',
            isLast ? 'is-last' : '',
            subWinSet.has(cIdx) ? 'is-sub-win' : '',
            canPlay ? 'is-playable' : '',
          ]
            .filter(Boolean)
            .join(' ');
          const markHtml = isOccupied
            ? createMarkSvg(markForSeat(owner, state.starterSeat), {
                animate: Boolean(animateLastMove && isLast),
              })
            : canPlay
              ? `<span class="ttt-mini-ghost" aria-hidden="true">${myMark}</span>`
              : '';
          return `
            <button
              type="button"
              class="${cCls}"
              data-board="${bIdx}"
              data-cell="${cIdx}"
              aria-label="Board ${bIdx + 1}, square ${cIdx + 1}${isOccupied ? `, ${markForSeat(owner, state.starterSeat)}` : ''}"
              ${canPlay ? '' : 'disabled'}
            >
              ${markHtml}
              ${isLast ? '<span class="ttt-last-dot is-mini" aria-hidden="true"></span>' : ''}
            </button>
          `;
        })
        .join('');

      let overlayHtml = '';
      if (outcome === 0 || outcome === 1) {
        const winMark = markForSeat(outcome, state.starterSeat);
        const animateOverlay = animateSubWinBoard === bIdx;
        overlayHtml = `
          <div class="ttt-sub-overlay ${outcome === 0 ? 'p0' : 'p1'} ${animateOverlay ? 'is-pop' : ''}" aria-label="Board ${bIdx + 1} won by ${winMark}">
            ${createMarkSvg(winMark, { animate: animateOverlay, className: 'ttt-overlay-mark' })}
          </div>
        `;
      } else if (outcome === 'tie') {
        overlayHtml = `
          <div class="ttt-sub-overlay is-tie ${animateSubWinBoard === bIdx ? 'is-pop' : ''}" aria-label="Board ${bIdx + 1} tied">
            <span class="ttt-tie-badge">—</span>
          </div>
        `;
      }

      return `
        <div class="${subCls}" data-subboard="${bIdx}">
          <span class="ttt-sub-index" aria-hidden="true">${bIdx + 1}</span>
          <div class="ttt-mini-grid">
            ${cellsHtml}
          </div>
          ${overlayHtml}
        </div>
      `;
    })
    .join('');

  const macroOverlay = state.macroWinLine
    ? createWinLineSvg(state.macroWinLine, state.winnerSeat, { animate: animateMacroWin, macro: true })
    : '';

  return `
    <div class="ttt-board-wrap is-ultimate">
      <div class="ttt-ultimate-board ${isMyTurn ? 'is-my-turn' : ''}" data-my-seat="${mySeat}">
        ${subBoardsHtml}
        ${macroOverlay}
      </div>
      <div class="ttt-ult-hint">
        ${isFreeChoice && state.status === 'playing'
          ? 'Open choice: pick any glowing sub-board'
          : state.status === 'playing'
            ? 'Your cell sends your partner to that matching board'
            : 'Win 3 boards in a row to claim the match'}
      </div>
    </div>
  `;
}

function render(state, event, ctx, { isInitialMount = false } = {}) {
  if (!rootEl || !state) return;
  currentState = state;
  currentCtx = ctx;

  const isMoveEvent = !isInitialMount && event && event.type === 'move';
  const curMoveKey = moveKey(state);
  const animateLastMove = Boolean(isMoveEvent && curMoveKey && curMoveKey !== lastAnimatedMoveKey);
  if (curMoveKey) lastAnimatedMoveKey = curMoveKey;
  else lastAnimatedMoveKey = null;

  let animateSubWinBoard = null;
  if (isMoveEvent && state.mode === 'ultimate' && (event.subBoardWon || event.subBoardTied)) {
    const key = `${event.board}:${state.macroBoard[event.board]}`;
    if (key !== lastAnimatedSubWinKey) {
      animateSubWinBoard = event.board;
      lastAnimatedSubWinKey = key;
    }
  } else if (isInitialMount && state.mode === 'ultimate') {
    lastAnimatedSubWinKey = null;
  }

  const winLineArr = state.mode === 'ultimate' ? state.macroWinLine : state.winLine;
  const winLineKey = winLineArr ? `${state.mode}:${winLineArr.join(',')}:${state.winnerSeat}` : null;
  const animateWinLine = Boolean(isMoveEvent && winLineKey && winLineKey !== lastAnimatedWinLineKey);
  lastAnimatedWinLineKey = winLineKey;

  const boardHtml =
    state.mode === 'ultimate'
      ? renderUltimateBoard(state, ctx, animateLastMove, animateSubWinBoard, animateWinLine)
      : renderClassicBoard(state, ctx, animateLastMove, animateWinLine);

  rootEl.innerHTML = `
    <div class="ttt-shell ${state.mode === 'ultimate' ? 'mode-ultimate' : 'mode-classic'}">
      ${renderStatusBar(state, ctx)}
      ${boardHtml}
    </div>
  `;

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
    currentCtx = null;
    currentState = null;
    pendingClickLock = false;
  },
};
