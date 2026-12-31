'use strict';

const cuppongGame = require('../games/cuppong');

const {
  simulateThrow,
  LAUNCH_POS,
  GRAVITY,
  CUP_HEIGHT,
  MIN_VX,
  MAX_VX,
  MIN_VY,
  MAX_VY,
  MIN_VZ,
  MAX_VZ,
} = cuppongGame;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function solveArc(targetX, targetZ, flightTime) {
  const dx = targetX - LAUNCH_POS.x;
  const dz = targetZ - LAUNCH_POS.z;
  const dy = CUP_HEIGHT - LAUNCH_POS.y;
  return {
    vx: clamp(dx / flightTime, MIN_VX, MAX_VX),
    vz: clamp(dz / flightTime, MIN_VZ, MAX_VZ),
    vy: clamp((dy - 0.5 * GRAVITY * flightTime * flightTime) / flightTime, MIN_VY, MAX_VY),
  };
}

function computeBotDelayMs(viewState, baseDelayMs) {
  const frames = Array.isArray(viewState?.lastShot?.frames) ? viewState.lastShot.frames : [];
  if (frames.length < 2) return baseDelayMs;
  const replayMs = Math.max(700, Math.min(2000, frames.length * 28));
  const holdMs = viewState?.lastShot?.sunkCupIds?.length > 0 ? 700 : 280;
  return Math.min(4300, replayMs + holdMs + 480);
}

function chooseAction({ viewState, seat, settings, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (viewState.turnSeat !== seat) return null;

  const opp = seat === 0 ? 1 : 0;
  const targetRack = Array.isArray(viewState.racks?.[opp]) ? viewState.racks[opp] : [];
  const alive = targetRack.filter((c) => c.alive);
  if (alive.length === 0) return null;

  const level = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'medium';
  const target = alive[Math.floor(rng() * alive.length)];

  // Base hit-rate target per difficulty so matches feel fun and authentic
  const hitChance = level === 'easy' ? 0.34 : level === 'medium' ? 0.58 : 0.8;
  const wantHit = rng() < hitChance;

  const flightTime = level === 'hard' && (settings?.bounceBonus || viewState.settings?.bounceBonus)
    ? 0.96
    : 0.9 + (rng() - 0.5) * 0.08;

  const perfect = solveArc(target.x, target.z, flightTime);

  if (wantHit) {
    // Verify with exact physics sim (and search tiny offsets if rim clipped)
    const offsets = [
      [0, 0, 0],
      [0, 0.12, 0],
      [0, -0.1, 0],
      [0, 0.2, -0.15],
      [0, 0.08, 0.15],
    ];
    for (const [dvx, dvy, dvz] of offsets) {
      const cand = {
        vx: round3(clamp(perfect.vx + dvx, MIN_VX, MAX_VX)),
        vy: round3(clamp(perfect.vy + dvy, MIN_VY, MAX_VY)),
        vz: round3(clamp(perfect.vz + dvz, MIN_VZ, MAX_VZ)),
      };
      const sim = simulateThrow({ targetRack, vx: cand.vx, vy: cand.vy, vz: cand.vz });
      if (sim.hitCupId !== null) {
        return {
          action: 'throw',
          payload: cand,
          delayMs: computeBotDelayMs(viewState, level === 'easy' ? 820 : level === 'medium' ? 720 : 620),
        };
      }
    }
  }

  // Natural near-miss around the target cup (rattles rims / lands just beside!)
  const spreadX = level === 'easy' ? 1.05 : level === 'medium' ? 0.72 : 0.5;
  const spreadZ = level === 'easy' ? 1.15 : level === 'medium' ? 0.8 : 0.55;
  const missX = (rng() < 0.5 ? -1 : 1) * (0.48 + rng() * spreadX * 0.65);
  const missZ = (rng() < 0.5 ? -1 : 1) * (0.38 + rng() * spreadZ * 0.65);
  const missArc = solveArc(target.x + missX, target.z + missZ, flightTime);

  return {
    action: 'throw',
    payload: {
      vx: round3(missArc.vx),
      vy: round3(missArc.vy),
      vz: round3(missArc.vz),
    },
    delayMs: computeBotDelayMs(viewState, level === 'easy' ? 820 : level === 'medium' ? 720 : 620),
  };
}

module.exports = {
  id: 'cuppong',
  chooseAction,
};
