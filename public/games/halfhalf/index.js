/* Half & Half — Split-Canvas Mystery Stitch Client Plugin */

import { drawShareCardBase, exportCanvasShareCard } from '../../js/shareCard.js';

const PALETTE = ['#1F2421', '#E05A47', '#2A7B76', '#D99B26', '#7A5BA8', '#2F9E66', '#3B82F6', '#EC4899'];

let rootEl = null;
let canvasEl = null;
let currentState = null;
let currentCtx = null;

let myStrokes = [];
let activeStroke = null;
let activeColor = '#1F2421';
let drawing = false;
let busy = false;
let lastGalleryCount = 0;
let revealOverlay = null;
let revealTimer = null;

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function getPlayer(players, seat) {
  if (Array.isArray(players)) return players.find((p) => p && p.seat === seat) || players[seat] || { name: `Player ${seat + 1}` };
  return { name: `Player ${seat + 1}` };
}

function clearTimers() {
  if (revealTimer) { clearTimeout(revealTimer); revealTimer = null; }
}

function drawStrokesOnCtx(ctx, strokes, yOffset, scaleX, scaleY) {
  for (const s of strokes || []) {
    if (!s || !Array.isArray(s.pts) || s.pts.length < 2) continue;
    ctx.save();
    ctx.strokeStyle = s.color || '#1F2421';
    ctx.lineWidth = Math.max(2, (s.size || 5) * (scaleX / 4));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(s.pts[0][0] * scaleX, yOffset + s.pts[0][1] * scaleY);
    for (let i = 1; i < s.pts.length; i += 1) {
      ctx.lineTo(s.pts[i][0] * scaleX, yOffset + s.pts[i][1] * scaleY);
    }
    ctx.stroke();
    ctx.restore();
  }
}

function paintMasterpiece(canvas, art) {
  if (!canvas || !art) return;
  canvas.width = 400;
  canvas.height = 600;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 400, 600);
  drawStrokesOnCtx(ctx, art.topStrokes, 0, 4, 3);
  drawStrokesOnCtx(ctx, art.bottomStrokes, 300, 4, 3);
  // Subtle stitch crease line
  ctx.save();
  ctx.strokeStyle = 'rgba(217,155,38,0.28)';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(0, 300);
  ctx.lineTo(400, 300);
  ctx.stroke();
  ctx.restore();
}

function redrawDraftCanvas() {
  if (!canvasEl || !currentState) return;
  canvasEl.width = 400;
  canvasEl.height = 300;
  const ctx = canvasEl.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 400, 300);

  // Seam guide ticks for bottom drawer!
  if (currentState.phase === 'bottom' && Array.isArray(currentState.seamStubs)) {
    for (const stub of currentState.seamStubs) {
      ctx.save();
      ctx.strokeStyle = stub.color || '#1F2421';
      ctx.lineWidth = Math.max(3, stub.size || 5);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(stub.x * 4, 0);
      ctx.lineTo(stub.x * 4, 16);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Subtle dashed edge where halves stitch together
  const seamY = currentState.phase === 'top' ? 297 : 3;
  ctx.save();
  ctx.strokeStyle = 'rgba(217,155,38,0.55)';
  ctx.lineWidth = 2;
  ctx.setLineDash([7, 7]);
  ctx.beginPath();
  ctx.moveTo(0, seamY);
  ctx.lineTo(400, seamY);
  ctx.stroke();
  ctx.restore();

  drawStrokesOnCtx(ctx, myStrokes, 0, 4, 3);
  if (activeStroke) drawStrokesOnCtx(ctx, [activeStroke], 0, 4, 3);
}

function render() {
  if (!rootEl || !currentState || !currentCtx) return;
  const st = currentState;
  const ctx = currentCtx;
  const mySeat = ctx.mySeat ?? 0;
  const oppSeat = 1 - mySeat;
  const opp = getPlayer(ctx.players, oppSeat);

  if (revealOverlay) {
    rootEl.innerHTML = `
      <div class="hh-root">
        <div class="hh-top">
          <span class="hh-chip is-accent">Masterpiece #${revealOverlay.round}</span>
          <span class="hh-chip">Curtain Reveal!</span>
        </div>
        <div class="hh-prompt">
          <div class="hh-prompt-title">${escapeHtml(revealOverlay.prompt)}</div>
          <div class="hh-prompt-sub">Top: ${escapeHtml(getPlayer(ctx.players, revealOverlay.topSeat).name)} · Bottom: ${escapeHtml(getPlayer(ctx.players, revealOverlay.bottomSeat).name)}</div>
        </div>
        <div class="hh-canvas-shell is-stitched">
          <canvas class="hh-canvas" data-stitched="1"></canvas>
        </div>
        <div class="hh-toolbar">
          <button type="button" class="hh-btn" data-share-idx="${(st.gallery?.length || 1) - 1}">📸 Save / Share</button>
          ${st.status === 'playing' ? `<button type="button" class="hh-btn-ghost" data-next="1">Next Drawing →</button>` : ''}
        </div>
      </div>
    `;
    paintMasterpiece(rootEl.querySelector('[data-stitched]'), revealOverlay);
    return;
  }

  if (st.status === 'finished') {
    const gallery = st.gallery || [];
    rootEl.innerHTML = `
      <div class="hh-root">
        <div class="hh-top">
          <span class="hh-chip is-accent">Gallery Ready</span>
          <span class="hh-chip">${gallery.length} masterpiece${gallery.length === 1 ? '' : 's'}</span>
        </div>
        <div class="hh-gallery-grid">
          ${gallery.map((art, idx) => `
            <div class="hh-art-card">
              <div class="hh-art-title">${escapeHtml(art.prompt)}</div>
              <canvas class="hh-art-canvas" data-gallery="${idx}"></canvas>
              <button type="button" class="hh-btn-ghost" data-share-idx="${idx}">📸 Share</button>
            </div>
          `).join('')}
        </div>
      </div>
    `;
    gallery.forEach((art, idx) => paintMasterpiece(rootEl.querySelector(`[data-gallery="${idx}"]`), art));
    return;
  }

  const isMyTurn = st.turnSeat === mySeat;
  const roleLabel = st.phase === 'top' ? 'TOP HALF' : 'BOTTOM HALF';

  if (!isMyTurn) {
    rootEl.innerHTML = `
      <div class="hh-root">
        <div class="hh-top">
          <span class="hh-chip is-accent">Drawing ${st.round}/${st.totalRounds}</span>
          <span class="hh-chip">${escapeHtml(roleLabel)}</span>
        </div>
        <div class="hh-prompt">
          <div class="hh-prompt-title">${escapeHtml(st.prompt)}</div>
          <div class="hh-prompt-sub">No peeking! Curtain drops when both halves are ready…</div>
        </div>
        <div class="hh-wait">🎨 ${escapeHtml(opp.name)} is drawing the ${st.phase === 'top' ? 'top' : 'bottom'} half…</div>
      </div>
    `;
    return;
  }

  rootEl.innerHTML = `
    <div class="hh-root">
      <div class="hh-top">
        <span class="hh-chip is-accent">Drawing ${st.round}/${st.totalRounds}</span>
        <span class="hh-chip">Your part: ${escapeHtml(roleLabel)}</span>
      </div>
      <div class="hh-prompt">
        <div class="hh-prompt-title">${escapeHtml(st.prompt)}</div>
        <div class="hh-prompt-sub">${st.phase === 'top'
          ? 'Bring your waist/neck lines down to the gold seam!'
          : 'Connect onto the tiny colored ticks along the top edge!'}</div>
      </div>
      <div class="hh-canvas-shell">
        <canvas class="hh-canvas" data-draw="1" aria-label="Half and Half drawing canvas"></canvas>
        <span class="hh-seam-note ${st.phase === 'top' ? 'is-bottom' : 'is-top'}">
          ${st.phase === 'top' ? '↓ Connect to partner here ↓' : '↑ Partner’s edge ticks ↑'}
        </span>
      </div>
      <div class="hh-toolbar">
        ${PALETTE.map((hex) => `<button type="button" class="hh-swatch${activeColor === hex ? ' is-active' : ''}" data-color="${hex}" style="background:${hex}" aria-label="Color ${hex}"></button>`).join('')}
      </div>
      <div class="hh-toolbar">
        <button type="button" class="hh-btn-ghost" data-undo="1">↩ Undo</button>
        <button type="button" class="hh-btn-ghost" data-clear="1">🗑 Clear</button>
        <button type="button" class="hh-btn" data-done="1" ${myStrokes.length === 0 || busy ? 'disabled' : ''}>✨ Lock ${st.phase === 'top' ? 'Top' : 'Bottom'} Half</button>
      </div>
    </div>
  `;

  canvasEl = rootEl.querySelector('[data-draw]');
  redrawDraftCanvas();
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
  if (!e.target.closest?.('[data-draw]') || busy || revealOverlay) return;
  const pt = eventToPct(e);
  if (!pt) return;
  e.preventDefault();
  try { canvasEl.setPointerCapture(e.pointerId); } catch (_) {}
  drawing = true;
  activeStroke = { color: activeColor, size: 6, pts: [pt] };
  redrawDraftCanvas();
}

function onPointerMove(e) {
  if (!drawing || !activeStroke) return;
  const pt = eventToPct(e);
  if (!pt) return;
  e.preventDefault();
  activeStroke.pts.push(pt);
  if (activeStroke.pts.length > 140) activeStroke.pts.shift();
  redrawDraftCanvas();
}

function onPointerUp() {
  if (!drawing || !activeStroke) return;
  drawing = false;
  if (activeStroke.pts.length >= 2) {
    myStrokes.push(activeStroke);
  }
  activeStroke = null;
  const doneBtn = rootEl?.querySelector('[data-done]');
  if (doneBtn) doneBtn.disabled = myStrokes.length === 0;
  redrawDraftCanvas();
}

async function handleShare(idx) {
  const art = currentState?.gallery?.[idx];
  if (!art || !currentCtx) return;
  const topName = getPlayer(currentCtx.players, art.topSeat).name;
  const botName = getPlayer(currentCtx.players, art.bottomSeat).name;

  const canvas = document.createElement('canvas');
  const { ctx, colors, width } = drawShareCardBase(canvas, {
    badge: 'Half & Half Masterpiece',
    title: art.prompt,
    subtitle: `Top: ${topName} · Bottom: ${botName}`,
  });

  // Draw white stitched art frame
  const artW = 560;
  const artH = 840;
  const ax = (width - artW) / 2;
  const ay = 350;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(ax, ay, artW, artH);
  ctx.strokeStyle = colors.gold;
  ctx.lineWidth = 6;
  ctx.strokeRect(ax, ay, artW, artH);

  ctx.save();
  ctx.translate(ax, ay);
  drawStrokesOnCtx(ctx, art.topStrokes, 0, artW / 100, (artH / 2) / 100);
  drawStrokesOnCtx(ctx, art.bottomStrokes, artH / 2, artW / 100, (artH / 2) / 100);
  ctx.restore();

  const res = await exportCanvasShareCard(canvas, 'iddaram-half-and-half.png', `We drew "${art.prompt}" blind on Iddaram!`);
  if (res.ok) currentCtx.toast?.(res.method === 'share' ? 'Shared masterpiece!' : 'Saved Story card PNG!');
}

function onClick(e) {
  const swatch = e.target.closest?.('[data-color]');
  if (swatch) {
    activeColor = swatch.dataset.color;
    rootEl.querySelectorAll('[data-color]').forEach((b) => b.classList.toggle('is-active', b === swatch));
    return;
  }
  if (e.target.closest?.('[data-undo]')) {
    myStrokes.pop();
    const doneBtn = rootEl?.querySelector('[data-done]');
    if (doneBtn) doneBtn.disabled = myStrokes.length === 0;
    redrawDraftCanvas();
    return;
  }
  if (e.target.closest?.('[data-clear]')) {
    myStrokes = [];
    const doneBtn = rootEl?.querySelector('[data-done]');
    if (doneBtn) doneBtn.disabled = true;
    redrawDraftCanvas();
    return;
  }
  if (e.target.closest?.('[data-next]')) {
    clearTimers();
    revealOverlay = null;
    myStrokes = [];
    render();
    return;
  }
  const shareBtn = e.target.closest?.('[data-share-idx]');
  if (shareBtn) {
    handleShare(Number(shareBtn.dataset.shareIdx));
    return;
  }
  if (e.target.closest?.('[data-done]') && !busy && myStrokes.length > 0) {
    busy = true;
    currentCtx.audio?.click?.();
    const strokesToSend = [...myStrokes];
    Promise.resolve(currentCtx.sendAction('submitHalf', { strokes: strokesToSend })).then((res) => {
      if (res?.ok) myStrokes = [];
    }).finally(() => {
      busy = false;
      render();
    });
  }
}

export default {
  mount(container, ctx, state) {
    this.unmount();
    rootEl = container;
    currentCtx = ctx;
    currentState = state;
    lastGalleryCount = (state?.gallery || []).length;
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
    const gLen = (state.gallery || []).length;
    if (gLen === 0 && lastGalleryCount > 0) {
      clearTimers();
      revealOverlay = null;
      lastGalleryCount = 0;
      myStrokes = [];
      render();
      return;
    }
    if (gLen > lastGalleryCount && state.lastReveal) {
      lastGalleryCount = gLen;
      revealOverlay = state.lastReveal;
      clearTimers();
      currentCtx?.audio?.score?.();
      currentCtx?.confetti?.(70);
      render();
      if (state.status === 'finished') {
        // Let players admire & share their masterpiece before showing hub victory modal
        revealTimer = setTimeout(() => {
          revealTimer = null;
          revealOverlay = null;
          currentCtx?.onReplayFinished?.();
          render();
        }, 4200);
      }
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
    activeStroke = null;
    myStrokes = [];
    busy = false;
    lastGalleryCount = 0;
  },
};
