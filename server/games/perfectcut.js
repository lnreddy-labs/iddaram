'use strict';

const ALL_CHALLENGES = Object.freeze([
  {
    id: 'circle',
    title: 'Perfect Circle',
    prompt: 'Draw a perfect circle in one smooth stroke!',
    icon: '⭕',
  },
  {
    id: 'slice',
    title: '50/50 Cake Slice',
    prompt: 'Slice straight through the cake for an exact 50/50 split!',
    icon: '🍰',
    targetRatio: 0.5,
  },
  {
    id: 'hold',
    title: 'Blind 4.00s Hold',
    prompt: 'Press & hold for exactly 4.00 seconds (timer hides!)',
    icon: '⏱️',
    targetMs: 4000,
  },
  {
    id: 'angle',
    title: 'Exact 90° Corner',
    prompt: 'Draw a crisp 90° L-shape corner in one stroke!',
    icon: '📐',
    targetDeg: 90,
  },
  {
    id: 'midpoint',
    title: 'Find the Midpoint',
    prompt: 'Tap the exact halfway mark on the glowing bar!',
    icon: '📍',
    targetX: 50,
  },
]);

const VALID_ROUNDS = [3, 5];
const MAX_POINTS = 180;

const meta = {
  id: 'perfectcut',
  name: 'Perfect Cut',
  tagline: 'Circle, slice, hold & midpoint duel',
  description: 'Inspired by viral precision hits! Race your partner in 1-stroke circles, 50/50 cake slices, blind stopwatch holds, 90° corners, and midpoint taps.',
  icon: '⭕',
  accent: 'teal',
  category: ['Originals', 'Quick'],
  duration: '2–3 min',
  players: '2 Players',
  supportsUndo: false,
  supportsTimer: true,
  order: 3,
};

const defaultSettings = {
  rounds: 5,
};

const settingSchema = [
  {
    key: 'rounds',
    label: 'Match Length',
    options: [
      { value: 3, label: 'Quick (3 Challenges)' },
      { value: 5, label: 'Full (5 Challenges)' },
    ],
  },
];

function validateSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const r = Number(src.rounds);
  return { rounds: VALID_ROUNDS.includes(r) ? r : defaultSettings.rounds };
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function getPlayerName(players, seat) {
  if (Array.isArray(players)) {
    const p = players.find((x) => x && x.seat === seat) || players[seat];
    if (p && p.name) return p.name;
  }
  return `Player ${seat + 1}`;
}

function sanitizePoints(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const step = Math.max(1, Math.ceil(raw.length / MAX_POINTS));
  for (let i = 0; i < raw.length && out.length < MAX_POINTS; i += step) {
    const p = raw[i];
    const x = Number(Array.isArray(p) ? p[0] : p?.x);
    const y = Number(Array.isArray(p) ? p[1] : p?.y);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      out.push([
        round1(Math.max(0, Math.min(100, x))),
        round1(Math.max(0, Math.min(100, y))),
      ]);
    }
  }
  return out;
}

function scoreCircle(pts) {
  if (pts.length < 8) return { score: 0, detail: 'Too short!' };
  let totalLen = 0;
  let sumX = 0;
  let sumY = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const segLen = Math.hypot(x1 - x0, y1 - y0);
    if (segLen <= 0) continue;
    totalLen += segLen;
    sumX += ((x0 + x1) * 0.5) * segLen;
    sumY += ((y0 + y1) * 0.5) * segLen;
  }
  if (totalLen < 20) return { score: 0, detail: 'Draw bigger!' };
  const cx = sumX / totalLen;
  const cy = sumY / totalLen;

  const radii = pts.map(([x, y]) => Math.hypot(x - cx, y - cy));
  let sumR = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const segLen = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (segLen <= 0) continue;
    sumR += ((radii[i - 1] + radii[i]) * 0.5) * segLen;
  }
  const meanR = sumR / totalLen;
  if (meanR < 6) return { score: 0, detail: 'Draw bigger!' };

  // Measure angular coverage (avoid rewarding a tiny arc)
  const bins = new Set();
  for (const [x, y] of pts) {
    const a = Math.atan2(y - cy, x - cx);
    bins.add(Math.floor(((a + Math.PI) / (Math.PI * 2)) * 16));
  }
  const coverage = Math.min(1, bins.size / 14);

  let varSum = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const segLen = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (segLen <= 0) continue;
    const midR = (radii[i - 1] + radii[i]) * 0.5;
    varSum += ((midR - meanR) ** 2) * segLen;
  }
  const stdRel = Math.sqrt(varSum / totalLen) / meanR;
  const gap = Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
  const gapPenalty = Math.min(28, (gap / meanR) * 22);

  const raw = (100 - stdRel * 185 - gapPenalty) * coverage;
  const score = round1(Math.max(0, Math.min(100, raw)));
  return { score, detail: `${score.toFixed(1)}% round` };
}

function scoreSlice(pts, targetRatio = 0.5) {
  if (pts.length < 2) return { score: 0, detail: 'Draw a cut!' };
  const [x1, y1] = pts[0];
  const [x2, y2] = pts[pts.length - 1];
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 12) return { score: 0, detail: 'Cut across the cake!' };

  // Cake centered at (50, 50) with radius 34
  const cx = 50;
  const cy = 50;
  const R = 34;
  // Signed perpendicular distance from circle center to line through (x1,y1)-(x2,y2)
  const d = Math.abs((y2 - y1) * cx - (x2 - x1) * cy + x2 * y1 - y2 * x1) / len;
  if (d >= R) return { score: 0, detail: 'Missed the cake!' };

  // Exact circular segment area fraction for offset d
  const smallArea = R * R * Math.acos(d / R) - d * Math.sqrt(R * R - d * d);
  const ratio = smallArea / (Math.PI * R * R);
  const err = Math.abs(ratio - targetRatio);
  const score = round1(Math.max(0, Math.min(100, 100 - err * 240)));
  const pctA = Math.round(ratio * 100);
  return { score, detail: `${pctA}/${100 - pctA} split` };
}

function scoreHold(elapsedMs, targetMs = 4000) {
  const val = Number(elapsedMs);
  if (!Number.isFinite(val) || val < 100) return { score: 0, detail: 'Hold longer!' };
  const clamped = Math.max(0, Math.min(15000, val));
  const diffMs = Math.abs(clamped - targetMs);
  const score = round1(Math.max(0, Math.min(100, 100 - (diffMs / 1500) * 100)));
  return { score, detail: `${(clamped / 1000).toFixed(2)}s` };
}

function scoreAngle(pts, targetDeg = 90) {
  if (pts.length < 5) return { score: 0, detail: 'Draw an L shape!' };
  // Find corner vertex farthest from line connecting start & end points
  const start = pts[0];
  const end = pts[pts.length - 1];
  const baseLen = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (baseLen < 12) return { score: 0, detail: 'Draw a bigger L!' };

  let bestIdx = Math.floor(pts.length / 2);
  let bestDist = -1;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const [x, y] = pts[i];
    const dist = Math.abs((end[1] - start[1]) * x - (end[0] - start[0]) * y + end[0] * start[1] - end[1] * start[0]) / baseLen;
    if (dist > bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  const corner = pts[bestIdx];
  const v1x = start[0] - corner[0];
  const v1y = start[1] - corner[1];
  const v2x = end[0] - corner[0];
  const v2y = end[1] - corner[1];
  const l1 = Math.hypot(v1x, v1y);
  const l2 = Math.hypot(v2x, v2y);
  if (l1 < 8 || l2 < 8) return { score: 0, detail: 'Extend both legs!' };

  const cosA = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
  const deg = (Math.acos(cosA) * 180) / Math.PI;
  const err = Math.abs(deg - targetDeg);
  const score = round1(Math.max(0, Math.min(100, 100 - err * 2.5)));
  return { score, detail: `${Math.round(deg)}°` };
}

function scoreMidpoint(tapX, targetX = 50) {
  const x = Number(tapX);
  if (!Number.isFinite(x)) return { score: 0, detail: 'Tap the bar!' };
  const clamped = Math.max(0, Math.min(100, x));
  const err = Math.abs(clamped - targetX);
  const score = round1(Math.max(0, Math.min(100, 100 - err * 3.0)));
  return { score, detail: `${round1(clamped)}% mark` };
}

function evaluateSubmission(challenge, payload = {}) {
  if (challenge.id === 'circle') {
    const points = sanitizePoints(payload.points);
    return { ...scoreCircle(points), points };
  }
  if (challenge.id === 'slice') {
    const points = sanitizePoints(payload.points);
    return { ...scoreSlice(points, challenge.targetRatio), points };
  }
  if (challenge.id === 'hold') {
    const ms = Math.max(0, Math.min(15000, Math.round(Number(payload.elapsedMs) || 0)));
    return { ...scoreHold(ms, challenge.targetMs), elapsedMs: ms };
  }
  if (challenge.id === 'angle') {
    const points = sanitizePoints(payload.points);
    return { ...scoreAngle(points, challenge.targetDeg), points };
  }
  const tapX = round1(Math.max(0, Math.min(100, Number(payload.x) || 50)));
  return { ...scoreMidpoint(tapX, challenge.targetX), x: tapX };
}

function initState({ settings } = {}) {
  const normalized = validateSettings(settings);
  const sequence = normalized.rounds === 3
    ? [ALL_CHALLENGES[0], ALL_CHALLENGES[1], ALL_CHALLENGES[4]]
    : [...ALL_CHALLENGES];

  return {
    round: 1,
    totalRounds: sequence.length,
    sequence,
    current: sequence[0],
    submissions: [null, null],
    turnSeat: null, // simultaneous!
    scores: [0, 0],
    history: [],
    lastReveal: null,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    settings: normalized,
  };
}

function handleAction({ state, seat, action, payload = {}, players } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'This match is already over.' };
  }
  if (seat !== 0 && seat !== 1) return { error: 'Invalid player.' };
  if (action !== 'submit') return { error: 'Submit your attempt!' };

  const subs = [state.submissions?.[0] ?? null, state.submissions?.[1] ?? null];
  if (subs[seat] !== null) {
    return { error: 'Already submitted for this round!' };
  }

  const evalRes = evaluateSubmission(state.current, payload);
  subs[seat] = evalRes;

  if (subs[0] === null || subs[1] === null) {
    return {
      state: { ...state, submissions: subs },
      event: { type: 'submitted', seat },
      finished: false,
    };
  }

  // Both players submitted -> reveal round!
  const s0 = round1(subs[0].score);
  const s1 = round1(subs[1].score);
  const scores = [
    round1((state.scores?.[0] || 0) + s0),
    round1((state.scores?.[1] || 0) + s1),
  ];
  const roundWinner = s0 > s1 ? 0 : s1 > s0 ? 1 : null;
  const reveal = {
    round: state.round,
    challenge: state.current,
    results: [subs[0], subs[1]],
    roundWinner,
  };
  const history = [...(state.history || []), reveal];

  if (state.round >= state.totalRounds) {
    let winnerSeat = null;
    let isTie = false;
    if (scores[0] > scores[1]) winnerSeat = 0;
    else if (scores[1] > scores[0]) winnerSeat = 1;
    else isTie = true;

    const summary = isTie
      ? `Perfect Cut ended in an exact tie (${scores[0]}–${scores[1]})!`
      : `${getPlayerName(players, winnerSeat)} had the steadiest hand (${scores[winnerSeat]} vs ${scores[1 - winnerSeat]})!`;
    return {
      state: {
        ...state,
        submissions: [null, null],
        scores,
        history,
        lastReveal: reveal,
        status: 'finished',
        winnerSeat,
        isTie,
        turnSeat: null,
      },
      event: { type: 'reveal', reveal },
      finished: true,
      result: { winnerSeat, isTie, summary },
    };
  }

  const nextIdx = state.round;
  return {
    state: {
      ...state,
      round: state.round + 1,
      current: state.sequence[nextIdx],
      submissions: [null, null],
      scores,
      history,
      lastReveal: reveal,
    },
    event: { type: 'reveal', reveal },
    finished: false,
  };
}

function serializeForPlayer(state, seat) {
  if (!state) return state;
  const opp = seat === 0 ? 1 : 0;
  const oppSubmitted = state.submissions?.[opp] !== null && state.submissions?.[opp] !== undefined;
  const maskedSubs = [
    seat === 0 ? state.submissions[0] : null,
    seat === 1 ? state.submissions[1] : null,
  ];
  return {
    ...state,
    submissions: maskedSubs,
    opponentSubmitted: oppSubmitted,
  };
}

module.exports = {
  id: 'perfectcut',
  meta,
  defaultSettings,
  settingSchema,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  scoreCircle,
  scoreSlice,
  scoreHold,
  scoreAngle,
  scoreMidpoint,
  ALL_CHALLENGES,
};
