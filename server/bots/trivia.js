'use strict';

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getDelayMs(rng) {
  // Realistic human-paced answering (1.2s - 2.8s)
  return 1200 + Math.floor(rng() * 1600);
}

function chooseOption({ viewState, seat, difficulty, rng }) {
  const question = viewState.currentQuestion;
  const optionCount = Array.isArray(question?.options) ? question.options.length : 4;
  if (optionCount <= 0) return 0;

  if (difficulty === 'easy') {
    return Math.floor(rng() * optionCount);
  }

  const promptId = typeof question?.id === 'string' ? question.id : '';

  if (difficulty === 'hard' && promptId) {
    // Consistent cozy persona when in spotlight; blend with light prediction when guessing
    if (viewState.myRole === 'spotlight') {
      return hashString(`${seat}:${promptId}`) % optionCount;
    }
    // In guesser mode, use history if any patterns appear, else pick sensibly
    const history = Array.isArray(viewState.history) ? viewState.history : [];
    const oppSeat = 1 - seat;
    if (history.length >= 2) {
      const counts = Array(optionCount).fill(0);
      for (let i = 0; i < history.length; i += 1) {
        const entry = history[i];
        const oppPick = Array.isArray(entry?.picks) ? entry.picks[oppSeat] : null;
        if (Number.isInteger(oppPick) && oppPick >= 0 && oppPick < optionCount) {
          counts[oppPick] += 1;
        }
      }
      if (rng() < 0.65) {
        let bestIdx = 0;
        for (let i = 1; i < optionCount; i += 1) {
          if (counts[i] > counts[bestIdx]) bestIdx = i;
        }
        return bestIdx;
      }
    }
    return Math.floor(rng() * optionCount);
  }

  // medium: mild cozy persona + randomness
  if (promptId && rng() < 0.55) {
    return hashString(`bot:${promptId}`) % optionCount;
  }
  return Math.floor(rng() * optionCount);
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (seat !== 0 && seat !== 1) return null;
  if (viewState.phase !== 'answering') return null;

  // Already answered this round
  if (viewState.myPick !== null && viewState.myPick !== undefined) return null;

  const optionIndex = chooseOption({ viewState, seat, difficulty, rng });
  return {
    action: 'answer',
    payload: { optionIndex },
    delayMs: getDelayMs(rng),
  };
}

module.exports = {
  id: 'trivia',
  chooseAction,
};
