/* Sketch & Guess (Pictionary for Two) client plugin for Iddaram */

import { getWordSampleSvg } from './samples.js';

const LOGICAL_W = 800;
const LOGICAL_H = 600;
const PAPER_LIGHT = '#FFFDF9';
const PAPER_DARK = '#F3EEE4';

const INK_COLORS = [
  { hex: '#1F2421', label: 'Charcoal' },
  { hex: '#E05A47', label: 'Coral' },
  { hex: '#F28C28', label: 'Tangerine' },
  { hex: '#E5B80B', label: 'Sunshine' },
  { hex: '#2F9E66', label: 'Forest' },
  { hex: '#2A7B76', label: 'Ocean' },
  { hex: '#3B6FD8', label: 'Cobalt' },
  { hex: '#8B5CF6', label: 'Berry' },
];

const BRUSH_SIZES = [
  { width: 3.5, label: 'Fine', dot: 7 },
  { width: 8, label: 'Medium', dot: 13 },
  { width: 16, label: 'Bold', dot: 20 },
];

const CATEGORY_LABELS = {
  mixed: 'Mixed Pack',
  food: 'Food',
  animals: 'Animals',
  everyday: 'Everyday',
  romance: 'Romance',
};

const CHUNK_POINT_THRESHOLD = 20;
const CHUNK_FLUSH_MS = 240;
const MIN_POINT_DIST = 0.0028;

let rootEl = null;
let ui = null;
let ctxRef = null;
let currentState = null;

// Drawing tool state
let selectedColor = INK_COLORS[0].hex;
let isEraser = false;
let selectedWidth = BRUSH_SIZES[1].width;

// Active pointer stroke state
let isPointerDown = false;
let activePointerId = null;
let currentGroupId = null;
let groupSeq = 0;
let activeChunkPoints = [];
let lastFlushTime = 0;
let inFlightStrokes = [];

// Incremental canvas tracking (prevents flicker)
let boardCtx = null;
let liveCtx = null;
let renderedRoundKey = null;
let renderedStrokeIds = [];
let canvasCssWidth = 0;
let canvasCssHeight = 0;
let canvasDpr = 1;
let resizeObserver = null;
let themeObserver = null;
let lastPaperColor = PAPER_LIGHT;

// Event deduplication
let lastEventKey = null;
let pendingAction = false;
let lastRenderedPhaseKey = null;
let lastWordDisplayKey = null;
let lastGuessLogKey = null;
let lastGuessCount = 0;
let showSampleRef = false;
let lastSampleRoundKey = null;

function getPaperColor() {
  const isDark =
    document.documentElement.getAttribute('data-mode') === 'dark' ||
    document.body?.getAttribute('data-mode') === 'dark';
  return isDark ? PAPER_DARK : PAPER_LIGHT;
}

function getPlayer(seat) {
  const players = ctxRef?.players || [];
  return players.find((p) => p.seat === seat) || {
    seat,
    name: seat === 0 ? 'Player 1' : 'Player 2',
    avatar: seat === 0 ? '🦊' : '🐰',
  };
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildShell(container) {
  container.innerHTML = `
    <div class="sk-root" data-el="root">
      <!-- Top Score & Round Strip -->
      <div class="sk-top-bar" data-el="topBar">
        <div class="sk-round-meta">
          <span class="sk-round-pill" data-el="roundPill">Round 1 / 4</span>
          <span class="sk-cat-pill" data-el="catPill">Mixed Pack</span>
        </div>

        <div class="sk-scores" data-el="scores">
          <div class="sk-player-pill sk-p0" data-el="p0Pill">
            <span class="sk-p-info" data-el="p0Info">🦊 Player 1</span>
            <span class="sk-p-role" data-el="p0Role">🎨 Drawing</span>
            <strong class="sk-p-score" data-el="p0Score">0</strong>
          </div>
          <div class="sk-player-pill sk-p1" data-el="p1Pill">
            <span class="sk-p-info" data-el="p1Info">🐰 Player 2</span>
            <span class="sk-p-role" data-el="p1Role">💭 Guessing</span>
            <strong class="sk-p-score" data-el="p1Score">0</strong>
          </div>
        </div>
      </div>

      <!-- Word Prompt / Masked Blanks Banner -->
      <div class="sk-prompt-banner" data-el="promptBanner">
        <div class="sk-prompt-left">
          <span class="sk-prompt-label" data-el="promptLabel">Secret Word</span>
          <div class="sk-word-display" data-el="wordDisplay"></div>
        </div>
        <div class="sk-prompt-right" data-el="promptRight"></div>
        <div class="sk-sample-drawer hidden" data-el="sampleDrawer">
          <div class="sk-sample-pad" data-el="samplePad" aria-hidden="true"></div>
          <div class="sk-sample-meta">
            <strong>Sample sketch guide</strong>
            <span>Only you can see this — use it for quick inspiration anytime.</span>
          </div>
        </div>
      </div>

      <!-- Round Over Banner (shown during roundOver phase above canvas so art stays visible!) -->
      <div class="sk-round-over hidden" data-el="roundOverBanner">
        <div class="sk-ro-text">
          <div class="sk-ro-headline" data-el="roHeadline">Guessed it!</div>
          <div class="sk-ro-word-row">
            <span class="sk-ro-word-label">The word was</span>
            <strong class="sk-ro-word" data-el="roWord">PIZZA</strong>
            <span class="sk-ro-pts" data-el="roPts">+2 pts</span>
          </div>
        </div>
        <button type="button" class="btn btn-primary sk-next-btn" data-el="nextRoundBtn">Next Round →</button>
      </div>

      <!-- Main Stage: Canvas Column + Side Guess Panel -->
      <div class="sk-stage" data-el="stage">
        <div class="sk-canvas-col">
          <div class="sk-canvas-card" data-el="canvasCard">
            <div class="sk-canvas-wrap" data-el="canvasWrap">
              <canvas class="sk-canvas sk-board-canvas" data-el="boardCanvas"></canvas>
              <canvas class="sk-canvas sk-live-canvas" data-el="liveCanvas"></canvas>

              <!-- Live indicator for guesser -->
              <div class="sk-live-badge hidden" data-el="liveBadge">
                <span class="sk-live-dot"></span> Live Sketch
              </div>

              <!-- Choosing Phase Overlay -->
              <div class="sk-overlay hidden" data-el="choosingOverlay">
                <div class="sk-choosing-box" data-el="choosingBox"></div>
              </div>
            </div>

            <!-- Drawer Toolbar -->
            <div class="sk-toolbar hidden" data-el="toolbar">
              <div class="sk-tool-group sk-colors" data-el="colorGroup" role="group" aria-label="Ink colors"></div>
              <div class="sk-tool-divider"></div>
              <div class="sk-tool-group sk-sizes" data-el="sizeGroup" role="group" aria-label="Brush sizes"></div>
              <div class="sk-tool-divider"></div>
              <div class="sk-tool-group sk-actions">
                <button type="button" class="sk-tool-btn" data-el="eraserBtn" title="Eraser" aria-label="Eraser">
                  <span>🧹</span><span class="sk-btn-txt">Erase</span>
                </button>
                <button type="button" class="sk-tool-btn" data-el="undoBtn" title="Undo stroke" aria-label="Undo stroke">
                  <span>↩</span><span class="sk-btn-txt">Undo</span>
                </button>
                <button type="button" class="sk-tool-btn" data-el="clearBtn" title="Clear canvas" aria-label="Clear canvas">
                  <span>🗑</span><span class="sk-btn-txt">Clear</span>
                </button>
                <button type="button" class="sk-tool-btn is-hint" data-el="hintBtn" title="Reveal 1 hint letter">
                  <span>💡</span><span class="sk-btn-txt" data-el="hintBtnTxt">Hint (0/2)</span>
                </button>
                <button type="button" class="sk-tool-btn is-skip" data-el="drawerSkipBtn" title="Skip word">
                  <span>⏭</span><span class="sk-btn-txt">Skip</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Right Side Panel: Live Guesses & Input -->
        <aside class="sk-side-panel" data-el="sidePanel">
          <div class="sk-guess-card">
            <div class="sk-guess-head">
              <span class="sk-card-title">Guesses</span>
              <span class="sk-guess-count" data-el="guessCount">0 tries</span>
            </div>

            <div class="sk-guess-log" data-el="guessLog">
              <div class="sk-guess-empty">Guesses will appear here live!</div>
            </div>

            <form class="sk-guess-form hidden" data-el="guessForm" autocomplete="off">
              <input
                type="text"
                class="sk-guess-input"
                data-el="guessInput"
                placeholder="Type your guess…"
                maxlength="40"
                autocomplete="off"
                autocorrect="off"
                spellcheck="false"
                aria-label="Type your guess"
              />
              <button type="submit" class="btn btn-primary sk-guess-submit" data-el="guessSubmitBtn">Guess</button>
            </form>

            <div class="sk-guesser-footer hidden" data-el="guesserFooter">
              <span class="sk-footer-tip">Stuck? Ask for a 💡 hint or skip!</span>
              <button type="button" class="sk-link-btn" data-el="guesserSkipBtn">Skip word</button>
            </div>

            <div class="sk-drawer-note hidden" data-el="drawerNote">
              Watch your partner's guesses roll in live — tap <strong>💡 Hint</strong> if they need a letter!
            </div>
          </div>
        </aside>
      </div>

      <!-- Finished Match Recap -->
      <div class="sk-recap hidden" data-el="recapCard">
        <div class="sk-recap-head">
          <span class="sk-card-title">Round-by-Round Gallery Recap</span>
          <span class="sk-guess-count" data-el="recapScore">0 – 0</span>
        </div>
        <div class="sk-recap-list" data-el="recapList"></div>
      </div>
    </div>
  `;

  const q = (name) => container.querySelector(`[data-el="${name}"]`);
  return {
    root: q('root'),
    topBar: q('topBar'),
    roundPill: q('roundPill'),
    catPill: q('catPill'),
    p0Pill: q('p0Pill'),
    p0Info: q('p0Info'),
    p0Role: q('p0Role'),
    p0Score: q('p0Score'),
    p1Pill: q('p1Pill'),
    p1Info: q('p1Info'),
    p1Role: q('p1Role'),
    p1Score: q('p1Score'),
    promptBanner: q('promptBanner'),
    promptLabel: q('promptLabel'),
    wordDisplay: q('wordDisplay'),
    promptRight: q('promptRight'),
    sampleDrawer: q('sampleDrawer'),
    samplePad: q('samplePad'),
    roundOverBanner: q('roundOverBanner'),
    roHeadline: q('roHeadline'),
    roWord: q('roWord'),
    roPts: q('roPts'),
    nextRoundBtn: q('nextRoundBtn'),
    stage: q('stage'),
    canvasCard: q('canvasCard'),
    canvasWrap: q('canvasWrap'),
    boardCanvas: q('boardCanvas'),
    liveCanvas: q('liveCanvas'),
    liveBadge: q('liveBadge'),
    choosingOverlay: q('choosingOverlay'),
    choosingBox: q('choosingBox'),
    toolbar: q('toolbar'),
    colorGroup: q('colorGroup'),
    sizeGroup: q('sizeGroup'),
    eraserBtn: q('eraserBtn'),
    undoBtn: q('undoBtn'),
    clearBtn: q('clearBtn'),
    hintBtn: q('hintBtn'),
    hintBtnTxt: q('hintBtnTxt'),
    drawerSkipBtn: q('drawerSkipBtn'),
    guessCount: q('guessCount'),
    guessLog: q('guessLog'),
    guessForm: q('guessForm'),
    guessInput: q('guessInput'),
    guessSubmitBtn: q('guessSubmitBtn'),
    guesserFooter: q('guesserFooter'),
    guesserSkipBtn: q('guesserSkipBtn'),
    drawerNote: q('drawerNote'),
    recapCard: q('recapCard'),
    recapScore: q('recapScore'),
    recapList: q('recapList'),
  };
}

function buildToolbarControls() {
  // Swatches
  ui.colorGroup.innerHTML = '';
  INK_COLORS.forEach((c) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sk-swatch';
    btn.dataset.color = c.hex;
    btn.style.setProperty('--swatch', c.hex);
    btn.title = c.label;
    btn.setAttribute('aria-label', `${c.label} ink`);
    btn.addEventListener('click', () => {
      selectedColor = c.hex;
      isEraser = false;
      ctxRef?.audio?.click?.();
      syncToolbarSelection();
    });
    ui.colorGroup.appendChild(btn);
  });

  // Brush sizes
  ui.sizeGroup.innerHTML = '';
  BRUSH_SIZES.forEach((sz) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sk-size-btn';
    btn.dataset.width = String(sz.width);
    btn.title = `${sz.label} brush`;
    btn.setAttribute('aria-label', `${sz.label} brush`);
    btn.innerHTML = `<span class="sk-size-dot" style="width:${sz.dot}px;height:${sz.dot}px;"></span>`;
    btn.addEventListener('click', () => {
      selectedWidth = sz.width;
      ctxRef?.audio?.click?.();
      syncToolbarSelection();
    });
    ui.sizeGroup.appendChild(btn);
  });

  syncToolbarSelection();
}

function syncToolbarSelection() {
  if (!ui) return;
  ui.colorGroup.querySelectorAll('.sk-swatch').forEach((btn) => {
    btn.classList.toggle('is-active', !isEraser && btn.dataset.color === selectedColor);
  });
  ui.sizeGroup.querySelectorAll('.sk-size-btn').forEach((btn) => {
    btn.classList.toggle('is-active', Number(btn.dataset.width) === selectedWidth);
  });
  ui.eraserBtn.classList.toggle('is-active', isEraser);
  ui.boardCanvas.classList.toggle('is-eraser', isEraser);
}

// --- Canvas Sizing & Smooth Rendering ---

function resizeCanvases() {
  if (!ui || !ui.canvasWrap) return false;
  const rect = ui.canvasWrap.getBoundingClientRect();
  const cssW = Math.max(240, Math.round(rect.width));
  const cssH = Math.max(180, Math.round(rect.height || (cssW * LOGICAL_H) / LOGICAL_W));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  if (cssW === canvasCssWidth && cssH === canvasCssHeight && dpr === canvasDpr) {
    return false;
  }

  canvasCssWidth = cssW;
  canvasCssHeight = cssH;
  canvasDpr = dpr;

  const pixelW = Math.round(cssW * dpr);
  const pixelH = Math.round(cssH * dpr);

  for (const c of [ui.boardCanvas, ui.liveCanvas]) {
    c.width = pixelW;
    c.height = pixelH;
  }

  boardCtx = ui.boardCanvas.getContext('2d');
  liveCtx = ui.liveCanvas.getContext('2d');
  boardCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  liveCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return true;
}

function drawStrokeOnCtx(ctx2d, stroke, paperColor) {
  if (!ctx2d || !stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) return;
  const w = canvasCssWidth || 400;
  const h = canvasCssHeight || 300;
  const scale = w / LOGICAL_W;
  const isEraseStroke = stroke.color === 'eraser';
  const strokeColor = isEraseStroke ? paperColor : (stroke.color || '#1F2421');
  const strokeWidth = Math.max(1.5, (Number(stroke.width) || 6) * scale * (isEraseStroke ? 1.55 : 1));

  const pts = stroke.points;
  ctx2d.save();
  ctx2d.lineCap = 'round';
  ctx2d.lineJoin = 'round';
  ctx2d.strokeStyle = strokeColor;
  ctx2d.fillStyle = strokeColor;
  ctx2d.lineWidth = strokeWidth;

  if (pts.length === 1) {
    const x = pts[0][0] * w;
    const y = pts[0][1] * h;
    ctx2d.beginPath();
    ctx2d.arc(x, y, strokeWidth / 2, 0, Math.PI * 2);
    ctx2d.fill();
    ctx2d.restore();
    return;
  }

  ctx2d.beginPath();
  ctx2d.moveTo(pts[0][0] * w, pts[0][1] * h);

  if (pts.length === 2) {
    ctx2d.lineTo(pts[1][0] * w, pts[1][1] * h);
  } else {
    for (let i = 1; i < pts.length - 1; i += 1) {
      const xc = ((pts[i][0] + pts[i + 1][0]) * 0.5) * w;
      const yc = ((pts[i][1] + pts[i + 1][1]) * 0.5) * h;
      ctx2d.quadraticCurveTo(pts[i][0] * w, pts[i][1] * h, xc, yc);
    }
    const last = pts[pts.length - 1];
    ctx2d.lineTo(last[0] * w, last[1] * h);
  }

  ctx2d.stroke();
  ctx2d.restore();
}

function clearBoardToPaper(paperColor) {
  if (!boardCtx) return;
  boardCtx.save();
  boardCtx.fillStyle = paperColor;
  boardCtx.fillRect(0, 0, canvasCssWidth, canvasCssHeight);
  boardCtx.restore();
}

function redrawLiveLayer() {
  if (!liveCtx) return;
  liveCtx.clearRect(0, 0, canvasCssWidth, canvasCssHeight);
  const paperColor = getPaperColor();

  for (const st of inFlightStrokes) {
    drawStrokeOnCtx(liveCtx, st, paperColor);
  }
  if (isPointerDown && activeChunkPoints.length > 0) {
    drawStrokeOnCtx(
      liveCtx,
      {
        color: isEraser ? 'eraser' : selectedColor,
        width: selectedWidth,
        points: activeChunkPoints,
      },
      paperColor
    );
  }
}

function syncBoardCanvas(state, forceFullRedraw = false) {
  if (!boardCtx || !state) return;
  const paperColor = getPaperColor();
  const roundKey = `${state.roundNumber || 1}:${state.currentRound || 1}`;
  const strokes = state.strokes || [];

  const themeChanged = paperColor !== lastPaperColor;
  const roundChanged = roundKey !== renderedRoundKey;

  let canIncremental =
    !forceFullRedraw &&
    !themeChanged &&
    !roundChanged &&
    strokes.length >= renderedStrokeIds.length;

  if (canIncremental) {
    for (let i = 0; i < renderedStrokeIds.length; i += 1) {
      if (strokes[i]?.id !== renderedStrokeIds[i]) {
        canIncremental = false;
        break;
      }
    }
  }

  if (canIncremental) {
    for (let i = renderedStrokeIds.length; i < strokes.length; i += 1) {
      drawStrokeOnCtx(boardCtx, strokes[i], paperColor);
      renderedStrokeIds.push(strokes[i].id);
    }
  } else {
    lastPaperColor = paperColor;
    renderedRoundKey = roundKey;
    clearBoardToPaper(paperColor);
    renderedStrokeIds = [];
    for (let i = 0; i < strokes.length; i += 1) {
      drawStrokeOnCtx(boardCtx, strokes[i], paperColor);
      renderedStrokeIds.push(strokes[i].id);
    }
  }

  // Reconcile in-flight drawer strokes once echoed by server
  if (inFlightStrokes.length > 0 && strokes.length > 0) {
    // Keep only chunks that have not yet resolved; simple FIFO trim when board grows
    redrawLiveLayer();
  }
}

// --- Pointer Input (Mouse + Touch) ---

function canDrawNow() {
  return Boolean(
    currentState &&
    currentState.status === 'playing' &&
    currentState.phase === 'drawing' &&
    currentState.isDrawer
  );
}

function getNormalizedPoint(ev) {
  const rect = ui.boardCanvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const x = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
  const y = Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height));
  return [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000];
}

function flushActiveChunk(isFinal) {
  if (activeChunkPoints.length === 0) return;

  const pointsToSend = activeChunkPoints.slice();
  const strokePayload = {
    color: isEraser ? 'eraser' : selectedColor,
    width: selectedWidth,
    points: pointsToSend,
    groupId: currentGroupId,
  };

  const localToken = { ...strokePayload };
  inFlightStrokes.push(localToken);

  if (isFinal) {
    activeChunkPoints = [];
  } else {
    // Keep last point as start of next chunk so segments connect seamlessly
    const lastPt = pointsToSend[pointsToSend.length - 1];
    activeChunkPoints = [lastPt];
  }
  lastFlushTime = Date.now();
  redrawLiveLayer();

  Promise.resolve(ctxRef?.sendAction?.('stroke', { stroke: strokePayload })).finally(() => {
    const idx = inFlightStrokes.indexOf(localToken);
    if (idx !== -1) inFlightStrokes.splice(idx, 1);
    redrawLiveLayer();
  });
}

function bindCanvasPointerEvents() {
  const canvas = ui.boardCanvas;

  canvas.addEventListener('pointerdown', (ev) => {
    if (!canDrawNow()) return;
    if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
    ev.preventDefault();

    const pt = getNormalizedPoint(ev);
    if (!pt) return;

    isPointerDown = true;
    activePointerId = ev.pointerId;
    groupSeq += 1;
    currentGroupId = `g${groupSeq}-${Date.now().toString(36)}`;
    activeChunkPoints = [pt];
    lastFlushTime = Date.now();

    try {
      canvas.setPointerCapture(ev.pointerId);
    } catch (_) {}

    redrawLiveLayer();
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (!isPointerDown || ev.pointerId !== activePointerId) return;
    if (!canDrawNow()) {
      isPointerDown = false;
      activePointerId = null;
      activeChunkPoints = [];
      redrawLiveLayer();
      return;
    }
    ev.preventDefault();

    const pt = getNormalizedPoint(ev);
    if (!pt) return;

    const prev = activeChunkPoints[activeChunkPoints.length - 1];
    if (prev) {
      const dist = Math.hypot(pt[0] - prev[0], pt[1] - prev[1]);
      if (dist < MIN_POINT_DIST) return;
    }

    activeChunkPoints.push(pt);
    redrawLiveLayer();

    const elapsed = Date.now() - lastFlushTime;
    if (activeChunkPoints.length >= CHUNK_POINT_THRESHOLD && elapsed >= CHUNK_FLUSH_MS) {
      flushActiveChunk(false);
    }
  });

  const endStroke = (ev) => {
    if (!isPointerDown || ev.pointerId !== activePointerId) return;
    ev.preventDefault();
    try {
      canvas.releasePointerCapture(ev.pointerId);
    } catch (_) {}
    isPointerDown = false;
    activePointerId = null;
    flushActiveChunk(true);
    currentGroupId = null;
  };

  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
}

// --- Action Helpers ---

function runAction(action, payload = {}) {
  if (pendingAction || !ctxRef?.sendAction) return;
  pendingAction = true;
  Promise.resolve(ctxRef.sendAction(action, payload)).finally(() => {
    pendingAction = false;
  });
}

function bindUiEvents() {
  ui.eraserBtn.addEventListener('click', () => {
    isEraser = !isEraser;
    ctxRef?.audio?.click?.();
    syncToolbarSelection();
  });

  ui.undoBtn.addEventListener('click', () => {
    if (!canDrawNow()) return;
    ctxRef?.audio?.click?.();
    ctxRef?.haptics?.(10);
    runAction('undoStroke');
  });

  ui.clearBtn.addEventListener('click', () => {
    if (!canDrawNow()) return;
    ctxRef?.audio?.click?.();
    ctxRef?.haptics?.(14);
    runAction('clearCanvas');
  });

  ui.hintBtn.addEventListener('click', () => {
    if (!canDrawNow()) return;
    ctxRef?.audio?.pop?.();
    ctxRef?.haptics?.(14);
    runAction('hint');
  });

  ui.drawerSkipBtn.addEventListener('click', () => {
    if (!canDrawNow()) return;
    ctxRef?.audio?.click?.();
    runAction('skip');
  });

  ui.guesserSkipBtn.addEventListener('click', () => {
    if (!currentState || currentState.phase !== 'drawing' || currentState.isDrawer) return;
    ctxRef?.audio?.click?.();
    runAction('skip');
  });

  ui.nextRoundBtn.addEventListener('click', () => {
    if (!currentState || currentState.phase !== 'roundOver') return;
    ctxRef?.audio?.pop?.();
    ctxRef?.haptics?.(14);
    runAction('nextRound');
  });

  ui.guessForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (!currentState || currentState.phase !== 'drawing' || currentState.isDrawer) return;
    const text = ui.guessInput.value.trim();
    if (!text) {
      ui.guessInput.focus();
      return;
    }
    ui.guessInput.value = '';
    ctxRef?.audio?.click?.();
    Promise.resolve(ctxRef?.sendAction?.('guess', { text })).finally(() => {
      if (currentState?.phase === 'drawing' && !currentState.isDrawer) {
        ui.guessInput?.focus?.();
      }
    });
  });
}

// --- View Rendering ---

function renderMaskedSlotsHtml(maskedWord) {
  if (!maskedWord) return '';
  const wordGroups = maskedWord.split('   ');
  return wordGroups
    .map((grp) => {
      const tokens = grp.split(' ').filter(Boolean);
      const slots = tokens
        .map((tok) => {
          const isRevealed = tok !== '_';
          return `<span class="sk-slot${isRevealed ? ' is-revealed' : ''}">${isRevealed ? escapeHtml(tok) : ''}</span>`;
        })
        .join('');
      return `<span class="sk-word-group">${slots}</span>`;
    })
    .join('');
}

function renderChoosingOverlay(state) {
  const isChoosing = state.status === 'playing' && state.phase === 'choosing';
  ui.choosingOverlay.classList.toggle('hidden', !isChoosing);
  if (!isChoosing) return;

  const drawer = getPlayer(state.drawerSeat);
  if (state.isDrawer && Array.isArray(state.wordChoices)) {
    const choicesHtml = state.wordChoices
      .map((word) => {
        const letterCount = word.replace(/\s+/g, '').length;
        return `
          <button type="button" class="sk-choice-btn" data-choice="${escapeHtml(word)}">
            <span class="sk-choice-sketch" aria-hidden="true">${getWordSampleSvg(word)}</span>
            <span class="sk-choice-word">${escapeHtml(word)}</span>
            <span class="sk-choice-len">${letterCount} letters</span>
          </button>
        `;
      })
      .join('');

    ui.choosingBox.innerHTML = `
      <div class="sk-choosing-kicker">🎨 Your turn to draw!</div>
      <h3 class="sk-choosing-title">Pick a secret word</h3>
      <p class="sk-choosing-sub">Keep it secret — your partner will try to guess your sketch!</p>
      <div class="sk-choice-list">${choicesHtml}</div>
      <div class="sk-choice-hint" aria-hidden="true">Swipe to see all ${state.wordChoices.length} options →</div>
    `;

    ui.choosingBox.querySelectorAll('.sk-choice-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const word = btn.dataset.choice;
        ctxRef?.audio?.pop?.();
        ctxRef?.haptics?.(14);
        runAction('chooseWord', { word });
      });
    });
  } else {
    ui.choosingBox.innerHTML = `
      <div class="sk-wait-pencil" aria-hidden="true">✏️</div>
      <h3 class="sk-choosing-title">${escapeHtml(drawer.avatar)} ${escapeHtml(drawer.name)} is picking a word…</h3>
      <p class="sk-choosing-sub">Get ready to guess as soon as the sketch starts!</p>
    `;
  }
}

function renderGuessLog(state) {
  const guesses = state.guesses || [];
  const lastG = guesses[guesses.length - 1];
  const logKey = `${state.roundNumber}:${state.currentRound}:${state.phase}:${state.isDrawer}:${guesses.length}:${lastG?.timestamp || 0}:${lastG?.text || ''}`;
  if (logKey === lastGuessLogKey) return;
  lastGuessLogKey = logKey;

  ui.guessCount.textContent = `${guesses.length} ${guesses.length === 1 ? 'try' : 'tries'}`;

  if (guesses.length === 0) {
    ui.guessLog.innerHTML = `<div class="sk-guess-empty">${
      state.phase === 'choosing'
        ? 'Waiting for the secret word…'
        : state.isDrawer
          ? 'No guesses yet — start sketching!'
          : 'Watch the sketch and type your first guess!'
    }</div>`;
    lastGuessCount = 0;
    return;
  }

  const guesser = getPlayer(state.guesserSeat);
  ui.guessLog.innerHTML = guesses
    .map((g, idx) => {
      const isFresh = idx >= lastGuessCount;
      const cls = [
        'sk-guess-item',
        g.correct ? 'is-correct' : '',
        g.close ? 'is-close' : '',
        isFresh ? 'is-fresh' : '',
      ].filter(Boolean).join(' ');

      const badge = g.correct
        ? '<span class="sk-badge is-correct">🎉 Correct!</span>'
        : g.close
          ? '<span class="sk-badge is-close">🔥 So close!</span>'
          : '';

      return `
        <div class="${cls}">
          <span class="sk-guess-avatar">${escapeHtml(guesser.avatar)}</span>
          <span class="sk-guess-text">${escapeHtml(g.text)}</span>
          ${badge}
        </div>
      `;
    })
    .join('');

  lastGuessCount = guesses.length;
  ui.guessLog.scrollTop = ui.guessLog.scrollHeight;
}

function renderRecap(state) {
  const isFinished = state.status === 'finished' || state.phase === 'finished';
  ui.recapCard.classList.toggle('hidden', !isFinished);
  if (!isFinished) return;

  ui.recapScore.textContent = `${state.scores[0]} – ${state.scores[1]}`;
  const history = state.roundHistory || [];
  ui.recapList.innerHTML = history
    .map((item) => {
      const drawer = getPlayer(item.drawerSeat);
      const statusHtml = item.solved
        ? `<span class="sk-recap-badge is-solved">+${item.pointsAwarded} pt${item.pointsAwarded === 1 ? '' : 's'}</span>`
        : '<span class="sk-recap-badge is-skipped">Skipped</span>';
      return `
        <div class="sk-recap-row">
          <span class="sk-recap-round">R${item.round}</span>
          <span class="sk-recap-drawer">${escapeHtml(drawer.avatar)} ${escapeHtml(drawer.name)}</span>
          <strong class="sk-recap-word">${escapeHtml(item.word)}</strong>
          ${statusHtml}
        </div>
      `;
    })
    .join('');
}

function renderView(state) {
  if (!ui || !state) return;
  currentState = state;

  const mySeat = state.mySeat ?? ctxRef?.mySeat ?? 0;
  const p0 = getPlayer(0);
  const p1 = getPlayer(1);
  const drawer = getPlayer(state.drawerSeat);
  const guesser = getPlayer(state.guesserSeat);

  ui.root.className = `sk-root sk-me-${mySeat} sk-phase-${state.phase}`;

  // Top bar
  ui.roundPill.textContent = `Round ${state.currentRound} / ${state.totalRounds}`;
  ui.catPill.textContent = CATEGORY_LABELS[state.category] || 'Mixed Pack';

  ui.p0Info.textContent = `${p0.avatar} ${p0.name}${mySeat === 0 ? ' (You)' : ''}`;
  ui.p0Score.textContent = String(state.scores?.[0] ?? 0);
  ui.p0Role.textContent = state.drawerSeat === 0 ? '🎨 Drawer' : '💭 Guesser';
  ui.p0Pill.classList.toggle('is-drawer', state.drawerSeat === 0 && state.status === 'playing');
  ui.p0Pill.classList.toggle('is-active-turn', state.turnSeat === 0);

  ui.p1Info.textContent = `${p1.avatar} ${p1.name}${mySeat === 1 ? ' (You)' : ''}`;
  ui.p1Score.textContent = String(state.scores?.[1] ?? 0);
  ui.p1Role.textContent = state.drawerSeat === 1 ? '🎨 Drawer' : '💭 Guesser';
  ui.p1Pill.classList.toggle('is-drawer', state.drawerSeat === 1 && state.status === 'playing');
  ui.p1Pill.classList.toggle('is-active-turn', state.turnSeat === 1);

  // Prompt Banner
  const isDrawing = state.status === 'playing' && state.phase === 'drawing';
  const isChoosing = state.status === 'playing' && state.phase === 'choosing';
  const isRoundOver = state.status === 'playing' && state.phase === 'roundOver';
  const isFinished = state.status === 'finished' || state.phase === 'finished';

  ui.promptBanner.classList.toggle('is-drawer', Boolean(state.isDrawer && isDrawing));
  ui.promptBanner.classList.toggle('is-guesser', Boolean(!state.isDrawer && isDrawing));
  ui.promptBanner.classList.toggle('hidden', isRoundOver || isFinished);

  const sampleRoundKey = `${state.roundNumber}:${state.currentRound}:${state.phase}:${state.isDrawer}:${state.secretWord || ''}`;
  if (sampleRoundKey !== lastSampleRoundKey) {
    lastSampleRoundKey = sampleRoundKey;
    showSampleRef = false;
  }

  const syncSampleDrawer = () => {
    const canShow = Boolean(isDrawing && state.isDrawer && state.secretWord);
    const open = canShow && showSampleRef;
    ui.sampleDrawer.classList.toggle('hidden', !open);
    if (open) {
      ui.samplePad.innerHTML = getWordSampleSvg(state.secretWord);
    } else {
      ui.samplePad.innerHTML = '';
    }
    const toggleBtn = ui.promptRight.querySelector('[data-el="sampleToggleBtn"]');
    if (toggleBtn) {
      toggleBtn.classList.toggle('is-open', open);
      toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggleBtn.textContent = open ? '🙈 Hide sample' : '👀 Show sample';
    }
  };

  const wordDisplayKey = `${state.roundNumber}:${state.currentRound}:${state.phase}:${state.isDrawer}:${state.secretWord || ''}:${state.maskedWord || ''}:${state.hintsUsed || 0}:${(state.wordChoices || []).length}`;
  if (wordDisplayKey !== lastWordDisplayKey) {
    lastWordDisplayKey = wordDisplayKey;
    if (isChoosing) {
      const choiceCount = Array.isArray(state.wordChoices) && state.wordChoices.length > 0
        ? state.wordChoices.length
        : 5;
      ui.promptLabel.textContent = state.isDrawer ? 'Your Turn to Sketch' : 'Get Ready';
      ui.wordDisplay.innerHTML = state.isDrawer
        ? `<span class="sk-prompt-hint">Choose 1 of ${choiceCount} words on the canvas below</span>`
        : `<span class="sk-prompt-hint">${escapeHtml(drawer.name)} is picking a secret word…</span>`;
      ui.promptRight.innerHTML = '';
    } else if (isDrawing) {
      if (state.isDrawer) {
        ui.promptLabel.textContent = 'Draw this word';
        ui.wordDisplay.innerHTML = `<span class="sk-secret-word">${escapeHtml((state.secretWord || '').toUpperCase())}</span>`;
        const ptsLeft = (state.hintsUsed || 0) === 0 ? '2 pts' : '1 pt';
        ui.promptRight.innerHTML = `
          <button type="button" class="sk-sample-toggle" data-el="sampleToggleBtn" aria-expanded="${showSampleRef ? 'true' : 'false'}">
            ${showSampleRef ? '🙈 Hide sample' : '👀 Show sample'}
          </button>
          <span class="sk-pts-pill">${ptsLeft} if guessed</span>
        `;
        const toggleBtn = ui.promptRight.querySelector('[data-el="sampleToggleBtn"]');
        if (toggleBtn) {
          toggleBtn.addEventListener('click', () => {
            showSampleRef = !showSampleRef;
            ctxRef?.audio?.click?.();
            syncSampleDrawer();
          });
        }
      } else {
        ui.promptLabel.textContent = `Guess ${drawer.name}'s sketch (${state.wordLength} letters)`;
        ui.wordDisplay.innerHTML = `<div class="sk-slots">${renderMaskedSlotsHtml(state.maskedWord)}</div>`;
        const hintBadge = state.hintsUsed > 0
          ? `<span class="sk-pts-pill is-hint">${state.hintsUsed} hint${state.hintsUsed === 1 ? '' : 's'} used</span>`
          : '<span class="sk-pts-pill">2 pts bonus</span>';
        ui.promptRight.innerHTML = hintBadge;
      }
    }
  }
  syncSampleDrawer();

  // Round Over Banner
  ui.roundOverBanner.classList.toggle('hidden', !isRoundOver);
  if (isRoundOver && state.lastRoundResult) {
    const res = state.lastRoundResult;
    const isFinalRound = state.currentRound >= state.totalRounds;
    if (res.solved) {
      ui.roHeadline.textContent = `🎉 ${guesser.avatar} ${guesser.name} guessed it!`;
      ui.roPts.textContent = `+${res.pointsAwarded} pt${res.pointsAwarded === 1 ? '' : 's'}`;
      ui.roPts.className = 'sk-ro-pts is-win';
    } else {
      ui.roHeadline.textContent = '⏭ Round Skipped';
      ui.roPts.textContent = '0 pts';
      ui.roPts.className = 'sk-ro-pts is-skip';
    }
    ui.roWord.textContent = String(res.word || state.secretWord || '').toUpperCase();
    ui.nextRoundBtn.textContent = isFinalRound ? 'Finish Match 🏆' : 'Next Round →';
  }

  // Canvas & Drawing Interactivity
  ui.boardCanvas.classList.toggle('is-drawable', Boolean(isDrawing && state.isDrawer));
  ui.liveBadge.classList.toggle('hidden', !(isDrawing && !state.isDrawer));

  // Toolbar (Drawer only during drawing)
  const showToolbar = isDrawing && state.isDrawer;
  ui.toolbar.classList.toggle('hidden', !showToolbar);
  if (showToolbar) {
    ui.undoBtn.disabled = (state.strokeCount || 0) === 0;
    ui.clearBtn.disabled = (state.strokeCount || 0) === 0;
    const hintsUsed = state.hintsUsed || 0;
    const maxHints = state.maxHints || 2;
    ui.hintBtn.disabled = hintsUsed >= maxHints;
    ui.hintBtnTxt.textContent = `Hint (${hintsUsed}/${maxHints})`;
  }

  // Choosing overlay (only rebuild when phase/round/choices change so clicks aren't interrupted)
  const phaseKey = `${state.roundNumber}:${state.currentRound}:${state.phase}:${state.isDrawer}:${(state.wordChoices || []).join(',')}`;
  if (phaseKey !== lastRenderedPhaseKey) {
    lastRenderedPhaseKey = phaseKey;
    renderChoosingOverlay(state);

    // Clear any stale pointer drag when leaving drawing phase
    if (!isDrawing) {
      isPointerDown = false;
      activePointerId = null;
      activeChunkPoints = [];
      inFlightStrokes = [];
      redrawLiveLayer();
    }

    // Auto-focus guess input when drawing starts for guesser
    if (isDrawing && !state.isDrawer) {
      setTimeout(() => ui?.guessInput?.focus?.(), 60);
    }
  }

  // Guess Panel controls
  ui.guessForm.classList.toggle('hidden', !(isDrawing && !state.isDrawer));
  ui.guesserFooter.classList.toggle('hidden', !(isDrawing && !state.isDrawer));
  ui.drawerNote.classList.toggle('hidden', !(isDrawing && state.isDrawer));

  renderGuessLog(state);
  renderRecap(state);

  // Sync Canvas strokes cleanly
  const resized = resizeCanvases();
  syncBoardCanvas(state, resized);
  redrawLiveLayer();
}

function playEventFeedback(state, event, ctx) {
  if (!event || !event.type) return;
  const key = `${state.currentRound}:${event.type}:${event.strokeId || ''}:${event.hintsUsed || ''}:${event.text || ''}:${state.guesses?.length || 0}`;
  if (key === lastEventKey) return;
  lastEventKey = key;

  if (state.status === 'finished') return; // Hub plays win/tie/lose fanfare

  if (event.type === 'word_chosen') {
    ctx.audio?.pop?.();
    if (!state.isDrawer) {
      ctx.toast?.('Sketch started! Start guessing!');
    }
  } else if (event.type === 'hint') {
    ctx.audio?.pop?.();
    ctx.haptics?.(14);
    if (!state.isDrawer) {
      ctx.toast?.('💡 Your partner revealed a hint letter!');
    }
  } else if (event.type === 'guess') {
    if (event.correct) {
      ctx.audio?.score?.();
      ctx.haptics?.([20, 30, 20]);
      ctx.confetti?.(55, { grand: false });
    } else if (event.close) {
      ctx.audio?.pop?.();
      ctx.haptics?.(14);
      ctx.toast?.(`🔥 "${event.text}" is SO close!`);
    } else {
      ctx.audio?.miss?.();
    }
  } else if (event.type === 'skip') {
    ctx.audio?.miss?.();
  } else if (event.type === 'next_round') {
    ctx.audio?.click?.();
  }
}

export default {
  mount(container, ctx, state) {
    rootEl = container;
    ctxRef = ctx;
    currentState = state;
    selectedColor = INK_COLORS[0].hex;
    isEraser = false;
    selectedWidth = BRUSH_SIZES[1].width;
    isPointerDown = false;
    activePointerId = null;
    currentGroupId = null;
    activeChunkPoints = [];
    inFlightStrokes = [];
    renderedRoundKey = null;
    renderedStrokeIds = [];
    canvasCssWidth = 0;
    canvasCssHeight = 0;
    lastPaperColor = getPaperColor();
    lastEventKey = null;
    pendingAction = false;
    lastRenderedPhaseKey = null;
    lastWordDisplayKey = null;
    lastGuessLogKey = null;
    lastGuessCount = 0;
    showSampleRef = false;
    lastSampleRoundKey = null;

    ui = buildShell(container);
    buildToolbarControls();
    bindCanvasPointerEvents();
    bindUiEvents();

    resizeCanvases();
    renderView(state);

    if (typeof ResizeObserver !== 'undefined' && ui.canvasWrap) {
      resizeObserver = new ResizeObserver(() => {
        if (resizeCanvases() && currentState) {
          syncBoardCanvas(currentState, true);
          redrawLiveLayer();
        }
      });
      resizeObserver.observe(ui.canvasWrap);
    }

    if (typeof MutationObserver !== 'undefined') {
      themeObserver = new MutationObserver(() => {
        const nextPaper = getPaperColor();
        if (nextPaper !== lastPaperColor && currentState) {
          syncBoardCanvas(currentState, true);
          redrawLiveLayer();
        }
      });
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode'] });
    }
  },

  update(state, event, ctx) {
    ctxRef = ctx || ctxRef;
    playEventFeedback(state, event, ctxRef);
    renderView(state);
  },

  unmount() {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (themeObserver) {
      themeObserver.disconnect();
      themeObserver = null;
    }
    rootEl = null;
    ui = null;
    ctxRef = null;
    currentState = null;
    boardCtx = null;
    liveCtx = null;
    isPointerDown = false;
    activePointerId = null;
    activeChunkPoints = [];
    inFlightStrokes = [];
    renderedRoundKey = null;
    renderedStrokeIds = [];
    lastRenderedPhaseKey = null;
    lastWordDisplayKey = null;
    lastGuessLogKey = null;
    showSampleRef = false;
    lastSampleRoundKey = null;
  },
};
