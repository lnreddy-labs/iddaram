'use strict';

const PACKS = Object.freeze({
  food: {
    label: 'Street Food',
    icon: '🍜',
    items: [
      'Pani Puri', 'Hot Biryani', 'Butter Dosa', 'Momos', 'Samosa',
      'Vada Pav', 'Pizza', 'Chole Bhature', 'Ice Cream', 'Maggi at 2 AM',
      'Shawarma', 'Gulab Jamun', 'Masala Chai', 'French Fries', 'Puff Pastry',
    ],
  },
  dates: {
    label: 'Date Night',
    icon: '✨',
    items: [
      'Rooftop Dinner', 'Late-Night Drive', 'Movie & Popcorn', 'Beach Sunset', 'Street Food Walk',
      'Cooking Together', 'Board Game Night', 'Coffee & Books', 'Rainy Balcony Chai', 'Stargazing',
      'Amusement Park', 'Art Gallery', 'Live Concert', 'Picnic in the Park', 'Bowling & Arcade',
    ],
  },
  superpowers: {
    label: 'Superpowers',
    icon: '⚡',
    items: [
      'Teleportation', 'Read Minds', 'Stop Time', 'Fly Anywhere', 'Invisibility',
      'Infinite Money', 'Never Need Sleep', 'Speak All Languages', 'Time Travel', 'Heal Anything',
      'Talk to Animals', 'Super Speed', 'Perfect Memory', 'Control Weather', 'Pause Aging',
    ],
  },
  weekend: {
    label: 'Weekend Vibes',
    icon: '☀️',
    items: [
      'Sleep Till Noon', 'Road Trip', 'Binge a Whole Show', 'House Party', 'Solo Café Date',
      'Gym & Smoothie', 'Shopping Spree', 'Visit Family', 'Video Game Marathon', 'Try a New Restaurant',
      'Clean & Reset Room', 'Long Afternoon Nap', 'Cricket / Sports', 'Watch a Thriller', 'Bake Something',
    ],
  },
  icks: {
    label: 'Biggest Annoyances',
    icon: '😤',
    items: [
      'Replying "K."', 'Spoiling a Movie', 'Chewing Loudly', 'Slow Wi-Fi', 'Being 45 Min Late',
      'Cold Food Delivery', 'Phone at 2% Battery', 'Unmuted Speaker in Public', 'Left on Read', 'Traffic Jam',
      'Forgot Your Charger', 'Mosquito at 3 AM', 'Wet Socks', 'Alarm Didn’t Ring', 'Accidental Like',
    ],
  },
});

const PACK_KEYS = Object.keys(PACKS);
const VALID_PACKS = ['random', ...PACK_KEYS];

const meta = {
  id: 'blindrank',
  name: 'Blind Rank 1–5',
  tagline: 'Lock #1 to #5 blind — then compare!',
  description: 'The viral Reels & TikTok challenge! Five items drop one by one — lock each into rank 1–5 without knowing what comes next, then reveal your Taste Match %!',
  icon: '📊',
  accent: 'coral',
  category: ['Originals', 'Quick'],
  duration: '1–2 min',
  players: '2 Players',
  supportsUndo: false,
  supportsTimer: true,
  order: 2,
};

const defaultSettings = {
  pack: 'random',
};

const settingSchema = [
  {
    key: 'pack',
    label: 'Category',
    options: [
      { value: 'random', label: 'Surprise Me' },
      { value: 'food', label: 'Street Food' },
      { value: 'dates', label: 'Date Night' },
      { value: 'superpowers', label: 'Superpowers' },
      { value: 'weekend', label: 'Weekend Vibes' },
      { value: 'icks', label: 'Annoyances' },
    ],
  },
];

function validateSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const pack = VALID_PACKS.includes(src.pack) ? src.pack : defaultSettings.pack;
  return { pack };
}

function shuffleCopy(arr, rng) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function computeMatchStats(items, ranks0, ranks1) {
  // Max possible L1 distance for permutations of length 5 is 12 (|1-5|+|2-4|+|3-3|+|4-2|+|5-1|)
  let totalDiff = 0;
  let exactMatches = 0;
  let biggest = null;

  for (let idx = 0; idx < items.length; idx += 1) {
    const r0 = ranks0.indexOf(idx);
    const r1 = ranks1.indexOf(idx);
    const diff = Math.abs(r0 - r1);
    totalDiff += diff;
    if (diff === 0) exactMatches += 1;
    if (!biggest || diff > biggest.diff) {
      biggest = { item: items[idx], r0: r0 + 1, r1: r1 + 1, diff };
    }
  }
  const matchPct = Math.max(0, Math.round((1 - totalDiff / 12) * 100));
  return { matchPct, exactMatches, totalDiff, biggest };
}

function initState({ settings, rng = Math.random } = {}) {
  const normalized = validateSettings(settings);
  const chosenKey = normalized.pack === 'random'
    ? PACK_KEYS[Math.floor(rng() * PACK_KEYS.length)]
    : normalized.pack;
  const pack = PACKS[chosenKey];
  const items = shuffleCopy(pack.items, rng).slice(0, 5);

  return {
    packKey: chosenKey,
    packLabel: pack.label,
    packIcon: pack.icon,
    items,
    // ranks[seat] is an array of 5 slots (index 0 = #1, index 4 = #5) storing itemIndex (0..4) or null
    ranks: [
      [null, null, null, null, null],
      [null, null, null, null, null],
    ],
    cursor: [0, 0], // next item index (0..5) for each seat
    turnSeat: null, // simultaneous!
    matchStats: null,
    scores: [0, 0],
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    settings: normalized,
  };
}

function handleAction({ state, seat, action, payload = {} } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'This round is already finished.' };
  }
  if (seat !== 0 && seat !== 1) return { error: 'Invalid player.' };
  if (action !== 'place') return { error: 'Pick a slot from #1 to #5.' };

  const curIdx = state.cursor?.[seat] ?? 0;
  if (curIdx >= state.items.length) {
    return { error: 'You already ranked all 5 items!' };
  }

  const slot = Number(payload?.slot);
  if (!Number.isInteger(slot) || slot < 0 || slot > 4) {
    return { error: 'Choose a valid rank slot (#1–#5).' };
  }

  const myRanks = [...state.ranks[seat]];
  if (myRanks[slot] !== null) {
    return { error: `Rank #${slot + 1} is already locked!` };
  }
  myRanks[slot] = curIdx;

  const ranks = [
    seat === 0 ? myRanks : [...state.ranks[0]],
    seat === 1 ? myRanks : [...state.ranks[1]],
  ];
  const cursor = [
    seat === 0 ? curIdx + 1 : state.cursor[0],
    seat === 1 ? curIdx + 1 : state.cursor[1],
  ];

  const bothDone = cursor[0] >= 5 && cursor[1] >= 5;
  if (!bothDone) {
    return {
      state: { ...state, ranks, cursor },
      event: { type: 'placed', seat, slot, done: cursor[seat] >= 5 },
      finished: false,
    };
  }

  const matchStats = computeMatchStats(state.items, ranks[0], ranks[1]);
  const summary = matchStats.matchPct >= 83
    ? `Soulmate Taste! ${matchStats.matchPct}% match on ${state.packLabel}!`
    : matchStats.matchPct >= 50
      ? `${matchStats.matchPct}% match on ${state.packLabel} (${matchStats.exactMatches} exact!)`
      : `Total Chaos! Only ${matchStats.matchPct}% match on ${state.packLabel}!`;

  return {
    state: {
      ...state,
      ranks,
      cursor,
      matchStats,
      scores: [matchStats.matchPct, matchStats.matchPct],
      status: 'finished',
      winnerSeat: null,
      isTie: true,
      turnSeat: null,
    },
    event: { type: 'reveal', matchStats },
    finished: true,
    result: { winnerSeat: null, isTie: true, summary },
  };
}

function serializeForPlayer(state, seat) {
  if (!state) return state;
  const opp = seat === 0 ? 1 : 0;
  const myCursor = state.cursor?.[seat] ?? 0;
  const oppCount = state.cursor?.[opp] ?? 0;

  if (state.status === 'finished') {
    return { ...state, opponentCount: oppCount };
  }

  // Zero peeking: hide future items past myCursor AND hide opponent's ranked board!
  const visibleItems = state.items.map((item, idx) => (idx <= myCursor ? item : null));
  const maskedRanks = [
    seat === 0 ? state.ranks[0] : [null, null, null, null, null],
    seat === 1 ? state.ranks[1] : [null, null, null, null, null],
  ];
  return {
    ...state,
    items: visibleItems,
    ranks: maskedRanks,
    opponentCount: oppCount,
  };
}

module.exports = {
  id: 'blindrank',
  meta,
  defaultSettings,
  settingSchema,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  PACKS,
};
