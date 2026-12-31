/* Blind Rank 1-5 — Viral Ranking Duel Client Plugin */

import { drawShareCardBase, exportCanvasShareCard } from '../../js/shareCard.js';

let rootEl = null;
let currentState = null;
let currentCtx = null;
let busy = false;

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function getPlayer(players, seat) {
  if (Array.isArray(players)) return players.find((p) => p && p.seat === seat) || players[seat] || { name: `Player ${seat + 1}` };
  return { name: `Player ${seat + 1}` };
}

function render() {
  if (!rootEl || !currentState || !currentCtx) return;
  const st = currentState;
  const ctx = currentCtx;
  const mySeat = ctx.mySeat ?? 0;
  const oppSeat = 1 - mySeat;
  const me = getPlayer(ctx.players, mySeat);
  const opp = getPlayer(ctx.players, oppSeat);
  const myCursor = st.cursor?.[mySeat] ?? 0;
  const myRanks = st.ranks?.[mySeat] || [null, null, null, null, null];

  if (st.status === 'finished' && st.matchStats) {
    const ms = st.matchStats;
    const renderCol = (seat, player) => {
      const r = st.ranks[seat] || [];
      const other = st.ranks[1 - seat] || [];
      const rows = r.map((itemIdx, slot) => {
        const exact = other[slot] === itemIdx;
        return `<div class="br-col-row${exact ? ' is-exact' : ''}"><span class="br-col-num">#${slot + 1}</span><span class="br-col-name">${escapeHtml(st.items[itemIdx] || '—')}</span></div>`;
      }).join('');
      return `<div class="br-col seat-${seat}"><div class="br-col-head">${escapeHtml(player.name)}</div>${rows}</div>`;
    };

    const bigTxt = ms.biggest && ms.biggest.diff > 0
      ? `Plot Twist: ${ms.biggest.item} (#${ms.biggest.r0} vs #${ms.biggest.r1})`
      : 'Identical taste from #1 to #5!!';

    rootEl.innerHTML = `
      <div class="br-root">
        <div class="br-top">
          <span class="br-chip is-accent">${escapeHtml(st.packIcon)} ${escapeHtml(st.packLabel)}</span>
          <span class="br-chip">${ms.exactMatches}/5 exact matches</span>
        </div>
        <div class="br-hero">
          <div class="br-hero-pct">${ms.matchPct}% Match</div>
          <div class="br-hero-sub">${escapeHtml(bigTxt)}</div>
        </div>
        <div class="br-compare-grid">
          ${renderCol(mySeat, me)}
          ${renderCol(oppSeat, opp)}
        </div>
        <button type="button" class="br-btn" data-share="1">📸 Share Blind Rank Card</button>
      </div>
    `;
    return;
  }

  const currentItem = myCursor < 5 ? st.items[myCursor] : null;
  const slotsHtml = myRanks.map((itemIdx, slot) => {
    const locked = itemIdx !== null;
    const label = locked ? st.items[itemIdx] : 'Tap to lock here';
    return `
      <button type="button" class="br-slot rank-${slot}${locked ? ' is-locked' : ''}" data-slot="${slot}" ${locked || busy || !currentItem ? 'disabled' : ''}>
        <span class="br-rank-num">#${slot + 1}</span>
        <span class="br-slot-text">${escapeHtml(label)}</span>
        ${locked ? '<span class="br-slot-hint">🔒</span>' : '<span class="br-slot-hint">Place</span>'}
      </button>
    `;
  }).join('');

  rootEl.innerHTML = `
    <div class="br-root">
      <div class="br-top">
        <span class="br-chip is-accent">${escapeHtml(st.packIcon)} ${escapeHtml(st.packLabel)}</span>
        <span class="br-chip">${escapeHtml(opp.name)}: ${st.opponentCount ?? 0}/5 ranked</span>
      </div>

      ${currentItem
        ? `<div class="br-card-stage">
             <div class="br-card-eyebrow">Item ${myCursor + 1} of 5 · Lock blind!</div>
             <div class="br-card-item">${escapeHtml(currentItem)}</div>
           </div>`
        : `<div class="br-waiting">✅ All 5 locked! Waiting for ${escapeHtml(opp.name)} (${st.opponentCount ?? 0}/5)…</div>`}

      <div class="br-slots">${slotsHtml}</div>
    </div>
  `;
}

async function handleShare() {
  if (!currentState || !currentCtx || !currentState.matchStats) return;
  const st = currentState;
  const ms = st.matchStats;
  const p0 = getPlayer(currentCtx.players, 0).name;
  const p1 = getPlayer(currentCtx.players, 1).name;

  const canvas = document.createElement('canvas');
  const { ctx, colors, width } = drawShareCardBase(canvas, {
    badge: `Blind Rank 1–5 · ${st.packLabel}`,
    title: `${ms.matchPct}% Taste Match`,
    subtitle: `${p0} vs ${p1}`,
  });

  const drawCol = (x, title, ranks, accent) => {
    ctx.fillStyle = accent;
    ctx.font = '800 32px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, x + 210, 440);
    for (let i = 0; i < 5; i += 1) {
      const y = 490 + i * 116;
      ctx.fillStyle = colors.dark ? '#2B2F3B' : '#F7F3EC';
      ctx.fillRect(x, y, 420, 92);
      ctx.fillStyle = accent;
      ctx.fillRect(x, y, 10, 92);
      ctx.fillStyle = colors.muted;
      ctx.font = '800 28px Fraunces, Georgia, serif';
      ctx.textAlign = 'left';
      ctx.fillText(`#${i + 1}`, x + 28, y + 57);
      ctx.fillStyle = colors.ink;
      ctx.font = '700 28px "Plus Jakarta Sans", system-ui, sans-serif';
      const txt = String(st.items[ranks[i]] || '—').slice(0, 18);
      ctx.fillText(txt, x + 90, y + 57);
    }
  };

  drawCol(96, p0, st.ranks[0], colors.p0);
  drawCol(564, p1, st.ranks[1], colors.p1);

  if (ms.biggest && ms.biggest.diff > 0) {
    ctx.fillStyle = colors.gold;
    ctx.font = '800 28px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`Biggest Plot Twist: ${ms.biggest.item} (#${ms.biggest.r0} vs #${ms.biggest.r1})`, width / 2, 1135);
  }

  const res = await exportCanvasShareCard(canvas, 'iddaram-blind-rank.png', `Our Blind Rank ${st.packLabel} match was ${ms.matchPct}%!`);
  if (res.ok) currentCtx.toast?.(res.method === 'share' ? 'Shared your Blind Rank card!' : 'Saved Blind Rank Story card!');
}

function onClick(e) {
  if (e.target.closest?.('[data-share]')) {
    handleShare();
    return;
  }
  const btn = e.target.closest?.('[data-slot]');
  if (!btn || btn.disabled || busy || !currentCtx) return;
  const slot = Number(btn.dataset.slot);
  busy = true;
  currentCtx.audio?.click?.();
  currentCtx.haptics?.(12);
  Promise.resolve(currentCtx.sendAction('place', { slot })).finally(() => {
    busy = false;
    render();
  });
}

export default {
  mount(container, ctx, state) {
    this.unmount();
    rootEl = container;
    currentCtx = ctx;
    currentState = state;
    rootEl.addEventListener('click', onClick);
    render();
  },
  update(state, event, ctx) {
    if (!state || !rootEl) return;
    const prevStatus = currentState?.status;
    currentState = state;
    currentCtx = ctx;
    if (prevStatus === 'playing' && state.status === 'finished') {
      currentCtx?.confetti?.(75);
      currentCtx?.audio?.score?.();
    }
    render();
  },
  unmount() {
    if (rootEl) rootEl.removeEventListener('click', onClick);
    rootEl = null;
    currentState = null;
    currentCtx = null;
    busy = false;
  },
};
