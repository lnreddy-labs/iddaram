'use strict';

function createRateLimiter({
  windowMs = 60_000,
  max = 60,
  maxKeys = 10_000,
  cleanupIntervalMs = Math.min(Math.max(windowMs, 60_000), 60 * 60 * 1000),
  nowFn = () => Date.now(),
} = {}) {
  const hits = new Map(); // key -> number[] (timestamps ascending)

  function pruneArray(arr, cutoff) {
    let i = 0;
    while (i < arr.length && arr[i] <= cutoff) i += 1;
    if (i > 0) arr.splice(0, i);
  }

  function cleanup() {
    const cutoff = nowFn() - windowMs;
    for (const [key, arr] of hits.entries()) {
      pruneArray(arr, cutoff);
      if (arr.length === 0) {
        hits.delete(key);
      }
    }
  }

  const cleanupTimer = cleanupIntervalMs > 0
    ? setInterval(cleanup, cleanupIntervalMs)
    : null;
  if (cleanupTimer && typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }

  function check(key) {
    const k = String(key ?? 'unknown');
    const now = nowFn();
    const cutoff = now - windowMs;

    let arr = hits.get(k);
    if (arr) {
      pruneArray(arr, cutoff);
      if (arr.length === 0) {
        hits.delete(k);
        arr = undefined;
      }
    }

    if (arr && arr.length >= max) {
      const retryAfterMs = Math.max(0, windowMs - (now - arr[0]));
      return { allowed: false, remaining: 0, retryAfterMs };
    }

    if (!arr) {
      if (hits.size >= maxKeys) {
        cleanup();
        if (hits.size >= maxKeys) {
          const oldestKey = hits.keys().next().value;
          if (oldestKey !== undefined) hits.delete(oldestKey);
        }
      }
      arr = [];
      hits.set(k, arr);
    }

    arr.push(now);
    return { allowed: true, remaining: Math.max(0, max - arr.length), retryAfterMs: 0 };
  }

  function allow(key) {
    return check(key).allowed;
  }

  function remove(key) {
    hits.delete(String(key ?? 'unknown'));
  }

  function size() {
    return hits.size;
  }

  function destroy() {
    if (cleanupTimer) clearInterval(cleanupTimer);
    hits.clear();
  }

  return { allow, check, delete: remove, cleanup, size, destroy };
}

module.exports = { createRateLimiter };
