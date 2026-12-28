/* Iddaram — privacy-friendly first-party funnel & error telemetry.
 * Sends minimal allowlisted events to POST /api/telemetry with zero PII,
 * no third-party trackers, and no query strings, room codes, or auth tokens.
 */

const ENDPOINT = '/api/telemetry';
const MAX_STRING_LEN = 120;
const MAX_META_KEYS = 10;
const MAX_PAYLOAD_BYTES = 4096;
const MAX_ERROR_REPORTS = 10;

const ALLOWED_EVENTS = new Set([
  'page_view',
  'room_created',
  'invite_shared',
  'partner_joined',
  'game_started',
  'game_finished',
  'rematch_requested',
  'signin_completed',
  'client_error',
  'unhandled_rejection',
]);

const ALLOWED_META_KEYS = new Set([
  'path',
  'standalone',
  'game',
  'gameId',
  'mode',
  'method',
  'channel',
  'via',
  'source',
  'outcome',
  'result',
  'isBot',
  'hasRoom',
  'isPlaylist',
  'rematch',
  'draw',
  'durationMs',
  'round',
  'rounds',
  'size',
  'difficulty',
  'variant',
  'category',
  'step',
  'kind',
  'type',
  'provider',
  'status',
  'screen',
]);

const ERROR_EVENT_NAMES = new Set(['client_error', 'unhandled_rejection']);
const ALLOWED_ERROR_META_KEYS = new Set(['message', 'file', 'line', 'col', 'errorName']);

const RE_JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g;
const RE_BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const RE_EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const RE_SENSITIVE_KV = /\b(room|roomCode|room_code|code|token|idToken|id_token|auth|authorization|key|secret|sig|signature|password|email)=[^\s&,;)'"]+/gi;
const RE_URL = /\b(?:https?|wss?|file):\/\/[^\s'"<>)]+/gi;
const RE_QUERY_OR_HASH = /[?#][^\s'"<>)]*/g;
const RE_MIXED_ROOM_CODE = /\b(?=[A-HJ-NP-Z2-9]{6}\b)(?=[A-HJ-NP-Z2-9]*[2-9])[A-HJ-NP-Z2-9]{6}\b/g;
const RE_STACK_FRAME = /(?:at\s+(?:[^\s()]+\s+\()?|\@)?((?:https?|file):\/\/[^\s()]+|\/[^\s()]+):(\d+):(\d+)/;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getActiveRoomCodeRedactor(win) {
  try {
    const params = new URLSearchParams(win?.location?.search || '');
    const room = (params.get('room') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (room.length >= 4 && room.length <= 12) {
      return new RegExp(`\\b${escapeRegExp(room)}\\b`, 'gi');
    }
  } catch (_) {}
  return null;
}

function clampString(str, maxLen = MAX_STRING_LEN) {
  if (str.length <= maxLen) return str;
  return str.slice(0, maxLen);
}

function scrubString(raw, activeRoomRe) {
  let out = String(raw);
  out = out.replace(RE_JWT, '[jwt]');
  out = out.replace(RE_BEARER, 'Bearer [redacted]');
  out = out.replace(RE_EMAIL, '[email]');
  out = out.replace(RE_URL, '[url]');
  out = out.replace(RE_SENSITIVE_KV, '$1=[redacted]');
  out = out.replace(RE_QUERY_OR_HASH, '');
  if (activeRoomRe) {
    out = out.replace(activeRoomRe, '[code]');
  }
  out = out.replace(RE_MIXED_ROOM_CODE, '[code]');
  out = out.replace(/\s+/g, ' ').trim();
  return clampString(out, MAX_STRING_LEN);
}

function sanitizePath(rawPath) {
  let path = String(rawPath || '/');
  const qIdx = path.indexOf('?');
  if (qIdx >= 0) path = path.slice(0, qIdx);
  const hIdx = path.indexOf('#');
  if (hIdx >= 0) path = path.slice(0, hIdx);
  if (!path.startsWith('/')) path = `/${path}`;
  path = path.replace(/\/room\/[^/]+/gi, '/room/[code]');
  path = path.replace(RE_JWT, '[jwt]');
  path = path.replace(RE_EMAIL, '[email]');
  path = path.replace(RE_MIXED_ROOM_CODE, '[code]');
  return clampString(path || '/', MAX_STRING_LEN);
}

function sanitizeBasename(rawFile, activeRoomRe) {
  if (!rawFile) return '';
  let file = String(rawFile).trim();
  if (!file) return '';
  const qIdx = file.indexOf('?');
  if (qIdx >= 0) file = file.slice(0, qIdx);
  const hIdx = file.indexOf('#');
  if (hIdx >= 0) file = file.slice(0, hIdx);
  file = file.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, '');
  const parts = file.split(/[\\/]/).filter(Boolean);
  const base = parts.length > 0 ? parts[parts.length - 1] : '';
  if (!base) return '';
  return scrubString(base, activeRoomRe);
}

function sanitizeMeta(eventName, meta, activeRoomRe) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    return {};
  }

  const isErrorEvent = ERROR_EVENT_NAMES.has(eventName);
  const clean = {};
  let count = 0;

  for (const key of Object.keys(meta)) {
    if (count >= MAX_META_KEYS) break;
    const allowed = ALLOWED_META_KEYS.has(key) || (isErrorEvent && ALLOWED_ERROR_META_KEYS.has(key));
    if (!allowed) continue;

    const val = meta[key];
    if (typeof val === 'boolean') {
      clean[key] = val;
      count += 1;
      continue;
    }
    if (typeof val === 'number') {
      if (Number.isFinite(val)) {
        clean[key] = Number.isInteger(val) ? val : Math.round(val * 100) / 100;
        count += 1;
      }
      continue;
    }
    if (typeof val === 'string') {
      let sanitized = '';
      if (key === 'path') {
        sanitized = sanitizePath(val);
      } else if (key === 'file') {
        sanitized = sanitizeBasename(val, activeRoomRe);
      } else {
        sanitized = scrubString(val, activeRoomRe);
      }
      if (sanitized.length > 0) {
        clean[key] = sanitized;
        count += 1;
      }
    }
  }

  return clean;
}

function utf8ByteLength(str) {
  try {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str).length;
    }
  } catch (_) {}
  return str.length * 2;
}

function isStandalone(win) {
  try {
    return Boolean(
      win?.matchMedia?.('(display-mode: standalone)')?.matches ||
      win?.navigator?.standalone === true
    );
  } catch (_) {
    return false;
  }
}

function extractStackLocation(stack, activeRoomRe) {
  if (typeof stack !== 'string' || !stack) return {};
  const lines = stack.split('\n');
  for (const line of lines) {
    const match = line.match(RE_STACK_FRAME);
    if (!match) continue;
    const file = sanitizeBasename(match[1], activeRoomRe);
    const lineNo = Number.parseInt(match[2], 10);
    const colNo = Number.parseInt(match[3], 10);
    return {
      ...(file ? { file } : {}),
      ...(Number.isFinite(lineNo) && lineNo >= 0 ? { line: lineNo } : {}),
      ...(Number.isFinite(colNo) && colNo >= 0 ? { col: colNo } : {}),
    };
  }
  return {};
}

function sendPayload(payload, win) {
  try {
    const nav = win?.navigator;
    if (nav && typeof nav.sendBeacon === 'function' && typeof Blob !== 'undefined') {
      const blob = new Blob([payload], { type: 'application/json' });
      if (nav.sendBeacon(ENDPOINT, blob)) {
        return;
      }
    }
  } catch (_) {}

  try {
    if (typeof win?.fetch === 'function') {
      const promise = win.fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
        credentials: 'omit',
      });
      if (promise && typeof promise.catch === 'function') {
        promise.catch(() => {});
      }
    }
  } catch (_) {}
}

function initTelemetry() {
  if (typeof window === 'undefined') return;
  if (window.__iddaramTelemetryInitialized) return;
  window.__iddaramTelemetryInitialized = true;

  const activeRoomRe = getActiveRoomCodeRedactor(window);
  const seenErrors = new Set();
  let errorCount = 0;

  function track(eventName, meta) {
    try {
      if (typeof eventName !== 'string' || !ALLOWED_EVENTS.has(eventName)) {
        return;
      }

      const cleanMeta = sanitizeMeta(eventName, meta, activeRoomRe);
      let payload = JSON.stringify({ event: eventName, meta: cleanMeta });

      if (utf8ByteLength(payload) > MAX_PAYLOAD_BYTES) {
        payload = JSON.stringify({ event: eventName, meta: {} });
        if (utf8ByteLength(payload) > MAX_PAYLOAD_BYTES) return;
      }

      sendPayload(payload, window);
    } catch (_) {}
  }

  function trackError(eventName, details) {
    try {
      if (errorCount >= MAX_ERROR_REPORTS) return;
      const cleanMeta = sanitizeMeta(eventName, details, activeRoomRe);
      const fingerprint = [
        eventName,
        cleanMeta.message || '',
        cleanMeta.file || '',
        cleanMeta.line ?? '',
        cleanMeta.col ?? '',
      ].join('|');

      if (seenErrors.has(fingerprint)) return;
      seenErrors.add(fingerprint);
      errorCount += 1;

      track(eventName, cleanMeta);
    } catch (_) {}
  }

  window.__iddaramTrack = track;

  try {
    window.addEventListener('error', (event) => {
      try {
        const message =
          (event && typeof event.message === 'string' && event.message) ||
          event?.error?.message ||
          event?.error?.name ||
          '';
        if (!message) return;

        const file = sanitizeBasename(event?.filename || '', activeRoomRe);
        const line = typeof event?.lineno === 'number' && Number.isFinite(event.lineno) ? event.lineno : undefined;
        const col = typeof event?.colno === 'number' && Number.isFinite(event.colno) ? event.colno : undefined;
        const details = {
          message,
          ...(file ? { file } : {}),
          ...(line !== undefined ? { line } : {}),
          ...(col !== undefined ? { col } : {}),
        };
        trackError('client_error', details);
      } catch (_) {}
    });
  } catch (_) {}

  try {
    window.addEventListener('unhandledrejection', (event) => {
      try {
        const reason = event?.reason;
        let message = 'Unhandled rejection';
        if (typeof reason === 'string' && reason.trim()) {
          message = reason;
        } else if (reason && typeof reason === 'object') {
          if (typeof reason.message === 'string' && reason.message.trim()) {
            message = reason.message;
          } else if (typeof reason.name === 'string' && reason.name.trim()) {
            message = reason.name;
          }
        }
        const loc = extractStackLocation(reason?.stack, activeRoomRe);
        trackError('unhandled_rejection', { message, ...loc });
      } catch (_) {}
    });
  } catch (_) {}

  track('page_view', {
    path: sanitizePath(window.location?.pathname || '/'),
    standalone: isStandalone(window),
  });
}

initTelemetry();
