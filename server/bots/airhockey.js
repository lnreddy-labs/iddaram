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

  // Fallback direct hits toward puck center (useful when puck is behind/beside striker)
  addAngle(directToPuck, [MAX_LAUNCH_SPEED, MAX_LAUNCH_SPEED * 0.72]);
  addAngle(directToPuck - 0.12, [MAX_LAUNCH_SPEED * 0.9]);
  addAngle(directToPuck + 0.12, [MAX_LAUNCH_SPEED * 0.9]);
  addAngle(directToPuck - 0.25, [MAX_LAUNCH_SPEED * 0.85]);
  addAngle(directToPuck + 0.25, [MAX_LAUNCH_SPEED * 0.85]);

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
  return Math.min(3400, replayMs + goalHoldMs + 280);
}

function chooseAction({ viewState, seat, settings, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (viewState.turnSeat !== seat) return null;

  const puck = viewState.puck;
  const striker = viewState.strikers?.[seat];
  if (!puck || !striker) return null;

  const tableStyle = settings?.tableStyle || viewState.settings?.tableStyle || 'classic';
  const oppGoalY = seat === 0 ? 0 : TABLE_HEIGHT;
  const ownGoalY = seat === 0 ? TABLE_HEIGHT : 0;
  const gx = goalCenterX();

  const level = difficulty === 'easy' || difficulty === 'hard' ? difficulty : 'medium';

  if (level === 'easy') {
    const baseAngle = Math.atan2(puck.y - striker.y, puck.x - striker.x);
    const noise = (rng() - 0.5) * 0.52;
    const speed = MAX_LAUNCH_SPEED * (0.55 + rng() * 0.3);
    return {
      action: 'flick',
      payload: makeVelocity(baseAngle + noise, speed),
      delayMs: computeBotDelayMs(viewState, 700),
    };
  }

  if (level === 'medium') {
    const ghostAngle = aimGhostBall(striker, puck, gx, oppGoalY);
    const noise = (rng() - 0.5) * 0.16;
    const speed = MAX_LAUNCH_SPEED * (0.82 + rng() * 0.18);
    const candidate = makeVelocity(ghostAngle + noise, speed);

    // Quick safety check to avoid obvious own-goal.
    const sim = simulateFlick({
      puck,
      strikers: viewState.strikers,
      seat,
      vx: candidate.vx,
      vy: candidate.vy,
      tableStyle,
    });
    if (sim.goalSeat === (seat === 0 ? 1 : 0) || !sim.puckHit) {
      const directAngle = Math.atan2(puck.y - striker.y, puck.x - striker.x);
      return {
        action: 'flick',
        payload: makeVelocity(directAngle, MAX_LAUNCH_SPEED * 0.85),
        delayMs: computeBotDelayMs(viewState, 650),
      };
    }

    return { action: 'flick', payload: candidate, delayMs: computeBotDelayMs(viewState, 650) };
  }

  // hard: simulate direct, corner, and bank shots using the server's exact physics.
  const candidates = buildCandidates(striker, puck, seat, oppGoalY);
  let bestScore = -Infinity;
  let bestShots = [];

  for (const cand of candidates) {
    const sim = simulateFlick({
      puck,
      strikers: viewState.strikers,
      seat,
      vx: cand.vx,
      vy: cand.vy,
      tableStyle,
    });
    const score = evaluateSim(sim, seat, oppGoalY, ownGoalY);

    if (score > bestScore) {
      bestScore = score;
      bestShots = [cand];
    } else if (score === bestScore) {
      bestShots.push(cand);
    }
  }

  const idx = Math.floor(rng() * bestShots.length);
  const chosen = bestShots[Math.max(0, Math.min(bestShots.length - 1, idx))] || candidates[0];
  return { action: 'flick', payload: chosen, delayMs: computeBotDelayMs(viewState, 600) };
}

module.exports = {
  id: 'airhockey',
  chooseAction,
};
