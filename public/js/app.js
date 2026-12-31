import { audio, haptics } from './audio.js';
import { launchConfetti } from './confetti.js';
import { VoiceChat, formatVoiceTime } from './voice.js';
import {
  loadPrefs,
  savePrefs,
  loadLocalHistory,
  recordLocalMatch,
  summarizeLocal,
  exportHistoryJSON,
  importHistoryJSON,
  generateRandomNickname,
  extractOpponents,
  filterMatchesByOpponent,
  getOpponentKey,
  addCustomStake,
  removeCustomStake,
  computeMilestones,
} from './history.js';
import {
  subscribeIdToken,
  signInWithGoogle,
  signOutGoogle,
  loadCloudProfile,
  saveCloudProfile,
  recordCloudMatch,
  loadCloudMatches,
  getStandaloneUrl,
} from './firebase-bundle.js';

const DEFAULT_TITLE = 'Iddaram — Play Games Together';
const CATEGORIES = ['All', 'Favorites', 'Originals', '3D', 'Quick', 'Strategy', 'Board', 'Word', 'Classic'];
const HISTORY_ENABLED = true;

const socket = io();

const state = {
  games: [],
  gamesById: new Map(),
  avatars: ['🦊', '🐻', '🐼', '🐰', '🐱', '🐶', '🐨', '🦋', '🌸', '🍓', '☕', '🌙', '⭐', '🔥', '🎮', '💖'],
  prefs: loadPrefs(),
  user: null,
  idToken: null,
  lastAuthedUid: null,
  awaitingSignInEvent: false,
  pendingGatedAction: null,
  profileSyncTimer: null,
  homeMode: 'start', // 'start' | 'join'
  myAvatar: '🦊',
  room: null,
  token: null,
  roomCode: null,
  activeFilter: 'All',
  selectedOpponentKey: 'all',
  historyMatches: [],
  mountedGameId: null,
  mountedModule: null,
  mountingGameId: null,
  mountSeq: 0,
  loadedCss: new Set(),
  chatOpen: false,
  unreadChat: 0,
  lastTurnMine: null,
  timerInterval: null,
  lastTickSec: null,
  lastServerDeadline: null,
  localTurnDeadline: null,
  titleFlashInterval: null,
  wheelChosenGameId: null,
  wheelAngle: 0,
  playlistPicked: [],
  setupGameId: null,
  setupMode: 'lobby', // 'lobby' | 'rematch'
  lastCelebrateAt: 0,
  lastEndSoundAt: 0,
  victoryDismissed: false,
  victoryRevealPending: false,
  pendingEndResult: null,
  victoryTimer: null,
  lastRoundKey: null,
  lastSeenChatId: null,
  chatFlashInterval: null,
  emojiPopoverOpen: false,
  voice: { status: 'idle', mode: 'p2p', muted: false, partnerMuted: false, localSpeaking: false, partnerSpeaking: false, audioBlocked: false, callerName: '', elapsedSec: 0 },
};

state.myAvatar = state.prefs.avatar || '🦊';

// Apply saved theme immediately
const PALETTE_THEME_COLORS = {
  'coral-teal': '#E05A47',
  'rose-gold': '#D14D72',
  'lavender-sage': '#7B5EA7',
  'sunset-ocean': '#E4713B',
};

function syncThemeMeta() {
  const mode = document.documentElement.dataset.mode || 'light';
  const pal = document.documentElement.dataset.palette || 'coral-teal';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', mode === 'dark' ? '#17181B' : PALETTE_THEME_COLORS[pal] || '#E05A47');
  }
}

document.documentElement.dataset.mode = state.prefs.mode || 'light';
document.documentElement.dataset.palette = state.prefs.palette || 'coral-teal';
syncThemeMeta();

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Game illustrations (public/js/gameArt.js). Loaded lazily so Home never breaks if the file is missing.
let gameArtFn = null;
import('./gameArt.js')
  .then((mod) => {
    if (typeof mod?.getGameArt !== 'function') return;
    gameArtFn = mod.getGameArt;
    if (state.games.length) renderPreviewShelf();
    if (state.room) renderGamesGrid();
  })
  .catch(() => {});

function gameArtHtml(g) {
  try {
    const svg = gameArtFn ? gameArtFn(g.id) : '';
    if (svg && typeof svg === 'string') return svg;
  } catch (_) {}
  return `<span class="art-emoji" aria-hidden="true">${escapeHtml(g.icon || '🎮')}</span>`;
}

function showToast(msg, onClick = null) {
  const wrap = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast${onClick ? ' is-clickable' : ''}`;
  el.textContent = msg;
  if (onClick) {
    el.addEventListener('click', () => {
      onClick();
      el.remove();
    });
  }
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, onClick ? 4200 : 2500);
}

function closeAllModals() {
  ['modal-game-setup', 'modal-theme', 'modal-wheel', 'modal-playlist', 'modal-history', 'modal-leave', 'modal-account', 'signin-gate-sheet'].forEach((id) => {
    $(id)?.classList.add('hidden');
  });
  state.pendingGatedAction = null;
  state.setupMode = 'lobby';
  $('emoji-popover')?.classList.add('hidden');
  state.emojiPopoverOpen = false;
}

const FREE_PALETTE = 'coral-teal';
const FREE_BOT_KEY = 'iddaram_free_bot_used';

function hasUsedFreeBotTrial() {
  try {
    return localStorage.getItem(FREE_BOT_KEY) === '1';
  } catch (_) {
    return false;
  }
}

function markFreeBotTrialUsed() {
  try {
    localStorage.setItem(FREE_BOT_KEY, '1');
  } catch (_) {}
}

function canUseFreeBotTrial() {
  return !isSignedIn() && !hasUsedFreeBotTrial();
}

const GOOGLE_G_SVG = `<svg class="google-g-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3.02h3.88c2.27-2.09 3.54-5.17 3.54-8.89z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3.02c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.11A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.28 14.27A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.27V6.62H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.11z"/><path fill="#EA4335" d="M12 4.78c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.11c.95-2.84 3.6-4.95 6.72-4.95z"/></svg>`;

const SIGNIN_GATE_COPY = {
  voice: {
    icon: '🎙️',
    title: 'Unlock live voice chat',
    desc: 'Sign in with Google to talk live with your friend while you play. Quick reactions stay free for everyone.',
  },
  chat: {
    icon: '💬',
    title: 'Sign in to chat',
    desc: 'Sign in with Google to send cozy text messages to your friend. Emoji reactions are always free.',
  },
  history: {
    icon: '📊',
    title: 'See your full match history',
    desc: 'Sign in with Google to unlock every past match, per-friend scoreboards, and automatic Cloud SQL sync.',
  },
  favorites: {
    icon: '⭐',
    title: 'Save your favorite games',
    desc: 'Sign in with Google to star games you love and keep your favorites synced across every device.',
  },
  palette: {
    icon: '🎨',
    title: 'Unlock extra color themes',
    desc: 'Coral & Teal plus Warm Light / Cozy Night are free. Sign in with Google to unlock Rose & Gold, Lavender & Sage, and Sunset & Ocean.',
  },
  playlist: {
    icon: '🏆',
    title: 'Host a Game Night',
    desc: 'Sign in with Google to create custom Best of 3, 5, or 7 playlists with playful stakes. Joining a friend’s Game Night is always free!',
  },
  export: {
    icon: '📦',
    title: 'Export & import your history',
    desc: 'Sign in with Google to back up or restore your match history as JSON anytime.',
  },
  bot: {
    icon: '🤖',
    title: 'Play vs Iddaram Bot',
    desc: 'Sign in with Google to challenge Iddaram Bot solo across 23 games on Easy, Medium, or Hard!',
  },
};

function isSignedIn() {
  return Boolean(state.user);
}

function applyLockBadge(el, locked) {
  if (!el) return;
  el.classList.toggle('is-locked', locked);
  let badge = el.querySelector(':scope > .lock-badge');
  if (locked) {
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'lock-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = '🔒';
      el.appendChild(badge);
    }
  } else if (badge) {
    badge.remove();
  }
}

function openSignInGate(featureKey) {
  const copy = SIGNIN_GATE_COPY[featureKey] || SIGNIN_GATE_COPY.favorites;
  const iconEl = $('gate-icon');
  const titleEl = $('gate-title');
  const descEl = $('gate-desc');
  if (iconEl) iconEl.textContent = copy.icon;
  if (titleEl) titleEl.textContent = copy.title;
  if (descEl) descEl.textContent = copy.desc;
  const sheet = $('signin-gate-sheet');
  if (sheet) {
    sheet.dataset.feature = featureKey || '';
    sheet.classList.remove('hidden');
  }
  audio.click();
}

function closeSignInGate({ clearPending = true } = {}) {
  $('signin-gate-sheet')?.classList.add('hidden');
  if (clearPending) state.pendingGatedAction = null;
}

function requireSignIn(featureKey, onAuthed) {
  if (isSignedIn()) {
    if (typeof onAuthed === 'function') onAuthed();
    return true;
  }
  state.pendingGatedAction = typeof onAuthed === 'function' ? onAuthed : null;
  openSignInGate(featureKey);
  return false;
}

function applyPalette(palette) {
  if (!palette) return;
  document.documentElement.dataset.palette = palette;
  state.prefs = savePrefs({ palette });
  syncThemeMeta();
  syncProfileToCloud();
  document.querySelectorAll('[data-set-palette]').forEach((b) => {
    b.classList.toggle('active', b.dataset.setPalette === palette);
  });
}

function syncSignInLocks() {
  const locked = !isSignedIn();

  // Palette swatches (coral-teal stays free)
  document.querySelectorAll('[data-set-palette]').forEach((btn) => {
    const pal = btn.dataset.setPalette;
    applyLockBadge(btn, locked && pal !== FREE_PALETTE);
  });

  // Game Night host & custom stakes vault buttons
  applyLockBadge($('home-playlist-btn'), locked);
  applyLockBadge($('playlist-btn'), locked);
  applyLockBadge($('save-stake-btn'), locked);

  // Bot mode buttons (1 free trial on Home; room:addBot stays gated)
  applyLockBadge($('play-bot-btn'), locked && !canUseFreeBotTrial());
  applyLockBadge($('landing-bot-btn'), locked && !canUseFreeBotTrial());
  applyLockBadge($('waiting-bot-btn'), locked);

  // History export / import buttons
  applyLockBadge($('export-history-btn'), locked);
  applyLockBadge($('import-history-label'), locked);

  // Voice button lock badge (only when idle or ringing)
  const voiceBtn = $('voice-start-btn');
  if (voiceBtn) {
    const voiceLockable = locked && (state.voice.status === 'idle' || state.voice.status === 'ringing');
    applyLockBadge(voiceBtn, voiceLockable);
  }

  // Voice invite accept button copy/class
  const voiceAcceptBtn = $('voice-accept-btn');
  if (voiceAcceptBtn) {
    voiceAcceptBtn.classList.toggle('voice-invite-signin', locked);
    voiceAcceptBtn.textContent = locked ? 'Sign in to join voice' : 'Join';
  }

  // Chat composer vs guest gate card
  const chatForm = $('chat-form');
  const chatGate = $('chat-signin-gate');
  if (chatForm) chatForm.classList.toggle('hidden', locked);
  if (chatGate) chatGate.classList.toggle('hidden', !locked);

  // Subtle locked marker on favorite stars (no badge clutter on tiny stars)
  document.querySelectorAll('#view-home [data-fav], #lobby-games-grid [data-fav]').forEach((btn) => {
    btn.classList.toggle('is-locked', locked);
  });
}

function getCurrentGameMeta(r = state.room) {
  const gid = r?.game?.id || r?.selectedGameId;
  return gid ? state.gamesById.get(gid) || r?.game?.meta || null : null;
}

function openGameSetupModal(gameId, mode = 'lobby') {
  state.setupGameId = gameId;
  state.setupMode = mode;
  renderGameSetupModal(gameId, mode);
  $('modal-game-setup').classList.remove('hidden');
}

function buildPlaylistStakeHtml(pl, players) {
  if (!pl || !pl.active || !pl.completed || !pl.stake) return '';
  const pLeader = pl.wins[0] > pl.wins[1]
    ? players[0]?.name
    : pl.wins[1] > pl.wins[0]
      ? players[1]?.name
      : null;
  if (pLeader) {
    return `🎁 <span>${escapeHtml(pLeader)} wins the stake:</span> <strong>${escapeHtml(pl.stake)}</strong>`;
  }
  return `🤝 <span>Game Night tied · Stake rolls over:</span> <strong>${escapeHtml(pl.stake)}</strong>`;
}

function openChatDrawer() {
  state.chatOpen = true;
  state.unreadChat = 0;
  stopChatTitleFlash();
  const msgs = state.room?.chat || [];
  if (msgs.length) state.lastSeenChatId = msgs[msgs.length - 1].id;
  $('chat-drawer')?.classList.remove('hidden');
  $('emoji-popover')?.classList.add('hidden');
  state.emojiPopoverOpen = false;
  syncSignInLocks();
  updateUnreadBadge();
  const list = $('chat-list');
  if (list) list.scrollTop = list.scrollHeight;
  if (isSignedIn()) {
    setTimeout(() => $('chat-input')?.focus(), 60);
  }
}

function startChatTitleFlash(senderName) {
  if (!document.hidden || state.chatFlashInterval) return;
  let flip = false;
  state.chatFlashInterval = setInterval(() => {
    flip = !flip;
    document.title = flip ? `💬 ${senderName} sent a message!` : DEFAULT_TITLE;
  }, 950);
}

function stopChatTitleFlash() {
  if (state.chatFlashInterval) {
    clearInterval(state.chatFlashInterval);
    state.chatFlashInterval = null;
    if (!state.titleFlashInterval) document.title = DEFAULT_TITLE;
  }
}

// Rate-limited celebration helpers (prevents double audio/confetti from game + hub)
function celebrateConfetti(count = 120, opts = {}) {
  const now = Date.now();
  if (!opts.force && now - state.lastCelebrateAt < 1200) return;
  state.lastCelebrateAt = now;
  launchConfetti(count, opts);
}

function hideVictoryOverlay() {
  if (state.victoryTimer) {
    clearTimeout(state.victoryTimer);
    state.victoryTimer = null;
  }
  state.victoryRevealPending = false;
  state.pendingEndResult = null;
  $('victory-overlay')?.classList.add('hidden');
}

function buildVictoryChallenge(r, res) {
  const gameId = r?.game?.id || '';
  const gameName = r?.game?.meta?.name || state.gamesById.get(gameId)?.name || 'a game';
  const playUrl = `${window.location.origin}/play/${encodeURIComponent(gameId)}`;
  let headline;
  if (res?.isTie) {
    headline = `We just tied at ${gameName} on Iddaram! Think you can break the tie? 🤝`;
  } else if (res?.winnerSeat === r?.mySeat) {
    headline = `I just won ${gameName} on Iddaram! Think you can beat me? 🎮`;
  } else {
    headline = `Just played ${gameName} on Iddaram — up for a match? 🎮`;
  }
  return {
    gameId,
    text: `${headline}\n${playUrl}`,
  };
}

function syncVictorySignInNudge() {
  const victoryNudge = $('victory-signin-nudge');
  const victoryNudgeBtn = $('victory-signin-btn');
  const signedIn = isSignedIn();
  const isGuestBotFinish = !signedIn && Boolean(state.room?.isBotRoom && state.room?.status === 'finished');
  if (victoryNudgeBtn) {
    victoryNudgeBtn.textContent = isGuestBotFinish
      ? 'Enjoyed the match? Sign in for unlimited Bot games & synced stats!'
      : '☁️ Sign in with Google to save this match';
  }
  victoryNudge?.classList.toggle('hidden', signedIn || (!state.lastFinishedMatch && !isGuestBotFinish));
}

function renderVictoryOverlay() {
  const overlay = $('victory-overlay');
  const r = state.room;
  if (!overlay || r?.status !== 'finished' || !r.game?.result || state.victoryDismissed) {
    overlay?.classList.add('hidden');
    return;
  }

  const res = r.game.result;
  const iWon = !res.isTie && res.winnerSeat === r.mySeat;
  const winner = res.winnerSeat === 0 || res.winnerSeat === 1 ? r.players[res.winnerSeat] : null;
  const me = r.players[r.mySeat];
  const partner = r.players[r.mySeat === 0 ? 1 : 0];
  const wins = r.score?.wins || [0, 0];
  const pl = r.playlist;

  const card = overlay.querySelector('.victory-card');
  card.className = `victory-card ${res.isTie ? 'is-tie' : iWon ? 'is-win' : 'is-loss'}`;

  if (res.isTie) {
    $('victory-badge').textContent = '🤝';
    $('victory-avatar-wrap').innerHTML = `
      <div class="victory-avatar">${escapeHtml(r.players[0]?.avatar || '🦊')}</div>
      <div class="victory-avatar">${escapeHtml(r.players[1]?.avatar || '🐰')}</div>
    `;
    $('victory-title').textContent = "It's a Tie!";
  } else {
    $('victory-badge').textContent = iWon ? '🏆' : '👑';
    $('victory-avatar-wrap').innerHTML = `<div class="victory-avatar">${escapeHtml(winner?.avatar || '🎉')}</div>`;
    $('victory-title').textContent = iWon
      ? `You Won, ${me?.name || ''}!`
      : `${winner?.name || 'Friend'} Won!`;
  }

  $('victory-subtitle').textContent = res.summary || (r.game?.meta?.name || 'Great game!');
  $('victory-score-pill').innerHTML = `
    <span>${escapeHtml(r.players[0]?.avatar || '')} ${escapeHtml(r.players[0]?.name || 'P1')} <strong>${wins[0]}</strong></span>
    <span style="color:var(--ink-soft);">—</span>
    <span><strong>${wins[1]}</strong> ${escapeHtml(r.players[1]?.name || 'P2')} ${escapeHtml(r.players[1]?.avatar || '')}</span>
  `;

  const rematchLabel = r.isBotRoom
    ? 'Rematch'
    : me?.rematchReady
      ? 'Waiting for friend…'
      : partner?.rematchReady
        ? 'Accept Rematch!'
        : 'Rematch';

  let playlistBtn = '';
  if (pl && pl.active) {
    if (pl.completed) {
      const pLeader = pl.wins[0] > pl.wins[1] ? r.players[0]?.name : pl.wins[1] > pl.wins[0] ? r.players[1]?.name : null;
      $('victory-title').textContent = pLeader ? `🏆 ${pLeader} Wins Game Night!` : '🏆 Game Night Tied!';
      playlistBtn = `<button type="button" class="btn btn-secondary btn-lg" id="v-playlist-next">Finish Game Night</button>`;
    } else {
      playlistBtn = `<button type="button" class="btn btn-secondary btn-lg" id="v-playlist-next">Next Game (${pl.currentIndex + 2}/${pl.totalGames}) →</button>`;
    }
  }

  const stakePill = $('victory-stake-pill');
  const stakeHtml = buildPlaylistStakeHtml(pl, r.players);
  if (stakePill) {
    if (stakeHtml) {
      stakePill.innerHTML = stakeHtml;
      stakePill.classList.remove('hidden');
    } else {
      stakePill.innerHTML = '';
      stakePill.classList.add('hidden');
    }
  }

  const gameMeta = getCurrentGameMeta(r);
  const hasRules = Array.isArray(gameMeta?.settingSchema) && gameMeta.settingSchema.length > 0;
  const challenge = buildVictoryChallenge(r, res);
  const shareRow = challenge.gameId
    ? `
      <div class="victory-share-row">
        <a class="btn btn-sm victory-wa-btn" id="v-share-wa" href="https://wa.me/?text=${encodeURIComponent(challenge.text)}" target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
        <button type="button" class="btn btn-soft btn-sm" id="v-copy-challenge">Copy challenge</button>
      </div>
    `
    : '';

  $('victory-actions').innerHTML = `
    ${playlistBtn}
    <button type="button" class="btn btn-primary btn-lg" id="v-rematch" ${me?.rematchReady ? 'disabled' : ''}>${rematchLabel}</button>
    <div class="victory-actions-row">
      ${hasRules ? '<button type="button" class="btn btn-soft" id="v-rules">⚙️ Rules</button>' : ''}
      <button type="button" class="btn btn-soft" id="v-see-board">See Board</button>
      <button type="button" class="btn btn-soft" id="v-all-games">All Games</button>
    </div>
    ${shareRow}
  `;

  $('v-rematch')?.addEventListener('click', () => {
    const emitRematch = () => {
      audio.pop();
      window.__iddaramTrack?.('rematch_requested', { gameId: r.game?.id || '', source: 'victory' });
      socket.emit('game:rematch', { code: state.roomCode, token: state.token });
    };
    if (state.room?.isBotRoom && !isSignedIn()) {
      requireSignIn('bot', emitRematch);
      return;
    }
    emitRematch();
  });
  $('v-share-wa')?.addEventListener('click', () => {
    haptics(10);
    window.__iddaramTrack?.('invite_shared', { source: 'victory_wa', gameId: challenge.gameId });
  });
  $('v-copy-challenge')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(challenge.text);
      haptics(10);
      showToast('Challenge copied! Send it to a friend 🎮');
      window.__iddaramTrack?.('invite_shared', { source: 'victory_copy', gameId: challenge.gameId });
    } catch (_) {
      showToast('Could not copy challenge.');
    }
  });
  $('v-rules')?.addEventListener('click', () => {
    audio.click();
    openGameSetupModal(r.game.id, 'rematch');
  });
  $('v-see-board')?.addEventListener('click', () => {
    state.victoryDismissed = true;
    hideVictoryOverlay();
  });
  $('v-all-games')?.addEventListener('click', () => {
    hideVictoryOverlay();
    socket.emit('game:lobby', { code: state.roomCode, token: state.token });
  });
  $('v-playlist-next')?.addEventListener('click', () => {
    const snapPl = state.room?.playlist ? { ...state.room.playlist, scores: { ...(state.room.playlist.scores || {}) } } : null;
    const snapPlayers = state.room?.players ? state.room.players.map((p) => ({ ...p })) : [];
    const isFinal = snapPl && snapPl.currentIndex + 1 >= snapPl.totalGames;
    hideVictoryOverlay();
    socket.emit('playlist:next', { code: state.roomCode, token: state.token });
    if (isFinal) openNightRecap(snapPl, snapPlayers);
  });

  syncVictorySignInNudge();
  overlay.classList.remove('hidden');
}

function openNightRecap(pl, players = []) {
  const modal = $('modal-night-recap');
  const body = $('recap-body');
  if (!modal || !body || !pl) return;
  const p0 = players.find((p) => p.seat === 0) || { name: 'Player 1', avatar: '🦊' };
  const p1 = players.find((p) => p.seat === 1) || { name: 'Player 2', avatar: '🐼' };
  const s0 = Number(pl.scores?.[0] ?? 0);
  const s1 = Number(pl.scores?.[1] ?? 0);
  const isTie = s0 === s1;
  const winnerName = isTie ? "It's a tie!" : s0 > s1 ? `${p0.name} wins!` : `${p1.name} wins!`;
  const stakeText = (pl.stake || '').trim();
  const totalGames = pl.totalGames || 0;

  body.innerHTML = `
    <div class="recap-hero">
      <div class="recap-trophy" aria-hidden="true">${isTie ? '🤝' : '🏆'}</div>
      <div class="recap-winner-name">${escapeHtml(winnerName)}</div>
      <div class="recap-subtitle">Game Night · ${totalGames} game${totalGames === 1 ? '' : 's'} played</div>
    </div>
    <div class="recap-versus">
      <div class="recap-player">
        <span class="recap-avatar" aria-hidden="true">${escapeHtml(p0.avatar || '🦊')}</span>
        <strong>${escapeHtml(p0.name)}</strong>
      </div>
      <div class="recap-score">${s0} – ${s1}</div>
      <div class="recap-player">
        <span class="recap-avatar" aria-hidden="true">${escapeHtml(p1.avatar || '🐼')}</span>
        <strong>${escapeHtml(p1.name)}</strong>
      </div>
    </div>
    ${stakeText ? `<div class="recap-stake-box">🎲 Stake: ${escapeHtml(stakeText)}</div>` : ''}
  `;

  const shareLines = [
    `🏆 Iddaram Game Night Recap (${totalGames} games)`,
    `${p0.avatar || '🦊'} ${p0.name} ${s0} – ${s1} ${p1.name} ${p1.avatar || '🐼'}`,
    isTie ? "Result: Dead even tie! 🤝" : `Champion: ${s0 > s1 ? p0.name : p1.name}! 🎉`,
  ];
  if (stakeText) shareLines.push(`Stake: ${stakeText}`);
  shareLines.push(`Play together: ${window.location.origin}`);
  const shareText = shareLines.join('\n');

  const waBtn = $('recap-wa-btn');
  if (waBtn) waBtn.href = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
  modal.dataset.recapText = shareText;
  $('recap-guest-nudge')?.classList.toggle('hidden', isSignedIn());
  modal.classList.remove('hidden');
  celebrateConfetti(90);
}

function isDelayedReplayGame(gameId) {
  return (
    gameId === 'airhockey' ||
    gameId === 'carrom' ||
    gameId === 'cuppong' ||
    gameId === 'mindsync' ||
    gameId === 'perfectcut' ||
    gameId === 'halfhalf'
  );
}

function getReplayRevealDelayMs(r) {
  const gameId = r?.game?.id;
  const frames = Array.isArray(r?.game?.state?.lastShot?.frames) ? r.game.state.lastShot.frames : [];
  // Primary trigger is ctx.onReplayFinished() from the game client once the shot/reveal lands.
  // These values act purely as a generous fallback if a tab is backgrounded / rAF throttled.
  if (gameId === 'carrom') {
    if (frames.length < 2) return 380;
    const durationMs = Math.max(600, Math.min(2000, (frames.length - 1) * 24));
    return durationMs + 2200;
  }
  if (gameId === 'cuppong') {
    if (frames.length < 2) return 380;
    const durationMs = Math.max(700, Math.min(2000, frames.length * 28));
    return durationMs + 2400;
  }
  if (gameId === 'airhockey') {
    if (frames.length < 2) return 380;
    const durationMs = Math.max(520, Math.min(1850, (frames.length - 1) * 22));
    return durationMs + 2100;
  }
  if (gameId === 'mindsync' || gameId === 'perfectcut') return 4200;
  if (gameId === 'halfhalf') return 5600;
  if (gameId === 'ludo') return 1500;
  if (gameId === 'snakesladders') return 680;
  return 380;
}

function triggerVictoryRevealNow() {
  if (state.victoryTimer) {
    clearTimeout(state.victoryTimer);
    state.victoryTimer = null;
  }
  const r = state.room;
  const res = state.pendingEndResult || r?.game?.result;
  state.victoryRevealPending = false;
  state.pendingEndResult = null;
  if (r?.status !== 'finished' || !res) return;

  if (res.isTie) {
    playEndSound('tie');
  } else if (res.winnerSeat === r.mySeat) {
    playEndSound('win');
    haptics([30, 40, 30]);
  } else {
    playEndSound('lose');
  }

  renderResultBanner();
  if (!state.victoryDismissed) {
    if (!res.isTie && res.winnerSeat === r.mySeat) {
      celebrateConfetti(160, { grand: true, force: true });
    } else if (res.isTie) {
      celebrateConfetti(90, { grand: false, force: true });
    }
    renderVictoryOverlay();
  }
}

function scheduleVictoryReveal(pendingResult = null) {
  if (state.victoryDismissed) return;
  if (state.victoryTimer) return;
  if (pendingResult) state.pendingEndResult = pendingResult;
  const delay = getReplayRevealDelayMs(state.room);
  state.victoryTimer = setTimeout(() => {
    state.victoryTimer = null;
    triggerVictoryRevealNow();
  }, delay);
}

function playEndSound(kind) {
  const now = Date.now();
  if (now - state.lastEndSoundAt < 1400) return;
  state.lastEndSoundAt = now;
  if (kind === 'win') audio.win();
  else if (kind === 'tie') audio.tie();
  else audio.lose();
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

function syncProfileToCloud() {
  if (!state.user) return;
  if (state.profileSyncTimer) clearTimeout(state.profileSyncTimer);
  state.profileSyncTimer = setTimeout(() => {
    saveCloudProfile({
      name: state.prefs.name || state.user?.displayName || '',
      avatar: state.myAvatar || state.prefs.avatar || '🦊',
      palette: document.documentElement.dataset.palette || state.prefs.palette || 'coral-teal',
      mode: document.documentElement.dataset.mode || state.prefs.mode || 'light',
      favorites: getFavorites(),
    }).catch(() => {});
  }, 350);
}

function getFavorites() {
  return Array.isArray(state.prefs.favorites) ? state.prefs.favorites : [];
}

function toggleFavorite(gameId) {
  const favs = new Set(getFavorites());
  const added = !favs.has(gameId);
  if (added) favs.add(gameId);
  else favs.delete(gameId);
  const next = Array.from(favs);
  state.prefs = savePrefs({ favorites: next });
  syncProfileToCloud();
  if (added && !state.user && !state.favoriteToastShown) {
    state.favoriteToastShown = true;
    showToast('⭐ Saved on this device · Sign in anytime to sync');
  }
  renderGamesGrid();
  audio.click();
}

function getSessionKey(code) {
  return `iddaram_session_${code}`;
}

function saveSession(code, token) {
  try {
    // Use sessionStorage so refresh reconnects cleanly while two tabs in one browser stay two separate players!
    sessionStorage.setItem(getSessionKey(code), token);
  } catch (_) {}
}

function loadSession(code) {
  try {
    return sessionStorage.getItem(getSessionKey(code)) || '';
  } catch (_) {
    return '';
  }
}

function clearSession(code) {
  if (!code) return;
  try {
    sessionStorage.removeItem(getSessionKey(code));
    localStorage.removeItem(getSessionKey(code));
  } catch (_) {}
}

function updateUrl() {
  const url = new URL(window.location.href);
  if (state.roomCode) {
    url.searchParams.set('room', state.roomCode);
    if (state.room?.selectedGameId) url.searchParams.set('game', state.room.selectedGameId);
    else url.searchParams.delete('game');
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

// ---------- Invite / waiting card ("two seats") ----------
function inviteMessage() {
  const r = state.room;
  const me = r?.players?.[r.mySeat] || r?.players?.[0];
  const g = r?.selectedGameId ? state.gamesById.get(r.selectedGameId) : null;
  const who = me?.name ? `${me.avatar || ''} ${me.name}`.trim() : 'Your friend';
  const what = g ? `${g.icon} ${g.name}` : 'a game';
  return `${who} invited you to play ${what} on Iddaram! 🎮\nRoom code: ${state.roomCode}\n${inviteUrl()}`;
}

function renderCodeBoxes(el, code) {
  if (!el) return;
  const clean = String(code || '').toUpperCase();
  if (el.dataset.code === clean) return;
  el.dataset.code = clean;
  el.innerHTML = clean
    .padEnd(6, '-')
    .slice(0, 6)
    .split('')
    .map((ch) => `<span class="wr-code-box" aria-hidden="true">${escapeHtml(ch)}</span>`)
    .join('');
  el.setAttribute('aria-label', `Room code ${clean.split('').join(' ')}. Tap to copy`);
}

let qrModulePromise = null;
function renderInviteQr(url) {
  const el = $('wr-qr-code');
  if (!el || el.dataset.url === url) return;
  el.dataset.url = url;
  qrModulePromise = qrModulePromise || import('./qr-bundle.js');
  qrModulePromise
    .then(({ qrSvg }) => {
      if (el.dataset.url === url) el.innerHTML = qrSvg(url, { label: 'Invite QR code' });
    })
    .catch((err) => {
      console.warn('QR unavailable', err);
      el.closest('.wr-qr')?.classList.add('hidden');
    });
}

function setFriendSeat(friend) {
  const seat = $('wr-friend-seat');
  const av = $('wr-friend-avatar');
  const tag = $('wr-friend-name');
  if (!seat || !av || !tag) return;
  if (friend) {
    seat.classList.add('is-joined');
    av.classList.remove('wr-avatar-empty');
    av.textContent = friend.avatar || '🐰';
    tag.textContent = `${friend.name || 'Friend'} joined!`;
  } else {
    seat.classList.remove('is-joined');
    av.classList.add('wr-avatar-empty');
    av.textContent = '?';
    tag.innerHTML = '<span class="wr-dot" aria-hidden="true"></span>Waiting for friend…';
  }
}

function celebrateFriendJoined(friend) {
  const name = friend?.name || 'Your friend';
  state.wrJustCelebrated = true;
  setFriendSeat(friend);
  audio.score();
  haptics([20, 40, 20]);
  celebrateConfetti(70, { force: true });
  showToast(`${friend?.avatar || '🎉'} ${name} joined!`);
  const live = $('wr-live');
  if (live) live.textContent = `${name} joined the room. Pick a game to play!`;
  clearTimeout(state.wrCelebrateTimer);
  state.wrCelebrateTimer = setTimeout(() => {
    state.wrCelebrating = false;
    state.wrCelebrateTimer = null;
    if (state.room) renderRoom(null);
  }, 1900);
}

function renderWaitingCard(r, partnerPresent, pickedMeta) {
  const banner = $('waiting-banner');
  if (!banner) return;
  const wasWaiting = state.wrWaitingVisible && state.wrWaitingCode === r.code;

  // Friend just arrived while the waiting card was on screen: hold the card briefly for the "pop" moment.
  if (!r.isBotRoom && partnerPresent && wasWaiting && !state.wrCelebrating && r.players.length === 2) {
    state.wrCelebrating = true;
    state.wrWaitingVisible = false;
    const friend = r.players.find((p) => p.seat !== r.mySeat) || r.players[1];
    celebrateFriendJoined(friend);
    return;
  }
  if (state.wrCelebrating) return; // keep celebratory state until the timer re-renders

  const waiting = !partnerPresent && !r.isBotRoom;
  banner.classList.toggle('hidden', !waiting);
  state.wrWaitingVisible = waiting;
  state.wrWaitingCode = r.code;
  if (!waiting) return;

  const me = r.players.find((p) => p.seat === r.mySeat) || r.players[0];
  $('wr-me-avatar').textContent = me?.avatar || state.myAvatar || '🦊';
  $('wr-me-name').textContent = `${me?.name || 'You'} (you)`;
  setFriendSeat(null);

  $('waiting-title').textContent = pickedMeta
    ? `Invite your friend to ${pickedMeta.name} ${pickedMeta.icon}`
    : 'Invite your friend';
  $('waiting-subtitle').textContent = pickedMeta
    ? 'Send the link or code — once they join, tap Play!'
    : 'Once your friend joins, pick any game below to start.';

  renderCodeBoxes($('waiting-code'), r.code);
  const url = inviteUrl();
  $('wa-invite-btn').href = `https://wa.me/?text=${encodeURIComponent(inviteMessage())}`;
  $('share-invite-btn').classList.toggle('hidden', typeof navigator.share !== 'function');
  renderInviteQr(url);
}

// ---------- Home invite preview (?room=CODE) ----------
function renderInvitePreview(info) {
  const el = $('invite-preview');
  if (!el || !info?.exists) return;
  const g = info.selectedGameId ? state.gamesById.get(info.selectedGameId) : null;
  const host = info.hostName || 'Your friend';
  const full = Number(info.playerCount) >= 2;
  el.classList.add('ip-card');
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'Room invitation');
  el.innerHTML = `
    <div class="ip-avatar" aria-hidden="true">${escapeHtml(info.hostAvatar || '🎮')}</div>
    <h2 class="ip-title">${escapeHtml(host)} invited you to ${g ? `${escapeHtml(g.name)} ${escapeHtml(g.icon)}` : 'play'}</h2>
    <p class="ip-meta">Room <strong>${escapeHtml(info.code || '')}</strong></p>
    ${full
      ? `<p class="ip-full">This room is full right now (2/2).</p>`
      : `<button type="button" class="btn btn-primary btn-lg ip-join-btn" id="ip-join-btn">Join ${escapeHtml(host)} →</button>
         <p class="ip-error hidden" id="ip-error" role="alert"></p>
         <button type="button" class="ip-change" id="ip-change-btn">Change name/avatar</button>`}
  `;
  el.classList.remove('hidden');

  $('ip-join-btn')?.addEventListener('click', () => {
    const name = ($('player-name')?.value || '').trim() || state.prefs.name || '';
    if (!name) {
      focusProfileEditor();
      showToast('Pick a nickname first!');
      return;
    }
    const btn = $('ip-join-btn');
    btn.disabled = true;
    state.prefs = savePrefs({ name, avatar: state.myAvatar });
    syncProfileToCloud();
    audio.pop();
    const code = info.code;
    socket.emit('room:join', { code, name, avatar: state.myAvatar, uid: state.user?.uid || null, idToken: state.idToken || null, token: loadSession(code) }, (res) => {
      btn.disabled = false;
      if (!res?.ok) {
        const err = $('ip-error');
        if (err) {
          err.textContent = res?.error || 'Could not join room.';
          err.classList.remove('hidden');
        }
        return;
      }
      state.token = res.token;
      state.room = res.state;
      state.roomCode = res.state.code;
      saveSession(state.roomCode, state.token);
      audio.score();
      haptics(15);
      el.classList.add('hidden');
      renderRoom(null);
    });
  });
  $('ip-change-btn')?.addEventListener('click', focusProfileEditor);
}

function focusProfileEditor() {
  const input = $('player-name');
  if (input && input.offsetParent !== null) {
    input.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => input.focus({ preventScroll: true }), 250);
  } else {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function getPlayerName() {
  const raw = $('player-name')?.value?.trim() || state.prefs.name || '';
  if (!raw) {
    $('player-name')?.focus();
    showToast('Enter your name first!');
    return '';
  }
  state.prefs = savePrefs({ name: raw, avatar: state.myAvatar });
  syncProfileToCloud();
  return raw;
}

function setHomeMode(mode) {
  state.homeMode = mode;
  const joining = mode === 'join';
  $('panel-join')?.classList.toggle('hidden', !joining);
  const toggle = $('join-toggle-btn');
  if (toggle) {
    toggle.setAttribute('aria-expanded', joining ? 'true' : 'false');
    toggle.classList.toggle('is-open', joining);
  }
  // Callers (e.g. boot with ?room=) may set #join-code right after this call: mirror it into the boxes.
  if (joining) queueMicrotask(() => syncOtpFromHidden());
}

async function lookupRoomPreview(code, targetHintEl) {
  const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (clean.length < 6) {
    targetHintEl?.classList.add('hidden');
    return null;
  }
  try {
    const res = await fetch(`/api/rooms/${clean}`);
    if (!res.ok) {
      if (targetHintEl) {
        targetHintEl.textContent = 'No open room found with that code.';
        targetHintEl.classList.remove('hidden');
      }
      return null;
    }
    const data = await res.json();
    const g = data.selectedGameId ? state.gamesById.get(data.selectedGameId) : null;
    if (targetHintEl) {
      targetHintEl.textContent = data.playerCount >= 2
        ? `${data.hostName || 'Someone'}'s room is currently full (2/2).`
        : `Ready to join ${data.hostAvatar || ''} ${data.hostName || 'your friend'}${g ? ` · ${g.icon} ${g.name}` : ''}!`;
      targetHintEl.classList.remove('hidden');
    }
    return data;
  } catch (_) {
    return null;
  }
}

function renderAvatarPicker() {
  const el = $('player-avatars');
  if (el) {
    el.innerHTML = state.avatars
      .slice(0, 8)
      .map((av) => {
        const sel = av === state.myAvatar;
        return `<button type="button" class="avatar-opt${sel ? ' selected' : ''}" data-av="${escapeHtml(av)}" role="radio" aria-checked="${sel ? 'true' : 'false'}" aria-label="Avatar ${escapeHtml(av)}">${escapeHtml(av)}</button>`;
      })
      .join('');
    el.querySelectorAll('.avatar-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.myAvatar = btn.dataset.av;
        state.prefs = savePrefs({ avatar: state.myAvatar });
        syncProfileToCloud();
        el.querySelectorAll('.avatar-opt').forEach((b) => {
          b.classList.toggle('selected', b === btn);
          b.setAttribute('aria-checked', b === btn ? 'true' : 'false');
        });
        audio.click();
        haptics(10);
        refreshYouCard();
      });
    });
  }
  refreshYouCard();
}

// Create room helper (used by Home game tiles, "Invite a friend", friend chips, Spin & Game Night)
function createRoomWithGame(preferredGameId = '', onCreated = null) {
  const name = getPlayerName();
  if (!name) return;
  const turnTimerSec = Number(state.prefs.turnTimerSec || 0);
  $('create-error').classList.add('hidden');
  socket.emit('room:create', { name, avatar: state.myAvatar, uid: state.user?.uid || null, idToken: state.idToken || null, gameId: preferredGameId, turnTimerSec }, (res) => {
    if (!res?.ok) {
      $('create-error').textContent = res?.error || 'Could not create room.';
      $('create-error').classList.remove('hidden');
      return;
    }
    state.token = res.token;
    state.room = res.state;
    state.roomCode = res.state.code;
    saveSession(state.roomCode, state.token);
    window.__iddaramTrack?.('room_created', { mode: 'human', gameId: preferredGameId || '' });
    audio.score();
    renderRoom(null);
    if (typeof onCreated === 'function') {
      try { onCreated(); } catch (err) { console.warn('post-create action failed', err); }
    }
  });
}

const VALID_BOT_DIFFICULTIES = ['easy', 'medium', 'hard'];
const BOT_DIFF_LABELS = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

function normalizeBotDifficulty(diff) {
  const clean = String(diff || '').toLowerCase();
  return VALID_BOT_DIFFICULTIES.includes(clean) ? clean : 'medium';
}

function getBotDifficulty() {
  return normalizeBotDifficulty(state.prefs.botDifficulty);
}

function formatBotDifficulty(diff) {
  return BOT_DIFF_LABELS[normalizeBotDifficulty(diff)] || 'Medium';
}

function setBotDifficultyPref(diff) {
  const next = normalizeBotDifficulty(diff);
  state.prefs = savePrefs({ botDifficulty: next });
  return next;
}

function createBotRoomWithGame(preferredGameId = '', settings = null, difficulty = null, onCreated = null) {
  const usingFreeTrial = !isSignedIn() && canUseFreeBotTrial();
  if (!isSignedIn() && !usingFreeTrial) {
    requireSignIn('bot', () => createBotRoomWithGame(preferredGameId, settings, difficulty, onCreated));
    return;
  }
  const name = getPlayerName();
  if (!name) return;
  const diff = setBotDifficultyPref(difficulty || getBotDifficulty());
  const errEl = $('create-error');
  errEl?.classList.add('hidden');
  const createPayload = {
    name,
    avatar: state.myAvatar,
    uid: state.user?.uid || null,
    idToken: usingFreeTrial ? null : (state.idToken || null),
    gameId: preferredGameId || undefined,
    settings: settings || undefined,
    difficulty: diff,
    turnTimerSec: 0,
  };
  if (usingFreeTrial) createPayload.freeTrial = true;
  socket.emit(
    'room:createBot',
    createPayload,
    (res) => {
      if (!res?.ok) {
        if (res?.code === 'AUTH_REQUIRED') {
          if (usingFreeTrial) {
            markFreeBotTrialUsed();
            syncSignInLocks();
          }
          openSignInGate('bot');
          return;
        }
        const msg = res?.error || 'Could not start a bot game.';
        if (errEl && !$('view-home')?.classList.contains('hidden')) {
          errEl.textContent = msg;
          errEl.classList.remove('hidden');
        } else {
          showToast(msg);
        }
        return;
      }
      state.token = res.token;
      state.room = res.state;
      state.roomCode = res.state.code;
      saveSession(state.roomCode, state.token);
      window.__iddaramTrack?.('room_created', { mode: 'bot', gameId: preferredGameId || '' });
      audio.score();
      renderRoom(null);
      if (typeof onCreated === 'function') {
        try { onCreated(res.state); } catch (err) { console.warn('post-createBot action failed', err); }
      }
    }
  );
}

function addBotToCurrentRoom(difficulty = null) {
  if (!state.roomCode || !state.token) return;
  if (!isSignedIn()) {
    requireSignIn('bot', () => addBotToCurrentRoom(difficulty));
    return;
  }
  const diff = setBotDifficultyPref(difficulty || getBotDifficulty());
  socket.emit('room:addBot', { code: state.roomCode, token: state.token, uid: state.user?.uid || null, idToken: state.idToken || null, difficulty: diff }, (res) => {
    if (!res?.ok) {
      if (res?.code === 'AUTH_REQUIRED') {
        openSignInGate('bot');
        return;
      }
      showToast(res?.error || 'Could not add bot right now.');
      return;
    }
    if (res.state) {
      state.room = res.state;
      state.roomCode = res.state.code;
    }
    audio.score();
    haptics(15);
    showToast(`🤖 Iddaram Bot (${formatBotDifficulty(diff)}) joined!`);
    renderRoom(null);
  });
}

function updateRoomBotDifficulty(difficulty) {
  const diff = setBotDifficultyPref(difficulty);
  if (!state.room?.isBotRoom || !state.roomCode || !state.token) return;
  socket.emit('room:setBotDifficulty', { code: state.roomCode, token: state.token, difficulty: diff }, (res) => {
    if (!res?.ok) {
      showToast(res?.error || 'Could not change bot difficulty.');
      return;
    }
    if (state.room) {
      state.room.botDifficulty = diff;
    }
    showToast(`🤖 Bot set to ${formatBotDifficulty(diff)}`);
    renderRoom(null);
  });
}

function syncBotLobbyBar(r) {
  const bar = $('bot-lobby-bar');
  if (!bar) return;
  const show = Boolean(r?.isBotRoom && r.status === 'lobby');
  bar.classList.toggle('hidden', !show);
  if (!show) return;
  const activeDiff = normalizeBotDifficulty(r.botDifficulty || getBotDifficulty());
  bar.querySelectorAll('[data-bot-diff]').forEach((btn) => {
    const isActive = btn.dataset.botDiff === activeDiff;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
  });
}

/* ---------- Home: You card, sheets, OTP, discovery ---------- */

const MOOD_ROWS = [
  { key: 'originals', title: '✨ Iddaram Originals', ids: ['mindsync', 'blindrank', 'perfectcut', 'halfhalf'] },
  { key: 'quick', title: '⚡ Quick & silly', ids: ['cuppong', 'carrom', 'airhockey', 'rps', 'tictactoe', 'sos', 'memory'] },
  { key: 'think', title: '♟️ Think together', ids: ['chess', 'checkers', 'othello', 'connect4', 'battleship', 'dotsboxes'] },
  { key: 'words', title: '✏️ Words & drawing', ids: ['sketch', 'wordduel', 'trivia'] },
  { key: 'board', title: '🎲 Board classics', ids: ['ludo', 'snakesladders', 'mancala', 'bingo'] },
];

const ICON_SOUND_ON = '<svg class="li" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
const ICON_SOUND_OFF = '<svg class="li" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5z"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>';

function currentDisplayName() {
  return ($('player-name')?.value || '').trim() || state.prefs.name || 'Player';
}

function refreshYouCard() {
  const name = currentDisplayName();
  const av = state.myAvatar || '🦊';
  if ($('you-name')) $('you-name').textContent = name;
  if ($('you-avatar-btn')) $('you-avatar-btn').textContent = av;
  if ($('hero-seat-avatar')) $('hero-seat-avatar').textContent = av;
  if ($('menu-account-avatar') && !state.user?.photoURL) $('menu-account-avatar').textContent = av;
  if ($('menu-account-name')) $('menu-account-name').textContent = name;
}

function syncSoundUI() {
  const muted = Boolean(audio.muted);
  const btn = $('sound-toggle-btn');
  if (btn) {
    btn.innerHTML = muted ? ICON_SOUND_OFF : ICON_SOUND_ON;
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    btn.setAttribute('aria-label', muted ? 'Sound is off. Turn sound on' : 'Sound is on. Mute sound');
    btn.title = muted ? 'Unmute' : 'Mute';
  }
  if ($('menu-sound-icon')) $('menu-sound-icon').innerHTML = muted ? ICON_SOUND_OFF : ICON_SOUND_ON;
  $('menu-sound-btn')?.setAttribute('aria-checked', muted ? 'false' : 'true');
}

let lastSheetTrigger = null;
function openSheet(id, trigger = null) {
  const sheet = $(id);
  if (!sheet) return;
  lastSheetTrigger = trigger || document.activeElement;
  sheet.classList.remove('hidden');
  if (id === 'menu-sheet') {
    $('menu-btn')?.setAttribute('aria-expanded', 'true');
    renderMenuSheet();
  }
  requestAnimationFrame(() => {
    const focusEl = id === 'profile-sheet' ? $('player-name') : sheet.querySelector('.menu-row:not(.hidden), .menu-link:not(.hidden), button');
    focusEl?.focus({ preventScroll: true });
  });
}

function closeSheet(id, { restoreFocus = true } = {}) {
  const sheet = $(id);
  if (!sheet || sheet.classList.contains('hidden')) return;
  sheet.classList.add('hidden');
  if (restoreFocus && lastSheetTrigger && document.contains(lastSheetTrigger)) {
    lastSheetTrigger.focus?.({ preventScroll: true });
  }
}

function renderMenuSheet() {
  const user = state.user;
  const avatarEl = $('menu-account-avatar');
  if (avatarEl) {
    if (user?.photoURL) {
      avatarEl.innerHTML = `<img src="${escapeHtml(user.photoURL)}" alt="" referrerpolicy="no-referrer" />`;
    } else {
      avatarEl.textContent = state.myAvatar || '🦊';
    }
  }
  if ($('menu-account-name')) $('menu-account-name').textContent = currentDisplayName();
  const sub = $('menu-account-sub');
  if (sub) {
    sub.textContent = user ? (user.email || 'Signed in') : 'Guest';
    sub.classList.toggle('menu-guest-badge', !user);
  }
  $('menu-signin-btn')?.classList.toggle('hidden', Boolean(user));
  $('menu-account-btn')?.classList.toggle('hidden', !user);
  $('menu-install-btn')?.classList.toggle('hidden', $('pwa-install-btn')?.classList.contains('hidden') ?? true);
  $('menu-history-btn')?.classList.toggle('hidden', !HISTORY_ENABLED);
  syncSoundUI();
}

/* OTP-style 6-box join code, mirrored into the canonical #join-code input */
function getOtpBoxes() {
  return Array.from(document.querySelectorAll('#otp-boxes .otp-box'));
}

function cleanCode(v) {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function syncOtpFromHidden() {
  const val = cleanCode($('join-code')?.value).slice(0, 6);
  getOtpBoxes().forEach((b, i) => {
    b.value = val[i] || '';
    b.classList.toggle('filled', Boolean(b.value));
  });
}

function commitOtp({ autoSubmit = false } = {}) {
  const boxes = getOtpBoxes();
  const val = boxes.map((b) => b.value).join('').slice(0, 6);
  const hidden = $('join-code');
  if (hidden) hidden.value = val;
  boxes.forEach((b) => b.classList.toggle('filled', Boolean(b.value)));
  $('join-error')?.classList.add('hidden');
  if (val.length === 6) lookupRoomPreview(val, $('join-room-hint'));
  else $('join-room-hint')?.classList.add('hidden');
  if (autoSubmit && val.length === 6 && state.lastAutoJoinCode !== val) {
    state.lastAutoJoinCode = val;
    setTimeout(() => $('join-form')?.requestSubmit(), 40);
  }
  if (val.length < 6) state.lastAutoJoinCode = null;
  return val;
}

function fillOtpFrom(start, str) {
  const boxes = getOtpBoxes();
  let i = start;
  for (const ch of cleanCode(str)) {
    if (i > 5) break;
    boxes[i].value = ch;
    i += 1;
  }
  return i;
}

function wireOtp() {
  const boxes = getOtpBoxes();
  boxes.forEach((box, idx) => {
    box.addEventListener('focus', () => box.select());
    box.addEventListener('input', () => {
      const v = cleanCode(box.value);
      if (!v) {
        box.value = '';
        commitOtp();
        return;
      }
      let next;
      if (v.length === 1) {
        box.value = v;
        next = idx + 1;
      } else {
        // Typed over a selected char, autofill or IME: distribute across boxes
        next = fillOtpFrom(v.length >= 6 ? 0 : idx, v);
      }
      if (next <= 5) boxes[next].focus();
      commitOtp({ autoSubmit: true });
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !box.value && idx > 0) {
        e.preventDefault();
        boxes[idx - 1].value = '';
        boxes[idx - 1].focus();
        commitOtp();
      } else if (e.key === 'ArrowLeft' && idx > 0) {
        e.preventDefault();
        boxes[idx - 1].focus();
      } else if (e.key === 'ArrowRight' && idx < 5) {
        e.preventDefault();
        boxes[idx + 1].focus();
      }
    });
    box.addEventListener('paste', (e) => {
      const text = e.clipboardData?.getData('text') || '';
      const c = cleanCode(text);
      e.preventDefault();
      if (!c) return;
      const next = fillOtpFrom(c.length >= 6 ? 0 : idx, c);
      boxes[Math.min(next, 5)].focus();
      commitOtp({ autoSubmit: true });
    });
  });
}

function dayIndex(date = new Date()) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
}

function getTonightsPick() {
  if (!state.games.length) return null;
  return state.games[dayIndex() % state.games.length];
}

function buildTileHtml(g, favs) {
  const isFav = favs.has(g.id);
  const name = escapeHtml(g.name);
  return `
    <div class="game-tile" data-game-id="${escapeHtml(g.id)}" role="button" tabindex="0" aria-label="Play ${name}">
      <div class="tile-art accent-${escapeHtml(g.accent || 'coral')}">${gameArtHtml(g)}</div>
      <button type="button" class="tile-fav${isFav ? ' active' : ''}" data-fav="${escapeHtml(g.id)}" aria-pressed="${isFav ? 'true' : 'false'}" aria-label="${isFav ? 'Remove' : 'Add'} ${name} ${isFav ? 'from' : 'to'} favorites">${isFav ? '★' : '☆'}</button>
      <div class="tile-body">
        <span class="tile-name">${name}</span>
        <span class="tile-meta"><span aria-hidden="true">⏱</span> ${escapeHtml(g.duration || '3 min')}</span>
      </div>
    </div>`;
}

function buildMoodRowHtml(row, games, favs) {
  const headId = `mood-${row.key}-title`;
  return `
    <section class="mood-row" data-row="${row.key}" aria-labelledby="${headId}">
      <div class="mood-head">
        <h2 class="mood-title" id="${headId}">${escapeHtml(row.title)}</h2>
        <button type="button" class="see-all" data-see-all="${row.key}" aria-expanded="false">See all <span aria-hidden="true">→</span></button>
      </div>
      <div class="tile-scroller">${games.map((g) => buildTileHtml(g, favs)).join('')}</div>
    </section>`;
}

function renderFeatured() {
  const slot = $('featured-slot');
  if (!slot) return;
  const g = getTonightsPick();
  if (!g) {
    slot.innerHTML = '';
    return;
  }
  slot.innerHTML = `
    <div class="featured-card" data-game-id="${escapeHtml(g.id)}" role="button" tabindex="0" aria-label="Tonight's pick: play ${escapeHtml(g.name)}">
      <div class="featured-copy">
        <span class="featured-kicker">Tonight's pick</span>
        <strong class="featured-name">${escapeHtml(g.name)}</strong>
        <span class="featured-tag">${escapeHtml(g.tagline || g.description || '')}</span>
        <span class="featured-cta">Play now <span aria-hidden="true">→</span></span>
      </div>
      <div class="featured-art tile-art accent-${escapeHtml(g.accent || 'coral')}">${gameArtHtml(g)}</div>
    </div>`;
}

function getContinueMatches() {
  const cloud = Array.isArray(state.cloudMatchesCache) ? state.cloudMatchesCache : [];
  if (state.user && cloud.length) return cloud;
  return loadLocalHistory();
}

function renderContinueStrip() {
  const strip = $('continue-strip');
  const row = $('continue-row');
  if (!strip || !row) return;
  const matches = getContinueMatches();
  const opponents = extractOpponents(matches);
  if (!opponents.length) {
    strip.classList.add('hidden');
    row.innerHTML = '';
    return;
  }
  // Matches are newest-first: remember the most recent game + position for each friend
  const lastByKey = new Map();
  matches.forEach((m, i) => {
    const key = getOpponentKey(m);
    if (key && !lastByKey.has(key)) lastByKey.set(key, { i, gameId: m.gameId });
  });
  const friends = opponents
    .filter((o) => lastByKey.has(o.key))
    .sort((a, b) => lastByKey.get(a.key).i - lastByKey.get(b.key).i)
    .slice(0, 8);
  row.innerHTML = friends
    .map((o) => {
      const last = lastByKey.get(o.key);
      const g = state.gamesById.get(last.gameId);
      const gameName = g?.name || 'Game';
      return `<button type="button" class="friend-chip" data-friend-game="${escapeHtml(g ? g.id : '')}" aria-label="Play ${escapeHtml(gameName)} with ${escapeHtml(o.name)}. Score ${o.wins} to ${o.losses}">
        <span class="friend-avatar" aria-hidden="true">${escapeHtml(o.avatar)}</span>
        <span class="friend-meta"><strong>${escapeHtml(o.name)}</strong><span>${escapeHtml(gameName)} · ${o.wins}–${o.losses}</span></span>
      </button>`;
    })
    .join('');
  strip.classList.toggle('hidden', friends.length === 0);
}

async function refreshCloudContinue() {
  if (!state.user) {
    state.cloudMatchesCache = null;
    renderContinueStrip();
    return;
  }
  try {
    const cloud = await loadCloudMatches(50);
    state.cloudMatchesCache = Array.isArray(cloud) ? cloud : null;
  } catch (_) {
    state.cloudMatchesCache = null;
  }
  renderContinueStrip();
}

function startFromHome(gameId) {
  audio.pop();
  haptics(10);
  createRoomWithGame(gameId || '');
}

function syncFavButtons(gameId) {
  const isFav = getFavorites().includes(gameId);
  document.querySelectorAll(`#view-home [data-fav="${CSS.escape(gameId)}"]`).forEach((btn) => {
    btn.classList.toggle('active', isFav);
    btn.textContent = isFav ? '★' : '☆';
    btn.setAttribute('aria-pressed', isFav ? 'true' : 'false');
    const name = state.gamesById.get(gameId)?.name || 'game';
    btn.setAttribute('aria-label', `${isFav ? 'Remove' : 'Add'} ${name} ${isFav ? 'from' : 'to'} favorites`);
  });
}

function wireHome() {
  const home = $('view-home');
  if (!home || home.dataset.wired) return;
  home.dataset.wired = '1';

  // Delegated taps on tiles / featured / friend chips / favorites / see-all
  home.addEventListener('click', (e) => {
    const fav = e.target.closest('[data-fav]');
    if (fav) {
      e.stopPropagation();
      haptics(8);
      const gid = fav.dataset.fav;
      requireSignIn('favorites', () => {
        toggleFavorite(gid);
        syncFavButtons(gid);
      });
      return;
    }
    const seeAll = e.target.closest('[data-see-all]');
    if (seeAll) {
      const row = seeAll.closest('.mood-row');
      const expanded = row?.classList.toggle('is-expanded');
      seeAll.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      seeAll.innerHTML = expanded ? 'Show less' : 'See all <span aria-hidden="true">→</span>';
      audio.click();
      return;
    }
    const friend = e.target.closest('[data-friend-game]');
    if (friend) {
      startFromHome(friend.dataset.friendGame);
      return;
    }
    const tile = e.target.closest('.game-tile[data-game-id], .featured-card[data-game-id]');
    if (tile) startFromHome(tile.dataset.gameId);
  });
  home.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const tile = e.target.closest?.('.game-tile[data-game-id], .featured-card[data-game-id]');
    if (!tile || e.target !== tile) return;
    e.preventDefault();
    startFromHome(tile.dataset.gameId);
  });

  // You card
  const openProfile = (e) => {
    audio.click();
    openSheet('profile-sheet', e.currentTarget);
  };
  $('edit-profile-btn')?.addEventListener('click', openProfile);
  $('you-avatar-btn')?.addEventListener('click', openProfile);
  $('player-name')?.addEventListener('input', refreshYouCard);
  $('player-name')?.addEventListener('change', () => {
    const v = ($('player-name').value || '').trim();
    if (v) {
      state.prefs = savePrefs({ name: v });
      syncProfileToCloud();
    }
    refreshYouCard();
  });
  $('player-name')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('profile-done-btn')?.click();
    }
  });
  $('sheet-shuffle-btn')?.addEventListener('click', () => $('shuffle-name-btn')?.click());
  $('profile-done-btn')?.addEventListener('click', () => {
    const v = ($('player-name')?.value || '').trim();
    if (!v) {
      $('player-name')?.focus();
      showToast('Pick a nickname first!');
      return;
    }
    state.prefs = savePrefs({ name: v, avatar: state.myAvatar });
    syncProfileToCloud();
    refreshYouCard();
    audio.pop();
    closeSheet('profile-sheet');
  });

  $('quick-create-btn')?.addEventListener('click', () => {
    audio.pop();
    haptics(10);
    createRoomWithGame('');
  });
  $('play-bot-btn')?.addEventListener('click', () => {
    audio.pop();
    haptics(10);
    createBotRoomWithGame('');
  });
  $('join-toggle-btn')?.addEventListener('click', () => {
    audio.click();
    const opening = state.homeMode !== 'join';
    setHomeMode(opening ? 'join' : 'start');
    if (opening) {
      requestAnimationFrame(() => {
        const boxes = getOtpBoxes();
        (boxes.find((b) => !b.value) || boxes[5])?.focus();
      });
    }
  });
  wireOtp();

  // Discovery cards need a room: create one, then open the existing lobby flows
  $('home-wheel-btn')?.addEventListener('click', () => {
    audio.pop();
    haptics(10);
    createRoomWithGame('', () => requestAnimationFrame(() => $('wheel-btn')?.click()));
  });
  $('home-playlist-btn')?.addEventListener('click', () => {
    audio.pop();
    haptics(10);
    requireSignIn('playlist', () => {
      createRoomWithGame('', () => requestAnimationFrame(() => $('playlist-btn')?.click()));
    });
  });

  // Refresh "Continue with" whenever Home becomes visible again (e.g. after leaving a room)
  new MutationObserver(() => {
    if (!home.classList.contains('hidden')) renderContinueStrip();
  }).observe(home, { attributes: true, attributeFilter: ['class'] });
}

function wireHeader() {
  const topbar = document.querySelector('.topbar');
  const onScroll = () => topbar?.classList.toggle('is-scrolled', window.scrollY > 4);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  $('menu-btn')?.addEventListener('click', (e) => {
    audio.click();
    openSheet('menu-sheet', e.currentTarget);
  });
  const viaMenu = (targetId) => () => {
    closeSheet('menu-sheet', { restoreFocus: false });
    $(targetId)?.click();
  };
  $('menu-history-btn')?.addEventListener('click', viaMenu('history-btn'));
  $('menu-theme-btn')?.addEventListener('click', viaMenu('theme-btn'));
  $('menu-install-btn')?.addEventListener('click', viaMenu('pwa-install-btn'));
  $('menu-account-btn')?.addEventListener('click', viaMenu('auth-user-btn'));
  $('menu-signin-btn')?.addEventListener('click', () => {
    closeSheet('menu-sheet', { restoreFocus: false });
    audio.click();
    handleGoogleSignIn();
  });
  $('menu-sound-btn')?.addEventListener('click', () => $('sound-toggle-btn')?.click());

  // Keep the menu "Install app" row in sync with pwa.js toggling #pwa-install-btn
  const installBtn = $('pwa-install-btn');
  if (installBtn) {
    new MutationObserver(() => {
      $('menu-install-btn')?.classList.toggle('hidden', installBtn.classList.contains('hidden'));
    }).observe(installBtn, { attributes: true, attributeFilter: ['class'] });
  }
  const menuSheet = $('menu-sheet');
  if (menuSheet) {
    new MutationObserver(() => {
      $('menu-btn')?.setAttribute('aria-expanded', menuSheet.classList.contains('hidden') ? 'false' : 'true');
    }).observe(menuSheet, { attributes: true, attributeFilter: ['class'] });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    closeSheet('menu-sheet');
    closeSheet('profile-sheet');
  });
}


function renderVoiceUI() {
  const v = state.voice;
  const startBtn = $('voice-start-btn');
  const icon = $('voice-btn-icon');
  const label = $('voice-btn-label');
  const muteBtn = $('voice-mute-btn');
  const hangupBtn = $('voice-hangup-btn');
  const inviteBar = $('voice-invite-bar');
  const unblockBtn = $('voice-unblock-btn');
  if (!startBtn) return;

  unblockBtn?.classList.toggle('hidden', !(v.audioBlocked && (v.status === 'connected' || v.status === 'connecting')));

  startBtn.className = 'voice-toggle-btn';
  if (v.status === 'idle') {
    icon.textContent = '🎙️';
    label.textContent = 'Voice';
    muteBtn.classList.add('hidden');
    hangupBtn.classList.add('hidden');
    inviteBar.classList.add('hidden');
  } else if (v.status === 'requesting') {
    startBtn.classList.add('is-calling');
    icon.textContent = '🎙️';
    label.textContent = 'Mic…';
    muteBtn.classList.add('hidden');
    hangupBtn.classList.remove('hidden');
    inviteBar.classList.add('hidden');
  } else if (v.status === 'calling') {
    startBtn.classList.add('is-calling');
    icon.textContent = '📞';
    label.textContent = 'Calling…';
    muteBtn.classList.add('hidden');
    hangupBtn.classList.remove('hidden');
    inviteBar.classList.add('hidden');
  } else if (v.status === 'ringing') {
    startBtn.classList.add('is-calling');
    icon.textContent = '📞';
    label.textContent = 'Join';
    muteBtn.classList.add('hidden');
    hangupBtn.classList.add('hidden');
    $('voice-invite-text').textContent = `📞 ${v.callerName || 'Friend'} started voice chat`;
    inviteBar.classList.remove('hidden');
  } else if (v.status === 'connecting') {
    startBtn.classList.add('is-connecting');
    icon.textContent = '🎙️';
    label.textContent = 'Joining…';
    muteBtn.classList.remove('hidden');
    hangupBtn.classList.remove('hidden');
    inviteBar.classList.add('hidden');
  } else if (v.status === 'connected') {
    startBtn.classList.add('is-connected');
    if (v.localSpeaking || v.partnerSpeaking) startBtn.classList.add('is-speaking');
    icon.textContent = '🟢';
    label.textContent = formatVoiceTime(v.elapsedSec);
    startBtn.title = v.mode === 'relay' ? 'Live voice chat (relay mode)' : 'Live voice chat (direct)';
    muteBtn.classList.remove('hidden');
    muteBtn.classList.toggle('is-muted', v.muted);
    muteBtn.textContent = v.muted ? '🔇' : '🎤';
    hangupBtn.classList.remove('hidden');
    inviteBar.classList.add('hidden');
  }

  // Keep lock badge & guest voice-invite CTA accurate after className reset above
  const voiceLocked = !isSignedIn();
  applyLockBadge(startBtn, voiceLocked && (v.status === 'idle' || v.status === 'ringing'));
  const acceptBtn = $('voice-accept-btn');
  if (acceptBtn) {
    acceptBtn.classList.toggle('voice-invite-signin', voiceLocked);
    acceptBtn.textContent = voiceLocked ? 'Sign in to join voice' : 'Join';
  }

  // Update speaking rings & muted badges in-place (avoids thrashing scoreboard DOM every second)
  if (state.room) {
    const slot = state.room.status === 'lobby' ? $('scoreboard-slot') : $('game-scoreboard-slot');
    if (slot) {
      slot.querySelectorAll('.score-player[data-seat]').forEach((node) => {
        const seat = Number(node.dataset.seat);
        const isMe = state.room.mySeat === seat;
        const isSpeaking = v.status === 'connected' && (isMe ? v.localSpeaking : v.partnerSpeaking);
        const isMicMuted = v.status === 'connected' && (isMe ? v.muted : v.partnerMuted);
        const avatar = node.querySelector('.score-avatar');
        if (avatar) {
          avatar.classList.toggle('is-speaking', isSpeaking);
          let badge = avatar.querySelector('.mic-muted-badge');
          if (isMicMuted && !badge) {
            badge = document.createElement('span');
            badge.className = 'mic-muted-badge';
            badge.title = 'Mic muted';
            badge.textContent = '🔇';
            avatar.appendChild(badge);
          } else if (!isMicMuted && badge) {
            badge.remove();
          }
        }
      });
    }
  }
}

const voiceChat = new VoiceChat({
  socket,
  audioEl: $('voice-remote-audio'),
  getRoomAuth: () => ({
    code: state.roomCode,
    token: state.token,
    seat: state.room?.mySeat,
    uid: state.user?.uid || null,
    idToken: state.idToken || null,
  }),
  onChange: (snap) => {
    state.voice = snap;
    renderVoiceUI();
  },
  onToast: showToast,
  onChime: () => audio.turnPing(),
  onAuthRequired: () => openSignInGate('voice'),
});

// Clean Leave Room (notifies server, clears token, resets URL)
function performLeaveRoom() {
  voiceChat.hangup(true);
  const code = state.roomCode;
  const token = state.token;
  $('modal-leave').classList.add('hidden');
  if (code && token) {
    socket.emit('room:leave', { code, token });
  }
  clearSession(code);
  state.room = null;
  state.roomCode = null;
  state.token = null;
  state.chatOpen = false;
  state.unreadChat = 0;
  state.lastTurnMine = null;
  state.setupGameId = null;
  state.setupMode = 'lobby';
  $('modal-game-setup').classList.add('hidden');
  $('invite-preview').classList.add('hidden');
  updateUrl();
  renderRoom(null);
  showToast('Left the room');
}

function requestLeaveRoom() {
  if (!state.room) return;
  // If alone in lobby or in a bot lobby, leave immediately with zero friction!
  if ((state.room.players.length < 2 || state.room.isBotRoom) && state.room.status === 'lobby') {
    performLeaveRoom();
    return;
  }
  if (state.room.isBotRoom) {
    $('leave-modal-desc').textContent = 'This will end your practice match against Iddaram Bot.';
  } else {
    $('leave-modal-desc').textContent =
      state.room.status === 'playing'
        ? 'This will end the current game and return your friend to the lobby.'
        : 'Your friend will be notified that you left the room.';
  }
  $('modal-leave').classList.remove('hidden');
}

// Rendering Scoreboard (FIXED: "Your turn" vs "Their turn")
function renderScoreboardInto(el) {
  if (!state.room || !el) return;
  const r = state.room;
  const p0 = r.players[0] || { seat: 0, name: 'Player 1', avatar: '🦊', connected: false };
  const p1 = r.players[1] || { seat: 1, name: 'Waiting…', avatar: '✨', connected: false };
  const wins = r.score?.wins || [0, 0];
  const ties = r.score?.ties || 0;
  const leader = wins[0] > wins[1] ? 0 : wins[1] > wins[0] ? 1 : -1;
  const turnSeat = r.status === 'playing' ? r.game?.state?.turnSeat : null;

  const isBotPlayer = (p) => Boolean(p?.isBot || (r.isBotRoom && p?.seat === 1));
  const isBotThinking = (p) => Boolean(isBotPlayer(p) && r.status === 'playing' && r.botThinking);

  const statusText = (p) => {
    if (!r.players[p.seat]) return 'Invite pending';
    if (isBotPlayer(p)) {
      if (isBotThinking(p)) {
        return `<span class="bot-thinking-status">Thinking<span class="bot-thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span></span>`;
      }
      if (r.status === 'lobby') return `${formatBotDifficulty(r.botDifficulty)} bot`;
      return `${formatBotDifficulty(r.botDifficulty)}`;
    }
    if (r.status === 'playing' && turnSeat === p.seat) {
      return p.seat === r.mySeat ? 'Your turn' : 'Their turn';
    }
    return p.connected ? 'Online' : 'Reconnecting…';
  };

  const playerBlock = (p, cls) => {
    const isMe = r.mySeat === p.seat;
    const bot = isBotPlayer(p);
    const thinking = isBotThinking(p);
    const isSpeaking = !bot && state.voice.status === 'connected' && (isMe ? state.voice.localSpeaking : state.voice.partnerSpeaking);
    const isMicMuted = !bot && state.voice.status === 'connected' && (isMe ? state.voice.muted : state.voice.partnerMuted);
    return `
    <div class="score-player ${cls} ${turnSeat === p.seat ? 'is-turn' : ''}${thinking ? ' is-bot-thinking' : ''}" data-seat="${p.seat}">
      <div class="score-avatar${isSpeaking ? ' is-speaking' : ''}">
        ${escapeHtml(p.avatar)}
        ${isMicMuted ? '<span class="mic-muted-badge" title="Mic muted">🔇</span>' : ''}
        ${leader === p.seat && r.score.gamesPlayed > 0 ? '<span class="crown-badge">👑</span>' : ''}
        ${r.players[p.seat] ? `<span class="conn-dot ${p.connected ? '' : 'offline'}"></span>` : ''}
      </div>
      <div style="min-width:0;">
        <div class="score-name">
          <span class="score-name-text">${escapeHtml(p.name)}</span>
          ${isMe ? '<span class="you-tag">you</span>' : ''}
          ${bot ? '<span class="bot-seat-tag">Play vs Bot</span>' : ''}
        </div>
        <div style="font-size:0.74rem;color:var(--ink-soft);font-weight:600;">${statusText(p)}</div>
      </div>
    </div>
  `;
  };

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

function getBotAvailability(g) {
  if (g?.supportsBot === false) {
    return {
      available: false,
      badge: '2 players',
      modalBadge: '2P only',
      reason: 'This game requires 2 players',
      tagClass: 'tag-2p',
    };
  }
  if (g?.hasBot === false) {
    return {
      available: false,
      badge: 'Bot soon',
      modalBadge: 'Bot soon',
      reason: 'Bot opponent coming soon for this game',
      tagClass: 'tag-bot-soon',
    };
  }
  return { available: true, badge: '', modalBadge: '', reason: '', tagClass: '' };
}

function buildGameCardHtml(g, { showFav = false, selected = false, isFav = false, cta = 'Play →', inBotRoom = false } = {}) {
  const tags = (g.category || []).slice(0, 1).map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join('');
  const botAvail = getBotAvailability(g);
  return `
    <div class="game-card${selected ? ' selected' : ''}${inBotRoom && !botAvail.available ? ' is-bot-unsupported' : ''}" data-game-id="${g.id}" role="button" tabindex="0">
      <div class="game-card-top">
        <div class="game-icon game-art-wrap accent-${escapeHtml(g.accent || 'coral')}">${gameArtHtml(g)}</div>
        ${showFav ? `<button type="button" class="fav-btn${isFav ? ' active' : ''}" data-fav="${g.id}" aria-label="Toggle favorite">${isFav ? '★' : '☆'}</button>` : ''}
      </div>
      <div>
        <h4 class="game-title">${escapeHtml(g.name)}</h4>
        <p class="game-tagline">${escapeHtml(g.tagline || g.description || '')}</p>
      </div>
      <div class="game-meta-row">
        <div class="game-tags">
          <span class="tag">⏱ ${escapeHtml(g.duration || '3 min')}</span>
          ${!botAvail.available ? `<span class="tag ${botAvail.tagClass}">${escapeHtml(botAvail.badge)}</span>` : tags}
        </div>
        <span class="card-play-cta">${inBotRoom && !botAvail.available ? escapeHtml(botAvail.modalBadge) : cta}</span>
      </div>
    </div>
  `;
}

function renderPreviewShelf() {
  const countEl = $('hero-game-count');
  if (countEl && state.games.length) countEl.textContent = String(state.games.length);

  renderFeatured();

  const firstSlot = $('mood-rows-first');
  const restSlot = $('mood-rows-rest');
  if (firstSlot || restSlot) {
    const favs = new Set(getFavorites());
    const used = new Set();
    const groups = MOOD_ROWS.map((row) => {
      const list = row.ids
        .map((id) => state.gamesById.get(id))
        .filter((g) => {
          if (!g || used.has(g.id)) return false;
          used.add(g.id);
          return true;
        });
      return { row, list };
    });
    const extras = state.games.filter((g) => !used.has(g.id));
    if (extras.length && groups.length) {
      groups[groups.length - 1].list.push(...extras);
    }

    if (firstSlot) {
      const first = groups[0];
      firstSlot.innerHTML = first && first.list.length ? buildMoodRowHtml(first.row, first.list, favs) : '';
    }
    if (restSlot) {
      restSlot.innerHTML = groups
        .slice(1)
        .filter((g) => g.list.length)
        .map((g) => buildMoodRowHtml(g.row, g.list, favs))
        .join('');
    }
  }

  // Legacy fallback if #preview-games-grid is ever present
  const legacyGrid = $('preview-games-grid');
  if (legacyGrid) {
    legacyGrid.innerHTML = state.games.map((g) => buildGameCardHtml(g, { cta: 'Play →' })).join('');
    legacyGrid.querySelectorAll('.game-card').forEach((card) => {
      const startThis = () => startFromHome(card.dataset.gameId);
      card.addEventListener('click', startThis);
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); startThis(); } });
    });
  }

  renderContinueStrip();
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
        showFav: true,
        selected: state.room?.selectedGameId === g.id,
        isFav: favs.has(g.id),
        cta: state.room?.isBotRoom ? 'Play →' : state.room?.players.length >= 2 ? 'Play →' : 'Pick →',
        inBotRoom: Boolean(state.room?.isBotRoom),
      })
    )
    .join('');

  grid.querySelectorAll('.game-card').forEach((card) => {
    const id = card.dataset.gameId;
    const openSetup = () => {
      audio.click();
      socket.emit('game:select', { code: state.roomCode, token: state.token, gameId: id });
      openGameSetupModal(id, 'lobby');
    };
    card.addEventListener('click', (e) => {
      if (e.target.closest('.fav-btn')) return;
      openSetup();
    });
  });

  grid.querySelectorAll('.fav-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const gid = btn.dataset.fav;
      requireSignIn('favorites', () => toggleFavorite(gid));
    });
  });
  syncSignInLocks();
}

function renderGameSetupModal(gameId, mode = state.setupMode || 'lobby') {
  const meta = state.gamesById.get(gameId);
  if (!meta) return;
  const isRematch = mode === 'rematch' && state.room?.status === 'finished';
  const matchesRoomGame = state.room?.selectedGameId === gameId || state.room?.game?.id === gameId;
  const curSettings = {
    ...(meta.defaultSettings || {}),
    ...(matchesRoomGame ? state.room?.gameSettings || {} : {}),
  };
  const ready = (state.room?.players?.length || 0) >= 2;
  const me = state.room?.players?.[state.room?.mySeat];

  $('setup-head-title').innerHTML = `
    <div class="game-icon accent-${escapeHtml(meta.accent || 'coral')}">${escapeHtml(meta.icon || '🎮')}</div>
    <div>
      <h3>${escapeHtml(meta.name)}</h3>
      ${isRematch ? '<div class="setup-mode-sub">Rematch rules · synced live for both players</div>' : ''}
    </div>
  `;
  $('setup-desc').textContent = isRematch
    ? 'Adjust the rules for your next round — changes sync immediately for your friend.'
    : (meta.description || meta.tagline || '');

  $('setup-settings').innerHTML = (meta.settingSchema || [])
    .map((field) => {
      const opts = (field.options || [])
        .filter((opt) => !Array.isArray(opt.grids) || opt.grids.includes(Number(curSettings.gridSize)))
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

  $('setup-settings').querySelectorAll('.seg-btn').forEach((btn) => {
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

  const isBotRoom = Boolean(state.room?.isBotRoom);
  const botAvail = getBotAvailability(meta);
  const activeDiff = normalizeBotDifficulty(isBotRoom ? state.room?.botDifficulty : getBotDifficulty());

  const botSection = $('setup-bot-section');
  if (botSection) {
    if (!isBotRoom) {
      botSection.classList.add('hidden');
      botSection.innerHTML = '';
    } else {
      botSection.classList.remove('hidden');
      if (!botAvail.available) {
        botSection.innerHTML = `
          <div class="setup-bot-row">
            <span class="setup-bot-label">🤖 Bot Mode</span>
            <span class="setup-bot-only-badge${meta.supportsBot !== false ? ' is-soon' : ''}" title="${escapeHtml(botAvail.reason)}">${escapeHtml(botAvail.modalBadge)}</span>
          </div>
        `;
      } else {
        botSection.innerHTML = `
          <div class="setup-bot-row">
            <span class="setup-bot-label">🤖 Bot Difficulty</span>
            <div class="bot-diff-picker" role="group" aria-label="Bot difficulty">
              ${VALID_BOT_DIFFICULTIES.map((d) => {
                const active = d === activeDiff;
                return `<button type="button" class="bot-diff-btn${active ? ' active' : ''}" data-setup-bot-diff="${d}" aria-pressed="${active ? 'true' : 'false'}">${BOT_DIFF_LABELS[d]}</button>`;
              }).join('')}
            </div>
          </div>
        `;
        botSection.querySelectorAll('[data-setup-bot-diff]').forEach((btn) => {
          btn.addEventListener('click', () => {
            audio.click();
            updateRoomBotDifficulty(btn.dataset.setupBotDiff);
          });
        });
      }
    }
  }

  if (isRematch) {
    $('setup-actions').innerHTML = !isBotRoom && me?.rematchReady
      ? `<button type="button" class="btn btn-primary btn-lg" data-close-setup="1" style="flex:1;">Done</button>`
      : `
        <button type="button" class="btn btn-primary btn-lg" id="modal-rematch-btn" style="flex:1;">Save &amp; Rematch →</button>
        <button type="button" class="btn btn-soft btn-lg" data-close-setup="1">Done</button>
      `;

    $('modal-rematch-btn')?.addEventListener('click', () => {
      const emitRematch = () => {
        audio.pop();
        state.setupMode = 'lobby';
        $('modal-game-setup').classList.add('hidden');
        window.__iddaramTrack?.('rematch_requested', { gameId: gameId || '', source: 'rules' });
        socket.emit('game:rematch', { code: state.roomCode, token: state.token }, (res) => {
          if (!res?.ok && res?.error) showToast(res.error);
        });
      };
      if (state.room?.isBotRoom && !isSignedIn()) {
        requireSignIn('bot', emitRematch);
        return;
      }
      emitRematch();
    });
  } else if (isBotRoom) {
    $('setup-actions').innerHTML = botAvail.available
      ? `<button type="button" class="btn btn-primary btn-lg" id="modal-start-btn" style="flex:1;">Play ${escapeHtml(meta.name)} vs Bot →</button>`
      : `<button type="button" class="btn btn-soft btn-lg" disabled title="${escapeHtml(botAvail.reason)}" style="flex:1;">${escapeHtml(botAvail.modalBadge)}</button>`;

    $('modal-start-btn')?.addEventListener('click', () => {
      audio.pop();
      $('modal-game-setup').classList.add('hidden');
      socket.emit('game:start', { code: state.roomCode, token: state.token, gameId }, (res) => {
        if (!res?.ok && res?.error) showToast(res.error);
      });
    });
  } else {
    const primaryBtn = ready
      ? `<button type="button" class="btn btn-primary btn-lg" id="modal-start-btn" style="flex:1;">Play ${escapeHtml(meta.name)} Together →</button>`
      : `<button type="button" class="btn btn-soft btn-lg" data-close-setup="1" style="flex:1;">Saved! Waiting for friend…</button>`;
    const vsBotLockIcon = !isSignedIn() && botAvail.available ? ' <span aria-hidden="true">🔒</span>' : '';
    const vsBotBtn = ready
      ? ''
      : `<button type="button" class="btn btn-bot btn-lg" id="modal-play-bot-btn" ${botAvail.available ? '' : `disabled title="${escapeHtml(botAvail.reason)}"`}><span aria-hidden="true">🤖</span> vs Bot${vsBotLockIcon}</button>`;
    $('setup-actions').innerHTML = `${primaryBtn}${vsBotBtn}`;

    $('modal-start-btn')?.addEventListener('click', () => {
      audio.pop();
      $('modal-game-setup').classList.add('hidden');
      socket.emit('game:start', { code: state.roomCode, token: state.token, gameId }, (res) => {
        if (!res?.ok && res?.error) showToast(res.error);
      });
    });

    $('modal-play-bot-btn')?.addEventListener('click', () => {
      if (!botAvail.available) return;
      requireSignIn('bot', () => {
        audio.pop();
        $('modal-game-setup').classList.add('hidden');
        const diff = getBotDifficulty();
        createBotRoomWithGame(gameId, curSettings, diff, (newState) => {
          socket.emit('game:start', { code: newState.code, token: state.token, gameId }, (res) => {
            if (!res?.ok && res?.error) showToast(res.error);
          });
        });
      });
    });
  }

  $('setup-actions').querySelectorAll('[data-close-setup]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.setupMode = 'lobby';
      $('modal-game-setup').classList.add('hidden');
    });
  });
}

// Dynamic Game Module Loader (automatically cache-busted per server deploy)
const pendingGameCss = new Map();

function loadGameStylesheet(gameId, ver) {
  const cssId = `game-css-${gameId}`;
  if (state.loadedCss.has(cssId)) {
    return pendingGameCss.get(cssId) || Promise.resolve();
  }
  state.loadedCss.add(cssId);
  const promise = new Promise((resolve) => {
    const link = document.createElement('link');
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 2500);
    link.id = cssId;
    link.rel = 'stylesheet';
    link.href = `/games/${gameId}/style.css${ver}`;
    link.addEventListener('load', done, { once: true });
    link.addEventListener('error', done, { once: true });
    document.head.appendChild(link);
  });
  pendingGameCss.set(cssId, promise);
  return promise;
}

async function ensureGameModule(gameId) {
  const ver = window.__IDDARAM_VERSION__ ? `?v=${encodeURIComponent(window.__IDDARAM_VERSION__)}` : '';
  const [, mod] = await Promise.all([
    loadGameStylesheet(gameId, ver),
    import(`/games/${gameId}/index.js${ver}`),
  ]);
  return mod.default || mod;
}

function unmountCurrentGame() {
  state.mountSeq += 1;
  state.mountingGameId = null;
  if (state.mountedModule && typeof state.mountedModule.unmount === 'function') {
    try { state.mountedModule.unmount(); } catch (_) {}
  }
  state.mountedModule = null;
  state.mountedGameId = null;
  const mount = $('game-mount');
  if (mount) mount.innerHTML = '';
}

function makeGameContext() {
  const safeAudio = {
    click: () => audio.click(),
    pop: () => audio.pop(),
    crossSelf: () => audio.crossSelf(),
    crossPartner: () => audio.crossPartner(),
    lineComplete: () => audio.lineComplete(),
    drop: () => audio.drop(),
    hit: () => audio.hit(),
    miss: () => audio.miss(),
    score: () => audio.score(),
    error: () => audio.error(),
    turnPing: () => audio.turnPing(),
    tick: () => audio.tick(),
    win: () => playEndSound('win'),
    tie: () => playEndSound('tie'),
    lose: () => playEndSound('lose'),
  };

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
    audio: safeAudio,
    confetti: celebrateConfetti,
    haptics,
    toast: showToast,
    onReplayFinished() {
      if (state.victoryRevealPending) triggerVictoryRevealNow();
    },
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
    if (state.mountingGameId === g.id) return;
    unmountCurrentGame();
    const seq = ++state.mountSeq;
    state.mountingGameId = g.id;
    mount.innerHTML = `<div class="card" style="text-align:center;color:var(--ink-muted);">Loading ${escapeHtml(g.meta?.name || g.id)}…</div>`;
    try {
      const mod = await ensureGameModule(g.id);
      if (seq !== state.mountSeq || state.room?.game?.id !== g.id) return;
      const latestGame = state.room.game;
      mount.innerHTML = '';
      state.mountingGameId = null;
      state.mountedGameId = latestGame.id;
      state.mountedModule = mod;
      mod.mount(mount, makeGameContext(), latestGame.state, latestGame.meta);
    } catch (err) {
      if (seq !== state.mountSeq) return;
      state.mountingGameId = null;
      console.error('Failed to mount game', g.id, err);
      mount.innerHTML = `<div class="card">Could not load game <code>${escapeHtml(g.id)}</code>.</div>`;
    }
    return;
  }
  if (state.mountedModule && typeof state.mountedModule.update === 'function') {
    state.mountedModule.update(g.state, lastEvent || null, makeGameContext());
  }
}

// Turn timer UI (clock-skew safe & refreshes cleanly on every turn/setting change)
function stopTimerLoop() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
  state.lastTickSec = null;
  state.lastServerDeadline = null;
  state.localTurnDeadline = null;
  const pill = $('turn-timer-pill');
  if (pill) {
    pill.classList.add('hidden');
    pill.classList.remove('urgent');
  }
}

function updateTimerLoop() {
  const r = state.room;
  const deadline = r?.turnDeadline;
  const pill = $('turn-timer-pill');
  if (!pill || r?.status !== 'playing' || !deadline) {
    stopTimerLoop();
    return;
  }

  // Re-anchor local deadline whenever the server sets a new turn deadline (avoids clock skew)
  if (state.lastServerDeadline !== deadline) {
    state.lastServerDeadline = deadline;
    state.localTurnDeadline =
      typeof r.turnRemainingMs === 'number' ? Date.now() + r.turnRemainingMs : deadline;
    state.lastTickSec = null;
  }

  pill.classList.remove('hidden');
  const tick = () => {
    if (!state.localTurnDeadline) {
      stopTimerLoop();
      return;
    }
    const rem = Math.max(0, Math.ceil((state.localTurnDeadline - Date.now()) / 1000));
    pill.textContent = `⏱ ${rem}s`;
    pill.classList.toggle('urgent', rem <= 5);
    if (rem <= 5 && rem > 0 && state.lastTickSec !== rem) {
      state.lastTickSec = rem;
      audio.tick();
    }
  };
  tick();
  if (!state.timerInterval) {
    state.timerInterval = setInterval(tick, 200);
  }
}

function syncTimerSettingsUI() {
  const inRoom = Boolean(state.room);
  const currentSec = inRoom
    ? Number(state.room.turnTimerSec || 0)
    : Number(state.prefs.turnTimerSec || 0);
  document.querySelectorAll('#timer-options .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.timer) === currentSec);
  });
  const note = $('timer-field-note');
  if (note) {
    if (!inRoom) {
      note.textContent = 'Saved as the default timer for rooms you create.';
    } else if (state.room?.status === 'playing' && state.room?.game?.meta?.supportsTimer === false) {
      note.textContent = 'Synced for this room (paused during simultaneous games like RPS & Word Duel).';
    } else {
      note.textContent = 'Synced for both players in this room. Running out of time forfeits the round.';
    }
  }
}

// Tab title alert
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

function verifySocketAuth(idToken = state.idToken, { timeoutMs = 2500 } = {}) {
  if (!idToken) return Promise.resolve({ ok: false });
  return new Promise((resolve) => {
    let settled = false;
    const done = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res || { ok: false });
    };
    const timer = setTimeout(() => done({ ok: false, timeout: true }), timeoutMs);
    socket.emit(
      'auth:verify',
      { idToken, code: state.roomCode || null, token: state.token || null },
      done
    );
  });
}

function rejoinActiveRoomIfNeeded({ clearUid = false, timeoutMs = 2500 } = {}) {
  if (!state.roomCode || !state.token) return Promise.resolve({ ok: false });
  return new Promise((resolve) => {
    let settled = false;
    const done = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res || { ok: false });
    };
    const timer = setTimeout(() => done({ ok: false, timeout: true }), timeoutMs);
    socket.emit('room:join', {
      code: state.roomCode,
      token: state.token,
      uid: clearUid ? null : (state.user?.uid || null),
      idToken: clearUid ? null : (state.idToken || null),
      clearUid,
    }, (res) => {
      if (res?.ok && res.state) {
        state.room = res.state;
        state.roomCode = res.state.code;
        syncUnreadFromRoom(res.state);
        renderRoom(null);
      } else if (res?.error && /not found/i.test(res.error)) {
        clearSession(state.roomCode);
        state.room = null;
        state.roomCode = null;
        state.token = null;
        updateUrl();
        renderRoom(null);
      }
      done(res);
    });
  });
}

// Re-sync automatically whenever mobile OS reconnects socket or user returns to the tab!
socket.on('connect', () => {
  if (state.idToken) {
    verifySocketAuth(state.idToken);
  }
  rejoinActiveRoomIfNeeded();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    stopTitleFlash();
    stopChatTitleFlash();
    rejoinActiveRoomIfNeeded();
  }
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
    banner.innerHTML = `<span>↩ Waiting for your friend to approve undo…</span>`;
  } else {
    const sender = r.players[r.pendingUndo.fromSeat]?.name || 'Friend';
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
  if (r?.status !== 'finished' || !r.game?.result || state.victoryRevealPending) {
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

  const rematchLabel = r.isBotRoom
    ? 'Rematch'
    : me?.rematchReady
      ? 'Waiting for friend…'
      : partner?.rematchReady
        ? 'Accept Rematch!'
        : 'Rematch';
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

  const stakeHtml = buildPlaylistStakeHtml(pl, r.players);
  const gameMeta = getCurrentGameMeta(r);
  const hasRules = Array.isArray(gameMeta?.settingSchema) && gameMeta.settingSchema.length > 0;

  banner.className = cls;
  banner.innerHTML = `
    <div>
      <h3>${title}</h3>
      <p>${escapeHtml(res.summary || '')}</p>
      ${stakeHtml ? `<div class="result-stake-pill">${stakeHtml}</div>` : ''}
    </div>
    <div class="result-actions">
      ${extraBtn}
      <button type="button" class="btn btn-primary" id="rematch-btn" ${me?.rematchReady ? 'disabled' : ''}>${rematchLabel}</button>
      ${hasRules ? '<button type="button" class="btn btn-soft" id="result-rules-btn">⚙️ Rules</button>' : ''}
      <button type="button" class="btn btn-soft" id="result-switch-btn">All Games</button>
    </div>
  `;

  $('rematch-btn')?.addEventListener('click', () => {
    const emitRematch = () => {
      audio.pop();
      window.__iddaramTrack?.('rematch_requested', { gameId: r.game?.id || '', source: 'banner' });
      socket.emit('game:rematch', { code: state.roomCode, token: state.token });
    };
    if (state.room?.isBotRoom && !isSignedIn()) {
      requireSignIn('bot', emitRematch);
      return;
    }
    emitRematch();
  });
  $('result-rules-btn')?.addEventListener('click', () => {
    audio.click();
    openGameSetupModal(r.game.id, 'rematch');
  });
  $('result-switch-btn')?.addEventListener('click', () => {
    audio.click();
    socket.emit('game:lobby', { code: state.roomCode, token: state.token });
  });
  $('playlist-next-btn')?.addEventListener('click', () => {
    audio.pop();
    const snapPl = state.room?.playlist ? { ...state.room.playlist, scores: { ...(state.room.playlist.scores || {}) } } : null;
    const snapPlayers = state.room?.players ? state.room.players.map((p) => ({ ...p })) : [];
    const isFinal = snapPl && snapPl.currentIndex + 1 >= snapPl.totalGames;
    socket.emit('playlist:next', { code: state.roomCode, token: state.token });
    if (isFinal) openNightRecap(snapPl, snapPlayers);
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

// Main view renderer
function renderRoom(lastEvent) {
  const r = state.room;
  const inRoom = Boolean(r);
  const isBotRoom = Boolean(inRoom && r.isBotRoom);
  const partnerPresent = inRoom && r.players.length >= 2;
  const headerPill = $('header-room-pill');
  const headerLabel = $('header-room-label');
  const socialDock = $('social-dock');

  $('view-home').classList.toggle('hidden', inRoom);
  headerPill.classList.toggle('hidden', !inRoom);
  headerPill.classList.toggle('is-bot-pill', isBotRoom);
  $('leave-room-btn').classList.toggle('hidden', !inRoom);
  socialDock.classList.toggle('hidden', !partnerPresent);
  socialDock.classList.toggle('is-bot-dock', isBotRoom);

  if (!inRoom) {
    hideVictoryOverlay();
    closeAllModals();
    $('view-lobby').classList.add('hidden');
    $('view-game').classList.add('hidden');
    $('bot-lobby-bar')?.classList.add('hidden');
    $('chat-drawer').classList.add('hidden');
    $('emoji-popover')?.classList.add('hidden');
    $('voice-invite-bar')?.classList.add('hidden');
    $('voice-unblock-btn')?.classList.add('hidden');
    unmountCurrentGame();
    stopTimerLoop();
    stopTitleFlash();
    stopChatTitleFlash();
    return;
  }

  if (isBotRoom) {
    if (headerLabel) headerLabel.textContent = 'VS BOT';
    $('header-room-code').textContent = formatBotDifficulty(r.botDifficulty);
    headerPill.title = 'Playing vs Iddaram Bot';
    headerPill.setAttribute('aria-label', `Playing vs Iddaram Bot, ${formatBotDifficulty(r.botDifficulty)} difficulty`);
    $('voice-invite-bar')?.classList.add('hidden');
    $('voice-unblock-btn')?.classList.add('hidden');
  } else {
    if (headerLabel) headerLabel.textContent = 'ROOM';
    $('header-room-code').textContent = r.code;
    headerPill.title = 'Copy invite link';
    headerPill.setAttribute('aria-label', 'Copy invite link');
    if (partnerPresent) voiceChat.prefetchIceServers();
  }
  updateUrl();
  renderChat();
  syncSignInLocks();

  syncTimerSettingsUI();

  if (r.status === 'lobby') {
    hideVictoryOverlay();
    state.victoryDismissed = false;
    state.lastRoundKey = null;
    unmountCurrentGame();
    stopTimerLoop();
    stopTitleFlash();
    $('view-lobby').classList.remove('hidden');
    $('view-game').classList.add('hidden');
    renderScoreboardInto($('scoreboard-slot'));
    syncBotLobbyBar(r);

    const pickedMeta = r.selectedGameId ? state.gamesById.get(r.selectedGameId) : null;
    renderWaitingCard(r, partnerPresent, pickedMeta);

    // Highlight picked game when both players are in lobby
    const pickBanner = $('partner-pick-banner');
    if (partnerPresent && pickedMeta) {
      const pickedAvail = isBotRoom ? getBotAvailability(pickedMeta) : { available: true };
      const botUnsupported = isBotRoom && !pickedAvail.available;
      pickBanner.classList.remove('hidden');
      pickBanner.innerHTML = botUnsupported
        ? `
          <span>${escapeHtml(pickedMeta.icon)} <strong>${escapeHtml(pickedMeta.name)}</strong> · ${escapeHtml(pickedAvail.reason)}</span>
          <div style="display:flex;gap:8px;">
            <span class="setup-bot-only-badge${pickedMeta.supportsBot !== false ? ' is-soon' : ''}">${escapeHtml(pickedAvail.modalBadge)}</span>
          </div>
        `
        : `
          <span>${escapeHtml(pickedMeta.icon)} <strong>${escapeHtml(pickedMeta.name)}</strong> is ready to play!</span>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn btn-soft btn-sm" id="banner-settings-btn">Options</button>
            <button type="button" class="btn btn-primary btn-sm" id="banner-play-btn">${isBotRoom ? 'Play vs Bot →' : 'Play Now →'}</button>
          </div>
        `;
      $('banner-settings-btn')?.addEventListener('click', () => {
        openGameSetupModal(pickedMeta.id, 'lobby');
      });
      $('banner-play-btn')?.addEventListener('click', () => {
        audio.pop();
        socket.emit('game:start', { code: state.roomCode, token: state.token, gameId: pickedMeta.id }, (res) => {
          if (!res?.ok && res?.error) showToast(res.error);
        });
      });
    } else {
      pickBanner.classList.add('hidden');
    }

    renderFilterPills();
    renderGamesGrid();

    // Keep setup modal synced if open in lobby mode (close stale rematch rules modal)
    if (state.setupMode === 'rematch') {
      state.setupMode = 'lobby';
      $('modal-game-setup').classList.add('hidden');
    } else if (state.setupGameId && !$('modal-game-setup').classList.contains('hidden')) {
      renderGameSetupModal(state.setupGameId, 'lobby');
    }
  } else {
    const keepRematchRulesOpen =
      r.status === 'finished' &&
      state.setupMode === 'rematch' &&
      state.setupGameId &&
      !$('modal-game-setup').classList.contains('hidden');
    if (keepRematchRulesOpen) {
      renderGameSetupModal(state.setupGameId, 'rematch');
    } else {
      state.setupMode = 'lobby';
      $('modal-game-setup').classList.add('hidden');
    }
    $('view-lobby').classList.add('hidden');
    $('view-game').classList.remove('hidden');
    renderScoreboardInto($('game-scoreboard-slot'));
    $('active-game-title').textContent = `${r.game?.meta?.icon || ''} ${r.game?.meta?.name || 'Game'}`;

    const pl = r.playlist;
    const plBanner = $('playlist-banner');
    if (pl && pl.active) {
      plBanner.classList.remove('hidden');
      const baseText = `🏆 Game Night · Game ${Math.min(pl.currentIndex + 1, pl.totalGames)} of ${pl.totalGames} (${pl.wins[0]}–${pl.wins[1]})`;
      $('playlist-text').innerHTML = pl.stake
        ? `${escapeHtml(baseText)} · <span class="playlist-stake-inline">Stake: ${escapeHtml(pl.stake)}</span>`
        : escapeHtml(baseText);
    } else {
      plBanner.classList.add('hidden');
    }

    renderUndoBanner();
    renderResultBanner();
    updateTimerLoop();
    syncTurnAlert();
    syncGameMount(lastEvent);

    if (r.status === 'finished' && !$('victory-overlay').classList.contains('hidden')) {
      // Keep rematch button state synced inside open Victory overlay
      renderVictoryOverlay();
    }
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
    const fontSize = candidates.length > 10 ? 10 : candidates.length > 7 ? 11.5 : 13;
    const maxChars = candidates.length > 10 ? 9 : 11;
    const rawName = g?.name || id;
    const label = rawName.length > maxChars ? `${rawName.slice(0, maxChars - 1)}…` : rawName;
    ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillText(`${g?.icon || ''} ${label}`, radius - 9, Math.round(fontSize / 3));
    ctx.restore();
  });

  ctx.beginPath();
  ctx.arc(cx, cy, candidates.length > 10 ? 14 : 18, 0, Math.PI * 2);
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
    if (t < 1) requestAnimationFrame(frame);
    else {
      state.wheelChosenGameId = chosenGameId;
      const g = state.gamesById.get(chosenGameId);
      $('wheel-result').textContent = `🎉 Picked: ${g?.icon || ''} ${g?.name || chosenGameId}!`;
      $('wheel-play-btn').classList.remove('hidden');
      audio.score();
      celebrateConfetti(60);
    }
  }
  requestAnimationFrame(frame);
}

// Google Sign-In & Cloud SQL profile sync
function renderAuthUI() {
  const user = state.user;
  const signInBtn = $('auth-signin-btn');
  const userBtn = $('auth-user-btn');
  const photoEl = $('auth-user-photo');
  const fallbackEl = $('auth-user-fallback');
  const nameEl = $('auth-user-name');
  const homeBanner = $('home-signin-banner');

  if (!user) {
    signInBtn?.classList.remove('hidden');
    userBtn?.classList.add('hidden');
    homeBanner?.classList.toggle('hidden', Boolean(state.prefs.signinBannerDismissed));
    syncVictorySignInNudge();
    syncSignInLocks();
    return;
  }

  signInBtn?.classList.add('hidden');
  userBtn?.classList.remove('hidden');
  homeBanner?.classList.add('hidden');
  syncVictorySignInNudge();
  const firstName = (user.displayName || user.email || 'Account').split(' ')[0];
  if (nameEl) nameEl.textContent = firstName;

  if (user.photoURL && photoEl) {
    photoEl.src = user.photoURL;
    photoEl.classList.remove('hidden');
    fallbackEl?.classList.add('hidden');
  } else {
    photoEl?.classList.add('hidden');
    if (fallbackEl) {
      fallbackEl.textContent = state.myAvatar || '👤';
      fallbackEl.classList.remove('hidden');
    }
  }
  syncSignInLocks();
}

function showAuthFallbackModal(standaloneUrl, message) {
  $('account-signed-in-body')?.classList.add('hidden');
  $('account-fallback-body')?.classList.remove('hidden');
  const msgEl = $('account-fallback-msg');
  if (msgEl && message) msgEl.textContent = message;
  const linkEl = $('auth-external-link');
  if (linkEl) linkEl.href = standaloneUrl || getStandaloneUrl();
  $('modal-account')?.classList.remove('hidden');
}

function openAccountModal() {
  const user = state.user;
  if (!user) {
    handleGoogleSignIn();
    return;
  }
  $('account-fallback-body')?.classList.add('hidden');
  $('account-signed-in-body')?.classList.remove('hidden');
  const photo = $('account-modal-photo');
  const fallback = $('account-modal-fallback');
  if (user.photoURL && photo) {
    photo.src = user.photoURL;
    photo.classList.remove('hidden');
    fallback?.classList.add('hidden');
  } else {
    photo?.classList.add('hidden');
    if (fallback) {
      fallback.textContent = state.myAvatar || '👤';
      fallback.classList.remove('hidden');
    }
  }
  if ($('account-modal-name')) $('account-modal-name').textContent = state.prefs.name || user.displayName || 'Player';
  if ($('account-modal-email')) $('account-modal-email').textContent = user.email || '';
  if ($('account-nickname-input')) $('account-nickname-input').value = state.prefs.name || user.displayName || '';
  $('modal-account')?.classList.remove('hidden');
}

async function handleGoogleSignIn() {
  state.awaitingSignInEvent = true;
  try { sessionStorage.setItem('iddaram_signin_started', '1'); } catch (_) {}
  const res = await signInWithGoogle();
  if (res.redirected) return;
  if (res.ok && res.user) {
    const first = (res.user.displayName || 'friend').split(' ')[0];
    showToast(`Signed in as ${first} ☁️`);
    return;
  }
  state.awaitingSignInEvent = false;
  try { sessionStorage.removeItem('iddaram_signin_started'); } catch (_) {}
  if (res.needsExternalBrowser) {
    showAuthFallbackModal(
      res.standaloneUrl,
      'Google Sign-In popup could not open here. Open Iddaram in a full browser tab to sign in.'
    );
    return;
  }
  showToast(res.message || 'Could not sign in with Google.');
}

function initCloudAuth() {
  renderAuthUI();
  subscribeIdToken(async ({ user, idToken }) => {
    if (!user) {
      state.user = null;
      state.idToken = null;
      state.lastAuthedUid = null;
      renderAuthUI();
      return;
    }

    const isSameUser = user.uid === state.lastAuthedUid;
    state.user = user;
    state.idToken = idToken || null;
    state.lastAuthedUid = user.uid;

    if (isSameUser) {
      // Token refresh for the active session: update server socket auth silently
      if (idToken) verifySocketAuth(idToken);
      return;
    }

    renderAuthUI();

    let initiatedSignIn = state.awaitingSignInEvent;
    try {
      if (sessionStorage.getItem('iddaram_signin_started') === '1') {
        initiatedSignIn = true;
        sessionStorage.removeItem('iddaram_signin_started');
      }
    } catch (_) {}
    state.awaitingSignInEvent = false;
    if (initiatedSignIn) {
      window.__iddaramTrack?.('signin_completed', { hasRoom: Boolean(state.roomCode) });
    }

    // Verify the Firebase ID token and sync uid onto the active room BEFORE
    // any pending gated action (voice, chat, bot, playlist) fires.
    if (idToken) {
      await verifySocketAuth(idToken);
    }
    if (state.roomCode && state.token) {
      await rejoinActiveRoomIfNeeded();
    }

    if (state.lastFinishedMatch) {
      const pending = state.lastFinishedMatch;
      state.lastFinishedMatch = null;
      const saved = await recordCloudMatch(pending).catch(() => ({ ok: false }));
      if (saved?.ok) {
        showToast('Match saved to your Cloud SQL history! ☁️');
      }
    }

    const firstName = (user.displayName || '').split(' ')[0].trim();
    const cloud = await loadCloudProfile();
    if (cloud) {
      const mergedName = cloud.name || state.prefs.name || firstName;
      const mergedAvatar = cloud.avatar || state.myAvatar || '🦊';
      const mergedPalette = cloud.palette || state.prefs.palette || 'coral-teal';
      const mergedMode = cloud.mode || state.prefs.mode || 'light';
      const mergedFavs = Array.from(new Set([...(state.prefs.favorites || []), ...(cloud.favorites || [])]));

      state.myAvatar = mergedAvatar;
      state.prefs = savePrefs({
        name: mergedName,
        avatar: mergedAvatar,
        palette: mergedPalette,
        mode: mergedMode,
        favorites: mergedFavs,
      });
      document.documentElement.dataset.mode = mergedMode;
      document.documentElement.dataset.palette = mergedPalette;
      syncThemeMeta();
      if ($('player-name') && mergedName) $('player-name').value = mergedName;
      renderAvatarPicker();
      renderGamesGrid();
      renderPreviewShelf();
    } else {
      if (firstName && !state.prefs.name) {
        state.prefs = savePrefs({ name: firstName });
        if ($('player-name') && !$('player-name').value.trim()) {
          $('player-name').value = firstName;
        }
      }
      saveCloudProfile({
        name: state.prefs.name || firstName,
        avatar: state.myAvatar || '🦊',
        palette: document.documentElement.dataset.palette || 'coral-teal',
        mode: document.documentElement.dataset.mode || 'light',
        favorites: getFavorites(),
      }).catch(() => {});
    }

    if (!$('modal-history')?.classList.contains('hidden')) {
      openHistoryModal();
    }

    closeSignInGate({ clearPending: false });
    if (typeof state.pendingGatedAction === 'function') {
      const action = state.pendingGatedAction;
      state.pendingGatedAction = null;
      try {
        action();
      } catch (err) {
        console.error('Failed to resume gated action after sign-in:', err);
      }
    }
  });
}

function renderHistoryRowHtml(m) {
  const g = state.gamesById.get(m.gameId);
  const winner = m.isTie ? 'Tie' : m.winnerSeat === 0 ? m.p0Name : m.winnerSeat === 1 ? m.p1Name : '—';
  return `
    <div class="history-row">
      <span><strong>${escapeHtml(g?.icon || '🎮')} ${escapeHtml(g?.name || m.gameId)}</strong></span>
      <span style="color:var(--ink-muted);">${escapeHtml(m.p0Name)} vs ${escapeHtml(m.p1Name)}</span>
      <span class="tag">${escapeHtml(winner)}</span>
    </div>
  `;
}

function renderHistoryView() {
  const signedIn = isSignedIn();
  const allMatches = Array.isArray(state.historyMatches) ? state.historyMatches : [];
  const opponents = extractOpponents(allMatches);
  if (
    !signedIn ||
    (state.selectedOpponentKey !== 'all' &&
      !opponents.some((o) => o.key === state.selectedOpponentKey))
  ) {
    state.selectedOpponentKey = 'all';
  }

  const strip = $('history-opponents');
  if (strip) {
    if (opponents.length > 0 && signedIn) {
      strip.classList.remove('hidden', 'history-opponents-locked');
      const allActive = state.selectedOpponentKey === 'all';
      strip.innerHTML = [
        `<button type="button" class="opponent-chip${allActive ? ' active' : ''}" data-opp="all" role="tab" aria-selected="${allActive ? 'true' : 'false'}">All Friends <span class="opponent-chip-count">${allMatches.length}</span></button>`,
        ...opponents.map((opp) => {
          const active = state.selectedOpponentKey === opp.key;
          return `<button type="button" class="opponent-chip${active ? ' active' : ''}" data-opp="${escapeHtml(opp.key)}" role="tab" aria-selected="${active ? 'true' : 'false'}"><span>${escapeHtml(opp.avatar)}</span><span>${escapeHtml(opp.name)}</span><span class="opponent-chip-count">${opp.count}</span></button>`;
        }),
      ].join('');
      strip.querySelectorAll('.opponent-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          state.selectedOpponentKey = chip.dataset.opp || 'all';
          audio.click();
          renderHistoryView();
        });
      });
    } else if (opponents.length > 0 && !signedIn) {
      strip.classList.remove('hidden');
      strip.classList.add('history-opponents-locked');
      strip.innerHTML = `
        <button type="button" class="opponent-chip" data-locked-filter="1" aria-label="Sign in to filter by friend">
          <span aria-hidden="true">🔒</span>
          <span>Filter by friend (${opponents.length}) — Sign in to unlock</span>
        </button>
      `;
      strip.querySelector('[data-locked-filter]')?.addEventListener('click', () => {
        requireSignIn('history', () => openHistoryModal());
      });
    } else {
      strip.innerHTML = '';
      strip.classList.add('hidden');
      strip.classList.remove('history-opponents-locked');
    }
  }

  const filtered = filterMatchesByOpponent(allMatches, state.selectedOpponentKey);
  const stats = summarizeLocal(filtered);

  if (signedIn && state.selectedOpponentKey !== 'all') {
    $('history-summary').innerHTML = `
      <div class="stat-tile"><strong>${stats.myWins || 0}</strong><span>Your Wins</span></div>
      <div class="stat-tile"><strong>${stats.theirWins || 0}</strong><span>Their Wins</span></div>
      <div class="stat-tile"><strong>${stats.ties || 0}</strong><span>Ties</span></div>
    `;
  } else {
    const players = Object.entries(stats.byPlayer || {})
      .filter(([name, count]) => name && name !== 'undefined' && name !== 'null' && count > 0)
      .sort((a, b) => b[1] - a[1]);
    $('history-summary').innerHTML = `
      <div class="stat-tile"><strong>${stats.total || 0}</strong><span>Matches</span></div>
      <div class="stat-tile"><strong>${stats.ties || 0}</strong><span>Ties</span></div>
      <div class="stat-tile"><strong>${players.length ? `${players[0][1]}` : '0'}</strong><span>${players.length ? escapeHtml(players[0][0]) : 'Top'}</span></div>
    `;
  }

  const milestonesEl = $('history-milestones');
  if (milestonesEl) {
    if (signedIn && allMatches.length) {
      const ms = computeMilestones(allMatches);
      milestonesEl.classList.remove('hidden');
      milestonesEl.innerHTML = `
        <div class="milestones-head">
          <span class="milestones-title">Milestones &amp; Streaks</span>
          <span class="milestones-streak">${ms.bestWinStreak ? `Best streak: ${ms.bestWinStreak} 🔥` : 'Start your streak'}</span>
        </div>
        <div class="milestones-grid">
          ${ms.badges
            .map(
              (b) => `
              <div class="milestone-badge${b.unlocked ? ' unlocked' : ''}" title="${escapeHtml(b.desc)}">
                <span class="milestone-icon" aria-hidden="true">${b.icon}</span>
                <span class="milestone-name">${escapeHtml(b.title)}</span>
                <span class="milestone-prog">${b.unlocked ? 'Unlocked' : `${Math.min(b.current, b.target)}/${b.target}`}</span>
              </div>`
            )
            .join('')}
        </div>
      `;
    } else {
      milestonesEl.classList.add('hidden');
      milestonesEl.innerHTML = '';
    }
  }

  const listEl = $('history-list');
  const recent = stats.recent || [];
  if (!recent.length) {
    listEl.innerHTML = `<div style="text-align:center;color:var(--ink-soft);padding:18px;">No finished games yet. Play your first match!</div>`;
    syncSignInLocks();
    return;
  }

  if (!signedIn && recent.length > 3) {
    const visible = recent.slice(0, 3);
    const lockedOlder = recent.slice(3);
    listEl.innerHTML = `
      ${visible.map(renderHistoryRowHtml).join('')}
      <div class="history-locked-preview">
        <div class="history-blur-wrap" aria-hidden="true">
          ${lockedOlder.slice(0, 4).map(renderHistoryRowHtml).join('')}
        </div>
        <div class="history-lock-overlay">
          <strong class="history-lock-overlay-title">🔒 ${lockedOlder.length} more match${lockedOlder.length === 1 ? '' : 'es'} saved</strong>
          <span class="history-lock-overlay-desc">Sign in to view full history &amp; per-friend stats</span>
          <button type="button" class="btn btn-primary btn-sm" id="history-overlay-signin-btn">
            ${GOOGLE_G_SVG}
            <span>Continue with Google</span>
          </button>
        </div>
      </div>
    `;
    $('history-overlay-signin-btn')?.addEventListener('click', () => {
      audio.click();
      handleGoogleSignIn();
    });
  } else {
    listEl.innerHTML = recent.map(renderHistoryRowHtml).join('');
  }
  syncSignInLocks();
}

// History modal (Cloud SQL when signed in, local device fallback when signed out)
async function openHistoryModal() {
  if (!HISTORY_ENABLED) return;
  state.selectedOpponentKey = 'all';
  $('modal-history').classList.remove('hidden');
  syncSignInLocks();
  const authCta = $('history-auth-cta');
  const localMatches = loadLocalHistory();
  let matches = localMatches;
  let sourceText = 'Saved on this device.';

  if (state.user) {
    authCta?.classList.add('hidden');
    $('history-source-note').textContent = '☁️ Loading Cloud SQL history…';
    const cloudMatches = await loadCloudMatches(50);
    if (cloudMatches && cloudMatches.length > 0) {
      matches = cloudMatches;
      sourceText = `☁️ Synced with Cloud SQL (${state.user.email || state.user.displayName || 'Google Account'}).`;
    } else if (cloudMatches) {
      matches = localMatches;
      const email = state.user.email || state.user.displayName || 'Google Account';
      sourceText = localMatches.length > 0
        ? `Showing ${localMatches.length} local match${localMatches.length === 1 ? '' : 'es'} · Cloud SQL connected (${email}) — new matches sync automatically.`
        : `☁️ Connected to Cloud SQL (${email}) — play a match to start syncing!`;
    } else {
      sourceText = 'Showing local device history (Cloud SQL unavailable right now).';
    }
  } else {
    authCta?.classList.remove('hidden');
    sourceText = `Showing ${localMatches.length} match${localMatches.length === 1 ? '' : 'es'} saved on this device.`;
  }

  $('history-source-note').textContent = sourceText;
  state.historyMatches = matches;
  renderHistoryView();
}

function syncUnreadFromRoom(room) {
  const msgs = room?.chat || [];
  if (!msgs.length) return;
  if (state.chatOpen) {
    state.lastSeenChatId = msgs[msgs.length - 1].id;
    state.unreadChat = 0;
    updateUnreadBadge();
    return;
  }
  if (!state.lastSeenChatId) {
    state.lastSeenChatId = msgs[msgs.length - 1].id;
    return;
  }
  const idx = msgs.findIndex((m) => m.id === state.lastSeenChatId);
  if (idx >= 0) {
    const missed = msgs.slice(idx + 1).filter((m) => m.seat !== room.mySeat).length;
    if (missed > 0) {
      state.unreadChat = missed;
      updateUnreadBadge();
    }
  }
}

// Socket Listeners (atomic state + event handling — single render per move!)
socket.on('room:state', (nextRoom) => {
  state.room = nextRoom;
  state.roomCode = nextRoom.code;
  syncUnreadFromRoom(nextRoom);
  renderRoom(null);
});

socket.on('hub:gameSelected', (data) => {
  if (data?.state) {
    state.room = data.state;
    state.roomCode = data.state.code;
  }
  renderRoom(null);
});

socket.on('hub:returnedToLobby', (data) => {
  if (data?.state) {
    state.room = data.state;
    state.roomCode = data.state.code;
  }
  hideVictoryOverlay();
  state.victoryDismissed = false;
  state.lastRoundKey = null;
  renderRoom(null);
});

socket.on('player:joined', (info) => {
  if (info?.state) {
    state.room = info.state;
    state.roomCode = info.state.code;
  }
  window.__iddaramTrack?.('partner_joined', { isBot: Boolean(info?.state?.isBotRoom) });
  state.wrJustCelebrated = false;
  renderRoom(null);
  // The waiting card runs the "friend joined" moment (pop + confetti + haptics + toast);
  // only fall back to the plain celebration if it wasn't on screen.
  if (!state.wrJustCelebrated && !state.wrCelebrating) {
    audio.score();
    showToast(`${info.avatar} ${info.name} joined! Pick a game to play.`);
    celebrateConfetti(45);
  }
});

socket.on('player:reconnected', (info) => {
  if (info?.state) {
    state.room = info.state;
    state.roomCode = info.state.code;
  }
  showToast(`${info.avatar} ${info.name} is back!`);
  renderRoom(null);
});

socket.on('player:disconnected', (info) => {
  if (info?.state) {
    state.room = info.state;
    state.roomCode = info.state.code;
  }
  showToast(`${info.name} disconnected — waiting to reconnect…`);
  renderRoom(null);
});

socket.on('player:left', (info) => {
  voiceChat.hangup(false);
  if (info?.state) {
    state.room = info.state;
    state.roomCode = info.state.code;
  }
  hideVictoryOverlay();
  showToast(`${info.avatar || ''} ${info.name} left the room.`);
  renderRoom(null);
});

socket.on('game:started', (data) => {
  if (data?.state) {
    state.room = data.state;
    state.roomCode = data.state.code;
  }
  window.__iddaramTrack?.('game_started', {
    gameId: state.room?.game?.id || '',
    isBot: Boolean(state.room?.isBotRoom),
  });
  hideVictoryOverlay();
  closeAllModals();
  state.victoryDismissed = false;
  state.lastTurnMine = null;
  // Cleanly remount so rematches never carry stale animation timers or selection state
  unmountCurrentGame();
  audio.score();
  if (state.room) renderRoom({ type: 'started' });
});

socket.on('game:event', (data) => {
  if (data?.state) {
    state.room = data.state;
    state.roomCode = data.state.code;
  }
  if (data?.finished && data.result && state.room) {
    const r = state.room;
    const res = data.result;
    const gameId = data.gameId || r.game?.id || '';
    const deferReveal = isDelayedReplayGame(gameId);
    window.__iddaramTrack?.('game_finished', {
      gameId,
      isBot: Boolean(r.isBotRoom),
      draw: Boolean(res.isTie),
    });
    if (deferReveal) {
      state.victoryRevealPending = true;
      state.pendingEndResult = res;
    } else if (res.isTie) {
      playEndSound('tie');
    } else if (res.winnerSeat === r.mySeat) {
      playEndSound('win');
      haptics([30, 40, 30]);
    } else {
      playEndSound('lose');
    }
    if (HISTORY_ENABLED && !r.isBotRoom) {
      const oppSeat = r.mySeat === 0 ? 1 : r.mySeat === 1 ? 0 : null;
      const opp = oppSeat !== null ? r.players[oppSeat] : null;
      const matchEntry = {
        roomCode: r.code || state.roomCode || '',
        gameId: data.gameId || r.game?.id,
        p0Name: r.players[0]?.name || 'Player 1',
        p1Name: r.players[1]?.name || 'Player 2',
        mySeat: r.mySeat,
        winnerSeat: res.winnerSeat,
        isTie: res.isTie,
        summary: res.summary,
        opponentUid: opp?.uid || null,
        opponentName: opp?.name || '',
        opponentAvatar: opp?.avatar || '🦊',
      };
      recordLocalMatch(matchEntry);
      if (state.user) {
        state.lastFinishedMatch = null;
        recordCloudMatch(matchEntry).catch(() => {});
      } else {
        state.lastFinishedMatch = matchEntry;
      }
      renderAuthUI();
    } else if (r.isBotRoom) {
      state.lastFinishedMatch = null;
      if (!isSignedIn()) {
        markFreeBotTrialUsed();
        syncSignInLocks();
      }
      renderAuthUI();
    }
    renderRoom(data?.event || null);
    scheduleVictoryReveal(res);
    return;
  }
  if (state.room) renderRoom(data?.event || null);
});

socket.on('hub:reaction', (data) => {
  spawnReaction(data.item, data.name);
  if (data.seat !== state.room?.mySeat) audio.pop();
});

socket.on('hub:chat', (data) => {
  if (!state.room || !data?.message) return;
  const existing = state.room.chat || [];
  if (existing.some((m) => m.id === data.message.id)) return;
  state.room.chat = [...existing, data.message].slice(-40);
  renderChat();
  if (!state.chatOpen && data.message.seat !== state.room.mySeat) {
    state.unreadChat += 1;
    updateUnreadBadge();
    audio.chatPing();
    haptics([15, 25, 15]);
    const preview = data.message.text.length > 44
      ? `${data.message.text.slice(0, 44)}…`
      : data.message.text;
    showToast(`💬 ${data.message.name}: ${preview}`, openChatDrawer);
    startChatTitleFlash(data.message.name);
  } else if (state.chatOpen) {
    state.lastSeenChatId = data.message.id;
  }
});

socket.on('hub:wheelResult', (data) => {
  $('modal-wheel').classList.remove('hidden');
  animateWheelTo(data.candidates, data.chosenIndex, data.chosenGameId);
});

socket.on('game:undoRequested', (data) => {
  if (data?.state) {
    state.room = data.state;
    state.roomCode = data.state.code;
  }
  if (data.fromSeat !== state.room?.mySeat) {
    audio.turnPing();
    showToast('Friend asked to undo last move');
  }
  renderRoom(null);
});

socket.on('game:undoResolved', (data) => {
  if (data?.state) {
    state.room = data.state;
    state.roomCode = data.state.code;
  }
  showToast(data.accepted ? '↩ Last move undone!' : 'Undo declined');
  renderRoom(null);
});

// Event Wiring
function wireUI() {
  if (!state.prefs.name || !String(state.prefs.name).trim()) {
    const autoName = generateRandomNickname();
    state.prefs = savePrefs({ name: autoName });
  }
  if ($('player-name')) $('player-name').value = state.prefs.name;
  $('history-btn')?.classList.toggle('hidden', !HISTORY_ENABLED);

  wireHome();
  wireHeader();
  renderMenuSheet();
  syncSoundUI();

  $('shuffle-name-btn')?.addEventListener('click', () => {
    audio.pop();
    const current = ($('player-name')?.value || '').trim();
    let nextName = generateRandomNickname();
    if (nextName === current) nextName = generateRandomNickname();
    if ($('player-name')) $('player-name').value = nextName;
    state.prefs = savePrefs({ name: nextName });
    if ($('account-nickname-input')) $('account-nickname-input').value = nextName;
    if ($('account-modal-name')) $('account-modal-name').textContent = nextName;
    refreshYouCard();
    syncProfileToCloud();
  });

  $('join-code')?.addEventListener('input', () => {
    const val = $('join-code').value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    $('join-code').value = val;
    if (val.length === 6) lookupRoomPreview(val, $('join-room-hint'));
    else $('join-room-hint').classList.add('hidden');
  });

  $('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = getPlayerName();
    if (!name) return;
    const code = $('join-code').value.trim().toUpperCase();
    $('join-error').classList.add('hidden');
    socket.emit('room:join', { code, name, avatar: state.myAvatar, uid: state.user?.uid || null, idToken: state.idToken || null, token: loadSession(code) }, (res) => {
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

  $('brand-btn').addEventListener('click', () => {
    if (state.room && state.room.status !== 'lobby') {
      socket.emit('game:lobby', { code: state.roomCode, token: state.token });
    }
  });

  const copyText = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      return false;
    }
  };
  const flashCopied = (el, labelEl, doneText) => {
    if (!el) return;
    const original = labelEl ? labelEl.textContent : null;
    el.classList.add('is-copied');
    if (labelEl) labelEl.textContent = doneText;
    clearTimeout(el._copiedTimer);
    el._copiedTimer = setTimeout(() => {
      el.classList.remove('is-copied');
      if (labelEl && original !== null) labelEl.textContent = original;
    }, 1600);
  };
  const copyInvite = async () => {
    if (state.room?.isBotRoom) return;
    if (await copyText(inviteUrl())) {
      window.__iddaramTrack?.('invite_shared', { method: 'copy_link' });
      showToast('Invite link copied!');
      haptics(10);
      const btn = $('copy-invite-btn');
      if (btn && !btn.classList.contains('is-copied')) flashCopied(btn, btn.querySelector('.wr-copy-label'), 'Copied ✓');
    } else {
      showToast(`Code: ${state.roomCode}`);
    }
  };
  $('header-room-pill').addEventListener('click', copyInvite);
  $('copy-invite-btn').addEventListener('click', copyInvite);
  $('waiting-code').addEventListener('click', async () => {
    if (await copyText(state.roomCode || '')) {
      window.__iddaramTrack?.('invite_shared', { method: 'copy_code' });
      showToast(`Code ${state.roomCode} copied!`);
      haptics(10);
      flashCopied($('waiting-code'), null, '');
    } else {
      showToast(`Code: ${state.roomCode}`);
    }
  });
  $('wa-invite-btn').addEventListener('click', () => {
    // Refresh href right before navigation in case the picked game just changed.
    $('wa-invite-btn').href = `https://wa.me/?text=${encodeURIComponent(inviteMessage())}`;
    window.__iddaramTrack?.('invite_shared', { method: 'whatsapp' });
    haptics(10);
  });
  $('share-invite-btn').addEventListener('click', () => {
    if (navigator.share) {
      window.__iddaramTrack?.('invite_shared', { method: 'web_share' });
      const text = inviteMessage().split('\n').slice(0, 2).join('\n');
      navigator.share({ title: 'Iddaram — Play with me!', text, url: inviteUrl() }).catch(() => {});
    } else {
      copyInvite();
    }
  });
  $('waiting-change-btn').addEventListener('click', () => {
    $('lobby-games-grid')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('waiting-bot-btn')?.addEventListener('click', () => {
    audio.pop();
    haptics(10);
    addBotToCurrentRoom(getBotDifficulty());
  });
  $('bot-lobby-diff-picker')?.querySelectorAll('[data-bot-diff]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.click();
      updateRoomBotDifficulty(btn.dataset.botDiff);
    });
  });

  $('sound-toggle-btn').textContent = audio.muted ? '🔇' : '🔊';
  $('sound-toggle-btn').addEventListener('click', () => {
    const muted = audio.toggleMute();
    $('sound-toggle-btn').textContent = muted ? '🔇' : '🔊';
  });

  $('leave-room-btn').addEventListener('click', requestLeaveRoom);
  $('confirm-leave-btn').addEventListener('click', performLeaveRoom);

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
      $('emoji-popover')?.classList.add('hidden');
      state.emojiPopoverOpen = false;
    });
  });

  $('emoji-toggle-btn')?.addEventListener('click', () => {
    state.emojiPopoverOpen = !state.emojiPopoverOpen;
    $('emoji-popover')?.classList.toggle('hidden', !state.emojiPopoverOpen);
    audio.click();
  });

  $('chat-toggle-btn').addEventListener('click', () => {
    if (state.chatOpen) {
      state.chatOpen = false;
      $('chat-drawer').classList.add('hidden');
    } else {
      openChatDrawer();
    }
  });

  // Audio unlock safety button for iOS Safari
  $('voice-unblock-btn')?.addEventListener('click', () => {
    voiceChat.unlockPlayback();
    audio.pop();
  });

  // Live Voice Chat buttons (avoid playing synth tone right before getUserMedia on iOS)
  $('voice-start-btn').addEventListener('click', () => {
    if (state.voice.status === 'idle') {
      requireSignIn('voice', () => voiceChat.startCall());
    } else if (state.voice.status === 'ringing') {
      requireSignIn('voice', () => voiceChat.acceptCall());
    } else if (state.voice.status === 'connected') {
      audio.click();
      voiceChat.toggleMute();
    }
  });
  $('voice-accept-btn').addEventListener('click', () => {
    requireSignIn('voice', () => voiceChat.acceptCall());
  });
  $('voice-decline-btn').addEventListener('click', () => { audio.click(); voiceChat.declineCall(); });
  $('voice-mute-btn').addEventListener('click', () => { audio.click(); voiceChat.toggleMute(); });
  $('voice-hangup-btn').addEventListener('click', () => { audio.click(); voiceChat.hangup(true); });
  $('chat-close-btn').addEventListener('click', () => {
    state.chatOpen = false;
    $('chat-drawer').classList.add('hidden');
  });
  $('chat-signin-btn')?.addEventListener('click', () => {
    audio.click();
    handleGoogleSignIn();
  });
  const sendChatMessage = (text, clearInput = null) => {
    if (!isSignedIn()) {
      requireSignIn('chat', () => sendChatMessage(text, clearInput));
      return;
    }
    if (clearInput) clearInput();
    socket.emit('hub:chat', { code: state.roomCode, token: state.token, uid: state.user?.uid || null, idToken: state.idToken || null, text }, (res) => {
      if (res?.code === 'AUTH_REQUIRED') {
        openSignInGate('chat');
      } else if (res && res.ok === false && res.error) {
        showToast(res.error);
      }
    });
  };
  document.querySelectorAll('.chat-quick button').forEach((btn) => {
    btn.addEventListener('click', () => {
      sendChatMessage(btn.dataset.nudge);
    });
  });
  $('chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('chat-input');
    const text = input.value.trim();
    if (!text) return;
    sendChatMessage(text, () => { input.value = ''; });
  });

  // Reusable Sign-In Gate sheet buttons
  $('gate-signin-btn')?.addEventListener('click', () => {
    audio.click();
    handleGoogleSignIn();
  });
  $('gate-dismiss-btn')?.addEventListener('click', () => {
    audio.click();
    closeSignInGate({ clearPending: true });
  });

  // Modals close (click ✕, backdrop, or Escape key)
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.close === 'modal-game-setup') state.setupMode = 'lobby';
      if (btn.dataset.close === 'signin-gate-sheet') state.pendingGatedAction = null;
      $(btn.dataset.close).classList.add('hidden');
    });
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) {
        if (bg.id === 'modal-game-setup') state.setupMode = 'lobby';
        if (bg.id === 'signin-gate-sheet') state.pendingGatedAction = null;
        bg.classList.add('hidden');
      }
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    closeAllModals();
    if (state.chatOpen) {
      state.chatOpen = false;
      $('chat-drawer')?.classList.add('hidden');
    }
  });

  // Theme & Settings modal
  $('theme-btn').addEventListener('click', () => {
    const mode = document.documentElement.dataset.mode || 'light';
    const pal = document.documentElement.dataset.palette || 'coral-teal';
    document.querySelectorAll('[data-set-mode]').forEach((b) => b.classList.toggle('active', b.dataset.setMode === mode));
    document.querySelectorAll('[data-set-palette]').forEach((b) => b.classList.toggle('active', b.dataset.setPalette === pal));
    syncSignInLocks();
    syncTimerSettingsUI();
    $('modal-theme').classList.remove('hidden');
  });
  document.querySelectorAll('[data-set-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.click();
      const mode = btn.dataset.setMode;
      document.documentElement.dataset.mode = mode;
      state.prefs = savePrefs({ mode });
      syncThemeMeta();
      syncProfileToCloud();
      document.querySelectorAll('[data-set-mode]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
  document.querySelectorAll('[data-set-palette]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.click();
      const palette = btn.dataset.setPalette;
      if (palette === FREE_PALETTE) {
        applyPalette(palette);
      } else {
        requireSignIn('palette', () => applyPalette(palette));
      }
    });
  });
  document.querySelectorAll('#timer-options .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.click();
      const sec = Number(btn.dataset.timer) || 0;
      state.prefs = savePrefs({ turnTimerSec: sec });
      document.querySelectorAll('#timer-options .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      if (state.roomCode && state.token) {
        socket.emit('room:options', { code: state.roomCode, token: state.token, turnTimerSec: sec }, (res) => {
          if (!res?.ok) {
            showToast(res?.error || 'Could not update turn timer.');
            syncTimerSettingsUI();
          } else {
            showToast(sec > 0 ? `⏱ Turn timer set to ${sec}s` : '⏱ Turn timer turned off');
          }
        });
      } else {
        showToast(sec > 0 ? `⏱ Default turn timer set to ${sec}s` : '⏱ Default turn timer turned off');
      }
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
    openGameSetupModal(state.wheelChosenGameId, 'lobby');
  });

  // Playlist modal + Custom Stakes Vault
  const renderCustomStakes = () => {
    const wrap = $('custom-stake-chips');
    if (!wrap) return;
    const saved = isSignedIn() && Array.isArray(state.prefs.customStakes) ? state.prefs.customStakes : [];
    if (!saved.length) {
      wrap.classList.add('hidden');
      wrap.innerHTML = '';
      return;
    }
    const val = ($('playlist-stake')?.value || '').trim();
    wrap.classList.remove('hidden');
    wrap.innerHTML = saved
      .map(
        (s) => `
        <span class="stake-chip custom-stake-chip${s === val ? ' active' : ''}" data-stake="${escapeHtml(s)}">
          <button type="button" class="stake-chip-use" data-use-stake="${escapeHtml(s)}" style="border:0;background:none;color:inherit;font:inherit;padding:0;cursor:pointer;">${escapeHtml(s)}</button>
          <button type="button" class="stake-chip-del" data-del-stake="${escapeHtml(s)}" aria-label="Remove saved stake ${escapeHtml(s)}">✕</button>
        </span>`
      )
      .join('');
    wrap.querySelectorAll('[data-use-stake]').forEach((btn) => {
      btn.addEventListener('click', () => {
        audio.click();
        const input = $('playlist-stake');
        if (!input) return;
        input.value = input.value.trim() === btn.dataset.useStake ? '' : btn.dataset.useStake;
        syncStakeChips();
      });
    });
    wrap.querySelectorAll('[data-del-stake]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const next = removeCustomStake(state.prefs.customStakes, btn.dataset.delStake);
        state.prefs = savePrefs({ customStakes: next });
        renderCustomStakes();
        audio.click();
      });
    });
  };
  const syncStakeChips = () => {
    const val = ($('playlist-stake')?.value || '').trim();
    document.querySelectorAll('#playlist-stake-chips .stake-chip, #custom-stake-chips .custom-stake-chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.stake === val);
    });
  };
  $('playlist-stake')?.addEventListener('input', syncStakeChips);
  document.querySelectorAll('#playlist-stake-chips .stake-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      audio.click();
      const input = $('playlist-stake');
      if (!input) return;
      input.value = input.value.trim() === chip.dataset.stake ? '' : chip.dataset.stake;
      syncStakeChips();
    });
  });
  $('save-stake-btn')?.addEventListener('click', () => {
    const raw = ($('playlist-stake')?.value || '').trim();
    if (!raw) {
      $('playlist-stake')?.focus();
      showToast('Type a playful stake first!');
      return;
    }
    requireSignIn('stakes', () => {
      const next = addCustomStake(state.prefs.customStakes, raw);
      state.prefs = savePrefs({ customStakes: next });
      renderCustomStakes();
      syncStakeChips();
      audio.pop();
      showToast('Saved to your Stakes Vault!');
    });
  });

  // Game Night Recap buttons
  $('recap-copy-btn')?.addEventListener('click', async () => {
    const text = $('modal-night-recap')?.dataset?.recapText || '';
    if (!text) return;
    if (await copyText(text)) {
      showToast('Game Night recap copied!');
      haptics(10);
    } else {
      showToast('Could not copy recap.');
    }
  });
  $('recap-signin-btn')?.addEventListener('click', () => {
    audio.click();
    handleGoogleSignIn();
  });

  const openPlaylistModal = () => {
    if (!state.playlistPicked.length) state.playlistPicked = state.games.slice(0, 3).map((g) => g.id);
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
    renderCustomStakes();
    syncStakeChips();
    syncSignInLocks();
    $('modal-playlist').classList.remove('hidden');
  };
  $('playlist-btn').addEventListener('click', () => {
    requireSignIn('playlist', openPlaylistModal);
  });
  $('playlist-start-btn').addEventListener('click', () => {
    if (state.playlistPicked.length < 2) return showToast('Pick at least 2 games!');
    const stake = $('playlist-stake')?.value?.trim() || '';
    if (!isSignedIn()) {
      requireSignIn('playlist', openPlaylistModal);
      return;
    }
    socket.emit('playlist:start', { code: state.roomCode, token: state.token, uid: state.user?.uid || null, idToken: state.idToken || null, gameIds: state.playlistPicked, stake }, (res) => {
      if (res?.code === 'AUTH_REQUIRED') {
        openSignInGate('playlist');
        return;
      }
      if (!res?.ok) return showToast(res?.error || 'Could not start playlist');
      $('modal-playlist').classList.add('hidden');
    });
  });

  // Google Sign-In & Account modal
  $('auth-signin-btn')?.addEventListener('click', () => {
    audio.click();
    handleGoogleSignIn();
  });
  $('home-signin-btn')?.addEventListener('click', () => {
    audio.click();
    handleGoogleSignIn();
  });
  $('home-signin-dismiss')?.addEventListener('click', () => {
    audio.click();
    state.prefs = savePrefs({ signinBannerDismissed: true });
    $('home-signin-banner')?.classList.add('hidden');
  });
  $('victory-signin-btn')?.addEventListener('click', () => {
    audio.click();
    handleGoogleSignIn();
  });
  $('auth-user-btn')?.addEventListener('click', () => {
    audio.click();
    openAccountModal();
  });
  $('history-signin-btn')?.addEventListener('click', () => {
    audio.click();
    handleGoogleSignIn();
  });
  const saveAccountNickname = async () => {
    const input = $('account-nickname-input');
    const nextName = String(input?.value || '').trim().slice(0, 20);
    if (!nextName) {
      input?.focus();
      showToast('Enter a nickname first!');
      return;
    }
    audio.pop();
    state.prefs = savePrefs({ name: nextName });
    if ($('player-name')) $('player-name').value = nextName;
    if ($('account-modal-name')) $('account-modal-name').textContent = nextName;
    if (state.user) {
      await saveCloudProfile({
        name: nextName,
        avatar: state.myAvatar || state.prefs.avatar || '🦊',
        palette: document.documentElement.dataset.palette || state.prefs.palette || 'coral-teal',
        mode: document.documentElement.dataset.mode || state.prefs.mode || 'light',
        favorites: getFavorites(),
      }).catch(() => {});
    }
    showToast('Nickname saved! ✨');
  };
  $('account-nickname-save-btn')?.addEventListener('click', saveAccountNickname);
  $('account-nickname-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveAccountNickname();
    }
  });
  $('account-history-btn')?.addEventListener('click', () => {
    audio.click();
    $('modal-account')?.classList.add('hidden');
    openHistoryModal();
  });
  $('account-signout-btn')?.addEventListener('click', async () => {
    audio.click();
    if (state.voice.status !== 'idle') voiceChat.hangup(true);
    state.idToken = null;
    state.lastAuthedUid = null;
    await signOutGoogle();
    if (state.roomCode && state.token) {
      rejoinActiveRoomIfNeeded({ clearUid: true });
    }
    $('modal-account')?.classList.add('hidden');
    showToast('Signed out.');
  });

  // History modal
  if (HISTORY_ENABLED) {
    $('history-btn')?.addEventListener('click', openHistoryModal);
    const exportHistory = () => {
      const blob = new Blob([exportHistoryJSON()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'iddaram-history.json';
      a.click();
    };
    $('export-history-btn')?.addEventListener('click', () => {
      requireSignIn('export', exportHistory);
    });
    $('import-history-label')?.addEventListener('click', (e) => {
      if (!isSignedIn()) {
        e.preventDefault();
        requireSignIn('export', () => $('import-history-input')?.click());
      }
    });
    $('import-history-input')?.addEventListener('change', async (e) => {
      if (!isSignedIn()) {
        e.target.value = '';
        requireSignIn('export', () => $('import-history-input')?.click());
        return;
      }
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const count = importHistoryJSON(await file.text());
        showToast(count > 0 ? `Imported ${count} match${count === 1 ? '' : 'es'}!` : "You're all synced");
        openHistoryModal();
      } catch (_) {
        showToast('Invalid JSON backup file.');
      }
    });
  }
}

function renderLandingGamePreview(g) {
  const el = $('invite-preview');
  if (!el || !g) return;
  const botAvail = getBotAvailability(g);
  const botLocked = !isSignedIn() && !canUseFreeBotTrial();
  el.classList.add('ip-card');
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', `Play ${g.name}`);
  el.innerHTML = `
    <div class="ip-avatar" aria-hidden="true">${escapeHtml(g.icon || '🎮')}</div>
    <h2 class="ip-title">Play ${escapeHtml(g.name)}</h2>
    <p class="ip-meta">${escapeHtml(g.tagline || g.description || 'Two-player match · no download needed.')}</p>
    <div class="ip-actions-row">
      <button type="button" class="btn btn-primary btn-lg" id="landing-invite-btn">Invite a friend →</button>
      ${botAvail.available
        ? `<button type="button" class="btn btn-bot btn-lg" id="landing-bot-btn"><span aria-hidden="true">🤖</span> ${canUseFreeBotTrial() ? 'Try vs Bot' : 'Play vs Bot'}</button>`
        : ''}
    </div>
    <button type="button" class="ip-change" id="landing-browse-btn">Browse all games</button>
  `;
  el.classList.remove('hidden');
  applyLockBadge($('landing-bot-btn'), botLocked);

  $('landing-invite-btn')?.addEventListener('click', () => {
    audio.pop();
    haptics(10);
    createRoomWithGame(g.id);
  });
  $('landing-bot-btn')?.addEventListener('click', () => {
    audio.pop();
    haptics(10);
    createBotRoomWithGame(g.id);
  });
  $('landing-browse-btn')?.addEventListener('click', () => {
    audio.click();
    el.classList.add('hidden');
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

  renderAvatarPicker();
  renderPreviewShelf();
  wireUI();
  initCloudAuth();
  syncSignInLocks();

  // Check invite link ?room=CODE
  const params = new URLSearchParams(window.location.search);
  const urlRoom = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (urlRoom) {
    setHomeMode('join');
    if ($('join-code')) $('join-code').value = urlRoom;
    syncOtpFromHidden();
    const savedToken = loadSession(urlRoom);
    if (savedToken) {
      socket.emit('room:join', { code: urlRoom, token: savedToken, uid: state.user?.uid || null, idToken: state.idToken || null }, (res) => {
        if (res?.ok) {
          state.token = res.token;
          state.room = res.state;
          state.roomCode = res.state.code;
          renderRoom(null);
        } else {
          clearSession(urlRoom);
          lookupRoomPreview(urlRoom, $('join-room-hint')).then((info) => {
            if (info?.exists) renderInvitePreview(info);
          });
        }
      });
    } else {
      const info = await lookupRoomPreview(urlRoom, $('join-room-hint'));
      if (info?.exists) renderInvitePreview(info);
    }
    return;
  }

  // Pre-select game when landing on /play/:gameId or /?game=<gameId>
  const initialGameId = String(window.__IDDARAM_INITIAL_GAME__ || params.get('game') || '').trim().toLowerCase();
  if (initialGameId && state.gamesById.has(initialGameId)) {
    const gameMeta = state.gamesById.get(initialGameId);
    renderLandingGamePreview(gameMeta);
    const matchingTile = document.querySelector(`#view-home .game-tile[data-game-id="${CSS.escape(initialGameId)}"]`);
    if (matchingTile) matchingTile.classList.add('is-highlighted');
  }
}

boot();
