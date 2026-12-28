import test from 'node:test';
import assert from 'node:assert/strict';

import {
  generateRandomNickname,
  getOpponentKey,
  extractOpponents,
  filterMatchesByOpponent,
  summarizeLocal,
} from '../public/js/history.js';

test('generateRandomNickname produces playful names within 20 chars', () => {
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const nick = generateRandomNickname();
    assert.equal(typeof nick, 'string');
    assert.ok(nick.length >= 4 && nick.length <= 20, `nickname length out of range: ${nick}`);
    assert.match(nick, /^[A-Za-z]+$/);
    seen.add(nick);
  }
  assert.ok(seen.size > 5, 'expected variety in generated nicknames');
});

test('getOpponentKey prefers opponentUid and falls back to normalized guest name', () => {
  assert.equal(
    getOpponentKey({ opponentUid: 'uid-alice-123', opponentName: 'Alice' }),
    'uid-alice-123'
  );
  assert.equal(
    getOpponentKey({ opponentUid: null, opponentName: '  Cozy   Panda ' }),
    'guest:cozy panda'
  );
  // Falls back to p0Name / p1Name via mySeat for legacy matches without opponentName
  assert.equal(
    getOpponentKey({ mySeat: 0, p0Name: 'Me', p1Name: 'SunnyFox' }),
    'guest:sunnyfox'
  );
  assert.equal(
    getOpponentKey({ mySeat: 1, p0Name: 'MintyBear', p1Name: 'Me' }),
    'guest:mintybear'
  );
  assert.equal(getOpponentKey({}), null);
});

test('extractOpponents groups signed-in opponentUid across nickname changes and guests by normalized name', () => {
  // Ordered newest-first, matching recordLocalMatch / loadCloudMatches
  const matches = [
    {
      gameId: 'connect4',
      p0Name: 'Me',
      p1Name: 'StarryPriya',
      mySeat: 0,
      winnerSeat: 0,
      isTie: false,
      opponentUid: 'uid-priya',
      opponentName: 'StarryPriya',
      opponentAvatar: '🦋',
    },
    {
      gameId: 'dots',
      p0Name: 'PriyaOldNick',
      p1Name: 'Me',
      mySeat: 1,
      winnerSeat: 0,
      isTie: false,
      opponentUid: 'uid-priya',
      opponentName: 'PriyaOldNick',
      opponentAvatar: '🦊',
    },
    {
      gameId: 'tictactoe',
      p0Name: 'Me',
      p1Name: 'PriyaOldNick',
      mySeat: 0,
      winnerSeat: null,
      isTie: true,
      opponentUid: 'uid-priya',
      opponentName: 'PriyaOldNick',
      opponentAvatar: '🦊',
    },
    {
      gameId: 'rps',
      p0Name: 'Me',
      p1Name: 'Sam',
      mySeat: 0,
      winnerSeat: 0,
      isTie: false,
      opponentUid: null,
      opponentName: 'Sam',
      opponentAvatar: '🐻',
    },
    {
      gameId: 'rps',
      p0Name: '  sam ',
      p1Name: 'Me',
      mySeat: 1,
      winnerSeat: 1,
      isTie: false,
      opponentUid: null,
      opponentName: '  sam ',
      opponentAvatar: '🐻',
    },
  ];

  const opponents = extractOpponents(matches);
  assert.equal(opponents.length, 2);

  // Sorted by count descending: Priya (3) then Sam (2)
  assert.deepEqual(opponents[0], {
    key: 'uid-priya',
    name: 'StarryPriya',
    avatar: '🦋',
    count: 3,
    wins: 1,
    losses: 1,
    ties: 1,
  });
  assert.deepEqual(opponents[1], {
    key: 'guest:sam',
    name: 'Sam',
    avatar: '🐻',
    count: 2,
    wins: 2,
    losses: 0,
    ties: 0,
  });
  // Ensure no relationship label properties exist
  assert.equal('label' in opponents[0], false);
  assert.equal('relationship' in opponents[0], false);
});

test('filterMatchesByOpponent filters by all, uid, and guest key', () => {
  const matches = [
    { id: 1, opponentUid: 'uid-1', opponentName: 'A' },
    { id: 2, opponentUid: 'uid-1', opponentName: 'A-renamed' },
    { id: 3, opponentUid: null, opponentName: 'GuestOne' },
  ];

  assert.equal(filterMatchesByOpponent(matches, 'all').length, 3);
  assert.equal(filterMatchesByOpponent(matches, '').length, 3);
  assert.deepEqual(
    filterMatchesByOpponent(matches, 'uid-1').map((m) => m.id),
    [1, 2]
  );
  assert.deepEqual(
    filterMatchesByOpponent(matches, 'guest:guestone').map((m) => m.id),
    [3]
  );
  assert.deepEqual(filterMatchesByOpponent(matches, 'unknown-key'), []);
});

test('summarizeLocal computes total, ties, myWins, theirWins, byPlayer, and byGame', () => {
  const matches = [
    { gameId: 'dots', p0Name: 'Me', p1Name: 'Alex', mySeat: 0, winnerSeat: 0, isTie: false },
    { gameId: 'dots', p0Name: 'Me', p1Name: 'Alex', mySeat: 0, winnerSeat: 1, isTie: false },
    { gameId: 'connect4', p0Name: 'Alex', p1Name: 'Me', mySeat: 1, winnerSeat: 1, isTie: false },
    { gameId: 'connect4', p0Name: 'Alex', p1Name: 'Me', mySeat: 1, winnerSeat: null, isTie: true },
    // Legacy match without mySeat
    { gameId: 'rps', p0Name: 'P1', p1Name: 'P2', mySeat: null, winnerSeat: 0, isTie: false },
  ];

  const stats = summarizeLocal(matches);
  assert.equal(stats.total, 5);
  assert.equal(stats.ties, 1);
  assert.equal(stats.myWins, 2);
  assert.equal(stats.theirWins, 1);
  assert.equal(stats.byPlayer.Me, 2);
  assert.equal(stats.byPlayer.Alex, 1);
  assert.equal(stats.byPlayer.P1, 1);
  assert.equal(stats.byGame.dots.played, 2);
  assert.equal(stats.byGame.connect4.ties, 1);
  assert.equal(stats.recent.length, 5);
});
