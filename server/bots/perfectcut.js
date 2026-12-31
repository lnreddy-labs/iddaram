'use strict';

function makeCirclePoints(wobble, rng) {
  const pts = [];
  const steps = 36;
  const rBase = 32;
  const gap = wobble * 0.6;
  for (let i = 0; i <= steps; i += 1) {
    const t = (i / steps) * (Math.PI * 2 - gap * 0.08);
    const r = rBase + (rng() - 0.5) * wobble * 2.1;
    pts.push([
      Math.round((50 + Math.cos(t) * r) * 10) / 10,
      Math.round((50 + Math.sin(t) * r) * 10) / 10,
    ]);
  }
  return pts;
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (viewState.submissions?.[seat] !== null && viewState.submissions?.[seat] !== undefined) return null;

  const ch = viewState.current;
  if (!ch) return null;
  const wobble = difficulty === 'hard' ? 1.5 : difficulty === 'medium' ? 3.8 : 6.8;

  if (ch.id === 'circle') {
    return {
      action: 'submit',
      payload: { points: makeCirclePoints(wobble, rng) },
      delayMs: 900 + Math.floor(rng() * 500),
    };
  }
  if (ch.id === 'slice') {
    const offset = (rng() - 0.5) * (difficulty === 'hard' ? 4 : difficulty === 'medium' ? 10 : 18);
    return {
      action: 'submit',
      payload: { points: [[10, 50 + offset], [90, 50 - offset * 0.4]] },
      delayMs: 850 + Math.floor(rng() * 450),
    };
  }
  if (ch.id === 'hold') {
    const errMs = (rng() - 0.5) * (difficulty === 'hard' ? 180 : difficulty === 'medium' ? 520 : 950);
    return {
      action: 'submit',
      payload: { elapsedMs: Math.round((ch.targetMs || 4000) + errMs) },
      delayMs: 950 + Math.floor(rng() * 450),
    };
  }
  if (ch.id === 'angle') {
    const deg = 90 + (rng() - 0.5) * (difficulty === 'hard' ? 8 : difficulty === 'medium' ? 20 : 36);
    const rad = (deg * Math.PI) / 180;
    const pts = [];
    for (let i = 0; i <= 10; i += 1) pts.push([28, 22 + i * 5]);
    for (let i = 1; i <= 10; i += 1) {
      pts.push([
        Math.round((28 + Math.sin(rad) * i * 5) * 10) / 10,
        Math.round((72 + Math.cos(rad) * i * 5) * 10) / 10,
      ]);
    }
    return { action: 'submit', payload: { points: pts }, delayMs: 900 + Math.floor(rng() * 450) };
  }
  // midpoint
  const errX = (rng() - 0.5) * (difficulty === 'hard' ? 5 : difficulty === 'medium' ? 14 : 24);
  return {
    action: 'submit',
    payload: { x: Math.round((50 + errX) * 10) / 10 },
    delayMs: 800 + Math.floor(rng() * 450),
  };
}

module.exports = {
  id: 'perfectcut',
  chooseAction,
};
