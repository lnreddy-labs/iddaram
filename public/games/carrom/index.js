/* Carrom — Wooden Tabletop Flick Client Plugin */

const DEFAULT_BOARD = {
  size: 100,
  pocketInset: 5.4,
  pocketRadius: 5.6,
  coinRadius: 2.6,
  strikerRadius: 3.4,
  baselineXMin: 20,
  baselineXMax: 80,
  baselineY0: 82,
  baselineY1: 18,
  minLaunchSpeed: 0.55,
  maxLaunchSpeed: 5.6,
  pockets: [
    { x: 5.4, y: 5.4 },
    { x: 94.6, y: 5.4 },
    { x: 5.4, y: 94.6 },
    { x: 94.6, y: 94.6 },
  ],
};

const DRAG_FOR_MAX_POWER = 32;
const FRAME_INTERVAL_MS = 24;
const SHOT_HOLD_MS = 650;
const MAX_CANVAS_DIM = 2048;

let rootEl = null;
let canvasWrapEl = null;
let canvasEl = null;
let sliderEl = null;
let ctx2d = null;
let resizeObserver = null;
let rafId = null;

let currentState = null;
let currentCtx = null;

let pendingLock = false;
let pendingShotId = null;
let lastAnimatedShotId = 0;
let queuedState = null;

let localStrikerX = 50;
let visualCoins = [];
let visualStriker = { x: 50, y: 82, alive: true, seat: 0 };

let replay = null;
let bannerTimer = null;
let drag = null;

let sparks = [];
let ripples = [];
let strikerTrail = [];
let shakeAmount = 0;
let lastSoundAt = 0;
let lastLoopTs = 0;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getPlayer(players, seat) {
  const fallback = { seat, name: `Player ${seat + 1}`, avatar: seat === 0 ? '🦊' : '🐰' };
  if (Array.isArray(players)) {
    return players.find((p) => p && p.seat === seat) || players[seat] || fallback;
  }
  return fallback;
}

function getBoard(state) {
  return {
    ...DEFAULT_BOARD,
    ...(state?.board || {}),
    pockets: Array.isArray(state?.board?.pockets) ? state.board.pockets : DEFAULT_BOARD.pockets,
  };
}

function isFlipped() {
  return (currentCtx?.mySeat ?? 0) === 1;
}

function toView(x, y, board) {
  if (!isFlipped()) return { x, y };
  return { x: board.size - x, y: board.size - y };
}

function toCanonicalVec(vx, vy) {
  if (!isFlipped()) return { vx, vy };
  return { vx: -vx, vy: -vy };
}

function toCanonicalX(viewX, board) {
  return isFlipped() ? board.size - viewX : viewX;
}

function getBaselineY(seat, board) {
  return seat === 0 ? board.baselineY0 : board.baselineY1;
}

function readThemePalette() {
  const host = rootEl || document.documentElement;
  const styles = getComputedStyle(host);
  const val = (name, fallback) => (styles.getPropertyValue(name) || '').trim() || fallback;
  const dark = document.documentElement.getAttribute('data-mode') === 'dark';
  return {
    dark,
    p0: val('--p0', '#E05A47'),
    p0Dark: val('--p0-dark', '#C44634'),
    p1: val('--p1', '#2A7B76'),
    p1Dark: val('--p1-dark', '#1E5E5A'),
    gold: val('--gold', '#D99B26'),
    ink: val('--ink', dark ? '#F3EFE8' : '#1F2421'),
    inkMuted: val('--ink-muted', dark ? '#B6B0A6' : '#666B66'),
  };
}

function seatColor(theme, seat) {
  return seat === 0 ? theme.p0 : theme.p1;
}

function clearTimers() {
  if (bannerTimer) {
    clearTimeout(bannerTimer);
    bannerTimer = null;
  }
}

function canAimNow() {
  if (!currentState || !currentCtx) return false;
  if (currentState.status !== 'playing') return false;
  if (currentState.turnSeat !== currentCtx.mySeat) return false;
  if (pendingLock || replay) return false;
  return true;
}

function findSafeLocalX(desiredX, seat, state) {
  const board = getBoard(state);
  const by = getBaselineY(seat, board);
  const minD = board.strikerRadius + board.coinRadius + 0.15;
  const clamped = Math.max(board.baselineXMin, Math.min(board.baselineXMax, desiredX));
  const coins = Array.isArray(state?.coins) ? state.coins : [];
  const ok = (x) => coins.every((c) => !c.alive || Math.hypot(c.x - x, c.y - by) >= minD);
  if (ok(clamped)) return clamped;
  for (let d = 0.5; d <= board.baselineXMax - board.baselineXMin; d += 0.5) {
    if (clamped - d >= board.baselineXMin && ok(clamped - d)) return clamped - d;
    if (clamped + d <= board.baselineXMax && ok(clamped + d)) return clamped + d;
  }
  return clamped;
}

function syncVisualsFromState(state) {
  if (!state) return;
  const board = getBoard(state);
  const activeSeat = state.turnSeat === 1 ? 1 : 0;
  visualCoins = (state.coins || []).map((c) => ({
    id: c.id,
    color: c.color,
    x: Number(c.x),
    y: Number(c.y),
    alive: Boolean(c.alive),
  }));
  const mySeat = currentCtx?.mySeat ?? 0;
  localStrikerX = findSafeLocalX(
    activeSeat === mySeat ? localStrikerX : (state.strikerX?.[activeSeat] ?? 50),
    activeSeat,
    state
  );
  visualStriker = {
    x: activeSeat === mySeat ? localStrikerX : findSafeLocalX(state.strikerX?.[activeSeat] ?? 50, activeSeat, state),
    y: getBaselineY(activeSeat, board),
    alive: state.status === 'playing',
    seat: activeSeat,
  };
}

function showBanner(title, subtitle, variant = '') {
  const el = rootEl?.querySelector('.cr-banner');
  if (!el) return;
  el.className = `cr-banner is-visible${variant ? ` ${variant}` : ''}`;
  const t = el.querySelector('.cr-banner-title');
  const s = el.querySelector('.cr-banner-sub');
  if (t) t.textContent = title;
  if (s) s.textContent = subtitle;
}

function hideBanner() {
  const el = rootEl?.querySelector('.cr-banner');
  if (!el) return;
  el.classList.remove('is-visible');
}

function queenChipLabel(state, ctx) {
  const q = state.queenState || 'board';
  if (q === 'board') return '♛ Queen on board';
  if (q.startsWith('pending-')) {
    const owner = Number(q.split('-')[1]);
    return owner === (ctx?.mySeat ?? 0) ? '♛ Cover Queen!' : '♛ Queen pending';
  }
  if (q.startsWith('covered-')) {
    const owner = Number(q.split('-')[1]);
    const p = getPlayer(ctx?.players || [], owner);
    return `♛ ${p.name} +3`;
  }
  return '♛ Queen';
}

function calloutInfo(state, ctx) {
  const mySeat = ctx?.mySeat ?? 0;
  const players = ctx?.players || [];
  const ls = state.lastShot;

  if (replay) {
    const shooter = getPlayer(players, ls?.seat ?? 0);
    return { cls: `cr-callout seat-${ls?.seat ?? 0}`, text: `🎯 ${shooter.name} flicks!` };
  }
  if (state.status === 'finished') {
    if (state.isTie) return { cls: 'cr-callout is-accent', text: '🤝 Dead even! What a Carrom match!' };
    const w = getPlayer(players, state.winnerSeat);
    return {
      cls: 'cr-callout is-accent',
      text: state.winnerSeat === mySeat ? '🏆 Victory! You cleared the board!' : `🏆 ${w.name} won the board!`,
    };
  }
  if (ls?.strikerFoul) {
    const p = getPlayer(players, ls.seat);
    return { cls: 'cr-callout', text: `😅 Foul! ${p.name} pocketed the striker.` };
  }
  if (ls?.queenCoveredNow) {
    const p = getPlayer(players, ls.seat);
    return { cls: 'cr-callout is-accent', text: `♛ ${p.name} covered the Queen for +3!` };
  }
  if (ls?.pocketedQueen && state.queenState === `pending-${mySeat}`) {
    return { cls: `cr-callout seat-${mySeat}`, text: '♛ Nice! Pocket one of your coins now to cover the Queen!' };
  }
  if (state.turnSeat === mySeat) {
    if (ls?.keepTurn && ls.seat === mySeat) {
      return { cls: `cr-callout seat-${mySeat}`, text: '🔥 Bonus turn! Slide striker & pocket another!' };
    }
    return { cls: `cr-callout seat-${mySeat}`, text: 'Slide below to line up, then pull back on the board to flick!' };
  }
  const opp = getPlayer(players, state.turnSeat ?? (1 - mySeat));
  return { cls: `cr-callout seat-${state.turnSeat ?? (1 - mySeat)}`, text: `👀 Watching ${opp.name} line up…` };
}

function buildShell(state, ctx) {
  const mySeat = ctx?.mySeat ?? 0;
  const oppSeat = 1 - mySeat;
  const players = ctx?.players || [];
  const me = getPlayer(players, mySeat);
  const opp = getPlayer(players, oppSeat);
  const total = state.totalPerPlayer || 5;
  const myLeft = Math.max(0, total - (state.pocketed?.[mySeat] ?? 0));
  const oppLeft = Math.max(0, total - (state.pocketed?.[oppSeat] ?? 0));
  const myScore = state.scores?.[mySeat] ?? 0;
  const oppScore = state.scores?.[oppSeat] ?? 0;
  const isPlaying = state.status === 'playing';
  const myTurn = isPlaying && state.turnSeat === mySeat && !replay;
  const oppTurn = isPlaying && state.turnSeat === oppSeat && !replay;

  const badge = replay
    ? { cls: 'cr-turn-badge is-replaying', text: 'In Play…' }
    : state.status === 'finished'
      ? { cls: 'cr-turn-badge is-finished', text: state.isTie ? '🤝 Tie' : state.winnerSeat === mySeat ? '🏆 You Won' : `🏆 ${escapeHtml(opp.name)}` }
      : myTurn
        ? { cls: `cr-turn-badge is-mine seat-${mySeat}`, text: 'Your Flick!' }
        : { cls: 'cr-turn-badge', text: `${escapeHtml(opp.name)}’s Turn` };

  const info = calloutInfo(state, ctx);
  const board = getBoard(state);
  const myColorCls = mySeat === 0 ? 'is-white' : 'is-black';
  const oppColorCls = oppSeat === 0 ? 'is-white' : 'is-black';
  const sliderVal = isFlipped() ? board.size - localStrikerX : localStrikerX;

  return `
    <div class="cr-root">
      <div class="cr-hud">
        <div class="cr-player-card seat-${mySeat}${myTurn ? ' is-active' : ''}${state.winnerSeat === mySeat ? ' is-winner' : ''}" data-card="me">
          <span class="cr-coin-dot ${myColorCls}"></span>
          <div class="cr-pmeta">
            <span class="cr-pname">${escapeHtml(me.name)}</span>
            <span class="cr-pcoins" data-left="me">${myLeft} left</span>
          </div>
          <span class="cr-pscore" data-score="me">${myScore}</span>
        </div>

        <div class="cr-center-hud">
          <span class="${badge.cls}" data-turn-badge="1">${badge.text}</span>
          <span class="cr-queen-chip" data-queen="1">${escapeHtml(queenChipLabel(state, ctx))}</span>
        </div>

        <div class="cr-player-card is-right seat-${oppSeat}${oppTurn ? ' is-active' : ''}${state.winnerSeat === oppSeat ? ' is-winner' : ''}" data-card="opp">
          <span class="cr-pscore" data-score="opp">${oppScore}</span>
          <div class="cr-pmeta">
            <span class="cr-pname">${escapeHtml(opp.name)}</span>
            <span class="cr-pcoins" data-left="opp">${oppLeft} left</span>
          </div>
          <span class="cr-coin-dot ${oppColorCls}"></span>
        </div>
      </div>

      <div class="cr-stage-shell seat-${mySeat}${myTurn ? ' is-my-turn' : ''}" data-stage="1">
        <div class="cr-canvas-wrap">
          <canvas class="cr-canvas${canAimNow() ? ' is-aimable' : ''}" aria-label="Carrom board"></canvas>
          <div class="cr-banner" aria-live="polite">
            <div class="cr-banner-title">POCKET!</div>
            <div class="cr-banner-sub"></div>
          </div>
        </div>
      </div>

      <div class="cr-slider-bar seat-${mySeat}${canAimNow() ? ' is-active' : ' is-disabled'}" data-slider-bar="1">
        <div class="cr-slider-label">
          <span>← Slide Striker</span>
          <span>${mySeat === 0 ? 'White coins' : 'Black coins'}</span>
          <span>Slide Striker →</span>
        </div>
        <input
          type="range"
          class="cr-slider seat-${mySeat}"
          min="${board.baselineXMin}"
          max="${board.baselineXMax}"
          step="0.5"
          value="${sliderVal}"
          aria-label="Position striker along baseline"
          ${canAimNow() ? '' : 'disabled'}
        />
      </div>

      <div class="${info.cls}" data-callout="1" role="status" aria-live="polite">
        ${escapeHtml(info.text)}
      </div>
    </div>
  `;
}

function patchHud(state, ctx) {
  if (!rootEl || !state) return;
  const mySeat = ctx?.mySeat ?? 0;
  const oppSeat = 1 - mySeat;
  const players = ctx?.players || [];
  const opp = getPlayer(players, oppSeat);
  const total = state.totalPerPlayer || 5;
  const shown = replay?.shotState && !replay.settled ? replay.prevState || state : state;
  const myLeft = Math.max(0, total - (shown.pocketed?.[mySeat] ?? 0));
  const oppLeft = Math.max(0, total - (shown.pocketed?.[oppSeat] ?? 0));
  const myScore = shown.scores?.[mySeat] ?? 0;
  const oppScore = shown.scores?.[oppSeat] ?? 0;
  const isPlaying = state.status === 'playing';
  const myTurn = isPlaying && state.turnSeat === mySeat && !replay;
  const oppTurn = isPlaying && state.turnSeat === oppSeat && !replay;

  const meCard = rootEl.querySelector('[data-card="me"]');
  const oppCard = rootEl.querySelector('[data-card="opp"]');
  if (meCard) {
    meCard.classList.toggle('is-active', myTurn);
    meCard.classList.toggle('is-winner', !replay && state.winnerSeat === mySeat);
  }
  if (oppCard) {
    oppCard.classList.toggle('is-active', oppTurn);
    oppCard.classList.toggle('is-winner', !replay && state.winnerSeat === oppSeat);
  }

  const meScoreEl = rootEl.querySelector('[data-score="me"]');
  const oppScoreEl = rootEl.querySelector('[data-score="opp"]');
  const meLeftEl = rootEl.querySelector('[data-left="me"]');
  const oppLeftEl = rootEl.querySelector('[data-left="opp"]');
  if (meScoreEl) meScoreEl.textContent = String(myScore);
  if (oppScoreEl) oppScoreEl.textContent = String(oppScore);
  if (meLeftEl) meLeftEl.textContent = `${myLeft} left`;
  if (oppLeftEl) oppLeftEl.textContent = `${oppLeft} left`;

  const badgeEl = rootEl.querySelector('[data-turn-badge]');
  if (badgeEl) {
    if (replay) {
      badgeEl.className = 'cr-turn-badge is-replaying';
      badgeEl.textContent = 'In Play…';
    } else if (state.status === 'finished') {
      badgeEl.className = 'cr-turn-badge is-finished';
      badgeEl.textContent = state.isTie ? '🤝 Tie' : state.winnerSeat === mySeat ? '🏆 You Won' : `🏆 ${opp.name}`;
    } else if (myTurn) {
      badgeEl.className = `cr-turn-badge is-mine seat-${mySeat}`;
      badgeEl.textContent = 'Your Flick!';
    } else {
      badgeEl.className = 'cr-turn-badge';
      badgeEl.textContent = `${opp.name}’s Turn`;
    }
  }

  const queenEl = rootEl.querySelector('[data-queen]');
  if (queenEl) queenEl.textContent = queenChipLabel(shown, ctx);

  const stage = rootEl.querySelector('[data-stage]');
  if (stage) stage.classList.toggle('is-my-turn', myTurn);

  const sliderBar = rootEl.querySelector('[data-slider-bar]');
  const aimable = canAimNow();
  if (sliderBar) {
    sliderBar.classList.toggle('is-active', aimable);
    sliderBar.classList.toggle('is-disabled', !aimable);
  }
  if (sliderEl) {
    const board = getBoard(state);
    sliderEl.disabled = !aimable;
    if (aimable) {
      sliderEl.value = String(isFlipped() ? board.size - localStrikerX : localStrikerX);
    }
  }

  if (canvasEl) {
    canvasEl.classList.toggle('is-aimable', aimable);
    canvasEl.classList.toggle('is-dragging', Boolean(drag));
  }

  const calloutEl = rootEl.querySelector('[data-callout]');
  if (calloutEl) {
    const info = calloutInfo(state, ctx);
    calloutEl.className = info.cls;
    calloutEl.textContent = info.text;
  }
}

function resizeCanvas() {
  if (!canvasEl || !canvasWrapEl) return;
  const rect = canvasWrapEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const w = Math.max(1, Math.min(MAX_CANVAS_DIM, Math.round(rect.width * dpr)));
  const h = Math.max(1, Math.min(MAX_CANVAS_DIM, Math.round(rect.height * dpr)));
  if (canvasEl.width !== w || canvasEl.height !== h) {
    canvasEl.width = w;
    canvasEl.height = h;
  }
}

function spawnSparks(x, y, color, count = 10, scale = 1) {
  for (let i = 0; i < count; i += 1) {
    const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
    const spd = (0.35 + Math.random() * 0.9) * scale;
    sparks.push({
      x,
      y,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd,
      r: 0.65 + Math.random() * 0.9,
      color,
      life: 1,
      decay: 0.036 + Math.random() * 0.02,
    });
  }
}

function playImpact(imp, shot, state, ctx) {
  const board = getBoard(state);
  const pt = toView(imp.x, imp.y, board);
  const theme = readThemePalette();
  const now = performance.now();
  const canSound = now - lastSoundAt >= 50;

  if (imp.kind === 'pocket') {
    ripples.push({ x: pt.x, y: pt.y, r: 3.5, life: 1, color: theme.gold });
    spawnSparks(pt.x, pt.y, theme.gold, 16, 1.3);
    if (canSound) {
      lastSoundAt = now;
      ctx?.audio?.score?.();
      ctx?.haptics?.(20);
    }
  } else if (imp.kind === 'foul') {
    ripples.push({ x: pt.x, y: pt.y, r: 3.5, life: 1, color: '#C93A2B' });
    spawnSparks(pt.x, pt.y, '#C93A2B', 14, 1.2);
    shakeAmount = Math.max(shakeAmount, 1.2);
    if (canSound) {
      lastSoundAt = now;
      ctx?.audio?.error?.();
      ctx?.haptics?.([18, 25, 18]);
    }
  } else if (imp.kind === 'striker') {
    spawnSparks(pt.x, pt.y, '#FFFFFF', 7, 0.75);
    shakeAmount = Math.max(shakeAmount, 0.55);
    if (canSound) {
      lastSoundAt = now;
      ctx?.audio?.hit?.();
      ctx?.haptics?.(10);
    }
  } else if (imp.kind === 'coin') {
    if (canSound) {
      lastSoundAt = now;
      ctx?.audio?.pop?.();
    }
  } else if (imp.kind === 'wall') {
    spawnSparks(pt.x, pt.y, '#E8C594', 5, 0.5);
    if (canSound) {
      lastSoundAt = now;
      ctx?.audio?.click?.();
    }
  }
}

function startReplay(state, prevState, ctx) {
  clearTimers();
  hideBanner();
  const shot = state?.lastShot;
  const frames = Array.isArray(shot?.frames) ? shot.frames : [];
  if (!shot || frames.length < 2) {
    replay = null;
    syncVisualsFromState(state);
    patchHud(state, ctx);
    return;
  }

  drag = null;
  strikerTrail = [];
  const durationMs = Math.max(600, Math.min(2000, (frames.length - 1) * FRAME_INTERVAL_MS));

  replay = {
    shot,
    shotState: state,
    prevState: prevState || state,
    frames,
    impacts: Array.isArray(shot.impacts) ? shot.impacts : [],
    nextImpactIdx: 0,
    startTs: performance.now(),
    durationMs,
    settled: false,
    holding: false,
  };

  applyFrame(frames[0], frames[0], 0, state, shot.seat);
  patchHud(state, ctx);
}

function applyFrame(fa, fb, t, state, seat) {
  const colorById = new Map((state.coins || []).map((c) => [c.id, c.color]));
  const mapB = new Map((fb.c || []).map((tuple) => [tuple[0], tuple]));
  visualCoins = (fa.c || []).map((ta) => {
    const tb = mapB.get(ta[0]) || ta;
    const alive = ta[3] === 1 && (t < 0.9 || tb[3] === 1);
    return {
      id: ta[0],
      color: colorById.get(ta[0]) || 'white',
      x: ta[1] + (tb[1] - ta[1]) * t,
      y: ta[2] + (tb[2] - ta[2]) * t,
      alive,
    };
  });
  visualStriker = {
    x: fa.s[0] + (fb.s[0] - fa.s[0]) * t,
    y: fa.s[1] + (fb.s[1] - fa.s[1]) * t,
    alive: fa.s[2] === 1 && (t < 0.9 || fb.s[2] === 1),
    seat,
  };
}

function drainQueue() {
  if (!queuedState || !currentCtx || !rootEl) return;
  const { state, prevState } = queuedState;
  queuedState = null;
  if (state.lastShot?.id && state.lastShot.id !== lastAnimatedShotId) {
    lastAnimatedShotId = state.lastShot.id;
    startReplay(state, prevState, currentCtx);
    return;
  }
  syncVisualsFromState(currentState || state);
  patchHud(currentState || state, currentCtx);
}

function finishReplay() {
  if (!replay) return;
  const shot = replay.shot;
  const shotState = replay.shotState;
  replay.settled = true;

  const hasHighlight = shot.strikerFoul || shot.queenCoveredNow || shot.pocketedQueen || shot.pocketedMineCount > 0;
  if (hasHighlight && !replay.holding) {
    replay.holding = true;
    const shooter = getPlayer(currentCtx?.players || [], shot.seat);
    if (shot.strikerFoul) {
      showBanner('FOUL!', `${shooter.name} pocketed the striker`, 'is-foul');
    } else if (shot.queenCoveredNow) {
      showBanner('QUEEN COVERED! +3', `${shooter.name} claims the Queen`, 'is-queen');
      currentCtx?.confetti?.(65);
    } else if (shot.pocketedQueen) {
      showBanner('QUEEN POCKETED!', `Cover it on the next shot`, 'is-queen');
    } else if (shot.pocketedMineCount > 1) {
      showBanner(`${shot.pocketedMineCount}× COMBO!`, shotState.status === 'finished' ? 'Board cleared!' : `${shooter.name} shoots again!`);
      currentCtx?.confetti?.(42);
    } else {
      showBanner('NICE POCKET!', shotState.status === 'finished' ? 'Board cleared!' : `${shooter.name} shoots again!`);
    }
    patchHud(currentState || shotState, currentCtx);

    bannerTimer = setTimeout(() => {
      bannerTimer = null;
      replay = null;
      strikerTrail = [];
      hideBanner();
      if (queuedState) {
        drainQueue();
      } else if (currentState) {
        syncVisualsFromState(currentState);
        patchHud(currentState, currentCtx);
        if (currentState.status === 'finished') {
          currentCtx?.onReplayFinished?.();
        }
      }
    }, SHOT_HOLD_MS);
    return;
  }

  replay = null;
  strikerTrail = [];
  if (queuedState) {
    drainQueue();
    return;
  }
  if (currentState) {
    syncVisualsFromState(currentState);
    patchHud(currentState, currentCtx);
    if (currentState.status === 'finished') {
      currentCtx?.onReplayFinished?.();
    }
  }
}

function drawBoard(ctx, board, theme, mySeat) {
  const S = board.size;

  // Birch / Walnut wood surface
  const bg = ctx.createRadialGradient(S * 0.48, S * 0.42, 8, S * 0.5, S * 0.5, S * 0.72);
  if (theme.dark) {
    bg.addColorStop(0, '#503A2A');
    bg.addColorStop(0.7, '#3D2B1E');
    bg.addColorStop(1, '#2D1F15');
  } else {
    bg.addColorStop(0, '#F7E7CA');
    bg.addColorStop(0.68, '#EAD0A6');
    bg.addColorStop(1, '#D8B583');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, S, S);

  // Subtle wood-grain horizontal striations
  ctx.save();
  ctx.strokeStyle = theme.dark ? 'rgba(255,220,175,0.035)' : 'rgba(110,64,28,0.055)';
  ctx.lineWidth = 0.4;
  for (let y = 3; y < S; y += 3.5) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(S * 0.33, y + Math.sin(y) * 0.8, S * 0.66, y - Math.cos(y) * 0.8, S, y);
    ctx.stroke();
  }
  ctx.restore();

  const lineInk = theme.dark ? 'rgba(255, 224, 185, 0.28)' : 'rgba(62, 34, 18, 0.42)';
  const redInk = theme.dark ? '#E86C6C' : '#B93439';

  // Diagonal pocket arrows
  ctx.save();
  ctx.strokeStyle = lineInk;
  ctx.fillStyle = lineInk;
  ctx.lineWidth = 0.65;
  for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const startX = S / 2 + dx * 19;
    const startY = S / 2 + dy * 19;
    const endX = S / 2 + dx * 37.5;
    const endY = S / 2 + dy * 37.5;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    // Small decorative crescent arc mid-arrow
    const ang = Math.atan2(dy, dx);
    ctx.beginPath();
    ctx.arc(startX + dx * 5, startY + dy * 5, 3.8, ang - Math.PI * 0.65, ang + Math.PI * 0.65);
    ctx.stroke();

    // Arrowhead pointing to corner pocket
    ctx.beginPath();
    ctx.moveTo(endX, endY);
    ctx.lineTo(endX - Math.cos(ang - 0.5) * 2.8, endY - Math.sin(ang - 0.5) * 2.8);
    ctx.lineTo(endX - Math.cos(ang + 0.5) * 2.8, endY - Math.sin(ang + 0.5) * 2.8);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Center ornate Carrom rosette
  ctx.save();
  ctx.translate(S / 2, S / 2);
  ctx.strokeStyle = lineInk;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.arc(0, 0, 12.2, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = redInk;
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  ctx.arc(0, 0, 10.6, 0, Math.PI * 2);
  ctx.stroke();

  // 8-point geometric star petals
  for (let i = 0; i < 8; i += 1) {
    ctx.save();
    ctx.rotate((Math.PI * i) / 4);
    ctx.fillStyle = i % 2 === 0 ? redInk : lineInk;
    ctx.beginPath();
    ctx.moveTo(0, -10.4);
    ctx.lineTo(2.1, -3.5);
    ctx.lineTo(0, -1.6);
    ctx.lineTo(-2.1, -3.5);
    ctx.closePath();
    ctx.globalAlpha = 0.72;
    ctx.fill();
    ctx.restore();
  }

  ctx.fillStyle = redInk;
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Top & Bottom Baselines (with red anchor circles)
  const baselines = [
    { y: board.baselineY0, isMine: !isFlipped() ? mySeat === 0 : mySeat === 1 },
    { y: board.baselineY1, isMine: !isFlipped() ? mySeat === 1 : mySeat === 0 },
  ];
  for (const b of baselines) {
    const halfSpan = (board.baselineXMax - board.baselineXMin) / 2;
    const x1 = S / 2 - halfSpan;
    const x2 = S / 2 + halfSpan;
    ctx.save();
    ctx.strokeStyle = b.isMine ? seatColor(theme, mySeat) : lineInk;
    ctx.globalAlpha = b.isMine ? 0.68 : 0.7;
    ctx.lineWidth = 0.7;
    // Double parallel baseline rails
    ctx.beginPath();
    ctx.moveTo(x1, b.y - 2.3);
    ctx.lineTo(x2, b.y - 2.3);
    ctx.moveTo(x1, b.y + 2.3);
    ctx.lineTo(x2, b.y + 2.3);
    ctx.stroke();

    for (const cx of [x1, x2]) {
      ctx.fillStyle = redInk;
      ctx.globalAlpha = 0.92;
      ctx.beginPath();
      ctx.arc(cx, b.y, 2.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = theme.dark ? '#2B1F17' : '#F7E7CA';
      ctx.lineWidth = 0.65;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Corner pockets (deep sunken leather-netted holes)
  for (const p of board.pockets) {
    const vp = toView(p.x, p.y, board);
    ctx.save();
    const pg = ctx.createRadialGradient(vp.x - 0.8, vp.y - 0.8, 1, vp.x, vp.y, board.pocketRadius + 0.8);
    pg.addColorStop(0, '#090705');
    pg.addColorStop(0.75, '#1D140E');
    pg.addColorStop(1, '#3B2314');
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.arc(vp.x, vp.y, board.pocketRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(217, 155, 38, 0.35)';
    ctx.lineWidth = 0.5;
    ctx.stroke();
    ctx.restore();
  }

  // Ripples when a coin sinks
  for (const rp of ripples) {
    ctx.save();
    ctx.strokeStyle = rp.color;
    ctx.globalAlpha = rp.life * 0.85;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

function drawCoin(ctx, vp, r, color) {
  ctx.save();
  // Drop shadow
  ctx.fillStyle = 'rgba(20, 10, 4, 0.32)';
  ctx.beginPath();
  ctx.arc(vp.x + 0.5, vp.y + 0.85, r, 0, Math.PI * 2);
  ctx.fill();

  let fillA;
  let fillB;
  let ring;
  if (color === 'queen') {
    fillA = '#FF6978';
    fillB = '#B31D30';
    ring = '#FFD166';
  } else if (color === 'black') {
    fillA = '#5A524C';
    fillB = '#1D1815';
    ring = '#C8A972';
  } else {
    fillA = '#FFFDF7';
    fillB = '#E0C89B';
    ring = '#B48850';
  }

  const cg = ctx.createRadialGradient(vp.x - r * 0.32, vp.y - r * 0.32, r * 0.1, vp.x, vp.y, r);
  cg.addColorStop(0, fillA);
  cg.addColorStop(1, fillB);
  ctx.fillStyle = cg;
  ctx.beginPath();
  ctx.arc(vp.x, vp.y, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = ring;
  ctx.lineWidth = 0.55;
  ctx.beginPath();
  ctx.arc(vp.x, vp.y, r * 0.68, 0, Math.PI * 2);
  ctx.stroke();

  if (color === 'queen') {
    ctx.fillStyle = '#FFD166';
    ctx.beginPath();
    ctx.arc(vp.x, vp.y, r * 0.28, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawStriker(ctx, vp, r, seat, theme, isActive, now) {
  const main = seatColor(theme, seat);
  ctx.save();
  if (strikerTrail.length > 1) {
    for (let i = 0; i < strikerTrail.length; i += 1) {
      const tp = strikerTrail[i];
      const frac = (i + 1) / strikerTrail.length;
      ctx.globalAlpha = frac * 0.28;
      ctx.fillStyle = main;
      ctx.beginPath();
      ctx.arc(tp.x, tp.y, r * (0.4 + frac * 0.48), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (isActive) {
    const wave = (Math.sin(now * 0.0065) + 1) * 0.5;
    ctx.strokeStyle = main;
    ctx.globalAlpha = 0.35 + wave * 0.4;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(vp.x, vp.y, r + 1.4 + wave * 1.3, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(20, 10, 4, 0.36)';
  ctx.beginPath();
  ctx.arc(vp.x + 0.55, vp.y + 0.95, r, 0, Math.PI * 2);
  ctx.fill();

  const sg = ctx.createRadialGradient(vp.x - r * 0.28, vp.y - r * 0.28, r * 0.15, vp.x, vp.y, r);
  sg.addColorStop(0, '#FFFFFF');
  sg.addColorStop(0.55, main);
  sg.addColorStop(1, seat === 0 ? theme.p0Dark : theme.p1Dark);
  ctx.fillStyle = sg;
  ctx.beginPath();
  ctx.arc(vp.x, vp.y, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.arc(vp.x, vp.y, r * 0.72, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.globalAlpha = 0.85;
  ctx.beginPath();
  ctx.arc(vp.x, vp.y, r * 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function computeAimPreview(originView, dx, dy, powerRatio, board) {
  const maxDist = 28 + powerRatio * 48;
  const r = board.strikerRadius;
  let bestT = maxDist;
  let hitCoin = null;
  let hitNormal = null;
  let hitWall = false;

  // Wall checks
  if (dx < -1e-5) {
    const t = (r - originView.x) / dx;
    if (t > 0.1 && t < bestT) { bestT = t; hitWall = true; hitNormal = { x: 1, y: 0 }; }
  } else if (dx > 1e-5) {
    const t = (board.size - r - originView.x) / dx;
    if (t > 0.1 && t < bestT) { bestT = t; hitWall = true; hitNormal = { x: -1, y: 0 }; }
  }
  if (dy < -1e-5) {
    const t = (r - originView.y) / dy;
    if (t > 0.1 && t < bestT) { bestT = t; hitWall = true; hitNormal = { x: 0, y: 1 }; }
  } else if (dy > 1e-5) {
    const t = (board.size - r - originView.y) / dy;
    if (t > 0.1 && t < bestT) { bestT = t; hitWall = true; hitNormal = { x: 0, y: -1 }; }
  }

  // First coin hit
  for (const c of visualCoins) {
    if (!c.alive) continue;
    const cv = toView(c.x, c.y, board);
    const fx = originView.x - cv.x;
    const fy = originView.y - cv.y;
    const sumR = r + board.coinRadius;
    const b = 2 * (fx * dx + fy * dy);
    const cc = fx * fx + fy * fy - sumR * sumR;
    const disc = b * b - 4 * cc;
    if (disc < 0) continue;
    const t = (-b - Math.sqrt(disc)) / 2;
    if (t > 0.1 && t < bestT) {
      bestT = t;
      hitWall = false;
      hitCoin = { x: cv.x, y: cv.y, hx: originView.x + dx * t, hy: originView.y + dy * t };
      const len = Math.hypot(cv.x - hitCoin.hx, cv.y - hitCoin.hy) || 1;
      hitNormal = { x: (cv.x - hitCoin.hx) / len, y: (cv.y - hitCoin.hy) / len };
    }
  }

  const end = { x: originView.x + dx * bestT, y: originView.y + dy * bestT };
  let seg2 = null;
  if (hitCoin && hitNormal) {
    const run = 16 + powerRatio * 20;
    seg2 = {
      x1: hitCoin.x,
      y1: hitCoin.y,
      x2: hitCoin.x + hitNormal.x * run,
      y2: hitCoin.y + hitNormal.y * run,
      isCoin: true,
    };
  } else if (hitWall && hitNormal) {
    const dot = dx * hitNormal.x + dy * hitNormal.y;
    const rx = dx - 2 * dot * hitNormal.x;
    const ry = dy - 2 * dot * hitNormal.y;
    seg2 = {
      x1: end.x,
      y1: end.y,
      x2: end.x + rx * 20,
      y2: end.y + ry * 20,
      isCoin: false,
    };
  }

  return { end, hitCoin, seg2 };
}

function drawAimOverlay(ctx, board, theme, mySeat) {
  if (!drag || !canAimNow()) return;
  const sv = toView(visualStriker.x, visualStriker.y, board);
  const dx = drag.anchorX - drag.curX;
  const dy = drag.anchorY - drag.curY;
  const pullDist = Math.hypot(dx, dy);
  const rawSpeed = (pullDist / DRAG_FOR_MAX_POWER) * board.maxLaunchSpeed;
  const clamped = Math.min(board.maxLaunchSpeed, rawSpeed);
  const ratio = clamped / board.maxLaunchSpeed;
  const valid = clamped >= board.minLaunchSpeed;
  const clr = ratio > 0.78 ? theme.gold : seatColor(theme, mySeat);

  ctx.save();
  // Power halo ring around striker
  const ringR = board.strikerRadius + 2.2;
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.arc(sv.x, sv.y, ringR, 0, Math.PI * 2);
  ctx.stroke();
  if (ratio > 0.02) {
    ctx.strokeStyle = valid ? clr : theme.inkMuted;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(sv.x, sv.y, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
    ctx.stroke();
  }

  if (!valid || pullDist < 0.5) {
    ctx.restore();
    return;
  }

  const ux = dx / pullDist;
  const uy = dy / pullDist;
  const prev = computeAimPreview(sv, ux, uy, ratio, board);

  ctx.strokeStyle = clr;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 0.85;
  ctx.setLineDash([1.6, 1.8]);
  ctx.beginPath();
  ctx.moveTo(sv.x, sv.y);
  ctx.lineTo(prev.end.x, prev.end.y);
  ctx.stroke();

  if (prev.seg2) {
    ctx.strokeStyle = prev.seg2.isCoin ? theme.gold : clr;
    ctx.globalAlpha = prev.seg2.isCoin ? 0.92 : 0.55;
    ctx.beginPath();
    ctx.moveTo(prev.seg2.x1, prev.seg2.y1);
    ctx.lineTo(prev.seg2.x2, prev.seg2.y2);
    ctx.stroke();
  }

  if (prev.hitCoin) {
    ctx.setLineDash([]);
    ctx.strokeStyle = theme.gold;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    ctx.arc(prev.hitCoin.hx, prev.hitCoin.hy, board.strikerRadius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function tickFrame(now) {
  if (!canvasEl || !ctx2d || !currentState) return;
  const dtNorm = lastLoopTs ? Math.min(2.2, (now - lastLoopTs) / 16.67) : 1;
  lastLoopTs = now;

  const board = getBoard(currentState);
  const mySeat = currentCtx?.mySeat ?? 0;

  if (replay && !replay.holding) {
    const elapsed = Math.max(0, now - replay.startTs);
    const frac = Math.max(0, Math.min(1, elapsed / replay.durationMs));
    const totalSegs = Math.max(1, replay.frames.length - 1);
    const framePos = frac * totalSegs;
    const idx = Math.max(0, Math.min(replay.frames.length - 1, Math.floor(framePos)));
    const nextIdx = Math.max(0, Math.min(replay.frames.length - 1, idx + 1));
    const t = Math.max(0, Math.min(1, framePos - idx));

    const fa = replay.frames[idx];
    const fb = replay.frames[nextIdx] || fa;
    if (fa) applyFrame(fa, fb, t, replay.shotState, replay.shot.seat);
    if (visualStriker.alive) {
      const sv = toView(visualStriker.x, visualStriker.y, board);
      strikerTrail.push({ x: sv.x, y: sv.y });
      if (strikerTrail.length > 10) strikerTrail.shift();
    }

    while (
      replay &&
      replay.nextImpactIdx < replay.impacts.length &&
      replay.impacts[replay.nextImpactIdx].frame <= framePos + 0.05
    ) {
      const imp = replay.impacts[replay.nextImpactIdx];
      replay.nextImpactIdx += 1;
      playImpact(imp, replay.shot, replay.shotState, currentCtx);
    }

    if (frac >= 1) {
      finishReplay();
    }
  } else if (!replay && strikerTrail.length > 0) {
    strikerTrail.shift();
  }

  sparks = sparks.filter((sp) => {
    sp.x += sp.vx * dtNorm;
    sp.y += sp.vy * dtNorm;
    sp.vx *= 0.92;
    sp.vy *= 0.92;
    sp.life -= sp.decay * dtNorm;
    return sp.life > 0.02;
  });
  ripples = ripples.filter((rp) => {
    rp.r += 0.34 * dtNorm;
    rp.life -= 0.04 * dtNorm;
    return rp.life > 0.02;
  });
  shakeAmount = shakeAmount > 0.04 ? shakeAmount * Math.pow(0.84, dtNorm) : 0;

  resizeCanvas();
  if (!canvasEl.width || !canvasEl.height) {
    rafId = requestAnimationFrame(tickFrame);
    return;
  }

  const theme = readThemePalette();
  ctx2d.save();
  ctx2d.setTransform(canvasEl.width / board.size, 0, 0, canvasEl.height / board.size, 0, 0);
  if (shakeAmount > 0.04) {
    ctx2d.translate((Math.random() - 0.5) * shakeAmount * 2, (Math.random() - 0.5) * shakeAmount * 2);
  }

  drawBoard(ctx2d, board, theme, mySeat);
  drawAimOverlay(ctx2d, board, theme, mySeat);

  for (const c of visualCoins) {
    if (!c.alive) continue;
    drawCoin(ctx2d, toView(c.x, c.y, board), board.coinRadius, c.color);
  }

  if (visualStriker.alive) {
    const activeTurn = !replay && currentState.status === 'playing' && currentState.turnSeat === visualStriker.seat;
    drawStriker(ctx2d, toView(visualStriker.x, visualStriker.y, board), board.strikerRadius, visualStriker.seat, theme, activeTurn, now);
  }

  for (const sp of sparks) {
    ctx2d.save();
    ctx2d.globalAlpha = Math.max(0, sp.life);
    ctx2d.fillStyle = sp.color;
    ctx2d.beginPath();
    ctx2d.arc(sp.x, sp.y, sp.r * sp.life, 0, Math.PI * 2);
    ctx2d.fill();
    ctx2d.restore();
  }

  ctx2d.restore();
  rafId = requestAnimationFrame(tickFrame);
}

function eventToView(e) {
  if (!canvasEl || !currentState) return null;
  const rect = canvasEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const board = getBoard(currentState);
  return {
    x: ((e.clientX - rect.left) / rect.width) * board.size,
    y: ((e.clientY - rect.top) / rect.height) * board.size,
  };
}

function onSliderInput() {
  if (!canAimNow() || !sliderEl || !currentState || !currentCtx) return;
  const board = getBoard(currentState);
  const mySeat = currentCtx.mySeat ?? 0;
  const desiredCanonicalX = toCanonicalX(Number(sliderEl.value), board);
  localStrikerX = findSafeLocalX(desiredCanonicalX, mySeat, currentState);
  visualStriker = {
    x: localStrikerX,
    y: getBaselineY(mySeat, board),
    alive: true,
    seat: mySeat,
  };
}

function onPointerDown(e) {
  if (!canAimNow() || !canvasEl) return;
  if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
  const pt = eventToView(e);
  if (!pt) return;
  e.preventDefault();
  try { canvasEl.setPointerCapture(e.pointerId); } catch (_) {}
  drag = { pointerId: e.pointerId, anchorX: pt.x, anchorY: pt.y, curX: pt.x, curY: pt.y };
  canvasEl.classList.add('is-dragging');
}

function onPointerMove(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const pt = eventToView(e);
  if (!pt) return;
  e.preventDefault();
  drag.curX = pt.x;
  drag.curY = pt.y;
}

function releaseDrag(e, cancelled = false) {
  if (!drag || (e && e.pointerId !== drag.pointerId)) return;
  const finished = drag;
  drag = null;
  if (canvasEl) {
    canvasEl.classList.remove('is-dragging');
    try {
      if (e && canvasEl.hasPointerCapture?.(e.pointerId)) canvasEl.releasePointerCapture(e.pointerId);
    } catch (_) {}
  }
  if (cancelled || !canAimNow() || !currentState || !currentCtx) return;

  const board = getBoard(currentState);
  const dx = finished.anchorX - finished.curX;
  const dy = finished.anchorY - finished.curY;
  const pullDist = Math.hypot(dx, dy);
  const rawSpeed = (pullDist / DRAG_FOR_MAX_POWER) * board.maxLaunchSpeed;
  if (rawSpeed < board.minLaunchSpeed || pullDist < 0.5) return;

  const speed = Math.min(board.maxLaunchSpeed, rawSpeed);
  const canonical = toCanonicalVec((dx / pullDist) * speed, (dy / pullDist) * speed);
  const mySeat = currentCtx.mySeat ?? 0;
  const strikerX = findSafeLocalX(localStrikerX, mySeat, currentState);

  pendingLock = true;
  pendingShotId = currentState.lastShot?.id || 0;
  if (canvasEl) canvasEl.classList.remove('is-aimable');
  currentCtx.audio?.click?.();
  currentCtx.haptics?.(12);

  Promise.resolve(
    currentCtx.sendAction('flick', {
      strikerX: Math.round(strikerX * 100) / 100,
      vx: Math.round(canonical.vx * 1000) / 1000,
      vy: Math.round(canonical.vy * 1000) / 1000,
    })
  ).then((res) => {
    if (!res?.ok) {
      pendingLock = false;
      pendingShotId = null;
    }
  }).catch(() => {
    pendingLock = false;
    pendingShotId = null;
  }).finally(() => {
    if (pendingShotId !== null && (currentState?.lastShot?.id || 0) > pendingShotId) {
      pendingLock = false;
      pendingShotId = null;
    }
    if (rootEl && currentState && currentCtx) patchHud(currentState, currentCtx);
  });
}

function attachListeners() {
  if (canvasEl) {
    canvasEl.addEventListener('pointerdown', onPointerDown);
    canvasEl.addEventListener('pointermove', onPointerMove);
    canvasEl.addEventListener('pointerup', onPointerUp);
    canvasEl.addEventListener('pointercancel', onPointerCancel);
    canvasEl.addEventListener('lostpointercapture', onPointerCancel);
  }
  if (sliderEl) sliderEl.addEventListener('input', onSliderInput);
}

function detachListeners() {
  if (canvasEl) {
    canvasEl.removeEventListener('pointerdown', onPointerDown);
    canvasEl.removeEventListener('pointermove', onPointerMove);
    canvasEl.removeEventListener('pointerup', onPointerUp);
    canvasEl.removeEventListener('pointercancel', onPointerCancel);
    canvasEl.removeEventListener('lostpointercapture', onPointerCancel);
  }
  if (sliderEl) sliderEl.removeEventListener('input', onSliderInput);
}

function onPointerUp(e) { releaseDrag(e, false); }
function onPointerCancel(e) { releaseDrag(e, true); }

export default {
  mount(container, ctx, state) {
    this.unmount();
    rootEl = container;
    currentCtx = ctx;
    currentState = state;
    localStrikerX = state?.strikerX?.[ctx?.mySeat ?? 0] ?? 50;
    lastAnimatedShotId = state?.lastShot?.id || 0;
    syncVisualsFromState(state);

    rootEl.innerHTML = buildShell(state, ctx);
    canvasWrapEl = rootEl.querySelector('.cr-canvas-wrap');
    canvasEl = rootEl.querySelector('.cr-canvas');
    sliderEl = rootEl.querySelector('.cr-slider');
    ctx2d = canvasEl && typeof canvasEl.getContext === 'function' ? canvasEl.getContext('2d') : null;
    attachListeners();
    resizeCanvas();

    if (typeof ResizeObserver !== 'undefined' && canvasWrapEl) {
      resizeObserver = new ResizeObserver(() => resizeCanvas());
      resizeObserver.observe(canvasWrapEl);
    }
    if (typeof requestAnimationFrame !== 'undefined') {
      rafId = requestAnimationFrame(tickFrame);
    }
  },

  update(state, _event, ctx) {
    if (!state || !rootEl) return;
    const prevState = currentState;
    const prevShotId = prevState?.lastShot?.id || 0;
    currentState = state;
    currentCtx = ctx;

    if (pendingShotId !== null && (state.lastShot?.id || 0) > pendingShotId) {
      pendingLock = false;
      pendingShotId = null;
    }

    if (!state.lastShot && prevShotId > 0) {
      clearTimers();
      hideBanner();
      replay = null;
      queuedState = null;
      drag = null;
      pendingLock = false;
      pendingShotId = null;
      localStrikerX = state.strikerX?.[ctx?.mySeat ?? 0] ?? 50;
      lastAnimatedShotId = 0;
      sparks = [];
      ripples = [];
      strikerTrail = [];
      syncVisualsFromState(state);
      patchHud(state, ctx);
      return;
    }

    const incomingShotId = state.lastShot?.id || 0;
    if (incomingShotId > 0 && incomingShotId !== lastAnimatedShotId) {
      if (replay) {
        queuedState = { state, prevState };
      } else {
        lastAnimatedShotId = incomingShotId;
        startReplay(state, prevState, ctx);
      }
    } else if (!replay) {
      syncVisualsFromState(state);
      patchHud(state, ctx);
    }
  },

  unmount() {
    clearTimers();
    if (rafId && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    detachListeners();
    rootEl = null;
    canvasWrapEl = null;
    canvasEl = null;
    sliderEl = null;
    ctx2d = null;
    currentState = null;
    currentCtx = null;
    pendingLock = false;
    pendingShotId = null;
    queuedState = null;
    replay = null;
    drag = null;
    sparks = [];
    ripples = [];
    strikerTrail = [];
    shakeAmount = 0;
    lastLoopTs = 0;
    lastAnimatedShotId = 0;
  },
};
