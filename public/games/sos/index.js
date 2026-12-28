/* SOS client plugin for Iddaram — persistent DOM + animated SVG strike-throughs */

const STORAGE_KEY = 'iddaram_sos_letter';
const SVG_NS = 'http://www.w3.org/2000/svg';

let root = null;
let selectedLetter = 'S';
let pendingMove = false;
let lastState = null;
let lastCtx = null;
let keyHandler = null;
let recentKeys = new Set();
let recentTimer = null;

// Persistent DOM refs
let builtSize = 0;
let dom = null;
let lastMoveSig = '';
let renderedLines = new Map();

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

function buildShell(size) {
  builtSize = size;
  renderedLines.clear();
  const viewSize = size * 100;

  root.innerHTML = `
    <div class="sos-wrap">
      <div class="sos-scores">
        <div class="sos-score-pill p0">
          <span class="sos-score-avatar" data-role="p0-avatar"></span>
          <div class="sos-score-meta">
            <span class="sos-score-name" data-role="p0-name"></span>
            <span class="sos-score-sub">SOS count</span>
          </div>
          <span class="sos-score-num" data-role="p0-score">0</span>
        </div>

        <div class="sos-left-chip" title="Empty squares left">
          <strong data-role="left-num">0</strong>
          <span>left</span>
        </div>

        <div class="sos-score-pill p1">
          <span class="sos-score-num" data-role="p1-score">0</span>
          <div class="sos-score-meta is-right">
            <span class="sos-score-name" data-role="p1-name"></span>
            <span class="sos-score-sub">SOS count</span>
          </div>
          <span class="sos-score-avatar" data-role="p1-avatar"></span>
        </div>
      </div>

      <div class="sos-banner-area">
        <div class="sos-combo-badge is-hidden" data-role="combo"></div>
        <div class="sos-status" data-role="status"></div>
      </div>

      <div class="sos-controls" role="group" aria-label="Choose letter to place">
        <button type="button" class="sos-toggle-btn letter-s" data-letter="S" aria-pressed="true">
          <span class="sos-toggle-glyph">S</span>
          <span class="sos-toggle-hint">Start / End</span>
        </button>
        <button type="button" class="sos-toggle-btn letter-o" data-letter="O" aria-pressed="false">
          <span class="sos-toggle-glyph">O</span>
          <span class="sos-toggle-hint">Middle</span>
        </button>
      </div>

      <div class="sos-board-shell size-${size}">
        <div class="sos-board" style="--sos-size:${size};">
          <div class="sos-grid"></div>
          <svg
            class="sos-svg-overlay"
            viewBox="0 0 ${viewSize} ${viewSize}"
            preserveAspectRatio="none"
            aria-hidden="true"
          ></svg>
        </div>
      </div>

      <p class="sos-tip">Tip: Press <strong>S</strong> or <strong>O</strong> on your keyboard to switch letters quickly.</p>
    </div>
  `;

  const gridEl = root.querySelector('.sos-grid');
  const cells = [];
  const total = size * size;
  for (let idx = 0; idx < total; idx += 1) {
    const slot = document.createElement('div');
    slot.className = 'sos-cell-slot';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sos-cell is-empty';
    btn.dataset.idx = String(idx);
    const letterEl = document.createElement('span');
    letterEl.className = 'sos-letter';
    btn.appendChild(letterEl);
    btn.addEventListener('animationend', () => btn.classList.remove('is-stamp'));
    btn.addEventListener('click', async () => {
      if (pendingMove || !lastState || lastState.status !== 'playing') return;
      if (lastState.turnSeat !== (lastCtx?.mySeat ?? 0)) return;
      if (lastState.board[idx] !== null) return;
      pendingMove = true;
      lastCtx?.haptics?.(12);
      try {
        await lastCtx.sendAction('place', { index: idx, letter: selectedLetter });
      } finally {
        pendingMove = false;
        if (root && lastState) render(lastState, lastCtx);
      }
    });
    slot.appendChild(btn);
    gridEl.appendChild(slot);
    cells.push({ btn, letterEl, val: null });
  }

  const toggleBtns = Array.from(root.querySelectorAll('.sos-toggle-btn'));
  toggleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.letter;
      if (next !== 'S' && next !== 'O') return;
      if (selectedLetter === next) return;
      saveLetter(next);
      lastCtx?.audio?.click?.();
      render(lastState, lastCtx);
    });
  });

  const p0Score = root.querySelector('[data-role="p0-score"]');
  const p1Score = root.querySelector('[data-role="p1-score"]');
  p0Score.addEventListener('animationend', () => p0Score.classList.remove('is-score-pop'));
  p1Score.addEventListener('animationend', () => p1Score.classList.remove('is-score-pop'));

  dom = {
    p0Pill: root.querySelector('.sos-score-pill.p0'),
    p1Pill: root.querySelector('.sos-score-pill.p1'),
    p0Avatar: root.querySelector('[data-role="p0-avatar"]'),
    p1Avatar: root.querySelector('[data-role="p1-avatar"]'),
    p0Name: root.querySelector('[data-role="p0-name"]'),
    p1Name: root.querySelector('[data-role="p1-name"]'),
    p0Score,
    p1Score,
    leftNum: root.querySelector('[data-role="left-num"]'),
    comboEl: root.querySelector('[data-role="combo"]'),
    statusEl: root.querySelector('[data-role="status"]'),
    btnS: root.querySelector('.sos-toggle-btn.letter-s'),
    btnO: root.querySelector('.sos-toggle-btn.letter-o'),
    boardEl: root.querySelector('.sos-board'),
    svgEl: root.querySelector('.sos-svg-overlay'),
    cells,
  };
}

function syncSvgLines(sosLines, size) {
  if (!dom) return;
  const activeKeys = new Set();
  const unit = 100;

  for (const line of sosLines) {
    activeKeys.add(line.key);
    let el = renderedLines.get(line.key);
    const isNew = recentKeys.has(line.key);
    if (!el) {
      const cells = line.cells || [];
      if (cells.length < 3) continue;
      const a = cells[0];
      const b = cells[cells.length - 1];
      const x1 = ((a % size) + 0.5) * unit;
      const y1 = (Math.floor(a / size) + 0.5) * unit;
      const x2 = ((b % size) + 0.5) * unit;
      const y2 = (Math.floor(b / size) + 0.5) * unit;

      el = document.createElementNS(SVG_NS, 'line');
      el.setAttribute('x1', String(x1));
      el.setAttribute('y1', String(y1));
      el.setAttribute('x2', String(x2));
      el.setAttribute('y2', String(y2));
      el.setAttribute('pathLength', '100');
      el.setAttribute('class', `sos-line ${line.seat === 1 ? 'p1' : 'p0'}${isNew ? ' is-new' : ''}`);
      dom.svgEl.appendChild(el);
      renderedLines.set(line.key, el);
    } else {
      el.classList.toggle('is-new', isNew);
    }
  }

  // Remove stale lines on rematch
  for (const [key, el] of renderedLines.entries()) {
    if (!activeKeys.has(key)) {
      el.remove();
      renderedLines.delete(key);
    }
  }
}

function render(gameState, ctx) {
  if (!root || !gameState) return;
  lastState = gameState;
  lastCtx = ctx;

  const size = gameState.size || 5;
  if (!dom || builtSize !== size || !root.contains(dom.boardEl)) {
    buildShell(size);
  }

  const mySeat = ctx?.mySeat ?? 0;
  const isPlaying = gameState.status === 'playing';
  const isMyTurn = isPlaying && gameState.turnSeat === mySeat;
  const board = gameState.board || [];
  const scores = gameState.scores || [0, 0];
  const sosLines = gameState.sosLines || [];
  const lastMove = gameState.lastMove || null;
  const totalCells = size * size;
  const remaining = Math.max(0, totalCells - (gameState.filledCount || 0));

  const moveSig = lastMove ? `${lastMove.index}:${lastMove.letter}:${lastMove.seat}:${gameState.filledCount}` : '';
  const isFreshMove = Boolean(moveSig && moveSig !== lastMoveSig && lastMoveSig !== '');
  lastMoveSig = moveSig || '__INIT__';

  const p0 = playerInfo(ctx, 0);
  const p1 = playerInfo(ctx, 1);

  dom.p0Pill.classList.toggle('is-turn', isPlaying && gameState.turnSeat === 0);
  dom.p1Pill.classList.toggle('is-turn', isPlaying && gameState.turnSeat === 1);
  dom.p0Avatar.textContent = p0.avatar;
  dom.p1Avatar.textContent = p1.avatar;
  dom.p0Name.innerHTML = `${escapeHtml(p0.name)}${mySeat === 0 ? ' <em>(you)</em>' : ''}`;
  dom.p1Name.innerHTML = `${escapeHtml(p1.name)}${mySeat === 1 ? ' <em>(you)</em>' : ''}`;
  if (dom.p0Score.textContent !== String(scores[0])) {
    dom.p0Score.textContent = String(scores[0]);
    if (isFreshMove) {
      dom.p0Score.classList.remove('is-score-pop');
      void dom.p0Score.offsetWidth;
      dom.p0Score.classList.add('is-score-pop');
    }
  }
  if (dom.p1Score.textContent !== String(scores[1])) {
    dom.p1Score.textContent = String(scores[1]);
    if (isFreshMove) {
      dom.p1Score.classList.remove('is-score-pop');
      void dom.p1Score.offsetWidth;
      dom.p1Score.classList.add('is-score-pop');
    }
  }
  dom.leftNum.textContent = String(remaining);

  const showCombo = Boolean(isPlaying && lastMove && lastMove.scored > 0);
  if (showCombo) {
    const comboIsMine = lastMove.seat === mySeat;
    const comboText = comboIsMine
      ? `🎉 ${comboLabel(lastMove.scored)}`
      : `🔥 ${playerInfo(ctx, lastMove.seat).name} scored ${lastMove.scored > 1 ? `×${lastMove.scored}` : 'SOS'}! Goes again`;
    dom.comboEl.className = `sos-combo-badge ${lastMove.seat === 1 ? 'p1' : 'p0'}`;
    dom.comboEl.textContent = comboText;
    if (isFreshMove) {
      dom.comboEl.classList.remove('is-pop');
      void dom.comboEl.offsetWidth;
      dom.comboEl.classList.add('is-pop');
    }
  } else {
    dom.comboEl.className = 'sos-combo-badge is-hidden';
    dom.comboEl.textContent = '';
  }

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
      statusText = `${winner.name} won ${scores[gameState.winnerSeat ?? 0]}–${scores[gameState.winnerSeat === 0 ? 1 : 0]}`;
      statusCls = 'is-done';
    }
  } else if (isMyTurn) {
    statusText = `Your turn — tap any square to place "${selectedLetter}"`;
    statusCls = mySeat === 1 ? 'is-p1' : 'is-p0';
  } else {
    const turnPlayer = playerInfo(ctx, gameState.turnSeat ?? 0);
    statusText = `Waiting for ${turnPlayer.name}…`;
    statusCls = 'is-wait';
  }
  dom.statusEl.className = `sos-status ${statusCls}`;
  dom.statusEl.textContent = statusText;

  dom.btnS.classList.toggle('active', selectedLetter === 'S');
  dom.btnS.setAttribute('aria-pressed', String(selectedLetter === 'S'));
  dom.btnS.disabled = !isPlaying;
  dom.btnO.classList.toggle('active', selectedLetter === 'O');
  dom.btnO.setAttribute('aria-pressed', String(selectedLetter === 'O'));
  dom.btnO.disabled = !isPlaying;

  dom.boardEl.classList.toggle('is-my-turn', isMyTurn);

  const hotCells = buildCellsInRecentLines(sosLines);
  for (let idx = 0; idx < dom.cells.length; idx += 1) {
    const cell = dom.cells[idx];
    const val = board[idx] ?? null;
    const isLast = Boolean(lastMove && lastMove.index === idx);
    const isHot = hotCells.has(idx);
    const canClick = isMyTurn && val === null && !pendingMove;
    const letterCls = val === 'S' ? 'is-s' : val === 'O' ? 'is-o' : 'is-empty';
    const newlyPlaced = val !== null && cell.val === null && isFreshMove;
    cell.val = val;

    cell.btn.classList.remove('is-s', 'is-o', 'is-empty');
    cell.btn.classList.add(letterCls);
    cell.btn.classList.toggle('is-last', isLast);
    cell.btn.classList.toggle('is-hot', isHot);
    cell.btn.dataset.preview = selectedLetter;
    cell.btn.disabled = !canClick;
    cell.btn.setAttribute(
      'aria-label',
      val ? `Square ${idx + 1}, ${val}` : `Place ${selectedLetter} on square ${idx + 1}`
    );
    cell.letterEl.textContent = val || '';

    if (newlyPlaced) {
      cell.btn.classList.remove('is-stamp');
      void cell.btn.offsetWidth;
      cell.btn.classList.add('is-stamp');
    }
  }

  syncSvgLines(sosLines, size);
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
    this.unmount();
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
    if (event && event.type === 'place' && event.seat === (ctx?.mySeat ?? 0)) {
      pendingMove = false;
    }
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
    builtSize = 0;
    dom = null;
    lastMoveSig = '';
    renderedLines.clear();
    lastState = null;
    lastCtx = null;
    root = null;
  },
};
