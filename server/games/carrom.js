'use strict';

const BOARD_SIZE = 100;
const POCKET_INSET = 5.4;
const POCKET_RADIUS = 5.6;
const POCKET_CAPTURE_RADIUS = 4.9;
const COIN_RADIUS = 2.6;
const STRIKER_RADIUS = 3.4;

const COIN_MASS = 1.0;
const STRIKER_MASS = 2.1;

const BASELINE_X_MIN = 20;
const BASELINE_X_MAX = 80;
const BASELINE_Y_SEAT0 = 82;
const BASELINE_Y_SEAT1 = 18;

const MIN_LAUNCH_SPEED = 0.55;
const MAX_LAUNCH_SPEED = 5.6;
const MAX_BODY_SPEED = 7.2;

const SIM_STEPS = 170;
const SUBSTEPS = 2;
const FRICTION_PER_STEP = 0.976;
const WALL_RESTITUTION = 0.82;
const DISC_RESTITUTION = 0.91;
const STOP_SPEED_EPS = 0.025;
const FRAME_STRIDE = 2;
const MAX_HISTORY = 30;

const POCKETS = Object.freeze([
  Object.freeze({ x: POCKET_INSET, y: POCKET_INSET }),
  Object.freeze({ x: BOARD_SIZE - POCKET_INSET, y: POCKET_INSET }),
  Object.freeze({ x: POCKET_INSET, y: BOARD_SIZE - POCKET_INSET }),
  Object.freeze({ x: BOARD_SIZE - POCKET_INSET, y: BOARD_SIZE - POCKET_INSET }),
]);

const VALID_MODES = ['quick', 'classic'];

const meta = {
  id: 'carrom',
  name: 'Carrom',
  tagline: 'Slide, aim, flick & pocket the Queen',
  description: 'Line up your striker on the baseline, pocket your wooden coins, cover the red Queen, and out-shoot your partner!',
  icon: '🎯',
  accent: 'gold',
  category: ['Board', 'Quick'],
  duration: '4–8 min',
  players: '2 Players',
  supportsUndo: false,
  supportsTimer: true,
  order: 19,
};

const defaultSettings = {
  mode: 'quick',
  queenCover: true,
};

const settingSchema = [
  {
    key: 'mode',
    label: 'Board Setup',
    options: [
      { value: 'quick', label: 'Quick (5 coins each)' },
      { value: 'classic', label: 'Classic (9 coins each)' },
    ],
  },
  {
    key: 'queenCover',
    label: 'Queen Rule',
    options: [
      { value: true, label: 'Cover Queen (+3)' },
      { value: false, label: 'Simple (no cover)' },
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
  const mode = VALID_MODES.includes(src.mode) ? src.mode : defaultSettings.mode;
  const queenCover = typeof src.queenCover === 'boolean' ? src.queenCover : defaultSettings.queenCover;
  return { mode, queenCover };
}

function getBaselineY(seat) {
  return seat === 0 ? BASELINE_Y_SEAT0 : BASELINE_Y_SEAT1;
}

function getCoinColor(seat) {
  return seat === 0 ? 'white' : 'black';
}

function getPlayerName(players, seat) {
  if (Array.isArray(players)) {
    const found = players.find((p) => p && p.seat === seat) || players[seat];
    if (found && found.name) return found.name;
  }
  return `Player ${seat + 1}`;
}

function buildInitialCoins(mode) {
  const cx = BOARD_SIZE / 2;
  const cy = BOARD_SIZE / 2;
  const coins = [];
  const gap = COIN_RADIUS * 2 + 0.35;

  // Queen at the exact center
  coins.push({ id: 'q', color: 'queen', x: cx, y: cy, alive: true });

  if (mode === 'quick') {
    // 5 white + 5 black arranged symmetrically in a tight petal ring + 4 outer tips
    for (let i = 0; i < 6; i += 1) {
      const ang = (Math.PI * 2 * i) / 6 - Math.PI / 2;
      coins.push({
        id: `c${coins.length}`,
        color: i % 2 === 0 ? 'white' : 'black',
        x: round2(cx + Math.cos(ang) * gap),
        y: round2(cy + Math.sin(ang) * gap),
        alive: true,
      });
    }
    const outerR = gap * 1.9;
    const outerAngles = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
    const outerColors = ['black', 'white', 'white', 'black'];
    for (let i = 0; i < outerAngles.length; i += 1) {
      coins.push({
        id: `c${coins.length}`,
        color: outerColors[i],
        x: round2(cx + Math.cos(outerAngles[i]) * outerR),
        y: round2(cy + Math.sin(outerAngles[i]) * outerR),
        alive: true,
      });
    }
    return coins;
  }

  // Classic 9 white + 9 black hexagonal arrangement
  const innerAngles = [];
  for (let i = 0; i < 6; i += 1) {
    innerAngles.push((Math.PI * 2 * i) / 6 - Math.PI / 2);
  }
  for (let i = 0; i < 6; i += 1) {
    const ang = innerAngles[i];
    coins.push({
      id: `c${coins.length}`,
      color: i % 2 === 0 ? 'white' : 'black',
      x: round2(cx + Math.cos(ang) * gap),
      y: round2(cy + Math.sin(ang) * gap),
      alive: true,
    });
  }
  // Outer ring of 12 alternating white & black coins
  const outerR1 = gap * 2;
  const outerR2 = gap * Math.sqrt(3);
  for (let i = 0; i < 12; i += 1) {
    const ang = (Math.PI * 2 * i) / 12 - Math.PI / 2;
    const r = i % 2 === 0 ? outerR1 : outerR2;
    coins.push({
      id: `c${coins.length}`,
      color: i % 2 === 0 ? 'black' : 'white',
      x: round2(cx + Math.cos(ang) * r),
      y: round2(cy + Math.sin(ang) * r),
      alive: true,
    });
  }
  return coins;
}

function buildBoardSpec() {
  return {
    size: BOARD_SIZE,
    pocketInset: POCKET_INSET,
    pocketRadius: POCKET_RADIUS,
    coinRadius: COIN_RADIUS,
    strikerRadius: STRIKER_RADIUS,
    baselineXMin: BASELINE_X_MIN,
    baselineXMax: BASELINE_X_MAX,
    baselineY0: BASELINE_Y_SEAT0,
    baselineY1: BASELINE_Y_SEAT1,
    minLaunchSpeed: MIN_LAUNCH_SPEED,
    maxLaunchSpeed: MAX_LAUNCH_SPEED,
    pockets: POCKETS.map((p) => ({ x: p.x, y: p.y })),
  };
}

function countRemaining(coins, color) {
  let n = 0;
  for (const c of coins) {
    if (c.alive && c.color === color) n += 1;
  }
  return n;
}

function findValidStrikerX(desiredX, seat, coins) {
  const by = getBaselineY(seat);
  const clamped = Math.max(BASELINE_X_MIN, Math.min(BASELINE_X_MAX, Number(desiredX)));
  const safeMinDist = STRIKER_RADIUS + COIN_RADIUS + 0.15;

  const isClear = (x) =>
    coins.every((c) => !c.alive || Math.hypot(c.x - x, c.y - by) >= safeMinDist);

  if (isClear(clamped)) return round2(clamped);

  // Search outward for nearest valid spot on baseline
  for (let delta = 0.5; delta <= BASELINE_X_MAX - BASELINE_X_MIN; delta += 0.5) {
    const left = clamped - delta;
    if (left >= BASELINE_X_MIN && isClear(left)) return round2(left);
    const right = clamped + delta;
    if (right <= BASELINE_X_MAX && isClear(right)) return round2(right);
  }
  return round2(clamped);
}

function findFreeCenterSpot(coins) {
  const cx = BOARD_SIZE / 2;
  const cy = BOARD_SIZE / 2;
  const minDist = COIN_RADIUS * 2 + 0.25;
  const isFree = (x, y) => {
    if (x < COIN_RADIUS + 4 || x > BOARD_SIZE - COIN_RADIUS - 4) return false;
    if (y < COIN_RADIUS + 4 || y > BOARD_SIZE - COIN_RADIUS - 4) return false;
    return coins.every((c) => !c.alive || Math.hypot(c.x - x, c.y - y) >= minDist);
  };
  if (isFree(cx, cy)) return { x: cx, y: cy };
  for (let ring = 1; ring <= 10; ring += 1) {
    const r = ring * (COIN_RADIUS * 1.45);
    const steps = 8 + ring * 4;
    for (let i = 0; i < steps; i += 1) {
      const ang = (Math.PI * 2 * i) / steps;
      const x = round2(cx + Math.cos(ang) * r);
      const y = round2(cy + Math.sin(ang) * r);
      if (isFree(x, y)) return { x, y };
    }
  }
  return { x: cx, y: cy };
}

function initState({ settings, starterSeat = 0 } = {}) {
  const normalized = validateSettings(settings);
  const starter = starterSeat === 1 ? 1 : 0;
  const coins = buildInitialCoins(normalized.mode);

  return {
    coins,
    totalPerPlayer: normalized.mode === 'classic' ? 9 : 5,
    pocketed: [0, 0],
    scores: [0, 0],
    queenState: 'board', // 'board' | 'pending-0' | 'pending-1' | 'covered-0' | 'covered-1'
    queenOwner: null,
    strikerX: [50, 50],
    turnSeat: starter,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    shotCount: 0,
    lastShot: null,
    history: [],
    settings: normalized,
    board: buildBoardSpec(),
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

  const invA = 1 / a.mass;
  const invB = 1 / b.mass;
  const invSum = invA + invB;

  const overlap = minDist - dist + 0.01;
  a.x -= nx * overlap * (invA / invSum);
  a.y -= ny * overlap * (invA / invSum);
  b.x += nx * overlap * (invB / invSum);
  b.y += ny * overlap * (invB / invSum);

  const rvx = b.vx - a.vx;
  const rvy = b.vy - a.vy;
  const velAlongNormal = rvx * nx + rvy * ny;
  let impactSpeed = 0;

  if (velAlongNormal < 0) {
    const j = (-(1 + restitution) * velAlongNormal) / invSum;
    a.vx -= j * nx * invA;
    a.vy -= j * ny * invA;
    b.vx += j * nx * invB;
    b.vy += j * ny * invB;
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

function resolveWalls(body) {
  let hit = null;
  if (body.x < body.r) {
    const spd = Math.abs(body.vx);
    body.x = body.r;
    if (body.vx < 0) body.vx = -body.vx * WALL_RESTITUTION;
    hit = { x: 0, y: body.y, impactSpeed: spd };
  }
  if (body.x > BOARD_SIZE - body.r) {
    const spd = Math.abs(body.vx);
    body.x = BOARD_SIZE - body.r;
    if (body.vx > 0) body.vx = -body.vx * WALL_RESTITUTION;
    hit = { x: BOARD_SIZE, y: body.y, impactSpeed: spd };
  }
  if (body.y < body.r) {
    const spd = Math.abs(body.vy);
    body.y = body.r;
    if (body.vy < 0) body.vy = -body.vy * WALL_RESTITUTION;
    hit = { x: body.x, y: 0, impactSpeed: spd };
  }
  if (body.y > BOARD_SIZE - body.r) {
    const spd = Math.abs(body.vy);
    body.y = BOARD_SIZE - body.r;
    if (body.vy > 0) body.vy = -body.vy * WALL_RESTITUTION;
    hit = { x: body.x, y: BOARD_SIZE, impactSpeed: spd };
  }
  return hit;
}

function checkPocket(body) {
  for (let i = 0; i < POCKETS.length; i += 1) {
    const p = POCKETS[i];
    if (Math.hypot(body.x - p.x, body.y - p.y) <= POCKET_CAPTURE_RADIUS) {
      return i;
    }
  }
  return -1;
}

function snapshotFrame(coins, striker) {
  // Compact tuple map: c = [[id, x, y, aliveFlag], ...], s = [x, y, aliveFlag]
  return {
    c: coins.map((c) => [c.id, round2(c.x), round2(c.y), c.alive ? 1 : 0]),
    s: [round2(striker.x), round2(striker.y), striker.alive ? 1 : 0],
  };
}

function simulateShot({ coins: initCoins, seat, strikerX, vx, vy }) {
  const by = getBaselineY(seat);
  const startX = findValidStrikerX(strikerX, seat, initCoins);

  const coins = initCoins.map((c) => ({
    id: c.id,
    color: c.color,
    x: Number(c.x),
    y: Number(c.y),
    vx: 0,
    vy: 0,
    r: COIN_RADIUS,
    mass: COIN_MASS,
    alive: Boolean(c.alive),
    isStriker: false,
  }));

  const striker = {
    id: 'striker',
    color: 'striker',
    x: startX,
    y: by,
    vx,
    vy,
    r: STRIKER_RADIUS,
    mass: STRIKER_MASS,
    alive: true,
    isStriker: true,
  };

  const frames = [snapshotFrame(coins, striker)];
  const impacts = [];
  const lastStepByKind = { wall: -10, coin: -10, striker: -10 };
  const pocketedIds = [];
  let strikerFoul = false;
  let coinHit = false;
  const subDt = 1 / SUBSTEPS;

  function recordImpact(step, x, y, kind, minGap = 2) {
    if (kind !== 'pocket' && kind !== 'foul' && step - lastStepByKind[kind] < minGap) return;
    if (kind !== 'pocket' && kind !== 'foul') lastStepByKind[kind] = step;
    impacts.push({
      frame: Math.max(0, frames.length - 1),
      x: round2(x),
      y: round2(y),
      kind,
    });
  }

  for (let step = 1; step <= SIM_STEPS; step += 1) {
    for (let sub = 0; sub < SUBSTEPS; sub += 1) {
      // Integrate alive bodies
      if (striker.alive) {
        striker.x += striker.vx * subDt;
        striker.y += striker.vy * subDt;
      }
      for (const c of coins) {
        if (!c.alive) continue;
        c.x += c.vx * subDt;
        c.y += c.vy * subDt;
      }

      // Check pockets before wall bouncing so corner shots sink cleanly!
      if (striker.alive) {
        const pi = checkPocket(striker);
        if (pi >= 0) {
          striker.alive = false;
          striker.vx = 0;
          striker.vy = 0;
          strikerFoul = true;
          recordImpact(step, POCKETS[pi].x, POCKETS[pi].y, 'foul', 0);
        }
      }
      for (const c of coins) {
        if (!c.alive) continue;
        const pi = checkPocket(c);
        if (pi >= 0) {
          c.alive = false;
          c.vx = 0;
          c.vy = 0;
          pocketedIds.push(c.id);
          recordImpact(step, POCKETS[pi].x, POCKETS[pi].y, 'pocket', 0);
        }
      }

      // Walls
      if (striker.alive) {
        const hit = resolveWalls(striker);
        if (hit && hit.impactSpeed > 0.16) recordImpact(step, hit.x, hit.y, 'wall');
      }
      for (const c of coins) {
        if (!c.alive) continue;
        const hit = resolveWalls(c);
        if (hit && hit.impactSpeed > 0.16) recordImpact(step, hit.x, hit.y, 'wall');
      }

      // Striker vs Coins
      if (striker.alive) {
        for (const c of coins) {
          if (!c.alive) continue;
          const hit = resolveCircleCircle(striker, c, DISC_RESTITUTION);
          if (hit && hit.impactSpeed > 0.08) {
            coinHit = true;
            recordImpact(step, hit.x, hit.y, 'striker');
          }
        }
      }

      // Coin vs Coin
      for (let i = 0; i < coins.length; i += 1) {
        const a = coins[i];
        if (!a.alive) continue;
        for (let j = i + 1; j < coins.length; j += 1) {
          const b = coins[j];
          if (!b.alive) continue;
          const hit = resolveCircleCircle(a, b, DISC_RESTITUTION);
          if (hit && hit.impactSpeed > 0.08) {
            recordImpact(step, hit.x, hit.y, 'coin');
          }
        }
      }
    }

    // Apply carrom powder friction
    if (striker.alive) {
      striker.vx *= FRICTION_PER_STEP;
      striker.vy *= FRICTION_PER_STEP;
      if (Math.hypot(striker.vx, striker.vy) < 0.01) {
        striker.vx = 0;
        striker.vy = 0;
      }
    }
    let anyMoving = striker.alive && Math.hypot(striker.vx, striker.vy) >= STOP_SPEED_EPS;
    for (const c of coins) {
      if (!c.alive) continue;
      c.vx *= FRICTION_PER_STEP;
      c.vy *= FRICTION_PER_STEP;
      if (Math.hypot(c.vx, c.vy) < 0.01) {
        c.vx = 0;
        c.vy = 0;
      } else if (Math.hypot(c.vx, c.vy) >= STOP_SPEED_EPS) {
        anyMoving = true;
      }
    }

    const allStopped = step >= 8 && !anyMoving;
    if (step % FRAME_STRIDE === 0 || step === SIM_STEPS || allStopped) {
      frames.push(snapshotFrame(coins, striker));
    }
    if (allStopped) break;
  }

  // Final overlap cleanup
  for (let pass = 0; pass < 3; pass += 1) {
    for (let i = 0; i < coins.length; i += 1) {
      const a = coins[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < coins.length; j += 1) {
        const b = coins[j];
        if (!b.alive) continue;
        resolveCircleCircle(a, b, 0);
      }
      a.x = Math.max(COIN_RADIUS, Math.min(BOARD_SIZE - COIN_RADIUS, a.x));
      a.y = Math.max(COIN_RADIUS, Math.min(BOARD_SIZE - COIN_RADIUS, a.y));
    }
  }

  return {
    coins: coins.map((c) => ({
      id: c.id,
      color: c.color,
      x: round2(c.x),
      y: round2(c.y),
      alive: c.alive,
    })),
    strikerStartX: startX,
    strikerEnd: { x: round2(striker.x), y: round2(striker.y), alive: striker.alive },
    pocketedIds,
    strikerFoul,
    coinHit,
    frames,
    impacts,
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

  const rawX = Number(payload?.strikerX ?? state.strikerX?.[seat] ?? 50);
  const rawVx = Number(payload?.vx);
  const rawVy = Number(payload?.vy);
  if (!Number.isFinite(rawX) || !Number.isFinite(rawVx) || !Number.isFinite(rawVy)) {
    return { error: 'Invalid flick parameters.' };
  }

  const rawSpeed = Math.hypot(rawVx, rawVy);
  if (rawSpeed < MIN_LAUNCH_SPEED) {
    return { error: 'Pull back a little more to flick!' };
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

  const sim = simulateShot({
    coins: state.coins,
    seat,
    strikerX: rawX,
    vx,
    vy,
  });

  const nextCoins = sim.coins.map((c) => ({ ...c }));
  const myColor = getCoinColor(seat);
  const opp = seat === 0 ? 1 : 0;
  const oppColor = getCoinColor(opp);

  const pocketedMine = [];
  const pocketedOpp = [];
  let pocketedQueen = false;

  for (const id of sim.pocketedIds) {
    const c = state.coins.find((coin) => coin.id === id);
    if (!c) continue;
    if (c.color === myColor) pocketedMine.push(id);
    else if (c.color === oppColor) pocketedOpp.push(id);
    else if (c.color === 'queen') pocketedQueen = true;
  }

  let queenState = state.queenState || 'board';
  let queenOwner = state.queenOwner ?? null;
  let queenReturned = false;
  let queenCoveredNow = false;
  let foulPenaltyReturned = false;

  const returnCoinToCenter = (targetColor) => {
    const candidate = nextCoins.find((c) => !c.alive && c.color === targetColor);
    if (!candidate) return false;
    const spot = findFreeCenterSpot(nextCoins);
    candidate.alive = true;
    candidate.x = spot.x;
    candidate.y = spot.y;
    return true;
  };

  // Resolve foul penalty first: if player pocketed striker and has at least one pocketed coin, return one!
  if (sim.strikerFoul) {
    returnCoinToCenter(myColor);
    if (pocketedMine.length > 0 || state.pocketed[seat] > 0) {
      foulPenaltyReturned = true;
    }
    if (pocketedQueen || queenState === `pending-${seat}`) {
      const q = nextCoins.find((c) => c.color === 'queen');
      if (q) {
        const spot = findFreeCenterSpot(nextCoins);
        q.alive = true;
        q.x = spot.x;
        q.y = spot.y;
      }
      queenState = 'board';
      queenOwner = null;
      queenReturned = true;
    }
  } else {
    // Resolve Queen rules cleanly
    if (pocketedQueen) {
      if (!activeSettings.queenCover || pocketedMine.length > 0) {
        queenState = `covered-${seat}`;
        queenOwner = seat;
        queenCoveredNow = true;
      } else {
        queenState = `pending-${seat}`;
      }
    } else if (queenState === `pending-${seat}`) {
      if (pocketedMine.length > 0) {
        queenState = `covered-${seat}`;
        queenOwner = seat;
        queenCoveredNow = true;
      } else {
        // Failed to cover Queen on follow-up shot -> return Queen to center
        const q = nextCoins.find((c) => c.color === 'queen');
        if (q) {
          const spot = findFreeCenterSpot(nextCoins);
          q.alive = true;
          q.x = spot.x;
          q.y = spot.y;
        }
        queenState = 'board';
        queenOwner = null;
        queenReturned = true;
      }
    }
  }

  const totalPerPlayer = state.totalPerPlayer || (activeSettings.mode === 'classic' ? 9 : 5);
  const rem0 = countRemaining(nextCoins, 'white');
  const rem1 = countRemaining(nextCoins, 'black');
  const pocketed = [totalPerPlayer - rem0, totalPerPlayer - rem1];
  const scores = [
    pocketed[0] + (queenOwner === 0 ? 3 : 0),
    pocketed[1] + (queenOwner === 1 ? 3 : 0),
  ];

  // Determine extra turn vs turn swap
  const keepTurn = !sim.strikerFoul && (pocketedMine.length > 0 || pocketedQueen);
  let nextTurnSeat = keepTurn ? seat : opp;

  // Check victory
  let finished = false;
  let winnerSeat = null;
  let isTie = false;

  if (rem0 === 0 || rem1 === 0) {
    finished = true;
    nextTurnSeat = null;
    if (rem0 === 0 && rem1 === 0) {
      if (scores[0] > scores[1]) winnerSeat = 0;
      else if (scores[1] > scores[0]) winnerSeat = 1;
      else isTie = true;
    } else if (rem0 === 0) {
      winnerSeat = 0;
    } else {
      winnerSeat = 1;
    }
  }

  const shotId = (Number.isInteger(state.shotCount) ? state.shotCount : 0) + 1;
  const nextStrikerX = [
    seat === 0 ? sim.strikerStartX : (state.strikerX?.[0] ?? 50),
    seat === 1 ? sim.strikerStartX : (state.strikerX?.[1] ?? 50),
  ];

  const lastShot = {
    id: shotId,
    seat,
    strikerX: sim.strikerStartX,
    vx: round3(vx),
    vy: round3(vy),
    pocketedIds: sim.pocketedIds,
    pocketedMineCount: pocketedMine.length,
    pocketedOppCount: pocketedOpp.length,
    pocketedQueen,
    queenCoveredNow,
    queenReturned,
    strikerFoul: sim.strikerFoul,
    foulPenaltyReturned,
    keepTurn: keepTurn && !finished,
    frames: sim.frames,
    impacts: sim.impacts,
  };

  const history = [
    ...(Array.isArray(state.history) ? state.history : []),
    {
      id: shotId,
      seat,
      pocketedMineCount: pocketedMine.length,
      pocketedQueen,
      strikerFoul: sim.strikerFoul,
    },
  ].slice(-MAX_HISTORY);

  const nextState = {
    ...state,
    coins: nextCoins,
    pocketed,
    scores,
    queenState,
    queenOwner,
    strikerX: nextStrikerX,
    turnSeat: nextTurnSeat,
    status: finished ? 'finished' : 'playing',
    winnerSeat,
    isTie,
    shotCount: shotId,
    lastShot,
    history,
    settings: activeSettings,
    board: buildBoardSpec(),
  };

  if (finished) {
    const summary = isTie
      ? `Carrom ended in a tie (${scores[0]}–${scores[1]})!`
      : `${getPlayerName(players, winnerSeat)} won Carrom ${scores[winnerSeat]}–${scores[winnerSeat === 0 ? 1 : 0]}!`;
    return {
      state: nextState,
      event: { type: 'flick', seat, pocketedIds: sim.pocketedIds, strikerFoul: sim.strikerFoul, keepTurn: false },
      finished: true,
      result: { winnerSeat, isTie, summary },
    };
  }

  return {
    state: nextState,
    event: {
      type: 'flick',
      seat,
      pocketedIds: sim.pocketedIds,
      strikerFoul: sim.strikerFoul,
      keepTurn: keepTurn && !finished,
    },
    finished: false,
  };
}

function serializeForPlayer(state) {
  return state;
}

module.exports = {
  id: 'carrom',
  meta,
  defaultSettings,
  settingSchema,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  simulateShot,
  findValidStrikerX,
  getBaselineY,
  getCoinColor,
  BOARD_SIZE,
  POCKETS,
  POCKET_RADIUS,
  COIN_RADIUS,
  STRIKER_RADIUS,
  BASELINE_X_MIN,
  BASELINE_X_MAX,
  BASELINE_Y_SEAT0,
  BASELINE_Y_SEAT1,
  MIN_LAUNCH_SPEED,
  MAX_LAUNCH_SPEED,
};
