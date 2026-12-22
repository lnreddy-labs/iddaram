/* Word Duel (1v1 Wordle) client plugin for Iddaram
 * Persistent-DOM architecture with 3D tile-flip reveals, crisp typing pop,
 * invalid-row shake, tactile QWERTY keyboard, and live spoiler-free partner board.
 */

const WORD_LENGTH = 5;
const FLIP_STEP_MS = 110;
const FLIP_DURATION_MS = 540;

const KEYBOARD_ROWS = [
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
  ['ENTER', 'Z', 'X', 'C', 'V', 'B', 'N', 'M', 'BACK'],
];

const STATUS_RANK = { absent: 1, present: 2, correct: 3 };

let containerEl = null;
let ctxRef = null;
let gameState = null;

let currentInput = '';
let draftSecret = '';
let draftClue = '';
let isSubmitting = false;

let lastFinishKey = '';
let revealedMyRows = 0;
let revealedOppRows = 0;
let renderedRevealKey = '';

let viewKind = null; // 'setter' | 'waiting' | 'arena'
let arenaConfigKey = '';
let ui = null;

let keydownHandler = null;
let shakeTimer = null;
let keyRevealTimer = null;
let winWaveTimer = null;
let keyPressTimers = new Map();

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getPlayer(seat) {
  const players = ctxRef?.players || [];
  return players.find((p) => p.seat === seat) || {
    seat,
    name: seat === 0 ? 'Player 1' : 'Player 2',
    avatar: seat === 0 ? '🦊' : '🐰',
  };
}

function getDisplayGuesses(state) {
  if (!state) return [];
  const isSetterWatching = state.mode === 'custom' && state.mySeat === state.setterSeat;
  return isSetterWatching ? (state.guesserGuesses || []) : (state.myGuesses || []);
}

function computeKeyStates(guesses) {
  const map = Object.create(null);
  for (const row of guesses || []) {
    const word = row.word || '';
    const pattern = row.pattern || [];
    for (let i = 0; i < WORD_LENGTH; i += 1) {
      const ch = word[i];
      const status = pattern[i];
      if (!ch || !status) continue;
      const prev = map[ch];
      if (!prev || (STATUS_RANK[status] || 0) > (STATUS_RANK[prev] || 0)) {
        map[ch] = status;
      }
    }
  }
  return map;
}

function canTypeGuess() {
  if (!gameState || gameState.status !== 'playing') return false;
  if (gameState.phase !== 'guessing') return false;
  if (gameState.mode === 'custom' && gameState.mySeat !== gameState.guesserSeat) return false;
  if (gameState.mySolved || gameState.myExhausted) return false;
  if ((gameState.myGuesses?.length || 0) >= (gameState.maxGuesses || 6)) return false;
  return true;
}

function clearTimers() {
  if (shakeTimer) {
    clearTimeout(shakeTimer);
    shakeTimer = null;
  }
  if (keyRevealTimer) {
    clearTimeout(keyRevealTimer);
    keyRevealTimer = null;
  }
  if (winWaveTimer) {
    clearTimeout(winWaveTimer);
    winWaveTimer = null;
  }
  for (const t of keyPressTimers.values()) clearTimeout(t);
  keyPressTimers.clear();
}

function pulseVirtualKey(key) {
  const btn = ui?.keyButtons?.get(key);
  if (!btn) return;
  btn.classList.add('is-pressed');
  const existing = keyPressTimers.get(key);
  if (existing) clearTimeout(existing);
  keyPressTimers.set(
    key,
    setTimeout(() => {
      btn.classList.remove('is-pressed');
      keyPressTimers.delete(key);
    }, 115)
  );
}

function triggerShake() {
  const activeRowIdx = getDisplayGuesses(gameState).length;
  const rowEl = ui?.rowEls?.[activeRowIdx] || containerEl?.querySelector('.wd-row.is-current');
  if (!rowEl) return;
  rowEl.classList.remove('is-shake');
  void rowEl.offsetWidth;
  rowEl.classList.add('is-shake');
  ctxRef?.haptics?.(20);
  if (shakeTimer) clearTimeout(shakeTimer);
  shakeTimer = setTimeout(() => {
    rowEl.classList.remove('is-shake');
    shakeTimer = null;
  }, 480);
}

function syncActiveRow(popCol = -1) {
  if (!ui || viewKind !== 'arena' || !gameState) return;
  const displayGuesses = getDisplayGuesses(gameState);
  const maxGuesses = gameState.maxGuesses || 6;
  const interactive = canTypeGuess();
  const activeRowIdx = displayGuesses.length;

  for (let r = displayGuesses.length; r < maxGuesses; r += 1) {
    const rowEl = ui.rowEls[r];
    if (!rowEl) continue;
    const isCurrent = interactive && r === activeRowIdx;
    rowEl.classList.toggle('is-current', isCurrent);

    for (let c = 0; c < WORD_LENGTH; c += 1) {
      const tile = ui.tileEls[r][c];
      if (!tile) continue;
      // Clear any leftover revealed/animation classes on unsubmitted rows
      tile.classList.remove('is-correct', 'is-present', 'is-absent', 'is-flip', 'is-win-wave');

      const ch = isCurrent ? (currentInput[c] || '') : '';
      const isFilled = Boolean(ch);
      const isCursor = isCurrent && !isSubmitting && c === currentInput.length && currentInput.length < WORD_LENGTH;

      tile.textContent = ch;
      tile.classList.toggle('is-active-row', isCurrent);
      tile.classList.toggle('is-filled', isFilled);
      tile.classList.toggle('is-cursor', isCursor);

      if (isCurrent && c === popCol && isFilled) {
        tile.classList.remove('is-pop');
        void tile.offsetWidth;
        tile.classList.add('is-pop');
      } else if (!isFilled) {
        tile.classList.remove('is-pop');
      }
    }
  }

  // Highlight ENTER key when 5 letters are ready to submit
  const enterBtn = ui.keyButtons?.get('ENTER');
  if (enterBtn) {
    enterBtn.classList.toggle('is-ready', interactive && !isSubmitting && currentInput.length === WORD_LENGTH);
  }
}

function syncKeyboardAvailability() {
  if (!ui?.keyButtons) return;
  const enabled = canTypeGuess() && !isSubmitting;
  for (const [key, btn] of ui.keyButtons.entries()) {
    btn.disabled = !enabled;
    if (key === 'ENTER') {
      btn.classList.toggle('is-ready', enabled && currentInput.length === WORD_LENGTH);
    }
  }
}

function syncKeyboardStates(guesses) {
  if (!ui?.keyButtons) return;
  const keyStates = computeKeyStates(guesses);
  for (const [key, btn] of ui.keyButtons.entries()) {
    const status = keyStates[key] || '';
    btn.classList.toggle('is-correct', status === 'correct');
    btn.classList.toggle('is-present', status === 'present');
    btn.classList.toggle('is-absent', status === 'absent');
  }
}

async function submitGuess() {
  if (!canTypeGuess() || isSubmitting) return;
  const word = currentInput.trim().toUpperCase();
  if (!/^[A-Z]{5}$/.test(word)) {
    ctxRef?.audio?.error?.();
    ctxRef?.toast?.('Enter all 5 letters first!');
    triggerShake();
    return;
  }

  isSubmitting = true;
  syncKeyboardAvailability();
  syncActiveRow();

  let res;
  try {
    res = await ctxRef.sendAction('guess', { word });
  } finally {
    isSubmitting = false;
  }

  if (res?.ok) {
    // Only clear if not already cleared by an earlier update()
    if (currentInput.toUpperCase() === word) {
      currentInput = '';
    }
  } else {
    ctxRef?.audio?.error?.();
    triggerShake();
  }

  syncKeyboardAvailability();
  syncActiveRow();
}

function handleKeyInput(key, fromPhysical = false) {
  if (!canTypeGuess() || isSubmitting) return;

  if (fromPhysical) {
    pulseVirtualKey(key);
  }

  if (key === 'ENTER') {
    submitGuess();
    return;
  }

  if (key === 'BACK' || key === 'BACKSPACE') {
    if (currentInput.length > 0) {
      currentInput = currentInput.slice(0, -1);
      ctxRef?.audio?.click?.();
      syncActiveRow();
    }
    return;
  }

  if (/^[A-Z]$/.test(key) && currentInput.length < WORD_LENGTH) {
    const popIdx = currentInput.length;
    currentInput += key;
    ctxRef?.audio?.click?.();
    ctxRef?.haptics?.(8);
    syncActiveRow(popIdx);
  }
}

/* ---------- Persistent DOM Builders ---------- */

function buildSetterView(state) {
  const guesser = getPlayer(state.guesserSeat);
  const mySeat = state.mySeat === 1 ? 1 : 0;

  containerEl.innerHTML = '';
  const shell = document.createElement('div');
  shell.className = `wd-shell wd-me-${mySeat}`;

  const previewTilesHtml = Array.from({ length: WORD_LENGTH }, (_, i) => {
    const ch = draftSecret[i] || '';
    return `<div class="wd-preview-tile${ch ? ' is-filled' : ''}">${escapeHtml(ch)}</div>`;
  }).join('');

  shell.innerHTML = `
    <div class="wd-setter-card">
      <span class="wd-mode-pill">Custom Secret Word</span>
      <h3 data-el="setterTitle">Set a word for ${escapeHtml(guesser.avatar)} ${escapeHtml(guesser.name)}</h3>
      <p>Pick any 5-letter word (inside jokes welcome!) and an optional clue.</p>
      <div class="wd-preview-row" data-el="previewRow">${previewTilesHtml}</div>
      <form class="wd-setter-form" id="wd-setter-form" autocomplete="off">
        <div class="wd-field">
          <label for="wd-secret-input">Secret 5-letter word</label>
          <input
            id="wd-secret-input"
            class="wd-input is-word"
            type="text"
            maxlength="5"
            inputmode="text"
            autocapitalize="characters"
            spellcheck="false"
            placeholder="HEART"
            value="${escapeHtml(draftSecret)}"
            required
          />
        </div>
        <div class="wd-field">
          <label for="wd-clue-input">Optional clue</label>
          <input
            id="wd-clue-input"
            class="wd-input"
            type="text"
            maxlength="80"
            placeholder="e.g. our cafe spot"
            value="${escapeHtml(draftClue)}"
          />
        </div>
        <button type="submit" id="wd-set-word-btn" class="btn btn-primary btn-lg" ${draftSecret.length === WORD_LENGTH && !isSubmitting ? '' : 'disabled'}>
          Lock In Secret Word →
        </button>
      </form>
    </div>
  `;

  containerEl.appendChild(shell);

  const form = shell.querySelector('#wd-setter-form');
  const wordInput = shell.querySelector('#wd-secret-input');
  const clueInput = shell.querySelector('#wd-clue-input');
  const submitBtn = shell.querySelector('#wd-set-word-btn');
  const previewTiles = Array.from(shell.querySelectorAll('.wd-preview-tile'));
  const setterTitle = shell.querySelector('[data-el="setterTitle"]');

  wordInput?.addEventListener('input', () => {
    const prevLen = draftSecret.length;
    const cleaned = wordInput.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, WORD_LENGTH);
    wordInput.value = cleaned;
    draftSecret = cleaned;
    previewTiles.forEach((tile, i) => {
      const ch = cleaned[i] || '';
      tile.textContent = ch;
      tile.classList.toggle('is-filled', Boolean(ch));
      if (cleaned.length > prevLen && i === cleaned.length - 1) {
        tile.classList.remove('is-pop');
        void tile.offsetWidth;
        tile.classList.add('is-pop');
      }
    });
    if (submitBtn) submitBtn.disabled = cleaned.length !== WORD_LENGTH || isSubmitting;
  });

  clueInput?.addEventListener('input', () => {
    draftClue = clueInput.value.slice(0, 80);
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    const word = draftSecret.trim().toUpperCase();
    if (!/^[A-Z]{5}$/.test(word)) {
      ctxRef?.audio?.error?.();
      ctxRef?.toast?.('Enter exactly 5 letters (A–Z).');
      return;
    }
    isSubmitting = true;
    if (submitBtn) submitBtn.disabled = true;
    const res = await ctxRef.sendAction('set_word', { word, clue: draftClue });
    isSubmitting = false;
    if (res?.ok) {
      draftSecret = '';
      draftClue = '';
    } else if (submitBtn) {
      submitBtn.disabled = false;
    }
  });

  viewKind = 'setter';
  arenaConfigKey = '';
  ui = { shell, setterTitle, wordInput, clueInput, submitBtn, previewTiles };
}

function buildWaitingSetterView(state) {
  const setter = getPlayer(state.setterSeat);
  const maxGuesses = state.maxGuesses || 6;
  const mySeat = state.mySeat === 1 ? 1 : 0;

  containerEl.innerHTML = '';
  const shell = document.createElement('div');
  shell.className = `wd-shell wd-me-${mySeat}`;
  shell.innerHTML = `
    <div class="wd-setter-card">
      <span class="wd-mode-pill">Custom Secret Word</span>
      <h3 data-el="waitingTitle">${escapeHtml(setter.avatar)} ${escapeHtml(setter.name)} is picking a word…</h3>
      <p data-el="waitingSub">Get ready to crack their secret 5-letter word in ${maxGuesses} tries!</p>
      <div class="wd-waiting-dots" aria-hidden="true"><span></span><span></span><span></span></div>
    </div>
  `;

  containerEl.appendChild(shell);
  viewKind = 'waiting';
  arenaConfigKey = '';
  ui = {
    shell,
    waitingTitle: shell.querySelector('[data-el="waitingTitle"]'),
    waitingSub: shell.querySelector('[data-el="waitingSub"]'),
  };
}

function buildArenaView(state) {
  const maxGuesses = state.maxGuesses || 6;
  const isRace = state.mode === 'race';
  const isSetterWatching = state.mode === 'custom' && state.mySeat === state.setterSeat;
  const mySeat = state.mySeat === 1 ? 1 : 0;

  containerEl.innerHTML = '';
  const shell = document.createElement('div');
  shell.className = `wd-shell wd-me-${mySeat}`;

  // Status Bar
  const statusBar = document.createElement('div');
  statusBar.className = 'wd-status-bar';
  const modePill = document.createElement('span');
  modePill.className = 'wd-mode-pill';
  const statusText = document.createElement('span');
  statusText.className = 'wd-status-text';
  statusBar.appendChild(modePill);
  statusBar.appendChild(statusText);
  shell.appendChild(statusBar);

  // Secret Reveal Slot (shown on finish)
  const revealSlot = document.createElement('div');
  revealSlot.className = 'wd-reveal-slot hidden';
  shell.appendChild(revealSlot);

  // Meta Strip (clue + setter's own secret word pill)
  const metaStrip = document.createElement('div');
  metaStrip.className = 'wd-meta-strip hidden';

  const clueBanner = document.createElement('div');
  clueBanner.className = 'wd-clue-banner hidden';
  clueBanner.innerHTML = '<span class="wd-clue-label">Clue</span><span data-el="clueText"></span>';
  const clueText = clueBanner.querySelector('[data-el="clueText"]');

  const secretWatch = document.createElement('div');
  secretWatch.className = 'wd-secret-watch hidden';
  secretWatch.innerHTML = 'Your word: <strong data-el="secretWordText"></strong>';
  const secretWordText = secretWatch.querySelector('[data-el="secretWordText"]');

  metaStrip.appendChild(clueBanner);
  metaStrip.appendChild(secretWatch);
  shell.appendChild(metaStrip);

  // Main Arena (Board + optional Partner Mini-Board)
  const arena = document.createElement('div');
  arena.className = 'wd-arena';

  const boardWrap = document.createElement('div');
  boardWrap.className = 'wd-board-wrap';

  const boardEl = document.createElement('div');
  boardEl.className = 'wd-board';
  boardEl.style.setProperty('--wd-rows', String(maxGuesses));
  boardEl.setAttribute('role', 'grid');
  boardEl.setAttribute('aria-label', 'Word Duel guesses');

  const rowEls = [];
  const tileEls = [];

  for (let r = 0; r < maxGuesses; r += 1) {
    const rowEl = document.createElement('div');
    rowEl.className = 'wd-row';
    rowEl.setAttribute('role', 'row');
    const rowTiles = [];

    for (let c = 0; c < WORD_LENGTH; c += 1) {
      const tile = document.createElement('div');
      tile.className = 'wd-tile';
      tile.style.setProperty('--col-i', String(c));
      tile.setAttribute('role', 'gridcell');
      tile.addEventListener('animationend', (e) => {
        if (e.animationName === 'wdTypePop') {
          tile.classList.remove('is-pop');
        } else if (e.animationName === 'wdTileFlip') {
          tile.classList.remove('is-flip');
        } else if (e.animationName === 'wdWinWave') {
          tile.classList.remove('is-win-wave');
        }
      });
      rowEl.appendChild(tile);
      rowTiles.push(tile);
    }

    boardEl.appendChild(rowEl);
    rowEls.push(rowEl);
    tileEls.push(rowTiles);
  }

  boardWrap.appendChild(boardEl);
  arena.appendChild(boardWrap);

  // Partner Live Mini-Board (Race Mode only)
  let partnerCard = null;
  let partnerNameEl = null;
  let partnerCountEl = null;
  const miniRowEls = [];
  const miniTileEls = [];

  if (isRace) {
    partnerCard = document.createElement('div');
    partnerCard.className = 'wd-partner-card';
    partnerCard.setAttribute('aria-label', 'Partner progress');
    partnerCard.addEventListener('animationend', (e) => {
      if (e.animationName === 'wdPartnerPulse') {
        partnerCard.classList.remove('is-pulse');
      }
    });

    const head = document.createElement('div');
    head.className = 'wd-partner-head';

    const label = document.createElement('span');
    label.className = 'wd-partner-label';
    label.textContent = 'Partner';

    partnerNameEl = document.createElement('span');
    partnerNameEl.className = 'wd-partner-name';

    partnerCountEl = document.createElement('span');
    partnerCountEl.className = 'wd-partner-count';

    head.appendChild(label);
    head.appendChild(partnerNameEl);
    head.appendChild(partnerCountEl);

    const miniGrid = document.createElement('div');
    miniGrid.className = 'wd-mini-grid';
    miniGrid.style.setProperty('--wd-rows', String(maxGuesses));

    for (let r = 0; r < maxGuesses; r += 1) {
      const mRow = document.createElement('div');
      mRow.className = 'wd-mini-row';
      const mTiles = [];
      for (let c = 0; c < WORD_LENGTH; c += 1) {
        const mTile = document.createElement('div');
        mTile.className = 'wd-mini-tile';
        mTile.style.setProperty('--col-i', String(c));
        mTile.addEventListener('animationend', (e) => {
          if (e.animationName === 'wdMiniFlip') {
            mTile.classList.remove('is-mini-flip');
          }
        });
        mRow.appendChild(mTile);
        mTiles.push(mTile);
      }
      miniGrid.appendChild(mRow);
      miniRowEls.push(mRow);
      miniTileEls.push(mTiles);
    }

    partnerCard.appendChild(head);
    partnerCard.appendChild(miniGrid);
    arena.appendChild(partnerCard);
  }

  shell.appendChild(arena);

  // Tactile On-Screen QWERTY Keyboard
  let keyboardEl = null;
  const keyButtons = new Map();

  if (!isSetterWatching) {
    keyboardEl = document.createElement('div');
    keyboardEl.className = 'wd-keyboard';
    keyboardEl.setAttribute('role', 'group');
    keyboardEl.setAttribute('aria-label', 'On-screen keyboard');

    for (const row of KEYBOARD_ROWS) {
      const kbRow = document.createElement('div');
      kbRow.className = 'wd-kb-row';
      for (const key of row) {
        const isWide = key === 'ENTER' || key === 'BACK';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `wd-key${isWide ? ' is-wide' : ''}${key === 'ENTER' ? ' is-enter' : ''}`;
        btn.dataset.key = key;
        btn.setAttribute('aria-label', key === 'BACK' ? 'Backspace' : key);
        btn.textContent = key === 'BACK' ? '⌫' : key;
        btn.addEventListener('click', () => handleKeyInput(key, false));
        kbRow.appendChild(btn);
        keyButtons.set(key, btn);
      }
      keyboardEl.appendChild(kbRow);
    }
    shell.appendChild(keyboardEl);
  }

  // Inline Hint
  const hintEl = document.createElement('div');
  hintEl.className = 'wd-hint';
  shell.appendChild(hintEl);

  containerEl.appendChild(shell);

  viewKind = 'arena';
  arenaConfigKey = `${maxGuesses}|${isRace ? 'race' : 'custom'}|${isSetterWatching ? 'watch' : 'play'}`;
  renderedRevealKey = '';

  ui = {
    shell,
    statusBar,
    modePill,
    statusText,
    revealSlot,
    metaStrip,
    clueBanner,
    clueText,
    secretWatch,
    secretWordText,
    boardEl,
    rowEls,
    tileEls,
    partnerCard,
    partnerNameEl,
    partnerCountEl,
    miniRowEls,
    miniTileEls,
    keyboardEl,
    keyButtons,
    hintEl,
  };
}

/* ---------- Persistent DOM Updates ---------- */

function resetArenaVisuals() {
  if (!ui || viewKind !== 'arena') return;
  for (let r = 0; r < ui.rowEls.length; r += 1) {
    ui.rowEls[r].classList.remove('is-current', 'is-shake');
    for (let c = 0; c < WORD_LENGTH; c += 1) {
      const tile = ui.tileEls[r][c];
      tile.textContent = '';
      tile.className = 'wd-tile';
    }
  }
  for (let r = 0; r < ui.miniRowEls.length; r += 1) {
    ui.miniRowEls[r].classList.remove('is-new');
    for (let c = 0; c < WORD_LENGTH; c += 1) {
      ui.miniTileEls[r][c].className = 'wd-mini-tile';
    }
  }
  for (const btn of ui.keyButtons.values()) {
    btn.classList.remove('is-correct', 'is-present', 'is-absent', 'is-ready', 'is-pressed');
  }
  renderedRevealKey = '';
}

function updateRevealCard(state) {
  if (!ui?.revealSlot) return;
  if (state.status !== 'finished' || !state.secretWord) {
    ui.revealSlot.classList.add('hidden');
    ui.revealSlot.innerHTML = '';
    renderedRevealKey = '';
    return;
  }

  const key = `${state.secretWord}|${state.clue || ''}|${state.winnerSeat}|${state.isTie}`;
  if (key === renderedRevealKey) return;
  renderedRevealKey = key;

  const tiles = state.secretWord
    .split('')
    .map((ch, i) => `<div class="wd-reveal-tile" style="--col-i:${i};">${escapeHtml(ch)}</div>`)
    .join('');

  ui.revealSlot.innerHTML = `
    <div class="wd-reveal-card">
      <div class="wd-reveal-label">The secret word was</div>
      <div class="wd-reveal-tiles">${tiles}</div>
      ${state.clue ? `<div class="wd-clue-banner"><span class="wd-clue-label">Clue</span><span>${escapeHtml(state.clue)}</span></div>` : ''}
    </div>
  `;
  ui.revealSlot.classList.remove('hidden');
}

function render(isInitialMount = false) {
  if (!containerEl || !gameState) return;
  const s = gameState;
  const maxGuesses = s.maxGuesses || 6;
  const mySeat = s.mySeat === 1 ? 1 : 0;

  // Custom mode: word setting phase
  if (s.mode === 'custom' && s.phase === 'set_word') {
    const isSetter = s.mySeat === s.setterSeat;
    if (isSetter) {
      if (viewKind !== 'setter') {
        buildSetterView(s);
      } else if (ui?.setterTitle) {
        const guesser = getPlayer(s.guesserSeat);
        ui.shell.className = `wd-shell wd-me-${mySeat}`;
        ui.setterTitle.textContent = `Set a word for ${guesser.avatar} ${guesser.name}`;
      }
    } else {
      if (viewKind !== 'waiting') {
        buildWaitingSetterView(s);
      } else if (ui?.waitingTitle) {
        const setter = getPlayer(s.setterSeat);
        ui.shell.className = `wd-shell wd-me-${mySeat}`;
        ui.waitingTitle.textContent = `${setter.avatar} ${setter.name} is picking a word…`;
        ui.waitingSub.textContent = `Get ready to crack their secret 5-letter word in ${maxGuesses} tries!`;
      }
    }
    return;
  }

  // Arena phase (guessing or finished)
  const isRace = s.mode === 'race';
  const isSetterWatching = s.mode === 'custom' && s.mySeat === s.setterSeat;
  const targetConfigKey = `${maxGuesses}|${isRace ? 'race' : 'custom'}|${isSetterWatching ? 'watch' : 'play'}`;
  const rebuiltArena = viewKind !== 'arena' || arenaConfigKey !== targetConfigKey;

  if (rebuiltArena) {
    buildArenaView(s);
  } else {
    ui.shell.className = `wd-shell wd-me-${mySeat}`;
  }

  const guesser = getPlayer(s.guesserSeat);
  const displayGuesses = getDisplayGuesses(s);

  // Status bar
  ui.modePill.textContent = isRace ? 'Race Mode' : 'Custom Mode';
  ui.statusBar.classList.toggle('is-finished', s.status === 'finished');
  ui.statusBar.classList.toggle('is-win', s.status === 'finished' && !s.isTie && s.winnerSeat === s.mySeat);

  let statusText = '';
  if (s.status === 'finished') {
    statusText = s.isTie ? 'Round ended in a tie' : (s.winnerSeat === s.mySeat ? 'You won this round!' : 'Round complete');
  } else if (isRace) {
    if (s.myExhausted) statusText = 'Out of tries — watching partner finish…';
    else statusText = `First to crack it wins · ${s.myGuesses.length}/${maxGuesses} tries`;
  } else if (isSetterWatching) {
    statusText = `Watching ${guesser.name} guess · ${displayGuesses.length}/${maxGuesses}`;
  } else {
    statusText = `Crack the secret word · ${s.myGuesses.length}/${maxGuesses} tries`;
  }
  ui.statusText.textContent = statusText;

  // Reveal card on finish
  updateRevealCard(s);

  // Clue + Setter secret word pills
  const showClue = s.status !== 'finished' && Boolean(s.clue);
  const showSecret = s.status !== 'finished' && isSetterWatching && Boolean(s.secretWord);
  ui.clueBanner.classList.toggle('hidden', !showClue);
  if (showClue) ui.clueText.textContent = s.clue;
  ui.secretWatch.classList.toggle('hidden', !showSecret);
  if (showSecret) ui.secretWordText.textContent = s.secretWord;
  ui.metaStrip.classList.toggle('hidden', !showClue && !showSecret);

  // Submitted rows: populate immediately on mount/rebuild, or animate ONLY newly added rows
  const hasNewSubmittedRows = !isInitialMount && !rebuiltArena && displayGuesses.length > revealedMyRows;
  let solvedRowToWave = -1;

  for (let r = 0; r < displayGuesses.length; r += 1) {
    const submitted = displayGuesses[r];
    const rowEl = ui.rowEls[r];
    if (!rowEl || !submitted) continue;

    rowEl.classList.remove('is-current', 'is-shake');
    const shouldFlip = hasNewSubmittedRows && r >= revealedMyRows;
    const isRowSolved = (submitted.pattern || []).length === WORD_LENGTH
      && submitted.pattern.every((st) => st === 'correct');

    if (shouldFlip && isRowSolved) {
      solvedRowToWave = r;
    }

    for (let c = 0; c < WORD_LENGTH; c += 1) {
      const tile = ui.tileEls[r][c];
      const ch = submitted.word?.[c] || '';
      const status = submitted.pattern?.[c] || 'absent';

      tile.textContent = ch;
      tile.classList.remove('is-active-row', 'is-filled', 'is-cursor', 'is-pop');
      tile.classList.toggle('is-correct', status === 'correct');
      tile.classList.toggle('is-present', status === 'present');
      tile.classList.toggle('is-absent', status === 'absent');

      if (shouldFlip) {
        tile.classList.remove('is-flip', 'is-win-wave');
        void tile.offsetWidth;
        tile.classList.add('is-flip');
      } else if (isInitialMount || rebuiltArena) {
        tile.classList.remove('is-flip', 'is-win-wave');
      }
    }
  }

  // Trigger celebratory wave on winning row right after its 3D flip finishes
  if (solvedRowToWave >= 0) {
    if (winWaveTimer) clearTimeout(winWaveTimer);
    const targetRow = solvedRowToWave;
    const waveDelay = (WORD_LENGTH - 1) * FLIP_STEP_MS + FLIP_DURATION_MS - 60;
    winWaveTimer = setTimeout(() => {
      const tiles = ui?.tileEls?.[targetRow];
      if (!tiles) return;
      tiles.forEach((t) => {
        t.classList.remove('is-flip', 'is-win-wave');
        void t.offsetWidth;
        t.classList.add('is-win-wave');
      });
      winWaveTimer = null;
    }, waveDelay);
  }

  // Update active typing row & remaining blank rows
  syncActiveRow();

  // Partner Live Mini-Board (Race Mode)
  if (isRace && ui.partnerCard) {
    const oppSeat = s.mySeat === 0 ? 1 : 0;
    const partner = getPlayer(oppSeat);
    const progress = s.opponentProgress || [];

    ui.partnerNameEl.textContent = `${partner.avatar} ${partner.name}`;

    let oppStatus = `${s.opponentGuessCount || 0}/${maxGuesses}`;
    if (s.opponentSolved) oppStatus = `Solved in ${s.opponentGuessCount}!`;
    else if (s.opponentExhausted) oppStatus = 'Out of tries';
    ui.partnerCountEl.textContent = oppStatus;
    ui.partnerCard.classList.toggle('is-solved', Boolean(s.opponentSolved));

    const hasNewOppRows = !isInitialMount && !rebuiltArena && progress.length > revealedOppRows;

    for (let r = 0; r < maxGuesses; r += 1) {
      const pattern = progress[r];
      const mRow = ui.miniRowEls[r];
      if (!mRow) continue;
      const shouldMiniFlip = hasNewOppRows && r >= revealedOppRows && Boolean(pattern);

      for (let c = 0; c < WORD_LENGTH; c += 1) {
        const mTile = ui.miniTileEls[r][c];
        const status = pattern ? pattern[c] : '';
        mTile.classList.toggle('is-correct', status === 'correct');
        mTile.classList.toggle('is-present', status === 'present');
        mTile.classList.toggle('is-absent', status === 'absent');
        if (shouldMiniFlip) {
          mTile.classList.remove('is-mini-flip');
          void mTile.offsetWidth;
          mTile.classList.add('is-mini-flip');
        } else if (!pattern || isInitialMount || rebuiltArena) {
          mTile.classList.remove('is-mini-flip');
        }
      }
    }

    if (hasNewOppRows) {
      ui.partnerCard.classList.remove('is-pulse');
      void ui.partnerCard.offsetWidth;
      ui.partnerCard.classList.add('is-pulse');
    }
  }

  // Keyboard colors: sync smoothly after flip completes on new guess, immediately otherwise
  if (ui.keyButtons.size > 0) {
    syncKeyboardAvailability();
    if (hasNewSubmittedRows) {
      if (keyRevealTimer) clearTimeout(keyRevealTimer);
      const snapshotGuesses = displayGuesses;
      keyRevealTimer = setTimeout(() => {
        syncKeyboardStates(snapshotGuesses);
        keyRevealTimer = null;
      }, (WORD_LENGTH - 1) * FLIP_STEP_MS + 240);
    } else {
      syncKeyboardStates(displayGuesses);
    }
  }

  // Hint
  const hintText = canTypeGuess()
    ? 'Type on your keyboard or tap below · Press Enter to submit'
    : '';
  ui.hintEl.textContent = hintText;
  ui.hintEl.classList.toggle('hidden', !hintText);

  revealedMyRows = displayGuesses.length;
  revealedOppRows = (s.opponentProgress || []).length;
}

function handleFinishFeedback(state) {
  if (!state || state.status !== 'finished') {
    lastFinishKey = '';
    return;
  }
  const finishKey = `${state.mode}|${state.secretWord}|${state.winnerSeat}|${state.isTie}|${state.myGuesses?.length}|${state.opponentGuessCount}`;
  if (finishKey === lastFinishKey) return;
  lastFinishKey = finishKey;

  if (state.isTie) {
    ctxRef?.audio?.tie?.();
  } else if (state.winnerSeat === state.mySeat) {
    ctxRef?.audio?.win?.();
    ctxRef?.confetti?.(90);
  } else {
    ctxRef?.audio?.lose?.();
  }
}

function onPhysicalKeyDown(e) {
  if (!canTypeGuess() || isSubmitting) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  const target = e.target;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
    return;
  }

  if (e.key === 'Enter') {
    e.preventDefault();
    handleKeyInput('ENTER', true);
  } else if (e.key === 'Backspace') {
    e.preventDefault();
    handleKeyInput('BACK', true);
  } else if (/^[a-zA-Z]$/.test(e.key)) {
    e.preventDefault();
    handleKeyInput(e.key.toUpperCase(), true);
  }
}

export default {
  mount(container, ctx, state) {
    clearTimers();
    containerEl = container;
    ctxRef = ctx;
    gameState = state;
    currentInput = '';
    draftSecret = '';
    draftClue = '';
    isSubmitting = false;
    viewKind = null;
    arenaConfigKey = '';
    renderedRevealKey = '';
    ui = null;

    revealedMyRows = getDisplayGuesses(state).length;
    revealedOppRows = state?.opponentProgress?.length || 0;
    lastFinishKey = state?.status === 'finished'
      ? `${state.mode}|${state.secretWord}|${state.winnerSeat}|${state.isTie}|${state.myGuesses?.length}|${state.opponentGuessCount}`
      : '';

    if (keydownHandler) {
      window.removeEventListener('keydown', keydownHandler);
    }
    keydownHandler = onPhysicalKeyDown;
    window.addEventListener('keydown', keydownHandler);

    render(true);
  },

  update(state, event, ctx) {
    const prevPhase = gameState?.phase;
    const prevMode = gameState?.mode;
    const prevStatus = gameState?.status;
    ctxRef = ctx || ctxRef;
    gameState = state;

    const myCount = getDisplayGuesses(state).length;
    const oppCount = state?.opponentProgress?.length || 0;

    // Detect fresh round / rematch reset
    const isReset =
      myCount < revealedMyRows ||
      oppCount < revealedOppRows ||
      (prevPhase === 'finished' && state?.phase !== 'finished') ||
      (prevStatus === 'finished' && state?.status !== 'finished') ||
      (prevMode && state?.mode && prevMode !== state.mode);

    if (isReset) {
      clearTimers();
      currentInput = '';
      draftSecret = '';
      draftClue = '';
      revealedMyRows = 0;
      revealedOppRows = 0;
      resetArenaVisuals();
    } else if (myCount > revealedMyRows) {
      // Clear active input right when our own guess lands so the next row is immediately clean
      currentInput = '';
    }

    if (event?.type === 'word_set') {
      ctxRef?.audio?.score?.();
    } else if (event?.type === 'guess' && state?.status !== 'finished') {
      if (event.seat === state?.mySeat) {
        ctxRef?.audio?.pop?.();
      } else {
        ctxRef?.audio?.drop?.();
      }
    }

    handleFinishFeedback(state);
    render(false);
  },

  unmount() {
    clearTimers();
    if (keydownHandler) {
      window.removeEventListener('keydown', keydownHandler);
      keydownHandler = null;
    }
    containerEl = null;
    ctxRef = null;
    gameState = null;
    currentInput = '';
    draftSecret = '';
    draftClue = '';
    isSubmitting = false;
    viewKind = null;
    arenaConfigKey = '';
    renderedRevealKey = '';
    revealedMyRows = 0;
    revealedOppRows = 0;
    ui = null;
  },
};
