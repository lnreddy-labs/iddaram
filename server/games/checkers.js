'use strict';

const SIZE = 8;
const TOTAL_CELLS = SIZE * SIZE;
const KING_DIRS = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

function isValidIndex(idx) {
  return Number.isInteger(idx) && idx >= 0 && idx < TOTAL_CELLS;
}

function inBounds(r, c) {
  return r >= 0 && r < SIZE && c >= 0 && c < SIZE;
}

function toRC(idx) {
  return [Math.floor(idx / SIZE), idx % SIZE];
}

function toIdx(r, c) {
  return r * SIZE + c;
}

function isDarkSquare(r, c) {
  return (r + c) % 2 === 1;
}

function getStarterSeat(state) {
  return state && state.starterSeat === 1 ? 1 : 0;
}

function getForwardDir(state, seat) {
  return seat === getStarterSeat(state) ? -1 : 1;
}

function getBackRank(state, seat) {
  return getForwardDir(state, seat) === -1 ? 0 : SIZE - 1;
}

function getPieceDirs(state, piece) {
  if (piece.king) return KING_DIRS;
  const dr = getForwardDir(state, piece.seat);
  return [
    [dr, -1],
    [dr, 1],
  ];
}

function getPlayerName(players, seat) {
  const player = Array.isArray(players) ? players.find((p) => p.seat === seat) : null;
  return player?.name || `Player ${seat + 1}`;
}

function cloneBoard(board) {
  return board.map((cell) => (cell ? { seat: cell.seat, king: Boolean(cell.king) } : null));
}

function countPieces(board) {
  const counts = [0, 0];
  for (let i = 0; i < TOTAL_CELLS; i += 1) {
    const cell = board[i];
    if (cell && (cell.seat === 0 || cell.seat === 1)) {
      counts[cell.seat] += 1;
    }
  }
  return counts;
}

function resolveForcedCapture(state, settings) {
  if (state && typeof state.forcedCapture === 'boolean') return state.forcedCapture;
  if (settings && typeof settings.forcedCapture === 'boolean') return settings.forcedCapture;
  if (settings && settings.forcedCapture === 'false') return false;
  return true;
}

function getCapturesFrom(state, board, fromIdx, seat) {
  const piece = board[fromIdx];
  if (!piece || piece.seat !== seat) return [];
  const [r, c] = toRC(fromIdx);
  const captures = [];

  for (const [dr, dc] of getPieceDirs(state, piece)) {
    const mr = r + dr;
    const mc = c + dc;
    const lr = r + dr * 2;
    const lc = c + dc * 2;
    if (!inBounds(lr, lc)) continue;
    const mid = board[toIdx(mr, mc)];
    const landIdx = toIdx(lr, lc);
    if (mid && mid.seat !== seat && board[landIdx] === null) {
      captures.push({ from: fromIdx, to: landIdx, captured: toIdx(mr, mc) });
    }
  }

  return captures;
}

function getSimpleMovesFrom(state, board, fromIdx, seat) {
  const piece = board[fromIdx];
  if (!piece || piece.seat !== seat) return [];
  const [r, c] = toRC(fromIdx);
  const moves = [];

  for (const [dr, dc] of getPieceDirs(state, piece)) {
    const nr = r + dr;
    const nc = c + dc;
    if (!inBounds(nr, nc)) continue;
    const to = toIdx(nr, nc);
    if (board[to] === null) {
      moves.push({ from: fromIdx, to, captured: null });
    }
  }

  return moves;
}

function getLegalMoveList(state, board, seat, forcedCapture, mustContinueFrom) {
  if (seat !== 0 && seat !== 1) return [];

  if (mustContinueFrom !== null && mustContinueFrom !== undefined) {
    return isValidIndex(mustContinueFrom)
      ? getCapturesFrom(state, board, mustContinueFrom, seat)
      : [];
  }

  const captures = [];
  const simples = [];

  for (let i = 0; i < TOTAL_CELLS; i += 1) {
    const cell = board[i];
    if (!cell || cell.seat !== seat) continue;
    const pieceCaps = getCapturesFrom(state, board, i, seat);
    if (pieceCaps.length > 0) {
      captures.push(...pieceCaps);
    }
    if (!forcedCapture || captures.length === 0) {
      const pieceSimples = getSimpleMovesFrom(state, board, i, seat);
      if (pieceSimples.length > 0) {
        simples.push(...pieceSimples);
      }
    }
  }

  if (forcedCapture && captures.length > 0) {
    return captures;
  }

  return captures.concat(simples);
}

function buildLegalMovesMap(moveList) {
  const map = {};
  for (const m of moveList) {
    if (!map[m.from]) map[m.from] = [];
    map[m.from].push(m.to);
  }
  return map;
}

function validateSettings(raw) {
  if (raw && (raw.forcedCapture === false || raw.forcedCapture === 'false')) {
    return { forcedCapture: false };
  }
  return { forcedCapture: true };
}

function initState({ settings, starterSeat } = {}) {
  const normalized = validateSettings(settings);
  const start = starterSeat === 1 ? 1 : 0;
  const other = start === 0 ? 1 : 0;
  const board = Array(TOTAL_CELLS).fill(null);

  for (let r = 0; r < SIZE; r += 1) {
    for (let c = 0; c < SIZE; c += 1) {
      if (!isDarkSquare(r, c)) continue;
      if (r <= 2) {
        board[toIdx(r, c)] = { seat: other, king: false };
      } else if (r >= 5) {
        board[toIdx(r, c)] = { seat: start, king: false };
      }
    }
  }

  return {
    board,
    forcedCapture: normalized.forcedCapture,
    starterSeat: start,
    mustContinueFrom: null,
    counts: [12, 12],
    lastMove: null,
    turnSeat: start,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
  };
}

function handleAction({ state, seat, action, payload, players, settings } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'Game is already over.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player seat.' };
  }
  if (state.turnSeat !== seat) {
    return { error: 'Wait for your turn.' };
  }
  if (action !== 'move') {
    return { error: 'Unknown Checkers action.' };
  }

  const from = payload && typeof payload.from === 'number' ? payload.from : Number(payload?.from);
  const to = payload && typeof payload.to === 'number' ? payload.to : Number(payload?.to);
  if (!isValidIndex(from) || !isValidIndex(to)) {
    return { error: 'Invalid board square.' };
  }

  const forcedCapture = resolveForcedCapture(state, settings);
  const mustContinueFrom =
    state.mustContinueFrom === null || state.mustContinueFrom === undefined
      ? null
      : state.mustContinueFrom;

  const legalList = getLegalMoveList(state, state.board, seat, forcedCapture, mustContinueFrom);
  const chosen = legalList.find((m) => m.from === from && m.to === to);

  if (!chosen) {
    if (mustContinueFrom !== null && from !== mustContinueFrom) {
      return { error: 'You must continue jumping with the same piece.' };
    }
    const piece = state.board[from];
    if (!piece || piece.seat !== seat) {
      return { error: 'Select one of your own pieces.' };
    }
    const hasCapture = legalList.some((m) => m.captured !== null);
    if (forcedCapture && hasCapture) {
      const attemptedSimple = getSimpleMovesFrom(state, state.board, from, seat).some((m) => m.to === to);
      if (attemptedSimple) {
        return { error: 'A capture is available — you must jump.' };
      }
    }
    return { error: 'Illegal move.' };
  }

  const board = cloneBoard(state.board);
  const moving = { seat: board[from].seat, king: board[from].king };
  board[from] = null;
  if (chosen.captured !== null) {
    board[chosen.captured] = null;
  }

  const [toRow] = toRC(to);
  const promoted = !moving.king && toRow === getBackRank(state, seat);
  if (promoted) {
    moving.king = true;
  }
  board[to] = moving;

  const counts = countPieces(board);
  const lastMove = {
    from,
    to,
    seat,
    captured: chosen.captured,
    promoted,
    chain: false,
  };

  // Classic American Checkers: promotion immediately ends the turn, even if another capture exists.
  if (chosen.captured !== null && !promoted) {
    const followUps = getCapturesFrom(state, board, to, seat);
    if (followUps.length > 0) {
      lastMove.chain = true;
      const next = {
        ...state,
        board,
        forcedCapture,
        mustContinueFrom: to,
        counts,
        lastMove,
        turnSeat: seat,
        status: 'playing',
        winnerSeat: null,
        isTie: false,
      };
      return {
        state: next,
        finished: false,
        event: {
          type: 'capture',
          from,
          to,
          captured: chosen.captured,
          promoted: false,
          chain: true,
          seat,
        },
      };
    }
  }

  const opponent = seat === 0 ? 1 : 0;
  const event = {
    type: chosen.captured !== null ? 'capture' : 'move',
    from,
    to,
    captured: chosen.captured,
    promoted,
    chain: false,
    seat,
  };

  const next = {
    ...state,
    board,
    forcedCapture,
    mustContinueFrom: null,
    counts,
    lastMove,
    turnSeat: opponent,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
  };

  if (counts[opponent] === 0) {
    const winnerName = getPlayerName(players, seat);
    const summary = `${winnerName} captured every piece!`;
    next.status = 'finished';
    next.turnSeat = null;
    next.winnerSeat = seat;
    next.isTie = false;
    next.summary = summary;
    next.finishReason = 'elimination';
    return {
      state: next,
      finished: true,
      result: {
        winnerSeat: seat,
        isTie: false,
        summary,
        finishReason: 'elimination',
      },
      event,
    };
  }

  const opponentMoves = getLegalMoveList(next, board, opponent, forcedCapture, null);
  if (opponentMoves.length === 0) {
    const winnerName = getPlayerName(players, seat);
    const summary = `${winnerName} wins — no legal moves left!`;
    next.status = 'finished';
    next.turnSeat = null;
    next.winnerSeat = seat;
    next.isTie = false;
    next.summary = summary;
    next.finishReason = 'no_moves';
    return {
      state: next,
      finished: true,
      result: {
        winnerSeat: seat,
        isTie: false,
        summary,
        finishReason: 'no_moves',
      },
      event,
    };
  }

  return { state: next, finished: false, event };
}

function serializeForPlayer(state, _seat, _players, settings) {
  if (!state) return state;
  let legalMoves = {};
  if (state.status === 'playing' && (state.turnSeat === 0 || state.turnSeat === 1)) {
    const forcedCapture = resolveForcedCapture(state, settings);
    const mustContinueFrom =
      state.mustContinueFrom === null || state.mustContinueFrom === undefined
        ? null
        : state.mustContinueFrom;
    const list = getLegalMoveList(state, state.board, state.turnSeat, forcedCapture, mustContinueFrom);
    legalMoves = buildLegalMovesMap(list);
  }
  return {
    ...state,
    legalMoves,
  };
}

module.exports = {
  id: 'checkers',
  meta: {
    id: 'checkers',
    name: 'Checkers',
    tagline: 'Jump, chain captures & crown your kings',
    description: 'Classic 8×8 Draughts with multi-jump chains, king promotion, and optional forced-capture rule.',
    icon: '👑',
    accent: 'coral',
    category: ['Board', 'Strategy', 'Classic'],
    duration: '5–12 min',
    players: '2 Players',
    supportsUndo: true,
    supportsTimer: true,
    order: 10,
  },
  defaultSettings: { forcedCapture: true },
  settingSchema: [
    {
      key: 'forcedCapture',
      label: 'Forced Jumps',
      options: [
        { value: true, label: 'Must Capture' },
        { value: false, label: 'Optional' },
      ],
    },
  ],
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
};
