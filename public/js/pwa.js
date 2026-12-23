/* Iddaram PWA Controller — Service Worker, Install Prompt & Render Cold-Start UX */

const COLD_START_DELAY_MS = 1600;
const HEALTH_RETRY_MS = 2500;
const MAX_HEALTH_ATTEMPTS = 16;

let deferredInstallPrompt = null;

function isStandalone() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return;
  }

  const register = () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => {});
      })
      .catch(() => {});
  };

  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}

function setupInstallPrompt() {
  const getInstallBtn = () => document.getElementById('pwa-install-btn');

  const hideInstallBtn = () => {
    const btn = getInstallBtn();
    if (!btn) return;
    btn.classList.add('hidden');
    btn.hidden = true;
  };

  const showInstallBtn = () => {
    if (isStandalone()) return;
    const btn = getInstallBtn();
    if (!btn) return;
    btn.classList.remove('hidden');
    btn.hidden = false;
  };

  if (isStandalone()) {
    hideInstallBtn();
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    showInstallBtn();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    hideInstallBtn();
  });

  document.addEventListener('click', async (event) => {
    const btn = event.target?.closest?.('#pwa-install-btn');
    if (!btn || !deferredInstallPrompt) return;

    const promptEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;

    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice?.outcome === 'accepted') {
        hideInstallBtn();
      }
    } catch (_) {
      hideInstallBtn();
    }
  });
}

function ensureColdStartStyles() {
  if (document.getElementById('pwa-cold-start-style')) return;
  const style = document.createElement('style');
  style.id = 'pwa-cold-start-style';
  style.textContent = `
    #cold-start-banner {
      position: fixed;
      left: 50%;
      top: 14px;
      transform: translateX(-50%);
      z-index: 960;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 9px 16px;
      border-radius: 999px;
      background: var(--surface, #FFFFFF);
      color: var(--ink, #231C18);
      border: 1.5px solid var(--border-strong, rgba(224, 90, 71, 0.32));
      box-shadow: 0 10px 28px rgba(30, 22, 18, 0.14);
      font-size: 0.86rem;
      font-weight: 600;
      line-height: 1.3;
      max-width: calc(100vw - 28px);
      text-align: center;
      opacity: 1;
      transition: opacity 0.28s ease, transform 0.28s ease;
      pointer-events: none;
    }
    #cold-start-banner.is-leaving {
      opacity: 0;
      transform: translate(-50%, -8px);
    }
  `;
  // Prepend so hub.css styles (if provided) take natural precedence.
  document.head.prepend(style);
}

function handleServerVersion(serverVersion) {
  const clientVersion = window.__IDDARAM_VERSION__;
  if (!serverVersion || !clientVersion || serverVersion === clientVersion) return;

  // Prevent reload loops if a proxy/CDN serves an older HTML briefly
  const guardKey = `iddaram_reloaded_${serverVersion}`;
  try {
    if (sessionStorage.getItem(guardKey)) return;
    sessionStorage.setItem(guardKey, '1');
  } catch (_) {}

  const performFreshReload = async () => {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) await reg.update().catch(() => {});
      }
    } catch (_) {}
    window.location.reload();
  };

  // If user is currently mid-game, show a non-disruptive tap-to-update banner; otherwise auto-refresh
  const inGameView = !document.getElementById('view-game')?.classList.contains('hidden');
  if (!inGameView) {
    performFreshReload();
    return;
  }

  let banner = document.getElementById('cold-start-banner');
  if (!banner) {
    performFreshReload();
    return;
  }
  ensureColdStartStyles();
  banner.textContent = '✨ New Iddaram update ready — tap here to refresh';
  banner.style.pointerEvents = 'auto';
  banner.style.cursor = 'pointer';
  banner.classList.remove('hidden', 'is-leaving');
  banner.hidden = false;
  banner.onclick = () => performFreshReload();
}

function setupColdStartBanner() {
  let banner = document.getElementById('cold-start-banner');
  let bannerShown = false;
  let settled = false;

  const revealBanner = () => {
    if (settled || bannerShown) return;
    banner = document.getElementById('cold-start-banner');
    if (!banner) return;

    ensureColdStartStyles();
    if (!banner.textContent.trim()) {
      banner.textContent = '☕ Waking up the game server… usually takes a few seconds';
    }
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    banner.classList.remove('hidden', 'is-leaving');
    banner.hidden = false;
    bannerShown = true;
  };

  const hideBanner = () => {
    settled = true;
    clearTimeout(showTimer);
    if (!bannerShown) return;
    const el = banner || document.getElementById('cold-start-banner');
    if (!el) return;

    el.classList.add('is-leaving');
    window.setTimeout(() => {
      el.classList.add('hidden');
      el.hidden = true;
      el.classList.remove('is-leaving');
    }, 280);
  };

  const showTimer = window.setTimeout(revealBanner, COLD_START_DELAY_MS);

  const pingHealth = async (attempt = 1) => {
    try {
      const res = await fetch('/api/health', {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        hideBanner();
        const data = await res.json().catch(() => null);
        if (data?.version) handleServerVersion(data.version);
        return;
      }
    } catch (_) {
      // Server may still be waking up on Render free tier.
    }

    if (attempt < MAX_HEALTH_ATTEMPTS) {
      window.setTimeout(() => pingHealth(attempt + 1), HEALTH_RETRY_MS);
    } else {
      hideBanner();
    }
  };

  pingHealth();

  // Also check for new deploys whenever the user returns to a backgrounded tab / PWA
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    fetch('/api/health', { method: 'GET', cache: 'no-store', headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.version) handleServerVersion(data.version);
      })
      .catch(() => {});
  });
}

function initPwa() {
  registerServiceWorker();
  setupInstallPrompt();
  setupColdStartBanner();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initPwa, { once: true });
} else {
  initPwa();
}
