'use strict';

const TABLE_HALF_W = 2.45;
const TABLE_HALF_L = 5.4;

const CUP_HEIGHT = 0.92;
const CUP_TOP_RADIUS = 0.43;
const CUP_BOT_RADIUS = 0.30;
const BALL_RADIUS = 0.165;

const LAUNCH_POS = Object.freeze({ x: 0, y: 1.55, z: 4.55 });
const GRAVITY = -14.8;
const TABLE_RESTITUTION = 0.78;
const RIM_RESTITUTION = 0.62;
const WALL_RESTITUTION = 0.56;

const MIN_VX = -5.2;
const MAX_VX = 5.2;
const MIN_VY = 1.6;
const MAX_VY = 9.2;
const MIN_VZ = -13.5;
const MAX_VZ = -3.8;

const DT = 1 / 120;
const MAX_STEPS = 420;
const FRAME_STRIDE = 3;
const MAX_HISTORY = 30;

const VALID_CUP_COUNTS = [6, 10];

const meta = {
  id: 'cuppong',
  name: 'Cup Pong 3D',
  tagline: 'Swipe & arc shots into your partner’s cups',
  description: 'Aim in 3D, swipe forward to arc your ping-pong ball down the table, bounce off rims, and clear every cup first!',
  icon: '🥤',
  accent: 'coral',
  category: ['3D', 'Quick'],
  duration: '2–5 min',
  players: '2 Players',
  supportsUndo: false,
  supportsTimer: true,
  order: 20,
};

const defaultSettings = {
  cupCount: 6,
  bounceBonus: false,
};

const settingSchema = [
  {
    key: 'cupCount',
    label: 'Rack Size',
    options: [
      { value: 6, label: 'Quick (6 cups)' },
      { value: 10, label: 'Classic (10 cups)' },
    ],
  },
  {
    key: 'bounceBonus',
    label: 'Bounce Rule',
    options: [
      { value: false, label: 'Standard (1 cup)' },
      { value: true, label: 'Bounce = 2 cups!' },
    ],
  },
];

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function validateSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const parsedCount = Number(src.cupCount);
  const cupCount = VALID_CUP_COUNTS.includes(parsedCount) ? parsedCount : defaultSettings.cupCount;
  const bounceBonus = Boolean(src.bounceBonus);
  return { cupCount, bounceBonus };
}

function getPlayerName(players, seat) {
  if (Array.isArray(players)) {
    const found = players.find((p) => p && p.seat === seat) || players[seat];
    if (found && found.name) return found.name;
  }
  return `Player ${seat + 1}`;
}

function buildCupRack(cupCount) {
  // Triangle pointing toward the shooter (+Z). Front tip cup closest to shooter.
  const rows = cupCount === 10 ? 4 : 3;
  const spacingX = CUP_TOP_RADIUS * 2.16;
  const spacingZ = spacingX * (Math.sqrt(3) / 2);
  const tipZ = cupCount === 10 ? -2.35 : -2.75;
  const cups = [];
  let id = 0;

  for (let row = 0; row < rows; row += 1) {
    const cols = row + 1;
    const z = tipZ - row * spacingZ;
    const startX = -((cols - 1) * spacingX) / 2;
    for (let col = 0; col < cols; col += 1) {
      cups.push({
        id: id++,
        x: round3(startX + col * spacingX),
        z: round3(z),
        alive: true,
      });
    }
  }
  return cups;
}

function buildTableSpec() {
  return {
    halfW: TABLE_HALF_W,
    halfL: TABLE_HALF_L,
    cupHeight: CUP_HEIGHT,
    cupTopRadius: CUP_TOP_RADIUS,
    cupBotRadius: CUP_BOT_RADIUS,
    ballRadius: BALL_RADIUS,
    launchPos: { ...LAUNCH_POS },
    gravity: GRAVITY,
    minVx: MIN_VX,
    maxVx: MAX_VX,
    minVy: MIN_VY,
    maxVy: MAX_VY,
    minVz: MIN_VZ,
    maxVz: MAX_VZ,
  };
}

function initState({ settings, starterSeat = 0 } = {}) {
  const normalized = validateSettings(settings);
  const starter = starterSeat === 1 ? 1 : 0;

  return {
    // racks[0] belongs to Seat 0 (defended by Seat 0, targeted by Seat 1)
    // racks[1] belongs to Seat 1 (defended by Seat 1, targeted by Seat 0)
    racks: [buildCupRack(normalized.cupCount), buildCupRack(normalized.cupCount)],
    scores: [0, 0], // cups cleared by each seat
    streak: [0, 0],
    turnSeat: starter,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    shotCount: 0,
    lastShot: null,
    history: [],
    settings: normalized,
    table: buildTableSpec(),
  };
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function simulateThrow({ targetRack, vx, vy, vz }) {
  const aliveCups = (targetRack || []).filter((c) => c.alive);
  let x = LAUNCH_POS.x;
  let y = LAUNCH_POS.y;
  let z = LAUNCH_POS.z;
  let cvx = vx;
  let cvy = vy;
  let cvz = vz;

  const frames = [[round3(x), round3(y), round3(z)]];
  const impacts = [];
  let bouncedTable = false;
  let rimHits = 0;
  let hitCupId = null;
  let lastRimStep = -20;

  for (let step = 1; step <= MAX_STEPS; step += 1) {
    const prevY = y;
    cvy += GRAVITY * DT;
    x += cvx * DT;
    y += cvy * DT;
    z += cvz * DT;

    // Table surface bounce
    if (
      y <= BALL_RADIUS &&
      Math.abs(x) <= TABLE_HALF_W + BALL_RADIUS &&
      Math.abs(z) <= TABLE_HALF_L + BALL_RADIUS &&
      cvy < 0
    ) {
      y = BALL_RADIUS;
      cvy = -cvy * TABLE_RESTITUTION;
      cvx *= 0.96;
      cvz *= 0.96;
      bouncedTable = true;
      impacts.push({ frame: frames.length - 1, kind: 'table', x: round3(x), y: 0, z: round3(z) });
    }

    // Cup mouth sink & rim collisions
    for (const cup of aliveCups) {
      const dx = x - cup.x;
      const dz = z - cup.z;
      const horiz = Math.hypot(dx, dz);

      // Clean downward crossing through cup mouth -> SINK!
      if (
        prevY >= CUP_HEIGHT - 0.04 &&
        y < CUP_HEIGHT - 0.04 &&
        cvy < 0 &&
        horiz <= CUP_TOP_RADIUS - BALL_RADIUS * 0.42
      ) {
        hitCupId = cup.id;
        // Settle ball slightly inside the cup for nice splash visual
        x = cup.x + dx * 0.25;
        y = CUP_HEIGHT * 0.56;
        z = cup.z + dz * 0.25;
        frames.push([round3(x), round3(y), round3(z)]);
        impacts.push({
          frame: frames.length - 1,
          kind: 'sink',
          cupId: cup.id,
          x: round3(cup.x),
          y: round3(CUP_HEIGHT),
          z: round3(cup.z),
        });
        return {
          hitCupId,
          bouncedTable,
          rimHits,
          frames,
          impacts,
        };
      }

      // Rim torus bounce (around y = CUP_HEIGHT, ring radius = CUP_TOP_RADIUS)
      if (horiz > 0.001 && Math.abs(y - CUP_HEIGHT) < BALL_RADIUS + 0.07) {
        const rx = cup.x + (dx / horiz) * CUP_TOP_RADIUS;
        const rz = cup.z + (dz / horiz) * CUP_TOP_RADIUS;
        const tx = x - rx;
        const ty = y - CUP_HEIGHT;
        const tz = z - rz;
        const rimDist = Math.hypot(tx, ty, tz);
        const minRim = BALL_RADIUS + 0.025;
        if (rimDist < minRim && rimDist > 1e-5) {
          const nx = tx / rimDist;
          const ny = ty / rimDist;
          const nz = tz / rimDist;
          x = rx + nx * (minRim + 0.005);
          y = CUP_HEIGHT + ny * (minRim + 0.005);
          z = rz + nz * (minRim + 0.005);
          const vn = cvx * nx + cvy * ny + cvz * nz;
          if (vn < 0) {
            cvx -= (1 + RIM_RESTITUTION) * vn * nx;
            cvy -= (1 + RIM_RESTITUTION) * vn * ny;
            cvz -= (1 + RIM_RESTITUTION) * vn * nz;
            if (step - lastRimStep > 8) {
              lastRimStep = step;
              rimHits += 1;
              impacts.push({
                frame: frames.length - 1,
                kind: 'rim',
                cupId: cup.id,
                x: round3(rx),
                y: round3(CUP_HEIGHT),
                z: round3(rz),
              });
            }
          }
        }
      }

      // Outer cup wall bounce below the rim
      if (y > 0 && y < CUP_HEIGHT - 0.04) {
        const frac = y / CUP_HEIGHT;
        const cupR = CUP_BOT_RADIUS + (CUP_TOP_RADIUS - CUP_BOT_RADIUS) * frac;
        const minWall = cupR + BALL_RADIUS;
        if (horiz < minWall && horiz > cupR - BALL_RADIUS * 0.6 && horiz > 1e-4) {
          const nx = dx / horiz;
          const nz = dz / horiz;
          x = cup.x + nx * (minWall + 0.005);
          z = cup.z + nz * (minWall + 0.005);
          const vn = cvx * nx + cvz * nz;
          if (vn < 0) {
            cvx -= (1 + WALL_RESTITUTION) * vn * nx;
            cvz -= (1 + WALL_RESTITUTION) * vn * nz;
            if (step - lastRimStep > 8) {
              lastRimStep = step;
              rimHits += 1;
              impacts.push({
                frame: frames.length - 1,
                kind: 'rim',
                cupId: cup.id,
                x: round3(x),
                y: round3(y),
                z: round3(z),
              });
            }
          }
        }
      }
    }

    if (step % FRAME_STRIDE === 0) {
      frames.push([round3(x), round3(y), round3(z)]);
    }

    // Out of bounds / fell off table
    if (y < -2.2 || z < -TABLE_HALF_L - 3.2 || Math.abs(x) > TABLE_HALF_W + 3.2) {
      frames.push([round3(x), round3(y), round3(z)]);
      impacts.push({ frame: frames.length - 1, kind: 'miss', x: round3(x), y: round3(y), z: round3(z) });
      break;
    }
  }

  return {
    hitCupId,
    bouncedTable,
    rimHits,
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
  if (action !== 'throw') {
    return { error: 'Unsupported action.' };
  }

  const rawVx = Number(payload?.vx);
  const rawVy = Number(payload?.vy);
  const rawVz = Number(payload?.vz);
  if (!Number.isFinite(rawVx) || !Number.isFinite(rawVy) || !Number.isFinite(rawVz)) {
    return { error: 'Invalid throw velocity.' };
  }

  const vx = clamp(rawVx, MIN_VX, MAX_VX);
  const vy = clamp(rawVy, MIN_VY, MAX_VY);
  const vz = clamp(rawVz, MIN_VZ, MAX_VZ);

  const activeSettings = settings !== undefined && settings !== null
    ? validateSettings(settings)
    : validateSettings(state.settings);

  const opp = seat === 0 ? 1 : 0;
  const targetRack = (state.racks?.[opp] || []).map((c) => ({ ...c }));
  const sim = simulateThrow({ targetRack, vx, vy, vz });

  const sunkCupIds = [];
  if (sim.hitCupId !== null) {
    const hitCup = targetRack.find((c) => c.id === sim.hitCupId && c.alive);
    if (hitCup) {
      hitCup.alive = false;
      sunkCupIds.push(hitCup.id);

      // Optional bounce bonus: remove 1 nearest remaining cup as well!
      if (activeSettings.bounceBonus && sim.bouncedTable) {
        const remaining = targetRack
          .filter((c) => c.alive)
          .sort((a, b) => Math.hypot(a.x - hitCup.x, a.z - hitCup.z) - Math.hypot(b.x - hitCup.x, b.z - hitCup.z));
        if (remaining[0]) {
          remaining[0].alive = false;
          sunkCupIds.push(remaining[0].id);
        }
      }
    }
  }

  const nextRacks = [
    opp === 0 ? targetRack : (state.racks?.[0] || []).map((c) => ({ ...c })),
    opp === 1 ? targetRack : (state.racks?.[1] || []).map((c) => ({ ...c })),
  ];

  const totalCups = activeSettings.cupCount;
  const scores = [
    totalCups - nextRacks[1].filter((c) => c.alive).length,
    totalCups - nextRacks[0].filter((c) => c.alive).length,
  ];
  const streak = [...(state.streak || [0, 0])];
  if (sunkCupIds.length > 0) streak[seat] = (streak[seat] || 0) + 1;
  else streak[seat] = 0;

  const oppRemaining = targetRack.filter((c) => c.alive).length;
  const finished = oppRemaining === 0;
  const winnerSeat = finished ? seat : null;

  // Classic fun flow: sink a cup -> shoot again (heat up!); miss -> opponent's turn
  const keepTurn = !finished && sunkCupIds.length > 0;
  const nextTurnSeat = finished ? null : keepTurn ? seat : opp;

  const shotId = (Number.isInteger(state.shotCount) ? state.shotCount : 0) + 1;
  const lastShot = {
    id: shotId,
    seat,
    targetSeat: opp,
    vx: round3(vx),
    vy: round3(vy),
    vz: round3(vz),
    hitCupId: sim.hitCupId,
    sunkCupIds,
    bouncedTable: sim.bouncedTable,
    bounceBonusTriggered: Boolean(activeSettings.bounceBonus && sim.bouncedTable && sunkCupIds.length > 0),
    rimHits: sim.rimHits,
    keepTurn,
    frames: sim.frames,
    impacts: sim.impacts,
  };

  const history = [
    ...(Array.isArray(state.history) ? state.history : []),
    { id: shotId, seat, sunkCount: sunkCupIds.length, bounced: sim.bouncedTable },
  ].slice(-MAX_HISTORY);

  const nextState = {
    ...state,
    racks: nextRacks,
    scores,
    streak,
    turnSeat: nextTurnSeat,
    status: finished ? 'finished' : 'playing',
    winnerSeat,
    isTie: false,
    shotCount: shotId,
    lastShot,
    history,
    settings: activeSettings,
    table: buildTableSpec(),
  };

  if (finished) {
    const winnerName = getPlayerName(players, winnerSeat);
    return {
      state: nextState,
      event: { type: 'throw', seat, sunkCupIds, keepTurn: false, bounced: sim.bouncedTable },
      finished: true,
      result: {
        winnerSeat,
        isTie: false,
        summary: `${winnerName} cleared every cup in Cup Pong 3D (${scores[winnerSeat]}–${scores[opp]})!`,
      },
    };
  }

  return {
    state: nextState,
    event: { type: 'throw', seat, sunkCupIds, keepTurn, bounced: sim.bouncedTable },
    finished: false,
  };
}

function serializeForPlayer(state) {
  return state;
}

module.exports = {
  id: 'cuppong',
  meta,
  defaultSettings,
  settingSchema,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  simulateThrow,
  buildCupRack,
  LAUNCH_POS,
  GRAVITY,
  CUP_HEIGHT,
  CUP_TOP_RADIUS,
  BALL_RADIUS,
  MIN_VX,
  MAX_VX,
  MIN_VY,
  MAX_VY,
  MIN_VZ,
  MAX_VZ,
};
