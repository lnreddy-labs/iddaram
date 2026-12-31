'use strict';

const carromGame = require('../games/carrom');

const {
  simulateShot,
  findValidStrikerX,
  getBaselineY,
  getCoinColor,
  POCKETS,
  COIN_RADIUS,
  STRIKER_RADIUS,
  BASELINE_X_MIN,
  BASELINE_X_MAX,
  MIN_LAUNCH_SPEED,
  MAX_LAUNCH_SPEED,
} = carromGame;

function makeVelocity(angle, speed) {
  const clamped = Math.max(MIN_LAUNCH_SPEED, Math.min(MAX_LAUNCH_SPEED, speed));
  return {
    vx: Math.round(Math.cos(angle) * clamped * 1000) / 1000,
    vy: Math.round(Math.sin(angle) * clamped * 1000) / 1000,
  };
}

function computeBotDelayMs(viewState, baseDelayMs) {
  const lastShot = viewState?.lastShot;
  const frameCount = Array.isArray(lastShot?.frames) ? lastShot.frames.length : 0;
  if (frameCount < 2) return baseDelayMs;
  const replayMs = Math.max(600, Math.min(2000, (frameCount - 1) * 24));
  return Math.min(4200, replayMs + 560);
}

function scoreSimulation(sim, coinsBefore, seat, queenState) {
  const myColor = getCoinColor(seat);
  const oppColor = getCoinColor(seat === 0 ? 1 : 0);
  let mine = 0;
  let opp = 0;
  let queen = false;

  for (const id of sim.pocketedIds) {
    const c = coinsBefore.find((x) => x.id === id);
    if (!c) continue;
    if (c.color === myColor) mine += 1;
    else if (c.color === oppColor) opp += 1;
    else if (c.color === 'queen') queen = true;
  }

  let score = 0;
  if (sim.strikerFoul) score -= 220;
  score += mine * 140;
  score -= opp * 65;
  if (queen) score += queenState === 'board' ? 190 : 0;
  if (queenState === `pending-${seat}` && mine > 0 && !sim.strikerFoul) {
    score += 240; // big bonus to cover the Queen!
  }
  if (sim.coinHit) score += 12;

  // Reward advancing own coins closer to any corner pocket
  for (const c of sim.coins) {
    if (!c.alive || c.color !== myColor) continue;
    const prev = coinsBefore.find((x) => x.id === c.id);
    if (!prev || !prev.alive) continue;
    const bestNow = Math.min(...POCKETS.map((p) => Math.hypot(c.x - p.x, c.y - p.y)));
    const bestPrev = Math.min(...POCKETS.map((p) => Math.hypot(prev.x - p.x, prev.y - p.y)));
    if (bestNow < bestPrev) {
      score += (bestPrev - bestNow) * 0.9;
    }
  }

  return score;
}

function buildCandidates(coins, seat, difficulty) {
  const myColor = getCoinColor(seat);
  const by = getBaselineY(seat);
  const aliveTargets = coins.filter((c) => c.alive && (c.color === myColor || c.color === 'queen'));
  const fallbackTargets = aliveTargets.length > 0 ? aliveTargets : coins.filter((c) => c.alive);

  const baselineSamples = difficulty === 'hard'
    ? [22, 30, 38, 46, 54, 62, 70, 78]
    : [25, 38, 50, 62, 75];

  const candidates = [];
  const contactDist = STRIKER_RADIUS + COIN_RADIUS;

  for (const rawX of baselineSamples) {
    const sx = findValidStrikerX(rawX, seat, coins);
    if (sx < BASELINE_X_MIN || sx > BASELINE_X_MAX) continue;

    for (const coin of fallbackTargets) {
      // Aim ghost-ball lines into each pocket (favoring the far pockets first for clean shots)
      const rankedPockets = [...POCKETS]
        .map((p) => ({ p, d: Math.hypot(coin.x - p.x, coin.y - p.y) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, difficulty === 'hard' ? 3 : 2);

      for (const { p } of rankedPockets) {
        const dxCP = p.x - coin.x;
        const dyCP = p.y - coin.y;
        const distCP = Math.hypot(dxCP, dyCP) || 1;
        const gx = coin.x - (dxCP / distCP) * contactDist;
        const gy = coin.y - (dyCP / distCP) * contactDist;

        const dirX = gx - sx;
        const dirY = gy - by;
        const distSG = Math.hypot(dirX, dirY);
        if (distSG < 1) continue;

        // Avoid extreme backward shots when striker sits past the ghost point
        const dot = (dirX * dxCP + dirY * dyCP) / (distSG * distCP);
        if (dot < 0.08) continue;

        const angle = Math.atan2(dirY, dirX);
        candidates.push({ strikerX: sx, ...makeVelocity(angle, MAX_LAUNCH_SPEED * 0.92) });
        if (difficulty === 'hard') {
          candidates.push({ strikerX: sx, ...makeVelocity(angle, MAX_LAUNCH_SPEED) });
        }
      }

      // Direct hit option (great for breaking clusters or knocking loose coins)
      const directAng = Math.atan2(coin.y - by, coin.x - sx);
      candidates.push({ strikerX: sx, ...makeVelocity(directAng, MAX_LAUNCH_SPEED * 0.8) });
    }
  }

  // Cap search size for snappy CPU
  return candidates.slice(0, difficulty === 'hard' ? 110 : 52);
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (viewState.turnSeat !== seat) return null;

  const coins = Array.isArray(viewState.coins) ? viewState.coins : [];
  const level = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'medium';
  const candidates = buildCandidates(coins, seat, level);

  if (candidates.length === 0) {
    const fallbackX = findValidStrikerX(50, seat, coins);
    const angle = seat === 0 ? -Math.PI / 2 : Math.PI / 2;
    return {
      action: 'flick',
      payload: { strikerX: fallbackX, ...makeVelocity(angle, MAX_LAUNCH_SPEED * 0.72) },
      delayMs: computeBotDelayMs(viewState, 720),
    };
  }

  const evaluated = candidates.map((cand) => {
    const sim = simulateShot({
      coins,
      seat,
      strikerX: cand.strikerX,
      vx: cand.vx,
      vy: cand.vy,
    });
    const score = scoreSimulation(sim, coins, seat, viewState.queenState || 'board');
    return { cand, sim, score };
  });

  const safePool = evaluated.filter((e) => !e.sim.strikerFoul);
  const pool = safePool.length > 0 ? safePool : evaluated;
  pool.sort((a, b) => b.score - a.score);

  let chosen;
  if (level === 'easy') {
    const slice = pool.slice(0, Math.min(8, pool.length));
    const entry = slice[Math.floor(rng() * slice.length)] || pool[0];
    // Slight friendly wobble without risking self-foul
    const speed = Math.hypot(entry.cand.vx, entry.cand.vy) * (0.76 + rng() * 0.16);
    const angle = Math.atan2(entry.cand.vy, entry.cand.vx) + (rng() - 0.5) * 0.08;
    chosen = { strikerX: entry.cand.strikerX, ...makeVelocity(angle, speed) };
  } else if (level === 'medium') {
    const slice = pool.slice(0, Math.min(4, pool.length));
    chosen = (slice[Math.floor(rng() * slice.length)] || pool[0]).cand;
  } else {
    const bestScore = pool[0].score;
    const ties = pool.filter((e) => e.score === bestScore);
    chosen = (ties[Math.floor(rng() * ties.length)] || pool[0]).cand;
  }

  const baseDelay = level === 'easy' ? 760 : level === 'medium' ? 680 : 620;
  return {
    action: 'flick',
    payload: chosen,
    delayMs: computeBotDelayMs(viewState, baseDelay),
  };
}

module.exports = {
  id: 'carrom',
  chooseAction,
};
