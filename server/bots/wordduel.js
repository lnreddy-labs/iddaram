'use strict';

const { WORD_LIST, scoreGuess } = require('../games/wordduel');

function randomPick(items, rng) {
  if (!items.length) return null;
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function patternsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function matchesAllGuesses(candidate, guesses) {
  for (let i = 0; i < guesses.length; i += 1) {
    const g = guesses[i];
    if (!g || typeof g.word !== 'string' || !Array.isArray(g.pattern)) continue;
    const expected = scoreGuess(g.word, candidate);
    if (!patternsEqual(expected, g.pattern)) {
      return false;
    }
  }
  return true;
}

function buildLetterFreq(pool) {
  const freq = Object.create(null);
  for (let i = 0; i < pool.length; i += 1) {
    const w = pool[i];
    const seen = new Set();
    for (let j = 0; j < w.length; j += 1) {
      const ch = w[j];
      if (!seen.has(ch)) {
        seen.add(ch);
        freq[ch] = (freq[ch] || 0) + 1;
      }
    }
  }
  return freq;
}

function scoreWordByFreq(word, freq) {
  let score = 0;
  const used = new Set();
  for (let i = 0; i < word.length; i += 1) {
    const ch = word[i];
    if (!used.has(ch)) {
      used.add(ch);
      score += freq[ch] || 0;
    }
  }
  return score;
}

function chooseHardWord(candidates, rng) {
  if (candidates.length === 1) return candidates[0];
  const freq = buildLetterFreq(candidates);
  let bestScore = -1;
  let best = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const w = candidates[i];
    const s = scoreWordByFreq(w, freq);
    if (s > bestScore) {
      bestScore = s;
      best = [w];
    } else if (s === bestScore) {
      best.push(w);
    }
  }
  return randomPick(best, rng);
}

function getDelayMs(difficulty, rng) {
  if (difficulty === 'easy') {
    return 2800 + Math.floor(rng() * 2200);
  }
  if (difficulty === 'hard') {
    return 1400 + Math.floor(rng() * 1400);
  }
  return 1800 + Math.floor(rng() * 1800);
}

function chooseAction({ viewState, seat, difficulty = 'medium', rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (seat !== 0 && seat !== 1) return null;

  // Custom mode: bot sets a secret word
  if (viewState.mode === 'custom' && viewState.phase === 'set_word') {
    if (viewState.setterSeat !== seat) return null;
    const word = randomPick(WORD_LIST, rng);
    return {
      action: 'set_word',
      payload: {
        word,
        clue: 'A cozy 5-letter word — good luck!',
      },
      delayMs: 1200 + Math.floor(rng() * 1000),
    };
  }

  if (viewState.phase !== 'guessing') return null;

  // In custom mode, only the guesser submits guesses
  if (viewState.mode === 'custom' && viewState.guesserSeat !== seat) return null;

  // Done guessing
  if (viewState.mySolved || viewState.myExhausted) return null;

  const myGuesses = Array.isArray(viewState.myGuesses) ? viewState.myGuesses : [];
  const maxGuesses = Number.isInteger(viewState.maxGuesses) ? viewState.maxGuesses : 6;
  if (myGuesses.length >= maxGuesses) return null;

  const guessedSet = new Set(myGuesses.map((g) => g.word));
  const unguessedAll = WORD_LIST.filter((w) => !guessedSet.has(w));
  const candidates = unguessedAll.filter((w) => matchesAllGuesses(w, myGuesses));

  let word = null;
  if (difficulty === 'easy') {
    if (candidates.length === 0 || myGuesses.length === 0 || rng() < 0.35) {
      word = randomPick(unguessedAll.length ? unguessedAll : WORD_LIST, rng);
    } else {
      word = randomPick(candidates, rng);
    }
  } else if (difficulty === 'hard') {
    const pool = candidates.length ? candidates : unguessedAll;
    word = chooseHardWord(pool.length ? pool : WORD_LIST, rng);
  } else {
    const pool = candidates.length ? candidates : unguessedAll;
    word = randomPick(pool.length ? pool : WORD_LIST, rng);
  }

  if (!word) return null;
  return {
    action: 'guess',
    payload: { word },
    delayMs: getDelayMs(difficulty, rng),
  };
}

module.exports = {
  id: 'wordduel',
  chooseAction,
};
