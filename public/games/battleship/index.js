const COL_LABELS = 'ABCDEFGHIJ';

function coordKey(r, c) {
  return `${r},${c}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function detectOrientation(cells) {
  if (!Array.isArray(cells) || cells.length < 2) return 'h';
  return cells[0].r === cells[1].r ? 'h' : 'v';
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

function getShipPartMap(ships) {
  const map = new Map();
  for (const ship of ships || []) {
    const cells = [...(ship.cells || [])].sort((a, b) => a.r - b.r || a.c - b.c);
    const orient = detectOrientation(cells);
    const sunk = Array.isArray(ship.hits) && ship.hits.length >= ship.size;
    cells.forEach((cell, idx) => {
      let part = 'mid';
      if (cells.length === 1) part = 'solo';
      else if (idx === 0) part = 'start';
      else if (idx === cells.length - 1) part = 'end';
      map.set(coordKey(cell.r, cell.c), { ship, orient, part, sunk });
    });
  }
  return map;
}

function canPreviewFit(ship, anchorR, anchorC, orientation, allShips, gridSize) {
  const cells = buildLineCells(anchorR, anchorC, ship.size, orientation);
  const occupied = new Set();
  for (const other of allShips || []) {
    if (other.id === ship.id) continue;
    for (const c of other.cells || []) {
      occupied.add(coordKey(c.r, c.c));
    }
  }
  let valid = true;
  for (const c of cells) {
    if (c.r < 0 || c.r >= gridSize || c.c < 0 || c.c >= gridSize || occupied.has(coordKey(c.r, c.c))) {
      valid = false;
    }
  }
  return { cells, valid };
}

function countShotsStats(shotsMap) {
  const vals = Object.values(shotsMap || {});
  const hits = vals.filter((s) => s.result === 'hit' || s.result === 'sunk').length;
  return { total: vals.length, hits };
}

function makeShotSig(turnCount, bySeat, r, c, result) {
  return `${turnCount ?? 0}:${bySeat}:${r},${c}:${result}`;
}

let instance = null;

function createController(container, ctx, initialState) {
  let state = initialState;
  let selectedShipId = null;
  let placementOrientation = 'h';
  let hoverCell = null;
  let mobileTab = 'enemy'; // 'enemy' | 'mine'
  let unreadEnemyHit = false;
  let busy = false;

  // One-shot shot FX state — consumed once per newly resolved shot so unrelated renders never re-fire animations
  let lastResolvedTurnCount = initialState?.turnCount || 0;
  let lastResolvedShotSig = initialState?.lastShot
    ? makeShotSig(
        initialState.turnCount || 0,
        initialState.lastShot.bySeat,
        initialState.lastShot.r,
        initialState.lastShot.c,
        initialState.lastShot.result
      )
    : null;
  let pendingFx = null;
  let activeTimers = [];

  function clearAllTimers() {
    for (const id of activeTimers) {
      clearTimeout(id);
    }
    activeTimers = [];
  }

  function scheduleCleanup(fn, ms) {
    const id = setTimeout(() => {
      activeTimers = activeTimers.filter((t) => t !== id);
      fn();
    }, ms);
    activeTimers.push(id);
    return id;
  }

  function partnerName() {
    const oppSeat = ctx.mySeat === 0 ? 1 : 0;
    return ctx.players?.find((p) => p.seat === oppSeat)?.name || 'Partner';
  }

  function ensureSelection() {
    const ships = state?.myShips || [];
    if (!ships.length) {
      selectedShipId = null;
      return null;
    }
    let ship = ships.find((s) => s.id === selectedShipId);
    if (!ship) {
      ship = ships[0];
      selectedShipId = ship.id;
      placementOrientation = detectOrientation(ship.cells);
    }
    return ship;
  }

  function findSunkShipCells(boardRole, r, c, eventSunkCells) {
    if (Array.isArray(eventSunkCells) && eventSunkCells.length > 0) {
      return eventSunkCells.map((cell) => ({ r: cell.r, c: cell.c }));
    }
    const pool = boardRole === 'enemy' ? (state?.partnerSunkShips || []) : (state?.myShips || []);
    const found = pool.find((ship) =>
      Array.isArray(ship.cells) && ship.cells.some((cell) => cell.r === r && cell.c === c)
    );
    return found ? found.cells.map((cell) => ({ r: cell.r, c: cell.c })) : [{ r, c }];
  }

  function findSunkShipId(boardRole, r, c, eventShipId) {
    if (eventShipId) return eventShipId;
    const pool = boardRole === 'enemy' ? (state?.partnerSunkShips || []) : (state?.myShips || []);
    const found = pool.find((ship) =>
      Array.isArray(ship.cells) && ship.cells.some((cell) => cell.r === r && cell.c === c)
    );
    return found?.id || null;
  }

  function applyTransientFx(fx) {
    if (!fx || prefersReducedMotion()) return;

    const targetCell = container.querySelector(
      `.bs-cell[data-role="${fx.board}"][data-r="${fx.r}"][data-c="${fx.c}"]`
    );
    const targetCard = container.querySelector(
      fx.board === 'enemy' ? '.bs-enemy-card' : '.bs-mine-card'
    );

    if (targetCell) {
      const fxClass = `fx-${fx.result}`;
      targetCell.classList.add(fxClass);
      const duration = fx.result === 'sunk' ? 1050 : fx.result === 'miss' ? 760 : 680;
      scheduleCleanup(() => targetCell.classList.remove(fxClass), duration);
    }

    if (fx.result === 'sunk' && Array.isArray(fx.sunkCells)) {
      fx.sunkCells.forEach((cell, idx) => {
        const hullEl = container.querySelector(
          `.bs-cell[data-role="${fx.board}"][data-r="${cell.r}"][data-c="${cell.c}"]`
        );
        if (!hullEl) return;
        hullEl.style.setProperty('--bs-sunk-delay', `${idx * 55}ms`);
        hullEl.classList.add('fx-sunk-hull');
        scheduleCleanup(() => {
          hullEl.classList.remove('fx-sunk-hull');
          hullEl.style.removeProperty('--bs-sunk-delay');
        }, 1150 + idx * 55);
      });

      if (fx.shipId) {
        const pillEl = container.querySelector(
          `${fx.board === 'enemy' ? '.bs-enemy-card' : '.bs-mine-card'} .bs-ship-pill[data-ship-id="${fx.shipId}"]`
        );
        if (pillEl) {
          pillEl.classList.add('fx-pill-sunk');
          scheduleCleanup(() => pillEl.classList.remove('fx-pill-sunk'), 900);
        }
      }
    }

    if (fx.result === 'sunk') {
      if (targetCard) {
        targetCard.classList.remove('bs-shake-sunk', 'bs-shake-hit');
        void targetCard.offsetWidth;
        targetCard.classList.add('bs-shake-sunk');
        scheduleCleanup(() => targetCard.classList.remove('bs-shake-sunk'), 520);
      }
      container.classList.remove('bs-shake');
      void container.offsetWidth;
      container.classList.add('bs-shake');
      scheduleCleanup(() => container.classList.remove('bs-shake'), 440);
    } else if (fx.result === 'hit') {
      if (targetCard) {
        targetCard.classList.remove('bs-shake-hit', 'bs-shake-sunk');
        void targetCard.offsetWidth;
        targetCard.classList.add('bs-shake-hit');
        scheduleCleanup(() => targetCard.classList.remove('bs-shake-hit'), 340);
      }
    }
  }

  function renderGridHtml({
    gridSize,
    role,
    ships,
    shots,
    sunkShips = [],
    interactive = false,
    preview = null,
    revealShips = null,
    radarActive = false,
    lastShotKey = null,
  }) {
    const shipMap = getShipPartMap(ships);
    const sunkMap = getShipPartMap(sunkShips);
    const revealMap = revealShips ? getShipPartMap(revealShips) : new Map();
    const previewKeys = new Map();
    if (preview) {
      for (const c of preview.cells) {
        if (c.r >= 0 && c.r < gridSize && c.c >= 0 && c.c < gridSize) {
          previewKeys.set(coordKey(c.r, c.c), preview.valid ? 'valid' : 'invalid');
        }
      }
    }

    let html = `<div class="bs-grid-wrap${radarActive ? ' is-radar-active' : ''}" style="--bs-size:${gridSize}">`;
    html += `<div class="bs-sonar-bg" aria-hidden="true"></div>`;
    if (radarActive) {
      html += `<div class="bs-radar-sweep" aria-hidden="true"></div>`;
    }
    html += `<div class="bs-grid">`;
    html += `<div class="bs-axis bs-corner" aria-hidden="true"></div>`;
    for (let c = 0; c < gridSize; c += 1) {
      html += `<div class="bs-axis" aria-hidden="true">${COL_LABELS[c] || c + 1}</div>`;
    }

    for (let r = 0; r < gridSize; r += 1) {
      html += `<div class="bs-axis" aria-hidden="true">${r + 1}</div>`;
      for (let c = 0; c < gridSize; c += 1) {
        const key = coordKey(r, c);
        const shot = shots ? shots[key] : null;
        const myPart = shipMap.get(key);
        const sunkPart = sunkMap.get(key);
        const revealPart = revealMap.get(key);
        const isSelectedShip = role === 'setup' && myPart && myPart.ship.id === selectedShipId;
        const prevState = previewKeys.get(key);
        const isLastShot = Boolean(lastShotKey && lastShotKey === key);

        const classes = ['bs-cell'];
        if (role === 'setup' || role === 'mine') {
          if (myPart) {
            classes.push('has-ship', `ship-${myPart.orient}`, `ship-${myPart.part}`);
            if (myPart.sunk) classes.push('is-sunk-ship');
            if (isSelectedShip) classes.push('is-selected');
          }
        }
        if (role === 'enemy') {
          if (sunkPart) {
            classes.push('is-sunk-ship', `ship-${sunkPart.orient}`, `ship-${sunkPart.part}`);
          } else if (revealPart && !shot) {
            classes.push('is-revealed-ship', `ship-${revealPart.orient}`, `ship-${revealPart.part}`);
          }
        }
        if (shot) {
          classes.push(`shot-${shot.result}`);
        }
        if (prevState) {
          classes.push(`preview-${prevState}`);
        }
        if (isLastShot) {
          classes.push('is-last-shot');
        }

        let inner = '';
        if (shot) {
          if (shot.result === 'miss') {
            inner = `<span class="bs-mark bs-splash" aria-hidden="true"><span class="bs-splash-dot"></span></span>`;
          } else if (shot.result === 'hit') {
            inner = `<span class="bs-mark bs-hit" aria-hidden="true">🔥</span>`;
          } else if (shot.result === 'sunk') {
            inner = `<span class="bs-mark bs-sunk" aria-hidden="true">💥</span>`;
          }
        } else if (role === 'enemy' && sunkPart) {
          inner = `<span class="bs-mark bs-sunk" aria-hidden="true">💥</span>`;
        }

        const label = `${COL_LABELS[c] || c + 1}${r + 1}${shot ? ` ${shot.result}` : myPart ? ` ${myPart.ship.name}` : ''}`;
        const disabledAttr = interactive ? '' : 'disabled';

        html += `<button type="button" class="${classes.join(' ')}" data-role="${role}" data-r="${r}" data-c="${c}" aria-label="${escapeHtml(label)}" ${disabledAttr}>${inner}</button>`;
      }
    }

    html += `</div></div>`;
    return html;
  }

  function renderFleetPills(ships, mode) {
    const sorted = [...(ships || [])].sort((a, b) => b.size - a.size);
    return `
      <div class="bs-fleet-pills">
        ${sorted
          .map((ship) => {
            const isSunk = mode === 'enemy'
              ? Boolean(ship.sunk)
              : Array.isArray(ship.hits) && ship.hits.length >= ship.size;
            const isSelected = mode === 'setup' && ship.id === selectedShipId;
            const pips = Array.from({ length: ship.size }, (_, idx) => {
              const hitPip = mode === 'enemy'
                ? isSunk
                : (ship.hits?.length || 0) > idx;
              return `<i class="bs-pip${hitPip ? ' hit' : ''}"></i>`;
            }).join('');

            if (mode === 'setup') {
              return `
                <button type="button" class="bs-ship-pill${isSelected ? ' selected' : ''}" data-select-ship="${escapeHtml(ship.id)}" data-ship-id="${escapeHtml(ship.id)}">
                  <span class="bs-ship-name">${escapeHtml(ship.name)}</span>
                  <span class="bs-pips">${pips}</span>
                </button>
              `;
            }

            return `
              <div class="bs-ship-pill readonly${isSunk ? ' sunk' : ''}" data-ship-id="${escapeHtml(ship.id)}">
                <span class="bs-ship-name">${escapeHtml(ship.name)}</span>
                <span class="bs-pips">${pips}</span>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function buildEnemyFleetSummary() {
    const sunkById = new Map((state.partnerSunkShips || []).map((s) => [s.id, s]));
    const baseTemplate = state.gridSize === 10
      ? [
          { id: 'carrier', name: 'Carrier', size: 5 },
          { id: 'battleship', name: 'Battleship', size: 4 },
          { id: 'cruiser', name: 'Cruiser', size: 3 },
          { id: 'submarine', name: 'Submarine', size: 3 },
          { id: 'destroyer', name: 'Destroyer', size: 2 },
        ]
      : [
          { id: 'battleship', name: 'Battleship', size: 4 },
          { id: 'cruiser', name: 'Cruiser', size: 3 },
          { id: 'submarine', name: 'Submarine', size: 3 },
          { id: 'destroyer', name: 'Destroyer', size: 2 },
          { id: 'patrol', name: 'Patrol Boat', size: 2 },
        ];

    return baseTemplate.map((spec) => ({
      ...spec,
      sunk: sunkById.has(spec.id),
      hits: sunkById.has(spec.id) ? Array(spec.size).fill({}) : [],
    }));
  }

  function renderSetupView() {
    const activeShip = ensureSelection();
    const myReady = Boolean(state.myReady);
    const partnerReady = Boolean(state.partnerReady);
    const pName = partnerName();
    const preview = !myReady && activeShip && hoverCell
      ? canPreviewFit(activeShip, hoverCell.r, hoverCell.c, placementOrientation, state.myShips, state.gridSize)
      : null;

    container.innerHTML = `
      <div class="bs-shell${ctx.mySeat === 1 ? ' bs-me-1' : ''}">
        <div class="bs-status-bar">
          <div class="bs-status-badge phase-setup">
            ⚓ ${myReady ? 'Fleet Locked — Waiting for Partner' : 'Deploy Your Fleet'}
          </div>
          <div class="bs-partner-chip${partnerReady ? ' ready' : ''}">
            ${partnerReady ? `✓ ${escapeHtml(pName)} is ready` : `⏳ ${escapeHtml(pName)} is placing ships…`}
          </div>
        </div>

        <div class="bs-setup-card card">
          <div class="bs-setup-head">
            <div>
              <h3 class="bs-heading">Your Waters (${state.gridSize}×${state.gridSize})</h3>
              <p class="bs-sub">
                ${myReady
                  ? 'Sit tight! Battle begins the moment your partner taps Ready.'
                  : activeShip
                    ? `Selected: <strong>${escapeHtml(activeShip.name)}</strong> (${activeShip.size}) · Tap a grid cell to move`
                    : 'Tap a ship to select and move it.'}
              </p>
            </div>
            <div class="bs-orient-pill">
              ${placementOrientation === 'h' ? '↔ Horizontal' : '↕ Vertical'}
            </div>
          </div>

          <div class="bs-board-stage${myReady ? ' is-locked' : ''}">
            ${renderGridHtml({
              gridSize: state.gridSize,
              role: 'setup',
              ships: state.myShips,
              shots: {},
              interactive: !myReady,
              preview,
            })}
            ${myReady ? `<div class="bs-locked-ribbon">🔒 Locked & Ready</div>` : ''}
          </div>

          ${renderFleetPills(state.myShips, 'setup')}

          <div class="bs-setup-actions">
            ${myReady
              ? `<button type="button" class="btn btn-soft" id="bs-unready-btn">✎ Edit Fleet</button>
                 <button type="button" class="btn btn-primary btn-lg" disabled>Waiting for ${escapeHtml(pName)}…</button>`
              : `<button type="button" class="btn btn-soft" id="bs-rotate-btn">↻ Rotate</button>
                 <button type="button" class="btn btn-soft" id="bs-random-btn">🎲 Randomize Fleet</button>
                 <button type="button" class="btn btn-primary btn-lg" id="bs-ready-btn">I'm Ready! →</button>`}
          </div>
        </div>
      </div>
    `;

    wireSetupEvents(activeShip);
  }

  function wireSetupEvents(activeShip) {
    const myReady = Boolean(state.myReady);

    container.querySelectorAll('[data-select-ship]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (myReady) return;
        const id = btn.dataset.selectShip;
        const ship = (state.myShips || []).find((s) => s.id === id);
        if (!ship) return;
        selectedShipId = id;
        placementOrientation = detectOrientation(ship.cells);
        ctx.audio?.click?.();
        render();
      });
    });

    container.querySelectorAll('.bs-cell[data-role="setup"]').forEach((cellBtn) => {
      const r = Number(cellBtn.dataset.r);
      const c = Number(cellBtn.dataset.c);

      cellBtn.addEventListener('pointerenter', (e) => {
        if (myReady || e.pointerType === 'touch') return;
        hoverCell = { r, c };
        updatePreviewClasses();
      });

      cellBtn.addEventListener('click', async () => {
        if (myReady || busy) return;
        const shipAtCell = (state.myShips || []).find((s) =>
          s.cells.some((sc) => sc.r === r && sc.c === c)
        );
        // If clicking a DIFFERENT ship, select it.
        if (shipAtCell && shipAtCell.id !== selectedShipId) {
          selectedShipId = shipAtCell.id;
          placementOrientation = detectOrientation(shipAtCell.cells);
          hoverCell = null;
          ctx.audio?.click?.();
          render();
          return;
        }
        // Otherwise move selected ship to (r, c)
        if (!activeShip) return;
        const check = canPreviewFit(activeShip, r, c, placementOrientation, state.myShips, state.gridSize);
        if (!check.valid) {
          ctx.audio?.error?.();
          ctx.toast?.('Doesn’t fit there — try another cell or rotate.');
          return;
        }
        busy = true;
        ctx.audio?.drop?.();
        const res = await ctx.sendAction('place', {
          shipId: activeShip.id,
          r,
          c,
          orientation: placementOrientation,
        });
        busy = false;
        if (!res?.ok) hoverCell = null;
      });
    });

    const gridEl = container.querySelector('.bs-grid');
    gridEl?.addEventListener('pointerleave', () => {
      hoverCell = null;
      updatePreviewClasses();
    });

    container.querySelector('#bs-rotate-btn')?.addEventListener('click', async () => {
      if (myReady || busy || !activeShip) return;
      const nextOrient = placementOrientation === 'h' ? 'v' : 'h';
      const sorted = [...activeShip.cells].sort((a, b) => a.r - b.r || a.c - b.c);
      const anchor = sorted[0];
      const check = canPreviewFit(activeShip, anchor.r, anchor.c, nextOrient, state.myShips, state.gridSize);
      placementOrientation = nextOrient;
      ctx.audio?.click?.();
      if (check.valid) {
        busy = true;
        await ctx.sendAction('place', {
          shipId: activeShip.id,
          r: anchor.r,
          c: anchor.c,
          orientation: nextOrient,
        });
        busy = false;
      } else {
        ctx.toast?.(`Rotated to ${nextOrient === 'h' ? 'Horizontal' : 'Vertical'} — tap an open cell to place.`);
        render();
      }
    });

    container.querySelector('#bs-random-btn')?.addEventListener('click', async () => {
      if (myReady || busy) return;
      busy = true;
      ctx.audio?.pop?.();
      hoverCell = null;
      await ctx.sendAction('randomize', {});
      busy = false;
    });

    container.querySelector('#bs-ready-btn')?.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      ctx.audio?.score?.();
      hoverCell = null;
      await ctx.sendAction('ready', {});
      busy = false;
    });

    container.querySelector('#bs-unready-btn')?.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      ctx.audio?.click?.();
      await ctx.sendAction('unready', {});
      busy = false;
    });
  }

  function updatePreviewClasses() {
    const activeShip = ensureSelection();
    const preview = !state.myReady && activeShip && hoverCell
      ? canPreviewFit(activeShip, hoverCell.r, hoverCell.c, placementOrientation, state.myShips, state.gridSize)
      : null;
    const map = new Map();
    if (preview) {
      for (const c of preview.cells) {
        map.set(coordKey(c.r, c.c), preview.valid ? 'valid' : 'invalid');
      }
    }
    container.querySelectorAll('.bs-cell[data-role="setup"]').forEach((el) => {
      const k = coordKey(Number(el.dataset.r), Number(el.dataset.c));
      const stateCls = map.get(k);
      el.classList.toggle('preview-valid', stateCls === 'valid');
      el.classList.toggle('preview-invalid', stateCls === 'invalid');
    });
  }

  function renderLastShotBadge() {
    const last = state.lastShot;
    if (!last) return `<span class="bs-ticker muted">First volley awaits!</span>`;
    const isMine = last.bySeat === ctx.mySeat;
    const actor = isMine ? 'You' : partnerName();
    if (last.result === 'miss') {
      return `<span class="bs-ticker miss">• ${escapeHtml(actor)} splashed at ${escapeHtml(last.label)}</span>`;
    }
    if (last.result === 'sunk') {
      return `<span class="bs-ticker sunk">💥 ${escapeHtml(actor)} sank ${escapeHtml(last.shipName || 'a ship')}!</span>`;
    }
    return `<span class="bs-ticker hit">🔥 ${escapeHtml(actor)} hit at ${escapeHtml(last.label)}!</span>`;
  }

  function renderBattleView() {
    const isFinished = state.status === 'finished';
    const isMyTurn = !isFinished && state.turnSeat === ctx.mySeat;
    const pName = partnerName();
    const myStats = countShotsStats(state.myShots);
    const partnerStats = countShotsStats(state.partnerShots);
    const myAlive = (state.myShips || []).filter((s) => (s.hits?.length || 0) < s.size).length;
    const enemyAlive = state.partnerShipsRemaining ?? 0;

    const lastShot = state.lastShot;
    const enemyLastKey = lastShot && lastShot.bySeat === ctx.mySeat ? coordKey(lastShot.r, lastShot.c) : null;
    const mineLastKey = lastShot && lastShot.bySeat !== ctx.mySeat ? coordKey(lastShot.r, lastShot.c) : null;

    let statusText;
    let statusCls = 'bs-status-badge';
    if (isFinished) {
      statusText = '🏁 Battle Complete — Enemy Fleet Revealed';
      statusCls += ' phase-done';
    } else if (isMyTurn) {
      statusText = '🎯 Your Turn — Tap Enemy Waters to Fire!';
      statusCls += ' my-turn';
    } else {
      statusText = `⏳ ${pName}’s Turn…`;
      statusCls += ' their-turn';
    }

    container.innerHTML = `
      <div class="bs-shell bs-battle-mode${ctx.mySeat === 1 ? ' bs-me-1' : ''}${isFinished ? ' is-finished' : ''}">
        <div class="bs-status-bar">
          <div class="${statusCls}">${escapeHtml(statusText)}</div>
          ${renderLastShotBadge()}
        </div>

        <div class="bs-mobile-tabs" role="tablist">
          <button type="button" role="tab" class="bs-tab${mobileTab === 'enemy' ? ' active' : ''}" data-tab="enemy">
            🎯 Enemy Waters <span class="bs-tab-count">${enemyAlive}/${state.totalShips || 5}</span>
          </button>
          <button type="button" role="tab" class="bs-tab${mobileTab === 'mine' ? ' active' : ''}" data-tab="mine">
            🛡️ Your Fleet <span class="bs-tab-count${unreadEnemyHit ? ' alert' : ''}">${myAlive}/${state.totalShips || 5}</span>
          </button>
        </div>

        <div class="bs-boards">
          <section class="bs-board-card card bs-enemy-card${isMyTurn ? ' is-active-target' : ''}${mobileTab === 'enemy' || isFinished ? ' mobile-show' : ''}">
            <div class="bs-board-head">
              <div>
                <h3 class="bs-heading">🎯 Enemy Waters</h3>
                <span class="bs-stats">${myStats.hits} hits · ${myStats.total} shots · ${enemyAlive} afloat</span>
              </div>
              <span class="bs-rule-chip">${state.extraTurnOnHit ? 'Hit = Keep Turn' : 'Alternating'}</span>
            </div>
            ${renderGridHtml({
              gridSize: state.gridSize,
              role: 'enemy',
              ships: [],
              shots: state.myShots,
              sunkShips: state.partnerSunkShips,
              revealShips: isFinished ? state.partnerShips : null,
              interactive: isMyTurn,
              radarActive: isMyTurn,
              lastShotKey: enemyLastKey,
            })}
            ${renderFleetPills(buildEnemyFleetSummary(), 'enemy')}
          </section>

          <section class="bs-board-card card bs-mine-card${mobileTab === 'mine' || isFinished ? ' mobile-show' : ''}">
            <div class="bs-board-head">
              <div>
                <h3 class="bs-heading">🛡️ Your Fleet</h3>
                <span class="bs-stats">${partnerStats.hits} hits · ${partnerStats.total} incoming · ${myAlive} afloat</span>
              </div>
            </div>
            ${renderGridHtml({
              gridSize: state.gridSize,
              role: 'mine',
              ships: state.myShips,
              shots: state.partnerShots,
              interactive: false,
              radarActive: false,
              lastShotKey: mineLastKey,
            })}
            ${renderFleetPills(state.myShips, 'mine')}
          </section>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mobileTab = btn.dataset.tab;
        if (mobileTab === 'mine') unreadEnemyHit = false;
        ctx.audio?.click?.();
        render();
      });
    });

    container.querySelectorAll('.bs-cell[data-role="enemy"]').forEach((cellBtn) => {
      const r = Number(cellBtn.dataset.r);
      const c = Number(cellBtn.dataset.c);
      const key = coordKey(r, c);
      const alreadyShot = Boolean(state.myShots?.[key]);

      cellBtn.addEventListener('click', async () => {
        if (!isMyTurn || alreadyShot || busy) return;
        busy = true;
        try {
          await ctx.sendAction('fire', { r, c });
        } finally {
          busy = false;
        }
      });
    });
  }

  function render() {
    if (!state) return;
    if (state.phase === 'setup') {
      pendingFx = null;
      renderSetupView();
    } else {
      renderBattleView();
      if (pendingFx) {
        const fx = pendingFx;
        pendingFx = null;
        applyTransientFx(fx);
      }
    }
  }

  function queueShotFeedback({ bySeat, r, c, result, sunkCells, shipId, shipName, gameOver, turnCount }) {
    const sig = makeShotSig(turnCount, bySeat, r, c, result);
    if (sig === lastResolvedShotSig) return;
    lastResolvedShotSig = sig;
    lastResolvedTurnCount = turnCount ?? lastResolvedTurnCount;

    const isMine = bySeat === ctx.mySeat;
    const board = isMine ? 'enemy' : 'mine';
    const resolvedSunkCells = result === 'sunk' ? findSunkShipCells(board, r, c, sunkCells) : null;
    const resolvedShipId = result === 'sunk' ? findSunkShipId(board, r, c, shipId) : null;

    pendingFx = {
      board,
      r,
      c,
      result,
      sunkCells: resolvedSunkCells,
      shipId: resolvedShipId,
    };

    if (!isMine && (result === 'hit' || result === 'sunk') && mobileTab !== 'mine') {
      unreadEnemyHit = true;
    }

    if (result === 'miss') {
      ctx.audio?.miss?.();
    } else if (result === 'hit') {
      ctx.audio?.hit?.();
      ctx.haptics?.(24);
    } else if (result === 'sunk') {
      ctx.audio?.hit?.();
      scheduleCleanup(() => ctx.audio?.score?.(), 110);
      ctx.haptics?.([28, 35, 45]);
      if (!gameOver && shipName) {
        ctx.toast?.(
          isMine
            ? `🚢 You sank ${partnerName()}’s ${shipName}!`
            : `💥 ${partnerName()} sank your ${shipName}!`
        );
      }
    }
  }

  function handleEvent(event, nextState) {
    if (event) {
      if (event.type === 'battle_started') {
        mobileTab = 'enemy';
        unreadEnemyHit = false;
        lastResolvedTurnCount = nextState?.turnCount || 0;
        lastResolvedShotSig = null;
        ctx.audio?.turnPing?.();
        ctx.haptics?.(20);
        ctx.toast?.('⚓ Battle Stations! Fire when ready.');
        return;
      }
      if (event.type === 'ready' && event.seat !== ctx.mySeat) {
        ctx.audio?.pop?.();
        return;
      }
      if (event.type === 'shot') {
        queueShotFeedback({
          bySeat: event.seat,
          r: event.r,
          c: event.c,
          result: event.result,
          sunkCells: event.sunkCells,
          shipId: event.shipId,
          shipName: event.shipName,
          gameOver: Boolean(event.gameOver),
          turnCount: nextState?.turnCount ?? (lastResolvedTurnCount + 1),
        });
        return;
      }
    }

    // Fallback: detect newly resolved shot when state advances without an explicit event object
    const nextCount = nextState?.turnCount || 0;
    const ls = nextState?.lastShot;
    if (nextState?.phase !== 'setup' && nextCount > lastResolvedTurnCount && ls) {
      queueShotFeedback({
        bySeat: ls.bySeat,
        r: ls.r,
        c: ls.c,
        result: ls.result,
        sunkCells: null,
        shipId: null,
        shipName: ls.shipName,
        gameOver: nextState.status === 'finished',
        turnCount: nextCount,
      });
    }
  }

  render();

  return {
    update(nextState, event, nextCtx) {
      if (nextCtx) ctx = nextCtx;
      const prevPhase = state?.phase;
      state = nextState;
      if (prevPhase !== 'setup' && state.phase === 'setup') {
        selectedShipId = null;
        mobileTab = 'enemy';
        unreadEnemyHit = false;
        lastResolvedTurnCount = 0;
        lastResolvedShotSig = null;
        pendingFx = null;
      }
      handleEvent(event, nextState);
      render();
    },
    destroy() {
      clearAllTimers();
      container.classList.remove('bs-shake');
      container.innerHTML = '';
    },
  };
}

export default {
  mount(container, ctx, state) {
    if (instance) instance.destroy();
    instance = createController(container, ctx, state);
  },
  update(state, event, ctx) {
    if (instance) instance.update(state, event, ctx);
  },
  unmount() {
    if (instance) {
      instance.destroy();
      instance = null;
    }
  },
};
