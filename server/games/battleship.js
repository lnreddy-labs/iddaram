'use strict';

const crypto = require('crypto');

const COL_LABELS = 'ABCDEFGHIJ';

const FLEET_TEMPLATES = {
  8: [
    { id: 'battleship', name: 'Battleship', size: 4 },
    { id: 'cruiser', name: 'Cruiser', size: 3 },
    { id: 'submarine', name: 'Submarine', size: 3 },
    { id: 'destroyer', name: 'Destroyer', size: 2 },
    { id: 'patrol', name: 'Patrol Boat', size: 2 },
  ],
  10: [
    { id: 'carrier', name: 'Carrier', size: 5 },
    { id: 'battleship', name: 'Battleship', size: 4 },
    { id: 'cruiser', name: 'Cruiser', size: 3 },
    { id: 'submarine', name: 'Submarine', size: 3 },
    { id: 'destroyer', name: 'Destroyer', size: 2 },
  ],
};

function parseBool(value, fallback = true) {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 1 || value === '1') return true;
  if (value === 'false' || value === 0 || value === '0') return false;
  return fallback;
}

function validateSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const gridSize = Number(src.gridSize) === 10 ? 10 : 8;
  const extraTurnOnHit = parseBool(src.extraTurnOnHit, true);
  return { gridSize, extraTurnOnHit };
}

function getFleetTemplate(gridSize) {
  const size = Number(gridSize) === 10 ? 10 : 8;
  return FLEET_TEMPLATES[size].map((spec) => ({ ...spec }));
}

function coordKey(r, c) {
  return `${r},${c}`;
}

function isIntInBounds(v, gridSize) {
  return Number.isInteger(v) && v >= 0 && v < gridSize;
}

function coordLabel(r, c) {
  return `${COL_LABELS[c] || c + 1}${r + 1}`;
}

function cloneShip(ship) {
  return {
    id: ship.id,
    name: ship.name,
    size: ship.size,
    cells: ship.cells.map((cell) => ({ r: cell.r, c: cell.c })),
    hits: ship.hits.map((cell) => ({ r: cell.r, c: cell.c })),
  };
}

function cloneShips(ships) {
  return Array.isArray(ships) ? ships.map(cloneShip) : [];
}

function cloneShots(shotsMap) {
  const out = {};
  if (!shotsMap || typeof shotsMap !== 'object') return out;
  for (const [key, shot] of Object.entries(shotsMap)) {
    out[key] = { ...shot };
  }
  return out;
}

function isShipSunk(ship) {
  return Array.isArray(ship?.hits) && ship.hits.length >= ship.size;
}

function randomInt(max) {
  if (max <= 1) return 0;
  return crypto.randomInt(max);
}

function buildLineCells(r, c, size, orientation) {
  const dr = orientation === 'v' ? 1 : 0;
  const dc = orientation === 'h' ? 1 : 0;
  const cells = [];
  for (let i = 0; i < size; i += 1) {
    cells.push({ r: r + dr * i, c: c + dc * i });
  }
  return cells;
}

function areCellsStraightAndContiguous(cells) {
  if (!Array.isArray(cells) || cells.length === 0) return false;
  if (cells.length === 1) return true;

  const sameRow = cells.every((cell) => cell.r === cells[0].r);
  const sameCol = cells.every((cell) => cell.c === cells[0].c);
  if (!sameRow && !sameCol) return false;

  const sorted = cells
    .map((cell) => (sameRow ? cell.c : cell.r))
    .sort((a, b) => a - b);

  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] !== sorted[i - 1] + 1) return false;
  }
  return true;
}

function detectOrientation(cells) {
  if (!Array.isArray(cells) || cells.length < 2) return 'h';
  return cells[0].r === cells[1].r ? 'h' : 'v';
}

function normalizeAndValidateFleet(rawShips, gridSize) {
  const template = getFleetTemplate(gridSize);
  if (!Array.isArray(rawShips) || rawShips.length !== template.length) {
    return { error: `Fleet must contain exactly ${template.length} ships.` };
  }

  const templateById = new Map(template.map((t) => [t.id, t]));
  const seenIds = new Set();
  const occupied = new Set();
  const normalized = [];

  for (const raw of rawShips) {
    if (!raw || typeof raw !== 'object') {
      return { error: 'Invalid ship entry.' };
    }
    const spec = templateById.get(raw.id);
    if (!spec || seenIds.has(spec.id)) {
      return { error: 'Invalid or duplicate ship in fleet.' };
    }
    seenIds.add(spec.id);

    if (!Array.isArray(raw.cells) || raw.cells.length !== spec.size) {
      return { error: `${spec.name} must occupy exactly ${spec.size} cells.` };
    }

    const cells = [];
    for (const cell of raw.cells) {
      const r = Number(cell?.r);
      const c = Number(cell?.c);
      if (!isIntInBounds(r, gridSize) || !isIntInBounds(c, gridSize)) {
        return { error: `${spec.name} is out of bounds.` };
      }
      const key = coordKey(r, c);
      if (occupied.has(key)) {
        return { error: 'Ships cannot overlap.' };
      }
      occupied.add(key);
      cells.push({ r, c });
    }

    if (!areCellsStraightAndContiguous(cells)) {
      return { error: `${spec.name} must be placed in a straight, contiguous line.` };
    }

    cells.sort((a, b) => a.r - b.r || a.c - b.c);
    normalized.push({
      id: spec.id,
      name: spec.name,
      size: spec.size,
      cells,
      hits: [],
    });
  }

  // Keep fleet in canonical template order
  const orderIndex = new Map(template.map((t, i) => [t.id, i]));
  normalized.sort((a, b) => orderIndex.get(a.id) - orderIndex.get(b.id));

  return { ships: normalized };
}

function canPlaceCells(cells, gridSize, occupied, requireBuffer = false) {
  for (const cell of cells) {
    if (!isIntInBounds(cell.r, gridSize) || !isIntInBounds(cell.c, gridSize)) {
      return false;
    }
    if (occupied.has(coordKey(cell.r, cell.c))) {
      return false;
    }
    if (requireBuffer) {
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (occupied.has(coordKey(cell.r + dr, cell.c + dc))) {
            return false;
          }
        }
      }
    }
  }
  return true;
}

function attemptGenerateFleet(gridSize, requireBuffer) {
  const template = getFleetTemplate(gridSize);
  const occupied = new Set();
  const ships = [];

  for (const spec of template) {
    let placed = null;
    for (let tries = 0; tries < 250; tries += 1) {
      const orientation = randomInt(2) === 0 ? 'h' : 'v';
      const maxR = orientation === 'v' ? gridSize - spec.size : gridSize - 1;
      const maxC = orientation === 'h' ? gridSize - spec.size : gridSize - 1;
      const r = randomInt(maxR + 1);
      const c = randomInt(maxC + 1);
      const cells = buildLineCells(r, c, spec.size, orientation);
      if (canPlaceCells(cells, gridSize, occupied, requireBuffer)) {
        placed = cells;
        break;
      }
    }
    if (!placed) return null;
    for (const cell of placed) occupied.add(coordKey(cell.r, cell.c));
    ships.push({
      id: spec.id,
      name: spec.name,
      size: spec.size,
      cells: placed,
      hits: [],
    });
  }
  return ships;
}

function generateRandomFleet(gridSize = 8) {
  const size = Number(gridSize) === 10 ? 10 : 8;
  // Prefer clean 1-cell breathing room between ships for readability.
  for (let i = 0; i < 40; i += 1) {
    const fleet = attemptGenerateFleet(size, true);
    if (fleet) return fleet;
  }
  // Fallback to standard no-overlap placement.
  for (let i = 0; i < 40; i += 1) {
    const fleet = attemptGenerateFleet(size, false);
    if (fleet) return fleet;
  }
  // Deterministic guaranteed fallback (one ship per row).
  const template = getFleetTemplate(size);
  return template.map((spec, idx) => ({
    id: spec.id,
    name: spec.name,
    size: spec.size,
    cells: buildLineCells(idx, 0, spec.size, 'h'),
    hits: [],
  }));
}

function cloneState(state) {
  return {
    ...state,
    ready: [Boolean(state.ready[0]), Boolean(state.ready[1])],
    ships: [cloneShips(state.ships[0]), cloneShips(state.ships[1])],
    shots: [cloneShots(state.shots[0]), cloneShots(state.shots[1])],
    lastShot: state.lastShot ? { ...state.lastShot } : null,
  };
}

function initState({ settings, starterSeat } = {}) {
  const cfg = validateSettings(settings);
  const starter = starterSeat === 1 ? 1 : 0;

  return {
    gridSize: cfg.gridSize,
    extraTurnOnHit: cfg.extraTurnOnHit,
    status: 'playing',
    phase: 'setup',
    turnSeat: null,
    starterSeat: starter,
    ready: [false, false],
    ships: [generateRandomFleet(cfg.gridSize), generateRandomFleet(cfg.gridSize)],
    shots: [{}, {}],
    lastShot: null,
    turnCount: 0,
    winnerSeat: null,
    isTie: false,
    summary: '',
    finishReason: '',
  };
}

function handleAction({ state, seat, action, payload = {}, players = [], settings } = {}) {
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player seat.' };
  }
  if (!state || state.status === 'finished') {
    return { error: 'This battle is already over.' };
  }

  const next = cloneState(state);
  const opp = seat === 0 ? 1 : 0;

  if (action === 'randomize') {
    if (next.phase !== 'setup') {
      return { error: 'Cannot rearrange ships once battle has begun.' };
    }
    if (next.ready[seat]) {
      return { error: 'Tap Edit Fleet before randomizing.' };
    }
    next.ships[seat] = generateRandomFleet(next.gridSize);
    return {
      state: next,
      event: { type: 'randomized', seat },
    };
  }

  if (action === 'place') {
    if (next.phase !== 'setup') {
      return { error: 'Cannot move ships once battle has begun.' };
    }
    if (next.ready[seat]) {
      return { error: 'Tap Edit Fleet before moving ships.' };
    }

    // Mode 1: Replace entire fleet
    if (Array.isArray(payload.ships)) {
      const checked = normalizeAndValidateFleet(payload.ships, next.gridSize);
      if (checked.error) return { error: checked.error };
      next.ships[seat] = checked.ships;
      return {
        state: next,
        event: { type: 'placed', seat, shipId: null },
      };
    }

    // Mode 2: Move or rotate a single ship
    if (typeof payload.shipId === 'string') {
      const fleet = next.ships[seat];
      const idx = fleet.findIndex((s) => s.id === payload.shipId);
      if (idx === -1) return { error: 'Ship not found.' };
      const target = fleet[idx];

      let newCells;
      if (Array.isArray(payload.cells)) {
        newCells = payload.cells.map((cell) => ({ r: Number(cell?.r), c: Number(cell?.c) }));
      } else {
        const r = Number(payload.r);
        const c = Number(payload.c);
        if (!Number.isInteger(r) || !Number.isInteger(c)) {
          return { error: 'Invalid target coordinates.' };
        }
        const orientation = payload.orientation === 'v'
          ? 'v'
          : payload.orientation === 'h'
            ? 'h'
            : detectOrientation(target.cells);
        newCells = buildLineCells(r, c, target.size, orientation);
      }

      if (newCells.length !== target.size) {
        return { error: `${target.name} must occupy ${target.size} cells.` };
      }

      const candidateFleet = fleet.map((s, i) => (i === idx ? { ...s, cells: newCells, hits: [] } : s));
      const checked = normalizeAndValidateFleet(candidateFleet, next.gridSize);
      if (checked.error) return { error: checked.error };
      next.ships[seat] = checked.ships;
      return {
        state: next,
        event: { type: 'placed', seat, shipId: target.id },
      };
    }

    return { error: 'Provide either ships array or shipId with destination.' };
  }

  if (action === 'ready') {
    if (next.phase !== 'setup') {
      return { error: 'Battle has already started.' };
    }
    const checked = normalizeAndValidateFleet(next.ships[seat], next.gridSize);
    if (checked.error) {
      return { error: `Invalid fleet: ${checked.error}` };
    }
    next.ships[seat] = checked.ships;
    next.ready[seat] = true;

    if (next.ready[0] && next.ready[1]) {
      next.phase = 'playing';
      next.turnSeat = next.starterSeat === 1 ? 1 : 0;
      return {
        state: next,
        event: { type: 'battle_started', starterSeat: next.turnSeat },
      };
    }

    return {
      state: next,
      event: { type: 'ready', seat, ready: true },
    };
  }

  if (action === 'unready') {
    if (next.phase !== 'setup') {
      return { error: 'Cannot change fleet after battle starts.' };
    }
    next.ready[seat] = false;
    return {
      state: next,
      event: { type: 'unready', seat, ready: false },
    };
  }

  if (action === 'fire') {
    if (next.phase !== 'playing') {
      return { error: 'Both fleets must be ready before firing.' };
    }
    if (next.turnSeat !== seat) {
      return { error: 'Wait for your turn to fire.' };
    }

    const r = Number(payload.r);
    const c = Number(payload.c);
    if (!isIntInBounds(r, next.gridSize) || !isIntInBounds(c, next.gridSize)) {
      return { error: 'Shot is out of bounds.' };
    }

    const key = coordKey(r, c);
    if (next.shots[seat][key]) {
      return { error: 'You already fired at that cell.' };
    }

    const oppShips = next.ships[opp];
    const hitShip = oppShips.find((ship) => ship.cells.some((cell) => cell.r === r && cell.c === c));

    let result = 'miss';
    let shotRecord;
    let sunkCells = null;

    if (hitShip) {
      if (!hitShip.hits.some((h) => h.r === r && h.c === c)) {
        hitShip.hits.push({ r, c });
      }
      if (isShipSunk(hitShip)) {
        result = 'sunk';
        sunkCells = hitShip.cells.map((cell) => ({ r: cell.r, c: cell.c }));
      } else {
        result = 'hit';
      }
      shotRecord = { r, c, result, shipId: hitShip.id };
    } else {
      shotRecord = { r, c, result: 'miss' };
    }

    next.shots[seat][key] = shotRecord;
    next.turnCount += 1;
    next.lastShot = {
      bySeat: seat,
      r,
      c,
      label: coordLabel(r, c),
      result,
      shipId: hitShip ? hitShip.id : null,
      shipName: hitShip && result === 'sunk' ? hitShip.name : null,
    };

    const allSunk = oppShips.every(isShipSunk);
    if (allSunk) {
      const winnerName = players?.[seat]?.name || `Player ${seat + 1}`;
      const shotTotal = Object.keys(next.shots[seat]).length;
      next.status = 'finished';
      next.phase = 'finished';
      next.turnSeat = null;
      next.winnerSeat = seat;
      next.isTie = false;
      next.finishReason = 'fleet_sunk';
      next.summary = `${winnerName} sank the entire fleet in ${shotTotal} shots!`;

      const event = {
        type: 'shot',
        seat,
        r,
        c,
        label: coordLabel(r, c),
        result: 'sunk',
        shipId: hitShip.id,
        shipName: hitShip.name,
        sunkCells,
        gameOver: true,
      };

      return {
        state: next,
        finished: true,
        result: {
          winnerSeat: seat,
          isTie: false,
          summary: next.summary,
          finishReason: 'fleet_sunk',
        },
        event,
      };
    }

    const keepOnHit = settings && Object.prototype.hasOwnProperty.call(settings, 'extraTurnOnHit')
      ? parseBool(settings.extraTurnOnHit, next.extraTurnOnHit)
      : Boolean(next.extraTurnOnHit);

    if ((result === 'hit' || result === 'sunk') && keepOnHit) {
      next.turnSeat = seat;
    } else {
      next.turnSeat = opp;
    }

    const event = {
      type: 'shot',
      seat,
      r,
      c,
      label: coordLabel(r, c),
      result,
      ...(hitShip ? { shipId: hitShip.id } : {}),
      ...(result === 'sunk' ? { shipName: hitShip.name, sunkCells } : {}),
    };

    return { state: next, event };
  }

  return { error: `Unknown Battleship action: ${action}` };
}

function serializeForPlayer(state, seat) {
  const mySeat = seat === 1 ? 1 : 0;
  const opp = mySeat === 0 ? 1 : 0;
  const isFinished = state.status === 'finished';
  const oppShips = Array.isArray(state.ships?.[opp]) ? state.ships[opp] : [];
  const partnerSunkShips = oppShips.filter(isShipSunk).map(cloneShip);
  const partnerShipsRemaining = oppShips.length - partnerSunkShips.length;

  // Never expose unhit ship names/positions in lastShot during active play.
  let safeLastShot = null;
  if (state.lastShot) {
    safeLastShot = {
      bySeat: state.lastShot.bySeat,
      r: state.lastShot.r,
      c: state.lastShot.c,
      label: state.lastShot.label,
      result: state.lastShot.result,
      shipName: state.lastShot.result === 'sunk' ? state.lastShot.shipName : null,
    };
  }

  return {
    gridSize: state.gridSize,
    extraTurnOnHit: state.extraTurnOnHit,
    status: state.status,
    phase: state.phase,
    turnSeat: state.turnSeat,
    starterSeat: state.starterSeat,
    myReady: Boolean(state.ready?.[mySeat]),
    partnerReady: Boolean(state.ready?.[opp]),
    myShips: cloneShips(state.ships?.[mySeat]),
    myShots: cloneShots(state.shots?.[mySeat]),
    partnerShots: cloneShots(state.shots?.[opp]),
    partnerSunkShips,
    partnerShipsRemaining,
    totalShips: oppShips.length,
    partnerShips: isFinished ? cloneShips(oppShips) : null,
    lastShot: safeLastShot,
    turnCount: state.turnCount || 0,
    winnerSeat: state.winnerSeat,
    isTie: Boolean(state.isTie),
    summary: state.summary || '',
  };
}

module.exports = {
  id: 'battleship',
  meta: {
    id: 'battleship',
    name: 'Battleship',
    tagline: 'Hide your fleet & hunt your partner’s ships',
    description: 'Tactical naval duel with quick 8×8 or classic 10×10 seas, randomizer, and hit/sunk FX.',
    icon: '🚢',
    accent: 'teal',
    category: ['Strategy', 'Classic'],
    duration: '4–8 min',
    players: '2 Players',
    supportsUndo: false,
    supportsTimer: true,
    order: 5,
  },
  defaultSettings: {
    gridSize: 8,
    extraTurnOnHit: true,
  },
  settingSchema: [
    {
      key: 'gridSize',
      label: 'Grid Size',
      options: [
        { value: 8, label: '8×8 Quick' },
        { value: 10, label: '10×10 Classic' },
      ],
    },
    {
      key: 'extraTurnOnHit',
      label: 'On Hit',
      options: [
        { value: true, label: 'Keep Turn' },
        { value: false, label: 'Swap Turn' },
      ],
    },
  ],
  validateSettings,
  getFleetTemplate,
  generateRandomFleet,
  initState,
  handleAction,
  serializeForPlayer,
};
