const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

let mountedEl = null;
let currentState = null;
let currentCtx = null;
let isSending = false;
let lastAnimatedRevealRound = 0;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getPlayer(players, seat) {
  return players?.[seat] || {
    seat,
    name: seat === 0 ? 'Player 1' : 'Player 2',
    avatar: seat === 0 ? '🦊' : '🐰',
  };
}

function getCompatibilityTier(pct) {
  if (pct >= 90) return { title: 'Telepathic Soulmates ✨', note: 'You basically share one brain!' };
  if (pct >= 75) return { title: 'Totally In Sync 💖', note: 'You know each other’s heart so well.' };
  if (pct >= 50) return { title: 'Cozy Wavelength 🌟', note: 'Strong instincts with a few cute surprises.' };
  if (pct >= 25) return { title: 'Fun Surprises Ahead 😜', note: 'Still discovering fun new sides of each other!' };
  return { title: 'Mysterious Duo 🔥', note: 'Plenty of fun stories to swap tonight!' };
}

function renderProgressDots(state) {
  const history = state.history || [];
  let html = '';
  for (let i = 0; i < state.rounds; i += 1) {
    const entry = history[i];
    if (entry) {
      html += `<span class="trv-dot ${entry.matched ? 'is-match' : 'is-miss'}" title="Round ${i + 1}: ${entry.matched ? 'Matched!' : 'Missed'}">${entry.matched ? '♥' : '·'}</span>`;
    } else if (state.status !== 'finished' && i === state.roundIndex) {
      html += `<span class="trv-dot is-current" title="Round ${i + 1} (Current)">${i + 1}</span>`;
    } else {
      html += `<span class="trv-dot is-upcoming" title="Round ${i + 1}"></span>`;
    }
  }
  return html;
}

function renderTopbar(state, mySeat, players) {
  const p0 = getPlayer(players, 0);
  const p1 = getPlayer(players, 1);
  const isFinished = state.status === 'finished' || state.phase === 'finished';
  const revealedCount = (state.history || []).length;
  const centerSub = revealedCount > 0
    ? `💖 ${state.compatibility}% Sync`
    : escapeHtml(state.vibeLabel || 'All Vibes');

  return `
    <div class="trv-topbar">
      <div class="trv-score-side p0${!isFinished && state.spotlightSeat === 0 ? ' is-spotlight' : ''}">
        <div class="trv-player-row">
          <span class="trv-avatar">${escapeHtml(p0.avatar)}</span>
          <span class="trv-name">${escapeHtml(p0.name)}${mySeat === 0 ? ' <em>(you)</em>' : ''}</span>
          <strong class="trv-pts">${state.scores[0]}</strong>
        </div>
        <div class="trv-role-mini">
          ${isFinished
            ? `${state.scores[0]} guessed`
            : state.spotlightSeat === 0
              ? '✨ In the Spotlight'
              : '🔮 Guessing'}
        </div>
      </div>

      <div class="trv-center-meta">
        <span class="trv-round-pill">${isFinished ? `${state.rounds} of ${state.rounds} Done` : `Round ${state.round} of ${state.rounds}`}</span>
        <span class="trv-sync-chip">${centerSub}</span>
      </div>

      <div class="trv-score-side p1${!isFinished && state.spotlightSeat === 1 ? ' is-spotlight' : ''}">
        <div class="trv-player-row">
          <strong class="trv-pts">${state.scores[1]}</strong>
          <span class="trv-name">${escapeHtml(p1.name)}${mySeat === 1 ? ' <em>(you)</em>' : ''}</span>
          <span class="trv-avatar">${escapeHtml(p1.avatar)}</span>
        </div>
        <div class="trv-role-mini">
          ${isFinished
            ? `${state.scores[1]} guessed`
            : state.spotlightSeat === 1
              ? '✨ In the Spotlight'
              : '🔮 Guessing'}
        </div>
      </div>

      <div class="trv-dots-row" aria-label="Round progress">
        ${renderProgressDots(state)}
      </div>
    </div>
  `;
}

function renderAnsweringView(state, mySeat, players) {
  const partnerSeat = 1 - mySeat;
  const partner = getPlayer(players, partnerSeat);
  const partnerName = escapeHtml(partner.name);
  const isSpotlight = state.spotlightSeat === mySeat;
  const q = state.currentQuestion;
  const myLocked = state.myPick !== null && state.myPick !== undefined;
  const partnerLocked = Boolean(state.partnerLocked);

  const bannerCls = isSpotlight ? 'is-spotlight' : 'is-guesser';
  const bannerTitle = isSpotlight
    ? '✨ About YOU — pick your real answer!'
    : `🔮 Predict what ${partnerName} will pick!`;
  const bannerSub = isSpotlight
    ? `${partner.avatar ? `${escapeHtml(partner.avatar)} ` : ''}${partnerName} is trying to guess your honest choice.`
    : `Match ${partnerName}’s real answer to earn +1 point!`;

  let statusCls = 'is-open';
  let statusText = 'Pick secretly at the same time — zero waiting!';
  if (myLocked && partnerLocked) {
    statusCls = 'is-ready';
    statusText = 'Both locked in! Revealing…';
  } else if (myLocked) {
    statusCls = 'is-waiting';
    statusText = `Locked in ✓ Waiting for ${partnerName}…`;
  } else if (partnerLocked) {
    statusCls = 'is-urgent';
    statusText = `${partnerName} locked in ✓ — your turn to pick!`;
  }

  const optionsHtml = (q?.options || [])
    .map((optText, idx) => {
      const selected = state.myPick === idx;
      const dimmed = myLocked && !selected;
      return `
        <button
          type="button"
          class="trv-option${selected ? ' is-selected' : ''}${dimmed ? ' is-dimmed' : ''}"
          data-option-index="${idx}"
          ${myLocked ? 'disabled' : ''}
          aria-pressed="${selected ? 'true' : 'false'}"
        >
          <span class="trv-option-letter">${OPTION_LETTERS[idx] || idx + 1}</span>
          <span class="trv-option-text">${escapeHtml(optText)}</span>
          ${selected ? '<span class="trv-locked-badge">Locked ✓</span>' : ''}
        </button>
      `;
    })
    .join('');

  return `
    <div class="trv-role-banner ${bannerCls}">
      <div class="trv-role-title">${bannerTitle}</div>
      <div class="trv-role-sub">${bannerSub}</div>
    </div>

    <div class="trv-prompt-card">
      <div class="trv-card-meta">
        <span class="trv-category-pill">${escapeHtml(q?.categoryLabel || state.vibeLabel || 'Couple Trivia')}</span>
        <span class="trv-round-mini">Question ${state.round} / ${state.rounds}</span>
      </div>

      <h2 class="trv-prompt-text">${escapeHtml(q?.prompt || '')}</h2>

      <div class="trv-status-pill ${statusCls}" role="status" aria-live="polite">
        <span class="trv-status-dot"></span>
        <span>${statusText}</span>
      </div>

      <div class="trv-options-grid" role="group" aria-label="Answer choices">
        ${optionsHtml}
      </div>
    </div>
  `;
}

function renderRevealView(state, mySeat, players, animateIn) {
  const entry = state.lastRound;
  if (!entry) return '';

  const spotlight = getPlayer(players, entry.spotlightSeat);
  const guesser = getPlayer(players, entry.guesserSeat);
  const spotlightName = escapeHtml(spotlight.name);
  const guesserName = escapeHtml(guesser.name);
  const isMeSpotlight = entry.spotlightSeat === mySeat;
  const isMeGuesser = entry.guesserSeat === mySeat;

  const spotlightOpt = entry.options[entry.spotlightPick] ?? '';
  const guesserOpt = entry.options[entry.guesserPick] ?? '';

  const badgeText = entry.matched
    ? (isMeGuesser ? '💖 Spot On! +1' : `💖 Spot On! +1 for ${guesserName}`)
    : '😜 Close! Now you know!';

  const nextBtnLabel = state.isLastRound ? 'See Final Results →' : 'Next Question →';
  const revealedCount = (state.history || []).length;

  return `
    <div class="trv-reveal-card ${entry.matched ? 'is-matched' : 'is-missed'}${animateIn ? ' is-animate' : ''}">
      <div class="trv-card-meta">
        <span class="trv-category-pill">${escapeHtml(entry.categoryLabel || 'Couple Trivia')}</span>
        <span class="trv-round-mini">Round ${entry.round} of ${state.rounds} Reveal</span>
      </div>

      <h2 class="trv-prompt-text trv-prompt-sm">${escapeHtml(entry.prompt)}</h2>

      <div class="trv-verdict-badge ${entry.matched ? 'is-matched' : 'is-missed'}">
        ${badgeText}
      </div>

      <div class="trv-compare-grid">
        <div class="trv-compare-box p${entry.spotlightSeat} is-truth">
          <div class="trv-compare-head">
            <span class="trv-compare-avatar">${escapeHtml(spotlight.avatar)}</span>
            <span class="trv-compare-who">
              ${isMeSpotlight ? 'Your Real Answer' : `${spotlightName}’s Real Answer`}
            </span>
          </div>
          <div class="trv-compare-choice">
            <span class="trv-choice-chip">${OPTION_LETTERS[entry.spotlightPick] || ''}</span>
            <span class="trv-choice-copy">${escapeHtml(spotlightOpt)}</span>
          </div>
        </div>

        <div class="trv-compare-link ${entry.matched ? 'is-matched' : 'is-missed'}" aria-hidden="true">
          ${entry.matched ? '💖' : '↔'}
        </div>

        <div class="trv-compare-box p${entry.guesserSeat} ${entry.matched ? 'is-match-hit' : 'is-guess'}">
          <div class="trv-compare-head">
            <span class="trv-compare-avatar">${escapeHtml(guesser.avatar)}</span>
            <span class="trv-compare-who">
              ${isMeGuesser ? 'Your Prediction' : `${guesserName}’s Prediction`}
            </span>
          </div>
          <div class="trv-compare-choice">
            <span class="trv-choice-chip">${OPTION_LETTERS[entry.guesserPick] || ''}</span>
            <span class="trv-choice-copy">${escapeHtml(guesserOpt)}</span>
          </div>
        </div>
      </div>

      <div class="trv-compat-meter">
        <div class="trv-compat-head">
          <span>Couple Compatibility · ${state.matches}/${revealedCount} matched</span>
          <strong>${state.compatibility}%</strong>
        </div>
        <div class="trv-compat-track">
          <div class="trv-compat-fill" style="width: ${state.compatibility}%"></div>
        </div>
      </div>

      <div class="trv-reveal-actions">
        <button type="button" class="trv-next-btn" data-action="next">
          ${nextBtnLabel}
        </button>
      </div>
    </div>
  `;
}

function renderFinishedView(state, mySeat, players) {
  const p0 = getPlayer(players, 0);
  const p1 = getPlayer(players, 1);
  const pct = Math.max(0, Math.min(100, Number(state.compatibility || 0)));
  const tier = getCompatibilityTier(pct);

  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (pct / 100) * circumference;

  const recapRows = (state.history || [])
    .map((h) => {
      const spot = getPlayer(players, h.spotlightSeat);
      const guess = getPlayer(players, h.guesserSeat);
      const realText = h.options[h.spotlightPick] ?? '';
      const predText = h.options[h.guesserPick] ?? '';
      return `
        <div class="trv-recap-item ${h.matched ? 'is-matched' : 'is-missed'}">
          <div class="trv-recap-top">
            <span class="trv-recap-round">Q${h.round} · ${escapeHtml(h.categoryLabel)}</span>
            <span class="trv-recap-pill ${h.matched ? 'is-matched' : 'is-missed'}">
              ${h.matched ? '💖 Spot On' : '😜 Surprise'}
            </span>
          </div>
          <div class="trv-recap-prompt">${escapeHtml(h.prompt)}</div>
          <div class="trv-recap-answers">
            <div class="trv-recap-ans">
              <span class="trv-recap-who">${escapeHtml(spot.avatar)} ${escapeHtml(spot.name)} picked:</span>
              <strong>${escapeHtml(realText)}</strong>
            </div>
            ${h.matched
              ? `<div class="trv-recap-ans is-same">${escapeHtml(guess.avatar)} ${escapeHtml(guess.name)} nailed it! (+1)</div>`
              : `<div class="trv-recap-ans">
                   <span class="trv-recap-who">${escapeHtml(guess.avatar)} ${escapeHtml(guess.name)} guessed:</span>
                   <span>${escapeHtml(predText)}</span>
                 </div>`}
          </div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="trv-summary-hero">
      <div class="trv-ring-wrap" aria-label="Couple compatibility ${pct} percent">
        <svg class="trv-ring-svg" viewBox="0 0 132 132">
          <circle class="trv-ring-track" cx="66" cy="66" r="${radius}" />
          <circle
            class="trv-ring-fill"
            cx="66"
            cy="66"
            r="${radius}"
            stroke-dasharray="${circumference.toFixed(2)}"
            stroke-dashoffset="${dashOffset.toFixed(2)}"
          />
        </svg>
        <div class="trv-ring-center">
          <span class="trv-ring-pct">${pct}%</span>
          <span class="trv-ring-label">Sync</span>
        </div>
      </div>

      <div class="trv-summary-copy">
        <div class="trv-tier-title">${tier.title}</div>
        <p class="trv-tier-note">${tier.note}</p>
        <div class="trv-summary-stats">
          <span class="trv-stat-pill p0${state.winnerSeat === 0 ? ' is-winner' : ''}">
            ${escapeHtml(p0.avatar)} ${escapeHtml(p0.name)}${mySeat === 0 ? ' (you)' : ''}: <strong>${state.scores[0]}</strong>
          </span>
          <span class="trv-stat-pill p1${state.winnerSeat === 1 ? ' is-winner' : ''}">
            ${escapeHtml(p1.avatar)} ${escapeHtml(p1.name)}${mySeat === 1 ? ' (you)' : ''}: <strong>${state.scores[1]}</strong>
          </span>
          <span class="trv-stat-pill is-gold">
            💖 <strong>${state.matches}/${state.rounds}</strong> matched
          </span>
        </div>
      </div>
    </div>

    <div class="trv-recap-section">
      <div class="trv-recap-heading">Round-by-Round Recap</div>
      <div class="trv-recap-list">
        ${recapRows}
      </div>
    </div>
  `;
}

function render(animateReveal = false) {
  if (!mountedEl || !currentState || !currentCtx) return;

  const st = currentState;
  const mySeat = currentCtx.mySeat ?? st.viewerSeat ?? 0;
  const players = currentCtx.players || [];

  let bodyHtml = '';
  if (st.phase === 'finished' || st.status === 'finished') {
    bodyHtml = renderFinishedView(st, mySeat, players);
  } else if (st.phase === 'reveal') {
    bodyHtml = renderRevealView(st, mySeat, players, animateReveal);
  } else {
    bodyHtml = renderAnsweringView(st, mySeat, players);
  }

  mountedEl.innerHTML = `
    <div class="trv-root trv-me-${mySeat}">
      ${renderTopbar(st, mySeat, players)}
      ${bodyHtml}
    </div>
  `;

  // Wire answer option clicks
  mountedEl.querySelectorAll('.trv-option').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (isSending || currentState?.phase !== 'answering' || currentState?.myPick !== null) return;
      const optionIndex = Number(btn.dataset.optionIndex);
      if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex > 3) return;
      isSending = true;
      currentCtx?.audio?.click?.();
      currentCtx?.haptics?.(15);
      try {
        await currentCtx?.sendAction?.('answer', { optionIndex });
      } finally {
        isSending = false;
      }
    });
  });

  // Wire Next Question / See Final Results button
  const nextBtn = mountedEl.querySelector('[data-action="next"]');
  if (nextBtn) {
    nextBtn.addEventListener('click', async () => {
      if (isSending || currentState?.phase !== 'reveal') return;
      isSending = true;
      nextBtn.disabled = true;
      currentCtx?.audio?.click?.();
      currentCtx?.haptics?.(12);
      try {
        await currentCtx?.sendAction?.('next', {});
      } finally {
        isSending = false;
      }
    });
  }
}

function playFeedback(state, event, ctx) {
  if (!ctx) return;
  const mySeat = ctx.mySeat ?? state?.viewerSeat ?? 0;

  if (event?.type === 'locked') {
    if (event.seat !== mySeat) {
      ctx.audio?.turnPing?.();
      ctx.haptics?.(10);
    }
    return;
  }

  if (event?.type === 'reveal') {
    if (event.matched) {
      ctx.audio?.score?.();
      ctx.haptics?.([18, 28, 22]);
    } else {
      ctx.audio?.miss?.();
      ctx.haptics?.(14);
    }
  }
}

export default {
  mount(container, ctx, state) {
    mountedEl = container;
    currentCtx = ctx;
    currentState = state;
    isSending = false;
    lastAnimatedRevealRound = state?.phase === 'reveal' ? (state.lastRound?.round || 0) : 0;
    render(false);
  },

  update(state, event, ctx) {
    currentCtx = ctx;
    currentState = state;
    isSending = false;

    const revealRound = state?.phase === 'reveal' ? (state.lastRound?.round || 0) : 0;
    const shouldAnimateReveal =
      state?.phase === 'reveal' && (event?.type === 'reveal' || revealRound > lastAnimatedRevealRound);
    if (shouldAnimateReveal) {
      lastAnimatedRevealRound = revealRound;
    }

    render(shouldAnimateReveal);
    playFeedback(state, event, ctx);
  },

  unmount() {
    if (mountedEl) mountedEl.innerHTML = '';
    mountedEl = null;
    currentState = null;
    currentCtx = null;
    isSending = false;
    lastAnimatedRevealRound = 0;
  },
};
