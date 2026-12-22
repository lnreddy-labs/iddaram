'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const battleship = require('../../server/games/battleship');
const { GameRegistry } = require('../../server/gameRegistry');
const { HubRoomManager } = require('../../server/roomManager');

const PLAYERS = [
  { seat: 0, name: 'Hari', avatar: '🦊' },
  { seat: 1, name: 'Priya', avatar: '🐰' },
];

function assertValidFleet(ships, gridSize, expectedSizes) {
  assert.equal(ships.length, expectedSizes.length);
  const sizes = ships.map((s) => s.size).sort((a, b) => b - a);
  assert.deepEqual(sizes, [...expectedSizes].sort((a, b) => b - a));

  const seen = new Set();
  for (const ship of ships) {
    assert.equal(ship.cells.length, ship.size);
    for (const cell of ship.cells) {
      assert.ok(Number.isInteger(cell.r) && cell.r >= 0 && cell.r < gridSize);
      assert.ok(Number.isInteger(cell.c) && cell.c >= 0 && cell.c < gridSize);
      const key = `${cell.r},${cell.c}`;
      assert.ok(!seen.has(key), `Duplicate cell ${key}`);
      seen.add(key);
    }
    const sameRow = ship.cells.every((c) => c.r === ship.cells[0].r);
    const sameCol = ship.cells.every((c) => c.c === ship.cells[0].c);
    assert.ok(sameRow || sameCol, `${ship.id} must be straight`);
    const coords = ship.cells.map((c) => (sameRow ? c.c : c.r)).sort((a, b) => a - b);
    for (let i = 1; i < coords.length; i += 1) {
      assert.equal(coords[i], coords[i - 1] + 1, `${ship.id} must be contiguous`);
    }
  }
}

function findWaterCell(ships, gridSize) {
  const occupied = new Set();
  for (const ship of ships) {
    for (const cell of ship.cells) occupied.add(`${cell.r},${cell.c}`);
  }
  for (let r = 0; r < gridSize; r += 1) {
    for (let c = 0; c < gridSize; c += 1) {
      if (!occupied.has(`${r},${c}`)) return { r, c };
    }
  }
  throw new Error('No empty water cell found');
}

function makeFixedFleet8() {
  return [
    { id: 'battleship', name: 'Battleship', size: 4, cells: [{ r: 0, c: 0 }, { r: 0, c: 1 }, { r: 0, c: 2 }, { r: 0, c: 3 }] },
    { id: 'cruiser', name: 'Cruiser', size: 3, cells: [{ r: 2, c: 0 }, { r: 2, c: 1 }, { r: 2, c: 2 }] },
    { id: 'submarine', name: 'Submarine', size: 3, cells: [{ r: 4, c: 0 }, { r: 4, c: 1 }, { r: 4, c: 2 }] },
    { id: 'destroyer', name: 'Destroyer', size: 2, cells: [{ r: 6, c: 0 }, { r: 6, c: 1 }] },
    { id: 'patrol', name: 'Patrol Boat', size: 2, cells: [{ r: 7, c: 5 }, { r: 7, c: 6 }] },
  ];
}

test('fleet generation is valid, in-bounds, and non-overlapping for 8x8 and 10x10', () => {
  assert.equal(battleship.id, 'battleship');
  assert.equal(battleship.meta.id, 'battleship');
  assert.equal(battleship.meta.supportsUndo, false);
  assert.equal(battleship.meta.supportsTimer, true);

  for (let i = 0; i < 15; i += 1) {
    const s8 = battleship.initState({ settings: { gridSize: 8 }, starterSeat: 0 });
    assert.equal(s8.phase, 'setup');
    assert.equal(s8.turnSeat, null);
    assert.deepEqual(s8.ready, [false, false]);
    assertValidFleet(s8.ships[0], 8, [4, 3, 3, 2, 2]);
    assertValidFleet(s8.ships[1], 8, [4, 3, 3, 2, 2]);

    const s10 = battleship.initState({ settings: { gridSize: 10 }, starterSeat: 1 });
    assert.equal(s10.gridSize, 10);
    assertValidFleet(s10.ships[0], 10, [5, 4, 3, 3, 2]);
    assertValidFleet(s10.ships[1], 10, [5, 4, 3, 3, 2]);
  }
});

test('validateSettings normalizes gridSize and extraTurnOnHit', () => {
  assert.deepEqual(battleship.validateSettings({}), { gridSize: 8, extraTurnOnHit: true });
  assert.deepEqual(battleship.validateSettings({ gridSize: '10', extraTurnOnHit: 'false' }), { gridSize: 10, extraTurnOnHit: false });
  assert.deepEqual(battleship.validateSettings({ gridSize: 7, extraTurnOnHit: false }), { gridSize: 8, extraTurnOnHit: false });
});

test('setup actions: randomize, place validation, ready/unready, transition to playing', () => {
  let state = battleship.initState({ settings: { gridSize: 8 }, starterSeat: 1 });

  // Cannot fire during setup
  assert.ok(battleship.handleAction({ state, seat: 0, action: 'fire', payload: { r: 0, c: 0 } }).error);

  // Randomize during setup succeeds
  const randRes = battleship.handleAction({ state, seat: 0, action: 'randomize' });
  assert.ok(!randRes.error);
  state = randRes.state;
  assertValidFleet(state.ships[0], 8, [4, 3, 3, 2, 2]);

  // Invalid place (out of bounds) rejected
  const badFleet = makeFixedFleet8();
  badFleet[0].cells = [{ r: 0, c: 6 }, { r: 0, c: 7 }, { r: 0, c: 8 }, { r: 0, c: 9 }];
  assert.ok(battleship.handleAction({ state, seat: 0, action: 'place', payload: { ships: badFleet } }).error);

  // Invalid place (overlap) rejected
  const overlapFleet = makeFixedFleet8();
  overlapFleet[1].cells = [{ r: 0, c: 1 }, { r: 1, c: 1 }, { r: 2, c: 1 }];
  assert.ok(battleship.handleAction({ state, seat: 0, action: 'place', payload: { ships: overlapFleet } }).error);

  // Valid full fleet replace succeeds
  const placeRes = battleship.handleAction({ state, seat: 0, action: 'place', payload: { ships: makeFixedFleet8() } });
  assert.ok(!placeRes.error);
  state = placeRes.state;

  // Move single ship succeeds
  const moveRes = battleship.handleAction({
    state,
    seat: 0,
    action: 'place',
    payload: { shipId: 'patrol', r: 5, c: 6, orientation: 'v' },
  });
  assert.ok(!moveRes.error);
  state = moveRes.state;
  const movedPatrol = state.ships[0].find((s) => s.id === 'patrol');
  assert.deepEqual(movedPatrol.cells, [{ r: 5, c: 6 }, { r: 6, c: 6 }]);

  // Ready seat 0 only -> stays in setup
  let res = battleship.handleAction({ state, seat: 0, action: 'ready' });
  state = res.state;
  assert.equal(state.phase, 'setup');
  assert.equal(state.turnSeat, null);
  assert.ok(battleship.handleAction({ state, seat: 0, action: 'randomize' }).error);

  // Unready works while still in setup
  res = battleship.handleAction({ state, seat: 0, action: 'unready' });
  state = res.state;
  assert.equal(state.ready[0], false);

  // Both ready -> playing with starterSeat
  state = battleship.handleAction({ state, seat: 0, action: 'ready' }).state;
  res = battleship.handleAction({ state, seat: 1, action: 'ready' });
  state = res.state;
  assert.equal(state.phase, 'playing');
  assert.equal(state.turnSeat, 1);
  assert.equal(res.event.type, 'battle_started');

  // Cannot unready once battle starts
  assert.ok(battleship.handleAction({ state, seat: 0, action: 'unready' }).error);
});

test('serializeForPlayer hides unhit opponent ships during setup and play, reveals on finish', () => {
  let state = battleship.initState({ settings: { gridSize: 8 }, starterSeat: 0 });
  state = battleship.handleAction({ state, seat: 0, action: 'place', payload: { ships: makeFixedFleet8() } }).state;
  state = battleship.handleAction({ state, seat: 1, action: 'place', payload: { ships: makeFixedFleet8() } }).state;

  // During setup
  const p0SetupView = battleship.serializeForPlayer(state, 0);
  assert.equal(p0SetupView.partnerShips, null);
  assert.equal(p0SetupView.partnerSunkShips.length, 0);
  assert.equal(p0SetupView.partnerShipsRemaining, 5);
  assert.equal(p0SetupView.myShips.length, 5);

  // Enter battle
  state = battleship.handleAction({ state, seat: 0, action: 'ready' }).state;
  state = battleship.handleAction({ state, seat: 1, action: 'ready' }).state;

  // Hit one cell of patrol boat (not sunk yet)
  state = battleship.handleAction({ state, seat: 0, action: 'fire', payload: { r: 7, c: 5 } }).state;
  const p0MidView = battleship.serializeForPlayer(state, 0);
  assert.equal(p0MidView.partnerShips, null);
  assert.equal(p0MidView.partnerSunkShips.length, 0);
  assert.equal(p0MidView.partnerShipsRemaining, 5);
  assert.equal(p0MidView.myShots['7,5'].result, 'hit');
  assert.equal(p0MidView.myShots['7,6'], undefined);
  assert.equal(p0MidView.lastShot.shipName, null);

  // Sink patrol boat
  state = battleship.handleAction({ state, seat: 0, action: 'fire', payload: { r: 7, c: 6 } }).state;
  const p0SunkView = battleship.serializeForPlayer(state, 0);
  assert.equal(p0SunkView.partnerShips, null);
  assert.equal(p0SunkView.partnerSunkShips.length, 1);
  assert.equal(p0SunkView.partnerSunkShips[0].id, 'patrol');
  assert.equal(p0SunkView.partnerShipsRemaining, 4);
  assert.equal(p0SunkView.lastShot.shipName, 'Patrol Boat');
});

test('miss, hit, sunk, and extraTurnOnHit toggle behavior', () => {
  // extraTurnOnHit = true
  let sKeep = battleship.initState({ settings: { gridSize: 8, extraTurnOnHit: true }, starterSeat: 0 });
  sKeep = battleship.handleAction({ state: sKeep, seat: 0, action: 'place', payload: { ships: makeFixedFleet8() } }).state;
  sKeep = battleship.handleAction({ state: sKeep, seat: 1, action: 'place', payload: { ships: makeFixedFleet8() } }).state;
  sKeep = battleship.handleAction({ state: sKeep, seat: 0, action: 'ready' }).state;
  sKeep = battleship.handleAction({ state: sKeep, seat: 1, action: 'ready' }).state;

  // Hit keeps turn
  let res = battleship.handleAction({ state: sKeep, seat: 0, action: 'fire', payload: { r: 7, c: 5 } });
  assert.equal(res.event.result, 'hit');
  assert.equal(res.state.turnSeat, 0);
  sKeep = res.state;

  // Duplicate shot rejected
  assert.ok(battleship.handleAction({ state: sKeep, seat: 0, action: 'fire', payload: { r: 7, c: 5 } }).error);

  // Sunk keeps turn
  res = battleship.handleAction({ state: sKeep, seat: 0, action: 'fire', payload: { r: 7, c: 6 } });
  assert.equal(res.event.result, 'sunk');
  assert.equal(res.event.shipName, 'Patrol Boat');
  assert.equal(res.state.turnSeat, 0);
  sKeep = res.state;

  // Miss swaps turn
  const miss = findWaterCell(sKeep.ships[1], 8);
  res = battleship.handleAction({ state: sKeep, seat: 0, action: 'fire', payload: miss });
  assert.equal(res.event.result, 'miss');
  assert.equal(res.state.turnSeat, 1);

  // extraTurnOnHit = false
  let sSwap = battleship.initState({ settings: { gridSize: 8, extraTurnOnHit: false }, starterSeat: 0 });
  sSwap = battleship.handleAction({ state: sSwap, seat: 0, action: 'place', payload: { ships: makeFixedFleet8() } }).state;
  sSwap = battleship.handleAction({ state: sSwap, seat: 1, action: 'place', payload: { ships: makeFixedFleet8() } }).state;
  sSwap = battleship.handleAction({ state: sSwap, seat: 0, action: 'ready' }).state;
  sSwap = battleship.handleAction({ state: sSwap, seat: 1, action: 'ready' }).state;

  res = battleship.handleAction({ state: sSwap, seat: 0, action: 'fire', payload: { r: 0, c: 0 } });
  assert.equal(res.event.result, 'hit');
  assert.equal(res.state.turnSeat, 1);
});

test('full victory sinks all ships, reveals partnerShips, and integrates with HubRoomManager', () => {
  const registry = new GameRegistry('/nonexistent');
  registry.register(battleship);
  const rooms = new HubRoomManager(registry);

  const { room, player: p0 } = rooms.createRoom({ hostName: 'Hari', socketId: 's0' });
  const { player: p1 } = rooms.joinRoom({ code: room.code, name: 'Priya', socketId: 's1' });

  rooms.startGame(room.code, p0.token, 'battleship', { gridSize: 8, extraTurnOnHit: true });
  assert.equal(room.turnDeadline, null, 'turn timer should stay paused during setup');

  rooms.handleGameAction(room.code, p0.token, 'ready');
  rooms.handleGameAction(room.code, p1.token, 'ready');
  assert.equal(room.currentGame.state.phase, 'playing');

  const oppCells = room.currentGame.state.ships[1].flatMap((s) => s.cells);
  assert.equal(oppCells.length, 14);

  let lastAct;
  for (const cell of oppCells) {
    lastAct = rooms.handleGameAction(room.code, p0.token, 'fire', cell);
    assert.ok(!lastAct.error);
  }

  assert.equal(lastAct.finished, true);
  assert.equal(room.status, 'finished');
  assert.equal(lastAct.result.winnerSeat, 0);
  assert.equal(lastAct.result.isTie, false);
  assert.deepEqual(room.score.wins, [1, 0]);

  const finalView = rooms.serializeForPlayer(room, 0).game.state;
  assert.equal(finalView.partnerShips.length, 5);
  assert.equal(finalView.partnerSunkShips.length, 5);
  assert.equal(finalView.partnerShipsRemaining, 0);
  assert.ok(finalView.summary.includes('Hari'));
});
