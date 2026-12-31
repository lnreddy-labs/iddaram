/* Mind Sync — Glowing Wavelength Dial Client Plugin */

import { drawShareCardBase, exportCanvasShareCard } from '../../js/shareCard.js';

let rootEl = null;
let currentState = null;
let currentCtx = null;
let dialVal = 50;
let dragging = false;
let lastRevealCount = 0;
let revealOverlay = null;
let revealTimer = null;
let busy = false;

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function getPlayer(players, seat) {
  if (Array.isArray(players)) return players.find((p) => p && p.seat === seat) || players[seat] || { name: `Player ${seat + 1}` };
  return { name: `Player ${seat + 1}` };
}

function valToDeg(v) {
  // 0 -> -90deg (left), 50 -> 0deg (straight up), 100 -> +90deg (right)
  return -90 + (Math.max(0, Math.min(100, v)) / 100) * 180;
}

function arcSegmentPath(cx, cy, rOuter, rInner, v0, v1) {
  const a0 = Math.PI - (v0 / 100) * Math.PI;
  const a1 = Math.PI - (v1 / 100) * Math.PI;
  const ox0 = cx + Math.cos(a0) * rOuter;
  const oy0 = cy - Math.sin(a0) * rOuter;
  const ox1 = cx + Math.cos(a1) * rOuter;
  const oy1 = cy - Math.sin(a1) * rOuter;
  const ix1 = cx + Math.cos(a1) * rInner;
  const iy1 = cy - Math.sin(a1) * rInner;
  const ix0 = cx + Math.cos(a0) * rInner;
  const iy0 = cy - Math.sin(a0) * rInner;
  return `M${ox0.toFixed(1)} ${oy0.toFixed(1)}A${rOuter} ${rOuter} 0 0 1 ${ox1.toFixed(1)} ${oy1.toFixed(1)}L${ix1.toFixed(1)} ${iy1.toFixed(1)}A${rInner} ${rInner} 0 0 0 ${ix0.toFixed(1)} ${iy0.toFixed(1)}Z`;
}

function buildWedgeSvg(target) {
  if (typeof target !== 'number') return '';
  const clamp = (x) => Math.max(0, Math.min(100, x));
  return `
    <path d="${arcSegmentPath(200, 210, 170, 56, clamp(target - 22), clamp(target + 22))}" fill="#F6C453" fill-opacity="0.45" />
    <path d="${arcSegmentPath(200, 210, 170, 56, clamp(target - 14), clamp(target + 14))}" fill="#F08A4B" fill-opacity="0.72" />
    <path d="${arcSegmentPath(200, 210, 170, 56, clamp(target - 6), clamp(target + 6))}" fill="#D93848" fill-opacity="0.92" />
  `;
}

function clearRevealTimer() {
  if (revealTimer) {
    clearTimeout(revealTimer);
    revealTimer = null;
  }
}

function isInteractiveDial(state, ctx) {
  if (!state || state.status !== 'playing' || revealOverlay || busy) return false;
  const mySeat = ctx?.mySeat ?? 0;
  if (state.mode === 'samebrain') return state.picks?.[mySeat] === null || state.picks?.[mySeat] === undefined;
  return state.phase === 'guess' && (1 - state.clueGiverSeat) === mySeat;
}

function render() {
  if (!rootEl || !currentState || !currentCtx) return;
  const st = currentState;
  const ctx = currentCtx;
  const mySeat = ctx.mySeat ?? 0;
  const oppSeat = 1 - mySeat;
  const me = getPlayer(ctx.players, mySeat);
  const opp = getPlayer(ctx.players, oppSeat);

  const showingReveal = Boolean(revealOverlay);
  const disp = showingReveal ? revealOverlay : st;
  const prompt = disp.prompt || { left: 'Left', right: 'Right', topic: '' };
  const hist = st.syncHistory || [];
  const avgSync = hist.length ? Math.round(hist.reduce((s, h) => s + (h.syncPct || 0), 0) / hist.length) : null;

  const canDial = isInteractiveDial(st, ctx);
  const showTargetWedge =
    (showingReveal && disp.mode === 'clue') ||
    (st.mode === 'clue' && mySeat === st.clueGiverSeat && typeof st.target === 'number');
  const wedgeTarget = showingReveal ? disp.target : st.target;

  const myLockedSame = st.mode === 'samebrain' && st.picks?.[mySeat] !== null && st.picks?.[mySeat] !== undefined;
  const displayNeedleVal = myLockedSame ? st.picks[mySeat] : dialVal;

  let needlesSvg = '';
  if (showingReveal && disp.mode === 'samebrain') {
    needlesSvg = `
      <g class="ms-needle is-animated" style="transform:rotate(${valToDeg(disp.picks[0])}deg)">
        <line x1="200" y1="210" x2="200" y2="54" stroke="var(--p0,#E05A47)" stroke-width="8" stroke-linecap="round"/>
        <circle cx="200" cy="54" r="10" fill="var(--p0,#E05A47)" stroke="#fff" stroke-width="3"/>
      </g>
      <g class="ms-needle is-animated" style="transform:rotate(${valToDeg(disp.picks[1])}deg)">
        <line x1="200" y1="210" x2="200" y2="54" stroke="var(--p1,#2A7B76)" stroke-width="8" stroke-linecap="round"/>
        <circle cx="200" cy="54" r="10" fill="var(--p1,#2A7B76)" stroke="#fff" stroke-width="3"/>
      </g>
    `;
  } else if (showingReveal && disp.mode === 'clue') {
    needlesSvg = `
      <g class="ms-needle is-animated" style="transform:rotate(${valToDeg(disp.guess)}deg)">
        <line x1="200" y1="210" x2="200" y2="54" stroke="var(--ink,#1F2421)" stroke-width="8" stroke-linecap="round"/>
        <circle cx="200" cy="54" r="10" fill="var(--gold,#D99B26)" stroke="#fff" stroke-width="3"/>
      </g>
    `;
  } else if (canDial || myLockedSame) {
    const clr = mySeat === 0 ? 'var(--p0,#E05A47)' : 'var(--p1,#2A7B76)';
    needlesSvg = `
      <g class="ms-needle" data-needle="1" style="transform:rotate(${valToDeg(displayNeedleVal)}deg)">
        <line x1="200" y1="210" x2="200" y2="56" stroke="${clr}" stroke-width="8" stroke-linecap="round"/>
        <circle cx="200" cy="56" r="11" fill="${clr}" stroke="#fff" stroke-width="3"/>
      </g>
    `;
  }

  let controlsHtml = '';
  if (showingReveal) {
    const r = revealOverlay;
    controlsHtml = `
      <div class="ms-reveal">
        <div class="ms-reveal-label">${escapeHtml(r.label)}</div>
        <div class="ms-reveal-score">${r.mode === 'samebrain' ? `${r.syncPct}% Match` : `+${r.pts} pts`}</div>
        <div class="ms-reveal-meta">
          ${r.mode === 'samebrain'
            ? `${escapeHtml(getPlayer(ctx.players, 0).name)}: ${r.picks[0]} · ${escapeHtml(getPlayer(ctx.players, 1).name)}: ${r.picks[1]}`
            : `Clue: "${escapeHtml(r.clueText)}" · Target ${r.target} vs Guess ${r.guess}`}
        </div>
      </div>
      ${st.status === 'finished'
        ? `<button type="button" class="ms-btn" data-share="1">📸 Share Mind Sync Card</button>`
        : `<button type="button" class="ms-btn-ghost" data-next="1">Next Round →</button>`}
    `;
  } else if (st.status === 'finished') {
    controlsHtml = `
      <div class="ms-reveal">
        <div class="ms-reveal-label">${avgSync !== null ? `${avgSync}% Average Sync` : 'Match Complete'}</div>
        <div class="ms-reveal-score">${st.mode === 'samebrain' ? `${avgSync ?? 0}%` : `${st.scores[mySeat]}–${st.scores[oppSeat]}`}</div>
      </div>
      <button type="button" class="ms-btn" data-share="1">📸 Share Mind Sync Card</button>
    `;
  } else if (st.mode === 'samebrain') {
    if (myLockedSame) {
      controlsHtml = `<div class="ms-pill">Locked at ${st.picks[mySeat]}! Waiting for ${escapeHtml(opp.name)}…</div>`;
    } else {
      controlsHtml = `
        <button type="button" class="ms-btn" data-lock="1">🔒 Lock In (${dialVal})</button>
        ${st.opponentLocked ? `<div class="ms-pill is-accent">${escapeHtml(opp.name)} is locked in!</div>` : ''}
      `;
    }
  } else if (st.phase === 'clue') {
    if (mySeat === st.clueGiverSeat) {
      controlsHtml = `
        <form class="ms-clue-form" data-clue-form="1">
          <input class="ms-clue-input" name="clue" maxlength="36" placeholder="Drop a 1–3 word clue…" autocomplete="off" required />
          <button type="submit" class="ms-btn">Send</button>
        </form>
      `;
    } else {
      controlsHtml = `<div class="ms-pill">👀 ${escapeHtml(opp.name)} is crafting a clue…</div>`;
    }
  } else {
    if (mySeat !== st.clueGiverSeat) {
      controlsHtml = `<button type="button" class="ms-btn" data-guess="1">🎯 Lock Guess (${dialVal})</button>`;
    } else {
      controlsHtml = `<div class="ms-pill">👀 Waiting for ${escapeHtml(opp.name)} to dial their guess…</div>`;
    }
  }

  const historyHtml = hist.length > 0
    ? `<div class="ms-history">${hist.map((h) => `<span class="ms-hchip">R${h.round}: ${h.syncPct}%</span>`).join('')}</div>`
    : '';

  rootEl.innerHTML = `
    <div class="ms-root">
      <div class="ms-top">
        <span class="ms-pill is-accent">Round ${disp.round}/${st.totalRounds}</span>
        <span class="ms-pill">${st.mode === 'samebrain'
          ? (avgSync !== null ? `🔮 ${avgSync}% Sync` : '🔮 Same Brain')
          : `${escapeHtml(me.name)} ${st.scores[mySeat]} — ${st.scores[oppSeat]} ${escapeHtml(opp.name)}`}</span>
      </div>

      <div class="ms-prompt-card">
        <div class="ms-topic">${st.mode === 'samebrain' ? escapeHtml(prompt.topic) : 'Where does this clue land?'}</div>
        ${st.mode === 'clue' && (disp.clueText || st.clueText)
          ? `<div class="ms-clue-badge">“${escapeHtml(disp.clueText || st.clueText)}”</div>`
          : ''}
        <div class="ms-spectrum-labels">
          <span class="ms-lbl-left">← ${escapeHtml(prompt.left)}</span>
          <span class="ms-lbl-right">${escapeHtml(prompt.right)} →</span>
        </div>
      </div>

      <div class="ms-dial-wrap">
        <svg class="ms-dial-svg${canDial ? '' : ' is-locked'}" viewBox="0 0 400 232" data-dial="1" role="slider" aria-label="Mind Sync spectrum dial" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${dialVal}">
          <defs>
            <linearGradient id="msSpecGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="var(--p0,#E05A47)" stop-opacity="0.32"/>
              <stop offset="50%" stop-color="var(--gold,#D99B26)" stop-opacity="0.22"/>
              <stop offset="100%" stop-color="var(--p1,#2A7B76)" stop-opacity="0.32"/>
            </linearGradient>
          </defs>
          <path d="${arcSegmentPath(200, 210, 170, 56, 0, 100)}" fill="url(#msSpecGrad)" stroke="var(--border,#E6DFD3)" stroke-width="2"/>
          ${showTargetWedge ? buildWedgeSvg(wedgeTarget) : ''}
          ${needlesSvg}
          <circle cx="200" cy="210" r="22" fill="var(--ink,#1F2421)"/>
          <circle cx="200" cy="210" r="9" fill="var(--surface,#fff)"/>
        </svg>
        <div class="ms-dial-readout" data-readout="1">
          ${canDial ? `Drag the dial · Position ${dialVal} / 100` : showingReveal ? 'Reveal!' : myLockedSame ? 'Waiting for partner…' : 'Spectrum locked'}
        </div>
      </div>

      <div class="ms-controls">${controlsHtml}</div>
      ${historyHtml}
    </div>
  `;
}

function updateDialFromEvent(e) {
  const svg = rootEl?.querySelector('[data-dial]');
  if (!svg || !isInteractiveDial(currentState, currentCtx)) return;
  const rect = svg.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const sx = ((e.clientX - rect.left) / rect.width) * 400;
  const sy = ((e.clientY - rect.top) / rect.height) * 232;
  const dx = sx - 200;
  const dy = 210 - sy;
  if (dy < -12) return;
  let ang = Math.atan2(dy, dx); // PI (left) .. 0 (right)
  ang = Math.max(0, Math.min(Math.PI, ang));
  const next = Math.round(((Math.PI - ang) / Math.PI) * 100);
  if (next === dialVal) return;
  dialVal = next;

  const needle = rootEl.querySelector('[data-needle]');
  if (needle) needle.style.transform = `rotate(${valToDeg(dialVal)}deg)`;
  const readout = rootEl.querySelector('[data-readout]');
  if (readout) readout.textContent = `Drag the dial · Position ${dialVal} / 100`;
  const btn = rootEl.querySelector('[data-lock], [data-guess]');
  if (btn) btn.textContent = currentState.mode === 'samebrain' ? `🔒 Lock In (${dialVal})` : `🎯 Lock Guess (${dialVal})`;
}

async function handleShareCard() {
  if (!currentState || !currentCtx) return;
  const canvas = document.createElement('canvas');
  const hist = currentState.syncHistory || [];
  const avg = hist.length ? Math.round(hist.reduce((s, h) => s + (h.syncPct || 0), 0) / hist.length) : 0;
  const p0 = getPlayer(currentCtx.players, 0).name;
  const p1 = getPlayer(currentCtx.players, 1).name;

  const { ctx, colors, width } = drawShareCardBase(canvas, {
    badge: 'Mind Sync Result',
    title: `${avg}% Synced!`,
    subtitle: `${p0} & ${p1}`,
  });

  // Draw glowing semicircle dial summary
  ctx.save();
  ctx.translate(width / 2, 740);
  ctx.lineWidth = 42;
  ctx.lineCap = 'round';
  ctx.strokeStyle = colors.border;
  ctx.beginPath();
  ctx.arc(0, 0, 260, Math.PI, Math.PI * 2);
  ctx.stroke();

  const sweep = (avg / 100) * Math.PI;
  const g = ctx.createLinearGradient(-260, 0, 260, 0);
  g.addColorStop(0, colors.p0);
  g.addColorStop(0.5, colors.gold);
  g.addColorStop(1, colors.p1);
  ctx.strokeStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 260, Math.PI, Math.PI + sweep);
  ctx.stroke();

  ctx.fillStyle = colors.ink;
  ctx.font = '800 112px Fraunces, Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${avg}%`, 0, -40);
  ctx.fillStyle = colors.muted;
  ctx.font = '800 30px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(avg >= 85 ? 'TELEPATHIC DUO' : avg >= 70 ? 'SAME BRAIN ENERGY' : 'PLOT TWIST PAIR', 0, 26);
  ctx.restore();

  // Round highlights
  let y = 900;
  ctx.font = '700 28px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const r of hist.slice(0, 5)) {
    const label = r.prompt?.topic || `${r.prompt?.left} ↔ ${r.prompt?.right}`;
    ctx.fillStyle = colors.ink;
    ctx.fillText(`${label.slice(0, 34)}  ·  ${r.syncPct}%`, width / 2, y);
    y += 54;
  }

  const res = await exportCanvasShareCard(canvas, 'iddaram-mind-sync.png', `We scored ${avg}% on Mind Sync on Iddaram!`);
  if (res.ok) currentCtx.toast?.(res.method === 'share' ? 'Shared your Mind Sync card!' : 'Saved Mind Sync Story card!');
}

function onPointerDown(e) {
  const svg = e.target.closest?.('[data-dial]');
  if (!svg || !isInteractiveDial(currentState, currentCtx)) return;
  dragging = true;
  e.preventDefault();
  try { svg.setPointerCapture(e.pointerId); } catch (_) {}
  updateDialFromEvent(e);
}

function onPointerMove(e) {
  if (!dragging) return;
  e.preventDefault();
  updateDialFromEvent(e);
}

function onPointerUp() {
  dragging = false;
}

function onClick(e) {
  if (e.target.closest?.('[data-share]')) {
    handleShareCard();
    return;
  }
  if (e.target.closest?.('[data-next]')) {
    clearRevealTimer();
    revealOverlay = null;
    if (currentState?.status === 'finished') currentCtx?.onReplayFinished?.();
    render();
    return;
  }
  if (e.target.closest?.('[data-lock]') && !busy) {
    busy = true;
    currentCtx.audio?.click?.();
    Promise.resolve(currentCtx.sendAction('lock', { value: dialVal })).finally(() => {
      busy = false;
      render();
    });
    return;
  }
  if (e.target.closest?.('[data-guess]') && !busy) {
    busy = true;
    currentCtx.audio?.click?.();
    Promise.resolve(currentCtx.sendAction('guess', { value: dialVal })).finally(() => {
      busy = false;
      render();
    });
  }
}

function onSubmit(e) {
  const form = e.target.closest?.('[data-clue-form]');
  if (!form || busy) return;
  e.preventDefault();
  const input = form.querySelector('input[name="clue"]');
  const clue = (input?.value || '').trim();
  if (!clue) return;
  busy = true;
  currentCtx.audio?.click?.();
  Promise.resolve(currentCtx.sendAction('clue', { clue })).finally(() => {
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
    dialVal = 50;
    lastRevealCount = (state?.syncHistory || []).length;
    rootEl.addEventListener('pointerdown', onPointerDown);
    rootEl.addEventListener('pointermove', onPointerMove);
    rootEl.addEventListener('pointerup', onPointerUp);
    rootEl.addEventListener('pointercancel', onPointerUp);
    rootEl.addEventListener('click', onClick);
    rootEl.addEventListener('submit', onSubmit);
    render();
  },

  update(state, _event, ctx) {
    if (!state || !rootEl) return;
    currentState = state;
    currentCtx = ctx;
    const histLen = (state.syncHistory || []).length;
    if (histLen === 0 && lastRevealCount > 0) {
      clearRevealTimer();
      revealOverlay = null;
      lastRevealCount = 0;
      dialVal = 50;
      render();
      return;
    }
    if (histLen > lastRevealCount && state.lastReveal) {
      lastRevealCount = histLen;
      revealOverlay = state.lastReveal;
      dialVal = 50;
      clearRevealTimer();
      currentCtx?.audio?.score?.();
      if (state.lastReveal.syncPct >= 82 || state.lastReveal.pts >= 3) {
        currentCtx?.confetti?.(60);
      }
      render();
      revealTimer = setTimeout(() => {
        revealTimer = null;
        revealOverlay = null;
        if (currentState?.status === 'finished') {
          currentCtx?.onReplayFinished?.();
        }
        render();
      }, 2800);
      return;
    }
    if (!revealOverlay) render();
  },

  unmount() {
    clearRevealTimer();
    if (rootEl) {
      rootEl.removeEventListener('pointerdown', onPointerDown);
      rootEl.removeEventListener('pointermove', onPointerMove);
      rootEl.removeEventListener('pointerup', onPointerUp);
      rootEl.removeEventListener('pointercancel', onPointerUp);
      rootEl.removeEventListener('click', onClick);
      rootEl.removeEventListener('submit', onSubmit);
    }
    rootEl = null;
    currentState = null;
    currentCtx = null;
    revealOverlay = null;
    dragging = false;
    busy = false;
    lastRevealCount = 0;
  },
};
