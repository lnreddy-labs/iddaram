'use strict';

const PROMPTS = Object.freeze([
  'A Superhero',
  'Our Dream Pet',
  'A Villain at a Wedding',
  'A Dancing Robot',
  'An Astronaut Chef',
  'A Sleepy Dragon',
  'A Fancy Penguin',
  'A Time Traveler',
  'A Rockstar Cactus',
  'A Pirate Unicorn',
  'A Secret Agent Cat',
  'A Monster on Vacation',
  'A Royal Llama',
  'A Ghost Making Chai',
  'A Ninja Flamingo',
  'Our Future Mascot',
]);

const MAX_STROKES = 140;
const MAX_POINTS_PER_STROKE = 140;
const ALLOWED_COLORS = new Set(['#1F2421', '#E05A47', '#2A7B76', '#D99B26', '#7A5BA8', '#2F9E66', '#3B82F6', '#EC4899']);

const meta = {
  id: 'halfhalf',
  name: 'Half & Half',
  tagline: 'Draw half blind, then stitch the chaos!',
  description: 'You draw the top half, your partner draws the bottom half seeing only the edge lines — then lift the curtain to reveal your stitched masterpiece!',
  icon: '🎨',
  accent: 'plum',
  category: ['Originals', 'Quick'],
  duration: '2–3 min',
  players: '2 Players',
  supportsUndo: false,
  supportsTimer: false,
  order: 4,
};

const defaultSettings = {
  rounds: 2,
};

const settingSchema = [
  {
    key: 'rounds',
    label: 'Drawings',
    options: [
      { value: 1, label: '1 Masterpiece' },
      { value: 2, label: '2 Masterpieces' },
    ],
  },
];

function validateSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const r = Number(src.rounds);
  return { rounds: r === 1 || r === 2 ? r : defaultSettings.rounds };
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function sanitizeStrokes(raw, minY = 0, maxY = 100) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (let i = 0; i < raw.length && out.length < MAX_STROKES; i += 1) {
    const s = raw[i];
    if (!s || !Array.isArray(s.pts) || s.pts.length < 2) continue;
    const color = ALLOWED_COLORS.has(s.color) ? s.color : '#1F2421';
    const size = Math.max(2, Math.min(18, Number(s.size) || 5));
    const pts = [];
    const step = Math.max(1, Math.ceil(s.pts.length / MAX_POINTS_PER_STROKE));
    for (let j = 0; j < s.pts.length && pts.length < MAX_POINTS_PER_STROKE; j += step) {
      const p = s.pts[j];
      const x = Number(Array.isArray(p) ? p[0] : p?.x);
      const y = Number(Array.isArray(p) ? p[1] : p?.y);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        pts.push([
          round1(Math.max(0, Math.min(100, x))),
          round1(Math.max(minY, Math.min(maxY, y))),
        ]);
      }
    }
    if (pts.length >= 2) out.push({ color, size, pts });
  }
  return out;
}

function extractSeamStubs(topStrokes) {
  // Return tiny seam ticks strictly where the top drawing approaches y = 100 (in top-canvas coords 0..100)
  const stubs = [];
  for (const s of topStrokes || []) {
    for (let i = 0; i < s.pts.length; i += 1) {
      const [x, y] = s.pts[i];
      if (y >= 90) {
        stubs.push({ x, color: s.color, size: s.size });
      }
    }
  }
  // Thin out nearby stubs so it stays neat
  const deduped = [];
  for (const st of stubs) {
    if (deduped.length >= 16) break;
    if (!deduped.some((d) => Math.abs(d.x - st.x) < 4.5 && d.color === st.color)) {
      deduped.push(st);
    }
  }
  return deduped;
}

function pickPrompt(used, rng) {
  const avail = PROMPTS.filter((p) => !used.includes(p));
  const pool = avail.length > 0 ? avail : PROMPTS;
  return pool[Math.floor(rng() * pool.length)];
}

function initState({ settings, starterSeat = 0, rng = Math.random } = {}) {
  const normalized = validateSettings(settings);
  const starter = starterSeat === 1 ? 1 : 0;
  const prompt = pickPrompt([], rng);

  return {
    round: 1,
    totalRounds: normalized.rounds,
    prompt,
    usedPrompts: [prompt],
    phase: 'top', // 'top' | 'bottom'
    topSeat: starter,
    bottomSeat: 1 - starter,
    turnSeat: starter,
    topStrokes: [],
    bottomStrokes: [],
    seamStubs: [],
    gallery: [], // completed stitched masterpieces!
    lastReveal: null,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    settings: normalized,
  };
}

function handleAction({ state, seat, action, payload = {}, rng = Math.random } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'This session is already finished.' };
  }
  if (seat !== 0 && seat !== 1) return { error: 'Invalid player.' };
  if (action !== 'submitHalf') return { error: 'Finish drawing and tap Done!' };

  if (state.phase === 'top') {
    if (seat !== state.topSeat) return { error: 'Wait for your partner to finish the top half!' };
    const topStrokes = sanitizeStrokes(payload?.strokes, 0, 100);
    if (topStrokes.length === 0) {
      return { error: 'Draw something on the canvas first!' };
    }
    const seamStubs = extractSeamStubs(topStrokes);
    return {
      state: {
        ...state,
        phase: 'bottom',
        turnSeat: state.bottomSeat,
        topStrokes,
        seamStubs,
      },
      event: { type: 'topDone', seat },
      finished: false,
    };
  }

  // bottom phase
  if (seat !== state.bottomSeat) return { error: 'Your partner is finishing the bottom half!' };
  const bottomStrokes = sanitizeStrokes(payload?.strokes, 0, 100);
  if (bottomStrokes.length === 0) {
    return { error: 'Draw something on the bottom half first!' };
  }

  const masterpiece = {
    round: state.round,
    prompt: state.prompt,
    topSeat: state.topSeat,
    bottomSeat: state.bottomSeat,
    topStrokes: state.topStrokes,
    bottomStrokes,
  };
  const gallery = [...(state.gallery || []), masterpiece];

  if (state.round >= state.totalRounds) {
    return {
      state: {
        ...state,
        bottomStrokes,
        gallery,
        lastReveal: masterpiece,
        status: 'finished',
        winnerSeat: null,
        isTie: true,
        turnSeat: null,
      },
      event: { type: 'reveal', masterpiece },
      finished: true,
      result: {
        winnerSeat: null,
        isTie: true,
        summary: `You stitched ${gallery.length} masterpiece${gallery.length === 1 ? '' : 's'} together!`,
      },
    };
  }

  const nextTop = 1 - state.topSeat;
  const nextPrompt = pickPrompt(state.usedPrompts || [], rng);
  return {
    state: {
      ...state,
      round: state.round + 1,
      prompt: nextPrompt,
      usedPrompts: [...(state.usedPrompts || []), nextPrompt],
      phase: 'top',
      topSeat: nextTop,
      bottomSeat: 1 - nextTop,
      turnSeat: nextTop,
      topStrokes: [],
      bottomStrokes: [],
      seamStubs: [],
      gallery,
      lastReveal: masterpiece,
    },
    event: { type: 'reveal', masterpiece },
    finished: false,
  };
}

function serializeForPlayer(state, seat) {
  if (!state) return state;
  // During bottom phase, hide topStrokes from bottom drawer — show ONLY seamStubs!
  if (state.status === 'playing' && state.phase === 'bottom' && seat === state.bottomSeat) {
    return {
      ...state,
      topStrokes: [],
    };
  }
  return state;
}

module.exports = {
  id: 'halfhalf',
  meta,
  defaultSettings,
  settingSchema,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  extractSeamStubs,
  PROMPTS,
};
