'use strict';

function chooseAction({ viewState, seat } = {}) {
  if (!viewState || viewState.status !== 'playing') return null;
  if (seat !== 0 && seat !== 1) return null;
  if (viewState.turnSeat !== seat) return null;

  return {
    action: 'roll',
    payload: {},
  };
}

module.exports = {
  id: 'snakesladders',
  chooseAction,
};
