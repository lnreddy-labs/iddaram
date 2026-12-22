/* SOS client plugin for Iddaram */

const STORAGE_KEY = 'iddaram_sos_letter';

let root = null;
let selectedLetter = 'S';
let pendingMove = false;
let lastState = null;
let lastCtx = null;
let keyHandler = null;
let recentKeys = new Set();
let recentTimer = null;

try {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === 'S' || saved === 'O') selectedLetter = saved;
} catch (_) {}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function saveLetter(letter) {
  selectedLetter = letter;
  try {
    localStorage.setItem(STORAGE_KEY, letter);
  } catch (_) {}
}

function playerInfo(ctx, seat) {
  const p = ctx?.players?.[seat];
  return {
    name: p?.name || (seat === 0 ? 'Player 1' : 'Player 2'),
    avatar: p?.avatar || (seat === 0 ? '🦊' : '🐰'),
  };
}

function comboLabel(count) {
  if (count >= 3) return `Triple SOS ×${count}! Go again!`;
  if (count === 2) return 'Double SOS! Go again!';
  return 'Combo! Go again!';
}

function buildSvgLines(sosLines, size) {
  if (!sosLines || !sosLines.length) return '';
  const unit = 100;
  return sosLines
    .map((line) => {
      const cells = line.cells || [];
      if (cells.length < 3) return '';
      const a = cells[0];
      const b = cells[cells.length - 1];
      const r1 = Math.floor(a / size);
      const c1 = a % size;
      const r2 = Math.floor(b / size);
      const c2 = b % size;
      const x1 = (c1 + 0.5) * unit;
      const y1 = (r1 + 0.5) * unit;
      const x2 = (c2 + 0.5) * unit;
      const y2 = (r2 + 0.5) * unit;
      const isNew = recentKeys.has(line.key);
      const seatCls = line.seat === 1 ? 'p1' : 'p0';
      return `<line class="sos-line ${seatCls}${isNew ? ' is-new' : ''}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" />`;
    })
    .join('');
}

function buildCellsInRecentLines(sosLines) {
  const set = new Set();
  if (!sosLines || !recentKeys.size) return set;
  for (const line of sosLines) {
    if (recentKeys.has(line.key)) {
      for (const idx of line.cells || []) set.add(idx);
    }
  }
  return set;
}

function render(gameState, ctx) {
  if (!root || !gameState) return;
  lastState = gameState;
  lastCtx = ctx;

  const mySeat = ctx?.mySeat ?? 0;
  const isPlaying = gameState.status === 'playing';
  const isMyTurn = isPlaying && gameState.turnSeat === mySeat;
  const size = gameState.size || 5;
  const board = gameState.board || [];
  const scores = gameState.scores || [0, 0];
  const sosLines = gameState.sosLines || [];
  const lastMove = gameState.lastMove || null;
  const totalCells = size * size;
  const remaining = Math.max(0, totalCells - (gameState.filledCount || 0));

  const p0 = playerInfo(ctx, 0);
  const p1 = playerInfo(ctx, 1);

  const showCombo = Boolean(isPlaying && lastMove && lastMove.scored > 0);
  const comboIsMine = lastMove?.seat === mySeat;
  const comboText = showCombo
    ? (comboIsMine
        ? `🎉 ${comboLabel(lastMove.scored)}`
        : `🔥 ${escapeHtml(playerInfo(ctx, lastMove.seat).name)} scored ${lastMove.scored > 1 ? `×${lastMove.scored}` : 'SOS'}! Goes again`)
    : '';

  let statusText = '';
  let statusCls = '';
  if (!isPlaying) {
    if (gameState.isTie) {
      statusText = `All square — ${scores[0]} to ${scores[1]}!`;
      statusCls = 'is-tie';
    } else if (gameState.winnerSeat === mySeat) {
      statusText = `You spelled victory! (${scores[mySeat]}–${scores[mySeat === 0 ? 1 : 0]})`;
      statusCls = 'is-win';
    } else {
      const winner = playerInfo(ctx, gameState.winnerSeat ?? 0);
      statusText = `${escapeHtml(winner.name)} won ${scores[gameState.winnerSeat ?? 0]}–${scores[gameState.winnerSeat === 0 ? 1 : 0]}`;
      statusCls = 'is-done';
    }
  } else if (isMyTurn) {
    statusText = `Your turn — tap any square to place "${selectedLetter}"`;
    statusCls = mySeat === 1 ? 'is-p1' : 'is-p0';
  } else {
    const turnPlayer = playerInfo(ctx, gameState.turnSeat ?? 0);
    statusText = `Waiting for ${escapeHtml(turnPlayer.name)}…`;
    statusCls = 'is-wait';
  }

  const hotCells = buildCellsInRecentLines(sosLines);
  const viewSize = size * 100;

  const cellsHtml = board
    .map((val, idx) => {
      const isLast = lastMove && lastMove.index === idx;
      const isHot = hotCells.has(idx);
      const canClick = isMyTurn && val === null && !pendingMove;
      const letterCls = val === 'S' ? 'is-s' : val === 'O' ? 'is-o' : 'is-empty';
      return `
        <div class="sos-cell-slot">
          <button
            type="button"
            class="sos-cell ${letterCls}${isLast ? ' is-last' : ''}${isHot ? ' is-hot' : ''}"
            data-idx="${idx}"
            data-preview="${selectedLetter}"
            aria-label="${val ? `Square ${idx + 1}, ${val}` : `Place ${selectedLetter} on square ${idx + 1}`}"
            ${canClick ? '' : 'disabled'}
          >
            <span class="sos-letter">${val ? val : ''}</span>
          </button>
        </div>
      `;
    })
    .join('');

  root.innerHTML = `
    <div class="sos-wrap">
      <div class="sos-scores">
        <div class="sos-score-pill p0${isPlaying && gameState.turnSeat === 0 ? ' is-turn' : ''}">
          <span class="sos-score-avatar">${escapeHtml(p0.avatar)}</span>
          <div class="sos-score-meta">
            <span class="sos-score-name">${escapeHtml(p0.name)}${mySeat === 0 ? ' <em>(you)</em>' : ''}</span>
            <span class="sos-score-sub">SOS count</span>
          </div>
          <span class="sos-score-num">${scores[0]}</span>
        </div>

        <div class="sos-left-chip" title="Empty squares left">
          <strong>${remaining}</strong>
          <span>left</span>
        </div>

        <div class="sos-score-pill p1${isPlaying && gameState.turnSeat === 1 ? ' is-turn' : ''}">
          <span class="sos-score-num">${scores[1]}</span>
          <div class="sos-score-meta is-right">
            <span class="sos-score-name">${escapeHtml(p1.name)}${mySeat === 1 ? ' <em>(you)</em>' : ''}</span>
            <span class="sos-score-sub">SOS count</span>
          </div>
          <span class="sos-score-avatar">${escapeHtml(p1.avatar)}</span>
        </div>
      </div>

      <div class="sos-banner-area">
        ${showCombo ? `<div class="sos-combo-badge ${lastMove.seat === 1 ? 'p1' : 'p0'}">${comboText}</div>` : ''}
        <div class="sos-status ${statusCls}">${statusText}</div>
      </div>

      <div class="sos-controls" role="group" aria-label="Choose letter to place">
        <button
          type="button"
          class="sos-toggle-btn letter-s${selectedLetter === 'S' ? ' active' : ''}"
          data-letter="S"
          aria-pressed="${selectedLetter === 'S'}"
          ${isPlaying ? '' : 'disabled'}
        >
          <span class="sos-toggle-glyph">S</span>
          <span class="sos-toggle-hint">Start / End</span>
        </button>
        <button
          type="button"
          class="sos-toggle-btn letter-o${selectedLetter === 'O' ? ' active' : ''}"
          data-letter="O"
          aria-pressed="${selectedLetter === 'O'}"
          ${isPlaying ? '' : 'disabled'}
        >
          <span class="sos-toggle-glyph">O</span>
          <span class="sos-toggle-hint">Middle</span>
        </button>
      </div>

      <div class="sos-board-shell size-${size}">
        <div class="sos-board${isMyTurn ? ' is-my-turn' : ''}" style="--sos-size:${size};">
          <div class="sos-grid">
            ${cellsHtml}
          </div>
          <svg
            class="sos-svg-overlay"
            viewBox="0 0 ${viewSize} ${viewSize}"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            ${buildSvgLines(sosLines, size)}
          </svg>
        </div>
      </div>

      <p class="sos-tip">Tip: Press <strong>S</strong> or <strong>O</strong> on your keyboard to switch letters quickly.</p>
    </div>
  `;

  root.querySelectorAll('.sos-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.letter;
      if (next !== 'S' && next !== 'O') return;
      if (selectedLetter === next) return;
      saveLetter(next);
      ctx?.audio?.click?.();
      render(lastState, lastCtx);
    });
  });

  root.querySelectorAll('.sos-cell').forEach((cell) => {
    cell.addEventListener('click', async () => {
      if (pendingMove || !lastState || lastState.status !== 'playing') return;
      if (lastState.turnSeat !== (lastCtx?.mySeat ?? 0)) return;
      const idx = Number(cell.dataset.idx);
      if (!Number.isInteger(idx) || lastState.board[idx] !== null) return;

      pendingMove = true;
      ctx?.haptics?.(12);
      try {
        await lastCtx.sendAction('place', { index: idx, letter: selectedLetter });
      } finally {
        pendingMove = false;
      }
    });
  });
}

function handleFeedback(gameState, event, ctx) {
  if (!event || event.type !== 'place') return;

  if (recentTimer) {
    clearTimeout(recentTimer);
    recentTimer = null;
  }

  if (event.scored > 0 && Array.isArray(event.newLines)) {
    recentKeys = new Set(event.newLines.map((l) => l.key));
    recentTimer = setTimeout(() => {
      recentKeys = new Set();
      if (root && lastState) {
        root.querySelectorAll('.sos-line.is-new').forEach((el) => el.classList.remove('is-new'));
        root.querySelectorAll('.sos-cell.is-hot').forEach((el) => el.classList.remove('is-hot'));
      }
    }, 1500);
  } else {
    recentKeys = new Set();
  }

  if (gameState.status === 'finished') {
    if (gameState.isTie) {
      ctx?.audio?.tie?.();
      ctx?.confetti?.(45);
    } else if (gameState.winnerSeat === ctx?.mySeat) {
      ctx?.audio?.win?.();
      ctx?.confetti?.(120);
      ctx?.haptics?.([24, 30, 40]);
    } else {
      ctx?.audio?.lose?.();
    }
    return;
  }

  if (event.scored > 0) {
    ctx?.audio?.score?.();
    if (event.seat === ctx?.mySeat) {
      ctx?.haptics?.([18, 28, 24]);
      if (event.scored >= 2) ctx?.confetti?.(65);
    }
  } else {
    ctx?.audio?.pop?.();
  }
}

export default {
  mount(container, ctx, gameState) {
    root = container;
    pendingMove = false;
    recentKeys = new Set();

    keyHandler = (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)) {
        return;
      }
      if (!lastState || lastState.status !== 'playing') return;
      const k = e.key?.toUpperCase();
      if ((k === 'S' || k === 'O') && k !== selectedLetter) {
        saveLetter(k);
        lastCtx?.audio?.click?.();
        render(lastState, lastCtx);
      }
    };
    window.addEventListener('keydown', keyHandler);

    render(gameState, ctx);
  },

  update(gameState, event, ctx) {
    handleFeedback(gameState, event, ctx);
    render(gameState, ctx);
  },

  unmount() {
    if (keyHandler) {
      window.removeEventListener('keydown', keyHandler);
      keyHandler = null;
    }
    if (recentTimer) {
      clearTimeout(recentTimer);
      recentTimer = null;
    }
    recentKeys = new Set();
    pendingMove = false;
    lastState = null;
    lastCtx = null;
    root = null;
  },
};
