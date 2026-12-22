const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'];
const SVG_NS = 'http://www.w3.org/2000/svg';

let rootEl = null;
let ui = null;
let lastHandledCallKey = null;
let lastAnimatedCallKey = null;
let pendingCallNumber = null;
let renderedBoardKey = null;
let prevCrossedNumbers = new Set();
let prevCompletedLineIds = new Set();
let prevEarnedStampCount = 0;
let prevPartnerStampCount = 0;

function getPlayerInfo(players, seat) {
  return players?.[seat] || { seat, name: `Player ${seat + 1}`, avatar: seat === 0 ? '🦊' : '🐰' };
}

function stampLabels(targetLines) {
  if (targetLines <= 5) {
    return BINGO_LETTERS.slice(0, Math.max(1, targetLines));
  }
  return Array.from({ length: targetLines }, (_, i) => String(i + 1));
}

function buildCallerMap(state) {
  const map = new Map();
  if (Array.isArray(state.callHistory) && state.callHistory.length > 0) {
    for (const entry of state.callHistory) {
      map.set(entry.number, entry.bySeat);
    }
    return map;
  }
  const starter = state.starterSeat ?? 0;
  const called = state.calledNumbers || [];
  for (let i = 0; i < called.length; i += 1) {
    const seat = i % 2 === 0 ? starter : starter === 0 ? 1 : 0;
    map.set(called[i], seat);
  }
  if (state.lastCall && typeof state.lastCall.number === 'number') {
    map.set(state.lastCall.number, state.lastCall.bySeat);
  }
  return map;
}

function computeLineCoords(line, gridSize) {
  const center = (idx) => ((idx + 0.5) / gridSize) * 100;
  const pad = (100 / gridSize) * 0.24;
  const diagPad = (100 / gridSize) * 0.21;

  if (line.type === 'row') {
    const y = center(line.index);
    return {
      x1: center(0) - pad,
      y1: y,
      x2: center(gridSize - 1) + pad,
      y2: y,
    };
  }
  if (line.type === 'col') {
    const x = center(line.index);
    return {
      x1: x,
      y1: center(0) - pad,
      x2: x,
      y2: center(gridSize - 1) + pad,
    };
  }
  if (line.id === 'diag-main') {
    return {
      x1: center(0) - diagPad,
      y1: center(0) - diagPad,
      x2: center(gridSize - 1) + diagPad,
      y2: center(gridSize - 1) + diagPad,
    };
  }
  return {
    x1: center(gridSize - 1) + diagPad,
    y1: center(0) - diagPad,
    x2: center(0) - diagPad,
    y2: center(gridSize - 1) + diagPad,
  };
}

function renderLinesOverlay(svgEl, completedLines, gridSize, knownIds = null) {
  const lines = completedLines || [];
  const nextIds = new Set(lines.map((l) => l.id));

  // Remove stale lines (e.g., new round)
  Array.from(svgEl.querySelectorAll('line[data-line-id]')).forEach((el) => {
    if (!nextIds.has(el.dataset.lineId)) el.remove();
  });

  if (lines.length === 0) {
    svgEl.innerHTML = '';
    return;
  }

  const strokeWidth = gridSize === 9 ? 1.85 : 2.9;

  for (const line of lines) {
    let svgLine = svgEl.querySelector(`line[data-line-id="${line.id}"]`);
    const isFresh = knownIds ? !knownIds.has(line.id) : true;
    const { x1, y1, x2, y2 } = computeLineCoords(line, gridSize);
    const length = Math.hypot(x2 - x1, y2 - y1);

    if (!svgLine) {
      svgLine = document.createElementNS(SVG_NS, 'line');
      svgLine.dataset.lineId = line.id;
      svgLine.setAttribute('class', `bg-completed-line${isFresh ? ' is-drawing' : ''}`);
      svgLine.setAttribute('stroke-width', String(strokeWidth));
      svgLine.setAttribute('x1', x1.toFixed(2));
      svgLine.setAttribute('y1', y1.toFixed(2));
      svgLine.setAttribute('x2', x2.toFixed(2));
      svgLine.setAttribute('y2', y2.toFixed(2));
      svgLine.style.setProperty('--line-len', length.toFixed(2));
      svgEl.appendChild(svgLine);
    }
  }
}

function buildShell(container) {
  container.innerHTML = `
    <div class="bg-root">
      <!-- Unified Turn + Last Call Banner -->
      <div class="bg-status-banner" data-el="statusBanner">
        <div class="bg-turn-area">
          <span class="bg-turn-badge" data-el="turnBadge">Your Turn</span>
          <p class="bg-turn-instruction" data-el="turnInstruction">Tap any uncrossed number on your grid to shout it!</p>
        </div>

        <div class="bg-last-call-area">
          <div class="bg-last-call-ball is-empty" data-el="lastCallBall">—</div>
          <span class="bg-last-call-note" data-el="lastCallNote">Waiting for first call</span>
        </div>
      </div>

      <!-- Playing Stage: 2-column Board + Side Panel -->
      <div class="bg-board-stage" data-el="playingStage">
        <div class="bg-board-card">
          <div class="bg-board-header">
            <div class="bg-bingo-stamps" data-el="bingoStamps" aria-label="Your completed lines progress"></div>
            <div class="bg-rules-mini" data-el="rulesMini">5×5 · 1–25 · 5 lines</div>
          </div>

          <div class="bg-mobile-partner-strip" data-el="mobilePartnerStrip">
            <span class="bg-mobile-partner-label" data-el="mobilePartnerLabel">Partner</span>
            <div class="bg-partner-stamps is-inline" data-el="mobilePartnerStamps" aria-label="Partner completed lines progress"></div>
            <span class="bg-mini-pill" data-el="mobilePartnerCount">0 / 5</span>
          </div>

          <div class="bg-board-wrap">
            <div class="bg-grid" data-el="myBoard" role="grid" aria-label="Your Bingo Board"></div>
            <svg class="bg-lines-overlay" data-el="myLinesOverlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"></svg>
          </div>
        </div>

        <aside class="bg-side-panel">
          <div class="bg-compact-card bg-partner-card">
            <div class="bg-compact-head">
              <span class="bg-card-label" data-el="partnerCardTitle">Partner's Progress</span>
              <span class="bg-mini-pill" data-el="partnerLineCount">0 / 5</span>
            </div>
            <div class="bg-partner-stamps" data-el="partnerStamps"></div>
            <div class="bg-meter-track">
              <div class="bg-meter-fill" data-el="partnerMeterFill" style="width: 0%"></div>
            </div>
            <div class="bg-meter-caption" data-el="partnerMeterCaption">0 of 25 numbers crossed</div>
          </div>

          <div class="bg-compact-card bg-history-card">
            <div class="bg-compact-head">
              <span class="bg-card-label">Called Numbers</span>
              <span class="bg-mini-pill is-neutral" data-el="historyCount">0 called</span>
            </div>
            <div class="bg-history-list" data-el="historyList">
              <span class="bg-history-empty">No numbers shouted yet.</span>
            </div>
          </div>
        </aside>
      </div>

      <!-- End of Round: Side-by-side Board Reveal -->
      <div class="bg-reveal-section hidden" data-el="revealSection">
        <div class="bg-reveal-heading">Side-by-Side Board Reveal</div>
        <div class="bg-reveal-grid">
          <div class="bg-board-card bg-reveal-card" data-el="revealMeCard">
            <div class="bg-reveal-head">
              <div class="bg-reveal-title-wrap">
                <strong data-el="revealMeTitle">Your Board</strong>
                <span class="bg-win-badge hidden" data-el="revealMeBadge">BINGO</span>
              </div>
              <span class="bg-reveal-lines-pill" data-el="revealMeLines">0 lines</span>
            </div>
            <div class="bg-board-wrap bg-reveal-wrap">
              <div class="bg-grid is-readonly" data-el="revealMeBoard"></div>
              <svg class="bg-lines-overlay" data-el="revealMeOverlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"></svg>
            </div>
          </div>

          <div class="bg-board-card bg-reveal-card" data-el="revealPartnerCard">
            <div class="bg-reveal-head">
              <div class="bg-reveal-title-wrap">
                <strong data-el="revealPartnerTitle">Partner's Board</strong>
                <span class="bg-win-badge hidden" data-el="revealPartnerBadge">BINGO</span>
              </div>
              <span class="bg-reveal-lines-pill" data-el="revealPartnerLines">0 lines</span>
            </div>
            <div class="bg-board-wrap bg-reveal-wrap">
              <div class="bg-grid is-readonly" data-el="revealPartnerBoard"></div>
              <svg class="bg-lines-overlay" data-el="revealPartnerOverlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"></svg>
            </div>
          </div>
        </div>

        <div class="bg-compact-card bg-history-card bg-reveal-history">
          <div class="bg-compact-head">
            <span class="bg-card-label">Called Numbers</span>
            <span class="bg-mini-pill is-neutral" data-el="revealHistoryCount">0 called</span>
          </div>
          <div class="bg-history-list" data-el="revealHistoryList"></div>
        </div>
      </div>
    </div>
  `;

  const q = (name) => container.querySelector(`[data-el="${name}"]`);
  return {
    root: container.querySelector('.bg-root'),
    statusBanner: q('statusBanner'),
    turnBadge: q('turnBadge'),
    turnInstruction: q('turnInstruction'),
    lastCallBall: q('lastCallBall'),
    lastCallNote: q('lastCallNote'),

    playingStage: q('playingStage'),
    bingoStamps: q('bingoStamps'),
    rulesMini: q('rulesMini'),
    mobilePartnerLabel: q('mobilePartnerLabel'),
    mobilePartnerStamps: q('mobilePartnerStamps'),
    mobilePartnerCount: q('mobilePartnerCount'),
    myBoard: q('myBoard'),
    myLinesOverlay: q('myLinesOverlay'),

    partnerCardTitle: q('partnerCardTitle'),
    partnerLineCount: q('partnerLineCount'),
    partnerStamps: q('partnerStamps'),
    partnerMeterFill: q('partnerMeterFill'),
    partnerMeterCaption: q('partnerMeterCaption'),
    historyCount: q('historyCount'),
    historyList: q('historyList'),

    revealSection: q('revealSection'),
    revealMeCard: q('revealMeCard'),
    revealMeTitle: q('revealMeTitle'),
    revealMeBadge: q('revealMeBadge'),
    revealMeLines: q('revealMeLines'),
    revealMeBoard: q('revealMeBoard'),
    revealMeOverlay: q('revealMeOverlay'),
    revealPartnerCard: q('revealPartnerCard'),
    revealPartnerTitle: q('revealPartnerTitle'),
    revealPartnerBadge: q('revealPartnerBadge'),
    revealPartnerLines: q('revealPartnerLines'),
    revealPartnerBoard: q('revealPartnerBoard'),
    revealPartnerOverlay: q('revealPartnerOverlay'),
    revealHistoryCount: q('revealHistoryCount'),
    revealHistoryList: q('revealHistoryList'),
  };
}

function renderHistoryInto(listEl, countEl, state, mySeat, callerMap) {
  const called = state.calledNumbers || [];
  countEl.textContent = `${called.length} / ${state.maxNumber}`;
  listEl.innerHTML = '';

  if (called.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'bg-history-empty';
    empty.textContent = 'No numbers shouted yet.';
    listEl.appendChild(empty);
    return;
  }

  for (let i = called.length - 1; i >= 0; i -= 1) {
    const num = called[i];
    const callerSeat = callerMap.get(num);
    const byPartner = typeof callerSeat === 'number' && callerSeat !== mySeat;
    const chip = document.createElement('span');
    chip.className = `bg-history-chip${byPartner ? ' is-by-partner' : ''}${i === called.length - 1 ? ' is-latest' : ''}`;
    const dot = document.createElement('i');
    chip.appendChild(dot);
    chip.appendChild(document.createTextNode(String(num)));
    listEl.appendChild(chip);
  }
}

function renderStaticRevealBoard({ gridEl, overlayEl, board, crossedNumbers, completedLines, gridSize, lastCall, mySeat, callerMap }) {
  const crossedSet = new Set(crossedNumbers || []);
  const lineCellSet = new Set();
  for (const line of completedLines || []) {
    for (const idx of line.cells || []) lineCellSet.add(idx);
  }

  gridEl.style.gridTemplateColumns = `repeat(${gridSize}, minmax(0, 1fr))`;
  gridEl.style.gridTemplateRows = `repeat(${gridSize}, minmax(0, 1fr))`;
  gridEl.classList.toggle('is-size-9', gridSize === 9);
  gridEl.innerHTML = '';

  (board || []).forEach((num, idx) => {
    const cell = document.createElement('div');
    cell.className = 'bg-cell';
    cell.textContent = String(num);
    cell.setAttribute('aria-label', crossedSet.has(num) ? `Number ${num} crossed` : `Number ${num}`);

    if (crossedSet.has(num)) {
      cell.classList.add('is-crossed');
      const callerSeat = callerMap.get(num);
      if (typeof callerSeat === 'number' && callerSeat !== mySeat) {
        cell.classList.add('is-by-partner');
      }
      if (lineCellSet.has(idx)) {
        cell.classList.add('is-in-line');
      }
      if (lastCall && lastCall.number === num) {
        cell.classList.add('is-last-hit');
      }
    }
    gridEl.appendChild(cell);
  });

  renderLinesOverlay(overlayEl, completedLines, gridSize, null);
}

function updateLiveBoard({ state, myBoard, myCrossedSet, myLines, isMyTurn, mySeat, callerMap, ctx }) {
  const gridSize = state.gridSize;
  const boardKey = `${state.roundNumber || 1}:${gridSize}:${myBoard.join(',')}`;
  const isFreshBoard = renderedBoardKey !== boardKey;
  const lineCellSet = new Set();
  for (const line of myLines) {
    for (const idx of line.cells || []) lineCellSet.add(idx);
  }

  const gridEl = ui.myBoard;
  gridEl.style.gridTemplateColumns = `repeat(${gridSize}, minmax(0, 1fr))`;
  gridEl.style.gridTemplateRows = `repeat(${gridSize}, minmax(0, 1fr))`;
  gridEl.classList.toggle('is-size-9', gridSize === 9);
  gridEl.classList.toggle('is-my-turn', Boolean(isMyTurn && pendingCallNumber === null));

  if (isFreshBoard) {
    renderedBoardKey = boardKey;
    prevCrossedNumbers = new Set();
    prevCompletedLineIds = new Set();
    prevEarnedStampCount = 0;
    prevPartnerStampCount = 0;
    gridEl.innerHTML = '';
    const shouldDeal = (state.calledNumbers || []).length === 0;

    myBoard.forEach((num, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bg-cell';
      btn.dataset.num = String(num);
      btn.dataset.idx = String(idx);
      btn.textContent = String(num);
      btn.setAttribute('role', 'gridcell');

      if (shouldDeal) {
        btn.classList.add('is-deal-in');
        const delayMs = Math.min(idx * (gridSize === 9 ? 6 : 16), 360);
        btn.style.animationDelay = `${delayMs}ms`;
      }

      btn.addEventListener('click', () => {
        if (btn.disabled || pendingCallNumber !== null) return;
        const n = Number(btn.dataset.num);
        pendingCallNumber = n;
        btn.classList.add('is-sending');
        ctx.audio?.click?.();
        ctx.haptics?.(14);
        Promise.resolve(ctx.sendAction('call', { number: n })).finally(() => {
          if (pendingCallNumber === n) {
            pendingCallNumber = null;
            btn.classList.remove('is-sending');
          }
        });
      });

      gridEl.appendChild(btn);
    });
  }

  const lastNum = state.lastCall?.number ?? null;
  const cells = gridEl.querySelectorAll('.bg-cell');

  cells.forEach((btn) => {
    const num = Number(btn.dataset.num);
    const idx = Number(btn.dataset.idx);
    const isCrossed = myCrossedSet.has(num);
    const wasCrossed = prevCrossedNumbers.has(num);
    const isInLine = lineCellSet.has(idx);
    const isLastHit = isCrossed && lastNum === num;
    const callerSeat = callerMap.get(num);
    const byPartner = typeof callerSeat === 'number' && callerSeat !== mySeat;

    btn.classList.toggle('is-crossed', isCrossed);
    btn.classList.toggle('is-by-partner', isCrossed && byPartner);
    btn.classList.toggle('is-in-line', isCrossed && isInLine);
    btn.classList.toggle('is-last-hit', isLastHit);

    if (isCrossed && !wasCrossed && !isFreshBoard) {
      btn.classList.remove('is-just-crossed');
      void btn.offsetWidth;
      btn.classList.add('is-just-crossed');
    } else if (!isCrossed) {
      btn.classList.remove('is-just-crossed');
    }

    if (pendingCallNumber !== num) {
      btn.classList.remove('is-sending');
    }

    btn.disabled = isCrossed || !isMyTurn || pendingCallNumber !== null;
    btn.setAttribute('aria-label', isCrossed ? `Number ${num} crossed` : `Call number ${num}`);
  });

  renderLinesOverlay(ui.myLinesOverlay, myLines, gridSize, isFreshBoard ? null : prevCompletedLineIds);

  prevCrossedNumbers = new Set(myCrossedSet);
  prevCompletedLineIds = new Set(myLines.map((l) => l.id));
}

function renderView(state, ctx) {
  if (!rootEl || !ui || !state) return;

  const mySeat = ctx.mySeat ?? state.viewerSeat ?? 0;
  const partnerSeat = mySeat === 0 ? 1 : 0;
  const players = ctx.players || [];
  const me = getPlayerInfo(players, mySeat);
  const partner = getPlayerInfo(players, partnerSeat);

  const isPlaying = state.status === 'playing';
  const isFinished = state.status === 'finished';
  const isMyTurn = isPlaying && state.turnSeat === mySeat;

  ui.root.className = `bg-root bg-me-${mySeat} bg-size-${state.gridSize}`;

  const callerMap = buildCallerMap(state);
  const myView = state.players?.[mySeat] || {
    seat: mySeat,
    board: state.board || state.boards?.[mySeat] || [],
    crossedNumbers: state.myCrossedNumbers || state.crossedNumbers?.[mySeat] || [],
    completedLines: state.myCompletedLines || state.completedLines?.[mySeat] || [],
    completedLinesCount: (state.myCompletedLines || state.completedLines?.[mySeat] || []).length,
  };
  const partnerView = state.partner || state.players?.[partnerSeat] || {};

  const myBoard = myView.board || state.board || state.boards?.[mySeat] || [];
  const myCrossedSet = new Set(myView.crossedNumbers || state.myCrossedNumbers || []);
  const myLines = myView.completedLines || state.myCompletedLines || [];
  const lc = state.lastCall;

  // 1. Unified Turn + Last Call Status Banner
  ui.statusBanner.classList.toggle('is-my-turn', isPlaying && isMyTurn);
  ui.statusBanner.classList.toggle('is-partner-turn', isPlaying && !isMyTurn);
  ui.statusBanner.classList.toggle('is-finished', isFinished);
  ui.statusBanner.classList.toggle('is-win', isFinished && (state.isTie || state.winnerSeat === mySeat));

  if (isFinished) {
    if (state.isTie) {
      ui.turnBadge.textContent = '🤝 Double BINGO';
      ui.turnInstruction.textContent = state.summary || `Both hit ${state.targetLines} lines on the exact same call!`;
    } else if (state.winnerSeat === mySeat) {
      ui.turnBadge.textContent = '🎉 BINGO! You Win';
      ui.turnInstruction.textContent = state.summary || 'Both boards are revealed side-by-side below.';
    } else {
      ui.turnBadge.textContent = `✨ ${partner.name} Hit BINGO`;
      ui.turnInstruction.textContent = state.summary || 'Check out both revealed boards below.';
    }
  } else if (isMyTurn) {
    ui.turnBadge.textContent = 'Your Turn';
    ui.turnInstruction.textContent = 'Tap any uncrossed number on your grid to shout it!';
  } else {
    ui.turnBadge.textContent = `${partner.name}'s Turn`;
    ui.turnInstruction.textContent = `Waiting for ${partner.avatar ? `${partner.avatar} ` : ''}${partner.name} to call a number…`;
  }

  // Last Call Ball & Contextual Note
  if (!lc) {
    ui.lastCallBall.className = 'bg-last-call-ball is-empty';
    ui.lastCallBall.textContent = '—';
    ui.lastCallNote.textContent = isMyTurn
      ? 'You make the opening call!'
      : `${partner.name} makes the opening call!`;
  } else {
    const byMe = lc.bySeat === mySeat;
    const hitMe = Boolean(lc.hits?.[mySeat]);
    const hitPartner = Boolean(lc.hits?.[partnerSeat]);
    const callKey = `${lc.number}:${lc.timestamp || ''}`;
    const isFreshCall = callKey !== lastAnimatedCallKey;

    ui.lastCallBall.className = `bg-last-call-ball${byMe ? '' : ' is-by-partner'}`;
    ui.lastCallBall.textContent = String(lc.number);
    if (isFreshCall) {
      void ui.lastCallBall.offsetWidth;
      ui.lastCallBall.classList.add('is-pop');
      lastAnimatedCallKey = callKey;
    }

    if (byMe) {
      ui.lastCallNote.textContent = hitPartner
        ? `You called ${lc.number} · Crossed on both!`
        : `You called ${lc.number} · Not on ${partner.name}'s grid`;
    } else {
      ui.lastCallNote.textContent = hitMe
        ? `${lc.byName || partner.name} called ${lc.number} · Auto-crossed!`
        : `${lc.byName || partner.name} called ${lc.number} · Not on your grid`;
    }
  }

  // 2. Playing vs Finished Reveal View
  ui.playingStage.classList.toggle('hidden', isFinished);
  ui.revealSection.classList.toggle('hidden', !isFinished);

  if (isFinished) {
    const myBoardFinal = state.boards?.[mySeat] || myBoard;
    const partnerBoardFinal = state.boards?.[partnerSeat] || partnerView.board || [];
    const myCrossedFinal = state.crossedNumbers?.[mySeat] || myView.crossedNumbers || [];
    const partnerCrossedFinal = state.crossedNumbers?.[partnerSeat] || partnerView.crossedNumbers || [];
    const myLinesFinal = state.completedLines?.[mySeat] || myLines;
    const partnerLinesFinal = state.completedLines?.[partnerSeat] || partnerView.completedLines || [];

    const meWon = state.isTie || state.winnerSeat === mySeat;
    const partnerWon = state.isTie || state.winnerSeat === partnerSeat;

    ui.revealMeCard.classList.toggle('is-winner', meWon);
    ui.revealPartnerCard.classList.toggle('is-winner', partnerWon);

    ui.revealMeTitle.textContent = `${me.avatar ? `${me.avatar} ` : ''}${me.name} (You)`;
    ui.revealMeLines.textContent = `${myLinesFinal.length} ${myLinesFinal.length === 1 ? 'line' : 'lines'}`;
    ui.revealMeBadge.classList.toggle('hidden', !meWon);
    ui.revealMeBadge.classList.toggle('is-tie', Boolean(state.isTie));
    ui.revealMeBadge.textContent = state.isTie ? 'TIE' : 'BINGO';

    ui.revealPartnerTitle.textContent = `${partner.avatar ? `${partner.avatar} ` : ''}${partner.name}`;
    ui.revealPartnerLines.textContent = `${partnerLinesFinal.length} ${partnerLinesFinal.length === 1 ? 'line' : 'lines'}`;
    ui.revealPartnerBadge.classList.toggle('hidden', !partnerWon);
    ui.revealPartnerBadge.classList.toggle('is-tie', Boolean(state.isTie));
    ui.revealPartnerBadge.textContent = state.isTie ? 'TIE' : 'BINGO';

    renderStaticRevealBoard({
      gridEl: ui.revealMeBoard,
      overlayEl: ui.revealMeOverlay,
      board: myBoardFinal,
      crossedNumbers: myCrossedFinal,
      completedLines: myLinesFinal,
      gridSize: state.gridSize,
      lastCall: lc,
      mySeat,
      callerMap,
    });

    renderStaticRevealBoard({
      gridEl: ui.revealPartnerBoard,
      overlayEl: ui.revealPartnerOverlay,
      board: partnerBoardFinal,
      crossedNumbers: partnerCrossedFinal,
      completedLines: partnerLinesFinal,
      gridSize: state.gridSize,
      lastCall: lc,
      mySeat,
      callerMap,
    });

    renderHistoryInto(ui.revealHistoryList, ui.revealHistoryCount, state, mySeat, callerMap);
    return;
  }

  // Playing Mode: Stamps + Rules pill
  const labels = stampLabels(state.targetLines);
  const earnedCount = myLines.length;
  ui.bingoStamps.innerHTML = '';
  labels.forEach((lbl, idx) => {
    const s = document.createElement('span');
    const isEarned = idx < earnedCount;
    const isNewlyEarned = isEarned && idx >= prevEarnedStampCount;
    s.className = `bg-stamp${state.targetLines > 5 ? ' is-sm' : ''}${isEarned ? ' is-earned' : ''}${isNewlyEarned ? ' is-pop' : ''}`;
    s.textContent = lbl;
    s.setAttribute('aria-label', `${lbl}${isEarned ? ' completed' : ''}`);
    ui.bingoStamps.appendChild(s);
  });
  prevEarnedStampCount = earnedCount;

  ui.rulesMini.textContent = `${state.gridSize}×${state.gridSize} · 1–${state.maxNumber} · ${state.targetLines} ${state.targetLines === 1 ? 'line' : 'lines'}`;

  // Live Board & SVG Line Overlay
  updateLiveBoard({
    state,
    myBoard,
    myCrossedSet,
    myLines,
    isMyTurn,
    mySeat,
    callerMap,
    ctx,
  });

  // Partner Mini Progress Card (side panel + inline mobile strip)
  const partnerCrossed = partnerView.crossedCount ?? 0;
  const partnerTotal = partnerView.totalCells ?? (state.gridSize * state.gridSize);
  const partnerLinesCount = partnerView.completedLinesCount ?? 0;
  const crossedPct = partnerTotal > 0 ? Math.min(100, Math.round((partnerCrossed / partnerTotal) * 100)) : 0;

  ui.partnerCardTitle.textContent = `${partner.avatar ? `${partner.avatar} ` : ''}${partner.name}'s Progress`;
  ui.partnerLineCount.textContent = `${partnerLinesCount} / ${state.targetLines}`;
  ui.mobilePartnerLabel.textContent = `${partner.avatar ? `${partner.avatar} ` : ''}${partner.name}`;
  ui.mobilePartnerCount.textContent = `${partnerLinesCount} / ${state.targetLines}`;

  const renderPartnerStampsInto = (target) => {
    target.innerHTML = '';
    labels.forEach((lbl, idx) => {
      const p = document.createElement('span');
      const isEarned = idx < partnerLinesCount;
      const isNewlyEarned = isEarned && idx >= prevPartnerStampCount;
      p.className = `bg-p-stamp${state.targetLines > 5 ? ' is-sm' : ''}${isEarned ? ' is-earned' : ''}${isNewlyEarned ? ' is-pop' : ''}`;
      p.textContent = lbl;
      p.setAttribute('aria-label', `${partner.name} ${lbl}${isEarned ? ' completed' : ''}`);
      target.appendChild(p);
    });
  };

  renderPartnerStampsInto(ui.partnerStamps);
  renderPartnerStampsInto(ui.mobilePartnerStamps);
  prevPartnerStampCount = partnerLinesCount;

  ui.partnerMeterFill.style.width = `${crossedPct}%`;
  ui.partnerMeterCaption.textContent = `${partnerCrossed} of ${partnerTotal} numbers crossed`;

  // Called Numbers History
  renderHistoryInto(ui.historyList, ui.historyCount, state, mySeat, callerMap);
}

function playCallAudioAndToasts(state, event, ctx) {
  const last = event?.lastCall || state?.lastCall;
  if (!last || event?.type !== 'call') return;
  const marker = `${last.number}:${last.timestamp || ''}`;
  if (marker === lastHandledCallKey) return;
  lastHandledCallKey = marker;

  if (state.status === 'finished') return; // Hub handles win/tie/lose fanfare

  const mySeat = ctx.mySeat ?? state.viewerSeat ?? 0;
  const byMe = last.bySeat === mySeat;
  const hitMe = Boolean(last.hits?.[mySeat]);
  const myNewLines = Number(last.newLines?.[mySeat] || 0);

  if (myNewLines > 0) {
    if (ctx.audio?.lineComplete) ctx.audio.lineComplete();
    else ctx.audio?.score?.();
    ctx.haptics?.([20, 25, 20]);
    ctx.toast?.(`Line completed! (${myNewLines > 1 ? `+${myNewLines} lines` : '+1 line'})`);
  } else if (byMe) {
    if (ctx.audio?.crossSelf) ctx.audio.crossSelf();
    else ctx.audio?.pop?.();
  } else if (hitMe) {
    if (ctx.audio?.crossPartner) ctx.audio.crossPartner();
    else ctx.audio?.pop?.();
    ctx.haptics?.(12);
  } else {
    ctx.audio?.miss?.();
    ctx.toast?.(`${last.byName || 'Partner'} called ${last.number} — not on your board`);
  }
}

export default {
  mount(container, ctx, state) {
    rootEl = container;
    ui = buildShell(container);
    lastHandledCallKey = state?.lastCall ? `${state.lastCall.number}:${state.lastCall.timestamp || ''}` : null;
    lastAnimatedCallKey = lastHandledCallKey;
    pendingCallNumber = null;
    renderedBoardKey = null;
    prevCrossedNumbers = new Set();
    prevCompletedLineIds = new Set();
    prevEarnedStampCount = 0;
    prevPartnerStampCount = 0;
    renderView(state, ctx);
  },

  update(state, event, ctx) {
    pendingCallNumber = null;
    playCallAudioAndToasts(state, event, ctx);
    renderView(state, ctx);
  },

  unmount() {
    rootEl = null;
    ui = null;
    lastHandledCallKey = null;
    lastAnimatedCallKey = null;
    pendingCallNumber = null;
    renderedBoardKey = null;
    prevCrossedNumbers = new Set();
    prevCompletedLineIds = new Set();
    prevEarnedStampCount = 0;
    prevPartnerStampCount = 0;
  },
};
