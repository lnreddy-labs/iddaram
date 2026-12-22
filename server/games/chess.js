'use strict';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const PROMOTION_TYPES = ['q', 'r', 'b', 'n'];
const KNIGHT_OFFSETS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
];
const KING_OFFSETS = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];
const ORTHO_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const DIAG_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const BACK_RANK = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];

function opponentColor(color) {
  return color === 'w' ? 'b' : 'w';
}

function isValidIdx(idx) {
  return Number.isInteger(idx) && idx >= 0 && idx < 64;
}

function toRow(idx) {
  return Math.floor(idx / 8);
}

function toCol(idx) {
  return idx % 8;
}

function toIdx(r, c) {
  return r * 8 + c;
}

function inBounds(r, c) {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

function idxToSquare(idx) {
  return `${FILES[toCol(idx)]}${8 - toRow(idx)}`;
}

function cloneBoard(board) {
  return board.map((p) => (p ? { color: p.color, type: p.type } : null));
}

function createInitialBoard() {
  const board = Array(64).fill(null);
  for (let c = 0; c < 8; c += 1) {
    board[toIdx(0, c)] = { color: 'b', type: BACK_RANK[c] };
    board[toIdx(1, c)] = { color: 'b', type: 'p' };
    board[toIdx(6, c)] = { color: 'w', type: 'p' };
    board[toIdx(7, c)] = { color: 'w', type: BACK_RANK[c] };
  }
  return board;
}

function getPlayerName(players, seat) {
  const player = Array.isArray(players) ? players.find((p) => p.seat === seat) : null;
  return player?.name || `Player ${seat + 1}`;
}

function getWhiteSeat(state) {
  if (state && (state.whiteSeat === 0 || state.whiteSeat === 1)) {
    return state.whiteSeat;
  }
  return 0;
}

function getBlackSeat(state) {
  if (state && (state.blackSeat === 0 || state.blackSeat === 1)) {
    return state.blackSeat;
  }
  return getWhiteSeat(state) === 0 ? 1 : 0;
}

function getActiveColor(state) {
  if (state?.turnColor === 'w' || state?.turnColor === 'b') {
    return state.turnColor;
  }
  if (state?.turnSeat === getWhiteSeat(state)) return 'w';
  return 'b';
}

function seatForColor(state, color) {
  return color === 'w' ? getWhiteSeat(state) : getBlackSeat(state);
}

function findKing(board, color) {
  for (let i = 0; i < 64; i += 1) {
    const p = board[i];
    if (p && p.color === color && p.type === 'k') return i;
  }
  return -1;
}

function isSquareAttacked(board, targetIdx, byColor) {
  const tr = toRow(targetIdx);
  const tc = toCol(targetIdx);

  // Pawn attacks
  const pawnRow = byColor === 'w' ? tr + 1 : tr - 1;
  if (pawnRow >= 0 && pawnRow < 8) {
    for (const dc of [-1, 1]) {
      const pc = tc + dc;
      if (pc >= 0 && pc < 8) {
        const p = board[toIdx(pawnRow, pc)];
        if (p && p.color === byColor && p.type === 'p') return true;
      }
    }
  }

  // Knight attacks
  for (const [dr, dc] of KNIGHT_OFFSETS) {
    const nr = tr + dr;
    const nc = tc + dc;
    if (!inBounds(nr, nc)) continue;
    const p = board[toIdx(nr, nc)];
    if (p && p.color === byColor && p.type === 'n') return true;
  }

  // King attacks
  for (const [dr, dc] of KING_OFFSETS) {
    const nr = tr + dr;
    const nc = tc + dc;
    if (!inBounds(nr, nc)) continue;
    const p = board[toIdx(nr, nc)];
    if (p && p.color === byColor && p.type === 'k') return true;
  }

  // Orthogonal rays (rook / queen)
  for (const [dr, dc] of ORTHO_DIRS) {
    let nr = tr + dr;
    let nc = tc + dc;
    while (inBounds(nr, nc)) {
      const p = board[toIdx(nr, nc)];
      if (p) {
        if (p.color === byColor && (p.type === 'r' || p.type === 'q')) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  // Diagonal rays (bishop / queen)
  for (const [dr, dc] of DIAG_DIRS) {
    let nr = tr + dr;
    let nc = tc + dc;
    while (inBounds(nr, nc)) {
      const p = board[toIdx(nr, nc)];
      if (p) {
        if (p.color === byColor && (p.type === 'b' || p.type === 'q')) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  return false;
}

function isInCheck(board, color) {
  const kingIdx = findKing(board, color);
  if (kingIdx === -1) return false;
  return isSquareAttacked(board, kingIdx, opponentColor(color));
}

function generatePseudoLegalMoves(state, fromIdx) {
  const board = state.board;
  const piece = board[fromIdx];
  if (!piece) return [];

  const { color, type } = piece;
  const enemy = opponentColor(color);
  const r = toRow(fromIdx);
  const c = toCol(fromIdx);
  const moves = [];

  if (type === 'p') {
    const dir = color === 'w' ? -1 : 1;
    const startRow = color === 'w' ? 6 : 1;

    // Single push
    const r1 = r + dir;
    if (inBounds(r1, c) && !board[toIdx(r1, c)]) {
      moves.push(toIdx(r1, c));
      // Double push
      const r2 = r + dir * 2;
      if (r === startRow && inBounds(r2, c) && !board[toIdx(r2, c)]) {
        moves.push(toIdx(r2, c));
      }
    }

    // Diagonal captures & en passant
    for (const dc of [-1, 1]) {
      const nc = c + dc;
      if (!inBounds(r1, nc)) continue;
      const targetIdx = toIdx(r1, nc);
      const target = board[targetIdx];
      if (target && target.color === enemy) {
        moves.push(targetIdx);
      } else if (state.enPassant === targetIdx) {
        const epCaptured = board[toIdx(r, nc)];
        if (epCaptured && epCaptured.color === enemy && epCaptured.type === 'p') {
          moves.push(targetIdx);
        }
      }
    }
  } else if (type === 'n') {
    for (const [dr, dc] of KNIGHT_OFFSETS) {
      const nr = r + dr;
      const nc = c + dc;
      if (!inBounds(nr, nc)) continue;
      const targetIdx = toIdx(nr, nc);
      const target = board[targetIdx];
      if (!target || target.color === enemy) {
        moves.push(targetIdx);
      }
    }
  } else if (type === 'b' || type === 'r' || type === 'q') {
    const dirs = type === 'b' ? DIAG_DIRS : type === 'r' ? ORTHO_DIRS : [...ORTHO_DIRS, ...DIAG_DIRS];
    for (const [dr, dc] of dirs) {
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc)) {
        const targetIdx = toIdx(nr, nc);
        const target = board[targetIdx];
        if (!target) {
          moves.push(targetIdx);
        } else {
          if (target.color === enemy) moves.push(targetIdx);
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
  } else if (type === 'k') {
    for (const [dr, dc] of KING_OFFSETS) {
      const nr = r + dr;
      const nc = c + dc;
      if (!inBounds(nr, nc)) continue;
      const targetIdx = toIdx(nr, nc);
      const target = board[targetIdx];
      if (!target || target.color === enemy) {
        moves.push(targetIdx);
      }
    }

    // Castling
    const castling = state.castling || {};
    if (color === 'w' && fromIdx === 60) {
      if (
        castling.wK &&
        board[63]?.color === 'w' &&
        board[63]?.type === 'r' &&
        !board[61] &&
        !board[62] &&
        !isSquareAttacked(board, 60, 'b') &&
        !isSquareAttacked(board, 61, 'b') &&
        !isSquareAttacked(board, 62, 'b')
      ) {
        moves.push(62);
      }
      if (
        castling.wQ &&
        board[56]?.color === 'w' &&
        board[56]?.type === 'r' &&
        !board[57] &&
        !board[58] &&
        !board[59] &&
        !isSquareAttacked(board, 60, 'b') &&
        !isSquareAttacked(board, 59, 'b') &&
        !isSquareAttacked(board, 58, 'b')
      ) {
        moves.push(58);
      }
    } else if (color === 'b' && fromIdx === 4) {
      if (
        castling.bK &&
        board[7]?.color === 'b' &&
        board[7]?.type === 'r' &&
        !board[5] &&
        !board[6] &&
        !isSquareAttacked(board, 4, 'w') &&
        !isSquareAttacked(board, 5, 'w') &&
        !isSquareAttacked(board, 6, 'w')
      ) {
        moves.push(6);
      }
      if (
        castling.bQ &&
        board[0]?.color === 'b' &&
        board[0]?.type === 'r' &&
        !board[1] &&
        !board[2] &&
        !board[3] &&
        !isSquareAttacked(board, 4, 'w') &&
        !isSquareAttacked(board, 3, 'w') &&
        !isSquareAttacked(board, 2, 'w')
      ) {
        moves.push(2);
      }
    }
  }

  return moves;
}

function applyMoveOnBoard(board, fromIdx, destIdx, enPassant, promotionType) {
  const next = cloneBoard(board);
  const piece = next[fromIdx];
  const fromR = toRow(fromIdx);
  const fromC = toCol(fromIdx);
  const toR = toRow(destIdx);
  const toC = toCol(destIdx);

  let capturedPiece = next[destIdx];
  let isEnPassant = false;
  let castleSide = null;

  // En passant capture
  if (piece.type === 'p' && destIdx === enPassant && !capturedPiece && fromC !== toC) {
    const epIdx = toIdx(fromR, toC);
    capturedPiece = next[epIdx];
    next[epIdx] = null;
    isEnPassant = true;
  }

  // Move piece
  next[fromIdx] = null;
  let placedType = piece.type;
  if (piece.type === 'p' && (toR === 0 || toR === 7)) {
    placedType = promotionType || 'q';
  }
  next[destIdx] = { color: piece.color, type: placedType };

  // Castling rook move
  if (piece.type === 'k' && Math.abs(toC - fromC) === 2) {
    if (toC === 6) {
      // Kingside
      const rookFrom = toIdx(fromR, 7);
      const rookTo = toIdx(fromR, 5);
      next[rookTo] = next[rookFrom];
      next[rookFrom] = null;
      castleSide = 'K';
    } else if (toC === 2) {
      // Queenside
      const rookFrom = toIdx(fromR, 0);
      const rookTo = toIdx(fromR, 3);
      next[rookTo] = next[rookFrom];
      next[rookFrom] = null;
      castleSide = 'Q';
    }
  }

  return {
    board: next,
    capturedPiece,
    isEnPassant,
    castleSide,
    promotedTo: piece.type === 'p' && (toR === 0 || toR === 7) ? placedType : null,
  };
}

function getLegalMovesForColor(state, color) {
  const legalMap = {};
  for (let fromIdx = 0; fromIdx < 64; fromIdx += 1) {
    const piece = state.board[fromIdx];
    if (!piece || piece.color !== color) continue;

    const pseudo = generatePseudoLegalMoves(state, fromIdx);
    const legal = [];
    for (const toIdxVal of pseudo) {
      const sim = applyMoveOnBoard(state.board, fromIdx, toIdxVal, state.enPassant, 'q');
      if (!isInCheck(sim.board, color)) {
        legal.push(toIdxVal);
      }
    }
    if (legal.length > 0) {
      legalMap[fromIdx] = legal;
    }
  }
  return legalMap;
}

function getLegalMoves(state) {
  if (!state || !Array.isArray(state.board) || state.status !== 'playing') {
    return {};
  }
  return getLegalMovesForColor(state, getActiveColor(state));
}

function hasAnyLegalMove(state, color) {
  for (let fromIdx = 0; fromIdx < 64; fromIdx += 1) {
    const piece = state.board[fromIdx];
    if (!piece || piece.color !== color) continue;
    const pseudo = generatePseudoLegalMoves(state, fromIdx);
    for (const toIdxVal of pseudo) {
      const sim = applyMoveOnBoard(state.board, fromIdx, toIdxVal, state.enPassant, 'q');
      if (!isInCheck(sim.board, color)) return true;
    }
  }
  return false;
}

function isInsufficientMaterial(board) {
  const minors = [];
  for (let i = 0; i < 64; i += 1) {
    const p = board[i];
    if (!p || p.type === 'k') continue;
    if (p.type === 'p' || p.type === 'r' || p.type === 'q') return false;
    minors.push({ color: p.color, type: p.type, lightSquare: (toRow(i) + toCol(i)) % 2 === 0 });
  }

  // K vs K
  if (minors.length === 0) return true;
  // K + B vs K  or  K + N vs K
  if (minors.length === 1) return true;
  // K + B vs K + B on same-colored squares
  if (
    minors.length === 2 &&
    minors[0].type === 'b' &&
    minors[1].type === 'b' &&
    minors[0].color !== minors[1].color &&
    minors[0].lightSquare === minors[1].lightSquare
  ) {
    return true;
  }
  return false;
}

function formatMoveNotation({ prevState, piece, fromIdx, toIdx: to, capturedPiece, castleSide, promotedTo, isCheck, isCheckmate }) {
  const suffix = isCheckmate ? '#' : isCheck ? '+' : '';
  if (castleSide === 'K') return `O-O${suffix}`;
  if (castleSide === 'Q') return `O-O-O${suffix}`;

  const fromSq = idxToSquare(fromIdx);
  const toSq = idxToSquare(to);
  const promoSuffix = promotedTo ? `=${promotedTo.toUpperCase()}` : '';

  if (piece.type === 'p') {
    if (capturedPiece) {
      return `${fromSq[0]}x${toSq}${promoSuffix}${suffix}`;
    }
    return `${fromSq}→${toSq}${promoSuffix}${suffix}`;
  }

  const pieceLetter = piece.type.toUpperCase();
  // Check minimal disambiguation if another piece of same color & type can also legally reach `to`
  const legal = getLegalMovesForColor(prevState, piece.color);
  const peers = [];
  for (const [fKey, targets] of Object.entries(legal)) {
    const fIdx = Number(fKey);
    if (fIdx === fromIdx) continue;
    const other = prevState.board[fIdx];
    if (other && other.color === piece.color && other.type === piece.type && targets.includes(to)) {
      peers.push(fIdx);
    }
  }
  let disambig = '';
  if (peers.length > 0) {
    const sameFile = peers.some((p) => toCol(p) === toCol(fromIdx));
    const sameRank = peers.some((p) => toRow(p) === toRow(fromIdx));
    if (!sameFile) {
      disambig = fromSq[0];
    } else if (!sameRank) {
      disambig = fromSq[1];
    } else {
      disambig = fromSq;
    }
  }

  return `${pieceLetter}${disambig}${capturedPiece ? 'x' : ''}${toSq}${promoSuffix}${suffix}`;
}

function updateCastlingRights(castling, piece, fromIdx, toIdxVal) {
  const next = {
    wK: Boolean(castling?.wK),
    wQ: Boolean(castling?.wQ),
    bK: Boolean(castling?.bK),
    bQ: Boolean(castling?.bQ),
  };

  if (piece.type === 'k') {
    if (piece.color === 'w') {
      next.wK = false;
      next.wQ = false;
    } else {
      next.bK = false;
      next.bQ = false;
    }
  }

  if (fromIdx === 63 || toIdxVal === 63) next.wK = false;
  if (fromIdx === 56 || toIdxVal === 56) next.wQ = false;
  if (fromIdx === 7 || toIdxVal === 7) next.bK = false;
  if (fromIdx === 0 || toIdxVal === 0) next.bQ = false;

  return next;
}

function validateSettings(raw) {
  if (raw && (raw.showHints === false || raw.showHints === 'false')) {
    return { showHints: false };
  }
  return { showHints: true };
}

function initState({ starterSeat } = {}) {
  const whiteSeat = starterSeat === 1 ? 1 : 0;
  const blackSeat = whiteSeat === 0 ? 1 : 0;
  return {
    board: createInitialBoard(),
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    enPassant: null,
    halfMoveClock: 0,
    history: [],
    captured: { w: [], b: [] },
    inCheck: false,
    checkKingIdx: null,
    lastMove: null,
    turnColor: 'w',
    turnSeat: whiteSeat,
    whiteSeat,
    blackSeat,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    finishReason: '',
    summary: '',
  };
}

function handleAction({ state, seat, action, payload, players } = {}) {
  if (!state || state.status !== 'playing') {
    return { error: 'Game is already over.' };
  }
  if (seat !== 0 && seat !== 1) {
    return { error: 'Invalid player seat.' };
  }

  const whiteSeat = getWhiteSeat(state);
  const blackSeat = getBlackSeat(state);
  const opponentSeat = seat === 0 ? 1 : 0;

  if (action === 'resign') {
    const resignerName = getPlayerName(players, seat);
    const winnerName = getPlayerName(players, opponentSeat);
    const summary = `${resignerName} resigned — ${winnerName} wins!`;
    const nextState = {
      ...state,
      board: cloneBoard(state.board),
      castling: { ...(state.castling || {}) },
      history: Array.isArray(state.history) ? state.history.slice() : [],
      captured: {
        w: Array.isArray(state.captured?.w) ? state.captured.w.slice() : [],
        b: Array.isArray(state.captured?.b) ? state.captured.b.slice() : [],
      },
      status: 'finished',
      turnSeat: null,
      winnerSeat: opponentSeat,
      isTie: false,
      finishReason: 'resign',
      summary,
      whiteSeat,
      blackSeat,
    };

    return {
      state: nextState,
      finished: true,
      undoable: false,
      result: {
        winnerSeat: opponentSeat,
        isTie: false,
        summary,
        finishReason: 'resign',
      },
      event: { type: 'resign', seat },
    };
  }

  if (action !== 'move') {
    return { error: 'Unknown Chess action.' };
  }

  if (state.turnSeat !== seat) {
    return { error: 'Wait for your turn.' };
  }

  const from = payload && typeof payload.from === 'number' ? payload.from : Number(payload?.from);
  const to = payload && typeof payload.to === 'number' ? payload.to : Number(payload?.to);
  if (!isValidIdx(from) || !isValidIdx(to) || from === to) {
    return { error: 'Invalid move coordinates.' };
  }

  const activeColor = getActiveColor(state);
  const piece = state.board[from];
  if (!piece || piece.color !== activeColor) {
    return { error: 'Select one of your own pieces.' };
  }

  const isPromotion = piece.type === 'p' && (toRow(to) === 0 || toRow(to) === 7);
  let promotionType = null;
  if (isPromotion) {
    if (payload && payload.promotion !== undefined && payload.promotion !== null && payload.promotion !== '') {
      const normalizedPromo = String(payload.promotion).toLowerCase();
      if (!PROMOTION_TYPES.includes(normalizedPromo)) {
        return { error: 'Invalid promotion piece.' };
      }
      promotionType = normalizedPromo;
    } else {
      promotionType = 'q';
    }
  }

  const pseudo = generatePseudoLegalMoves(state, from);
  if (!pseudo.includes(to)) {
    return { error: 'Illegal move.' };
  }

  const applied = applyMoveOnBoard(state.board, from, to, state.enPassant, promotionType);
  if (isInCheck(applied.board, activeColor)) {
    return { error: 'You cannot leave your king in check.' };
  }

  const nextColor = opponentColor(activeColor);
  const nextCastling = updateCastlingRights(state.castling, piece, from, to);
  const nextEnPassant =
    piece.type === 'p' && Math.abs(toRow(to) - toRow(from)) === 2
      ? toIdx((toRow(from) + toRow(to)) / 2, toCol(from))
      : null;

  const isResetHalfMove = piece.type === 'p' || Boolean(applied.capturedPiece);
  const nextHalfMoveClock = isResetHalfMove ? 0 : (state.halfMoveClock || 0) + 1;

  const prevCapturedW = Array.isArray(state.captured?.w) ? state.captured.w : [];
  const prevCapturedB = Array.isArray(state.captured?.b) ? state.captured.b : [];
  const nextCaptured = {
    w: prevCapturedW.slice(),
    b: prevCapturedB.slice(),
  };
  if (applied.capturedPiece) {
    nextCaptured[activeColor].push(applied.capturedPiece.type);
  }

  const nextInCheck = isInCheck(applied.board, nextColor);
  const nextCheckKingIdx = nextInCheck ? findKing(applied.board, nextColor) : null;

  const tempNextState = {
    board: applied.board,
    castling: nextCastling,
    enPassant: nextEnPassant,
    turnColor: nextColor,
    turnSeat: seatForColor({ whiteSeat, blackSeat }, nextColor),
    whiteSeat,
    blackSeat,
    status: 'playing',
  };

  const oppHasMoves = hasAnyLegalMove(tempNextState, nextColor);
  const isCheckmate = nextInCheck && !oppHasMoves;
  const isStalemate = !nextInCheck && !oppHasMoves;
  const isDrawInsufficient = !isCheckmate && !isStalemate && isInsufficientMaterial(applied.board);
  const isDrawFifty = !isCheckmate && !isStalemate && !isDrawInsufficient && nextHalfMoveClock >= 100;

  const notation = formatMoveNotation({
    prevState: state,
    piece,
    fromIdx: from,
    toIdx: to,
    capturedPiece: applied.capturedPiece,
    castleSide: applied.castleSide,
    promotedTo: applied.promotedTo,
    isCheck: nextInCheck,
    isCheckmate,
  });

  const nextHistory = Array.isArray(state.history) ? state.history.slice() : [];
  nextHistory.push(notation);

  const nextState = {
    ...state,
    board: applied.board,
    castling: nextCastling,
    enPassant: nextEnPassant,
    halfMoveClock: nextHalfMoveClock,
    history: nextHistory,
    captured: nextCaptured,
    inCheck: nextInCheck,
    checkKingIdx: nextCheckKingIdx,
    lastMove: { from, to },
    turnColor: nextColor,
    turnSeat: seatForColor({ whiteSeat, blackSeat }, nextColor),
    whiteSeat,
    blackSeat,
    status: 'playing',
    winnerSeat: null,
    isTie: false,
    finishReason: '',
    summary: '',
  };

  const event = {
    type: 'move',
    seat,
    from,
    to,
    notation,
    capture: Boolean(applied.capturedPiece),
    castle: applied.castleSide,
    enPassant: applied.isEnPassant,
    promotion: applied.promotedTo,
    check: nextInCheck,
    checkmate: isCheckmate,
  };

  if (isCheckmate) {
    const winnerName = getPlayerName(players, seat);
    const summary = `${winnerName} wins by checkmate!`;
    nextState.status = 'finished';
    nextState.turnSeat = null;
    nextState.winnerSeat = seat;
    nextState.isTie = false;
    nextState.finishReason = 'checkmate';
    nextState.summary = summary;
    return {
      state: nextState,
      finished: true,
      result: {
        winnerSeat: seat,
        isTie: false,
        summary,
        finishReason: 'checkmate',
      },
      event,
    };
  }

  if (isStalemate) {
    const summary = "Stalemate — it's a draw!";
    nextState.status = 'finished';
    nextState.turnSeat = null;
    nextState.winnerSeat = null;
    nextState.isTie = true;
    nextState.finishReason = 'stalemate';
    nextState.summary = summary;
    return {
      state: nextState,
      finished: true,
      result: {
        winnerSeat: null,
        isTie: true,
        summary,
        finishReason: 'stalemate',
      },
      event,
    };
  }

  if (isDrawInsufficient) {
    const summary = 'Draw — insufficient material.';
    nextState.status = 'finished';
    nextState.turnSeat = null;
    nextState.winnerSeat = null;
    nextState.isTie = true;
    nextState.finishReason = 'insufficient_material';
    nextState.summary = summary;
    return {
      state: nextState,
      finished: true,
      result: {
        winnerSeat: null,
        isTie: true,
        summary,
        finishReason: 'insufficient_material',
      },
      event,
    };
  }

  if (isDrawFifty) {
    const summary = 'Draw — 50-move rule.';
    nextState.status = 'finished';
    nextState.turnSeat = null;
    nextState.winnerSeat = null;
    nextState.isTie = true;
    nextState.finishReason = 'fifty_move';
    nextState.summary = summary;
    return {
      state: nextState,
      finished: true,
      result: {
        winnerSeat: null,
        isTie: true,
        summary,
        finishReason: 'fifty_move',
      },
      event,
    };
  }

  return {
    state: nextState,
    finished: false,
    event,
  };
}

function serializeForPlayer(state, seat, players, settings) {
  if (!state) return null;
  const whiteSeat = getWhiteSeat(state);
  const blackSeat = getBlackSeat(state);
  const activeColor = getActiveColor(state);
  const inCheck = typeof state.inCheck === 'boolean' ? state.inCheck : isInCheck(state.board, activeColor);
  const checkKingIdx = inCheck
    ? (isValidIdx(state.checkKingIdx) ? state.checkKingIdx : findKing(state.board, activeColor))
    : null;

  const isActivePlayer = state.status === 'playing' && seat === state.turnSeat;
  const legalMoves = isActivePlayer ? getLegalMoves(state) : {};

  return {
    ...state,
    whiteSeat,
    blackSeat,
    turnColor: activeColor,
    inCheck,
    checkKingIdx,
    legalMoves,
    history: Array.isArray(state.history) ? state.history : [],
    captured: state.captured || { w: [], b: [] },
    lastMove: state.lastMove || null,
    showHints: settings ? settings.showHints !== false : true,
  };
}

module.exports = {
  id: 'chess',
  meta: {
    id: 'chess',
    name: 'Chess',
    tagline: 'Timeless strategy with undo & checkmate alerts',
    description: 'Full legal Chess with castling, en passant, pawn promotion, checkmate & stalemate detection.',
    icon: '♟️',
    accent: 'plum',
    category: ['Board', 'Strategy', 'Classic'],
    duration: '10–25 min',
    players: '2 Players',
    supportsUndo: true,
    supportsTimer: true,
    order: 9,
  },
  defaultSettings: { showHints: true },
  settingSchema: [
    {
      key: 'showHints',
      label: 'Move Hints',
      options: [
        { value: true, label: 'Show Legal Dots' },
        { value: false, label: 'No Hints' },
      ],
    },
  ],
  validateSettings,
  initState,
  handleAction,
  serializeForPlayer,
  getLegalMoves,
};
