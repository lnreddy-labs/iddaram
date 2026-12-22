'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Auto-discovers and registers every game plugin in server/games/*.js.
 * Any file exporting { id, meta, defaultSettings, validateSettings, initState, handleAction, serializeForPlayer }
 * is automatically loaded into the Iddaram hub.
 */

class GameRegistry {
  constructor(gamesDir = path.join(__dirname, 'games')) {
    this.gamesDir = gamesDir;
    this.games = new Map();
    this.loadAll();
  }

  loadAll() {
    this.games.clear();
    if (!fs.existsSync(this.gamesDir)) return;

    const files = fs
      .readdirSync(this.gamesDir)
      .filter((f) => f.endsWith('.js') && !f.startsWith('_'))
      .sort();

    for (const file of files) {
      const fullPath = path.join(this.gamesDir, file);
      try {
        const mod = require(fullPath);
        if (!mod || !mod.id || !mod.meta || typeof mod.initState !== 'function' || typeof mod.handleAction !== 'function') {
          console.warn(`[registry] Skipping invalid game plugin: ${file}`);
          continue;
        }
        this.register(mod);
      } catch (err) {
        console.error(`[registry] Failed to load game plugin ${file}:`, err);
      }
    }
  }

  register(plugin) {
    this.games.set(plugin.id, plugin);
  }

  get(gameId) {
    return this.games.get(gameId) || null;
  }

  has(gameId) {
    return this.games.has(gameId);
  }

  listMeta() {
    return Array.from(this.games.values())
      .map((g) => ({
        ...g.meta,
        id: g.id,
        defaultSettings: g.defaultSettings || {},
        settingSchema: Array.isArray(g.settingSchema) ? g.settingSchema : [],
      }))
      .sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.name.localeCompare(b.name));
  }
}

module.exports = { GameRegistry };
