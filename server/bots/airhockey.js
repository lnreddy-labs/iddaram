'use strict';

const airhockeyGame = require('../games/airhockey');

const {
  simulateFlick,
  TABLE_WIDTH,
  TABLE_HEIGHT,
  GOAL_MIN_X,
  GOAL_MAX_X,
  STRIKER_RADIUS,
  PUCK_RADIUS,
  MIN_LAUNCH_SPEED,
  MAX_LAUNCH_SPEED,
} = airhockeyGame;

function goalCenterX() {
  return (GOAL_MIN_X + GOAL_MAX_X) / 2;
}

function makeVelocity(angle, speed) {
  const clamped = Math.max(MIN_LAUNCH_SPEED, Math.min(MAX_LAUNCH_SPEED, speed));
  return {
    vx: Math.round(Math.cos(angle) * clamped * 1000) / 1000,
    vy: Math.round(Math.sin(angle) * clamped * 1000) / 1000,
  };
}

function aimGhostBall(striker, puck, targetX, targetY) {
  // Vector from puck to target
  const dxPT = targetX - puck.x;
  const dyPT = targetY - puck.y;
  const distPT = Math.hypot(dxPT, dyPT) || 1;
  const ux = dxPT / distPT;
  const uy = dyPT / distPT;

  // Contact center for striker behind the puck
  const contactDist = STRIKER_RADIUS + PUCK_RADIUS;
  const ghostX = puck.x - ux * contactDist;
  const ghostY = puck.y - uy * contactDist;

  return Math.atan2(ghostY - striker.y, ghostX - striker.x);
}

function evaluateSim(sim, seat, oppGoalY, ownGoalY) {
  const opp = seat === 0 ? 1 : 0;
  if (sim.goalSeat === seat) return 10000;
  if (sim.goalSeat === opp) return -10000;

  const gx = goalCenterX();
  const oppGoalDist = Math.hypot(sim.puck.x - gx, sim.puck.y - oppGoalY);
  const ownGoalDist = Math.hypot(sim.puck.x - gx, sim.puck.y - ownGoalY);

  let score = 0;
  score += sim.puckHit ? 40 : -120;
  // Advance puck toward opponent goal and keep away from own goal
  score += (180 - oppGoalDist) * 1.4;
  score += Math.min(ownGoalDist, 100) * 0.35;

  // Reward puck sitting in the dangerous central attack corridor near opponent goal
  const distFromOwnEnd = seat === 0 ? (TABLE_HEIGHT - sim.puck.y) : sim.puck.y;
  score += distFromOwnEnd * 0.8;

  // Mild penalty if puck is parked directly in front of own goal mouth
  if (ownGoalDist < 38) {
    score -= (38 - ownGoalDist) * 2.5;
  }

  return score;
}

function buildCandidates(striker, puck, seat, oppGoalY) {
  const gx = goalCenterX();
  const directToPuck = Math.atan2(puck.y - striker.y, puck.x - striker.x);
  const ghostDirect = aimGhostBall(striker, puck, gx, oppGoalY);

  // Virtual mirrored target positions for left & right bank shots
  const ghostLeftBank = aimGhostBall(striker, puck, -gx, oppGoalY);
  const ghostRightBank = aimGhostBall(striker, puck, TABLE_WIDTH * 2 - gx, oppGoalY);

  // Slight goal-corner aims
  const ghostLeftCorner = aimGhostBall(striker, puck, GOAL_MIN_X + 4, oppGoalY);
  const ghostRightCorner = aimGhostBall(striker, puck, GOAL_MAX_X - 4, oppGoalY);

  // Safe lateral clearing targets (useful when puck is behind striker / near own goal)
  const midY = TABLE_HEIGHT * 0.5;
  const ghostLeftSide = aimGhostBall(striker, puck, 8, midY);
  const ghostRightSide = aimGhostBall(striker, puck, TABLE_WIDTH - 8, midY);

  const candidates = [];
  const addAngle = (angle, speeds) => {
    for (const speed of speeds) {
      candidates.push(makeVelocity(angle, speed));
    }
  };

  // High-precision direct / ghost shots
  addAngle(ghostDirect, [MAX_LAUNCH_SPEED, MAX_LAUNCH_SPEED * 0.82]);
  addAngle(ghostDirect - 0.06, [MAX_LAUNCH_SPEED]);
  addAngle(ghostDirect + 0.06, [MAX_LAUNCH_SPEED]);
  addAngle(ghostDirect - 0.14, [MAX_LAUNCH_SPEED * 0.92]);
  addAngle(ghostDirect + 0.14, [MAX_LAUNCH_SPEED * 0.92]);

  // Corner aims
  addAngle(ghostLeftCorner, [MAX_LAUNCH_SPEED]);
  addAngle(ghostRightCorner, [MAX_LAUNCH_SPEED]);

  // Bank shots off left and right rails
  addAngle(ghostLeftBank, [MAX_LAUNCH_SPEED, MAX_LAUNCH_SPEED * 0.85]);
  addAngle(ghostRightBank, [MAX_LAUNCH_SPEED, MAX_LAUNCH_SPEED * 0.85]);

  // Lateral clear / escape shots (prevents own-goals when puck is behind striker)
  addAngle(ghostLeftSide, [MAX_LAUNCH_SPEED * 0.88]);
  addAngle(ghostRightSide, [MAX_LAUNCH_SPEED * 0.88]);

  // Fallback direct hits toward puck center (useful when puck is behind/beside striker)
  addAngle(directToPuck, [MAX_LAUNCH_SPEED, MAX_LAUNCH_SPEED * 0.72]);
  addAngle(directToPuck - 0.14, [MAX_LAUNCH_SPEED * 0.88]);
  addAngle(directToPuck + 0.14, [MAX_LAUNCH_SPEED * 0.88]);
  addAngle(directToPuck - 0.3, [MAX_LAUNCH_SPEED * 0.82]);
  addAngle(directToPuck + 0.3, [MAX_LAUNCH_SPEED * 0.82]);

  // Defensive repositioning angles (go behind the puck without blasting own goal)
  const puckBehind = seat === 0 ? puck.y > striker.y + 4 : puck.y < striker.y - 4;
  if (puckBehind) {
    const behindY = seat === 0
      ? Math.min(TABLE_HEIGHT - STRIKER_RADIUS - 6, puck.y + STRIKER_RADIUS + PUCK_RADIUS + 4)
      : Math.max(STRIKER_RADIUS + 6, puck.y - STRIKER_RADIUS - PUCK_RADIUS - 4);
    const goLeftX = Math.max(STRIKER_RADIUS + 4, puck.x - 24);
    const goRightX = Math.min(TABLE_WIDTH - STRIKER_RADIUS - 4, puck.x + 24);
    addAngle(Math.atan2(behindY - striker.y, goLeftX - striker.x), [MAX_LAUNCH_SPEED * 0.65]);
    addAngle(Math.atan2(behindY - striker.y, goRightX - striker.x), [MAX_LAUNCH_SPEED * 0.65]);
    // Pure retreat toward own goal line beside the puck
    const retreatAngle = seat === 0 ? Math.PI / 2 : -Math.PI / 2;
    addAngle(retreatAngle - 0.45, [MAX_LAUNCH_SPEED * 0.7]);
    addAngle(retreatAngle + 0.45, [MAX_LAUNCH_SPEED * 0.7]);
  }

  // Defensive clearing angle straight toward opponent end if stuck
  const forwardAngle = seat === 0 ? -Math.PI / 2 : Math.PI / 2;
  addAngle(forwardAngle, [MAX_LAUNCH_SPEED * 0.85]);

  return candidates;
}

function computeBotDelayMs(viewState, baseDelayMs) {
  const lastShot = viewState?.lastShot;
  const frameCount = Array.isArray(lastShot?.frames) ? lastShot.frames.length : 0;
  if (frameCount < 2) return baseDelayMs;
  const replayMs = Math.max(520, Math.min(1850, (frameCount - 1) * 22));
  const goalHoldMs = lastShot.goalSeat === 0 || lastShot.goalSeat === 1 ? 620 : 0;
  // Extra breathing room so mobile clients finish replaying & showing goal banner cleanly
  return Math.min(4200, replayMs + goalHoldMs + 580);
}

function simulateCandidate(puck, strikers, seat, cand, tableStyle) {
  return simulateFlick({
    puck,
    strikers,
    seat,
    vx: cand.vx,
    vy: cand.vy,
    tableStyle,
  });
}

function chooseAction({ viewState, seat, settings, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (viewState.turnSeat !== seat) return null;

  const puck = viewState.puck;
  const striker = viewState.strikers?.[seat];
  if (!puck || !striker) return null;

  const opp = seat === 0 ? 1 : 0;
  const tableStyle = settings?.tableStyle || viewState.settings?.tableStyle || 'classic';
  const oppGoalY = seat === 0 ? 0 : TABLE_HEIGHT;
  const ownGoalY = seat === 0 ? TABLE_HEIGHT : 0;

  const level = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'medium';
  const candidates = buildCandidates(striker, puck, seat, oppGoalY);

  // Score every candidate using the exact physics engine (fast: <1ms for ~24 candidates)
  const evaluated = candidates.map((cand) => {
    const sim = simulateCandidate(puck, viewState.strikers, seat, cand, tableStyle);
    const score = evaluateSim(sim, seat, oppGoalY, ownGoalY);
    return { cand, sim, score };
  });

  const nonOwnGoals = evaluated.filter((e) => e.sim.goalSeat !== opp);
  const pool = nonOwnGoals.length > 0 ? nonOwnGoals : evaluated;

  if (level === 'easy') {
    // Easy feels friendly and beatable: zero suicidal own-goals, gentle rallies,
    // and still takes open straight goals ~35% of the time so matches finish cleanly.
    const hits = pool.filter((e) => e.sim.puckHit);
    const winning = hits.filter((e) => e.sim.goalSeat === seat);
    if (winning.length > 0 && rng() < 0.35) {
      return {
        action: 'flick',
        payload: winning[Math.floor(rng() * winning.length)].cand,
        delayMs: computeBotDelayMs(viewState, 760),
      };
    }

    const gentleCandidates = [];
    const baseAngle = Math.atan2(puck.y - striker.y, puck.x - striker.x);
    for (let i = 0; i < 6; i += 1) {
      const noise = (rng() - 0.5) * 0.44;
      const speed = MAX_LAUNCH_SPEED * (0.58 + rng() * 0.28);
      const cand = makeVelocity(baseAngle + noise, speed);
      const sim = simulateCandidate(puck, viewState.strikers, seat, cand, tableStyle);
      if (sim.goalSeat !== opp && sim.puckHit) {
        gentleCandidates.push({ cand, sim, score: evaluateSim(sim, seat, oppGoalY, ownGoalY) });
      }
    }

    let chosen;
    if (gentleCandidates.length > 0 && rng() < 0.65) {
      gentleCandidates.sort((a, b) => b.score - a.score);
      const pick = Math.floor(rng() * Math.min(3, gentleCandidates.length));
      chosen = gentleCandidates[pick].cand;
    } else if (hits.length > 0) {
      hits.sort((a, b) => b.score - a.score);
      const pick = Math.min(hits.length - 1, Math.floor(rng() * Math.min(6, hits.length)));
      chosen = hits[pick].cand;
    } else {
      pool.sort((a, b) => b.score - a.score);
      chosen = pool[0].cand;
    }
    return { action: 'flick', payload: chosen, delayMs: computeBotDelayMs(viewState, 760) };
  }

  if (level === 'medium') {
    // Medium plays solid human-like shots: zero intentional own goals,
    // occasional goal conversion (45%), and natural variance on rally shots.
    const safeSorted = [...pool].sort((a, b) => b.score - a.score);
    const winning = safeSorted.filter((e) => e.sim.goalSeat === seat);
    const nonWinning = safeSorted.filter((e) => e.sim.goalSeat !== seat && e.sim.puckHit);

    if (winning.length > 0 && rng() < 0.45) {
      const idx = Math.floor(rng() * winning.length);
      return {
        action: 'flick',
        payload: winning[idx].cand,
        delayMs: computeBotDelayMs(viewState, 680),
      };
    }

    const rallyPool = nonWinning.length > 0 ? nonWinning : safeSorted;
    const topPool = rallyPool.slice(0, Math.min(6, rallyPool.length));
    const chosenEntry = topPool[Math.floor(rng() * topPool.length)] || safeSorted[0];
    return {
      action: 'flick',
      payload: chosenEntry.cand,
      delayMs: computeBotDelayMs(viewState, 680),
    };
  }

  // hard: pick the highest-scoring safe direct, corner, bank, or defensive escape shot
  pool.sort((a, b) => b.score - a.score);
  const bestScore = pool[0].score;
  const bestShots = pool.filter((e) => e.score === bestScore);
  const idx = Math.floor(rng() * bestShots.length);
  const chosen = bestShots[Math.max(0, Math.min(bestShots.length - 1, idx))].cand;
  return { action: 'flick', payload: chosen, delayMs: computeBotDelayMs(viewState, 620) };
}

module.exports = {
  id: 'airhockey',
  chooseAction,
};
