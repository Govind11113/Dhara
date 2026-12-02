import test from 'node:test';
import assert from 'node:assert/strict';

import {
  aggregateLedger,
  distributionStats,
  histogram,
  detectSuspicious,
  maskUserId,
  creditValueInr,
} from './ledger_analytics.mjs';

const row = (userId, source, delta, occurredAt) => ({
  userId,
  source,
  delta,
  occurredAt,
});

// ---------------------------------------------------------------------------
// aggregateLedger
// ---------------------------------------------------------------------------

test('aggregateLedger splits sources, months and users', () => {
  const rows = [
    row('u1', 'tree_plant', 5, '2026-01-10T10:00:00.000Z'),
    row('u1', 'tree_verify', 12, '2026-01-15T10:00:00.000Z'),
    row('u2', 'tree_plant', 5, '2026-01-11T10:00:00.000Z'),
    row('u2', 'referral', 25, '2026-01-12T10:00:00.000Z'),
    row('u2', 'referral', 25, '2026-01-13T10:00:00.000Z'),
    row('u2', 'referral', 25, '2026-01-14T10:00:00.000Z'),
    row('u2', 'referral', 25, '2026-01-15T10:00:00.000Z'),
    row('u2', 'referral', 25, '2026-01-16T10:00:00.000Z'),
    row('u1', 'redemption', -50, '2026-02-01T10:00:00.000Z'),
  ];

  const a = aggregateLedger(rows);

  assert.equal(a.bySource.tree_plant.earned, 10);
  assert.equal(a.bySource.referral.earned, 125);
  assert.equal(a.bySource.redemption.spent, 50);
  assert.equal(a.bySource.redemption.earned, 0);

  assert.equal(a.byUser.u1.earned, 17);
  assert.equal(a.byUser.u1.spent, 50);
  assert.equal(a.byUser.u2.earned, 130);
  assert.equal(a.byUser.u2.referralEntries, 5);

  assert.equal(a.byMonth['2026-01'].tree_plant.earned, 10);
  assert.equal(a.byMonth['2026-02'].redemption.spent, 50);

  assert.equal(a.issued, 147);
  assert.equal(a.redeemed, 50);
  assert.equal(a.rows, 9);
});

test('a positive reversal unwinds spending, not new income', () => {
  const a = aggregateLedger([
    row('u1', 'tree_verify', 10, '2026-01-05T10:00:00.000Z'),
    row('u1', 'redemption', -10, '2026-01-06T10:00:00.000Z'),
    row('u1', 'reversal', 10, '2026-01-07T10:00:00.000Z'),
  ]);
  assert.equal(a.byUser.u1.earned, 10);
  assert.equal(a.byUser.u1.spent, 0);
  assert.equal(a.issued, 10);
  assert.equal(a.redeemed, 0);
});

test('rows without a parseable month are skipped', () => {
  const a = aggregateLedger([row('u1', 'tree_plant', 5, 'garbage')]);
  assert.equal(a.rows, 0);
});

// ---------------------------------------------------------------------------
// distributionStats + histogram
// ---------------------------------------------------------------------------

test('distributionStats computes median, Gini and top-10% share', () => {
  const earned = {};
  for (let i = 1; i <= 9; i++) earned[`u${i}`] = 10;
  earned.u10 = 910; // one whale among ten

  const s = distributionStats(earned);
  assert.equal(s.users, 10);
  assert.equal(s.median, 10);
  assert.equal(Math.round(s.top10Share * 100), 91); // 910 of 1000
  assert.ok(s.gini > 0.5, `gini ${s.gini}`);
});

test('distributionStats on an empty set', () => {
  const s = distributionStats({});
  assert.equal(s.users, 0);
  assert.equal(s.median, 0);
  assert.equal(s.gini, 0);
});

test('histogram buckets earnings', () => {
  const h = histogram({ a: 0, b: 1, c: 50, d: 51, e: 150, f: 151, g: 500, h: 1200 });
  assert.deepEqual(
    h.map((x) => x.count),
    [1, 2, 2, 2, 1],
  );
});

// ---------------------------------------------------------------------------
// detectSuspicious
// ---------------------------------------------------------------------------

const users = (rows) => {
  const out = {};
  for (const [id, u] of Object.entries(rows)) out[id] = { earned: 100, ...u };
  return out;
};

test('flags heavy referrers, low trust and unresolved flags, not normal users', () => {
  const u = users({
    whale: { referralEntries: 5, trustScore: 100 },
    lowtrust: { referralEntries: 0, trustScore: 20 },
    flagged: { referralEntries: 0, trustScore: 100 },
    normal: { referralEntries: 4, trustScore: 90 },
  });
  const flags = [{ userId: 'flagged', resolved: false }, { userId: 'done', resolved: true }];

  const s = detectSuspicious(u, flags);
  assert.equal(s.length, 3);
  assert.ok(s.find((x) => x.reasons.includes('referrals:5')));
  assert.ok(s.find((x) => x.reasons.includes('trust:20')));
  assert.ok(s.find((x) => x.reasons.includes('fraud_flag')));
  assert.ok(!s.find((x) => x.userId.startsWith('normal')));
});

test('maskUserId keeps recognition but not reconstruction', () => {
  assert.equal(maskUserId('abcdefghij'), 'abcd..ij');
  assert.equal(maskUserId('short'), 'short');
});

// ---------------------------------------------------------------------------
// creditValueInr
// ---------------------------------------------------------------------------

test('creditValueInr medians active rewards and ranks the best value first', () => {
  const rewards = [
    { title: 'Bill 50', creditsCost: 250, faceValueInr: 50, isActive: true },
    { title: 'Bill 100', creditsCost: 480, faceValueInr: 100, isActive: true },
    { title: 'Movie', creditsCost: 600, faceValueInr: 200, isActive: true },
    { title: 'Dead', creditsCost: 100, faceValueInr: 100, isActive: false },
    { title: 'Cheap', creditsCost: 10, faceValueInr: 10, isActive: true }, // below min redemption
  ];

  const v = creditValueInr(rewards);
  assert.equal(v.rates.length, 3);
  assert.equal(v.rates[0].title, 'Movie'); // ~0.333, best value
  assert.ok(Math.abs(v.median - 0.2083) < 0.001, `median ${v.median}`);
});

test('creditValueInr falls back when the catalog has nothing usable', () => {
  const v = creditValueInr([{ creditsCost: 10, faceValueInr: 0, isActive: true }]);
  assert.equal(v.median, 0.25);
  assert.equal(v.fallback, true);
});
