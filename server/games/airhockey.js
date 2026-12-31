'use strict';

const TABLE_WIDTH = 100;
const TABLE_HEIGHT = 160;
const GOAL_MIN_X = 33;
const GOAL_MAX_X = 67;
const STRIKER_RADIUS = 7.5;
const PUCK_RADIUS = 5.5;
const GOAL_POST_RADIUS = 1.2;

const STRIKER_MASS = 1.6;
const PUCK_MASS = 1.0;

const MIN_LAUNCH_SPEED = 0.4;
const MAX_LAUNCH_SPEED = 4.6;
const MAX_BODY_SPEED = 6.2;

const SIM_STEPS = 140;
const SUBSTEPS = 2;
const FRICTION_PER_STEP = 0.985;
const WALL_RESTITUTION = 0.9;
const DISC_RESTITUTION = 0.95;
const BUMPER_RESTITUTION = 1.08;
const POST_RESTITUTION = 0.88;
const STOP_SPEED_EPS = 0.03;
const FRAME_STRIDE = 2;
const MAX_HISTORY = 24;

const HOME_POSITIONS = Object.freeze({
  puck: Object.freeze({ x: 50, y: 80 }),
  strikers: Object.freeze([
    Object.freeze({ x: 50, y: 128 }),
    Object.freeze({ x: 50, y: 32 }),
  ]),
});

const PINBALL_BUMPERS = Object.freeze([
  Object.freeze({ x: 24, y: 80, r: 6 }),
  Object.freeze({ x: 76, y: 80, r: 6 }),
]);

const GOAL_POSTS = Object.freeze([
  Object.freeze({ x: GOAL_MIN_X, y: 0, r: GOAL_POST_RADIUS }),
  Object.freeze({ x: GOAL_MAX_X, y: 0, r: GOAL_POST_RADIUS }),
  Object.freeze({ x: GOAL_MIN_X, y: TABLE_HEIGHT, r: GOAL_POST_RADIUS }),
  Object.freeze({ x: GOAL_MAX_X, y: TABLE_HEIGHT, r: GOAL_POST_RADIUS }),
]);

const VALID_TARGET_GOALS = [3, 5, 7];
const VALID_TABLE_STYLES = ['classic', 'bumpers'];

const meta = {
  id: 'airhockey',
  name: 'Air Hockey',
  tagline: 'Aim, flick & bank goals off the walls',
  description: 'Drag to aim your striker, ricochet off glowing table rails, and fire the puck into your partner’s goal!',
  icon: '🏒',
  accent: 'teal',
  category: ['Quick', 'Board'],
  duration: '3–5 min',
  players: '2 Players',
  supportsUndo: false,
  supportsTimer: true,
  order: 18,
};

const defaultSettings = {
  targetGoals: 3,
  tableStyle: 'classic',
};

const settingSchema = [
  {
    key: 'targetGoals',
    label: 'Match Length',
    options: [
      { value: 3, label: 'First to 3' },
      { value: 5, label: 'First to 5' },
      { value: 7, label: 'First to 7' },
    ],
  },
  {
    key: 'tableStyle',
    label: 'Table Style',
    options: [
      { value: 'classic', label: 'Classic Open' },
      { value: 'bumpers', label: 'Pinball Bumpers' },
    ],
  },
];

function round2(n) {
  return Math.round(n * 100) / 100;
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function validateSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const parsedGoals = Number(src.targetGoals);
  const targetGoals = VALID_TARGET_GOALS.includes(parsedGoals)
    ? parsedGoals
    : defaultSettings.targetGoals;
  const tableStyle = VALID_TABLE_STYLES.includes(src.tableStyle)
    ? src.tableStyle
    : defaultSettings.tableStyle;
  return { targetGoals, tableStyle };
}

function getBumpers(tableStyle) {
  if (tableStyle === 'bumpers') {
    return PINBALL_BUMPERS.map((b) => ({ x: b.x, y: b.y, r: b.r }));
  }
  return [];
}

function getPlayerName(players, seat) {
  if (Array.isArray(players)) {
    const found = players.find((p) => p && p.seat === seat) || players[seat];
    if (found && found.name) return found.name;
  }
  return `Player ${seat + 1}`;
}

function buildTableSpec(tableStyle) {
  return {
    width: TABLE_WIDTH,
    height: TABLE_HEIGHT,
    goalMinX: GOAL_MIN_X,
    goalMaxX: GOAL_MAX_X,
    strikerRadius: STRIKER_RADIUS,
    puckRadius: PUCK_RADIUS,
    maxLaunchSpeed: MAX_LAUNCH_SPEED,
    minLaunchSpeed: MIN_LAUNCH_SPEED,
    bumpers: getBumpers(tableStyle),
  };
}

function makeResetBodies() {
  return {
    puck: { x: HOME_POSITIONS.puck.x, y: HOME_POSITIONS.puck.y },
    strikers: [
      { x: HOME_POSITIONS.strikers[0].x, y: HOME_POSITIONS.strikers[0].y },
      { x: HOME_POSITIONS.strikers[1].x, y: HOME_POSITIONS.strikers[1].y },
    ],
  };
}

function initState({ settings, starterSeat = 0 } = {}) {
  const normalized = validateSettings(settings);
  const starter = starterSeat === 1 ? 1 : 0;
  const bodies = makeResetBodies();

  return {
    puck: bodies.puck,
    strikers: bodies.strikers,
    scores: [0, 0],
    turnSeat: starter,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    shotCount: 0,
    lastShot: null,
    history: [],
    settings: normalized,
    table: buildTableSpec(normalized.tableStyle),
  };
}

function clampSpeed(body, maxSpeed) {
  const sp = Math.hypot(body.vx, body.vy);
  if (sp > maxSpeed) {
    const scale = maxSpeed / sp;
    body.vx *= scale;
    body.vy *= scale;
  }
}

function resolveCircleCircle(a, b, restitution) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const minDist = a.r + b.r;
  const distSq = dx * dx + dy * dy;
  if (distSq >= minDist * minDist) return null;

  let dist = Math.sqrt(distSq);
  let nx;
  let ny;
  if (dist < 1e-6) {
    nx = 0;
    ny = -1;
    dist = 1e-6;
  } else {
    nx = dx / dist;
    ny = dy / dist;
  }

  const invA = a.mass > 0 ? 1 / a.mass : 0;
  const invB = b.mass > 0 ? 1 / b.mass : 0;
  const invSum = invA + invB;
  if (invSum <= 0) return null;

  // Positional separation so circles never overlap or stick
  const overlap = minDist - dist + 0.01;
  a.x -= nx * overlap * (invA / invSum);
  a.y -= ny * overlap * (invA / invSum);
  b.x += nx * overlap * (invB / invSum);
  b.y += ny * overlap * (invB / invSum);

  // Relative velocity along normal
  const rvx = b.vx - a.vx;
  const rvy = b.vy - a.vy;
  const velAlongNormal = rvx * nx + rvy * ny;
  let impactSpeed = 0;

  if (velAlongNormal < 0) {
    const j = (-(1 + restitution) * velAlongNormal) / invSum;
    const impX = j * nx;
    const impY = j * ny;
    a.vx -= impX * invA;
    a.vy -= impY * invA;
    b.vx += impX * invB;
    b.vy += impY * invB;
    impactSpeed = -velAlongNormal;
    clampSpeed(a, MAX_BODY_SPEED);
    clampSpeed(b, MAX_BODY_SPEED);
  }

  return {
    x: a.x + nx * a.r,
    y: a.y + ny * a.r,
    impactSpeed,
  };
}

function resolveFixedCircle(body, cx, cy, cr, restitution) {
  const dx = body.x - cx;
  const dy = body.y - cy;
  const minDist = body.r + cr;
  const distSq = dx * dx + dy * dy;
  if (distSq >= minDist * minDist) return null;

  let dist = Math.sqrt(distSq);
  let nx;
  let ny;
  if (dist < 1e-6) {
    nx = 0;
    ny = -1;
    dist = 1e-6;
  } else {
    nx = dx / dist;
    ny = dy / dist;
  }

  // Push body cleanly outside fixed circle
  body.x = cx + nx * (minDist + 0.01);
  body.y = cy + ny * (minDist + 0.01);

  const velAlongNormal = body.vx * nx + body.vy * ny;
  let impactSpeed = 0;
  if (velAlongNormal < 0) {
    const impulse = -(1 + restitution) * velAlongNormal;
    body.vx += impulse * nx;
    body.vy += impulse * ny;
    impactSpeed = -velAlongNormal;
    clampSpeed(body, MAX_BODY_SPEED);
  }

  return {
    x: cx + nx * cr,
    y: cy + ny * cr,
    impactSpeed,
  };
}

function resolveWalls(body) {
  let hit = null;

  // Left wall
  if (body.x < body.r) {
    const spd = Math.abs(body.vx);
    body.x = body.r;
    if (body.vx < 0) body.vx = -body.vx * WALL_RESTITUTION;
    hit = { x: 0, y: body.y, impactSpeed: spd };
  }
  // Right wall
  if (body.x > TABLE_WIDTH - body.r) {
    const spd = Math.abs(body.vx);
    body.x = TABLE_WIDTH - body.r;
    if (body.vx > 0) body.vx = -body.vx * WALL_RESTITUTION;
    hit = { x: TABLE_WIDTH, y: body.y, impactSpeed: spd };
  }

  const inGoalMouthX = body.x > GOAL_MIN_X && body.x < GOAL_MAX_X;

  // Top wall
  if (body.y < body.r) {
    if (body.isPuck && inGoalMouthX) {
      // Allow puck into top goal mouth; gently bound inside goal mouth sides if past y = 0
      if (body.y < 0) {
        if (body.x < GOAL_MIN_X + body.r) {
          body.x = GOAL_MIN_X + body.r;
          if (body.vx < 0) body.vx = -body.vx * WALL_RESTITUTION;
        } else if (body.x > GOAL_MAX_X - body.r) {
          body.x = GOAL_MAX_X - body.r;
          if (body.vx > 0) body.vx = -body.vx * WALL_RESTITUTION;
        }
      }
    } else {
      const spd = Math.abs(body.vy);
      body.y = body.r;
      if (body.vy < 0) body.vy = -body.vy * WALL_RESTITUTION;
      hit = { x: body.x, y: 0, impactSpeed: spd };
    }
  }

  // Bottom wall
  if (body.y > TABLE_HEIGHT - body.r) {
    if (body.isPuck && inGoalMouthX) {
      if (body.y > TABLE_HEIGHT) {
        if (body.x < GOAL_MIN_X + body.r) {
          body.x = GOAL_MIN_X + body.r;
          if (body.vx < 0) body.vx = -body.vx * WALL_RESTITUTION;
        } else if (body.x > GOAL_MAX_X - body.r) {
          body.x = GOAL_MAX_X - body.r;
          if (body.vx > 0) body.vx = -body.vx * WALL_RESTITUTION;
        }
      }
    } else {
      const spd = Math.abs(body.vy);
      body.y = TABLE_HEIGHT - body.r;
      if (body.vy > 0) body.vy = -body.vy * WALL_RESTITUTION;
      hit = { x: body.x, y: TABLE_HEIGHT, impactSpeed: spd };
    }
  }

  return hit;
}

function clampSettledBodies(puck, s0, s1, bumpers) {
  const goalGuardMinX = GOAL_MIN_X - STRIKER_RADIUS * 0.5;
  const goalGuardMaxX = GOAL_MAX_X + STRIKER_RADIUS * 0.5;
  const strikerGoalMargin = STRIKER_RADIUS + 4;

  for (const s of [s0, s1]) {
    s.x = Math.max(STRIKER_RADIUS, Math.min(TABLE_WIDTH - STRIKER_RADIUS, s.x));
    s.y = Math.max(STRIKER_RADIUS, Math.min(TABLE_HEIGHT - STRIKER_RADIUS, s.y));
    if (s.x >= goalGuardMinX && s.x <= goalGuardMaxX) {
      if (s.y < strikerGoalMargin) s.y = strikerGoalMargin;
      if (s.y > TABLE_HEIGHT - strikerGoalMargin) s.y = TABLE_HEIGHT - strikerGoalMargin;
    }
  }

  puck.x = Math.max(PUCK_RADIUS, Math.min(TABLE_WIDTH - PUCK_RADIUS, puck.x));
  puck.y = Math.max(PUCK_RADIUS, Math.min(TABLE_HEIGHT - PUCK_RADIUS, puck.y));

  // Final overlap separation pass with post-pass bounds clamping
  for (let pass = 0; pass < 3; pass += 1) {
    for (const b of bumpers) {
      resolveFixedCircle(puck, b.x, b.y, b.r, 0);
      resolveFixedCircle(s0, b.x, b.y, b.r, 0);
      resolveFixedCircle(s1, b.x, b.y, b.r, 0);
    }
    resolveCircleCircle(s0, s1, 0);
    resolveCircleCircle(s0, puck, 0);
    resolveCircleCircle(s1, puck, 0);
    for (const s of [s0, s1]) {
      s.x = Math.max(STRIKER_RADIUS, Math.min(TABLE_WIDTH - STRIKER_RADIUS, s.x));
      s.y = Math.max(STRIKER_RADIUS, Math.min(TABLE_HEIGHT - STRIKER_RADIUS, s.y));
    }
    puck.x = Math.max(PUCK_RADIUS, Math.min(TABLE_WIDTH - PUCK_RADIUS, puck.x));
    puck.y = Math.max(PUCK_RADIUS, Math.min(TABLE_HEIGHT - PUCK_RADIUS, puck.y));
  }
}

function snapshotFrame(puck, s0, s1) {
  return {
    p: [round2(puck.x), round2(puck.y)],
    s0: [round2(s0.x), round2(s0.y)],
    s1: [round2(s1.x), round2(s1.y)],
  };
}

function simulateFlick({ puck: initPuck, strikers: initStrikers, seat, vx, vy, tableStyle }) {
  const bumpers = getBumpers(tableStyle);
  const puck = {
    x: Number(initPuck?.x ?? HOME_POSITIONS.puck.x),
    y: Number(initPuck?.y ?? HOME_POSITIONS.puck.y),
    vx: 0,
    vy: 0,
    r: PUCK_RADIUS,
    mass: PUCK_MASS,
    isPuck: true,
  };
  const s0 = {
    x: Number(initStrikers?.[0]?.x ?? HOME_POSITIONS.strikers[0].x),
    y: Number(initStrikers?.[0]?.y ?? HOME_POSITIONS.strikers[0].y),
    vx: seat === 0 ? vx : 0,
    vy: seat === 0 ? vy : 0,
    r: STRIKER_RADIUS,
    mass: STRIKER_MASS,
    isPuck: false,
  };
  const s1 = {
    x: Number(initStrikers?.[1]?.x ?? HOME_POSITIONS.strikers[1].x),
    y: Number(initStrikers?.[1]?.y ?? HOME_POSITIONS.strikers[1].y),
    vx: seat === 1 ? vx : 0,
    vy: seat === 1 ? vy : 0,
    r: STRIKER_RADIUS,
    mass: STRIKER_MASS,
    isPuck: false,
  };

  const bodies = [puck, s0, s1];
  const frames = [snapshotFrame(puck, s0, s1)];
  const impacts = [];
  const lastImpactStepByKind = { wall: -10, puck: -10, bumper: -10 };

  let goalSeat = null;
  let puckWallBounces = 0;
  let bumperHits = 0;
  let puckHit = false;

  const subDt = 1 / SUBSTEPS;

  function recordImpact(step, x, y, kind, minGap = 2) {
    if (kind !== 'goal' && step - lastImpactStepByKind[kind] < minGap) return;
    if (kind !== 'goal') lastImpactStepByKind[kind] = step;
    const frameIndex = Math.max(0, frames.length - 1);
    impacts.push({
      frame: frameIndex,
      x: round2(x),
      y: round2(y),
      kind,
    });
  }

  for (let step = 1; step <= SIM_STEPS; step += 1) {
    for (let sub = 0; sub < SUBSTEPS; sub += 1) {
      // Integrate positions
      for (const b of bodies) {
        b.x += b.vx * subDt;
        b.y += b.vy * subDt;
      }

      // Check goal immediately before wall clamping
      if (puck.y <= 0 && puck.x >= GOAL_MIN_X && puck.x <= GOAL_MAX_X) {
        goalSeat = 0;
      } else if (puck.y >= TABLE_HEIGHT && puck.x >= GOAL_MIN_X && puck.x <= GOAL_MAX_X) {
        goalSeat = 1;
      }
      if (goalSeat !== null) {
        break;
      }

      // Goal post collisions (puck & strikers)
      for (const post of GOAL_POSTS) {
        for (const body of bodies) {
          const hit = resolveFixedCircle(body, post.x, post.y, post.r, POST_RESTITUTION);
          if (hit && hit.impactSpeed > 0.15) {
            if (body.isPuck) puckWallBounces += 1;
            recordImpact(step, hit.x, hit.y, 'wall');
          }
        }
      }

      // Wall collisions
      for (const body of bodies) {
        const hit = resolveWalls(body);
        if (hit && hit.impactSpeed > 0.15) {
          if (body.isPuck) puckWallBounces += 1;
          recordImpact(step, hit.x, hit.y, 'wall');
        }
      }

      // Pinball bumpers (when enabled)
      for (const bumper of bumpers) {
        for (const body of bodies) {
          const hit = resolveFixedCircle(body, bumper.x, bumper.y, bumper.r, BUMPER_RESTITUTION);
          if (hit && hit.impactSpeed > 0.12) {
            bumperHits += 1;
            recordImpact(step, hit.x, hit.y, 'bumper');
          }
        }
      }

      // Dynamic disc-disc collisions
      const hitS0Puck = resolveCircleCircle(s0, puck, DISC_RESTITUTION);
      if (hitS0Puck && hitS0Puck.impactSpeed > 0.1) {
        puckHit = true;
        recordImpact(step, hitS0Puck.x, hitS0Puck.y, 'puck');
      }

      const hitS1Puck = resolveCircleCircle(s1, puck, DISC_RESTITUTION);
      if (hitS1Puck && hitS1Puck.impactSpeed > 0.1) {
        puckHit = true;
        recordImpact(step, hitS1Puck.x, hitS1Puck.y, 'puck');
      }

      const hitStrikers = resolveCircleCircle(s0, s1, DISC_RESTITUTION);
      if (hitStrikers && hitStrikers.impactSpeed > 0.1) {
        recordImpact(step, hitStrikers.x, hitStrikers.y, 'puck');
      }

      // Re-check goal after collision impulses
      if (puck.y <= 0 && puck.x >= GOAL_MIN_X && puck.x <= GOAL_MAX_X) {
        goalSeat = 0;
        break;
      }
      if (puck.y >= TABLE_HEIGHT && puck.x >= GOAL_MIN_X && puck.x <= GOAL_MAX_X) {
        goalSeat = 1;
        break;
      }
    }

    // Apply per-step friction
    for (const b of bodies) {
      b.vx *= FRICTION_PER_STEP;
      b.vy *= FRICTION_PER_STEP;
      if (Math.hypot(b.vx, b.vy) < 0.008) {
        b.vx = 0;
        b.vy = 0;
      }
    }

    if (goalSeat !== null) {
      frames.push(snapshotFrame(puck, s0, s1));
      const goalY = goalSeat === 0 ? 0 : TABLE_HEIGHT;
      recordImpact(step, puck.x, goalY, 'goal', 0);
      break;
    }

    const allStopped =
      step >= 10 &&
      Math.hypot(puck.vx, puck.vy) < STOP_SPEED_EPS &&
      Math.hypot(s0.vx, s0.vy) < STOP_SPEED_EPS &&
      Math.hypot(s1.vx, s1.vy) < STOP_SPEED_EPS;

    if (step % FRAME_STRIDE === 0 || step === SIM_STEPS || allStopped) {
      frames.push(snapshotFrame(puck, s0, s1));
    }

    if (allStopped) break;
  }

  if (goalSeat === null) {
    clampSettledBodies(puck, s0, s1, bumpers);
    const settled = snapshotFrame(puck, s0, s1);
    const last = frames[frames.length - 1];
    if (
      !last ||
      last.p[0] !== settled.p[0] ||
      last.p[1] !== settled.p[1] ||
      last.s0[0] !== settled.s0[0] ||
      last.s0[1] !== settled.s0[1] ||
      last.s1[0] !== settled.s1[0] ||
      last.s1[1] !== settled.s1[1]
    ) {
      frames.push(settled);
    }
  }

  return {
    goalSeat,
    puck: { x: round2(puck.x), y: round2(puck.y) },
    strikers: [
      { x: round2(s0.x), y: round2(s0.y) },
      { x: round2(s1.x), y: round2(s1.y) },
    ],
    frames,
    impacts,
    puckWallBounces,
    bumperHits,
    puckHit,
  };
}

function handleAction({ state, seat, action, payload = {}, players, settings } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'This match is already over.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player.' };
  }
  if (seat !== state.turnSeat) {
    return { error: "It's not your turn yet!" };
  }
  if (action !== 'flick') {
    return { error: 'Unsupported action.' };
  }

  const rawVx = Number(payload?.vx);
  const rawVy = Number(payload?.vy);
  if (!Number.isFinite(rawVx) || !Number.isFinite(rawVy)) {
    return { error: 'Invalid flick velocity.' };
  }

  const rawSpeed = Math.hypot(rawVx, rawVy);
  if (rawSpeed < MIN_LAUNCH_SPEED) {
    return { error: 'Flick a little stronger! Drag further to launch.' };
  }

  let vx = rawVx;
  let vy = rawVy;
  if (rawSpeed > MAX_LAUNCH_SPEED) {
    const scale = MAX_LAUNCH_SPEED / rawSpeed;
    vx *= scale;
    vy *= scale;
  }

  const activeSettings = settings !== undefined && settings !== null
    ? validateSettings(settings)
    : validateSettings(state.settings);

  const sim = simulateFlick({
    puck: state.puck,
    strikers: state.strikers,
    seat,
    vx,
    vy,
    tableStyle: activeSettings.tableStyle,
  });

  const scores = [
    Number.isInteger(state.scores?.[0]) ? state.scores[0] : 0,
    Number.isInteger(state.scores?.[1]) ? state.scores[1] : 0,
  ];
  const shotId = (Number.isInteger(state.shotCount) ? state.shotCount : 0) + 1;

  let nextPuck = sim.puck;
  let nextStrikers = sim.strikers;
  let nextTurnSeat = seat === 0 ? 1 : 0;
  let finished = false;
  let winnerSeat = null;

  if (sim.goalSeat === 0 || sim.goalSeat === 1) {
    scores[sim.goalSeat] += 1;
    if (scores[sim.goalSeat] >= activeSettings.targetGoals) {
      finished = true;
      winnerSeat = sim.goalSeat;
      nextTurnSeat = null;
    } else {
      // Reset puck and strikers to home positions; conceded player gets kickoff
      const reset = makeResetBodies();
      nextPuck = reset.puck;
      nextStrikers = reset.strikers;
      nextTurnSeat = sim.goalSeat === 0 ? 1 : 0;
    }
  }

  const lastShot = {
    id: shotId,
    seat,
    vx: round3(vx),
    vy: round3(vy),
    goalSeat: sim.goalSeat,
    ownGoal: Boolean(sim.goalSeat !== null && sim.goalSeat !== seat),
    bankCount: sim.puckWallBounces,
    bumperHits: sim.bumperHits,
    puckHit: sim.puckHit,
    frames: sim.frames,
    impacts: sim.impacts,
  };

  const historyEntry = {
    id: shotId,
    seat,
    goalSeat: sim.goalSeat,
    ownGoal: lastShot.ownGoal,
    bankCount: sim.puckWallBounces,
    bumperHits: sim.bumperHits,
  };
  const history = [...(Array.isArray(state.history) ? state.history : []), historyEntry].slice(-MAX_HISTORY);

  const nextState = {
    ...state,
    puck: nextPuck,
    strikers: nextStrikers,
    scores,
    turnSeat: nextTurnSeat,
    status: finished ? 'finished' : 'playing',
    winnerSeat,
    isTie: false,
    shotCount: shotId,
    lastShot,
    history,
    settings: activeSettings,
    table: buildTableSpec(activeSettings.tableStyle),
  };

  if (finished) {
    const winnerName = getPlayerName(players, winnerSeat);
    const loserSeat = winnerSeat === 0 ? 1 : 0;
    return {
      state: nextState,
      event: {
        type: 'flick',
        seat,
        goalSeat: sim.goalSeat,
        ownGoal: lastShot.ownGoal,
        scores,
      },
      finished: true,
      result: {
        winnerSeat,
        isTie: false,
        summary: `${winnerName} won Air Hockey ${scores[winnerSeat]}–${scores[loserSeat]}!`,
      },
    };
  }

  return {
    state: nextState,
    event: {
      type: 'flick',
      seat,
      goalSeat: sim.goalSeat,
      ownGoal: lastShot.ownGoal,
      scores,
    },
    finished: false,
  };
}

function serializeForPlayer(state) {
  return state;
}

module.exports = {
  id: 'airhockey',
  meta,
  defaultSettings,
  settingSchema,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  simulateFlick,
  TABLE_WIDTH,
  TABLE_HEIGHT,
  GOAL_MIN_X,
  GOAL_MAX_X,
  STRIKER_RADIUS,
  PUCK_RADIUS,
  MIN_LAUNCH_SPEED,
  MAX_LAUNCH_SPEED,
  HOME_POSITIONS,
  PINBALL_BUMPERS,
};
