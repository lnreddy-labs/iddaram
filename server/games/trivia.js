'use strict';

const crypto = require('crypto');

const VALID_ROUNDS = [4, 6, 8, 10];
const VALID_VIBES = ['mix', 'favorites', 'datenight', 'funny'];

const VIBE_LABELS = {
  mix: 'All Vibes',
  favorites: 'Favorites & Habits',
  datenight: 'Date Night & Dreams',
  funny: 'Funny & Quirky',
};

const PROMPTS = [
  // ── Favorites & Habits (18) ──────────────────────────────────────────────
  {
    id: 'fav-01',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'My dream lazy Sunday starts with…',
    options: [
      'Sleeping past noon with zero alarms',
      'Hot coffee & pancakes in bed',
      'A cozy movie marathon on the couch',
      'A slow morning walk & bakery pastries',
    ],
  },
  {
    id: 'fav-02',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'My ultimate comfort food at midnight is…',
    options: [
      'Cheesy pizza or garlic bread',
      'Warm spicy noodles or ramen',
      'Ice cream straight from the tub',
      'Crispy fries with extra dip',
    ],
  },
  {
    id: 'fav-03',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'My go-to drink when I need a quick pick-me-up is…',
    options: [
      'Iced coffee or cold brew',
      'Steaming chai or hot tea',
      'Fizzy soda or sparkling citrus',
      'Fresh smoothie or milkshake',
    ],
  },
  {
    id: 'fav-04',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'When I have a totally free afternoon, I secretly want to…',
    options: [
      'Take an uninterrupted afternoon nap',
      'Binge a show or play games',
      'Read, journal, or listen to music',
      'Head out to explore a café or shop',
    ],
  },
  {
    id: 'fav-05',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'Which season feels the most like “me”?',
    options: [
      'Crisp, cozy autumn evenings',
      'Sunny, golden summer days',
      'Fresh, blooming spring mornings',
      'Chilly winter nights under blankets',
    ],
  },
  {
    id: 'fav-06',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'My ideal movie night snack combo is…',
    options: [
      'Buttery salted popcorn',
      'Nachos loaded with salsa & cheese',
      'Chocolate & sweet treats',
      'A full takeout dinner on the couch',
    ],
  },
  {
    id: 'fav-07',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'The music playlist I play most often is…',
    options: [
      'Nostalgic throwbacks to sing along to',
      'Chill lo-fi, indie, or acoustic vibes',
      'Upbeat pop & dance energy',
      'Movie soundtracks & moody instrumentals',
    ],
  },
  {
    id: 'fav-08',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'When I’m stressed after a long day, what helps me most?',
    options: [
      'A long hug and quiet company',
      'Venting everything out while you listen',
      'A funny distraction and good food',
      'Twenty minutes of solo recharge first',
    ],
  },
  {
    id: 'fav-09',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'My honest morning personality is…',
    options: [
      'Wide awake and ready to chat',
      'Please don’t talk until caffeine kicks in',
      'Snooze button champion',
      'Slow, quiet, and peaceful starter',
    ],
  },
  {
    id: 'fav-10',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'At a restaurant with a huge menu, I usually…',
    options: [
      'Order my trusty all-time favorite',
      'Try the most adventurous dish on the page',
      'Ask to split two dishes so we taste both',
      'Spend forever deciding and change last second',
    ],
  },
  {
    id: 'fav-11',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'My favorite way to celebrate good news is…',
    options: [
      'A special dinner at a favorite spot',
      'Dessert run and a celebratory toast',
      'Calling family & friends right away',
      'Cozy night in doing whatever we want',
    ],
  },
  {
    id: 'fav-12',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'Which dessert would I pick every single time?',
    options: [
      'Warm brownie or molten chocolate cake',
      'Creamy cheesecake or tiramisu',
      'Fresh gelato or ice cream sundae',
      'Warm pastry, donut, or churros',
    ],
  },
  {
    id: 'fav-13',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'My favorite part of the day is…',
    options: [
      'Early morning when the world is quiet',
      'Golden hour just before sunset',
      'Dinner time catching up together',
      'Late night when everyone else is asleep',
    ],
  },
  {
    id: 'fav-14',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'When picking something to watch together, I lean toward…',
    options: [
      'Laugh-out-loud comedy or sitcoms',
      'Twisty mystery or thriller',
      'Heartwarming romance or drama',
      'Sci-fi, fantasy, or epic adventure',
    ],
  },
  {
    id: 'fav-15',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'My favorite kind of weather to stay cozy in is…',
    options: [
      'Soft rain tapping on the window',
      'Bright sunny skies with a cool breeze',
      'A dramatic evening thunderstorm',
      'Crisp misty morning air',
    ],
  },
  {
    id: 'fav-16',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'When shopping for myself, I almost always gravitate toward…',
    options: [
      'Cozy clothes or fresh sneakers',
      'Cool tech, gadgets, or desk gear',
      'Books, stationery, or home decor',
      'Snacks, coffee, and gourmet treats',
    ],
  },
  {
    id: 'fav-17',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'My texting style when we’re apart during the day is…',
    options: [
      'Rapid-fire tiny updates & memes',
      'One thoughtful paragraph at a time',
      'Voice notes and cute photos',
      'Short & sweet — save stories for tonight',
    ],
  },
  {
    id: 'fav-18',
    vibe: 'favorites',
    categoryLabel: 'Favorites & Habits',
    prompt: 'The chore I secretly mind the least is…',
    options: [
      'Cooking or prepping ingredients',
      'Tidying up and organizing spaces',
      'Doing laundry while listening to music',
      'Grocery shopping & picking out treats',
    ],
  },

  // ── Date Night & Dreams (18) ─────────────────────────────────────────────
  {
    id: 'date-01',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'First thing I’d pack for a surprise weekend trip…',
    options: [
      'Coziest hoodie and comfy shoes',
      'Camera, chargers & curated playlist',
      'My best date-night outfit',
      'Road-trip snacks and a travel mug',
    ],
  },
  {
    id: 'date-02',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'My dream Friday date night looks like…',
    options: [
      'Candlelit dinner and a moonlit stroll',
      'Street-food hopping through a lively market',
      'Homemade dinner, board games & fairy lights',
      'Live music, comedy show, or rooftop drinks',
    ],
  },
  {
    id: 'date-03',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'If we won a free vacation tomorrow, I’d vote for…',
    options: [
      'A turquoise beach resort with hammocks',
      'A cozy mountain cabin with fireplace views',
      'A bustling food-and-culture city tour',
      'A scenic road trip with spontaneous stops',
    ],
  },
  {
    id: 'date-04',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'The small gesture from you that instantly melts my heart is…',
    options: [
      'Bringing me my favorite snack unasked',
      'A surprise sweet note or thoughtful text',
      'Planning a date from start to finish',
      'Holding my hand or giving a tight hug',
    ],
  },
  {
    id: 'date-05',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'Our dream future home MUST have…',
    options: [
      'A sunlit kitchen made for cooking together',
      'A lush balcony or backyard garden',
      'A cozy home theater & game nook',
      'Floor-to-ceiling windows with an epic view',
    ],
  },
  {
    id: 'date-06',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'A new hobby I’d love for us to try together is…',
    options: [
      'Taking a cooking or baking class',
      'Pottery, painting, or a creative workshop',
      'Hiking, kayaking, or outdoor adventures',
      'Learning a dance style or new language',
    ],
  },
  {
    id: 'date-07',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'On a long road trip together, my natural role is…',
    options: [
      'Chief DJ in charge of every song',
      'Co-pilot navigator & snack distributor',
      'Driver who loves the open road',
      'Scenic photographer & sleepy passenger',
    ],
  },
  {
    id: 'date-08',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'The anniversary gift that would make me happiest is…',
    options: [
      'A handwritten letter & photo keepsake',
      'Tickets to an unforgettable experience',
      'A surprise weekend getaway for two',
      'Something I casually mentioned months ago',
    ],
  },
  {
    id: 'date-09',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'My favorite kind of spontaneous date is…',
    options: [
      'Late-night ice cream or drive-thru run',
      'Sunset picnic with a blanket & snacks',
      'Hopping on a train or drive with no plan',
      'Arcade, bowling, or mini-golf showdown',
    ],
  },
  {
    id: 'date-10',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'If we opened a cozy little business together, it would be…',
    options: [
      'A neighborhood coffee & pastry café',
      'A boutique bookshop & board-game lounge',
      'A tiny bed-and-breakfast by the hills',
      'A late-night dessert & street-food truck',
    ],
  },
  {
    id: 'date-11',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'When we travel, my ideal daily pace is…',
    options: [
      'Up early to see every landmark on the list',
      'One big highlight a day, then wander freely',
      'Slow mornings, great cafés & zero rush',
      'Follow the food — plan everything around meals',
    ],
  },
  {
    id: 'date-12',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'My favorite way to spend a rainy evening together is…',
    options: [
      'Making hot drinks & playing two-player games',
      'Cooking a warm comfort meal from scratch',
      'Cuddling under blankets with a movie trilogy',
      'Long deep talks with music softly playing',
    ],
  },
  {
    id: 'date-13',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'Which bucket-list experience excites me the most?',
    options: [
      'Watching the Northern Lights under the stars',
      'A hot-air balloon ride at sunrise',
      'Eating our way through Italy or Japan',
      'Staying in an overwater bungalow',
    ],
  },
  {
    id: 'date-14',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'If we adopted a pet tomorrow, I’d secretly vote for…',
    options: [
      'A playful, goofy golden retriever or pup',
      'A fluffy, independent cuddle cat',
      'Two tiny pets who are best friends',
      'Wait until we have a giant yard first!',
    ],
  },
  {
    id: 'date-15',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'The compliment I love hearing most from you is…',
    options: [
      '“You always make me laugh”',
      '“I feel so safe and peaceful with you”',
      '“You look amazing today”',
      '“I’m really proud of you”',
    ],
  },
  {
    id: 'date-16',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'My ideal Sunday evening ritual for us is…',
    options: [
      'Cooking something delicious together',
      'A golden-hour walk catching up on life',
      'Game night with playful stakes',
      'Planning our next trip or dream adventure',
    ],
  },
  {
    id: 'date-17',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'If we had a secret time machine for one evening, I’d choose…',
    options: [
      'Reliving our very first favorite date',
      'Peeking 10 years ahead at our future home',
      'Visiting a vintage jazz club in the 1920s',
      'Seeing a legendary live concert from the past',
    ],
  },
  {
    id: 'date-18',
    vibe: 'datenight',
    categoryLabel: 'Date Night & Dreams',
    prompt: 'What makes a date unforgettable to me?',
    options: [
      'Laughing so hard we lose track of time',
      'Trying something totally new together',
      'A gorgeous view and unhurried conversation',
      'The tiny inside jokes we bring home',
    ],
  },

  // ── Funny & Quirky (18) ──────────────────────────────────────────────────
  {
    id: 'fun-01',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'Which superpower would I secretly pick?',
    options: [
      'Teleportation — goodbye airport lines!',
      'Pausing time for guilt-free extra naps',
      'Reading minds (just a tiny peek)',
      'Speaking & understanding every language',
    ],
  },
  {
    id: 'fun-02',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'In a zombie apocalypse, my real survival role would be…',
    options: [
      'The strategic planner with a checklist',
      'The snack hoarder who keeps morale high',
      'The first one to trip over a shoelace',
      'Befriending the zombies with charm',
    ],
  },
  {
    id: 'fun-03',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'If I suddenly won $10 million, my FIRST silly splurge would be…',
    options: [
      'First-class flights for our whole crew',
      'A private chef for a whole month',
      'A ridiculously luxurious dream mattress',
      'Buying every wild item in my online cart',
    ],
  },
  {
    id: 'fun-04',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'My biggest harmless quirk you definitely notice is…',
    options: [
      'Opening 47 browser tabs at once',
      'Saying “5 more minutes” when it’s 20',
      'Stealing bites off your plate after saying I’m full',
      'Leaving half-finished drinks around the room',
    ],
  },
  {
    id: 'fun-05',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'If we went on a reality TV show together, we’d dominate…',
    options: [
      'The Amazing Race — pure chaotic teamwork',
      'A cooking competition with dramatic plating',
      'A trivia quiz show for big cash',
      'A desert-island survival challenge',
    ],
  },
  {
    id: 'fun-06',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'When we hear a weird noise in the house at 2 AM, I…',
    options: [
      'Bravely go investigate with a phone flashlight',
      'Pull the blanket up and nominate YOU',
      'Blame the wind and fall right back asleep',
      'Whisper “did you hear that?!” ten times',
    ],
  },
  {
    id: 'fun-07',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'My karaoke signature move is…',
    options: [
      'Full dramatic power-ballad commitment',
      'Choosing a duet so I’m not up there alone',
      'Hyping the crowd from the safety of my seat',
      'Nailing a nostalgic 2000s pop banger',
    ],
  },
  {
    id: 'fun-08',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'If animals could talk, which one would be the rudest?',
    options: [
      'House cats — pure judgmental royalty',
      'Pigeons who refuse to move out of the way',
      'Squirrels plotting neighborhood heists',
      'Geese with zero fear and max attitude',
    ],
  },
  {
    id: 'fun-09',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'My honest reaction when I lose a super close board game is…',
    options: [
      'Instant “BEST 2 OUT OF 3!” rematch demand',
      'Gracious smile while plotting next round',
      'Dramatic slow-motion gasp of disbelief',
      'Laughing it off — I’m just here for fun',
    ],
  },
  {
    id: 'fun-10',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'What would my villain origin story realistically be?',
    options: [
      'Someone ate my labeled leftovers from the fridge',
      'Slow walkers blocking the entire sidewalk',
      'Wi-Fi dropping at 99% of a download',
      'Running out of hot water mid-shower',
    ],
  },
  {
    id: 'fun-11',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'If I had to give an impromptu 20-minute TED Talk, my topic would be…',
    options: [
      'Why my favorite show/movie is a masterpiece',
      'Ranking the world’s greatest snacks scientifically',
      'A wild rabbit-hole fact I read at 1 AM',
      'How to optimize comfort in any situation',
    ],
  },
  {
    id: 'fun-12',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'When assembling flat-pack furniture, my style is…',
    options: [
      'Read every single step like an engineer',
      'Glance at the picture and wing it proudly',
      'Sort all screws into neat little piles first',
      'Moral support & handing over the screwdriver',
    ],
  },
  {
    id: 'fun-13',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'Which fictional world would I pack my bags for immediately?',
    options: [
      'A cozy magical school with feasts & spells',
      'A peaceful Studio Ghibli coastal town',
      'A futuristic sci-fi galaxy with starships',
      'A sunny island village where nobody pays rent',
    ],
  },
  {
    id: 'fun-14',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'My phone battery percentage on an average afternoon is…',
    options: [
      'Living dangerously under 15%',
      'Always topped up above 80%',
      'Cruising comfortably around 50%',
      'Plugged into a portable charger everywhere',
    ],
  },
  {
    id: 'fun-15',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'If I accidentally went viral online, it would most likely be for…',
    options: [
      'A hilarious candid reaction face',
      'An unexpectedly genius life hack or recipe',
      'A wholesome pet or couple moment',
      'A passionate rant about a tiny inconvenience',
    ],
  },
  {
    id: 'fun-16',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'At an all-you-can-eat buffet, my game plan is…',
    options: [
      'Tiny scoop of EVERYTHING on plate one',
      'Go straight for the high-value favorites',
      'Pace myself carefully so dessert fits',
      'Accidentally fill up on bread & starters',
    ],
  },
  {
    id: 'fun-17',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'My biggest temptation when we’re supposed to be getting ready is…',
    options: [
      'Scrolling “just one more” reel on the bed',
      'Trying on three outfits and picking the first one',
      'Starting a random mini-clean right before leaving',
      'Being ready 15 minutes early and pacing around',
    ],
  },
  {
    id: 'fun-18',
    vibe: 'funny',
    categoryLabel: 'Funny & Quirky',
    prompt: 'If I had a personal theme song whenever I walked into a room, it’d be…',
    options: [
      'An upbeat disco or funk groove',
      'An epic cinematic orchestra swell',
      'A cheerful lo-fi coffeehouse beat',
      'A dramatic rock guitar riff',
    ],
  },
];

const meta = {
  id: 'trivia',
  name: 'Couple Trivia',
  tagline: 'Guess your partner’s real answer',
  description: 'Secretly pick your honest answer while your partner predicts it — find out how well you really know each other!',
  icon: '💬',
  accent: 'gold',
  category: ['Quick', 'Classic'],
  duration: '4–7 min',
  players: '2 Players',
  supportsUndo: false,
  supportsTimer: false,
  order: 17,
};

const defaultSettings = {
  rounds: 6,
  vibe: 'mix',
};

const settingSchema = [
  {
    key: 'rounds',
    label: 'Questions',
    options: [
      { value: 4, label: '4 Rounds' },
      { value: 6, label: '6 Rounds' },
      { value: 8, label: '8 Rounds' },
      { value: 10, label: '10 Rounds' },
    ],
  },
  {
    key: 'vibe',
    label: 'Vibe',
    options: [
      { value: 'mix', label: 'All Vibes' },
      { value: 'favorites', label: 'Favorites & Habits' },
      { value: 'datenight', label: 'Date Night & Dreams' },
      { value: 'funny', label: 'Funny & Quirky' },
    ],
  },
];

function validateSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const numRounds = Number(src.rounds);
  const rounds = VALID_ROUNDS.includes(numRounds) ? numRounds : defaultSettings.rounds;
  const vibe = VALID_VIBES.includes(src.vibe) ? src.vibe : defaultSettings.vibe;
  return { rounds, vibe };
}

function shuffleWithCrypto(items) {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function selectDeck(vibe, count) {
  const pool = vibe === 'mix' ? PROMPTS : PROMPTS.filter((p) => p.vibe === vibe);
  const shuffled = shuffleWithCrypto(pool);
  return shuffled.slice(0, count).map((p) => ({
    id: p.id,
    vibe: p.vibe,
    categoryLabel: p.categoryLabel,
    prompt: p.prompt,
    options: [...p.options],
  }));
}

function cloneRoundEntry(entry) {
  if (!entry) return null;
  return {
    ...entry,
    options: [...entry.options],
    picks: [...entry.picks],
  };
}

function cloneStateForEdit(state) {
  return {
    ...state,
    deck: state.deck.map((q) => ({ ...q, options: [...q.options] })),
    picks: [...state.picks],
    scores: [...state.scores],
    history: state.history.map(cloneRoundEntry),
    lastRound: cloneRoundEntry(state.lastRound),
  };
}

function initState({ settings, starterSeat } = {}) {
  const normalized = validateSettings(settings);
  const deck = selectDeck(normalized.vibe, normalized.rounds);
  const initialSpotlight = starterSeat === 1 ? 1 : 0;

  return {
    rounds: normalized.rounds,
    vibe: normalized.vibe,
    turnSeat: null,
    roundIndex: 0,
    round: 1,
    phase: 'answering', // 'answering' | 'reveal' | 'finished'
    spotlightSeat: initialSpotlight,
    guesserSeat: 1 - initialSpotlight,
    deck,
    picks: [null, null],
    scores: [0, 0],
    matches: 0,
    compatibility: 0,
    history: [],
    lastRound: null,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    summary: '',
  };
}

function handleAction({ state, seat, action, payload, players } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'This match is already finished.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player seat.' };
  }

  if (action === 'answer') {
    if (state.phase !== 'answering') {
      return { error: 'Answers are already revealed! Tap Next to continue.' };
    }

    const optionIndex = payload?.optionIndex;
    if (typeof optionIndex !== 'number' || !Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex > 3) {
      return { error: 'Please pick one of the 4 choices.' };
    }

    if (state.picks[seat] !== null) {
      return { error: 'You already locked in your pick for this round!' };
    }

    const next = cloneStateForEdit(state);
    next.picks[seat] = optionIndex;

    const partnerSeat = 1 - seat;
    if (next.picks[partnerSeat] === null) {
      return {
        state: next,
        event: {
          type: 'locked',
          seat,
          round: state.round,
        },
      };
    }

    // Both players locked in — reveal and score!
    const spotlightSeat = state.spotlightSeat;
    const guesserSeat = state.guesserSeat;
    const spotlightPick = next.picks[spotlightSeat];
    const guesserPick = next.picks[guesserSeat];
    const matched = spotlightPick === guesserPick;

    if (matched) {
      next.scores[guesserSeat] += 1;
      next.matches += 1;
    }

    const current = state.deck[state.roundIndex];
    const roundEntry = {
      round: state.round,
      promptId: current.id,
      vibe: current.vibe,
      categoryLabel: current.categoryLabel,
      prompt: current.prompt,
      options: [...current.options],
      spotlightSeat,
      guesserSeat,
      spotlightPick,
      guesserPick,
      picks: [next.picks[0], next.picks[1]],
      matched,
    };

    next.history.push(roundEntry);
    next.lastRound = cloneRoundEntry(roundEntry);
    next.phase = 'reveal';
    next.compatibility = Math.round((next.matches / next.history.length) * 100);

    return {
      state: next,
      event: {
        type: 'reveal',
        round: state.round,
        matched,
        spotlightSeat,
        guesserSeat,
        spotlightPick,
        guesserPick,
        scores: [...next.scores],
        matches: next.matches,
        compatibility: next.compatibility,
      },
    };
  }

  if (action === 'next') {
    if (state.phase !== 'reveal') {
      return { error: 'Wait until both answers are revealed first.' };
    }

    const next = cloneStateForEdit(state);

    if (state.roundIndex + 1 < state.rounds) {
      next.roundIndex = state.roundIndex + 1;
      next.round = state.round + 1;
      next.spotlightSeat = 1 - state.spotlightSeat;
      next.guesserSeat = 1 - next.spotlightSeat;
      next.picks = [null, null];
      next.phase = 'answering';

      return {
        state: next,
        event: {
          type: 'next_round',
          round: next.round,
          spotlightSeat: next.spotlightSeat,
          guesserSeat: next.guesserSeat,
        },
      };
    }

    // Final round complete — finish match!
    next.phase = 'finished';
    next.status = 'finished';
    next.compatibility = Math.round((next.matches / next.rounds) * 100);

    let winnerSeat = null;
    let isTie = false;
    if (next.scores[0] > next.scores[1]) {
      winnerSeat = 0;
    } else if (next.scores[1] > next.scores[0]) {
      winnerSeat = 1;
    } else {
      isTie = true;
    }

    next.winnerSeat = winnerSeat;
    next.isTie = isTie;

    const p0Name = players?.[0]?.name || 'Player 1';
    const p1Name = players?.[1]?.name || 'Player 2';
    const winnerName = winnerSeat === 0 ? p0Name : winnerSeat === 1 ? p1Name : '';

    const summary = isTie
      ? `It's a ${next.scores[0]}–${next.scores[1]} tie! ${next.compatibility}% Couple Compatibility (${next.matches}/${next.rounds} matched).`
      : `${winnerName} knows their partner best (${next.scores[winnerSeat]}–${next.scores[1 - winnerSeat]})! ${next.compatibility}% Couple Compatibility.`;

    next.summary = summary;

    return {
      state: next,
      finished: true,
      result: {
        winnerSeat,
        isTie,
        summary,
        finishReason: 'completed',
      },
      event: {
        type: 'finished',
        winnerSeat,
        isTie,
        compatibility: next.compatibility,
        matches: next.matches,
        rounds: next.rounds,
        scores: [...next.scores],
      },
    };
  }

  return { error: 'Unknown action.' };
}

function serializeForPlayer(state, seat) {
  const safeSeat = seat === 1 ? 1 : 0;
  const partnerSeat = 1 - safeSeat;
  const isAnswering = state.phase === 'answering';
  const current = state.phase === 'finished' ? null : state.deck[state.roundIndex] || null;

  return {
    status: state.status,
    phase: state.phase,
    turnSeat: null,
    vibe: state.vibe,
    vibeLabel: VIBE_LABELS[state.vibe] || 'All Vibes',
    rounds: state.rounds,
    round: state.round,
    roundIndex: state.roundIndex,
    isLastRound: state.roundIndex + 1 >= state.rounds,
    spotlightSeat: state.spotlightSeat,
    guesserSeat: state.guesserSeat,
    viewerSeat: safeSeat,
    myRole: safeSeat === state.spotlightSeat ? 'spotlight' : 'guesser',
    currentQuestion: current
      ? {
          id: current.id,
          vibe: current.vibe,
          categoryLabel: current.categoryLabel,
          prompt: current.prompt,
          options: [...current.options],
        }
      : null,
    myPick: state.picks[safeSeat] ?? null,
    partnerPick: isAnswering ? null : (state.picks[partnerSeat] ?? null),
    partnerLocked: state.picks[partnerSeat] !== null,
    scores: [...state.scores],
    matches: state.matches,
    compatibility: state.compatibility,
    lastRound: cloneRoundEntry(state.lastRound),
    history: state.history.map(cloneRoundEntry),
    winnerSeat: state.winnerSeat,
    isTie: state.isTie,
    summary: state.summary || '',
  };
}

module.exports = {
  id: 'trivia',
  meta,
  defaultSettings,
  settingSchema,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  PROMPTS,
  VIBE_LABELS,
  VALID_ROUNDS,
  VALID_VIBES,
};
