const DECK_LABELS = {
  cozy: 'Cozy Café',
  animals: 'Cute Animals',
  food: 'Tasty Snacks',
  wardrobe: 'Wardrobe & Glam',
  numbers: 'Numbers',
  travel: 'Travel & Places',
  nature: 'Flowers & Nature',
};

const DECK_CRESTS = {
  cozy: '✦',
  animals: '🐾',
  food: '★',
  wardrobe: '💎',
  numbers: '#',
  travel: '✈',
  nature: '✿',
};

const MISMATCH_HOLD_MS = 900;
const SYMBOL_CLEAR_DELAY_MS = 240;
const MATCH_POP_MS = 800;

let rootEl = null;
let ui = null;
let latestState = null;
let latestCtx = null;

let renderedBoardKey = null;
let pendingFlipIndex = null;
let lastHandledPairKey = null;
let lastAudioEventKey = null;

let mismatchReveal = null; // { indices: [a, b], symbols: [symA, symB] }
let mismatchTimer = null;
let dealCleanupTimer = null;
let justMatchedSet = new Set();
let matchPopTimer = null;
const symbolClearTimers = new Map();

function getPlayerInfo(players, seat) {
  return players?.[seat] || { seat, name: `Player ${seat + 1}`, avatar: seat === 0 ? '🦊' : '🐰' };
}

function getPairKey(lp) {
  if (!lp) return null;
  return `${lp.seq ?? ''}:${lp.ts ?? ''}:${Array.isArray(lp.indices) ? lp.indices.join(',') : ''}`;
}

function clearAllTimers() {
  if (mismatchTimer) {
    clearTimeout(mismatchTimer);
    mismatchTimer = null;
  }
  if (dealCleanupTimer) {
    clearTimeout(dealCleanupTimer);
    dealCleanupTimer = null;
  }
  if (matchPopTimer) {
    clearTimeout(matchPopTimer);
    matchPopTimer = null;
  }
  for (const timer of symbolClearTimers.values()) {
    clearTimeout(timer);
  }
  symbolClearTimers.clear();
}

function cancelMismatchReveal() {
  if (mismatchTimer) {
    clearTimeout(mismatchTimer);
    mismatchTimer = null;
  }
  mismatchReveal = null;
}

function scheduleSymbolClear(idx, symbolEl) {
  if (symbolClearTimers.has(idx)) {
    clearTimeout(symbolClearTimers.get(idx));
  }
  const timer = setTimeout(() => {
    symbolClearTimers.delete(idx);
    if (!ui || !latestState) return;
    const card = latestState.cards?.[idx];
    const isFlippedNow = (latestState.flippedIndices || []).includes(idx);
    const inReveal = mismatchReveal && mismatchReveal.indices.includes(idx);
    const visible = latestState.status === 'finished' || card?.matchedBy !== null || isFlippedNow || inReveal;
    if (!visible && symbolEl) {
      symbolEl.textContent = '';
    }
  }, SYMBOL_CLEAR_DELAY_MS);
  symbolClearTimers.set(idx, timer);
}

function buildShell(container) {
  container.innerHTML = `
    <div class="mm-root">
      <!-- Turn & Streak Status Banner -->
      <div class="mm-status-banner" data-el="statusBanner">
        <div class="mm-turn-area">
          <div class="mm-badge-row">
            <span class="mm-turn-badge" data-el="turnBadge">Your Turn</span>
            <span class="mm-streak-pill hidden" data-el="activeStreakPill">🔥 Streak x2</span>
          </div>
          <p class="mm-turn-instruction" data-el="turnInstruction">Flip two cards to find a matching pair!</p>
        </div>

        <div class="mm-last-pair" data-el="lastPairArea">
          <div class="mm-last-pair-cards" data-el="lastPairCards">
            <span class="mm-mini-card is-empty">?</span>
            <span class="mm-mini-card is-empty">?</span>
          </div>
          <span class="mm-last-pair-note" data-el="lastPairNote">First flip of the round</span>
        </div>
      </div>

      <!-- Duo Scoreboard Strip -->
      <div class="mm-scoreboard">
        <div class="mm-player-card mm-player-p0" data-el="p0Card">
          <div class="mm-player-main">
            <span class="mm-avatar" data-el="p0Avatar">🦊</span>
            <div class="mm-player-text">
              <div class="mm-player-name-row">
                <strong class="mm-player-name" data-el="p0Name">Player 1</strong>
                <span class="mm-you-tag hidden" data-el="p0YouTag">You</span>
              </div>
              <div class="mm-player-meta">
                <span class="mm-streak-badge hidden" data-el="p0Streak">🔥 Streak x2</span>
                <span class="mm-best-streak" data-el="p0Best">Best streak: 0</span>
              </div>
            </div>
          </div>
          <div class="mm-score-box">
            <span class="mm-score-val" data-el="p0Score">0</span>
            <span class="mm-score-lbl">pairs</span>
          </div>
        </div>

        <div class="mm-center-progress">
          <div class="mm-pairs-pill" data-el="pairsPill">0 / 8 pairs</div>
          <div class="mm-deck-meta" data-el="deckMeta">4×4 · Cozy Café</div>
          <div class="mm-progress-track">
            <div class="mm-progress-fill" data-el="progressFill" style="width: 0%"></div>
          </div>
        </div>

        <div class="mm-player-card mm-player-p1" data-el="p1Card">
          <div class="mm-player-main">
            <span class="mm-avatar" data-el="p1Avatar">🐰</span>
            <div class="mm-player-text">
              <div class="mm-player-name-row">
                <strong class="mm-player-name" data-el="p1Name">Player 2</strong>
                <span class="mm-you-tag hidden" data-el="p1YouTag">You</span>
              </div>
              <div class="mm-player-meta">
                <span class="mm-streak-badge hidden" data-el="p1Streak">🔥 Streak x2</span>
                <span class="mm-best-streak" data-el="p1Best">Best streak: 0</span>
              </div>
            </div>
          </div>
          <div class="mm-score-box">
            <span class="mm-score-val" data-el="p1Score">0</span>
            <span class="mm-score-lbl">pairs</span>
          </div>
        </div>
      </div>

      <!-- 3D Card Table -->
      <div class="mm-board-card">
        <div class="mm-grid" data-el="grid" role="grid" aria-label="Memory Match Card Board"></div>
      </div>
    </div>
  `;

  const q = (name) => container.querySelector(`[data-el="${name}"]`);
  return {
    root: container.querySelector('.mm-root'),
    statusBanner: q('statusBanner'),
    turnBadge: q('turnBadge'),
    activeStreakPill: q('activeStreakPill'),
    turnInstruction: q('turnInstruction'),
    lastPairArea: q('lastPairArea'),
    lastPairCards: q('lastPairCards'),
    lastPairNote: q('lastPairNote'),

    p0Card: q('p0Card'),
    p0Avatar: q('p0Avatar'),
    p0Name: q('p0Name'),
    p0YouTag: q('p0YouTag'),
    p0Streak: q('p0Streak'),
    p0Best: q('p0Best'),
    p0Score: q('p0Score'),

    p1Card: q('p1Card'),
    p1Avatar: q('p1Avatar'),
    p1Name: q('p1Name'),
    p1YouTag: q('p1YouTag'),
    p1Streak: q('p1Streak'),
    p1Best: q('p1Best'),
    p1Score: q('p1Score'),

    pairsPill: q('pairsPill'),
    deckMeta: q('deckMeta'),
    progressFill: q('progressFill'),
    grid: q('grid'),
  };
}

function ensureGrid(state) {
  const cards = state.cards || [];
  const boardKey = `${state.roundNumber || 1}:${state.gridSize}:${state.deck}:${cards.length}`;
  if (renderedBoardKey === boardKey) return false;

  renderedBoardKey = boardKey;
  cancelMismatchReveal();
  if (dealCleanupTimer) {
    clearTimeout(dealCleanupTimer);
    dealCleanupTimer = null;
  }
  justMatchedSet = new Set();
  for (const timer of symbolClearTimers.values()) clearTimeout(timer);
  symbolClearTimers.clear();

  const gridEl = ui.grid;
  gridEl.innerHTML = '';
  gridEl.className = `mm-grid mm-grid-${state.gridSize || '4x4'} mm-deck-${state.deck || 'cozy'}`;
  gridEl.style.setProperty('--mm-cols', String(state.cols || 4));
  gridEl.style.setProperty('--mm-rows', String(state.rows || 4));

  const crest = DECK_CRESTS[state.deck] || '✦';
  const shouldDeal = (state.turnCount || 0) === 0 && (state.flippedIndices || []).length === 0;
  let maxDealDelay = 0;

  cards.forEach((card, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mm-card';
    btn.dataset.idx = String(idx);
    btn.setAttribute('role', 'gridcell');

    if (shouldDeal) {
      btn.classList.add('is-deal-in');
      const step = cards.length >= 36 ? 12 : 20;
      const delayMs = Math.min(idx * step, 420);
      maxDealDelay = Math.max(maxDealDelay, delayMs);
      btn.style.animationDelay = `${delayMs}ms`;
      btn.addEventListener(
        'animationend',
        () => {
          btn.classList.remove('is-deal-in');
          btn.style.animationDelay = '';
        },
        { once: true }
      );
    }

    const inner = document.createElement('span');
    inner.className = 'mm-card-inner';

    const back = document.createElement('span');
    back.className = 'mm-card-face mm-card-back';
    back.setAttribute('aria-hidden', 'true');
    const crestEl = document.createElement('span');
    crestEl.className = 'mm-card-crest';
    crestEl.textContent = crest;
    back.appendChild(crestEl);

    const front = document.createElement('span');
    front.className = 'mm-card-face mm-card-front';
    const symbolEl = document.createElement('span');
    symbolEl.className = 'mm-card-symbol';
    const ownerDot = document.createElement('span');
    ownerDot.className = 'mm-owner-dot';
    ownerDot.setAttribute('aria-hidden', 'true');
    const sparkle = document.createElement('span');
    sparkle.className = 'mm-sparkle';
    sparkle.setAttribute('aria-hidden', 'true');

    front.appendChild(symbolEl);
    front.appendChild(ownerDot);
    front.appendChild(sparkle);

    inner.appendChild(back);
    inner.appendChild(front);
    btn.appendChild(inner);

    btn.addEventListener('click', () => {
      if (!latestState || !latestCtx) return;
      if (btn.disabled || pendingFlipIndex !== null || mismatchReveal !== null) return;
      const mySeat = latestCtx.mySeat ?? latestState.viewerSeat ?? 0;
      if (latestState.status !== 'playing' || latestState.turnSeat !== mySeat) return;

      const c = latestState.cards?.[idx];
      if (!c || c.matchedBy !== null) return;
      if ((latestState.flippedIndices || []).includes(idx)) return;

      pendingFlipIndex = idx;
      btn.classList.add('is-sending');
      latestCtx.audio?.click?.();
      latestCtx.haptics?.(12);

      Promise.resolve(latestCtx.sendAction('flip', { index: idx })).finally(() => {
        if (pendingFlipIndex === idx) {
          pendingFlipIndex = null;
          btn.classList.remove('is-sending');
        }
      });
    });

    gridEl.appendChild(btn);
  });

  if (shouldDeal) {
    dealCleanupTimer = setTimeout(() => {
      dealCleanupTimer = null;
      if (!ui) return;
      ui.grid.querySelectorAll('.mm-card.is-deal-in').forEach((cardBtn) => {
        cardBtn.classList.remove('is-deal-in');
        cardBtn.style.animationDelay = '';
      });
    }, maxDealDelay + 420);
  }

  return true;
}

function updateCardsDOM(state, ctx) {
  const mySeat = ctx.mySeat ?? state.viewerSeat ?? 0;
  const players = ctx.players || [];
  const isPlaying = state.status === 'playing';
  const isFinished = state.status === 'finished';
  const isMyTurn = isPlaying && state.turnSeat === mySeat;
  const flippedSet = new Set(state.flippedIndices || []);

  const revealMap = new Map();
  if (mismatchReveal && Array.isArray(mismatchReveal.indices)) {
    mismatchReveal.indices.forEach((cardIdx, pos) => {
      revealMap.set(cardIdx, mismatchReveal.symbols?.[pos] || '');
    });
  }

  const canInteract = isMyTurn && pendingFlipIndex === null && mismatchReveal === null;
  ui.grid.classList.toggle('is-my-turn', canInteract);
  ui.grid.classList.toggle('is-revealing', mismatchReveal !== null);

  const buttons = ui.grid.querySelectorAll('.mm-card');
  buttons.forEach((btn) => {
    const idx = Number(btn.dataset.idx);
    const card = state.cards?.[idx];
    if (!card) return;

    const symbolEl = btn.querySelector('.mm-card-symbol');
    const isMatched = card.matchedBy !== null;
    const isFlipped = flippedSet.has(idx);
    const isMismatchCard = revealMap.has(idx);
    const isFaceUp = isFinished || isMatched || isFlipped || isMismatchCard;

    const displaySymbol = isMismatchCard
      ? revealMap.get(idx)
      : card.symbol;

    if (isFaceUp && displaySymbol) {
      if (symbolClearTimers.has(idx)) {
        clearTimeout(symbolClearTimers.get(idx));
        symbolClearTimers.delete(idx);
      }
      if (symbolEl.textContent !== displaySymbol) {
        symbolEl.textContent = displaySymbol;
      }
    } else if (!isFaceUp && symbolEl.textContent) {
      scheduleSymbolClear(idx, symbolEl);
    }

    if (isFaceUp && btn.classList.contains('is-deal-in')) {
      btn.classList.remove('is-deal-in');
      btn.style.animationDelay = '';
    }

    btn.classList.toggle('is-flipped', isFaceUp);
    btn.classList.toggle('is-active-flip', isFlipped && !isMatched);
    btn.classList.toggle('is-matched', isMatched);
    btn.classList.toggle('is-matched-p0', card.matchedBy === 0);
    btn.classList.toggle('is-matched-p1', card.matchedBy === 1);
    btn.classList.toggle('is-mismatch-reveal', isMismatchCard);
    btn.classList.toggle('is-just-matched', isMatched && justMatchedSet.has(idx));

    if (pendingFlipIndex !== idx) {
      btn.classList.remove('is-sending');
    }

    const disabled = !canInteract || isMatched || isFlipped;
    btn.disabled = disabled;

    if (isMatched) {
      const matcher = card.matchedBy === mySeat ? 'You' : getPlayerInfo(players, card.matchedBy).name;
      btn.setAttribute('aria-label', `Card ${idx + 1}, ${displaySymbol || 'matched'}, matched by ${matcher}`);
    } else if (isFaceUp) {
      btn.setAttribute('aria-label', `Card ${idx + 1}, ${displaySymbol || 'revealed'}`);
    } else {
      btn.setAttribute('aria-label', `Card ${idx + 1}, face down`);
    }
  });
}

function makeMiniCard(text, classes) {
  const span = document.createElement('span');
  span.className = `mm-mini-card ${classes}`;
  span.textContent = text;
  return span;
}

function renderLastPair(state, mySeat, players) {
  const lp = state.lastPair;
  ui.lastPairArea.classList.remove('is-match', 'is-mismatch');
  ui.lastPairCards.textContent = '';

  if (!lp) {
    ui.lastPairCards.appendChild(makeMiniCard('?', 'is-empty'));
    ui.lastPairCards.appendChild(makeMiniCard('?', 'is-empty'));
    const isMyTurn = state.status === 'playing' && state.turnSeat === mySeat;
    const partner = getPlayerInfo(players, mySeat === 0 ? 1 : 0);
    ui.lastPairNote.textContent = isMyTurn
      ? 'You make the opening flip!'
      : `${partner.name} makes the opening flip!`;
    return;
  }

  const actorName = lp.bySeat === mySeat ? 'You' : getPlayerInfo(players, lp.bySeat).name;
  const seatCls = lp.bySeat === 0 ? 'is-p0' : 'is-p1';

  if (lp.matched) {
    ui.lastPairArea.classList.add('is-match');
    const sym = lp.symbol || '✨';
    ui.lastPairCards.appendChild(makeMiniCard(sym, `is-matched ${seatCls}`));
    ui.lastPairCards.appendChild(makeMiniCard(sym, `is-matched ${seatCls}`));
    const streakNote = lp.streak >= 2 ? ` · 🔥 x${lp.streak}` : '';
    ui.lastPairNote.textContent = `${actorName} matched ${sym}${streakNote}`;
  } else {
    ui.lastPairArea.classList.add('is-mismatch');
    const symA = lp.symbols?.[0] || '?';
    const symB = lp.symbols?.[1] || '?';
    ui.lastPairCards.appendChild(makeMiniCard(symA, 'is-miss'));
    ui.lastPairCards.appendChild(makeMiniCard(symB, 'is-miss'));
    ui.lastPairNote.textContent = `${actorName} flipped ${symA} & ${symB}`;
  }
}

function renderView(state, ctx) {
  if (!rootEl || !ui || !state) return;

  latestState = state;
  latestCtx = ctx;

  const mySeat = ctx.mySeat ?? state.viewerSeat ?? 0;
  const partnerSeat = mySeat === 0 ? 1 : 0;
  const players = ctx.players || [];
  const p0 = getPlayerInfo(players, 0);
  const p1 = getPlayerInfo(players, 1);
  const partner = getPlayerInfo(players, partnerSeat);

  const isPlaying = state.status === 'playing';
  const isFinished = state.status === 'finished';
  const isMyTurn = isPlaying && state.turnSeat === mySeat;
  const activeSeat = state.turnSeat;
  const activeStreak = activeSeat === 0 || activeSeat === 1 ? (state.streaks?.[activeSeat] || 0) : 0;

  ui.root.className = `mm-root mm-me-${mySeat}`;

  // 1. Status Banner
  ui.statusBanner.classList.toggle('is-my-turn', isPlaying && isMyTurn);
  ui.statusBanner.classList.toggle('is-partner-turn', isPlaying && !isMyTurn);
  ui.statusBanner.classList.toggle('is-finished', isFinished);
  ui.statusBanner.classList.toggle('is-win', isFinished && (state.isTie || state.winnerSeat === mySeat));

  const showActiveStreak = isPlaying && activeStreak >= 2;
  ui.activeStreakPill.classList.toggle('hidden', !showActiveStreak);
  if (showActiveStreak) {
    ui.activeStreakPill.textContent = `🔥 Streak x${activeStreak}`;
  }

  const flippedCount = (state.flippedIndices || []).length;
  if (isFinished) {
    if (state.isTie) {
      ui.turnBadge.textContent = '🤝 All Tied!';
      ui.turnInstruction.textContent = state.summary || 'Evenly matched memory skills!';
    } else if (state.winnerSeat === mySeat) {
      ui.turnBadge.textContent = '🏆 You Win!';
      ui.turnInstruction.textContent = state.summary || 'Sharp eyes and unstoppable streaks!';
    } else {
      ui.turnBadge.textContent = `✨ ${partner.name} Wins`;
      ui.turnInstruction.textContent = state.summary || 'Great round — ready for a rematch?';
    }
  } else if (isMyTurn) {
    const isBonus = state.lastPair?.matched && state.lastPair.bySeat === mySeat && flippedCount === 0;
    ui.turnBadge.textContent = isBonus ? 'Bonus Turn! ✨' : 'Your Turn';
    if (mismatchReveal) {
      ui.turnInstruction.textContent = 'Memorize those cards… your turn is up!';
    } else if (flippedCount === 1) {
      ui.turnInstruction.textContent = 'Now flip a second card to complete the pair!';
    } else if (isBonus) {
      ui.turnInstruction.textContent = 'Nice match! Flip another pair to keep your streak alive!';
    } else {
      ui.turnInstruction.textContent = 'Tap any face-down card to reveal it.';
    }
  } else {
    const isPartnerBonus = state.lastPair?.matched && state.lastPair.bySeat === partnerSeat && flippedCount === 0;
    ui.turnBadge.textContent = isPartnerBonus ? `${partner.name}'s Bonus Turn` : `${partner.name}'s Turn`;
    if (flippedCount === 1) {
      ui.turnInstruction.textContent = `${partner.name} flipped one card — watching closely…`;
    } else {
      ui.turnInstruction.textContent = `Waiting for ${partner.avatar ? `${partner.avatar} ` : ''}${partner.name} to flip…`;
    }
  }

  renderLastPair(state, mySeat, players);

  // 2. Duo Scoreboard
  const scores = state.scores || [0, 0];
  const streaks = state.streaks || [0, 0];
  const bestStreaks = state.bestStreaks || [0, 0];

  const updatePlayerCard = (seat, info, els) => {
    els.avatar.textContent = info.avatar || (seat === 0 ? '🦊' : '🐰');
    els.name.textContent = info.name;
    els.youTag.classList.toggle('hidden', seat !== mySeat);
    els.score.textContent = String(scores[seat] || 0);

    const streak = streaks[seat] || 0;
    const best = bestStreaks[seat] || 0;
    const hasStreak = streak >= 2;
    els.streak.classList.toggle('hidden', !hasStreak);
    if (hasStreak) {
      els.streak.textContent = `🔥 Streak x${streak}`;
    }
    els.best.textContent = best > 0 ? `Best: x${best}` : 'No streak yet';

    els.card.classList.toggle('is-active-turn', isPlaying && state.turnSeat === seat);
    els.card.classList.toggle('is-winner', isFinished && (state.isTie || state.winnerSeat === seat));
  };

  updatePlayerCard(0, p0, {
    card: ui.p0Card,
    avatar: ui.p0Avatar,
    name: ui.p0Name,
    youTag: ui.p0YouTag,
    streak: ui.p0Streak,
    best: ui.p0Best,
    score: ui.p0Score,
  });

  updatePlayerCard(1, p1, {
    card: ui.p1Card,
    avatar: ui.p1Avatar,
    name: ui.p1Name,
    youTag: ui.p1YouTag,
    streak: ui.p1Streak,
    best: ui.p1Best,
    score: ui.p1Score,
  });

  const totalPairs = state.totalPairs || Math.floor((state.cards?.length || 16) / 2);
  const matchedPairs = state.matchedPairs || 0;
  const pct = totalPairs > 0 ? Math.min(100, Math.round((matchedPairs / totalPairs) * 100)) : 0;

  ui.pairsPill.textContent = `${matchedPairs} / ${totalPairs} pairs`;
  ui.deckMeta.textContent = `${(state.gridSize || '4x4').replace('x', '×')} · ${DECK_LABELS[state.deck] || 'Cozy Café'}`;
  ui.progressFill.style.width = `${pct}%`;

  // 3. Persistent 3D Grid
  ensureGrid(state);
  updateCardsDOM(state, ctx);
}

function handlePairTransitions(state, event, ctx) {
  const mySeat = ctx.mySeat ?? state.viewerSeat ?? 0;
  const players = ctx.players || [];

  // If a new flip arrived or game ended, cancel any active mismatch reveal right away
  if ((state.flippedIndices || []).length > 0 || state.status === 'finished') {
    cancelMismatchReveal();
  }

  // Partner first-flip gentle click sound
  if (event?.type === 'flip') {
    const flipKey = `flip:${state.turnCount}:${event.seat}:${event.index}`;
    if (flipKey !== lastAudioEventKey) {
      lastAudioEventKey = flipKey;
      if (event.seat !== mySeat) {
        ctx.audio?.click?.();
      }
    }
    return;
  }

  const lp = state.lastPair;
  const pairKey = getPairKey(lp);
  if (!lp || !pairKey || pairKey === lastHandledPairKey) return;
  lastHandledPairKey = pairKey;

  if (lp.matched) {
    cancelMismatchReveal();
    justMatchedSet = new Set(lp.indices || []);
    if (matchPopTimer) clearTimeout(matchPopTimer);
    matchPopTimer = setTimeout(() => {
      matchPopTimer = null;
      justMatchedSet = new Set();
      if (latestState && latestCtx && ui) {
        updateCardsDOM(latestState, latestCtx);
      }
    }, MATCH_POP_MS);

    if (state.status !== 'finished') {
      ctx.audio?.score?.();
      if (lp.bySeat === mySeat) {
        ctx.haptics?.(lp.streak >= 2 ? [18, 26, 20] : 18);
        if (lp.streak >= 2) {
          ctx.toast?.(`🔥 Streak x${lp.streak}! Bonus turn!`);
        }
      } else {
        ctx.haptics?.(10);
        if (lp.streak >= 3) {
          const partnerName = getPlayerInfo(players, lp.bySeat).name;
          ctx.toast?.(`🔥 ${partnerName} is on a x${lp.streak} streak!`);
        }
      }
    }
  } else {
    // Mismatch: show both cards face-up for 900ms with gentle shake, then flip face-down
    cancelMismatchReveal();
    mismatchReveal = {
      indices: [...(lp.indices || [])],
      symbols: [...(lp.symbols || [])],
    };

    if (state.status !== 'finished') {
      ctx.audio?.miss?.();
      ctx.haptics?.(10);
    }

    mismatchTimer = setTimeout(() => {
      mismatchTimer = null;
      mismatchReveal = null;
      if (latestState && latestCtx && ui) {
        renderView(latestState, latestCtx);
      }
    }, MISMATCH_HOLD_MS);
  }
}

export default {
  mount(container, ctx, state) {
    clearAllTimers();
    rootEl = container;
    ui = buildShell(container);
    latestState = state;
    latestCtx = ctx;
    renderedBoardKey = null;
    pendingFlipIndex = null;
    mismatchReveal = null;
    justMatchedSet = new Set();
    lastHandledPairKey = getPairKey(state?.lastPair);
    lastAudioEventKey = null;
    renderView(state, ctx);
  },

  update(state, event, ctx) {
    pendingFlipIndex = null;
    handlePairTransitions(state, event, ctx);
    renderView(state, ctx);
  },

  unmount() {
    clearAllTimers();
    rootEl = null;
    ui = null;
    latestState = null;
    latestCtx = null;
    renderedBoardKey = null;
    pendingFlipIndex = null;
    mismatchReveal = null;
    justMatchedSet = new Set();
    lastHandledPairKey = null;
    lastAudioEventKey = null;
  },
};
