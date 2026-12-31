'use strict';

function makeTopDoodle(rng) {
  const color = rng() < 0.5 ? '#E05A47' : '#7A5BA8';
  const head = [];
  for (let i = 0; i <= 20; i += 1) {
    const a = (Math.PI * 2 * i) / 20;
    head.push([Math.round((50 + Math.cos(a) * 18) * 10) / 10, Math.round((46 + Math.sin(a) * 18) * 10) / 10]);
  }
  return [
    { color, size: 6, pts: head },
    { color: '#1F2421', size: 6, pts: [[43, 42], [43, 44]] },
    { color: '#1F2421', size: 6, pts: [[57, 42], [57, 44]] },
    { color: '#1F2421', size: 5, pts: [[42, 53], [50, 58], [58, 53]] },
    // Crown / antenna flair
    { color: '#D99B26', size: 5, pts: [[38, 28], [44, 16], [50, 26], [56, 16], [62, 28]] },
    // Torso connecting smoothly to bottom seam y=98!
    { color, size: 6, pts: [[42, 64], [38, 98]] },
    { color, size: 6, pts: [[58, 64], [62, 98]] },
    { color, size: 5, pts: [[40, 74], [22, 60]] },
    { color, size: 5, pts: [[60, 74], [78, 58]] },
  ];
}

function makeBottomDoodle(seamStubs, rng) {
  const color = rng() < 0.5 ? '#2A7B76' : '#3B82F6';
  const xs = Array.isArray(seamStubs) && seamStubs.length >= 2
    ? [Math.min(...seamStubs.map((s) => s.x)), Math.max(...seamStubs.map((s) => s.x))]
    : [36, 64];
  const lx = Math.max(20, Math.min(44, xs[0]));
  const rx = Math.max(56, Math.min(80, xs[1]));
  return [
    { color, size: 6, pts: [[lx, 2], [lx - 4, 48], [lx - 8, 86]] },
    { color, size: 6, pts: [[rx, 2], [rx + 4, 48], [rx + 8, 86]] },
    { color, size: 5, pts: [[lx, 2], [rx, 2]] },
    { color, size: 5, pts: [[lx, 44], [50, 32], [rx, 44]] },
    // Funny oversized shoes
    { color: '#D99B26', size: 7, pts: [[lx - 8, 86], [lx - 22, 88], [lx - 20, 94], [lx - 4, 92]] },
    { color: '#D99B26', size: 7, pts: [[rx + 8, 86], [rx + 22, 88], [rx + 20, 94], [rx + 4, 92]] },
  ];
}

function chooseAction({ viewState, seat, rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (viewState.turnSeat !== seat) return null;

  if (viewState.phase === 'top') {
    return {
      action: 'submitHalf',
      payload: { strokes: makeTopDoodle(rng) },
      delayMs: 1100,
    };
  }
  return {
    action: 'submitHalf',
    payload: { strokes: makeBottomDoodle(viewState.seamStubs, rng) },
    delayMs: 1100,
  };
}

module.exports = {
  id: 'halfhalf',
  chooseAction,
};
