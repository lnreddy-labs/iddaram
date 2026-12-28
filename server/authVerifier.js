'use strict';

const crypto = require('crypto');

const DEFAULT_CERT_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const DEFAULT_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour fallback
const MIN_CACHE_TTL_MS = 60 * 1000; // 1 minute minimum
const MAX_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours maximum
const ROTATION_REFRESH_COOLDOWN_MS = 30 * 1000; // prevent cert-fetch DoS on bogus kids
const MAX_TOKEN_LENGTH = 8192;
const CLOCK_SKEW_SEC = 60;

function parseMaxAgeMs(cacheControl) {
  if (typeof cacheControl !== 'string') return DEFAULT_CACHE_TTL_MS;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match) return DEFAULT_CACHE_TTL_MS;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_CACHE_TTL_MS;
  return Math.min(MAX_CACHE_TTL_MS, Math.max(MIN_CACHE_TTL_MS, seconds * 1000));
}

function decodeJwtPart(b64url) {
  try {
    const json = Buffer.from(b64url, 'base64url').toString('utf8');
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_) {
    return null;
  }
}

function createFirebaseTokenVerifier({
  projectId,
  certUrl = DEFAULT_CERT_URL,
  fetchFn = globalThis.fetch,
  nowFn = () => Date.now(),
} = {}) {
  const cleanProjectId = typeof projectId === 'string' ? projectId.trim() : '';
  const expectedIssuer = cleanProjectId ? `https://securetoken.google.com/${cleanProjectId}` : '';

  let cachedCerts = null; // Map-like plain object: kid -> PEM string
  let cacheExpiresAt = 0;
  let lastFetchAt = 0;
  let inflightFetch = null;

  async function fetchCerts() {
    if (typeof fetchFn !== 'function') {
      throw new Error('fetchFn is not available');
    }
    const res = await fetchFn(certUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res || !res.ok) {
      throw new Error(`Failed to fetch Firebase public certs (${res?.status || 'no response'})`);
    }
    const body = await res.json();
    if (!body || typeof body !== 'object') {
      throw new Error('Invalid Firebase public cert payload');
    }
    const cacheControl = typeof res.headers?.get === 'function'
      ? res.headers.get('cache-control')
      : res.headers?.['cache-control'];
    const ttlMs = parseMaxAgeMs(cacheControl);
    const now = nowFn();
    cachedCerts = body;
    cacheExpiresAt = now + ttlMs;
    lastFetchAt = now;
    return cachedCerts;
  }

  async function getCertForKid(kid) {
    const now = nowFn();
    if (!cachedCerts || now >= cacheExpiresAt) {
      if (!inflightFetch) {
        inflightFetch = fetchCerts().finally(() => {
          inflightFetch = null;
        });
      }
      await inflightFetch;
    }
    if (cachedCerts && typeof cachedCerts[kid] === 'string') {
      return cachedCerts[kid];
    }
    // Handle Google key rotation with cooldown to prevent DoS via bogus kids
    if (nowFn() - lastFetchAt >= ROTATION_REFRESH_COOLDOWN_MS) {
      if (!inflightFetch) {
        inflightFetch = fetchCerts().finally(() => {
          inflightFetch = null;
        });
      }
      await inflightFetch;
      if (cachedCerts && typeof cachedCerts[kid] === 'string') {
        return cachedCerts[kid];
      }
    }
    return null;
  }

  async function verifyIdToken(token) {
    try {
      if (!cleanProjectId) return null;
      if (typeof token !== 'string') return null;
      const trimmed = token.trim();
      if (!trimmed || trimmed.length > MAX_TOKEN_LENGTH) return null;

      const parts = trimmed.split('.');
      if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
      const [headerB64, payloadB64, signatureB64] = parts;

      const header = decodeJwtPart(headerB64);
      if (!header || header.alg !== 'RS256') return null;
      if (typeof header.kid !== 'string' || !header.kid || header.kid.length > 128) return null;

      const payload = decodeJwtPart(payloadB64);
      if (!payload) return null;

      const nowSec = Math.floor(nowFn() / 1000);
      if (payload.iss !== expectedIssuer) return null;
      if (payload.aud !== cleanProjectId) return null;
      if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
        return null;
      }
      if (
        typeof payload.iat !== 'number' ||
        !Number.isFinite(payload.iat) ||
        payload.iat > nowSec + CLOCK_SKEW_SEC
      ) {
        return null;
      }
      if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
        return null;
      }

      const certPem = await getCertForKid(header.kid);
      if (!certPem) return null;

      const signature = Buffer.from(signatureB64, 'base64url');
      if (!signature.length) return null;

      const verifier = crypto.createVerify('RSA-SHA256');
      verifier.update(`${headerB64}.${payloadB64}`);
      verifier.end();
      const valid = verifier.verify(certPem, signature);
      if (!valid) return null;

      return { uid: payload.sub };
    } catch (_) {
      return null;
    }
  }

  return verifyIdToken;
}

module.exports = {
  createFirebaseTokenVerifier,
  DEFAULT_CERT_URL,
};
