/* Perfect Cut — Viral Precision Duel Client Plugin */

import { drawShareCardBase, exportCanvasShareCard } from '../../js/shareCard.js';

let rootEl = null;
let canvasEl = null;
let currentState = null;
let currentCtx = null;

let strokePts = [];
let drawing = false;
let holdStartTs = 0;
let holdRaf = null;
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

function clearTimers() {
  if (revealTimer) { clearTimeout(revealTimer); revealTimer = null; }
  if (holdRaf) { cancelAnimationFrame(holdRaf); holdRaf = null; }
}

function drawStrokeCanvas() {
  if (!canvasEl) return;
  const ctx = canvasEl.getContext('2d');
  if (!ctx) return;
  const S = 400;
  canvasEl.width = S;
  canvasEl.height = S;

  const dark = document.documentElement.getAttribute('data-mode') === 'dark';
  const styles = getComputedStyle(document.documentElement);
  const p0 = (styles.getPropertyValue('--p0') || '#E05A47').trim();
  const p1 = (styles.getPropertyValue('--p1') || '#2A7B76').trim();
  const gold = (styles.getPropertyValue('--gold') || '#D99B26').trim();

  ctx.clearRect(0, 0, S, S);
  // Subtle guide grid
  ctx.strokeStyle = dark ? 'rgba(255,255,255,0.06)' : 'rgba(31,36,33,0.06)';
  ctx.lineWidth = 1;
  for (let i = 40; i < S; i += 40) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, S); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(S, i); ctx.stroke();
  }

  const ch = revealOverlay ? revealOverlay.challenge : currentState?.current;
  if (!ch) return;

  // Background shapes for challenge context
  if (ch.id === 'slice') {
    ctx.save();
    ctx.fillStyle = dark ? '#4A312B' : '#FCE2DA';
    ctx.strokeStyle = p0;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(200, 200, 136, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Frosting center swirl
    ctx.fillStyle = gold;
    ctx.beginPath();
    ctx.arc(200, 200, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (ch.id === 'circle') {
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.22)' : 'rgba(31,36,33,0.18)';
    ctx.beginPath();
    ctx.arc(200, 200, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  const renderLine = (pts, color, width = 6, dashed = false) => {
    if (!Array.isArray(pts) || pts.length < 2) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (dashed) ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(pts[0][0] * 4, pts[0][1] * 4);
    for (let i = 1; i < pts.length; i += 1) {
      ctx.lineTo(pts[i][0] * 4, pts[i][1] * 4);
    }
    ctx.stroke();
    ctx.restore();
  };

  if (revealOverlay) {
    // Draw math truth reference for circle
    if (ch.id === 'circle') {
      ctx.save();
      ctx.strokeStyle = gold;
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.arc(200, 200, 124, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    renderLine(revealOverlay.results[0]?.points, p0, 6);
    renderLine(revealOverlay.results[1]?.points, p1, 6);
    return;
  }

  const myColor = (currentCtx?.mySeat ?? 0) === 0 ? p0 : p1;
  const activePts = strokePts.length > 0 ? strokePts : currentState?.submissions?.[currentCtx?.mySeat ?? 0]?.points || [];
  renderLine(activePts, myColor, 7);
}

function render() {
  if (!rootEl || !currentState || !currentCtx) return;
  const st = currentState;
  const ctx = currentCtx;
  const mySeat = ctx.mySeat ?? 0;
  const oppSeat = 1 - mySeat;
  const me = getPlayer(ctx.players, mySeat);
  const opp = getPlayer(ctx.players, oppSeat);
  const disp = revealOverlay || null;
  const ch = disp ? disp.challenge : st.current;
  const myDone = Boolean(st.submissions?.[mySeat]);

  let stageHtml = '';
  if (ch && (ch.id === 'circle' || ch.id === 'slice' || ch.id === 'angle')) {
    stageHtml = `<canvas class="pc-canvas" data-canvas="1" aria-label="${escapeHtml(ch.title)}"></canvas>`;
  } else if (ch && ch.id === 'hold') {
    if (disp) {
      stageHtml = `<div style="text-align:center;padding:20px;"><div style="font-size:2.4rem;">⏱️</div><div style="font-family:var(--font-display);font-size:1.5rem;font-weight:800;">Target: ${(ch.targetMs / 1000).toFixed(2)}s</div></div>`;
    } else if (myDone) {
      stageHtml = `<div class="pc-hold-btn" style="opacity:0.75;">✅<span class="pc-hold-sub">${escapeHtml(st.submissions[mySeat].detail)}</span></div>`;
    } else {
      stageHtml = `<button type="button" class="pc-hold-btn" data-hold="1"><span data-hold-txt="1">HOLD</span><span class="pc-hold-sub" data-hold-sub="1">Release at ${(ch.targetMs / 1000).toFixed(2)}s</span></button>`;
    }
  } else if (ch && ch.id === 'midpoint') {
    const markers = disp
      ? `<span class="pc-bar-marker truth" style="left:50%"></span>
         <span class="pc-bar-marker seat-0" style="left:${disp.results[0].x ?? 50}%"></span>
         <span class="pc-bar-marker seat-1" style="left:${disp.results[1].x ?? 50}%"></span>`
      : myDone
        ? `<span class="pc-bar-marker seat-${mySeat}" style="left:${st.submissions[mySeat].x ?? 50}%"></span>`
        : '';
    stageHtml = `
      <div class="pc-bar-stage">
        <div class="pc-sub">${disp ? 'Gold line = exact 50%!' : myDone ? 'Locked! Waiting for partner…' : 'Tap anywhere on the bar!'}</div>
        <div class="pc-bar" data-bar="1">${markers}</div>
      </div>
    `;
  }

  let footerHtml = '';
  if (disp) {
    footerHtml = `
      <div class="pc-reveal">
        <div class="pc-reveal-row">
          <div class="pc-score-box seat-0">
            <span class="pc-score-name">${escapeHtml(getPlayer(ctx.players, 0).name)}</span>
            <span class="pc-score-val">${disp.results[0].score.toFixed(1)}%</span>
            <span class="pc-score-det">${escapeHtml(disp.results[0].detail)}</span>
          </div>
          <div class="pc-score-box seat-1">
            <span class="pc-score-name">${escapeHtml(getPlayer(ctx.players, 1).name)}</span>
            <span class="pc-score-val">${disp.results[1].score.toFixed(1)}%</span>
            <span class="pc-score-det">${escapeHtml(disp.results[1].detail)}</span>
          </div>
        </div>
      </div>
      ${st.status === 'finished'
        ? `<button type="button" class="pc-btn" data-share="1">📸 Share Precision Card</button>`
        : `<button type="button" class="pc-btn-ghost" data-next="1">Next Challenge →</button>`}
    `;
  } else if (st.status === 'finished') {
    footerHtml = `<button type="button" class="pc-btn" data-share="1">📸 Share Precision Card</button>`;
  } else if (myDone) {
    footerHtml = `<div class="pc-chip is-accent">✅ Locked in! Waiting for ${escapeHtml(opp.name)}…</div>`;
  } else if (st.opponentSubmitted) {
    footerHtml = `<div class="pc-chip is-accent">${escapeHtml(opp.name)} finished! Your turn!</div>`;
  }

  rootEl.innerHTML = `
    <div class="pc-root">
      <div class="pc-top">
        <span class="pc-chip is-accent">Round ${disp ? disp.round : st.round}/${st.totalRounds}</span>
        <span class="pc-chip">${escapeHtml(me.name)} ${st.scores[mySeat].toFixed(0)} — ${st.scores[oppSeat].toFixed(0)} ${escapeHtml(opp.name)}</span>
      </div>
      <div class="pc-prompt">
        <div class="pc-title">${escapeHtml(ch?.icon || '')} ${escapeHtml(ch?.title || '')}</div>
        <div class="pc-sub">${escapeHtml(ch?.prompt || '')}</div>
      </div>
      <div class="pc-stage">${stageHtml}</div>
      ${footerHtml}
    </div>
  `;

  canvasEl = rootEl.querySelector('[data-canvas]');
  if (canvasEl) drawStrokeCanvas();
}

function submitPayload(payload) {
  if (busy || !currentCtx || !currentState || currentState.status !== 'playing') return;
  busy = true;
  currentCtx.audio?.click?.();
  currentCtx.haptics?.(12);
  Promise.resolve(currentCtx.sendAction('submit', payload)).finally(() => {
    busy = false;
    strokePts = [];
    render();
  });
}

function eventToPct(e) {
  if (!canvasEl) return null;
  const r = canvasEl.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  return [
    Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)),
    Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100)),
  ];
}

function onPointerDown(e) {
  if (revealOverlay || busy || !currentState || currentState.status !== 'playing') return;
  const mySeat = currentCtx?.mySeat ?? 0;
  if (currentState.submissions?.[mySeat]) return;

  // Drawing challenges
  if (e.target.closest?.('[data-canvas]')) {
    const pt = eventToPct(e);
    if (!pt) return;
    e.preventDefault();
    try { canvasEl.setPointerCapture(e.pointerId); } catch (_) {}
    drawing = true;
    strokePts = [pt];
    drawStrokeCanvas();
    return;
  }

  // Hold stopwatch challenge
  const holdBtn = e.target.closest?.('[data-hold]');
  if (holdBtn) {
    e.preventDefault();
    try { holdBtn.setPointerCapture(e.pointerId); } catch (_) {}
    holdStartTs = performance.now();
    holdBtn.classList.add('is-holding');
    const txt = holdBtn.querySelector('[data-hold-txt]');
    const sub = holdBtn.querySelector('[data-hold-sub]');
    const tick = () => {
      if (!holdStartTs) return;
      const el = (performance.now() - holdStartTs) / 1000;
      if (txt) txt.textContent = el < 1.3 ? `${el.toFixed(2)}s` : '?.??s';
      if (sub) sub.textContent = el < 1.3 ? 'Keep counting…' : 'Release when you feel 4.00s!';
      holdRaf = requestAnimationFrame(tick);
    };
    holdRaf = requestAnimationFrame(tick);
    return;
  }

  // Midpoint tap
  const bar = e.target.closest?.('[data-bar]');
  if (bar) {
    const r = bar.getBoundingClientRect();
    const x = Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100));
    submitPayload({ x });
  }
}

function onPointerMove(e) {
  if (!drawing) return;
  const pt = eventToPct(e);
  if (!pt) return;
  e.preventDefault();
  strokePts.push(pt);
  if (strokePts.length > 180) strokePts.shift();
  drawStrokeCanvas();
}

function onPointerUp(e) {
  if (drawing) {
    drawing = false;
    const pts = [...strokePts];
    strokePts = [];
    if (pts.length >= 2) submitPayload({ points: pts });
    return;
  }
  if (holdStartTs > 0) {
    const elapsedMs = Math.round(performance.now() - holdStartTs);
    holdStartTs = 0;
    if (holdRaf) { cancelAnimationFrame(holdRaf); holdRaf = null; }
    rootEl?.querySelector('[data-hold]')?.classList.remove('is-holding');
    submitPayload({ elapsedMs });
  }
}

async function handleShare() {
  if (!currentState || !currentCtx) return;
  const p0 = getPlayer(currentCtx.players, 0).name;
  const p1 = getPlayer(currentCtx.players, 1).name;
  const s0 = currentState.scores[0].toFixed(1);
  const s1 = currentState.scores[1].toFixed(1);
  const canvas = document.createElement('canvas');
  const { ctx, colors, width } = drawShareCardBase(canvas, {
    badge: 'Perfect Cut Precision Duel',
    title: `${s0} vs ${s1}`,
    subtitle: `${p0} vs ${p1}`,
  });

  let y = 440;
  for (const h of (currentState.history || [])) {
    ctx.fillStyle = colors.dark ? '#2B2F3B' : '#F7F3EC';
    ctx.fillRect(96, y, width - 192, 112);
    ctx.fillStyle = colors.ink;
    ctx.font = '800 32px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${h.challenge.icon} ${h.challenge.title}`, 130, y + 66);
    ctx.textAlign = 'right';
    ctx.fillStyle = colors.p0;
    ctx.fillText(`${h.results[0].score.toFixed(1)}%`, width - 290, y + 66);
    ctx.fillStyle = colors.p1;
    ctx.fillText(`${h.results[1].score.toFixed(1)}%`, width - 126, y + 66);
    y += 132;
  }

  const res = await exportCanvasShareCard(canvas, 'iddaram-perfect-cut.png', `We battled in Perfect Cut on Iddaram (${s0} vs ${s1})!`);
  if (res.ok) currentCtx.toast?.(res.method === 'share' ? 'Shared Perfect Cut card!' : 'Saved Perfect Cut Story card!');
}

function onClick(e) {
  if (e.target.closest?.('[data-share]')) {
    handleShare();
    return;
  }
  if (e.target.closest?.('[data-next]')) {
    clearTimers();
    revealOverlay = null;
    if (currentState?.status === 'finished') currentCtx?.onReplayFinished?.();
    render();
  }
}

export default {
  mount(container, ctx, state) {
    this.unmount();
    rootEl = container;
    currentCtx = ctx;
    currentState = state;
    lastRevealCount = (state?.history || []).length;
    rootEl.addEventListener('pointerdown', onPointerDown);
    rootEl.addEventListener('pointermove', onPointerMove);
    rootEl.addEventListener('pointerup', onPointerUp);
    rootEl.addEventListener('pointercancel', onPointerUp);
    rootEl.addEventListener('click', onClick);
    render();
  },
  update(state, _event, ctx) {
    if (!state || !rootEl) return;
    currentState = state;
    currentCtx = ctx;
    const hLen = (state.history || []).length;
    if (hLen === 0 && lastRevealCount > 0) {
      clearTimers();
      revealOverlay = null;
      lastRevealCount = 0;
      strokePts = [];
      render();
      return;
    }
    if (hLen > lastRevealCount && state.lastReveal) {
      lastRevealCount = hLen;
      revealOverlay = state.lastReveal;
      strokePts = [];
      clearTimers();
      currentCtx?.audio?.score?.();
      currentCtx?.confetti?.(48);
      render();
      revealTimer = setTimeout(() => {
        revealTimer = null;
        revealOverlay = null;
        if (currentState?.status === 'finished') currentCtx?.onReplayFinished?.();
        render();
      }, 2800);
      return;
    }
    if (!revealOverlay) render();
  },
  unmount() {
    clearTimers();
    if (rootEl) {
      rootEl.removeEventListener('pointerdown', onPointerDown);
      rootEl.removeEventListener('pointermove', onPointerMove);
      rootEl.removeEventListener('pointerup', onPointerUp);
      rootEl.removeEventListener('pointercancel', onPointerUp);
      rootEl.removeEventListener('click', onClick);
    }
    rootEl = null;
    canvasEl = null;
    currentState = null;
    currentCtx = null;
    revealOverlay = null;
    drawing = false;
    holdStartTs = 0;
    strokePts = [];
    busy = false;
    lastRevealCount = 0;
  },
};
