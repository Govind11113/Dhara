import test from 'node:test';
import assert from 'node:assert/strict';

import { vestingReached, computeStreak } from './tree.js';

// ---------------------------------------------------------------------------
// Vesting
// ---------------------------------------------------------------------------

test('a tree below its vesting months still earns', () => {
  assert.equal(vestingReached(0, 12), false);
  assert.equal(vestingReached(5, 12), false);
  assert.equal(vestingReached(11, 12), false);
});

test('a tree that completed its vesting months earns no more', () => {
  assert.equal(vestingReached(12, 12), true);
  assert.equal(vestingReached(13, 12), true);
  assert.equal(vestingReached(40, 12), true);
});

test('the vesting length follows the tree, not a constant', () => {
  assert.equal(vestingReached(3, 3), true);
  assert.equal(vestingReached(2, 3), false);
});

test('garbage inputs never report vested', () => {
  assert.equal(vestingReached(NaN, 12), false);
  assert.equal(vestingReached(12, NaN), false);
  assert.equal(vestingReached(null, null), false);
  assert.equal(vestingReached(undefined, undefined), false);
});

// ---------------------------------------------------------------------------
// Streak (regression: the month arithmetic the bonus depends on)
// ---------------------------------------------------------------------------

test('computeStreak walks consecutive months', () => {
  const now = new Date('2026-12-15T00:00:00.000Z');
  const last = new Date('2026-11-15T00:00:00.000Z').toISOString();
  assert.equal(computeStreak(last, 2, now), 3);
  assert.equal(computeStreak(last, 2, new Date('2026-11-20T00:00:00.000Z')), 2);
  assert.equal(computeStreak(null, 0, now), 1);
});
