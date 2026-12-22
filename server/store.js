'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Pluggable persistence adapter for Iddaram.
 *
 * Modes:
 *  - 'postgres': Uses DATABASE_URL via `pg` (Neon / Supabase / Render Postgres).
 *  - 'file': Zero-config fallback storing match history in data/history.json.
 *  - 'memory': Used in tests or if file write is unavailable.
 */

function normalizeCoupleKey(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-_]/g, '')
    .slice(0, 40);
}

class HistoryStore {
  constructor(options = {}) {
    this.databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL ?? '';
    this.filePath = options.filePath ?? path.join(__dirname, '..', 'data', 'history.json');
    this.forceMemory = Boolean(options.inMemory);
    this.mode = 'memory';
    this.pool = null;
    this.data = { matches: [], profiles: {} };
    this.nextId = 1;
    this._saveTimer = null;
  }

  async init() {
    if (this.forceMemory) {
      this.mode = 'memory';
      return this.mode;
    }

    if (this.databaseUrl && this.databaseUrl.trim()) {
      try {
        const { Pool } = require('pg');
        const isLocal = /localhost|127\.0\.0\.1/i.test(this.databaseUrl);
        const disableSsl = String(process.env.DATABASE_SSL || '').toLowerCase() === 'false';
        const ssl = disableSsl || isLocal ? false : { rejectUnauthorized: false };

        this.pool = new Pool({
          connectionString: this.databaseUrl.trim(),
          ssl,
          max: 5,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 6000,
        });

        await this.pool.query(`
          CREATE TABLE IF NOT EXISTS couple_profiles (
            couple_key TEXT PRIMARY KEY,
            p0_name TEXT,
            p1_name TEXT,
            favorites JSONB DEFAULT '[]'::jsonb,
            theme TEXT DEFAULT 'coral-teal',
            updated_at TIMESTAMPTZ DEFAULT NOW()
          );
        `);

        await this.pool.query(`
          CREATE TABLE IF NOT EXISTS matches (
            id BIGSERIAL PRIMARY KEY,
            couple_key TEXT NOT NULL,
            room_code TEXT,
            game_id TEXT NOT NULL,
            p0_name TEXT NOT NULL,
            p1_name TEXT NOT NULL,
            winner_seat SMALLINT,
            is_tie BOOLEAN DEFAULT FALSE,
            summary TEXT DEFAULT '',
            settings JSONB DEFAULT '{}'::jsonb,
            duration_sec INTEGER DEFAULT 0,
            played_at TIMESTAMPTZ DEFAULT NOW()
          );
        `);

        await this.pool.query(`
          CREATE INDEX IF NOT EXISTS idx_matches_couple_played
          ON matches (couple_key, played_at DESC);
        `);

        this.mode = 'postgres';
        return this.mode;
      } catch (err) {
        console.warn('[store] Postgres unavailable, falling back to local file store:', err.message);
        if (this.pool) {
          try { await this.pool.end(); } catch (_) {}
          this.pool = null;
        }
      }
    }

    // Local JSON file fallback
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (parsed && Array.isArray(parsed.matches)) {
          this.data.matches = parsed.matches;
          this.nextId = this.data.matches.reduce((m, row) => Math.max(m, Number(row.id) || 0), 0) + 1;
        }
        if (parsed && parsed.profiles && typeof parsed.profiles === 'object') {
          this.data.profiles = parsed.profiles;
        }
      }
      this.mode = 'file';
    } catch (err) {
      console.warn('[store] File store unavailable, using in-memory store:', err.message);
      this.mode = 'memory';
    }
    return this.mode;
  }

  _scheduleFileFlush() {
    if (this.mode !== 'file') return;
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      try {
        const dir = path.dirname(this.filePath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
      } catch (err) {
        console.warn('[store] Failed to write history file:', err.message);
      }
    }, 150);
    if (this._saveTimer.unref) this._saveTimer.unref();
  }

  async recordMatch(entry) {
    const coupleKey = normalizeCoupleKey(entry.coupleKey || entry.roomCode || 'default');
    const record = {
      coupleKey,
      roomCode: String(entry.roomCode || '').slice(0, 12),
      gameId: String(entry.gameId || 'unknown').slice(0, 40),
      p0Name: String(entry.p0Name || 'Player 1').slice(0, 24),
      p1Name: String(entry.p1Name || 'Player 2').slice(0, 24),
      winnerSeat: entry.winnerSeat === 0 || entry.winnerSeat === 1 ? entry.winnerSeat : null,
      isTie: Boolean(entry.isTie),
      summary: String(entry.summary || '').slice(0, 160),
      settings: entry.settings && typeof entry.settings === 'object' ? entry.settings : {},
      durationSec: Math.max(0, Math.round(Number(entry.durationSec) || 0)),
      playedAt: new Date().toISOString(),
    };

    if (this.mode === 'postgres' && this.pool) {
      const res = await this.pool.query(
        `INSERT INTO matches
          (couple_key, room_code, game_id, p0_name, p1_name, winner_seat, is_tie, summary, settings, duration_sec)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING id, played_at`,
        [
          record.coupleKey,
          record.roomCode,
          record.gameId,
          record.p0Name,
          record.p1Name,
          record.winnerSeat,
          record.isTie,
          record.summary,
          JSON.stringify(record.settings),
          record.durationSec,
        ]
      );
      return {
        id: Number(res.rows[0].id),
        ...record,
        playedAt: res.rows[0].played_at,
      };
    }

    const saved = { id: this.nextId++, ...record };
    this.data.matches.unshift(saved);
    if (this.data.matches.length > 500) {
      this.data.matches.length = 500;
    }
    this._scheduleFileFlush();
    return saved;
  }

  async getStats(rawCoupleKey, limit = 25) {
    const coupleKey = normalizeCoupleKey(rawCoupleKey);
    if (!coupleKey) {
      return { coupleKey: '', total: 0, byGame: {}, byPlayer: {}, recent: [], mode: this.mode };
    }

    let rows = [];
    if (this.mode === 'postgres' && this.pool) {
      const res = await this.pool.query(
        `SELECT id, couple_key AS "coupleKey", room_code AS "roomCode", game_id AS "gameId",
                p0_name AS "p0Name", p1_name AS "p1Name", winner_seat AS "winnerSeat",
                is_tie AS "isTie", summary, settings, duration_sec AS "durationSec",
                played_at AS "playedAt"
         FROM matches
         WHERE couple_key = $1
         ORDER BY played_at DESC
         LIMIT 250`,
        [coupleKey]
      );
      rows = res.rows;
    } else {
      rows = this.data.matches.filter((m) => m.coupleKey === coupleKey).slice(0, 250);
    }

    const byGame = {};
    const byPlayer = {};
    let ties = 0;

    for (const m of rows) {
      if (!byGame[m.gameId]) {
        byGame[m.gameId] = { played: 0, ties: 0, wins: {} };
      }
      byGame[m.gameId].played += 1;

      if (m.isTie || m.winnerSeat === null) {
        ties += 1;
        byGame[m.gameId].ties += 1;
      } else {
        const winnerName = m.winnerSeat === 0 ? m.p0Name : m.p1Name;
        byPlayer[winnerName] = (byPlayer[winnerName] || 0) + 1;
        byGame[m.gameId].wins[winnerName] = (byGame[m.gameId].wins[winnerName] || 0) + 1;
      }
    }

    return {
      coupleKey,
      mode: this.mode,
      total: rows.length,
      ties,
      byPlayer,
      byGame,
      recent: rows.slice(0, Math.max(1, Math.min(50, limit))),
    };
  }

  async saveProfile(rawCoupleKey, patch = {}) {
    const coupleKey = normalizeCoupleKey(rawCoupleKey);
    if (!coupleKey) return null;

    const favorites = Array.isArray(patch.favorites)
      ? patch.favorites.filter((x) => typeof x === 'string').slice(0, 40)
      : undefined;
    const theme = typeof patch.theme === 'string' ? patch.theme.slice(0, 30) : undefined;

    if (this.mode === 'postgres' && this.pool) {
      const existing = await this.pool.query(
        'SELECT favorites, theme FROM couple_profiles WHERE couple_key = $1',
        [coupleKey]
      );
      const nextFavs = favorites ?? (existing.rows[0]?.favorites || []);
      const nextTheme = theme ?? (existing.rows[0]?.theme || 'coral-teal');
      await this.pool.query(
        `INSERT INTO couple_profiles (couple_key, favorites, theme, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (couple_key)
         DO UPDATE SET favorites = EXCLUDED.favorites, theme = EXCLUDED.theme, updated_at = NOW()`,
        [coupleKey, JSON.stringify(nextFavs), nextTheme]
      );
      return { coupleKey, favorites: nextFavs, theme: nextTheme };
    }

    const prev = this.data.profiles[coupleKey] || { favorites: [], theme: 'coral-teal' };
    const next = {
      coupleKey,
      favorites: favorites ?? prev.favorites,
      theme: theme ?? prev.theme,
      updatedAt: new Date().toISOString(),
    };
    this.data.profiles[coupleKey] = next;
    this._scheduleFileFlush();
    return next;
  }

  async getProfile(rawCoupleKey) {
    const coupleKey = normalizeCoupleKey(rawCoupleKey);
    if (!coupleKey) return null;
    if (this.mode === 'postgres' && this.pool) {
      const res = await this.pool.query(
        'SELECT couple_key AS "coupleKey", favorites, theme FROM couple_profiles WHERE couple_key = $1',
        [coupleKey]
      );
      return res.rows[0] || { coupleKey, favorites: [], theme: 'coral-teal' };
    }
    return this.data.profiles[coupleKey] || { coupleKey, favorites: [], theme: 'coral-teal' };
  }

  async close() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }
}

module.exports = { HistoryStore, normalizeCoupleKey };
