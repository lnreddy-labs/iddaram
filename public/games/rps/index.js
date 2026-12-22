const CHOICES = {
  rock: {
    id: 'rock',
    label: 'Rock',
    emoji: '✊',
    classicHint: 'Crushes Scissors',
    rpslsHint: 'Crushes Scissors · Lizard',
  },
  paper: {
    id: 'paper',
    label: 'Paper',
    emoji: '✋',
    classicHint: 'Covers Rock',
    rpslsHint: 'Covers Rock · Disproves Spock',
  },
  scissors: {
    id: 'scissors',
    label: 'Scissors',
    emoji: '✌️',
    classicHint: 'Cut Paper',
    rpslsHint: 'Cut Paper · Decapitate Lizard',
  },
  lizard: {
    id: 'lizard',
    label: 'Lizard',
    emoji: '🦎',
    classicHint: '',
    rpslsHint: 'Poisons Spock · Eats Paper',
  },
  spock: {
    id: 'spock',
    label: 'Spock',
    emoji: '🖖',
    classicHint: '',
    rpslsHint: 'Smashes Scissors · Vaporizes Rock',
  },
};

const CLASSIC_ORDER = ['rock', 'paper', 'scissors'];
const RPSLS_ORDER = ['rock', 'paper', 'scissors', 'lizard', 'spock'];

let mountedEl = null;
let currentState = null;
let currentCtx = null;
let lastRevealedRound = 0;
let celebratedMatch = false;
let isSending = false;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getChoiceList(variant) {
  const ids = variant === 'rpsls' ? RPSLS_ORDER : CLASSIC_ORDER;
  return ids.map((id) => CHOICES[id]);
}

function getPlayer(players, seat) {
  return players?.[seat] || {
    seat,
    name: seat === 0 ? 'Player 1' : 'Player 2',
    avatar: seat === 0 ? '🦊' : '🐰',
  };
}

function renderPips(filled, total, cls) {
  let html = '';
  for (let i = 0; i < total; i += 1) {
    html += `<span class="rps-pip ${cls}${i < filled ? ' filled' : ''}" aria-hidden="true"></span>`;
  }
  return html;
}

function renderStatus(state, mySeat, partner) {
  const partnerName = escapeHtml(partner.name || 'Partner');
  if (state.status === 'finished') {
    if (state.winnerSeat === mySeat) {
      return { cls: 'is-win', text: `🏆 You clinched the match!` };
    }
    if (state.winnerSeat === 0 || state.winnerSeat === 1) {
      return { cls: 'is-lose', text: `✨ ${partnerName} clinched the match!` };
    }
    return { cls: 'is-tie', text: '🤝 Match complete!' };
  }
  if (state.myPick && state.partnerLocked) {
    return { cls: 'is-ready', text: 'Both locked in! Revealing…' };
  }
  if (state.myPick) {
    return { cls: 'is-waiting', text: `Locked in! Waiting for ${partnerName}…` };
  }
  if (state.partnerLocked) {
    return { cls: 'is-urgent', text: `🔥 ${partnerName} locked in! Make your pick!` };
  }
  return { cls: 'is-open', text: `Round ${state.round} · Pick secretly at the same time!` };
}

function renderClashBanner(state, mySeat, players, animateClash) {
  const last = state.lastRound;
  if (!last) {
    return `
      <div class="rps-clash rps-clash-empty">
        <div class="rps-clash-hands">
          <span class="rps-empty-hand">✊</span>
          <span class="rps-vs-badge">VS</span>
          <span class="rps-empty-hand rps-flip">✌️</span>
        </div>
        <div class="rps-clash-note">
          ${state.variant === 'rpsls'
            ? 'Rock · Paper · Scissors · Lizard · Spock — first to ' + state.targetWins + ' wins!'
            : 'Best of ' + state.bestOf + ' — first to ' + state.targetWins + ' wins!'}
        </div>
      </div>
    `;
  }

  const p0 = getPlayer(players, 0);
  const p1 = getPlayer(players, 1);
  const partnerSeat = mySeat === 0 ? 1 : 0;
  const me = mySeat === 0 ? p0 : p1;
  const partner = mySeat === 0 ? p1 : p0;
  const myChoice = CHOICES[last.picks[mySeat]] || CHOICES.rock;
  const partnerChoice = CHOICES[last.picks[partnerSeat]] || CHOICES.rock;

  const myWon = !last.isDraw && last.winnerSeat === mySeat;
  const partnerWon = !last.isDraw && last.winnerSeat === partnerSeat;

  let verdict = "It's a tie — replay!";
  let verdictCls = 'is-draw';
  if (myWon) {
    verdict = `You took Round ${last.round}!`;
    verdictCls = 'is-win';
  } else if (partnerWon) {
    verdict = `${escapeHtml(partner.name)} took Round ${last.round}`;
    verdictCls = 'is-loss';
  }

  return `
    <div class="rps-clash ${verdictCls}${animateClash ? ' animate-in' : ''}" data-round="${last.round}">
      <div class="rps-clash-kicker">Round ${last.round} Reveal</div>
      <div class="rps-clash-arena">
        <div class="rps-clash-fighter ${myWon ? 'winner' : partnerWon ? 'loser' : 'draw'} p${mySeat}">
          <div class="rps-clash-emoji left">${myChoice.emoji}</div>
          <div class="rps-clash-label">${escapeHtml(me.avatar)} ${escapeHtml(me.name)} <span>(${myChoice.label})</span></div>
        </div>
        <div class="rps-vs-badge">VS</div>
        <div class="rps-clash-fighter ${partnerWon ? 'winner' : myWon ? 'loser' : 'draw'} p${partnerSeat}">
          <div class="rps-clash-emoji right">${partnerChoice.emoji}</div>
          <div class="rps-clash-label">${escapeHtml(partner.avatar)} ${escapeHtml(partner.name)} <span>(${partnerChoice.label})</span></div>
        </div>
      </div>
      <div class="rps-clash-phrase">${escapeHtml(last.phrase)}</div>
      <div class="rps-clash-verdict ${verdictCls}">${verdict}</div>
    </div>
  `;
}

function renderHistoryDots(state, mySeat, players) {
  const history = state.history || [];
  if (!history.length) return '';

  const dots = history
    .map((h) => {
      const c0 = CHOICES[h.picks[0]];
      const c1 = CHOICES[h.picks[1]];
      const winnerLabel = h.isDraw
        ? 'Tie'
        : h.winnerSeat === mySeat
          ? 'You won'
          : `${players?.[h.winnerSeat]?.name || 'Partner'} won`;
      const cls = h.isDraw ? 'is-draw' : `p${h.winnerSeat}`;
      const title = `R${h.round}: ${c0?.emoji || ''} vs ${c1?.emoji || ''} — ${h.phrase} (${winnerLabel})`;
      return `<span class="rps-dot ${cls}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${h.isDraw ? '·' : h.winnerSeat === mySeat ? '★' : '●'}</span>`;
    })
    .join('');

  return `
    <div class="rps-history">
      <span class="rps-history-label">Rounds</span>
      <div class="rps-history-dots">${dots}</div>
    </div>
  `;
}

function render(animateClash = false) {
  if (!mountedEl || !currentState || !currentCtx) return;
  const st = currentState;
  const mySeat = currentCtx.mySeat;
  const partnerSeat = mySeat === 0 ? 1 : 0;
  const players = currentCtx.players || [];
  const p0 = getPlayer(players, 0);
  const p1 = getPlayer(players, 1);
  const partner = getPlayer(players, partnerSeat);
  const status = renderStatus(st, mySeat, partner);
  const choices = getChoiceList(st.variant);
  const locked = Boolean(st.myPick) || st.status === 'finished';
  const showVariantBadge = st.variant === 'rpsls' ? 'Lizard · Spock' : 'Classic';

  const cardsHtml = choices
    .map((ch) => {
      const selected = st.myPick === ch.id;
      const hint = st.variant === 'rpsls' ? ch.rpslsHint : ch.classicHint;
      return `
        <button
          type="button"
          class="rps-choice${selected ? ' selected' : ''}${locked && !selected ? ' dimmed' : ''}"
          data-choice="${ch.id}"
          ${locked ? 'disabled' : ''}
          aria-pressed="${selected ? 'true' : 'false'}"
          title="${escapeHtml(hint)}"
        >
          ${selected ? '<span class="rps-locked-tag">Locked</span>' : ''}
          <span class="rps-choice-emoji">${ch.emoji}</span>
          <span class="rps-choice-name">${ch.label}</span>
          <span class="rps-choice-hint">${escapeHtml(hint)}</span>
        </button>
      `;
    })
    .join('');

  mountedEl.innerHTML = `
    <div class="rps-root variant-${st.variant}">
      <div class="rps-topbar">
        <div class="rps-match-player p0">
          <div class="rps-player-head">
            <span class="rps-avatar">${escapeHtml(p0.avatar)}</span>
            <span class="rps-name">${escapeHtml(p0.name)}${mySeat === 0 ? ' <em>(you)</em>' : ''}</span>
            <strong class="rps-score-num">${st.scores[0]}</strong>
          </div>
          <div class="rps-pips" aria-label="${escapeHtml(p0.name)} wins: ${st.scores[0]} of ${st.targetWins}">
            ${renderPips(st.scores[0], st.targetWins, 'p0')}
          </div>
        </div>

        <div class="rps-center-meta">
          <span class="rps-round-chip">R${st.status === 'finished' ? st.history.length : st.round}</span>
          <span class="rps-mode-chip">${showVariantBadge} · Bo${st.bestOf}</span>
        </div>

        <div class="rps-match-player p1">
          <div class="rps-player-head">
            <strong class="rps-score-num">${st.scores[1]}</strong>
            <span class="rps-name">${escapeHtml(p1.name)}${mySeat === 1 ? ' <em>(you)</em>' : ''}</span>
            <span class="rps-avatar">${escapeHtml(p1.avatar)}</span>
          </div>
          <div class="rps-pips right" aria-label="${escapeHtml(p1.name)} wins: ${st.scores[1]} of ${st.targetWins}">
            ${renderPips(st.scores[1], st.targetWins, 'p1')}
          </div>
        </div>
      </div>

      ${renderClashBanner(st, mySeat, players, animateClash)}

      <div class="rps-status ${status.cls}" role="status" aria-live="polite">
        <span class="rps-status-dot"></span>
        <span>${status.text}</span>
      </div>

      <div class="rps-choices-grid" role="group" aria-label="Choose your move">
        ${cardsHtml}
      </div>

      ${renderHistoryDots(st, mySeat, players)}
    </div>
  `;

  mountedEl.querySelectorAll('.rps-choice').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (isSending || currentState?.myPick || currentState?.status !== 'playing') return;
      const choice = btn.dataset.choice;
      if (!choice) return;
      isSending = true;
      currentCtx?.audio?.click?.();
      currentCtx?.haptics?.(16);
      try {
        await currentCtx?.sendAction?.('pick', { choice });
      } finally {
        isSending = false;
      }
    });
  });
}

function playFeedback(state, event, ctx) {
  if (!ctx?.audio) return;
  const mySeat = ctx.mySeat;

  if (event?.type === 'locked') {
    if (event.seat !== mySeat) {
      ctx.audio.turnPing?.();
    } else {
      ctx.audio.pop?.();
    }
    return;
  }

  if (event?.type === 'reveal') {
    if (state.status === 'finished' && !celebratedMatch) {
      celebratedMatch = true;
      if (state.winnerSeat === mySeat) {
        ctx.audio.win?.();
        ctx.confetti?.(120);
        ctx.haptics?.([24, 40, 24]);
      } else {
        ctx.audio.lose?.();
      }
      return;
    }

    if (event.isDraw) {
      ctx.audio.tie?.();
    } else if (event.winnerSeat === mySeat) {
      ctx.audio.score?.();
      ctx.haptics?.(22);
    } else {
      ctx.audio.miss?.();
    }
  }
}

export default {
  mount(container, ctx, state) {
    mountedEl = container;
    currentCtx = ctx;
    currentState = state;
    lastRevealedRound = state?.lastRound?.round || 0;
    celebratedMatch = state?.status === 'finished';
    isSending = false;
    render(false);
  },

  update(state, event, ctx) {
    currentCtx = ctx;
    const prevRound = lastRevealedRound;
    const nextRound = state?.lastRound?.round || 0;
    const isNewReveal = nextRound > prevRound || event?.type === 'reveal';
    lastRevealedRound = nextRound;
    currentState = state;
    if (state?.status === 'playing') celebratedMatch = false;
    render(isNewReveal);
    playFeedback(state, event, ctx);
  },

  unmount() {
    if (mountedEl) mountedEl.innerHTML = '';
    mountedEl = null;
    currentState = null;
    currentCtx = null;
    lastRevealedRound = 0;
    celebratedMatch = false;
    isSending = false;
  },
};
