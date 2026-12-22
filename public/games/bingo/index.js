const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'];

let rootEl = null;
let lastHandledCallTs = null;
let pendingCallNumber = null;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getLineCellSet(completedLines) {
  const set = new Set();
  for (const line of completedLines || []) {
    for (const idx of line.cells || []) {
      set.add(idx);
    }
  }
  return set;
}

function getPlayerInfo(players, seat) {
  return players?.[seat] || { seat, name: `Player ${seat + 1}`, avatar: seat === 0 ? '🦊' : '🐰' };
}

function renderLetterPills(completedCount, targetLines) {
  const showBingoLetters = targetLines <= 5;
  const pillsHtml = BINGO_LETTERS.map((letter, idx) => {
    const lit = idx < completedCount;
    const activeTarget = idx < Math.min(5, targetLines);
    const cls = [
      'bg-letter-pill',
      lit ? 'is-lit' : '',
      !activeTarget ? 'is-optional' : '',
    ].filter(Boolean).join(' ');
    return `<span class="${cls}" aria-label="${letter}${lit ? ' completed' : ''}">${letter}</span>`;
  }).join('');

  const extraDots = targetLines > 5
    ? `<div class="bg-extra-pips" aria-label="${completedCount} of ${targetLines} lines">
        ${Array.from({ length: targetLines }, (_, i) => `<span class="bg-pip${i < completedCount ? ' is-lit' : ''}"></span>`).join('')}
      </div>`
    : '';

  return `
    <div class="bg-bingo-progress">
      <div class="bg-letter-row">${pillsHtml}</div>
      <span class="bg-lines-badge">${completedCount} / ${targetLines} ${targetLines === 1 ? 'line' : 'lines'}</span>
      ${showBingoLetters ? '' : extraDots}
    </div>
  `;
}

function renderLastCall(state, mySeat, partnerSeat, players) {
  const last = state.lastCall;
  if (!last) {
    return `
      <div class="bg-last-call is-empty">
        <div class="bg-ball is-empty">?</div>
        <div class="bg-last-call-info">
          <div class="bg-last-call-title">Ready to roll!</div>
          <div class="bg-last-call-sub">Tap any number on your grid to call it.</div>
        </div>
      </div>
    `;
  }

  const caller = getPlayerInfo(players, last.bySeat);
  const myHit = Boolean(last.hits?.[mySeat]);
  const partnerHit = Boolean(last.hits?.[partnerSeat]);
  const myNew = Number(last.newLines?.[mySeat] || 0);
  const partnerNew = Number(last.newLines?.[partnerSeat] || 0);

  const hitChips = [];
  if (myHit) hitChips.push(`<span class="bg-hit-chip is-hit">You ✓</span>`);
  else hitChips.push(`<span class="bg-hit-chip">You —</span>`);
  if (partnerHit) hitChips.push(`<span class="bg-hit-chip is-hit">${escapeHtml(getPlayerInfo(players, partnerSeat).name)} ✓</span>`);
  else hitChips.push(`<span class="bg-hit-chip">${escapeHtml(getPlayerInfo(players, partnerSeat).name)} —</span>`);
  if (myNew > 0) hitChips.push(`<span class="bg-hit-chip is-line">You +${myNew} line!</span>`);
  if (partnerNew > 0) hitChips.push(`<span class="bg-hit-chip is-line">${escapeHtml(getPlayerInfo(players, partnerSeat).name)} +${partnerNew} line!</span>`);

  return `
    <div class="bg-last-call seat-${last.bySeat}">
      <div class="bg-ball seat-${last.bySeat}" data-call-ts="${last.timestamp || last.number}">${last.number}</div>
      <div class="bg-last-call-info">
        <div class="bg-last-call-title">Called by ${escapeHtml(caller.avatar || '')} ${escapeHtml(last.byName || caller.name)}</div>
        <div class="bg-last-call-chips">${hitChips.join('')}</div>
      </div>
    </div>
  `;
}

function renderPartnerBar(partnerView, partnerInfo, targetLines) {
  const crossed = partnerView?.crossedCount ?? 0;
  const total = partnerView?.totalCells ?? 25;
  const lines = partnerView?.completedLinesCount ?? 0;
  const pct = Math.min(100, Math.round((lines / Math.max(1, targetLines)) * 100));
  const crossedPct = Math.min(100, Math.round((crossed / Math.max(1, total)) * 100));

  return `
    <div class="bg-partner-bar seat-${partnerInfo.seat}">
      <div class="bg-partner-head">
        <div class="bg-partner-id">
          <span class="bg-partner-avatar">${escapeHtml(partnerInfo.avatar || '✨')}</span>
          <span class="bg-partner-name">${escapeHtml(partnerInfo.name)}</span>
          <span class="bg-hidden-tag">Hidden grid</span>
        </div>
        <div class="bg-partner-stats">
          <span><strong>${crossed}</strong>/${total} crossed</span>
          <span class="bg-sep">·</span>
          <span><strong>${lines}</strong>/${targetLines} lines</span>
        </div>
      </div>
      <div class="bg-meter-stack">
        <div class="bg-meter" title="Lines completed">
          <div class="bg-meter-fill is-lines seat-${partnerInfo.seat}" style="width:${pct}%"></div>
        </div>
        <div class="bg-meter is-thin" title="Cells crossed">
          <div class="bg-meter-fill is-crossed" style="width:${crossedPct}%"></div>
        </div>
      </div>
    </div>
  `;
}

function renderGrid({ board, crossedSet, completedLines, gridSize, interactive, lastCalledNumber, seatClass, label, linesCount, targetLines, winnerBadge }) {
  const lineCells = getLineCellSet(completedLines);
  const gridCls = `bg-grid bg-grid-${gridSize}${interactive ? ' is-interactive' : ''}`;

  const cellsHtml = board.map((num, idx) => {
    const isCrossed = crossedSet.has(num);
    const isLine = lineCells.has(idx);
    const isLast = lastCalledNumber === num;
    const cls = [
      'bg-cell',
      isCrossed ? 'is-crossed' : '',
      isLine ? 'is-line' : '',
      isLast ? 'is-last' : '',
    ].filter(Boolean).join(' ');

    const disabled = !interactive || isCrossed;
    if (interactive) {
      return `<button type="button" class="${cls}" data-num="${num}" ${disabled ? 'disabled' : ''} aria-label="Number ${num}${isCrossed ? ' crossed' : ''}"><span>${num}</span></button>`;
    }
    return `<div class="${cls}" aria-label="Number ${num}${isCrossed ? ' crossed' : ''}"><span>${num}</span></div>`;
  }).join('');

  return `
    <div class="bg-board-card ${seatClass || ''}">
      ${label ? `
        <div class="bg-board-head">
          <div class="bg-board-label">${label} ${winnerBadge || ''}</div>
          <span class="bg-board-meta">${linesCount} / ${targetLines} lines</span>
        </div>
      ` : ''}
      <div class="${gridCls}" style="--grid-size:${gridSize}">
        ${cellsHtml}
      </div>
    </div>
  `;
}

function renderHistory(calledNumbers, lastNumber) {
  if (!calledNumbers?.length) {
    return `<div class="bg-history-empty">No numbers called yet.</div>`;
  }
  const reversed = [...calledNumbers].reverse();
  return `
    <div class="bg-history-list">
      ${reversed.map((num, i) => `<span class="bg-chip${i === 0 && num === lastNumber ? ' is-latest' : ''}">${num}</span>`).join('')}
    </div>
  `;
}

function renderView(state, ctx) {
  if (!rootEl || !state) return;

  const mySeat = ctx.mySeat ?? state.viewerSeat ?? 0;
  const partnerSeat = mySeat === 0 ? 1 : 0;
  const players = ctx.players || [];
  const me = getPlayerInfo(players, mySeat);
  const partner = getPlayerInfo(players, partnerSeat);

  const isPlaying = state.status === 'playing';
  const isFinished = state.status === 'finished';
  const isMyTurn = isPlaying && state.turnSeat === mySeat;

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
  const lastNum = state.lastCall?.number ?? null;

  // Turn banner
  let bannerCls = 'bg-turn-banner';
  let bannerText = '';
  let bannerSub = '';
  if (isFinished) {
    if (state.isTie) {
      bannerCls += ' is-tie';
      bannerText = '🤝 Double BINGO! It’s a Tie!';
      bannerSub = state.summary || `Both hit ${state.targetLines} lines!`;
    } else if (state.winnerSeat === mySeat) {
      bannerCls += ' is-win';
      bannerText = '🎉 BINGO! You Won!';
      bannerSub = state.summary || 'Boards revealed below';
    } else {
      bannerCls += ' is-lose';
      bannerText = `💛 ${escapeHtml(partner.name)} hit BINGO!`;
      bannerSub = state.summary || 'Boards revealed below';
    }
  } else if (isMyTurn) {
    bannerCls += ` is-my-turn seat-${mySeat}`;
    bannerText = 'Your turn — call a number!';
    bannerSub = `Tap any open cell on your ${state.gridSize}×${state.gridSize} board (1–${state.maxNumber})`;
  } else {
    bannerCls += ' is-wait';
    bannerText = `Waiting for ${escapeHtml(partner.name)}…`;
    bannerSub = `${escapeHtml(partner.avatar || '')} ${escapeHtml(partner.name)} is picking a number`;
  }

  let boardsSection = '';
  if (isFinished) {
    const p0Info = getPlayerInfo(players, 0);
    const p1Info = getPlayerInfo(players, 1);
    const p0View = state.players?.[0] || {};
    const p1View = state.players?.[1] || {};
    const p0Board = state.boards?.[0] || p0View.board || [];
    const p1Board = state.boards?.[1] || p1View.board || [];
    const p0Crossed = new Set(state.crossedNumbers?.[0] || p0View.crossedNumbers || []);
    const p1Crossed = new Set(state.crossedNumbers?.[1] || p1View.crossedNumbers || []);
    const p0Lines = state.completedLines?.[0] || p0View.completedLines || [];
    const p1Lines = state.completedLines?.[1] || p1View.completedLines || [];

    const badgeFor = (seat) => {
      if (state.isTie) return '<span class="bg-win-badge is-tie">TIE</span>';
      if (state.winnerSeat === seat) return '<span class="bg-win-badge">BINGO</span>';
      return '';
    };

    boardsSection = `
      <div class="bg-reveal-heading">Side-by-side reveal</div>
      <div class="bg-reveal-grid">
        ${renderGrid({
          board: p0Board,
          crossedSet: p0Crossed,
          completedLines: p0Lines,
          gridSize: state.gridSize,
          interactive: false,
          lastCalledNumber: lastNum,
          seatClass: `seat-0${state.winnerSeat === 0 || state.isTie ? ' is-winner' : ''}`,
          label: `${escapeHtml(p0Info.avatar || '')} ${escapeHtml(p0Info.name)}${mySeat === 0 ? ' (you)' : ''}`,
          linesCount: p0Lines.length,
          targetLines: state.targetLines,
          winnerBadge: badgeFor(0),
        })}
        ${renderGrid({
          board: p1Board,
          crossedSet: p1Crossed,
          completedLines: p1Lines,
          gridSize: state.gridSize,
          interactive: false,
          lastCalledNumber: lastNum,
          seatClass: `seat-1${state.winnerSeat === 1 || state.isTie ? ' is-winner' : ''}`,
          label: `${escapeHtml(p1Info.avatar || '')} ${escapeHtml(p1Info.name)}${mySeat === 1 ? ' (you)' : ''}`,
          linesCount: p1Lines.length,
          targetLines: state.targetLines,
          winnerBadge: badgeFor(1),
        })}
      </div>
    `;
  } else {
    boardsSection = `
      ${renderLetterPills(myLines.length, state.targetLines)}
      ${renderGrid({
        board: myBoard,
        crossedSet: myCrossedSet,
        completedLines: myLines,
        gridSize: state.gridSize,
        interactive: isMyTurn && pendingCallNumber === null,
        lastCalledNumber: lastNum,
        seatClass: `seat-${mySeat}`,
        label: `${escapeHtml(me.avatar || '')} Your Board (${state.gridSize}×${state.gridSize})`,
        linesCount: myLines.length,
        targetLines: state.targetLines,
      })}
      ${renderPartnerBar(partnerView, partner, state.targetLines)}
    `;
  }

  rootEl.innerHTML = `
    <div class="bg-root bg-size-${state.gridSize}">
      <div class="${bannerCls}">
        <div class="bg-turn-title">${bannerText}</div>
        <div class="bg-turn-sub">${bannerSub}</div>
      </div>

      ${renderLastCall(state, mySeat, partnerSeat, players)}

      ${boardsSection}

      <div class="bg-history-card">
        <div class="bg-history-head">
          <span>Called numbers</span>
          <span class="bg-history-count">${state.calledNumbers?.length || 0} / ${state.maxNumber}</span>
        </div>
        ${renderHistory(state.calledNumbers || [], lastNum)}
      </div>
    </div>
  `;

  if (isMyTurn) {
    rootEl.querySelectorAll('.bg-grid.is-interactive .bg-cell[data-num]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled || pendingCallNumber !== null) return;
        const number = Number(btn.dataset.num);
        pendingCallNumber = number;
        btn.classList.add('is-sending');
        ctx.haptics?.(14);
        Promise.resolve(ctx.sendAction('call', { number }))
          .finally(() => {
            if (pendingCallNumber === number) {
              pendingCallNumber = null;
              btn.classList.remove('is-sending');
            }
          });
      });
    });
  }
}

function playCallAudio(state, event, ctx) {
  const last = event?.lastCall || state?.lastCall;
  if (!last || event?.type !== 'call') return;
  const marker = `${last.number}:${last.timestamp || ''}`;
  if (marker === lastHandledCallTs) return;
  lastHandledCallTs = marker;

  if (state.status === 'finished') return; // Hub handles win/tie/lose fanfare

  const mySeat = ctx.mySeat ?? state.viewerSeat ?? 0;
  const myNew = Number(last.newLines?.[mySeat] || 0);
  const anyNew = Object.values(last.newLines || {}).some((n) => Number(n) > 0);
  if (anyNew) {
    ctx.audio?.score?.();
    if (myNew > 0) ctx.haptics?.([20, 25, 20]);
  } else {
    ctx.audio?.pop?.();
  }
}

export default {
  mount(container, ctx, state) {
    rootEl = container;
    lastHandledCallTs = state?.lastCall ? `${state.lastCall.number}:${state.lastCall.timestamp || ''}` : null;
    pendingCallNumber = null;
    renderView(state, ctx);
  },

  update(state, event, ctx) {
    pendingCallNumber = null;
    playCallAudio(state, event, ctx);
    renderView(state, ctx);
  },

  unmount() {
    rootEl = null;
    lastHandledCallTs = null;
    pendingCallNumber = null;
  },
};
