/* Cup Pong 3D — Lazy-loaded Three.js Client Plugin */

const DEFAULT_TABLE = {
  halfW: 2.45,
  halfL: 5.4,
  cupHeight: 0.92,
  cupTopRadius: 0.43,
  cupBotRadius: 0.30,
  ballRadius: 0.165,
  launchPos: { x: 0, y: 1.55, z: 4.55 },
  gravity: -14.8,
  minVx: -5.2,
  maxVx: 5.2,
  minVy: 1.6,
  maxVy: 9.2,
  minVz: -13.5,
  maxVz: -3.8,
};

const HOLD_MS_SINK = 820;
const HOLD_MS_MISS = 420;
const BASE_CAM_POS = { x: 0, y: 4.55, z: 8.85 };
const BASE_CAM_LOOK = { x: 0, y: 0.42, z: -1.8 };

let THREE = null;
let rootEl = null;
let viewportEl = null;
let currentState = null;
let currentCtx = null;
let mountToken = 0;

let renderer = null;
let scene = null;
let camera = null;
let rafId = null;
let resizeObserver = null;
let tableTex = null;
let disposables = [];

let cupMeshes = new Map(); // cupId -> Group
let ballMesh = null;
let ballShadowMesh = null;
let arcDots = [];
let targetRing = null;
let particles = [];

let shotMode = 'arc'; // 'arc' | 'bounce'
let pendingLock = false;
let pendingShotId = null;
let lastAnimatedShotId = 0;
let queuedState = null;

let drag = null;
let replay = null;
let bannerTimer = null;
let activeRackSeat = 1;
let lastLoopTs = 0;
let lastSoundAt = 0;
let camCurrent = { ...BASE_CAM_POS };
let lookCurrent = { ...BASE_CAM_LOOK };

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getPlayer(players, seat) {
  const fallback = { seat, name: `Player ${seat + 1}`, avatar: seat === 0 ? '🦊' : '🐰' };
  if (Array.isArray(players)) {
    return players.find((p) => p && p.seat === seat) || players[seat] || fallback;
  }
  return fallback;
}

function playerToken(player, seat) {
  const av = (player?.avatar || '').trim();
  if (av) return escapeHtml(av);
  return escapeHtml((player?.name || `P${seat + 1}`).trim().charAt(0).toUpperCase() || String(seat + 1));
}

function getTable(state) {
  return { ...DEFAULT_TABLE, ...(state?.table || {}) };
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function readThemePalette() {
  const host = rootEl || document.documentElement;
  const styles = getComputedStyle(host);
  const val = (name, fallback) => (styles.getPropertyValue(name) || '').trim() || fallback;
  const dark = document.documentElement.getAttribute('data-mode') === 'dark';
  return {
    dark,
    p0: val('--p0', '#E05A47'),
    p1: val('--p1', '#2A7B76'),
    gold: val('--gold', '#D99B26'),
    bg: dark ? '#161A25' : '#EFE6D7',
    fog: dark ? '#161A25' : '#EFE6D7',
  };
}

function seatColor(theme, seat) {
  return seat === 0 ? theme.p0 : theme.p1;
}

function clearTimers() {
  if (bannerTimer) {
    clearTimeout(bannerTimer);
    bannerTimer = null;
  }
}

function canShootNow() {
  if (!currentState || !currentCtx || !renderer) return false;
  if (currentState.status !== 'playing') return false;
  if (currentState.turnSeat !== currentCtx.mySeat) return false;
  if (pendingLock || replay) return false;
  return true;
}

function showBanner(title, subtitle, cls = '') {
  const el = rootEl?.querySelector('.cp-banner');
  if (!el) return;
  el.className = `cp-banner is-visible${cls ? ` ${cls}` : ''}`;
  const t = el.querySelector('.cp-banner-title');
  const s = el.querySelector('.cp-banner-sub');
  if (t) t.textContent = title;
  if (s) s.textContent = subtitle;
}

function hideBanner() {
  rootEl?.querySelector('.cp-banner')?.classList.remove('is-visible');
}

function calloutInfo(state, ctx) {
  const mySeat = ctx?.mySeat ?? 0;
  const players = ctx?.players || [];
  const ls = state.lastShot;

  if (replay) {
    const shooter = getPlayer(players, ls?.seat ?? 0);
    return { cls: `cp-callout seat-${ls?.seat ?? 0}`, text: `🥤 ${shooter.name} shoots!` };
  }
  if (state.status === 'finished') {
    const w = getPlayer(players, state.winnerSeat);
    return {
      cls: 'cp-callout is-accent',
      text: state.winnerSeat === mySeat ? '🏆 Victory! You cleared every cup!' : `🏆 ${w.name} cleared the rack!`,
    };
  }
  if (state.turnSeat === mySeat) {
    if (ls?.keepTurn && ls.seat === mySeat) {
      return { cls: `cp-callout seat-${mySeat}`, text: '🔥 On fire! Shoot again — swipe up to throw!' };
    }
    return {
      cls: `cp-callout seat-${mySeat}`,
      text: shotMode === 'bounce'
        ? 'Bounce mode: swipe up to bank off the table!'
        : 'Swipe forward to aim your 3D arc & release!',
    };
  }
  const opp = getPlayer(players, state.turnSeat ?? (1 - mySeat));
  return { cls: `cp-callout seat-${state.turnSeat ?? (1 - mySeat)}`, text: `👀 Watching ${opp.name} shoot…` };
}

function buildShell(state, ctx) {
  const mySeat = ctx?.mySeat ?? 0;
  const oppSeat = 1 - mySeat;
  const players = ctx?.players || [];
  const me = getPlayer(players, mySeat);
  const opp = getPlayer(players, oppSeat);
  const total = state.settings?.cupCount || 6;
  const myCupsLeft = (state.racks?.[mySeat] || []).filter((c) => c.alive).length;
  const oppCupsLeft = (state.racks?.[oppSeat] || []).filter((c) => c.alive).length;
  const myScore = state.scores?.[mySeat] ?? 0;
  const oppScore = state.scores?.[oppSeat] ?? 0;
  const myTurn = state.status === 'playing' && state.turnSeat === mySeat && !replay;
  const oppTurn = state.status === 'playing' && state.turnSeat === oppSeat && !replay;

  const badge = replay
    ? { cls: 'cp-turn-badge is-replaying', text: 'In Flight…' }
    : state.status === 'finished'
      ? { cls: 'cp-turn-badge is-finished', text: state.winnerSeat === mySeat ? '🏆 You Won' : `🏆 ${escapeHtml(opp.name)}` }
      : myTurn
        ? { cls: `cp-turn-badge is-mine seat-${mySeat}`, text: 'Your Throw!' }
        : { cls: 'cp-turn-badge', text: `${escapeHtml(opp.name)}’s Turn` };

  const info = calloutInfo(state, ctx);
  const bounceEnabled = Boolean(state.settings?.bounceBonus);

  return `
    <div class="cp-root">
      <div class="cp-hud">
        <div class="cp-player-card seat-${mySeat}${myTurn ? ' is-active' : ''}${state.winnerSeat === mySeat ? ' is-winner' : ''}" data-card="me">
          <span class="cp-avatar seat-${mySeat}">${playerToken(me, mySeat)}</span>
          <div class="cp-pmeta">
            <span class="cp-pname">${escapeHtml(me.name)}</span>
            <span class="cp-psub" data-left="me">${myCupsLeft}/${total} cups</span>
          </div>
          <span class="cp-pscore" data-score="me">${myScore}</span>
        </div>

        <div class="cp-center-hud">
          <span class="${badge.cls}" data-turn-badge="1">${badge.text}</span>
          <span class="cp-3d-chip">Three.js 3D</span>
        </div>

        <div class="cp-player-card is-right seat-${oppSeat}${oppTurn ? ' is-active' : ''}${state.winnerSeat === oppSeat ? ' is-winner' : ''}" data-card="opp">
          <span class="cp-pscore" data-score="opp">${oppScore}</span>
          <div class="cp-pmeta">
            <span class="cp-pname">${escapeHtml(opp.name)}</span>
            <span class="cp-psub" data-left="opp">${oppCupsLeft}/${total} cups</span>
          </div>
          <span class="cp-avatar seat-${oppSeat}">${playerToken(opp, oppSeat)}</span>
        </div>
      </div>

      <div class="cp-stage-shell seat-${mySeat}${myTurn ? ' is-my-turn' : ''}" data-stage="1">
        <div class="cp-viewport" data-viewport="1" aria-label="3D Cup Pong table">
          <div class="cp-loading" data-loading="1">Loading 3D table…</div>
          <div class="cp-swipe-hint${myTurn ? '' : ' is-hidden'}" data-hint="1">↑ Swipe forward to throw</div>
          <div class="cp-power-meter" data-meter="1"><div class="cp-power-fill" data-fill="1"></div></div>
          <div class="cp-banner" aria-live="polite">
            <div class="cp-banner-title">SWISH!</div>
            <div class="cp-banner-sub"></div>
          </div>
        </div>
      </div>

      <div class="cp-controls">
        <button type="button" class="cp-arc-btn${shotMode === 'arc' ? ' is-active' : ''}" data-mode="arc">🌈 High Arc</button>
        <button type="button" class="cp-arc-btn${shotMode === 'bounce' ? ' is-active' : ''}" data-mode="bounce">⚡ Bounce Shot${bounceEnabled ? ' (×2)' : ''}</button>
      </div>

      <div class="${info.cls}" data-callout="1" role="status" aria-live="polite">
        ${escapeHtml(info.text)}
      </div>
    </div>
  `;
}

function patchHud(state, ctx) {
  if (!rootEl || !state) return;
  const mySeat = ctx?.mySeat ?? 0;
  const oppSeat = 1 - mySeat;
  const opp = getPlayer(ctx?.players || [], oppSeat);
  const total = state.settings?.cupCount || 6;
  const shown = replay && !replay.settled && replay.prevState ? replay.prevState : state;

  const myCupsLeft = (shown.racks?.[mySeat] || []).filter((c) => c.alive).length;
  const oppCupsLeft = (shown.racks?.[oppSeat] || []).filter((c) => c.alive).length;
  const myScore = shown.scores?.[mySeat] ?? 0;
  const oppScore = shown.scores?.[oppSeat] ?? 0;

  const myTurn = state.status === 'playing' && state.turnSeat === mySeat && !replay;
  const oppTurn = state.status === 'playing' && state.turnSeat === oppSeat && !replay;

  const meCard = rootEl.querySelector('[data-card="me"]');
  const oppCard = rootEl.querySelector('[data-card="opp"]');
  if (meCard) {
    meCard.classList.toggle('is-active', myTurn);
    meCard.classList.toggle('is-winner', !replay && state.winnerSeat === mySeat);
  }
  if (oppCard) {
    oppCard.classList.toggle('is-active', oppTurn);
    oppCard.classList.toggle('is-winner', !replay && state.winnerSeat === oppSeat);
  }

  const setTxt = (sel, txt) => {
    const el = rootEl?.querySelector(sel);
    if (el) el.textContent = txt;
  };
  setTxt('[data-score="me"]', String(myScore));
  setTxt('[data-score="opp"]', String(oppScore));
  setTxt('[data-left="me"]', `${myCupsLeft}/${total} cups`);
  setTxt('[data-left="opp"]', `${oppCupsLeft}/${total} cups`);

  const badgeEl = rootEl.querySelector('[data-turn-badge]');
  if (badgeEl) {
    if (replay) {
      badgeEl.className = 'cp-turn-badge is-replaying';
      badgeEl.textContent = 'In Flight…';
    } else if (state.status === 'finished') {
      badgeEl.className = 'cp-turn-badge is-finished';
      badgeEl.textContent = state.winnerSeat === mySeat ? '🏆 You Won' : `🏆 ${opp.name}`;
    } else if (myTurn) {
      badgeEl.className = `cp-turn-badge is-mine seat-${mySeat}`;
      badgeEl.textContent = 'Your Throw!';
    } else {
      badgeEl.className = 'cp-turn-badge';
      badgeEl.textContent = `${opp.name}’s Turn`;
    }
  }

  rootEl.querySelector('[data-stage]')?.classList.toggle('is-my-turn', myTurn);
  rootEl.querySelector('[data-hint]')?.classList.toggle('is-hidden', !myTurn || Boolean(drag));
  if (viewportEl) {
    viewportEl.classList.toggle('is-aimable', canShootNow());
    viewportEl.classList.toggle('is-dragging', Boolean(drag));
  }

  rootEl.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.mode === shotMode);
  });

  const calloutEl = rootEl.querySelector('[data-callout]');
  if (calloutEl) {
    const info = calloutInfo(state, ctx);
    calloutEl.className = info.cls;
    calloutEl.textContent = info.text;
  }
}

function track(obj) {
  disposables.push(obj);
  return obj;
}

function createWoodTexture(dark) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = dark ? '#3C2B20' : '#D9AE79';
  g.fillRect(0, 0, 512, 512);

  // Subtle wood planks
  for (let i = 0; i < 8; i += 1) {
    g.fillStyle = i % 2 === 0
      ? (dark ? 'rgba(255,220,175,0.04)' : 'rgba(120,68,26,0.06)')
      : (dark ? 'rgba(0,0,0,0.08)' : 'rgba(255,244,225,0.08)');
    g.fillRect(i * 64, 0, 64, 512);
    g.fillStyle = dark ? 'rgba(0,0,0,0.22)' : 'rgba(92,50,20,0.12)';
    g.fillRect(i * 64, 0, 2, 512);
  }
  // Center stripe
  g.fillStyle = dark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.55)';
  g.fillRect(0, 250, 512, 12);
  // Decorative side lines
  g.fillStyle = dark ? 'rgba(217,155,38,0.22)' : 'rgba(255,255,255,0.38)';
  g.fillRect(18, 0, 8, 512);
  g.fillRect(486, 0, 8, 512);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCupMesh(colorHex, table) {
  const group = new THREE.Group();

  // Outer party cup cone
  const bodyGeo = track(new THREE.CylinderGeometry(table.cupTopRadius, table.cupBotRadius, table.cupHeight, 28, 1, false));
  const bodyMat = track(new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.28,
    metalness: 0.08,
  }));
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.y = table.cupHeight / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Subtle ribbed bands like iconic party cups
  const bandGeo = track(new THREE.TorusGeometry(table.cupTopRadius * 0.87, 0.015, 8, 28));
  const bandMat = track(new THREE.MeshStandardMaterial({
    color: '#FFFFFF',
    roughness: 0.35,
    transparent: true,
    opacity: 0.35,
  }));
  const band = new THREE.Mesh(bandGeo, bandMat);
  band.rotation.x = Math.PI / 2;
  band.position.y = table.cupHeight * 0.62;
  group.add(band);

  // Glossy white rim lip
  const rimGeo = track(new THREE.TorusGeometry(table.cupTopRadius, 0.032, 10, 28));
  const rimMat = track(new THREE.MeshStandardMaterial({ color: '#FFFDF8', roughness: 0.22 }));
  const rim = new THREE.Mesh(rimGeo, rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = table.cupHeight;
  group.add(rim);

  // Dark inner well + glowing golden drink ring
  const innerGeo = track(new THREE.CircleGeometry(table.cupTopRadius - 0.025, 24));
  const innerMat = track(new THREE.MeshBasicMaterial({ color: '#2B1B12' }));
  const inner = new THREE.Mesh(innerGeo, innerMat);
  inner.rotation.x = -Math.PI / 2;
  inner.position.y = table.cupHeight - 0.025;
  group.add(inner);

  const liquidGeo = track(new THREE.CircleGeometry(table.cupTopRadius - 0.09, 20));
  const liquidMat = track(new THREE.MeshBasicMaterial({ color: '#F5C453', transparent: true, opacity: 0.55 }));
  const liquid = new THREE.Mesh(liquidGeo, liquidMat);
  liquid.rotation.x = -Math.PI / 2;
  liquid.position.y = table.cupHeight - 0.018;
  group.add(liquid);

  return group;
}

function rebuildCupRack(state, targetSeat) {
  if (!scene || !THREE) return;
  for (const g of cupMeshes.values()) {
    scene.remove(g);
  }
  cupMeshes.clear();

  const table = getTable(state);
  const theme = readThemePalette();
  const colorHex = seatColor(theme, targetSeat);
  activeRackSeat = targetSeat;

  const rack = state.racks?.[targetSeat] || [];
  for (const cup of rack) {
    if (!cup.alive) continue;
    const mesh = createCupMesh(colorHex, table);
    mesh.position.set(cup.x, 0, cup.z);
    scene.add(mesh);
    cupMeshes.set(cup.id, mesh);
  }
}

function buildScene(state) {
  if (!viewportEl || !THREE) return false;
  disposeThree();

  const theme = readThemePalette();
  const table = getTable(state);

  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (_) {
    return false;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
  viewportEl.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(theme.bg);
  scene.fog = new THREE.Fog(theme.fog, 14, 30);

  camera = new THREE.PerspectiveCamera(42, 3 / 4, 0.2, 50);
  camera.position.set(BASE_CAM_POS.x, BASE_CAM_POS.y, BASE_CAM_POS.z);
  camera.lookAt(BASE_CAM_LOOK.x, BASE_CAM_LOOK.y, BASE_CAM_LOOK.z);

  // Cozy studio 3-point lighting
  const hemi = new THREE.HemisphereLight(theme.dark ? '#9BB5FF' : '#FFFBF0', theme.dark ? '#231C18' : '#C8B094', theme.dark ? 0.9 : 1.15);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(theme.dark ? '#FFE3BC' : '#FFFFFF', theme.dark ? 1.55 : 1.45);
  key.position.set(4.5, 9.5, 6);
  key.castShadow = true;
  key.shadow.mapSize.width = 1024;
  key.shadow.mapSize.height = 1024;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 26;
  const d = 7;
  key.shadow.camera.left = -d;
  key.shadow.camera.right = d;
  key.shadow.camera.top = d;
  key.shadow.camera.bottom = -d;
  key.shadow.bias = -0.0005;
  scene.add(key);

  const rimLight = new THREE.DirectionalLight(theme.dark ? '#7BE3DF' : '#FFD9A8', theme.dark ? 0.65 : 0.45);
  rimLight.position.set(-5, 4, -7);
  scene.add(rimLight);

  // Floor backdrop
  const floorGeo = track(new THREE.PlaneGeometry(46, 46));
  const floorMat = track(new THREE.MeshStandardMaterial({
    color: theme.dark ? '#11141E' : '#E5D9C6',
    roughness: 0.95,
  }));
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -3.2;
  floor.receiveShadow = true;
  scene.add(floor);

  // Wooden Pong Table
  tableTex = createWoodTexture(theme.dark);
  const topGeo = track(new THREE.BoxGeometry(table.halfW * 2, 0.34, table.halfL * 2));
  const topMat = track(new THREE.MeshStandardMaterial({
    map: tableTex,
    roughness: 0.46,
    metalness: 0.05,
  }));
  const top = new THREE.Mesh(topGeo, topMat);
  top.position.y = -0.17;
  top.receiveShadow = true;
  top.castShadow = true;
  scene.add(top);

  // Dark walnut trim frame
  const trimMat = track(new THREE.MeshStandardMaterial({
    color: theme.dark ? '#1F1814' : '#56331F',
    roughness: 0.62,
  }));
  const trimSideGeo = track(new THREE.BoxGeometry(0.18, 0.46, table.halfL * 2 + 0.32));
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(trimSideGeo, trimMat);
    rail.position.set(side * (table.halfW + 0.09), -0.18, 0);
    rail.castShadow = true;
    scene.add(rail);
  }
  const trimEndGeo = track(new THREE.BoxGeometry(table.halfW * 2 + 0.36, 0.46, 0.18));
  for (const end of [-1, 1]) {
    const cap = new THREE.Mesh(trimEndGeo, trimMat);
    cap.position.set(0, -0.18, end * (table.halfL + 0.09));
    scene.add(cap);
  }

  // Table legs
  const legGeo = track(new THREE.BoxGeometry(0.28, 3.0, 0.28));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, trimMat);
      leg.position.set(sx * (table.halfW - 0.32), -1.7, sz * (table.halfL - 0.45));
      scene.add(leg);
    }
  }

  // Ping-pong ball + contact shadow
  const ballGeo = track(new THREE.SphereGeometry(table.ballRadius, 22, 22));
  const ballMat = track(new THREE.MeshStandardMaterial({
    color: '#FFFDF7',
    roughness: 0.2,
    metalness: 0.04,
  }));
  ballMesh = new THREE.Mesh(ballGeo, ballMat);
  ballMesh.castShadow = true;
  ballMesh.position.set(table.launchPos.x, table.launchPos.y, table.launchPos.z);
  scene.add(ballMesh);

  const shadowGeo = track(new THREE.CircleGeometry(table.ballRadius * 1.15, 20));
  const shadowMat = track(new THREE.MeshBasicMaterial({
    color: '#000000',
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  }));
  ballShadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  ballShadowMesh.rotation.x = -Math.PI / 2;
  ballShadowMesh.position.set(table.launchPos.x, 0.015, table.launchPos.z);
  scene.add(ballShadowMesh);

  // Trajectory preview dots (hidden until dragging)
  arcDots = [];
  const dotGeo = track(new THREE.SphereGeometry(0.068, 10, 10));
  for (let i = 0; i < 18; i += 1) {
    const dotMat = track(new THREE.MeshBasicMaterial({
      color: theme.gold,
      transparent: true,
      opacity: Math.max(0.18, 0.92 - i * 0.04),
    }));
    const dot = new THREE.Mesh(dotGeo, dotMat);
    dot.visible = false;
    scene.add(dot);
    arcDots.push(dot);
  }

  // Landing target ring
  const ringGeo = track(new THREE.RingGeometry(0.24, 0.34, 24));
  const ringMat = track(new THREE.MeshBasicMaterial({
    color: theme.gold,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.78,
  }));
  targetRing = new THREE.Mesh(ringGeo, ringMat);
  targetRing.rotation.x = -Math.PI / 2;
  targetRing.visible = false;
  scene.add(targetRing);

  const mySeat = currentCtx?.mySeat ?? 0;
  const shownTargetSeat = state.status === 'playing' && state.turnSeat !== null ? 1 - state.turnSeat : 1 - mySeat;
  rebuildCupRack(state, shownTargetSeat);
  resizeViewport();
  return true;
}

function onContextLost(ev) {
  ev.preventDefault();
  showFallback('3D view paused — tap outside or refresh to restore WebGL.');
}

function showFallback(msg) {
  if (!viewportEl) return;
  const existing = viewportEl.querySelector('.cp-fallback');
  if (existing) {
    existing.textContent = msg;
    return;
  }
  const el = document.createElement('div');
  el.className = 'cp-fallback';
  el.textContent = msg;
  viewportEl.appendChild(el);
}

function spawnSplash(x, y, z, colorHex, count = 14) {
  if (!scene || !THREE) return;
  const geo = track(new THREE.SphereGeometry(0.055, 8, 8));
  for (let i = 0; i < count; i += 1) {
    const mat = track(new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 1 }));
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
    const spd = 1.2 + Math.random() * 2.2;
    scene.add(m);
    particles.push({
      mesh: m,
      vx: Math.cos(ang) * spd,
      vy: 2.2 + Math.random() * 2.4,
      vz: Math.sin(ang) * spd,
      life: 1,
    });
  }
}

function resizeViewport() {
  if (!renderer || !camera || !viewportEl) return;
  const rect = viewportEl.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  renderer.setSize(rect.width, rect.height, false);
  camera.aspect = rect.width / rect.height;
  camera.updateProjectionMatrix();
}

function computeThrowVelocity(dxPx, dyPx, rect, table) {
  // Drag/swipe UP (negative dyPx) throws forward toward -Z!
  const pullUp = Math.max(0, -dyPx);
  const normPull = clamp(pullUp / Math.max(120, rect.height * 0.52), 0, 1);
  if (normPull < 0.14) return null;

  const sideNorm = clamp(dxPx / Math.max(100, rect.width * 0.42), -1, 1);
  const vx = clamp(sideNorm * 3.15, table.minVx, table.maxVx);

  if (shotMode === 'bounce') {
    const vz = clamp(-5.2 - normPull * 5.8, table.minVz, table.maxVz);
    const vy = clamp(1.9 + normPull * 2.2, table.minVy, table.maxVy);
    return { vx, vy, vz, power: normPull };
  }

  // Smooth high arc aimed naturally onto the cup rack zone
  const vz = clamp(-5.6 - normPull * 5.2, table.minVz, table.maxVz);
  const vy = clamp(4.1 + normPull * 3.0, table.minVy, table.maxVy);
  return { vx, vy, vz, power: normPull };
}

function updateArcPreview(vel, table) {
  if (!vel || !arcDots.length) {
    for (const d of arcDots) d.visible = false;
    if (targetRing) targetRing.visible = false;
    return;
  }

  let landing = null;
  let px = table.launchPos.x;
  let py = table.launchPos.y;
  let pz = table.launchPos.z;
  let pvy = vel.vy;

  for (let i = 0; i < arcDots.length; i += 1) {
    const t = (i + 1) * 0.048;
    let x = table.launchPos.x + vel.vx * t;
    let z = table.launchPos.z + vel.vz * t;
    let y = table.launchPos.y + vel.vy * t + 0.5 * table.gravity * t * t;

    // Simple preview bounce on the table plane
    if (y < table.ballRadius && shotMode === 'bounce') {
      const a = 0.5 * table.gravity;
      const b = vel.vy;
      const c = table.launchPos.y - table.ballRadius;
      const tHit = (-b - Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a);
      const dtAfter = t - tHit;
      const vyAtHit = -(vel.vy + table.gravity * tHit) * 0.78;
      y = Math.max(table.ballRadius, table.ballRadius + vyAtHit * dtAfter + 0.5 * table.gravity * dtAfter * dtAfter);
      if (!landing) landing = { x: table.launchPos.x + vel.vx * tHit, z: table.launchPos.z + vel.vz * tHit };
    }

    if (y < table.cupHeight && !landing && z < -0.5) {
      landing = { x, z };
    }

    arcDots[i].position.set(x, Math.max(0.08, y), z);
    arcDots[i].visible = z > -table.halfL - 0.6 && y > -0.2;
    px = x; py = y; pz = z; pvy = vel.vy + table.gravity * t;
  }

  if (targetRing) {
    if (landing && Math.abs(landing.x) < table.halfW + 0.4 && Math.abs(landing.z) < table.halfL + 0.4) {
      targetRing.position.set(landing.x, shotMode === 'bounce' ? 0.03 : table.cupHeight + 0.04, landing.z);
      targetRing.visible = true;
    } else {
      targetRing.visible = false;
    }
  }
}

function playImpact(imp, shot, ctx) {
  const theme = readThemePalette();
  const now = performance.now();
  const canSfx = now - lastSoundAt >= 55;

  if (imp.kind === 'sink') {
    spawnSplash(imp.x, imp.y + 0.05, imp.z, theme.gold, 22);
    spawnSplash(imp.x, imp.y + 0.05, imp.z, '#FFFFFF', 10);
    const cupGroup = cupMeshes.get(imp.cupId);
    if (cupGroup) cupGroup.scale.set(1.12, 0.88, 1.12);
    if (canSfx) {
      lastSoundAt = now;
      ctx?.audio?.score?.();
      ctx?.haptics?.([20, 26, 30]);
    }
  } else if (imp.kind === 'rim') {
    spawnSplash(imp.x, imp.y, imp.z, '#FFFFFF', 6);
    if (canSfx) {
      lastSoundAt = now;
      ctx?.audio?.hit?.();
      ctx?.haptics?.(12);
    }
  } else if (imp.kind === 'table') {
    spawnSplash(imp.x, 0.06, imp.z, '#F5E4C8', 5);
    if (canSfx) {
      lastSoundAt = now;
      ctx?.audio?.pop?.();
    }
  }
}

function startReplay(state, prevState, ctx) {
  clearTimers();
  hideBanner();
  const shot = state?.lastShot;
  const frames = Array.isArray(shot?.frames) ? shot.frames : [];
  if (!shot || frames.length < 2) {
    replay = null;
    rebuildCupRack(state, 1 - (state.turnSeat ?? (ctx?.mySeat ?? 0)));
    patchHud(state, ctx);
    return;
  }

  drag = null;
  updateArcPreview(null, getTable(state));
  const meter = rootEl?.querySelector('[data-meter]');
  if (meter) meter.classList.remove('is-visible');

  // Show the rack that was actually thrown at!
  if (prevState) {
    rebuildCupRack(prevState, shot.targetSeat);
  } else {
    rebuildCupRack(state, shot.targetSeat);
  }

  const durationMs = Math.max(700, Math.min(2000, frames.length * 28));
  replay = {
    shot,
    shotState: state,
    prevState: prevState || state,
    frames,
    impacts: Array.isArray(shot.impacts) ? shot.impacts : [],
    nextImpactIdx: 0,
    startTs: performance.now(),
    durationMs,
    settled: false,
    holding: false,
  };

  patchHud(state, ctx);
}

function drainQueue() {
  if (!queuedState || !currentCtx || !rootEl) return;
  const { state, prevState } = queuedState;
  queuedState = null;
  if (state.lastShot?.id && state.lastShot.id !== lastAnimatedShotId) {
    lastAnimatedShotId = state.lastShot.id;
    startReplay(state, prevState, currentCtx);
    return;
  }
  patchHud(currentState || state, currentCtx);
}

function finishReplay() {
  if (!replay) return;
  const shot = replay.shot;
  const shotState = replay.shotState;
  replay.settled = true;

  if (!replay.holding) {
    replay.holding = true;
    const shooter = getPlayer(currentCtx?.players || [], shot.seat);
    const hit = shot.sunkCupIds?.length > 0;

    if (hit) {
      for (const id of shot.sunkCupIds) {
        const g = cupMeshes.get(id);
        if (g) { scene?.remove(g); cupMeshes.delete(id); }
      }
      const title = shot.bounceBonusTriggered
        ? 'BOUNCE ×2!'
        : shot.rimHits > 0
          ? 'RIM & IN!'
          : 'SWISH!';
      showBanner(title, shotState.status === 'finished' ? 'Rack cleared!' : `${shooter.name} shoots again!`);
      currentCtx?.confetti?.(shot.bounceBonusTriggered ? 85 : 50);
    } else {
      showBanner(shot.rimHits > 0 ? 'OFF THE RIM!' : 'MISS', `Next: ${getPlayer(currentCtx?.players || [], shotState.turnSeat ?? 1 - shot.seat).name}`, 'is-miss');
    }

    patchHud(currentState || shotState, currentCtx);
    bannerTimer = setTimeout(() => {
      bannerTimer = null;
      replay = null;
      hideBanner();
      const nextState = currentState || shotState;
      const nextTarget = nextState.status === 'playing' && nextState.turnSeat !== null
        ? 1 - nextState.turnSeat
        : 1 - (currentCtx?.mySeat ?? 0);
      rebuildCupRack(nextState, nextTarget);
      if (queuedState) {
        drainQueue();
      } else {
        patchHud(nextState, currentCtx);
        if (nextState.status === 'finished') {
          currentCtx?.onReplayFinished?.();
        }
      }
    }, hit ? HOLD_MS_SINK : HOLD_MS_MISS);
  }
}

function animate(now) {
  if (!renderer || !scene || !camera || !currentState) return;
  const dt = lastLoopTs ? Math.min(0.05, (now - lastLoopTs) / 1000) : 0.016;
  lastLoopTs = now;
  const table = getTable(currentState);

  let desiredCam = { ...BASE_CAM_POS };
  let desiredLook = { ...BASE_CAM_LOOK };

  if (replay && !replay.holding) {
    const frac = Math.max(0, Math.min(1, (now - replay.startTs) / replay.durationMs));
    const totalSegs = Math.max(1, replay.frames.length - 1);
    const pos = frac * totalSegs;
    const i = Math.max(0, Math.min(replay.frames.length - 1, Math.floor(pos)));
    const j = Math.max(0, Math.min(replay.frames.length - 1, i + 1));
    const t = Math.max(0, Math.min(1, pos - i));
    const a = replay.frames[i];
    const b = replay.frames[j] || a;
    const bx = a[0] + (b[0] - a[0]) * t;
    const by = a[1] + (b[1] - a[1]) * t;
    const bz = a[2] + (b[2] - a[2]) * t;

    if (ballMesh) {
      ballMesh.visible = true;
      ballMesh.position.set(bx, by, bz);
    }
    if (ballShadowMesh) {
      ballShadowMesh.visible = by >= -0.1 && Math.abs(bx) <= table.halfW + 0.5 && Math.abs(bz) <= table.halfL + 0.5;
      ballShadowMesh.position.set(bx, 0.015, bz);
      const s = clamp(1.15 - by * 0.16, 0.4, 1.15);
      ballShadowMesh.scale.set(s, s, s);
    }

    // Gentle follow cam toward the cup zone during throw!
    desiredCam = { x: bx * 0.25, y: 4.35 - frac * 0.75, z: 7.4 - frac * 3.1 };
    desiredLook = { x: bx * 0.35, y: Math.max(0.55, by * 0.5), z: Math.min(-1.8, bz - 1.0) };

    while (
      replay &&
      replay.nextImpactIdx < replay.impacts.length &&
      replay.impacts[replay.nextImpactIdx].frame <= pos + 0.1
    ) {
      const imp = replay.impacts[replay.nextImpactIdx];
      replay.nextImpactIdx += 1;
      playImpact(imp, replay.shot, currentCtx);
    }

    if (frac >= 1) finishReplay();
  } else if (ballMesh) {
    // Gently bob ball at shooter hand while waiting for turn
    const canShowBall = !replay && currentState.status === 'playing';
    ballMesh.visible = canShowBall;
    const bob = Math.sin(now * 0.004) * 0.06;
    ballMesh.position.set(table.launchPos.x, table.launchPos.y + bob, table.launchPos.z);
    if (ballShadowMesh) {
      ballShadowMesh.visible = canShowBall;
      ballShadowMesh.position.set(table.launchPos.x, 0.015, table.launchPos.z);
      ballShadowMesh.scale.set(0.7, 0.7, 0.7);
    }
  }

  // Smooth camera lerp
  const camLerp = Math.min(1, dt * 5.2);
  camCurrent.x += (desiredCam.x - camCurrent.x) * camLerp;
  camCurrent.y += (desiredCam.y - camCurrent.y) * camLerp;
  camCurrent.z += (desiredCam.z - camCurrent.z) * camLerp;
  lookCurrent.x += (desiredLook.x - lookCurrent.x) * camLerp;
  lookCurrent.y += (desiredLook.y - lookCurrent.y) * camLerp;
  lookCurrent.z += (desiredLook.z - lookCurrent.z) * camLerp;
  camera.position.set(camCurrent.x, camCurrent.y, camCurrent.z);
  camera.lookAt(lookCurrent.x, lookCurrent.y, lookCurrent.z);

  // Relax cup bounce scale
  for (const g of cupMeshes.values()) {
    g.scale.x += (1 - g.scale.x) * Math.min(1, dt * 9);
    g.scale.y += (1 - g.scale.y) * Math.min(1, dt * 9);
    g.scale.z += (1 - g.scale.z) * Math.min(1, dt * 9);
  }

  // Splash particles
  for (let i = particles.length - 1; i >= 0; i -= 1) {
    const p = particles[i];
    p.vy += -11 * dt;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y += p.vy * dt;
    p.mesh.position.z += p.vz * dt;
    p.life -= dt * 1.45;
    p.mesh.material.opacity = Math.max(0, p.life);
    if (p.life <= 0) {
      scene.remove(p.mesh);
      particles.splice(i, 1);
    }
  }

  renderer.render(scene, camera);
  rafId = requestAnimationFrame(animate);
}

function onPointerDown(e) {
  if (!canShootNow() || !viewportEl) return;
  if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
  e.preventDefault();
  try { viewportEl.setPointerCapture(e.pointerId); } catch (_) {}
  drag = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, curX: e.clientX, curY: e.clientY };
  viewportEl.classList.add('is-dragging');
  rootEl?.querySelector('[data-hint]')?.classList.add('is-hidden');
}

function onPointerMove(e) {
  if (!drag || e.pointerId !== drag.pointerId || !viewportEl || !currentState) return;
  e.preventDefault();
  drag.curX = e.clientX;
  drag.curY = e.clientY;
  const rect = viewportEl.getBoundingClientRect();
  const table = getTable(currentState);
  const vel = computeThrowVelocity(drag.curX - drag.startX, drag.curY - drag.startY, rect, table);
  updateArcPreview(vel, table);

  const meter = rootEl?.querySelector('[data-meter]');
  const fill = rootEl?.querySelector('[data-fill]');
  if (meter && fill) {
    meter.classList.toggle('is-visible', Boolean(vel));
    fill.style.height = `${vel ? Math.round(vel.power * 100) : 0}%`;
  }
}

function releaseDrag(e, cancelled = false) {
  if (!drag || (e && e.pointerId !== drag.pointerId)) return;
  const finished = drag;
  drag = null;
  if (viewportEl) {
    viewportEl.classList.remove('is-dragging');
    try {
      if (e && viewportEl.hasPointerCapture?.(e.pointerId)) viewportEl.releasePointerCapture(e.pointerId);
    } catch (_) {}
  }
  rootEl?.querySelector('[data-meter]')?.classList.remove('is-visible');
  if (currentState) updateArcPreview(null, getTable(currentState));
  if (cancelled || !canShootNow() || !viewportEl || !currentState || !currentCtx) {
    if (currentState && currentCtx) patchHud(currentState, currentCtx);
    return;
  }

  const rect = viewportEl.getBoundingClientRect();
  const table = getTable(currentState);
  const vel = computeThrowVelocity(finished.curX - finished.startX, finished.curY - finished.startY, rect, table);
  if (!vel) {
    patchHud(currentState, currentCtx);
    return;
  }

  pendingLock = true;
  pendingShotId = currentState.lastShot?.id || 0;
  viewportEl.classList.remove('is-aimable');
  currentCtx.audio?.click?.();
  currentCtx.haptics?.(12);

  Promise.resolve(
    currentCtx.sendAction('throw', {
      vx: Math.round(vel.vx * 1000) / 1000,
      vy: Math.round(vel.vy * 1000) / 1000,
      vz: Math.round(vel.vz * 1000) / 1000,
    })
  ).then((res) => {
    if (!res?.ok) { pendingLock = false; pendingShotId = null; }
  }).catch(() => {
    pendingLock = false;
    pendingShotId = null;
  }).finally(() => {
    if (pendingShotId !== null && (currentState?.lastShot?.id || 0) > pendingShotId) {
      pendingLock = false;
      pendingShotId = null;
    }
    if (rootEl && currentState && currentCtx) patchHud(currentState, currentCtx);
  });
}

function onPointerUp(e) { releaseDrag(e, false); }
function onPointerCancel(e) { releaseDrag(e, true); }

function onControlsClick(e) {
  const btn = e.target.closest?.('[data-mode]');
  if (!btn) return;
  const next = btn.dataset.mode === 'bounce' ? 'bounce' : 'arc';
  shotMode = next;
  if (currentState && currentCtx) patchHud(currentState, currentCtx);
}

function disposeThree() {
  if (rafId && typeof cancelAnimationFrame !== 'undefined') {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  for (const p of particles) {
    scene?.remove(p.mesh);
  }
  particles = [];
  cupMeshes.clear();
  arcDots = [];
  targetRing = null;
  ballMesh = null;
  ballShadowMesh = null;

  for (const obj of disposables) {
    try { obj.dispose?.(); } catch (_) {}
  }
  disposables = [];

  if (tableTex) {
    try { tableTex.dispose?.(); } catch (_) {}
    tableTex = null;
  }
  if (renderer) {
    try {
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost, false);
      renderer.domElement.remove();
      renderer.dispose();
    } catch (_) {}
    renderer = null;
  }
  scene = null;
  camera = null;
}

function attachListeners() {
  if (viewportEl) {
    viewportEl.addEventListener('pointerdown', onPointerDown);
    viewportEl.addEventListener('pointermove', onPointerMove);
    viewportEl.addEventListener('pointerup', onPointerUp);
    viewportEl.addEventListener('pointercancel', onPointerCancel);
    viewportEl.addEventListener('lostpointercapture', onPointerCancel);
  }
  rootEl?.addEventListener('click', onControlsClick);
}

function detachListeners() {
  if (viewportEl) {
    viewportEl.removeEventListener('pointerdown', onPointerDown);
    viewportEl.removeEventListener('pointermove', onPointerMove);
    viewportEl.removeEventListener('pointerup', onPointerUp);
    viewportEl.removeEventListener('pointercancel', onPointerCancel);
    viewportEl.removeEventListener('lostpointercapture', onPointerCancel);
  }
  rootEl?.removeEventListener('click', onControlsClick);
}

export default {
  mount(container, ctx, state) {
    this.unmount();
    const myToken = ++mountToken;
    rootEl = container;
    currentCtx = ctx;
    currentState = state;
    lastAnimatedShotId = state?.lastShot?.id || 0;
    camCurrent = { ...BASE_CAM_POS };
    lookCurrent = { ...BASE_CAM_LOOK };

    rootEl.innerHTML = buildShell(state, ctx);
    viewportEl = rootEl.querySelector('[data-viewport]');
    attachListeners();

    if (typeof window === 'undefined' || typeof document === 'undefined' || !viewportEl) {
      return;
    }

    // Lazy-load shared Three.js bundle so 2D games never download it
    const ver = window.__IDDARAM_VERSION__ ? `?v=${encodeURIComponent(window.__IDDARAM_VERSION__)}` : '';
    import(`../../js/three-bundle.js${ver}`)
      .then((mod) => {
        if (myToken !== mountToken || !rootEl || !viewportEl) return;
        THREE = mod;
        const loader = viewportEl.querySelector('[data-loading]');
        if (loader) loader.remove();
        const ok = buildScene(currentState);
        if (!ok) {
          showFallback('WebGL 3D is unavailable on this browser.');
          return;
        }
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => resizeViewport());
          resizeObserver.observe(viewportEl);
        }
        patchHud(currentState, currentCtx);
        rafId = requestAnimationFrame(animate);
      })
      .catch((err) => {
        if (myToken !== mountToken) return;
        console.error('[cuppong] Failed to load Three.js bundle:', err);
        const loader = viewportEl?.querySelector('[data-loading]');
        if (loader) loader.remove();
        showFallback('Could not load 3D graphics. Check your connection and retry.');
      });
  },

  update(state, _event, ctx) {
    if (!state || !rootEl) return;
    const prevState = currentState;
    const prevShotId = prevState?.lastShot?.id || 0;
    currentState = state;
    currentCtx = ctx;

    if (pendingShotId !== null && (state.lastShot?.id || 0) > pendingShotId) {
      pendingLock = false;
      pendingShotId = null;
    }

    if (!state.lastShot && prevShotId > 0) {
      clearTimers();
      hideBanner();
      replay = null;
      queuedState = null;
      drag = null;
      pendingLock = false;
      pendingShotId = null;
      lastAnimatedShotId = 0;
      rebuildCupRack(state, state.turnSeat !== null ? 1 - state.turnSeat : 1 - (ctx?.mySeat ?? 0));
      patchHud(state, ctx);
      return;
    }

    const incomingShotId = state.lastShot?.id || 0;
    if (incomingShotId > 0 && incomingShotId !== lastAnimatedShotId) {
      if (replay) {
        queuedState = { state, prevState };
      } else {
        lastAnimatedShotId = incomingShotId;
        startReplay(state, prevState, ctx);
      }
    } else if (!replay) {
      const targetSeat = state.status === 'playing' && state.turnSeat !== null
        ? 1 - state.turnSeat
        : 1 - (ctx?.mySeat ?? 0);
      if (scene && targetSeat !== activeRackSeat) {
        rebuildCupRack(state, targetSeat);
      }
      patchHud(state, ctx);
    }
  },

  unmount() {
    mountToken += 1;
    clearTimers();
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    detachListeners();
    disposeThree();
    rootEl = null;
    viewportEl = null;
    currentState = null;
    currentCtx = null;
    pendingLock = false;
    pendingShotId = null;
    queuedState = null;
    replay = null;
    drag = null;
    lastLoopTs = 0;
    lastAnimatedShotId = 0;
  },
};
