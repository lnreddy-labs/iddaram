import { audio, haptics } from './audio.js';
import { launchConfetti } from './confetti.js';
import {
  loadPrefs,
  savePrefs,
  loadLocalHistory,
  recordLocalMatch,
  summarizeLocal,
  exportHistoryJSON,
  importHistoryJSON,
} from './history.js';

const DEFAULT_TITLE = 'Iddaram — Two-Player Couple Games Hub';
const CATEGORIES = ['All', 'Favorites', 'Quick', 'Strategy', 'Word', 'Classic'];

const socket = io();

const state = {
  games: [],
  gamesById: new Map(),
  avatars: ['🦊', '🐻', '🐼', '🐰', '🐱', '🐶', '🐨', '🦋', '🌸', '🍓', '☕', '🌙', '⭐', '🔥', '🎮', '💖'],
  prefs: loadPrefs(),
  room: null,
  token: null,
  roomCode: null,
  activeFilter: 'All',
  mountedGameId: null,
  mountedModule: null,
  loadedCss: new Set(),
  chatOpen: false,
  unreadChat: 0,
  lastTurnMine: null,
  timerInterval: null,
  lastTickSec: null,
  titleFlashInterval: null,
  wheelChosenGameId: null,
  wheelAngle: 0,
  playlistPicked: [],
  dbMode: 'memory',
};

// Apply saved theme immediately
document.documentElement.dataset.mode = state.prefs.mode || 'light';
document.documentElement.dataset.palette = state.prefs.palette || 'coral-teal';

// Helpers
const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  const wrap = $('toast-container');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2400);
}

function spawnReaction(item, label) {
  const layer = $('reaction-layer');
  const el = document.createElement('div');
  const isText = item.length > 3;
  el.className = `floating-reaction${isText ? ' is-text' : ''}`;
  el.textContent = isText ? `${label}: ${item}` : item;
  el.style.left = `${14 + Math.random() * 72}%`;
  layer.appendChild(el);
  setTimeout(() => el.remove(), 2300);
}

function getFavorites() {
  return Array.isArray(state.prefs.favorites) ? state.prefs.favorites : [];
}

function toggleFavorite(gameId) {
  const favs = new Set(getFavorites());
  if (favs.has(gameId)) favs.delete(gameId);
  else favs.add(gameId);
  const next = Array.from(favs);
  state.prefs = savePrefs({ favorites: next });
  const coupleKey = state.room?.coupleKey || state.prefs.coupleKey;
  if (coupleKey) {
    fetch('/api/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coupleKey, favorites: next, theme: state.prefs.palette }),
    }).catch(() => {});
  }
  renderGamesGrid();
  audio.click();
}

function getSessionKey(code) {
  return `iddaram_session_${code}`;
}

function saveSession(code, token) {
  try {
    sessionStorage.setItem(getSessionKey(code), token);
    localStorage.setItem(getSessionKey(code), token);
  } catch (_) {}
}

function loadSession(code) {
  try {
    return sessionStorage.getItem(getSessionKey(code)) || localStorage.getItem(getSessionKey(code)) || '';
  } catch (_) {
    return '';
  }
}

function updateUrl() {
  const url = new URL(window.location.href);
  if (state.roomCode) {
    url.searchParams.set('room', state.roomCode);
    if (state.room?.selectedGameId) {
      url.searchParams.set('game', state.room.selectedGameId);
    }
  } else {
    url.searchParams.delete('room');
    url.searchParams.delete('game');
  }
  window.history.replaceState({}, '', url.toString());
}

function inviteUrl() {
  const url = new URL(window.location.origin);
  if (state.roomCode) {
    url.searchParams.set('room', state.roomCode);
    if (state.room?.selectedGameId) url.searchParams.set('game', state.room.selectedGameId);
  }
  return url.toString();
}

// Avatar pickers
function renderAvatarPicker(containerId, defaultAvatar, onPick) {
  const el = $(containerId);
  if (!el) return;
  let picked = defaultAvatar;
  el.innerHTML = state.avatars
    .slice(0, 10)
    .map((av) => `<button type="button" class="avatar-opt${av === picked ? ' selected' : ''}" data-av="${av}">${av}</button>`)
    .join('');
  el.querySelectorAll('.avatar-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      picked = btn.dataset.av;
      el.querySelectorAll('.avatar-opt').forEach((b) => b.classList.toggle('selected', b === btn));
      onPick(picked);
      audio.click();
    });
  });
}

let createAvatar = state.prefs.avatar || '🦊';
let joinAvatar = state.prefs.avatar || '🐰';

// Rendering Scoreboard
function renderScoreboardInto(el) {
  if (!state.room || !el) return;
  const r = state.room;
  const p0 = r.players[0] || { seat: 0, name: 'Player 1', avatar: '🦊', connected: false };
  const p1 = r.players[1] || { seat: 1, name: 'Waiting…', avatar: '✨', connected: false };
  const wins = r.score?.wins || [0, 0];
  const ties = r.score?.ties || 0;
  const leader = wins[0] > wins[1] ? 0 : wins[1] > wins[0] ? 1 : -1;
  const turnSeat = r.status === 'playing' ? r.game?.state?.turnSeat : null;

  const playerBlock = (p, cls) => `
    <div class="score-player ${cls} ${turnSeat === p.seat ? 'is-turn' : ''}">
      <div class="score-avatar">
        ${escapeHtml(p.avatar)}
        ${leader === p.seat && r.score.gamesPlayed > 0 ? '<span class="crown-badge">👑</span>' : ''}
        ${r.players[p.seat] ? `<span class="conn-dot ${p.connected ? '' : 'offline'}"></span>` : ''}
      </div>
      <div style="min-width:0;">
        <div class="score-name">
          ${escapeHtml(p.name)}
          ${r.mySeat === p.seat ? '<span class="you-tag">you</span>' : ''}
        </div>
        <div style="font-size:0.74rem;color:var(--ink-soft);font-weight:600;">
          ${r.status === 'playing' && turnSeat === p.seat ? 'Your turn' : r.players[p.seat] ? (p.connected ? 'Online' : 'Reconnecting…') : 'Invite pending'}
        </div>
      </div>
    </div>
  `;

  el.innerHTML = `
    <div class="scoreboard-bar">
      ${playerBlock(p0, 'p0')}
      <div class="score-meta">
        <div class="score-mid">
          <span class="score-num p0">${wins[0]}</span>
          <span class="score-dash">—</span>
          <span class="score-num p1">${wins[1]}</span>
        </div>
        <span class="score-ties">${ties ? `${ties} tie${ties > 1 ? 's' : ''}` : r.score.streakCount >= 2 ? `🔥 ${r.score.streakCount} streak` : `${r.score.gamesPlayed} played`}</span>
      </div>
      ${playerBlock(p1, 'p1')}
    </div>
  `;
}

// Rendering game cards
function getFilteredGames() {
  const favs = new Set(getFavorites());
  if (state.activeFilter === 'All') return state.games;
  if (state.activeFilter === 'Favorites') return state.games.filter((g) => favs.has(g.id));
  return state.games.filter((g) => (g.category || []).includes(state.activeFilter));
}

function buildGameCardHtml(g, { interactive = false, selected = false, isFav = false } = {}) {
  const tags = (g.category || []).slice(0, 2).map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join('');
  return `
    <div class="game-card${selected ? ' selected' : ''}" data-game-id="${g.id}" ${interactive ? 'role="button" tabindex="0"' : ''}>
      <div class="game-card-top">
        <div class="game-icon accent-${escapeHtml(g.accent || 'coral')}">${escapeHtml(g.icon || '🎮')}</div>
        ${interactive ? `<button type="button" class="fav-btn${isFav ? ' active' : ''}" data-fav="${g.id}" aria-label="Toggle favorite">${isFav ? '★' : '☆'}</button>` : ''}
      </div>
      <div>
        <h4 class="game-title">${escapeHtml(g.name)}</h4>
        <p class="game-tagline">${escapeHtml(g.tagline || g.description || '')}</p>
      </div>
      <div class="game-meta-row">
        <span class="tag">⏱ ${escapeHtml(g.duration || '3 min')}</span>
        ${tags}
      </div>
    </div>
  `;
}

function renderPreviewShelf() {
  $('preview-count').textContent = `${state.games.length} games ready`;
  $('preview-games-grid').innerHTML = state.games.map((g) => buildGameCardHtml(g, { interactive: false })).join('');
}

function renderFilterPills() {
  $('filter-pills').innerHTML = CATEGORIES.map(
    (cat) => `<button type="button" class="pill-btn${state.activeFilter === cat ? ' active' : ''}" data-cat="${cat}">${cat === 'Favorites' ? '★ Favorites' : cat}</button>`
  ).join('');
  $('filter-pills').querySelectorAll('.pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeFilter = btn.dataset.cat;
      renderFilterPills();
      renderGamesGrid();
      audio.click();
    });
  });
}

function renderGamesGrid() {
  const favs = new Set(getFavorites());
  const list = getFilteredGames();
  const grid = $('lobby-games-grid');
  if (!list.length) {
    grid.innerHTML = `<div class="card" style="grid-column:1/-1;text-align:center;color:var(--ink-muted);">No games match this filter yet. Tap ★ on your favorites!</div>`;
    return;
  }
  grid.innerHTML = list
    .map((g) =>
      buildGameCardHtml(g, {
        interactive: true,
        selected: state.room?.selectedGameId === g.id,
        isFav: favs.has(g.id),
      })
    )
    .join('');

  grid.querySelectorAll('.game-card').forEach((card) => {
    const id = card.dataset.gameId;
    card.addEventListener('click', (e) => {
      if (e.target.closest('.fav-btn')) return;
      audio.click();
      socket.emit('game:select', { code: state.roomCode, token: state.token, gameId: id }, (res) => {
        if (!res?.ok && res?.error) showToast(res.error);
      });
    });
  });

  grid.querySelectorAll('.fav-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFavorite(btn.dataset.fav);
    });
  });
}

function renderLaunchPanel() {
  const panel = $('launch-panel');
  const gameId = state.room?.selectedGameId;
  const meta = gameId ? state.gamesById.get(gameId) : null;
  if (!meta) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  const curSettings = { ...(meta.defaultSettings || {}), ...(state.room?.gameSettings || {}) };
  const ready = state.room.players.length >= 2;

  const schemaHtml = (meta.settingSchema || [])
    .map((field) => {
      const opts = (field.options || [])
        .map((opt) => {
          const active = String(curSettings[field.key]) === String(opt.value);
          return `<button type="button" class="seg-btn${active ? ' active' : ''}" data-key="${field.key}" data-val="${escapeHtml(opt.value)}">${escapeHtml(opt.label)}</button>`;
        })
        .join('');
      return `
        <div class="setting-group">
          <span class="setting-label">${escapeHtml(field.label)}</span>
          <div class="seg-group">${opts}</div>
        </div>
      `;
    })
    .join('');

  panel.innerHTML = `
    <div class="launch-head">
      <div class="launch-title-group">
        <div class="game-icon accent-${escapeHtml(meta.accent || 'coral')}">${escapeHtml(meta.icon || '🎮')}</div>
        <div>
          <h3>${escapeHtml(meta.name)}</h3>
          <p>${escapeHtml(meta.description || meta.tagline || '')}</p>
        </div>
      </div>
      <button type="button" class="btn btn-primary btn-lg" id="start-game-btn" ${ready ? '' : 'disabled'}>
        ${ready ? 'Play Together →' : 'Waiting for Partner…'}
      </button>
    </div>
    ${schemaHtml ? `<div class="settings-row">${schemaHtml}</div>` : ''}
  `;

  panel.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.click();
      const key = btn.dataset.key;
      const rawVal = btn.dataset.val;
      const field = (meta.settingSchema || []).find((f) => f.key === key);
      const matched = field?.options?.find((o) => String(o.value) === rawVal);
      const next = { ...curSettings, [key]: matched ? matched.value : rawVal };
      socket.emit('game:settings', { code: state.roomCode, token: state.token, gameId, settings: next });
    });
  });

  $('start-game-btn')?.addEventListener('click', () => {
    audio.pop();
    socket.emit('game:start', { code: state.roomCode, token: state.token, gameId }, (res) => {
      if (!res?.ok && res?.error) showToast(res.error);
    });
  });
}

// Dynamic Game Module Loader
async function ensureGameModule(gameId) {
  const cssId = `game-css-${gameId}`;
  if (!state.loadedCss.has(cssId)) {
    const link = document.createElement('link');
    link.id = cssId;
    link.rel = 'stylesheet';
    link.href = `/games/${gameId}/style.css`;
    document.head.appendChild(link);
    state.loadedCss.add(cssId);
  }
  const mod = await import(`/games/${gameId}/index.js`);
  return mod.default || mod;
}

function unmountCurrentGame() {
  if (state.mountedModule && typeof state.mountedModule.unmount === 'function') {
    try { state.mountedModule.unmount(); } catch (_) {}
  }
  state.mountedModule = null;
  state.mountedGameId = null;
  const mount = $('game-mount');
  if (mount) mount.innerHTML = '';
}

function makeGameContext() {
  return {
    sendAction(action, payload = {}) {
      return new Promise((resolve) => {
        socket.emit('game:action', { code: state.roomCode, token: state.token, action, payload }, (res) => {
          if (!res?.ok && res?.error) {
            audio.error();
            showToast(res.error);
          }
          resolve(res);
        });
      });
    },
    audio,
    confetti: launchConfetti,
    haptics,
    toast: showToast,
    get mySeat() { return state.room?.mySeat ?? 0; },
    get players() { return state.room?.players || []; },
    get settings() { return state.room?.gameSettings || {}; },
  };
}

async function syncGameMount(lastEvent) {
  const g = state.room?.game;
  if (!g) return;
  const mount = $('game-mount');
  if (state.mountedGameId !== g.id) {
    unmountCurrentGame();
    mount.innerHTML = `<div class="card" style="text-align:center;color:var(--ink-muted);">Loading ${escapeHtml(g.meta?.name || g.id)}…</div>`;
    try {
      const mod = await ensureGameModule(g.id);
      if (state.room?.game?.id !== g.id) return; // navigated away while loading
      mount.innerHTML = '';
      state.mountedGameId = g.id;
      state.mountedModule = mod;
      const ctx = makeGameContext();
      mod.mount(mount, ctx, g.state, g.meta);
    } catch (err) {
      console.error('Failed to mount game', g.id, err);
      mount.innerHTML = `<div class="card">Could not load game module <code>${escapeHtml(g.id)}</code>.</div>`;
    }
    return;
  }
  if (state.mountedModule && typeof state.mountedModule.update === 'function') {
    state.mountedModule.update(g.state, lastEvent || null, makeGameContext());
  }
}

// Turn timer UI
function stopTimerLoop() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
  state.lastTickSec = null;
  $('turn-timer-pill')?.classList.add('hidden');
}

function updateTimerLoop() {
  const deadline = state.room?.turnDeadline;
  const pill = $('turn-timer-pill');
  if (state.room?.status !== 'playing' || !deadline) {
    stopTimerLoop();
    return;
  }
  pill.classList.remove('hidden');
  const tick = () => {
    const rem = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    pill.textContent = `⏱ ${rem}s`;
    pill.classList.toggle('urgent', rem <= 5);
    if (rem <= 5 && rem > 0 && state.lastTickSec !== rem) {
      state.lastTickSec = rem;
      audio.tick();
    }
  };
  tick();
  if (!state.timerInterval) {
    state.timerInterval = setInterval(tick, 250);
  }
}

// Tab title turn indicator
function stopTitleFlash() {
  if (state.titleFlashInterval) {
    clearInterval(state.titleFlashInterval);
    state.titleFlashInterval = null;
  }
  document.title = DEFAULT_TITLE;
}

function syncTurnAlert() {
  const r = state.room;
  const isMyTurn = r?.status === 'playing' && r.game?.state?.turnSeat === r.mySeat;
  if (isMyTurn && state.lastTurnMine === false) {
    audio.turnPing();
    haptics(18);
  }
  state.lastTurnMine = isMyTurn;

  if (isMyTurn && document.hidden) {
    if (!state.titleFlashInterval) {
      let flip = false;
      state.titleFlashInterval = setInterval(() => {
        flip = !flip;
        document.title = flip ? '● Your Turn! — Iddaram' : DEFAULT_TITLE;
      }, 950);
    }
  } else {
    stopTitleFlash();
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) stopTitleFlash();
});

// Undo banner
function renderUndoBanner() {
  const undoBtn = $('undo-btn');
  const banner = $('undo-banner');
  const r = state.room;
  const supportsUndo = Boolean(r?.game?.meta?.supportsUndo && r.status === 'playing');
  undoBtn.classList.toggle('hidden', !supportsUndo);

  if (!r?.pendingUndo) {
    banner.classList.add('hidden');
    return;
  }
  banner.classList.remove('hidden');
  if (r.pendingUndo.fromSeat === r.mySeat) {
    banner.innerHTML = `<span>↩ Waiting for your partner to approve undo…</span>`;
  } else {
    const sender = r.players[r.pendingUndo.fromSeat]?.name || 'Partner';
    banner.innerHTML = `
      <span>↩ <strong>${escapeHtml(sender)}</strong> asks to undo the last move.</span>
      <div style="display:flex;gap:6px;">
        <button type="button" class="btn btn-primary btn-sm" id="undo-accept-btn">Allow</button>
        <button type="button" class="btn btn-ghost btn-sm" id="undo-decline-btn">Decline</button>
      </div>
    `;
    $('undo-accept-btn')?.addEventListener('click', () => {
      socket.emit('game:undoRespond', { code: state.roomCode, token: state.token, accept: true });
    });
    $('undo-decline-btn')?.addEventListener('click', () => {
      socket.emit('game:undoRespond', { code: state.roomCode, token: state.token, accept: false });
    });
  }
}

// Result banner
function renderResultBanner() {
  const banner = $('result-banner');
  const r = state.room;
  if (r?.status !== 'finished' || !r.game?.result) {
    banner.classList.add('hidden');
    return;
  }
  const res = r.game.result;
  const iWon = !res.isTie && res.winnerSeat === r.mySeat;
  const winnerName = res.winnerSeat === 0 || res.winnerSeat === 1 ? r.players[res.winnerSeat]?.name || 'Winner' : '';
  const me = r.players[r.mySeat];
  const partner = r.players[r.mySeat === 0 ? 1 : 0];
  const pl = r.playlist;

  let title = '';
  let cls = 'result-banner';
  if (res.isTie) {
    title = "🤝 It's a Tie!";
    cls += ' tie';
  } else if (iWon) {
    title = `🎉 You Won, ${escapeHtml(me?.name || '')}!`;
    cls += ' win';
  } else {
    title = `💛 ${escapeHtml(winnerName)} Wins!`;
  }

  let rematchLabel = me?.rematchReady ? 'Waiting for partner…' : partner?.rematchReady ? 'Accept Rematch!' : 'Rematch';
  let extraBtn = '';
  if (pl && pl.active) {
    if (pl.completed) {
      const pLeader = pl.wins[0] > pl.wins[1] ? r.players[0]?.name : pl.wins[1] > pl.wins[0] ? r.players[1]?.name : null;
      title = pLeader ? `🏆 ${escapeHtml(pLeader)} Wins Game Night!` : `🏆 Game Night Tied!`;
      extraBtn = `<button type="button" class="btn btn-secondary" id="playlist-next-btn">Finish Night</button>`;
    } else {
      extraBtn = `<button type="button" class="btn btn-secondary" id="playlist-next-btn">Next Game (${pl.currentIndex + 2}/${pl.totalGames}) →</button>`;
    }
  }

  banner.className = cls;
  banner.innerHTML = `
    <div>
      <h3>${title}</h3>
      <p>${escapeHtml(res.summary || '')}</p>
    </div>
    <div class="result-actions">
      ${extraBtn}
      <button type="button" class="btn btn-primary" id="rematch-btn" ${me?.rematchReady ? 'disabled' : ''}>${rematchLabel}</button>
      <button type="button" class="btn btn-soft" id="result-switch-btn">Switch Game</button>
    </div>
  `;

  $('rematch-btn')?.addEventListener('click', () => {
    audio.pop();
    socket.emit('game:rematch', { code: state.roomCode, token: state.token });
  });
  $('result-switch-btn')?.addEventListener('click', () => {
    audio.click();
    socket.emit('game:lobby', { code: state.roomCode, token: state.token });
  });
  $('playlist-next-btn')?.addEventListener('click', () => {
    audio.pop();
    socket.emit('playlist:next', { code: state.roomCode, token: state.token });
  });
}

// Chat rendering
function renderChat() {
  const list = $('chat-list');
  const messages = state.room?.chat || [];
  if (!messages.length) {
    list.innerHTML = `<div style="text-align:center;color:var(--ink-soft);font-size:0.84rem;padding:24px 8px;">Send a quick hi or friendly trash talk ✨</div>`;
    return;
  }
  list.innerHTML = messages
    .map((m) => {
      const isMe = m.seat === state.room?.mySeat;
      return `
        <div class="chat-msg${isMe ? ' me' : ''}">
          ${isMe ? '' : `<div class="chat-msg-meta">${escapeHtml(m.avatar)} ${escapeHtml(m.name)}</div>`}
          <div>${escapeHtml(m.text)}</div>
        </div>
      `;
    })
    .join('');
  list.scrollTop = list.scrollHeight;
}

function updateUnreadBadge() {
  const badge = $('chat-unread');
  if (state.unreadChat > 0 && !state.chatOpen) {
    badge.textContent = state.unreadChat > 9 ? '9+' : String(state.unreadChat);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

// Main view switcher
function renderRoom(lastEvent) {
  const r = state.room;
  const inRoom = Boolean(r);
  $('view-home').classList.toggle('hidden', inRoom);
  $('header-room-pill').classList.toggle('hidden', !inRoom);
  $('leave-room-btn').classList.toggle('hidden', !inRoom);
  $('social-dock').classList.toggle('hidden', !inRoom);
  $('room-timer-field')?.classList.toggle('hidden', !inRoom);

  if (!inRoom) {
    $('view-lobby').classList.add('hidden');
    $('view-game').classList.add('hidden');
    $('chat-drawer').classList.add('hidden');
    unmountCurrentGame();
    stopTimerLoop();
    stopTitleFlash();
    return;
  }

  $('header-room-code').textContent = r.code;
  updateUrl();
  renderChat();

  // Sync timer option buttons
  document.querySelectorAll('#timer-options .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.timer) === Number(r.turnTimerSec || 0));
  });

  if (r.status === 'lobby') {
    unmountCurrentGame();
    stopTimerLoop();
    stopTitleFlash();
    $('view-lobby').classList.remove('hidden');
    $('view-game').classList.add('hidden');
    renderScoreboardInto($('scoreboard-slot'));

    const waiting = r.players.length < 2;
    $('waiting-banner').classList.toggle('hidden', !waiting);
    $('waiting-code').textContent = r.code;

    renderFilterPills();
    renderGamesGrid();
    renderLaunchPanel();
  } else {
    $('view-lobby').classList.add('hidden');
    $('view-game').classList.remove('hidden');
    renderScoreboardInto($('game-scoreboard-slot'));
    $('active-game-title').textContent = `${r.game?.meta?.icon || ''} ${r.game?.meta?.name || 'Game'}`;

    const pl = r.playlist;
    const plBanner = $('playlist-banner');
    if (pl && pl.active) {
      plBanner.classList.remove('hidden');
      $('playlist-text').textContent = `🏆 Game Night · Game ${Math.min(pl.currentIndex + 1, pl.totalGames)} of ${pl.totalGames} (${pl.wins[0]}–${pl.wins[1]})`;
    } else {
      plBanner.classList.add('hidden');
    }

    renderUndoBanner();
    renderResultBanner();
    updateTimerLoop();
    syncTurnAlert();
    syncGameMount(lastEvent);
  }
}

// Wheel rendering
function drawWheel(candidates, angleRad = 0) {
  const canvas = $('wheel-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  const radius = cx - 8;
  const colors = ['#E05A47', '#2A7B76', '#D99B26', '#7A5BA8', '#4E8B63', '#D14D72', '#2B6CB0', '#E4713B'];

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!candidates.length) return;
  const slice = (Math.PI * 2) / candidates.length;

  candidates.forEach((id, i) => {
    const g = state.gamesById.get(id);
    const start = angleRad + i * slice - Math.PI / 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, start, start + slice);
    ctx.closePath();
    ctx.fillStyle = colors[i % colors.length];
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#FAF7F2';
    ctx.stroke();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(start + slice / 2);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 13px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(`${g?.icon || ''} ${(g?.name || id).slice(0, 12)}`, radius - 14, 5);
    ctx.restore();
  });

  ctx.beginPath();
  ctx.arc(cx, cy, 20, 0, Math.PI * 2);
  ctx.fillStyle = '#FAF7F2';
  ctx.fill();
}

function animateWheelTo(candidates, chosenIndex, chosenGameId) {
  const slice = (Math.PI * 2) / candidates.length;
  const targetCenter = -(chosenIndex * slice + slice / 2);
  const fullSpins = Math.PI * 2 * (5 + Math.floor(Math.random() * 2));
  const start = state.wheelAngle;
  const end = fullSpins + targetCenter;
  const startTime = performance.now();
  const duration = 3000;
  $('wheel-play-btn').classList.add('hidden');
  $('wheel-result').textContent = 'Spinning…';

  function frame(now) {
    const t = Math.min(1, (now - startTime) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    state.wheelAngle = start + (end - start) * eased;
    drawWheel(candidates, state.wheelAngle);
    if (t < 1) {
      requestAnimationFrame(frame);
    } else {
      state.wheelChosenGameId = chosenGameId;
      const g = state.gamesById.get(chosenGameId);
      $('wheel-result').textContent = `🎉 Picked: ${g?.icon || ''} ${g?.name || chosenGameId}!`;
      $('wheel-play-btn').classList.remove('hidden');
      audio.score();
      launchConfetti(60);
    }
  }
  requestAnimationFrame(frame);
}

// History modal
async function openHistoryModal() {
  $('modal-history').classList.remove('hidden');
  const coupleKey = state.room?.coupleKey || state.prefs.coupleKey || '';
  const local = summarizeLocal(loadLocalHistory());
  let stats = local;
  let sourceText = 'Saved locally in this browser (add a Couple Key + free-tier Postgres DATABASE_URL to sync across devices!).';

  if (coupleKey) {
    try {
      const res = await fetch(`/api/history?coupleKey=${encodeURIComponent(coupleKey)}`);
      const data = await res.json();
      if (data.ok && data.stats && data.stats.total > 0) {
        stats = data.stats;
        sourceText = `Synced for Couple Key "${coupleKey}" (${data.stats.mode === 'postgres' ? 'Cloud Postgres' : 'Local Server File'}).`;
      } else {
        sourceText = `Couple Key "${coupleKey}" — showing ${local.total} local matches (${data.stats?.mode || 'memory'} store ready).`;
      }
    } catch (_) {}
  }

  $('history-source-note').textContent = sourceText;
  const players = Object.entries(stats.byPlayer || {});
  $('history-summary').innerHTML = `
    <div class="stat-tile"><strong>${stats.total || 0}</strong><span>Matches</span></div>
    <div class="stat-tile"><strong>${stats.ties || 0}</strong><span>Ties</span></div>
    <div class="stat-tile"><strong>${players.length ? `${players[0][1]}` : '0'}</strong><span>${players.length ? escapeHtml(players[0][0]) : 'Top'}</span></div>
  `;

  const recent = stats.recent || [];
  $('history-list').innerHTML = recent.length
    ? recent
        .map((m) => {
          const g = state.gamesById.get(m.gameId);
          const winner = m.isTie ? 'Tie' : m.winnerSeat === 0 ? m.p0Name : m.winnerSeat === 1 ? m.p1Name : '—';
          return `
            <div class="history-row">
              <span><strong>${escapeHtml(g?.icon || '🎮')} ${escapeHtml(g?.name || m.gameId)}</strong></span>
              <span style="color:var(--ink-muted);">${escapeHtml(m.p0Name)} vs ${escapeHtml(m.p1Name)}</span>
              <span class="tag">${escapeHtml(winner)}</span>
            </div>
          `;
        })
        .join('')
    : `<div style="text-align:center;color:var(--ink-soft);padding:18px;">No finished games yet. Play your first match!</div>`;
}

// Socket Listeners
socket.on('room:state', (nextRoom) => {
  state.room = nextRoom;
  state.roomCode = nextRoom.code;
  renderRoom(null);
});

socket.on('player:joined', (info) => {
  audio.score();
  showToast(`${info.avatar} ${info.name} joined the room!`);
  launchConfetti(45);
});

socket.on('player:reconnected', (info) => {
  showToast(`${info.avatar} ${info.name} is back!`);
});

socket.on('player:disconnected', (info) => {
  showToast(`${info.name} disconnected — waiting for reconnect…`);
});

socket.on('game:started', () => {
  audio.score();
  state.lastTurnMine = null;
  if (state.room) renderRoom({ type: 'started' });
});

socket.on('game:event', (data) => {
  if (data?.finished && data.result && state.room) {
    const r = state.room;
    const res = data.result;
    if (res.isTie) {
      audio.tie();
    } else if (res.winnerSeat === r.mySeat) {
      audio.win();
      launchConfetti(140);
      haptics([30, 40, 30]);
    } else {
      audio.lose();
    }
    recordLocalMatch({
      gameId: data.gameId || r.game?.id,
      p0Name: r.players[0]?.name || 'Player 1',
      p1Name: r.players[1]?.name || 'Player 2',
      winnerSeat: res.winnerSeat,
      isTie: res.isTie,
      summary: res.summary,
    });
  }
  if (state.room) renderRoom(data?.event || null);
});

socket.on('hub:reaction', (data) => {
  spawnReaction(data.item, data.name);
  if (data.seat !== state.room?.mySeat) audio.pop();
});

socket.on('hub:chat', (data) => {
  if (!state.room) return;
  state.room.chat = [...(state.room.chat || []), data.message].slice(-40);
  renderChat();
  if (!state.chatOpen && data.message.seat !== state.room.mySeat) {
    state.unreadChat += 1;
    updateUnreadBadge();
    audio.pop();
  }
});

socket.on('hub:wheelResult', (data) => {
  $('modal-wheel').classList.remove('hidden');
  animateWheelTo(data.candidates, data.chosenIndex, data.chosenGameId);
});

socket.on('game:undoRequested', (data) => {
  if (data.fromSeat !== state.room?.mySeat) {
    audio.turnPing();
    showToast('Partner asked to undo last move');
  }
});

socket.on('game:undoResolved', (data) => {
  showToast(data.accepted ? '↩ Last move undone!' : 'Undo declined');
});

// Event Wiring
function wireUI() {
  // Prefill saved name / couple key
  if (state.prefs.name) {
    $('create-name').value = state.prefs.name;
    $('join-name').value = state.prefs.name;
  }
  if (state.prefs.coupleKey) {
    $('create-couple-key').value = state.prefs.coupleKey;
  }

  // Create room
  $('create-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('create-name').value.trim();
    const coupleKey = $('create-couple-key').value.trim();
    state.prefs = savePrefs({ name, avatar: createAvatar, coupleKey });
    $('create-error').classList.add('hidden');
    const urlGame = new URLSearchParams(window.location.search).get('game') || '';
    socket.emit('room:create', { name, avatar: createAvatar, coupleKey, gameId: urlGame }, (res) => {
      if (!res?.ok) {
        $('create-error').textContent = res?.error || 'Could not create room.';
        $('create-error').classList.remove('hidden');
        return;
      }
      state.token = res.token;
      state.room = res.state;
      state.roomCode = res.state.code;
      saveSession(state.roomCode, state.token);
      audio.score();
      renderRoom(null);
    });
  });

  // Join room
  $('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('join-code').value.trim().toUpperCase();
    const name = $('join-name').value.trim();
    state.prefs = savePrefs({ name, avatar: joinAvatar });
    $('join-error').classList.add('hidden');
    socket.emit('room:join', { code, name, avatar: joinAvatar, token: loadSession(code) }, (res) => {
      if (!res?.ok) {
        $('join-error').textContent = res?.error || 'Could not join room.';
        $('join-error').classList.remove('hidden');
        return;
      }
      state.token = res.token;
      state.room = res.state;
      state.roomCode = res.state.code;
      saveSession(state.roomCode, state.token);
      audio.score();
      renderRoom(null);
    });
  });

  // Header actions
  $('brand-btn').addEventListener('click', () => {
    if (state.room && state.room.status !== 'lobby') {
      socket.emit('game:lobby', { code: state.roomCode, token: state.token });
    }
  });

  const copyInvite = async () => {
    const link = inviteUrl();
    try {
      await navigator.clipboard.writeText(link);
      showToast('Invite link copied!');
    } catch (_) {
      showToast(`Code: ${state.roomCode}`);
    }
  };
  $('header-room-pill').addEventListener('click', copyInvite);
  $('copy-invite-btn').addEventListener('click', copyInvite);
  $('share-invite-btn').addEventListener('click', () => {
    if (navigator.share) {
      navigator.share({ title: 'Iddaram — Play with me!', text: `Join my game room ${state.roomCode}`, url: inviteUrl() }).catch(() => {});
    } else {
      copyInvite();
    }
  });

  $('sound-toggle-btn').textContent = audio.muted ? '🔇' : '🔊';
  $('sound-toggle-btn').addEventListener('click', () => {
    const muted = audio.toggleMute();
    $('sound-toggle-btn').textContent = muted ? '🔇' : '🔊';
  });

  $('leave-room-btn').addEventListener('click', () => {
    if (!confirm('Leave this room?')) return;
    state.room = null;
    state.roomCode = null;
    state.token = null;
    updateUrl();
    renderRoom(null);
  });

  $('switch-game-btn').addEventListener('click', () => {
    audio.click();
    socket.emit('game:lobby', { code: state.roomCode, token: state.token });
  });

  $('undo-btn').addEventListener('click', () => {
    audio.click();
    socket.emit('game:undoRequest', { code: state.roomCode, token: state.token }, (res) => {
      if (!res?.ok && res?.error) showToast(res.error);
    });
  });

  $('playlist-end-btn').addEventListener('click', () => {
    socket.emit('playlist:end', { code: state.roomCode, token: state.token });
  });

  // Reactions & Chat
  document.querySelectorAll('.react-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.emit('hub:reaction', { code: state.roomCode, item: btn.dataset.react });
    });
  });

  $('chat-toggle-btn').addEventListener('click', () => {
    state.chatOpen = !state.chatOpen;
    $('chat-drawer').classList.toggle('hidden', !state.chatOpen);
    if (state.chatOpen) {
      state.unreadChat = 0;
      updateUnreadBadge();
      $('chat-input').focus();
    }
  });
  $('chat-close-btn').addEventListener('click', () => {
    state.chatOpen = false;
    $('chat-drawer').classList.add('hidden');
  });
  document.querySelectorAll('.chat-quick button').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.emit('hub:chat', { code: state.roomCode, token: state.token, text: btn.dataset.nudge });
    });
  });
  $('chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('chat-input');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    socket.emit('hub:chat', { code: state.roomCode, token: state.token, text });
  });

  // Modals close
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => $(btn.dataset.close).classList.add('hidden'));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) bg.classList.add('hidden');
    });
  });

  // Theme modal
  $('theme-btn').addEventListener('click', () => {
    const mode = document.documentElement.dataset.mode || 'light';
    const pal = document.documentElement.dataset.palette || 'coral-teal';
    document.querySelectorAll('[data-set-mode]').forEach((b) => b.classList.toggle('active', b.dataset.setMode === mode));
    document.querySelectorAll('[data-set-palette]').forEach((b) => b.classList.toggle('active', b.dataset.setPalette === pal));
    $('modal-theme').classList.remove('hidden');
  });
  document.querySelectorAll('[data-set-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.setMode;
      document.documentElement.dataset.mode = mode;
      state.prefs = savePrefs({ mode });
      document.querySelectorAll('[data-set-mode]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
  document.querySelectorAll('[data-set-palette]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const palette = btn.dataset.setPalette;
      document.documentElement.dataset.palette = palette;
      state.prefs = savePrefs({ palette });
      document.querySelectorAll('[data-set-palette]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
  document.querySelectorAll('#timer-options .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const turnTimerSec = Number(btn.dataset.timer);
      socket.emit('room:options', { code: state.roomCode, token: state.token, turnTimerSec });
    });
  });

  // Wheel modal
  $('wheel-btn').addEventListener('click', () => {
    const candidates = getFilteredGames().map((g) => g.id);
    const list = candidates.length ? candidates : state.games.map((g) => g.id);
    drawWheel(list, state.wheelAngle);
    $('wheel-result').textContent = '';
    $('wheel-play-btn').classList.add('hidden');
    $('modal-wheel').classList.remove('hidden');
  });
  $('wheel-spin-btn').addEventListener('click', () => {
    const candidates = getFilteredGames().map((g) => g.id);
    const list = candidates.length ? candidates : state.games.map((g) => g.id);
    socket.emit('hub:wheelSpin', { code: state.roomCode, candidates: list });
  });
  $('wheel-play-btn').addEventListener('click', () => {
    if (!state.wheelChosenGameId) return;
    $('modal-wheel').classList.add('hidden');
    socket.emit('game:select', { code: state.roomCode, token: state.token, gameId: state.wheelChosenGameId });
  });

  // Playlist modal
  $('playlist-btn').addEventListener('click', () => {
    if (!state.playlistPicked.length) {
      state.playlistPicked = state.games.slice(0, 3).map((g) => g.id);
    }
    const render = () => {
      $('playlist-options').innerHTML = state.games
        .map((g) => {
          const idx = state.playlistPicked.indexOf(g.id);
          return `<button type="button" class="playlist-opt${idx >= 0 ? ' picked' : ''}" data-gid="${g.id}">
            <span>${escapeHtml(g.icon)} ${escapeHtml(g.name)}</span>
            <span>${idx >= 0 ? `#${idx + 1}` : '+'}</span>
          </button>`;
        })
        .join('');
      $('playlist-options').querySelectorAll('.playlist-opt').forEach((b) => {
        b.addEventListener('click', () => {
          const id = b.dataset.gid;
          const idx = state.playlistPicked.indexOf(id);
          if (idx >= 0) state.playlistPicked.splice(idx, 1);
          else if (state.playlistPicked.length < 7) state.playlistPicked.push(id);
          render();
          audio.click();
        });
      });
    };
    render();
    $('modal-playlist').classList.remove('hidden');
  });
  $('playlist-start-btn').addEventListener('click', () => {
    if (state.playlistPicked.length < 2) {
      showToast('Pick at least 2 games!');
      return;
    }
    socket.emit('playlist:start', { code: state.roomCode, token: state.token, gameIds: state.playlistPicked }, (res) => {
      if (!res?.ok) return showToast(res?.error || 'Could not start playlist');
      $('modal-playlist').classList.add('hidden');
    });
  });

  // History modal
  $('history-btn').addEventListener('click', openHistoryModal);
  $('export-history-btn').addEventListener('click', () => {
    const blob = new Blob([exportHistoryJSON()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'iddaram-history.json';
    a.click();
  });
  $('import-history-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const count = importHistoryJSON(await file.text());
      showToast(`Imported ${count} matches!`);
      openHistoryModal();
    } catch (err) {
      showToast('Invalid JSON backup file.');
    }
  });
}

// Boot
async function boot() {
  try {
    const res = await fetch('/api/games');
    const data = await res.json();
    state.games = data.games || [];
    state.gamesById = new Map(state.games.map((g) => [g.id, g]));
    if (Array.isArray(data.avatars)) state.avatars = data.avatars;
  } catch (err) {
    console.error('Failed to fetch games catalog', err);
  }

  renderAvatarPicker('create-avatars', createAvatar, (av) => { createAvatar = av; });
  renderAvatarPicker('join-avatars', joinAvatar, (av) => { joinAvatar = av; });
  renderPreviewShelf();
  wireUI();

  // Auto-reconnect if ?room=CODE is present with saved token
  const params = new URLSearchParams(window.location.search);
  const urlRoom = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (urlRoom) {
    $('join-code').value = urlRoom;
    const savedToken = loadSession(urlRoom);
    if (savedToken) {
      socket.emit('room:join', { code: urlRoom, token: savedToken }, (res) => {
        if (res?.ok) {
          state.token = res.token;
          state.room = res.state;
          state.roomCode = res.state.code;
          renderRoom(null);
        }
      });
    }
  }
}

boot();
