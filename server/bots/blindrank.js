'use strict';

function chooseAction({ viewState, seat, rng = Math.random } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  const myCursor = viewState.cursor?.[seat] ?? 0;
  if (myCursor >= 5) return null;

  const myRanks = viewState.ranks?.[seat] || [null, null, null, null, null];
  const openSlots = [];
  for (let i = 0; i < 5; i += 1) {
    if (myRanks[i] === null) openSlots.push(i);
  }
  if (openSlots.length === 0) return null;

  const slot = openSlots[Math.floor(rng() * openSlots.length)];
  return {
    action: 'place',
    payload: { slot },
    delayMs: 550 + Math.floor(rng() * 550),
  };
}

module.exports = {
  id: 'blindrank',
  chooseAction,
};
