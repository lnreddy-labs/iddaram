'use strict';

const CLASSIC_CHOICES = ['rock', 'paper', 'scissors'];
const RPSLS_CHOICES = ['rock', 'paper', 'scissors', 'lizard', 'spock'];

// Map of choice -> choices that defeat it
const BEATEN_BY = {
  rock: ['paper', 'spock'],
  paper: ['scissors', 'lizard'],
  scissors: ['rock', 'spock'],
  lizard: ['rock', 'scissors'],
  spock: ['paper', 'lizard'],
};

function randomPick(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function getAllowedChoices(variant) {
  return variant === 'rpsls' ? RPSLS_CHOICES : CLASSIC_CHOICES;
}

function getCountersFor(target, allowed) {
  const counters = BEATEN_BY[target] || [];
  return counters.filter((c) => allowed.includes(c));
}

function predictOpponentChoice(history, oppSeat, allowed, rng) {
  const oppHistory = [];
  for (let i = 0; i < history.length; i += 1) {
    const entry = history[i];
    const pick = entry && Array.isArray(entry.picks) ? entry.picks[oppSeat] : null;
    if (pick && allowed.includes(pick)) {
      oppHistory.push(pick);
    }
  }

  if (oppHistory.length === 0) return null;

  // First-order Markov transition counts from opponent's last pick
  if (oppHistory.length >= 2) {
    const lastOpp = oppHistory[oppHistory.length - 1];
    const transCounts = {};
    let transTotal = 0;
    for (let i = 0; i < oppHistory.length - 1; i += 1) {
      if (oppHistory[i] === lastOpp) {
        const nextPick = oppHistory[i + 1];
        transCounts[nextPick] = (transCounts[nextPick] || 0) + 1;
        transTotal += 1;
      }
    }
    if (transTotal >= 2) {
      let maxCount = 0;
      let predicted = [];
      for (const [pick, count] of Object.entries(transCounts)) {
        if (count > maxCount) {
          maxCount = count;
          predicted = [pick];
        } else if (count === maxCount) {
          predicted.push(pick);
        }
      }
      if (predicted.length) return randomPick(predicted, rng);
    }
  }

  // Fallback: recency-weighted frequency of opponent's revealed picks
  const weights = {};
  for (let i = 0; i < oppHistory.length; i += 1) {
    const pick = oppHistory[i];
    const recency = 1 + i / oppHistory.length;
    weights[pick] = (weights[pick] || 0) + recency;
  }

  let maxWeight = -1;
  let predicted = [];
  for (const [pick, w] of Object.entries(weights)) {
    if (w > maxWeight + 1e-9) {
      maxWeight = w;
      predicted = [pick];
    } else if (Math.abs(w - maxWeight) <= 1e-9) {
      predicted.push(pick);
    }
  }
  return randomPick(predicted, rng);
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (seat !== 0 && seat !== 1) return null;
  // Already locked our choice for this round
  if (viewState.myPick !== null && viewState.myPick !== undefined) return null;

  const allowed = getAllowedChoices(viewState.variant);
  const history = Array.isArray(viewState.history) ? viewState.history : [];
  const oppSeat = 1 - seat;

  if (difficulty === 'easy' || history.length === 0) {
    return {
      action: 'pick',
      payload: { choice: randomPick(allowed, rng) },
    };
  }

  if (difficulty === 'medium') {
    const lastEntry = history[history.length - 1];
    const myLastPick = lastEntry && Array.isArray(lastEntry.picks) ? lastEntry.picks[seat] : null;
    if (myLastPick && allowed.includes(myLastPick) && rng() < 0.75) {
      const others = allowed.filter((c) => c !== myLastPick);
      if (others.length) {
        return {
          action: 'pick',
          payload: { choice: randomPick(others, rng) },
        };
      }
    }
    return {
      action: 'pick',
      payload: { choice: randomPick(allowed, rng) },
    };
  }

  // hard: pattern tracking from revealed previous rounds (fair play via viewState.history only)
  const predictedOpp = predictOpponentChoice(history, oppSeat, allowed, rng);
  if (predictedOpp && rng() < 0.72) {
    const counters = getCountersFor(predictedOpp, allowed);
    if (counters.length) {
      return {
        action: 'pick',
        payload: { choice: randomPick(counters, rng) },
      };
    }
  }

  return {
    action: 'pick',
    payload: { choice: randomPick(allowed, rng) },
  };
}

module.exports = {
  id: 'rps',
  chooseAction,
};
