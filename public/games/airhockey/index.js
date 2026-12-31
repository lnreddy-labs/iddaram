/* Air Hockey (2D Tabletop Flick Arcade) Client Plugin */

const DEFAULT_TABLE = {
  width: 100,
  height: 160,
  goalMinX: 33,
  goalMaxX: 67,
  strikerRadius: 7.5,
  puckRadius: 5.5,
  maxLaunchSpeed: 4.6,
  minLaunchSpeed: 0.4,
  bumpers: [],
};

const DRAG_FOR_MAX_POWER = 40; // table units of pull-back for 100% speed
const FRAME_INTERVAL_MS = 22; // ~45 sampled frames/sec interpolated smoothly at 60fps
const GOAL_HOLD_MS = 620;

const MAX_CANVAS_DIM = 2048;

let rootEl = null;
let canvasWrapEl = null;
let canvasEl = null;
let ctx2d = null;
let resizeObserver = null;
let rafId = null;

let currentState = null;
let currentCtx = null;

let pendingLock = false;
let pendingShotId = null;
let lastAnimatedShotId = 0;
let queuedState = null;

// Live rendered positions in canonical table coordinates
let visualPuck = { x: 50, y: 80 };
let visualStrikers = [
  { x: 50, y: 128 },
  { x: 50, y: 32 },
];

// Replay state
let replay = null;
let goalBannerTimer = null;

// Drag-to-aim state (in view coordinates)
let drag = null;

// Visual FX pools
let sparks = [];
let puckTrail = [];
let wallFlashes = [];
let bumperPulses = new Map();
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
  const fallback = {
    seat,
    name: `Player ${seat + 1}`,
    avatar: seat === 0 ? '🦊' : '🐰',
  };
  if (Array.isArray(players)) {
    return players.find((p) => p && p.seat === seat) || players[seat] || fallback;
  }
  return fallback;
}

function playerToken(player, seat) {
  const av = (player?.avatar || '').trim();
  if (av) return escapeHtml(av);
  const initial = (player?.name || `P${seat + 1}`).trim().charAt(0).toUpperCase();
  return escapeHtml(initial || String(seat + 1));
}

function getTable(state) {
  return {
    ...DEFAULT_TABLE,
    ...(state?.table || {}),
    bumpers: Array.isArray(state?.table?.bumpers) ? state.table.bumpers : [],
  };
}

function isFlipped() {
  return (currentCtx?.mySeat ?? 0) === 1;
}

function toView(x, y, table) {
  if (!isFlipped()) return { x, y };
  return { x: table.width - x, y: table.height - y };
}

function toCanonicalVec(viewVx, viewVy) {
  if (!isFlipped()) return { vx: viewVx, vy: viewVy };
  return { vx: -viewVx, vy: -viewVy };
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
    p0Soft: val('--p0-soft', '#FCECE9'),
    p1: val('--p1', '#2A7B76'),
    p1Dark: val('--p1-dark', '#1E5E5A'),
    p1Soft: val('--p1-soft', '#E6F2F1'),
    gold: val('--gold', '#D99B26'),
    surface: val('--surface', dark ? '#22252B' : '#FFFFFF'),
    surfaceSoft: val('--surface-soft', dark ? '#2A2D35' : '#F7F3EC'),
    border: val('--border', dark ? '#343842' : '#E6DFD3'),
    ink: val('--ink', dark ? '#F3EFE8' : '#1F2421'),
    inkMuted: val('--ink-muted', dark ? '#B6B0A6' : '#666B66'),
  };
}

function seatColor(theme, seat) {
  return seat === 0 ? theme.p0 : theme.p1;
}

function seatDarkColor(theme, seat) {
  return seat === 0 ? theme.p0Dark : theme.p1Dark;
}

function canAimNow() {
  if (!currentState || !currentCtx) return false;
  if (currentState.status !== 'playing') return false;
  if (currentState.turnSeat !== currentCtx.mySeat) return false;
  if (pendingLock || replay) return false;
  return true;
}

function clearTimers() {
  if (goalBannerTimer) {
    clearTimeout(goalBannerTimer);
    goalBannerTimer = null;
  }
}

function syncBodiesFromState(state) {
  if (!state) return;
  visualPuck = {
    x: Number(state.puck?.x ?? 50),
    y: Number(state.puck?.y ?? 80),
  };
  visualStrikers = [
    {
      x: Number(state.strikers?.[0]?.x ?? 50),
      y: Number(state.strikers?.[0]?.y ?? 128),
    },
    {
      x: Number(state.strikers?.[1]?.x ?? 50),
      y: Number(state.strikers?.[1]?.y ?? 32),
    },
  ];
}

function showGoalBanner(title, subtitle, scorerSeat) {
  const el = rootEl?.querySelector('.ah-goal-banner');
  if (!el) return;
  el.className = `ah-goal-banner is-visible seat-${scorerSeat}`;
  const t = el.querySelector('.ah-goal-title');
  const s = el.querySelector('.ah-goal-sub');
  if (t) t.textContent = title;
  if (s) s.textContent = subtitle;
}

function hideGoalBanner() {
  const el = rootEl?.querySelector('.ah-goal-banner');
  if (!el) return;
  el.classList.remove('is-visible');
}

function renderCalloutText(state, ctx) {
  const mySeat = ctx?.mySeat ?? 0;
  const players = ctx?.players || [];
  const ls = state.lastShot;

  if (replay) {
    const shooter = getPlayer(players, ls?.seat ?? 0);
    return { cls: `ah-callout seat-${ls?.seat ?? 0}`, text: `🏒 ${shooter.name} fires!` };
  }

  if (state.status === 'finished') {
    const winner = getPlayer(players, state.winnerSeat);
    const label = state.winnerSeat === mySeat
      ? '🏆 Victory! You ruled the Air Hockey table!'
      : `🏆 ${winner.name} takes the match!`;
    return { cls: 'ah-callout is-goal', text: label };
  }

  if (ls && (ls.goalSeat === 0 || ls.goalSeat === 1)) {
    const scorer = getPlayer(players, ls.goalSeat);
    const prefix = ls.ownGoal
      ? '😅 Own Goal!'
      : ls.bumperHits > 0
        ? '⚡ Pinball Goal!'
        : ls.bankCount > 0
          ? '🔥 Bank Shot Goal!'
          : '🚨 GOAL!';
    return { cls: 'ah-callout is-goal', text: `${prefix} ${scorer.name} scores!` };
  }

  if (state.turnSeat === mySeat) {
    if (ls && ls.bankCount >= 2) {
      return { cls: `ah-callout seat-${mySeat}`, text: `⚡ Nice ricochet! Your turn — drag anywhere to aim & flick!` };
    }
    return { cls: `ah-callout seat-${mySeat}`, text: '🎯 Your turn — pull back anywhere on the rink to aim & flick!' };
  }

  const partner = getPlayer(players, state.turnSeat ?? (1 - mySeat));
  return { cls: `ah-callout seat-${state.turnSeat ?? (1 - mySeat)}`, text: `👀 Waiting for ${partner.name} to flick…` };
}

function buildShell(state, ctx) {
  const mySeat = ctx?.mySeat ?? 0;
  const oppSeat = mySeat === 0 ? 1 : 0;
  const players = ctx?.players || [];
  const me = getPlayer(players, mySeat);
  const opp = getPlayer(players, oppSeat);
  const targetGoals = state.settings?.targetGoals || 3;
  const styleLabel = state.settings?.tableStyle === 'bumpers' ? 'Bumpers' : 'Classic';

  const myScore = state.scores?.[mySeat] ?? 0;
  const oppScore = state.scores?.[oppSeat] ?? 0;
  const isPlaying = state.status === 'playing';
  const myTurn = isPlaying && state.turnSeat === mySeat && !replay;
  const oppTurn = isPlaying && state.turnSeat === oppSeat && !replay;

  let turnBadgeText = 'Your Flick!';
  let turnBadgeCls = `ah-turn-badge is-mine seat-${mySeat}`;
  if (replay) {
    turnBadgeText = 'In Play…';
    turnBadgeCls = 'ah-turn-badge is-replaying';
  } else if (state.status === 'finished') {
    turnBadgeText = state.winnerSeat === mySeat ? '🏆 You Won' : `🏆 ${escapeHtml(opp.name)} Won`;
    turnBadgeCls = 'ah-turn-badge is-finished';
  } else if (!myTurn) {
    turnBadgeText = `${escapeHtml(opp.name)}’s Turn`;
    turnBadgeCls = 'ah-turn-badge';
  }

  const callout = renderCalloutText(state, ctx);

  return `
    <div class="ah-root">
      <div class="ah-hud">
        <div class="ah-player-card seat-${mySeat}${myTurn ? ' is-active' : ''}${state.winnerSeat === mySeat ? ' is-winner' : ''}" data-card="me">
          <span class="ah-avatar seat-${mySeat}">${playerToken(me, mySeat)}</span>
          <div class="ah-pmeta">
            <span class="ah-pname">${escapeHtml(me.name)}</span>
            <span class="ah-prole">You · Bottom Goal</span>
          </div>
          <span class="ah-pscore" data-score="me">${myScore}</span>
        </div>

        <div class="ah-center-hud">
          <div class="ah-score-line" data-score-line="1">
            You <strong>${myScore}</strong> — <strong>${oppScore}</strong> ${escapeHtml(opp.name)}<span class="ah-dot">·</span>First to ${targetGoals}
          </div>
          <div class="ah-badge-row">
            <span class="${turnBadgeCls}" data-turn-badge="1">${turnBadgeText}</span>
            <span class="ah-mode-chip" data-mode-chip="1">${styleLabel}</span>
          </div>
        </div>

        <div class="ah-player-card is-right seat-${oppSeat}${oppTurn ? ' is-active' : ''}${state.winnerSeat === oppSeat ? ' is-winner' : ''}" data-card="opp">
          <span class="ah-pscore" data-score="opp">${oppScore}</span>
          <div class="ah-pmeta">
            <span class="ah-pname">${escapeHtml(opp.name)}</span>
            <span class="ah-prole">Top Goal</span>
          </div>
          <span class="ah-avatar seat-${oppSeat}">${playerToken(opp, oppSeat)}</span>
        </div>
      </div>

      <div class="ah-stage-shell seat-${mySeat}${myTurn ? ' is-my-turn' : ''}" data-stage="1">
        <div class="ah-canvas-wrap">
          <span class="ah-end-label is-top">${escapeHtml(opp.name)}’s Goal</span>
          <canvas class="ah-canvas${canAimNow() ? ' is-aimable' : ''}" aria-label="Air Hockey tabletop"></canvas>
          <span class="ah-end-label is-bottom">Your Goal</span>
          <div class="ah-goal-banner" aria-live="polite">
            <div class="ah-goal-title">GOAL!</div>
            <div class="ah-goal-sub"></div>
          </div>
        </div>
      </div>

      <div class="${callout.cls}" data-callout="1" role="status" aria-live="polite">
        ${escapeHtml(callout.text)}
      </div>
    </div>
  `;
}

function patchHud(state, ctx) {
  if (!rootEl || !state) return;
  const mySeat = ctx?.mySeat ?? 0;
  const oppSeat = mySeat === 0 ? 1 : 0;
  const players = ctx?.players || [];
  const opp = getPlayer(players, oppSeat);
  const targetGoals = state.settings?.targetGoals || 3;
  const styleLabel = state.settings?.tableStyle === 'bumpers' ? 'Bumpers' : 'Classic';

  // During replay of a goal shot, wait until the goal impact actually triggers before incrementing the displayed score
  const shownState = replay?.shotState || state;
  let shownScores = shownState.scores || [0, 0];
  if (replay && !replay.goalTriggered && shownState.lastShot && (shownState.lastShot.goalSeat === 0 || shownState.lastShot.goalSeat === 1)) {
    shownScores = [...shownScores];
    shownScores[shownState.lastShot.goalSeat] = Math.max(0, shownScores[shownState.lastShot.goalSeat] - 1);
  }

  const myScore = shownScores[mySeat] ?? 0;
  const oppScore = shownScores[oppSeat] ?? 0;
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
  if (meScoreEl) meScoreEl.textContent = String(myScore);
  if (oppScoreEl) oppScoreEl.textContent = String(oppScore);

  const scoreLine = rootEl.querySelector('[data-score-line]');
  if (scoreLine) {
    scoreLine.innerHTML = `You <strong>${myScore}</strong> — <strong>${oppScore}</strong> ${escapeHtml(opp.name)}<span class="ah-dot">·</span>First to ${targetGoals}`;
  }

  const badge = rootEl.querySelector('[data-turn-badge]');
  if (badge) {
    if (replay) {
      badge.className = 'ah-turn-badge is-replaying';
      badge.textContent = 'In Play…';
    } else if (state.status === 'finished') {
      badge.className = 'ah-turn-badge is-finished';
      badge.textContent = state.winnerSeat === mySeat ? '🏆 You Won' : `🏆 ${opp.name} Won`;
    } else if (myTurn) {
      badge.className = `ah-turn-badge is-mine seat-${mySeat}`;
      badge.textContent = 'Your Flick!';
    } else {
      badge.className = 'ah-turn-badge';
      badge.textContent = `${opp.name}’s Turn`;
    }
  }

  const modeChip = rootEl.querySelector('[data-mode-chip]');
  if (modeChip) modeChip.textContent = styleLabel;

  const stage = rootEl.querySelector('[data-stage]');
  if (stage) {
    stage.classList.toggle('is-my-turn', myTurn);
  }

  if (canvasEl) {
    canvasEl.classList.toggle('is-aimable', canAimNow());
    canvasEl.classList.toggle('is-dragging', Boolean(drag));
  }

  const calloutEl = rootEl.querySelector('[data-callout]');
  if (calloutEl) {
    const info = renderCalloutText(state, ctx);
    calloutEl.className = info.cls;
    calloutEl.textContent = info.text;
  }
}

function resizeCanvas() {
  if (!canvasEl || !canvasWrapEl) return;
  const rect = canvasWrapEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const nextW = Math.max(1, Math.min(MAX_CANVAS_DIM, Math.round(rect.width * dpr)));
  const nextH = Math.max(1, Math.min(MAX_CANVAS_DIM, Math.round(rect.height * dpr)));
  if (canvasEl.width !== nextW || canvasEl.height !== nextH) {
    canvasEl.width = nextW;
    canvasEl.height = nextH;
  }
}

function spawnSparks(viewX, viewY, color, count = 10, speedScale = 1) {
  for (let i = 0; i < count; i += 1) {
    const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
    const spd = (0.55 + Math.random() * 1.45) * speedScale;
    sparks.push({
      x: viewX,
      y: viewY,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd,
      r: 0.9 + Math.random() * 1.4,
      color,
      life: 1,
      decay: 0.032 + Math.random() * 0.022,
    });
  }
}

function playImpactFeedback(impact, shot, state, ctx) {
  const table = getTable(state);
  const viewPt = toView(impact.x, impact.y, table);
  const theme = readThemePalette();
  const now = performance.now();
  const canSound = now - lastSoundAt >= 48;

  if (impact.kind === 'wall') {
    spawnSparks(viewPt.x, viewPt.y, theme.dark ? '#7BE3DF' : theme.p1, 8, 0.9);
    wallFlashes.push({ x: viewPt.x, y: viewPt.y, life: 1, color: theme.dark ? '#7BE3DF' : theme.p1 });
    if (canSound) {
      lastSoundAt = now;
      ctx?.audio?.pop?.();
      ctx?.haptics?.(8);
    }
  } else if (impact.kind === 'puck') {
    const clr = seatColor(theme, shot.seat);
    spawnSparks(viewPt.x, viewPt.y, clr, 14, 1.25);
    spawnSparks(viewPt.x, viewPt.y, '#FFFFFF', 6, 0.85);
    shakeAmount = Math.max(shakeAmount, 1.1);
    if (canSound) {
      lastSoundAt = now;
      ctx?.audio?.hit?.();
      ctx?.haptics?.(16);
    }
  } else if (impact.kind === 'bumper') {
    spawnSparks(viewPt.x, viewPt.y, theme.gold, 14, 1.35);
    shakeAmount = Math.max(shakeAmount, 1.0);
    // Find nearest bumper to pulse
    for (let i = 0; i < table.bumpers.length; i += 1) {
      const b = table.bumpers[i];
      if (Math.hypot(b.x - impact.x, b.y - impact.y) < b.r + 6) {
        bumperPulses.set(i, 1);
      }
    }
    if (canSound) {
      lastSoundAt = now;
      ctx?.audio?.pop?.();
      ctx?.haptics?.(14);
    }
  } else if (impact.kind === 'goal') {
    const scorerSeat = shot.goalSeat ?? 0;
    const clr = seatColor(theme, scorerSeat);
    spawnSparks(viewPt.x, viewPt.y, clr, 28, 1.85);
    spawnSparks(viewPt.x, viewPt.y, theme.gold, 18, 1.6);
    shakeAmount = 3.2;

    if (replay) {
      replay.goalTriggered = true;
      patchHud(state, ctx);
    }

    const scorer = getPlayer(ctx?.players || [], scorerSeat);
    const title = shot.ownGoal
      ? 'OWN GOAL!'
      : shot.bumperHits > 0
        ? 'PINBALL GOAL!'
        : shot.bankCount > 0
          ? 'BANK GOAL!'
          : 'GOAL!';
    showGoalBanner(title, `${scorer.name} scores!`, scorerSeat);

    if (state.status !== 'finished') {
      ctx?.audio?.score?.();
      ctx?.haptics?.([22, 26, 36]);
      ctx?.confetti?.(72);
    } else {
      ctx?.haptics?.([24, 30, 44]);
    }
  }
}

function startReplay(state, ctx) {
  clearTimers();
  hideGoalBanner();
  const shot = state?.lastShot;
  const frames = Array.isArray(shot?.frames) ? shot.frames : [];
  if (!shot || frames.length < 2) {
    replay = null;
    syncBodiesFromState(state);
    patchHud(state, ctx);
    return;
  }

  drag = null;
  puckTrail = [];
  const durationMs = Math.max(520, Math.min(1850, (frames.length - 1) * FRAME_INTERVAL_MS));

  replay = {
    shot,
    shotState: state,
    frames,
    impacts: Array.isArray(shot.impacts) ? shot.impacts : [],
    nextImpactIdx: 0,
    startTs: performance.now(),
    durationMs,
    goalTriggered: false,
    settling: false,
  };

  // Start visual bodies at frame 0
  const f0 = frames[0];
  visualPuck = { x: f0.p[0], y: f0.p[1] };
  visualStrikers = [
    { x: f0.s0[0], y: f0.s0[1] },
    { x: f0.s1[0], y: f0.s1[1] },
  ];

  patchHud(state, ctx);
}

function drainQueuedReplay() {
  if (!queuedState || !currentCtx || !rootEl) return;
  const next = queuedState;
  queuedState = null;
  if (next.lastShot?.id && next.lastShot.id !== lastAnimatedShotId) {
    lastAnimatedShotId = next.lastShot.id;
    startReplay(next, currentCtx);
    return;
  }
  syncBodiesFromState(currentState || next);
  patchHud(currentState || next, currentCtx);
}

function finishReplay() {
  if (!replay) return;
  const hadGoal = replay.shot.goalSeat === 0 || replay.shot.goalSeat === 1;
  const isOngoing = (replay.shotState?.status || currentState?.status) === 'playing';

  if (hadGoal && isOngoing && !replay.settling) {
    replay.settling = true;
    goalBannerTimer = setTimeout(() => {
      goalBannerTimer = null;
      replay = null;
      puckTrail = [];
      hideGoalBanner();
      if (queuedState) {
        drainQueuedReplay();
      } else if (currentState) {
        syncBodiesFromState(currentState);
        patchHud(currentState, currentCtx);
      }
    }, GOAL_HOLD_MS);
    return;
  }

  replay = null;
  if (queuedState) {
    hideGoalBanner();
    drainQueuedReplay();
    return;
  }
  if (hadGoal) {
    goalBannerTimer = setTimeout(() => {
      goalBannerTimer = null;
      hideGoalBanner();
      if (currentState?.status === 'finished') {
        currentCtx?.onReplayFinished?.();
      }
    }, GOAL_HOLD_MS);
  }
  if (currentState) {
    syncBodiesFromState(currentState);
    patchHud(currentState, currentCtx);
    if (!hadGoal && currentState.status === 'finished') {
      currentCtx?.onReplayFinished?.();
    }
  }
}

// Compute raycast preview for drag aiming (in view coordinates)
function computeAimPreview(originView, dirX, dirY, powerRatio, table) {
  const maxDist = 42 + powerRatio * 68;
  const r = table.strikerRadius;
  const puckView = toView(visualPuck.x, visualPuck.y, table);
  const bumpersView = table.bumpers.map((b) => {
    const pt = toView(b.x, b.y, table);
    return { x: pt.x, y: pt.y, r: b.r };
  });

  function rayCircleHit(ox, oy, dx, dy, cx, cy, sumR) {
    const fx = ox - cx;
    const fy = oy - cy;
    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - sumR * sumR;
    const disc = b * b - 4 * c;
    if (disc < 0) return null;
    const t = (-b - Math.sqrt(disc)) / 2;
    if (t <= 0.1) return null;
    return t;
  }

  function traceSegment(ox, oy, dx, dy, budget, checkPuck) {
    let bestT = budget;
    let hitType = 'none';
    let nx = 0;
    let ny = 0;

    // Walls
    if (dx < -1e-5) {
      const t = (r - ox) / dx;
      if (t > 0.1 && t < bestT) { bestT = t; hitType = 'wall'; nx = 1; ny = 0; }
    } else if (dx > 1e-5) {
      const t = (table.width - r - ox) / dx;
      if (t > 0.1 && t < bestT) { bestT = t; hitType = 'wall'; nx = -1; ny = 0; }
    }
    if (dy < -1e-5) {
      const t = (r - oy) / dy;
      if (t > 0.1 && t < bestT) { bestT = t; hitType = 'wall'; nx = 0; ny = 1; }
    } else if (dy > 1e-5) {
      const t = (table.height - r - oy) / dy;
      if (t > 0.1 && t < bestT) { bestT = t; hitType = 'wall'; nx = 0; ny = -1; }
    }

    // Bumpers
    for (const bmp of bumpersView) {
      const t = rayCircleHit(ox, oy, dx, dy, bmp.x, bmp.y, r + bmp.r);
      if (t !== null && t < bestT) {
        bestT = t;
        hitType = 'bumper';
        const hx = ox + dx * t;
        const hy = oy + dy * t;
        const len = Math.hypot(hx - bmp.x, hy - bmp.y) || 1;
        nx = (hx - bmp.x) / len;
        ny = (hy - bmp.y) / len;
      }
    }

    // Puck
    if (checkPuck) {
      const t = rayCircleHit(ox, oy, dx, dy, puckView.x, puckView.y, r + table.puckRadius);
      if (t !== null && t < bestT) {
        bestT = t;
        hitType = 'puck';
        const hx = ox + dx * t;
        const hy = oy + dy * t;
        const len = Math.hypot(puckView.x - hx, puckView.y - hy) || 1;
        nx = (puckView.x - hx) / len;
        ny = (puckView.y - hy) / len;
      }
    }

    return {
      endX: ox + dx * bestT,
      endY: oy + dy * bestT,
      dist: bestT,
      hitType,
      nx,
      ny,
    };
  }

  const seg1 = traceSegment(originView.x, originView.y, dirX, dirY, maxDist, true);
  const result = {
    seg1: { x1: originView.x, y1: originView.y, x2: seg1.endX, y2: seg1.endY },
    hitType: seg1.hitType,
    puckGhost: null,
    seg2: null,
  };

  if (seg1.hitType === 'puck') {
    result.puckGhost = { x: seg1.endX, y: seg1.endY };
    const puckRun = 26 + powerRatio * 34;
    result.seg2 = {
      x1: puckView.x,
      y1: puckView.y,
      x2: puckView.x + seg1.nx * puckRun,
      y2: puckView.y + seg1.ny * puckRun,
      isPuckPath: true,
    };
  } else if (seg1.hitType === 'wall' || seg1.hitType === 'bumper') {
    const dot = dirX * seg1.nx + dirY * seg1.ny;
    const rx = dirX - 2 * dot * seg1.nx;
    const ry = dirY - 2 * dot * seg1.ny;
    const rem = Math.max(18, maxDist - seg1.dist);
    const seg2 = traceSegment(seg1.endX, seg1.endY, rx, ry, rem, false);
    result.seg2 = {
      x1: seg1.endX,
      y1: seg1.endY,
      x2: seg2.endX,
      y2: seg2.endY,
      isPuckPath: false,
    };
  }

  return result;
}

function drawRink(ctx, table, theme, mySeat, oppSeat, now) {
  const W = table.width;
  const H = table.height;
  const gMin = table.goalMinX;
  const gMax = table.goalMaxX;

  // Ice surface gradient
  const grad = ctx.createRadialGradient(W * 0.5, H * 0.45, 8, W * 0.5, H * 0.5, H * 0.72);
  if (theme.dark) {
    grad.addColorStop(0, '#1C2430');
    grad.addColorStop(1, '#11161E');
  } else {
    grad.addColorStop(0, '#FFFFFF');
    grad.addColorStop(0.65, '#F4F9FA');
    grad.addColorStop(1, '#E6EFF2');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Subtle air-jet pinhole grid
  ctx.fillStyle = theme.dark ? 'rgba(255,255,255,0.045)' : 'rgba(31,36,33,0.05)';
  for (let gx = 10; gx <= W - 10; gx += 10) {
    for (let gy = 14; gy <= H - 14; gy += 12) {
      ctx.beginPath();
      ctx.arc(gx, gy, 0.48, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Soft half-court sheen bands
  const lineAlpha = theme.dark ? 0.24 : 0.22;
  ctx.save();
  ctx.globalAlpha = theme.dark ? 0.09 : 0.08;
  ctx.fillStyle = seatColor(theme, oppSeat);
  ctx.fillRect(0, 0, W, H * 0.5);
  ctx.fillStyle = seatColor(theme, mySeat);
  ctx.fillRect(0, H * 0.5, W, H * 0.5);
  ctx.restore();

  // Court lines
  ctx.save();
  ctx.strokeStyle = theme.dark ? 'rgba(255,255,255,0.16)' : 'rgba(31,36,33,0.14)';
  ctx.lineWidth = 0.85;

  // Center dividing line
  ctx.beginPath();
  ctx.moveTo(2, H / 2);
  ctx.lineTo(W - 2, H / 2);
  ctx.stroke();

  // Center face-off circle
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, 16, 0, Math.PI * 2);
  ctx.stroke();

  // Inner center dot
  ctx.fillStyle = theme.dark ? 'rgba(255,255,255,0.22)' : 'rgba(31,36,33,0.16)';
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, 2.2, 0, Math.PI * 2);
  ctx.fill();

  // Top goal crease (opponent's goal)
  ctx.strokeStyle = seatColor(theme, oppSeat);
  ctx.globalAlpha = lineAlpha + 0.16;
  ctx.lineWidth = 1.05;
  ctx.beginPath();
  ctx.arc(W / 2, 0, 21, 0.08 * Math.PI, 0.92 * Math.PI);
  ctx.stroke();

  // Bottom goal crease (your goal)
  ctx.strokeStyle = seatColor(theme, mySeat);
  ctx.beginPath();
  ctx.arc(W / 2, H, 21, 1.08 * Math.PI, 1.92 * Math.PI);
  ctx.stroke();
  ctx.restore();

  // Goal pockets (glowing recessed mouth)
  const pocketDepth = 4.2;
  // Top goal (opponent's goal)
  ctx.save();
  ctx.fillStyle = theme.dark ? 'rgba(0,0,0,0.58)' : 'rgba(20,26,32,0.16)';
  ctx.fillRect(gMin, 0, gMax - gMin, pocketDepth);
  const topGrad = ctx.createLinearGradient(0, 0, 0, 9);
  topGrad.addColorStop(0, seatColor(theme, oppSeat));
  topGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = theme.dark ? 0.5 : 0.34;
  ctx.fillStyle = topGrad;
  ctx.fillRect(gMin, 0, gMax - gMin, 9);
  ctx.restore();

  // Bottom goal (your goal)
  ctx.save();
  ctx.fillStyle = theme.dark ? 'rgba(0,0,0,0.58)' : 'rgba(20,26,32,0.16)';
  ctx.fillRect(gMin, H - pocketDepth, gMax - gMin, pocketDepth);
  const botGrad = ctx.createLinearGradient(0, H, 0, H - 9);
  botGrad.addColorStop(0, seatColor(theme, mySeat));
  botGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = theme.dark ? 0.5 : 0.34;
  ctx.fillStyle = botGrad;
  ctx.fillRect(gMin, H - 9, gMax - gMin, 9);
  ctx.restore();

  // Glowing perimeter rails (leaving goal mouths open)
  const railW = 2.2;
  ctx.save();
  ctx.lineWidth = railW;
  ctx.lineCap = 'round';
  ctx.strokeStyle = theme.dark ? '#4F657A' : '#B7C7CE';

  // Left & right rails
  ctx.beginPath();
  ctx.moveTo(railW * 0.5, railW * 0.5);
  ctx.lineTo(railW * 0.5, H - railW * 0.5);
  ctx.moveTo(W - railW * 0.5, railW * 0.5);
  ctx.lineTo(W - railW * 0.5, H - railW * 0.5);
  // Top rail segments
  ctx.moveTo(railW * 0.5, railW * 0.5);
  ctx.lineTo(gMin, railW * 0.5);
  ctx.moveTo(gMax, railW * 0.5);
  ctx.lineTo(W - railW * 0.5, railW * 0.5);
  // Bottom rail segments
  ctx.moveTo(railW * 0.5, H - railW * 0.5);
  ctx.lineTo(gMin, H - railW * 0.5);
  ctx.moveTo(gMax, H - railW * 0.5);
  ctx.lineTo(W - railW * 0.5, H - railW * 0.5);
  ctx.stroke();

  // Goal posts (bright caps at mouth edges)
  const posts = [
    { x: gMin, y: 1.2, clr: seatColor(theme, oppSeat) },
    { x: gMax, y: 1.2, clr: seatColor(theme, oppSeat) },
    { x: gMin, y: H - 1.2, clr: seatColor(theme, mySeat) },
    { x: gMax, y: H - 1.2, clr: seatColor(theme, mySeat) },
  ];
  for (const p of posts) {
    ctx.fillStyle = p.clr;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 0.7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Wall impact glow flashes
  for (const wf of wallFlashes) {
    ctx.save();
    const rad = 11 * (1.2 - wf.life * 0.4);
    const rg = ctx.createRadialGradient(wf.x, wf.y, 0.5, wf.x, wf.y, rad);
    rg.addColorStop(0, wf.color);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = wf.life * 0.65;
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(wf.x, wf.y, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Pinball bumpers (when enabled)
  for (let i = 0; i < table.bumpers.length; i += 1) {
    const b = table.bumpers[i];
    const vp = toView(b.x, b.y, table);
    const pulse = bumperPulses.get(i) || 0;
    const scale = 1 + pulse * 0.18;
    const r = b.r * scale;

    ctx.save();
    // Shockwave ring on hit
    if (pulse > 0.02) {
      ctx.strokeStyle = theme.gold;
      ctx.globalAlpha = pulse * 0.75;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(vp.x, vp.y, b.r + (1 - pulse) * 9, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Drop shadow
    ctx.globalAlpha = theme.dark ? 0.45 : 0.2;
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(vp.x + 0.8, vp.y + 1.4, r + 0.4, 0, Math.PI * 2);
    ctx.fill();

    // Outer bumper ring
    ctx.globalAlpha = 1;
    ctx.fillStyle = theme.gold;
    ctx.beginPath();
    ctx.arc(vp.x, vp.y, r, 0, Math.PI * 2);
    ctx.fill();

    // Inner dark cap
    ctx.fillStyle = theme.dark ? '#252B36' : '#2C343D';
    ctx.beginPath();
    ctx.arc(vp.x, vp.y, r * 0.72, 0, Math.PI * 2);
    ctx.fill();

    // Glowing pinball center core
    const idleGlow = 0.65 + 0.25 * Math.sin(now * 0.005 + i * Math.PI);
    ctx.fillStyle = pulse > 0.1 ? '#FFFFFF' : theme.gold;
    ctx.globalAlpha = Math.min(1, idleGlow + pulse * 0.5);
    ctx.beginPath();
    ctx.arc(vp.x, vp.y, r * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawStriker(ctx, viewPt, r, seat, theme, isActiveTurn, now) {
  const main = seatColor(theme, seat);
  const dark = seatDarkColor(theme, seat);

  ctx.save();
  // Active turn pulsing halo
  if (isActiveTurn) {
    const wave = (Math.sin(now * 0.0065) + 1) * 0.5;
    ctx.strokeStyle = main;
    ctx.globalAlpha = 0.28 + wave * 0.35;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(viewPt.x, viewPt.y, r + 2.2 + wave * 2.1, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Shadow
  ctx.globalAlpha = theme.dark ? 0.48 : 0.22;
  ctx.fillStyle = '#000000';
  ctx.beginPath();
  ctx.arc(viewPt.x + 0.8, viewPt.y + 1.5, r, 0, Math.PI * 2);
  ctx.fill();

  // Outer mallet body
  ctx.globalAlpha = 1;
  ctx.fillStyle = main;
  ctx.beginPath();
  ctx.arc(viewPt.x, viewPt.y, r, 0, Math.PI * 2);
  ctx.fill();

  // Rim highlight
  ctx.strokeStyle = 'rgba(255,255,255,0.68)';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.arc(viewPt.x, viewPt.y, r - 0.5, 0, Math.PI * 2);
  ctx.stroke();

  // Recessed groove
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.arc(viewPt.x, viewPt.y, r * 0.64, 0, Math.PI * 2);
  ctx.fill();

  // Raised center handle knob
  ctx.fillStyle = main;
  ctx.beginPath();
  ctx.arc(viewPt.x, viewPt.y, r * 0.42, 0, Math.PI * 2);
  ctx.fill();

  // Specular shine dot
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.beginPath();
  ctx.arc(viewPt.x - r * 0.16, viewPt.y - r * 0.18, r * 0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPuck(ctx, viewPt, r, theme) {
  ctx.save();
  // Glowing comet trail during replay
  if (puckTrail.length > 1) {
    for (let i = 0; i < puckTrail.length; i += 1) {
      const pt = puckTrail[i];
      const frac = (i + 1) / puckTrail.length;
      ctx.globalAlpha = frac * (theme.dark ? 0.34 : 0.24);
      ctx.fillStyle = theme.dark ? '#7BE3DF' : theme.gold;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r * (0.35 + frac * 0.55), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Drop shadow
  ctx.globalAlpha = theme.dark ? 0.5 : 0.24;
  ctx.fillStyle = '#000000';
  ctx.beginPath();
  ctx.arc(viewPt.x + 0.6, viewPt.y + 1.2, r, 0, Math.PI * 2);
  ctx.fill();

  // Puck disc
  ctx.globalAlpha = 1;
  ctx.fillStyle = theme.dark ? '#F4F7FA' : '#232830';
  ctx.beginPath();
  ctx.arc(viewPt.x, viewPt.y, r, 0, Math.PI * 2);
  ctx.fill();

  // Contrast accent ring
  ctx.strokeStyle = theme.gold;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.arc(viewPt.x, viewPt.y, r * 0.66, 0, Math.PI * 2);
  ctx.stroke();

  // Specular gleam
  ctx.fillStyle = theme.dark ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.42)';
  ctx.beginPath();
  ctx.arc(viewPt.x - r * 0.24, viewPt.y - r * 0.24, r * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawAimOverlay(ctx, table, theme, mySeat) {
  if (!drag || !canAimNow()) return;

  const strikerView = toView(visualStrikers[mySeat].x, visualStrikers[mySeat].y, table);
  const dx = drag.anchorX - drag.curX;
  const dy = drag.anchorY - drag.curY;
  const pullDist = Math.hypot(dx, dy);
  const rawSpeed = (pullDist / DRAG_FOR_MAX_POWER) * table.maxLaunchSpeed;
  const clampedSpeed = Math.min(table.maxLaunchSpeed, rawSpeed);
  const powerRatio = Math.min(1, clampedSpeed / table.maxLaunchSpeed);
  const isValid = clampedSpeed >= table.minLaunchSpeed;

  const baseColor = powerRatio > 0.78 ? theme.gold : seatColor(theme, mySeat);

  ctx.save();

  // Subtle pull tether from touch anchor
  ctx.strokeStyle = theme.dark ? 'rgba(255,255,255,0.22)' : 'rgba(31,36,33,0.18)';
  ctx.lineWidth = 0.8;
  ctx.setLineDash([1.6, 1.8]);
  ctx.beginPath();
  ctx.moveTo(drag.anchorX, drag.anchorY);
  ctx.lineTo(drag.curX, drag.curY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Power ring around striker
  const ringR = table.strikerRadius + 3.2;
  ctx.strokeStyle = theme.dark ? 'rgba(255,255,255,0.14)' : 'rgba(31,36,33,0.12)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(strikerView.x, strikerView.y, ringR, 0, Math.PI * 2);
  ctx.stroke();

  if (powerRatio > 0.02) {
    ctx.strokeStyle = isValid ? baseColor : theme.inkMuted;
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(
      strikerView.x,
      strikerView.y,
      ringR,
      -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * powerRatio
    );
    ctx.stroke();
  }

  if (!isValid || pullDist < 0.5) {
    ctx.restore();
    return;
  }

  const dirX = dx / pullDist;
  const dirY = dy / pullDist;

  // Dotted bounce preview trajectory
  const preview = computeAimPreview(strikerView, dirX, dirY, powerRatio, table);

  ctx.save();
  ctx.strokeStyle = baseColor;
  ctx.globalAlpha = 0.62;
  ctx.lineWidth = 1.05;
  ctx.lineCap = 'round';
  ctx.setLineDash([2.2, 2.6]);
  ctx.beginPath();
  ctx.moveTo(preview.seg1.x1, preview.seg1.y1);
  ctx.lineTo(preview.seg1.x2, preview.seg1.y2);
  ctx.stroke();

  if (preview.seg2) {
    ctx.strokeStyle = preview.seg2.isPuckPath ? theme.gold : baseColor;
    ctx.globalAlpha = preview.seg2.isPuckPath ? 0.78 : 0.42;
    ctx.setLineDash([1.8, 2.4]);
    ctx.beginPath();
    ctx.moveTo(preview.seg2.x1, preview.seg2.y1);
    ctx.lineTo(preview.seg2.x2, preview.seg2.y2);
    ctx.stroke();
  }

  if (preview.puckGhost) {
    ctx.setLineDash([]);
    ctx.strokeStyle = theme.gold;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(preview.puckGhost.x, preview.puckGhost.y, table.strikerRadius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Solid power-scaled launch arrow
  const arrowLen = 10 + powerRatio * 24;
  const startX = strikerView.x + dirX * (table.strikerRadius + 1.5);
  const startY = strikerView.y + dirY * (table.strikerRadius + 1.5);
  const tipX = strikerView.x + dirX * (table.strikerRadius + arrowLen);
  const tipY = strikerView.y + dirY * (table.strikerRadius + arrowLen);

  ctx.strokeStyle = baseColor;
  ctx.fillStyle = baseColor;
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.lineTo(tipX, tipY);
  ctx.stroke();

  // Arrowhead
  const headLen = 4.2;
  const ang = Math.atan2(dirY, dirX);
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tipX - headLen * Math.cos(ang - 0.52), tipY - headLen * Math.sin(ang - 0.52));
  ctx.lineTo(tipX - headLen * Math.cos(ang + 0.52), tipY - headLen * Math.sin(ang + 0.52));
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawSparks(ctx) {
  for (const sp of sparks) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, sp.life);
    ctx.fillStyle = sp.color;
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, sp.r * sp.life, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function tickFrame(now) {
  if (!canvasEl || !ctx2d || !currentState) return;
  const dtNorm = lastLoopTs ? Math.min(2.2, (now - lastLoopTs) / 16.67) : 1;
  lastLoopTs = now;

  const table = getTable(currentState);
  const mySeat = currentCtx?.mySeat ?? 0;
  const oppSeat = mySeat === 0 ? 1 : 0;

  // Advance replay interpolation
  if (replay && !replay.settling) {
    const elapsed = Math.max(0, now - replay.startTs);
    const frac = Math.max(0, Math.min(1, elapsed / replay.durationMs));
    const totalSegs = Math.max(1, replay.frames.length - 1);
    const framePos = frac * totalSegs;
    const idx = Math.max(0, Math.min(replay.frames.length - 1, Math.floor(framePos)));
    const nextIdx = Math.max(0, Math.min(replay.frames.length - 1, idx + 1));
    const t = Math.max(0, Math.min(1, framePos - idx));

    const fa = replay.frames[idx];
    const fb = replay.frames[nextIdx] || fa;
    const lerp = (a, b) => a + (b - a) * t;

    if (fa) {
      visualPuck = { x: lerp(fa.p[0], fb.p[0]), y: lerp(fa.p[1], fb.p[1]) };
      visualStrikers = [
        { x: lerp(fa.s0[0], fb.s0[0]), y: lerp(fa.s0[1], fb.s0[1]) },
        { x: lerp(fa.s1[0], fb.s1[0]), y: lerp(fa.s1[1], fb.s1[1]) },
      ];
    }

    const pv = toView(visualPuck.x, visualPuck.y, table);
    puckTrail.push({ x: pv.x, y: pv.y });
    if (puckTrail.length > 14) puckTrail.shift();

    while (
      replay &&
      replay.nextImpactIdx < replay.impacts.length &&
      replay.impacts[replay.nextImpactIdx].frame <= framePos + 0.05
    ) {
      const imp = replay.impacts[replay.nextImpactIdx];
      replay.nextImpactIdx += 1;
      playImpactFeedback(imp, replay.shot, currentState, currentCtx);
    }

    if (frac >= 1) {
      finishReplay();
    }
  } else if (!replay && puckTrail.length > 0) {
    puckTrail.shift();
  }

  // Update sparks, flashes, bumper pulses, screen shake
  if (sparks.length > 0) {
    const nextSparks = [];
    for (const sp of sparks) {
      sp.x += sp.vx * dtNorm;
      sp.y += sp.vy * dtNorm;
      sp.vx *= 0.94;
      sp.vy *= 0.94;
      sp.life -= sp.decay * dtNorm;
      if (sp.life > 0.02) nextSparks.push(sp);
    }
    sparks = nextSparks;
  }

  if (wallFlashes.length > 0) {
    wallFlashes = wallFlashes.filter((wf) => {
      wf.life -= 0.055 * dtNorm;
      return wf.life > 0.02;
    });
  }

  if (bumperPulses.size > 0) {
    for (const [k, v] of bumperPulses.entries()) {
      const nv = v - 0.065 * dtNorm;
      if (nv <= 0.01) bumperPulses.delete(k);
      else bumperPulses.set(k, nv);
    }
  }

  if (shakeAmount > 0.05) {
    shakeAmount *= Math.pow(0.84, dtNorm);
  } else {
    shakeAmount = 0;
  }

  // Render scene
  resizeCanvas();
  if (!canvasEl.width || !canvasEl.height) {
    rafId = requestAnimationFrame(tickFrame);
    return;
  }
  const theme = readThemePalette();
  const scaleX = canvasEl.width / table.width;
  const scaleY = canvasEl.height / table.height;

  ctx2d.save();
  ctx2d.setTransform(scaleX, 0, 0, scaleY, 0, 0);

  if (shakeAmount > 0.05) {
    const sx = (Math.random() - 0.5) * shakeAmount * 2;
    const sy = (Math.random() - 0.5) * shakeAmount * 2;
    ctx2d.translate(sx, sy);
  }

  drawRink(ctx2d, table, theme, mySeat, oppSeat, now);

  // Draw aim overlay beneath strikers so striker cap stays sharp
  drawAimOverlay(ctx2d, table, theme, mySeat);

  // Draw puck
  const puckView = toView(visualPuck.x, visualPuck.y, table);
  drawPuck(ctx2d, puckView, table.puckRadius, theme);

  // Draw both strikers
  const s0View = toView(visualStrikers[0].x, visualStrikers[0].y, table);
  const s1View = toView(visualStrikers[1].x, visualStrikers[1].y, table);
  const s0Active = !replay && currentState.status === 'playing' && currentState.turnSeat === 0;
  const s1Active = !replay && currentState.status === 'playing' && currentState.turnSeat === 1;
  drawStriker(ctx2d, s0View, table.strikerRadius, 0, theme, s0Active, now);
  drawStriker(ctx2d, s1View, table.strikerRadius, 1, theme, s1Active, now);

  // Draw hit sparks on top
  drawSparks(ctx2d);

  ctx2d.restore();
  rafId = requestAnimationFrame(tickFrame);
}

function eventToViewCoords(e) {
  if (!canvasEl || !currentState) return null;
  const rect = canvasEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const table = getTable(currentState);
  return {
    x: ((e.clientX - rect.left) / rect.width) * table.width,
    y: ((e.clientY - rect.top) / rect.height) * table.height,
  };
}

function onPointerDown(e) {
  if (!canAimNow() || !canvasEl) return;
  if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
  const pt = eventToViewCoords(e);
  if (!pt) return;

  e.preventDefault();
  try {
    canvasEl.setPointerCapture(e.pointerId);
  } catch (_) {}

  drag = {
    pointerId: e.pointerId,
    anchorX: pt.x,
    anchorY: pt.y,
    curX: pt.x,
    curY: pt.y,
  };
  canvasEl.classList.add('is-dragging');
}

function onPointerMove(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const pt = eventToViewCoords(e);
  if (!pt) return;
  e.preventDefault();
  drag.curX = pt.x;
  drag.curY = pt.y;
}

function releaseDrag(e, cancelled = false) {
  if (!drag || (e && e.pointerId !== drag.pointerId)) return;
  const finishedDrag = drag;
  drag = null;
  if (canvasEl) {
    canvasEl.classList.remove('is-dragging');
    try {
      if (e && canvasEl.hasPointerCapture?.(e.pointerId)) {
        canvasEl.releasePointerCapture(e.pointerId);
      }
    } catch (_) {}
  }

  if (cancelled || !canAimNow() || !currentState || !currentCtx) return;

  const table = getTable(currentState);
  const dx = finishedDrag.anchorX - finishedDrag.curX;
  const dy = finishedDrag.anchorY - finishedDrag.curY;
  const pullDist = Math.hypot(dx, dy);
  const rawSpeed = (pullDist / DRAG_FOR_MAX_POWER) * table.maxLaunchSpeed;
  if (rawSpeed < table.minLaunchSpeed || pullDist < 0.5) return;

  const speed = Math.min(table.maxLaunchSpeed, rawSpeed);
  const viewVx = (dx / pullDist) * speed;
  const viewVy = (dy / pullDist) * speed;
  const canonical = toCanonicalVec(viewVx, viewVy);

  pendingLock = true;
  pendingShotId = currentState.lastShot?.id || 0;
  if (canvasEl) canvasEl.classList.remove('is-aimable');
  currentCtx.audio?.click?.();
  currentCtx.haptics?.(12);

  Promise.resolve(
    currentCtx.sendAction('flick', {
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
    if (rootEl && currentState && currentCtx) {
      patchHud(currentState, currentCtx);
    }
  });
}

function onPointerUp(e) {
  releaseDrag(e, false);
}

function onPointerCancel(e) {
  releaseDrag(e, true);
}

function onLostPointerCapture(e) {
  releaseDrag(e, true);
}

function attachCanvasListeners() {
  if (!canvasEl) return;
  canvasEl.addEventListener('pointerdown', onPointerDown);
  canvasEl.addEventListener('pointermove', onPointerMove);
  canvasEl.addEventListener('pointerup', onPointerUp);
  canvasEl.addEventListener('pointercancel', onPointerCancel);
  canvasEl.addEventListener('lostpointercapture', onLostPointerCapture);
}

function detachCanvasListeners() {
  if (!canvasEl) return;
  canvasEl.removeEventListener('pointerdown', onPointerDown);
  canvasEl.removeEventListener('pointermove', onPointerMove);
  canvasEl.removeEventListener('pointerup', onPointerUp);
  canvasEl.removeEventListener('pointercancel', onPointerCancel);
  canvasEl.removeEventListener('lostpointercapture', onLostPointerCapture);
}

export default {
  mount(container, ctx, state) {
    clearTimers();
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    detachCanvasListeners();

    rootEl = container;
    currentCtx = ctx;
    currentState = state;
    pendingLock = false;
    pendingShotId = null;
    queuedState = null;
    replay = null;
    drag = null;
    sparks = [];
    puckTrail = [];
    wallFlashes = [];
    bumperPulses = new Map();
    shakeAmount = 0;
    lastLoopTs = 0;
    lastAnimatedShotId = state?.lastShot?.id || 0;

    syncBodiesFromState(state);

    rootEl.innerHTML = buildShell(state, ctx);
    canvasWrapEl = rootEl.querySelector('.ah-canvas-wrap');
    canvasEl = rootEl.querySelector('.ah-canvas');
    ctx2d = canvasEl ? canvasEl.getContext('2d') : null;
    attachCanvasListeners();
    resizeCanvas();

    if (typeof ResizeObserver !== 'undefined' && canvasWrapEl) {
      resizeObserver = new ResizeObserver(() => resizeCanvas());
      resizeObserver.observe(canvasWrapEl);
    }

    rafId = requestAnimationFrame(tickFrame);
  },

  update(state, event, ctx) {
    if (!state || !rootEl) return;
    const prevShotId = currentState?.lastShot?.id || 0;
    currentState = state;
    currentCtx = ctx;

    // Release pending lock once the server confirms the new shot
    if (pendingShotId !== null && (state.lastShot?.id || 0) > pendingShotId) {
      pendingLock = false;
      pendingShotId = null;
    }

    // Rematch / fresh match reset
    if (!state.lastShot && prevShotId > 0) {
      clearTimers();
      hideGoalBanner();
      replay = null;
      queuedState = null;
      drag = null;
      pendingLock = false;
      pendingShotId = null;
      sparks = [];
      puckTrail = [];
      wallFlashes = [];
      bumperPulses.clear();
      shakeAmount = 0;
      lastAnimatedShotId = 0;
      syncBodiesFromState(state);
      patchHud(state, ctx);
      return;
    }

    const incomingShotId = state.lastShot?.id || 0;
    if (incomingShotId > 0 && incomingShotId !== lastAnimatedShotId) {
      if (replay) {
        queuedState = state;
      } else {
        lastAnimatedShotId = incomingShotId;
        startReplay(state, ctx);
      }
    } else if (!replay) {
      syncBodiesFromState(state);
      patchHud(state, ctx);
    }
  },

  unmount() {
    clearTimers();
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    detachCanvasListeners();
    rootEl = null;
    canvasWrapEl = null;
    canvasEl = null;
    ctx2d = null;
    currentState = null;
    currentCtx = null;
    pendingLock = false;
    pendingShotId = null;
    queuedState = null;
    replay = null;
    drag = null;
    sparks = [];
    puckTrail = [];
    wallFlashes = [];
    bumperPulses.clear();
    shakeAmount = 0;
    lastAnimatedShotId = 0;
  },
};
