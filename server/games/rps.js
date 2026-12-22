'use strict';

const CHOICES = {
  rock: { id: 'rock', label: 'Rock', emoji: '✊', beats: ['scissors', 'lizard'] },
  paper: { id: 'paper', label: 'Paper', emoji: '✋', beats: ['rock', 'spock'] },
  scissors: { id: 'scissors', label: 'Scissors', emoji: '✌️', beats: ['paper', 'lizard'] },
  lizard: { id: 'lizard', label: 'Lizard', emoji: '🦎', beats: ['spock', 'paper'] },
  spock: { id: 'spock', label: 'Spock', emoji: '🖖', beats: ['scissors', 'rock'] },
};

const CLASSIC_CHOICES = ['rock', 'paper', 'scissors'];
const RPSLS_CHOICES = ['rock', 'paper', 'scissors', 'lizard', 'spock'];

const OUTCOME_PHRASES = {
  rock: {
    scissors: 'Rock crushes Scissors',
    lizard: 'Rock crushes Lizard',
  },
  paper: {
    rock: 'Paper covers Rock',
    spock: 'Paper disproves Spock',
  },
  scissors: {
    paper: 'Scissors cut Paper',
    lizard: 'Scissors decapitate Lizard',
  },
  lizard: {
    spock: 'Lizard poisons Spock',
    paper: 'Lizard eats Paper',
  },
  spock: {
    scissors: 'Spock smashes Scissors',
    rock: 'Spock vaporizes Rock',
  },
};

const VALID_VARIANTS = ['classic', 'rpsls'];
const VALID_BEST_OF = [3, 5, 7];

const meta = {
  id: 'rps',
  name: 'Rock Paper Scissors',
  tagline: 'Secret picks, dramatic reveals & Lizard-Spock',
  description: 'The ultimate quick tiebreaker — Best of 3, 5, or 7 with simultaneous reveal.',
  icon: '✌️',
  accent: 'sage',
  category: ['Quick', 'Classic'],
  duration: '1–2 min',
  players: '2 Players',
  supportsUndo: false,
  supportsTimer: false,
  order: 7,
};

const defaultSettings = {
  variant: 'classic',
  bestOf: 3,
};

const settingSchema = [
  {
    key: 'variant',
    label: 'Variant',
    options: [
      { value: 'classic', label: 'Classic' },
      { value: 'rpsls', label: 'Lizard · Spock' },
    ],
  },
  {
    key: 'bestOf',
    label: 'Match',
    options: [
      { value: 3, label: 'Best of 3' },
      { value: 5, label: 'Best of 5' },
      { value: 7, label: 'Best of 7' },
    ],
  },
];

function validateSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const variant = VALID_VARIANTS.includes(src.variant) ? src.variant : defaultSettings.variant;
  const numBestOf = Number(src.bestOf);
  const bestOf = VALID_BEST_OF.includes(numBestOf) ? numBestOf : defaultSettings.bestOf;
  return { variant, bestOf };
}

function getAllowedChoices(variant) {
  return variant === 'rpsls' ? RPSLS_CHOICES : CLASSIC_CHOICES;
}

function evaluateRound(p0, p1) {
  if (p0 === p1) {
    const label = CHOICES[p0]?.label || p0;
    return {
      winnerSeat: null,
      isDraw: true,
      phrase: `Both picked ${label}!`,
    };
  }
  const p0Phrase = OUTCOME_PHRASES[p0]?.[p1];
  if (p0Phrase) {
    return {
      winnerSeat: 0,
      isDraw: false,
      phrase: p0Phrase,
    };
  }
  const p1Phrase = OUTCOME_PHRASES[p1]?.[p0] || `${CHOICES[p1]?.label || p1} beats ${CHOICES[p0]?.label || p0}`;
  return {
    winnerSeat: 1,
    isDraw: false,
    phrase: p1Phrase,
  };
}

function initState({ settings } = {}) {
  const normalized = validateSettings(settings);
  return {
    variant: normalized.variant,
    bestOf: normalized.bestOf,
    turnSeat: null,
    targetWins: Math.ceil(normalized.bestOf / 2),
    scores: [0, 0],
    round: 1,
    picks: [null, null],
    history: [],
    lastRound: null,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
  };
}

function handleAction({ state, seat, action, payload, players } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'This match is already finished.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player seat.' };
  }
  if (action !== 'pick') {
    return { error: 'Unknown action.' };
  }

  const allowed = getAllowedChoices(state.variant);
  const choice = typeof payload?.choice === 'string' ? payload.choice.toLowerCase().trim() : '';
  if (!allowed.includes(choice)) {
    return { error: 'Please pick a valid move.' };
  }

  if (state.picks[seat] !== null) {
    return { error: 'You already locked in your pick for this round!' };
  }

  const next = {
    ...state,
    scores: [...state.scores],
    picks: [...state.picks],
    history: state.history.map((h) => ({ ...h, picks: [...h.picks] })),
    lastRound: state.lastRound ? { ...state.lastRound, picks: [...state.lastRound.picks] } : null,
  };

  next.picks[seat] = choice;

  const partnerSeat = 1 - seat;
  if (next.picks[partnerSeat] === null) {
    return {
      state: next,
      event: { type: 'locked', seat, round: state.round },
    };
  }

  // Both players have locked in — reveal & score!
  const [p0, p1] = next.picks;
  const outcome = evaluateRound(p0, p1);
  const roundEntry = {
    round: state.round,
    picks: [p0, p1],
    winnerSeat: outcome.winnerSeat,
    isDraw: outcome.isDraw,
    phrase: outcome.phrase,
  };

  next.history.push(roundEntry);
  next.lastRound = roundEntry;
  next.picks = [null, null];
  next.round = state.round + 1;

  if (!outcome.isDraw && (outcome.winnerSeat === 0 || outcome.winnerSeat === 1)) {
    next.scores[outcome.winnerSeat] += 1;

    if (next.scores[outcome.winnerSeat] >= next.targetWins) {
      const winnerSeat = outcome.winnerSeat;
      const winnerName = players?.[winnerSeat]?.name || `Player ${winnerSeat + 1}`;
      next.status = 'finished';
      next.winnerSeat = winnerSeat;
      next.isTie = false;
      const summary = `${winnerName} wins ${next.scores[winnerSeat]}–${next.scores[1 - winnerSeat]}! ${outcome.phrase}.`;
      return {
        state: next,
        finished: true,
        result: {
          winnerSeat,
          isTie: false,
          summary,
          finishReason: 'match_won',
        },
        event: {
          type: 'reveal',
          ...roundEntry,
          matchWon: true,
        },
      };
    }
  }

  return {
    state: next,
    event: {
      type: 'reveal',
      ...roundEntry,
      matchWon: false,
    },
  };
}

function serializeForPlayer(state, seat) {
  const safeSeat = seat === 1 ? 1 : 0;
  const partnerSeat = 1 - safeSeat;
  return {
    status: state.status,
    turnSeat: null,
    variant: state.variant,
    bestOf: state.bestOf,
    myPick: state.picks[safeSeat] ?? null,
    partnerLocked: Boolean(state.picks[partnerSeat]),
    scores: [...state.scores],
    targetWins: state.targetWins,
    round: state.round,
    lastRound: state.lastRound
      ? { ...state.lastRound, picks: [...state.lastRound.picks] }
      : null,
    history: state.history.map((h) => ({ ...h, picks: [...h.picks] })),
    winnerSeat: state.winnerSeat,
    isTie: state.isTie,
  };
}

module.exports = {
  id: 'rps',
  meta,
  defaultSettings,
  settingSchema,
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  CHOICES,
  OUTCOME_PHRASES,
  evaluateRound,
};
