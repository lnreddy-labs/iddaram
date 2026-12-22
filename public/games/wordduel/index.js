/* Word Duel (1v1 Wordle) client plugin for Iddaram */

const WORD_LENGTH = 5;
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
let lastMyGuessCount = 0;
let lastOppGuessCount = 0;
let animateMyRow = -1;
let animateOppRow = -1;
let keydownHandler = null;
let shakeTimer = null;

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

function triggerShake() {
  const rowEl = containerEl?.querySelector('.wd-row.is-current');
  if (!rowEl) return;
  rowEl.classList.remove('is-shake');
  void rowEl.offsetWidth;
  rowEl.classList.add('is-shake');
  if (shakeTimer) clearTimeout(shakeTimer);
  shakeTimer = setTimeout(() => {
    rowEl.classList.remove('is-shake');
  }, 460);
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
  render();
  const res = await ctxRef.sendAction('guess', { word });
  isSubmitting = false;

  if (res?.ok) {
    currentInput = '';
  } else {
    triggerShake();
  }
  render();
}

function handleKeyInput(key) {
  if (!canTypeGuess() || isSubmitting) return;

  if (key === 'ENTER') {
    submitGuess();
    return;
  }

  if (key === 'BACK' || key === 'BACKSPACE') {
    if (currentInput.length > 0) {
      currentInput = currentInput.slice(0, -1);
      ctxRef?.audio?.click?.();
      renderBoardAndKeysOnly();
    }
    return;
  }

  if (/^[A-Z]$/.test(key) && currentInput.length < WORD_LENGTH) {
    currentInput += key;
    ctxRef?.audio?.click?.();
    renderBoardAndKeysOnly();
  }
}

function buildRevealHtml(state) {
  if (state.status !== 'finished' || !state.secretWord) return '';
  const tiles = state.secretWord
    .split('')
    .map((ch) => `<div class="wd-reveal-tile">${escapeHtml(ch)}</div>`)
    .join('');
  return `
    <div class="wd-reveal-card">
      <div class="wd-reveal-label">The secret word was</div>
      <div class="wd-reveal-tiles">${tiles}</div>
      ${state.clue ? `<div class="wd-clue-banner"><span class="wd-clue-label">Clue</span><span>${escapeHtml(state.clue)}</span></div>` : ''}
    </div>
  `;
}

function buildBoardHtml(guesses, maxGuesses, interactive) {
  const rows = [];
  for (let r = 0; r < maxGuesses; r += 1) {
    const submitted = guesses[r];
    const isCurrent = interactive && r === guesses.length;
    const isFlipping = r === animateMyRow && Boolean(submitted);

    const tiles = [];
    for (let c = 0; c < WORD_LENGTH; c += 1) {
      if (submitted) {
        const ch = submitted.word?.[c] || '';
        const status = submitted.pattern?.[c] || 'absent';
        tiles.push(
          `<div class="wd-tile is-${status}${isFlipping ? ' is-flip' : ''}" style="--col-i:${c};">${escapeHtml(ch)}</div>`
        );
      } else if (isCurrent) {
        const ch = currentInput[c] || '';
        tiles.push(
          `<div class="wd-tile is-active-row${ch ? ' is-filled' : ''}">${escapeHtml(ch)}</div>`
        );
      } else {
        tiles.push('<div class="wd-tile"></div>');
      }
    }
    rows.push(`<div class="wd-row${isCurrent ? ' is-current' : ''}">${tiles.join('')}</div>`);
  }
  return `<div class="wd-board" style="--wd-rows:${maxGuesses};">${rows.join('')}</div>`;
}

function buildPartnerProgressHtml(state) {
  const oppSeat = state.mySeat === 0 ? 1 : 0;
  const partner = getPlayer(oppSeat);
  const progress = state.opponentProgress || [];
  const maxGuesses = state.maxGuesses || 6;

  const rows = [];
  for (let r = 0; r < maxGuesses; r += 1) {
    const pattern = progress[r];
    const isNew = r === animateOppRow && Boolean(pattern);
    const tiles = [];
    for (let c = 0; c < WORD_LENGTH; c += 1) {
      const status = pattern ? pattern[c] : '';
      tiles.push(`<div class="wd-mini-tile${status ? ` is-${status}` : ''}"></div>`);
    }
    rows.push(`<div class="wd-mini-row${isNew ? ' is-new' : ''}">${tiles.join('')}</div>`);
  }

  let statusText = `${state.opponentGuessCount || 0}/${maxGuesses}`;
  if (state.opponentSolved) statusText = `Solved in ${state.opponentGuessCount}!`;
  else if (state.opponentExhausted) statusText = 'Out of tries';

  return `
    <div class="wd-partner-card" aria-label="Partner progress">
      <div class="wd-partner-head">
        <span class="wd-partner-label">Partner</span>
        <span class="wd-partner-name">${escapeHtml(partner.avatar)} ${escapeHtml(partner.name)}</span>
        <span class="wd-partner-count">${escapeHtml(statusText)}</span>
      </div>
      <div class="wd-mini-grid" style="--wd-rows:${maxGuesses};">${rows.join('')}</div>
    </div>
  `;
}

function buildKeyboardHtml(guesses) {
  const keyStates = computeKeyStates(guesses);
  const enabled = canTypeGuess() && !isSubmitting;

  return `
    <div class="wd-keyboard" role="group" aria-label="On-screen keyboard">
      ${KEYBOARD_ROWS.map((row) => `
        <div class="wd-kb-row">
          ${row.map((key) => {
            const isWide = key === 'ENTER' || key === 'BACK';
            const cls = keyStates[key] ? ` is-${keyStates[key]}` : '';
            const label = key === 'BACK' ? '⌫' : key;
            const aria = key === 'BACK' ? 'Backspace' : key;
            return `<button type="button" class="wd-key${isWide ? ' is-wide' : ''}${cls}" data-key="${key}" aria-label="${aria}" ${enabled ? '' : 'disabled'}>${label}</button>`;
          }).join('')}
        </div>
      `).join('')}
    </div>
  `;
}

function renderBoardAndKeysOnly() {
  if (!containerEl || !gameState) return;
  animateMyRow = -1;
  const boardWrap = containerEl.querySelector('#wd-board-slot');
  if (boardWrap) {
    const isSetterWatching = gameState.mode === 'custom' && gameState.mySeat === gameState.setterSeat;
    const displayGuesses = isSetterWatching ? (gameState.guesserGuesses || []) : (gameState.myGuesses || []);
    boardWrap.innerHTML = buildBoardHtml(displayGuesses, gameState.maxGuesses || 6, canTypeGuess());
  }
}

function bindBoardEvents() {
  containerEl?.querySelectorAll('.wd-key').forEach((btn) => {
    btn.addEventListener('click', () => {
      handleKeyInput(btn.dataset.key);
    });
  });

  const setterForm = containerEl?.querySelector('#wd-setter-form');
  if (setterForm) {
    const wordInput = setterForm.querySelector('#wd-secret-input');
    const clueInput = setterForm.querySelector('#wd-clue-input');
    const previewTiles = setterForm.querySelectorAll('.wd-preview-tile');
    const submitBtn = setterForm.querySelector('#wd-set-word-btn');

    wordInput?.addEventListener('input', () => {
      const cleaned = wordInput.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, WORD_LENGTH);
      wordInput.value = cleaned;
      draftSecret = cleaned;
      previewTiles.forEach((tile, i) => {
        const ch = cleaned[i] || '';
        tile.textContent = ch;
        tile.classList.toggle('is-filled', Boolean(ch));
      });
      if (submitBtn) submitBtn.disabled = cleaned.length !== WORD_LENGTH || isSubmitting;
    });

    clueInput?.addEventListener('input', () => {
      draftClue = clueInput.value.slice(0, 80);
    });

    setterForm.addEventListener('submit', async (e) => {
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
  }
}

function render() {
  if (!containerEl || !gameState) return;
  const s = gameState;
  const maxGuesses = s.maxGuesses || 6;

  // Custom mode setter phase
  if (s.mode === 'custom' && s.phase === 'set_word') {
    const isSetter = s.mySeat === s.setterSeat;
    const setter = getPlayer(s.setterSeat);
    const guesser = getPlayer(s.guesserSeat);

    if (isSetter) {
      const preview = Array.from({ length: WORD_LENGTH }, (_, i) => {
        const ch = draftSecret[i] || '';
        return `<div class="wd-preview-tile${ch ? ' is-filled' : ''}">${escapeHtml(ch)}</div>`;
      }).join('');

      containerEl.innerHTML = `
        <div class="wd-shell">
          <div class="wd-setter-card">
            <span class="wd-mode-pill">Custom Secret Word</span>
            <h3>Set a word for ${escapeHtml(guesser.avatar)} ${escapeHtml(guesser.name)}</h3>
            <p>Pick any 5-letter word (inside jokes welcome!) and an optional clue.</p>
            <div class="wd-preview-row">${preview}</div>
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
        </div>
      `;
    } else {
      containerEl.innerHTML = `
        <div class="wd-shell">
          <div class="wd-setter-card">
            <span class="wd-mode-pill">Custom Secret Word</span>
            <h3>${escapeHtml(setter.avatar)} ${escapeHtml(setter.name)} is picking a word…</h3>
            <p>Get ready to crack their secret 5-letter word in ${maxGuesses} tries!</p>
            <div class="wd-waiting-dots" aria-hidden="true"><span></span><span></span><span></span></div>
          </div>
        </div>
      `;
    }
    bindBoardEvents();
    return;
  }

  // Guessing or finished phase
  const isRace = s.mode === 'race';
  const isSetterWatching = s.mode === 'custom' && s.mySeat === s.setterSeat;
  const guesser = getPlayer(s.guesserSeat);
  const displayGuesses = isSetterWatching ? (s.guesserGuesses || []) : (s.myGuesses || []);

  let statusText = '';
  if (s.status === 'finished') {
    statusText = s.isTie ? 'Round ended in a tie' : 'Round complete';
  } else if (isRace) {
    if (s.myExhausted) statusText = 'Out of tries — watching partner finish…';
    else statusText = `First to crack it wins · ${s.myGuesses.length}/${maxGuesses} tries`;
  } else if (isSetterWatching) {
    statusText = `Watching ${guesser.name} guess · ${displayGuesses.length}/${maxGuesses}`;
  } else {
    statusText = `Crack the secret word · ${s.myGuesses.length}/${maxGuesses} tries`;
  }

  const clueHtml = s.status !== 'finished' && s.clue
    ? `<div class="wd-clue-banner"><span class="wd-clue-label">Clue</span><span>${escapeHtml(s.clue)}</span></div>`
    : '';

  const secretWatchHtml = s.status !== 'finished' && isSetterWatching && s.secretWord
    ? `<div class="wd-secret-watch">Your word: <strong>${escapeHtml(s.secretWord)}</strong></div>`
    : '';

  const hintText = canTypeGuess()
    ? 'Type on your keyboard or tap below · Press Enter to submit'
    : '';

  containerEl.innerHTML = `
    <div class="wd-shell">
      <div class="wd-status-bar">
        <span class="wd-mode-pill">${isRace ? 'Race Mode' : 'Custom Mode'}</span>
        <span class="wd-status-text">${escapeHtml(statusText)}</span>
      </div>
      ${buildRevealHtml(s)}
      ${clueHtml}
      ${secretWatchHtml}
      <div class="wd-arena">
        <div class="wd-board-wrap">
          <div id="wd-board-slot">${buildBoardHtml(displayGuesses, maxGuesses, canTypeGuess())}</div>
        </div>
        ${isRace ? buildPartnerProgressHtml(s) : ''}
      </div>
      ${isSetterWatching ? '' : buildKeyboardHtml(displayGuesses)}
      ${hintText ? `<div class="wd-hint">${escapeHtml(hintText)}</div>` : ''}
    </div>
  `;

  bindBoardEvents();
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
    handleKeyInput('ENTER');
  } else if (e.key === 'Backspace') {
    e.preventDefault();
    handleKeyInput('BACK');
  } else if (/^[a-zA-Z]$/.test(e.key)) {
    e.preventDefault();
    handleKeyInput(e.key.toUpperCase());
  }
}

export default {
  mount(container, ctx, state) {
    containerEl = container;
    ctxRef = ctx;
    gameState = state;
    currentInput = '';
    draftSecret = '';
    draftClue = '';
    isSubmitting = false;
    animateMyRow = -1;
    animateOppRow = -1;
    lastMyGuessCount = state?.mode === 'custom' && state?.mySeat === state?.setterSeat
      ? (state?.guesserGuesses?.length || 0)
      : (state?.myGuesses?.length || 0);
    lastOppGuessCount = state?.opponentGuessCount || 0;
    lastFinishKey = state?.status === 'finished'
      ? `${state.mode}|${state.secretWord}|${state.winnerSeat}|${state.isTie}|${state.myGuesses?.length}|${state.opponentGuessCount}`
      : '';

    if (keydownHandler) {
      window.removeEventListener('keydown', keydownHandler);
    }
    keydownHandler = onPhysicalKeyDown;
    window.addEventListener('keydown', keydownHandler);

    render();
  },

  update(state, event, ctx) {
    const prevPhase = gameState?.phase;
    ctxRef = ctx || ctxRef;
    gameState = state;

    const isSetterWatching = state?.mode === 'custom' && state?.mySeat === state?.setterSeat;
    const myCount = isSetterWatching
      ? (state?.guesserGuesses?.length || 0)
      : (state?.myGuesses?.length || 0);
    const oppCount = state?.opponentGuessCount || 0;

    // Detect fresh round/rematch reset
    if (myCount < lastMyGuessCount || (prevPhase === 'finished' && state?.phase !== 'finished')) {
      currentInput = '';
      draftSecret = '';
      draftClue = '';
      animateMyRow = -1;
      animateOppRow = -1;
    } else {
      animateMyRow = myCount > lastMyGuessCount ? myCount - 1 : -1;
      animateOppRow = oppCount > lastOppGuessCount ? oppCount - 1 : -1;
    }

    lastMyGuessCount = myCount;
    lastOppGuessCount = oppCount;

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
    render();
    animateMyRow = -1;
    animateOppRow = -1;
  },

  unmount() {
    if (keydownHandler) {
      window.removeEventListener('keydown', keydownHandler);
      keydownHandler = null;
    }
    if (shakeTimer) {
      clearTimeout(shakeTimer);
      shakeTimer = null;
    }
    containerEl = null;
    ctxRef = null;
    gameState = null;
    currentInput = '';
    draftSecret = '';
    draftClue = '';
    isSubmitting = false;
  },
};
