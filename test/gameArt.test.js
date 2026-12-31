'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const EXPECTED_IDS = [
  'airhockey', 'battleship', 'bingo', 'blindrank', 'carrom', 'checkers', 'chess', 'connect4',
  'cuppong', 'dotsboxes', 'halfhalf', 'ludo', 'mancala', 'memory', 'mindsync', 'othello',
  'perfectcut', 'rps', 'sketch', 'snakesladders', 'sos', 'tictactoe', 'trivia', 'wordduel',
];

async function loadArt() {
  return import(pathToFileURL(path.join(ROOT, 'public/js/gameArt.js')).href);
}

test('gameArt exposes art for all 24 games', async () => {
  const { GAME_ART_IDS } = await loadArt();
  assert.deepEqual([...GAME_ART_IDS].sort(), [...EXPECTED_IDS].sort());
});

test('getGameArt returns palette-aware inline SVG for every id', async () => {
  const { getGameArt } = await loadArt();
  for (const id of EXPECTED_IDS) {
    const svg = getGameArt(id);
    assert.equal(typeof svg, 'string', id);
    assert.ok(svg.startsWith('<svg'), `${id} starts with <svg`);
    assert.ok(svg.includes('var(--'), `${id} uses CSS variables`);
    assert.ok(svg.includes('viewBox="0 0 120 120"'), `${id} viewBox`);
    assert.ok(!/<svg[^>]*\swidth=/.test(svg), `${id} has no fixed width`);
    assert.ok(svg.endsWith('</svg>'), `${id} is closed`);
    assert.ok(svg.length < 2560, `${id} is compact (${svg.length}B)`);
  }
});

test('getGameArt falls back for unknown ids', async () => {
  const { getGameArt } = await loadArt();
  const svg = getGameArt('not-a-game');
  assert.ok(svg.startsWith('<svg') && svg.includes('var(--'));
  assert.equal(getGameArt(undefined), svg);
});
