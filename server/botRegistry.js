'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Auto-discovers and registers every bot plugin in server/bots/*.js.
 * Each bot plugin exports:
 *   { id, chooseAction({ viewState, state, seat, settings, difficulty, rng }) }
 * returning { action, payload, delayMs? } or null.
 */

class BotRegistry {
  constructor(botsDir = path.join(__dirname, 'bots')) {
    this.botsDir = botsDir;
    this.bots = new Map();
    this.loadAll();
  }

  loadAll() {
    this.bots.clear();
    if (!fs.existsSync(this.botsDir)) return;

    const files = fs
      .readdirSync(this.botsDir)
      .filter((f) => f.endsWith('.js') && !f.startsWith('_'))
      .sort();

    for (const file of files) {
      const fullPath = path.join(this.botsDir, file);
      try {
        const mod = require(fullPath);
        if (!mod || !mod.id || typeof mod.chooseAction !== 'function') {
          console.warn(`[botRegistry] Skipping invalid bot plugin: ${file}`);
          continue;
        }
        this.register(mod);
      } catch (err) {
        console.error(`[botRegistry] Failed to load bot plugin ${file}:`, err);
      }
    }
  }

  register(botPlugin) {
    this.bots.set(botPlugin.id, botPlugin);
  }

  get(gameId) {
    return this.bots.get(gameId) || null;
  }

  has(gameId) {
    return this.bots.has(gameId);
  }

  list() {
    return Array.from(this.bots.keys()).sort();
  }
}

module.exports = { BotRegistry };
