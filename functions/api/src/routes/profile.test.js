import test from 'node:test';
import assert from 'node:assert/strict';

import { bootstrap } from './profile.js';

// Same in-memory Appwrite as the other route tests, with the ledger's
// unique idempotencyKey enforced.
function fakeDb(seed = {}) {
  const cols = {};
  for (const [c, docs] of Object.entries(seed)) {
    cols[c] = new Map(docs.map((d) => [d.$id, { ...d }]));
  }
  const col = (c) => (cols[c] ??= new Map());
  const err = (code, message) => Object.assign(new Error(message), { code });

  return {
    rows: (c) => [...col(c).values()],
    getDocument: async (_db, c, id) => {
      const d = col(c).get(id);
      if (!d) throw err(404, `${c}/${id} not found`);
      return { ...d };
    },
    createDocument: async (_db, c, id, data) => {
      const realId = id === 'unique()' ? `gen${col(c).size + 1}` : id;
      if (col(c).has(realId)) throw err(409, 'exists');
      if (c === 'credit_ledger') {
        for (const d of col(c).values()) {
          if (d.idempotencyKey === data.idempotencyKey) throw err(409, 'duplicate key');
        }
      }
      const doc = { $id: realId, $createdAt: new Date().toISOString(), ...data };
      col(c).set(realId, doc);
      return { ...doc };
    },
    updateDocument: async (_db, c, id, patch) => {
      const d = col(c).get(id);
      if (!d) throw err(404, `${c}/${id} not found`);
      Object.assign(d, patch);
      return { ...d };
    },
    listDocuments: async (_db, c, queries = []) => {
      let docs = [...col(c).values()];
      for (const q of queries) {
        const j = JSON.parse(String(q));
        if (j.method === 'equal') docs = docs.filter((d) => j.values.includes(d[j.attribute]));
      }
      return { documents: docs.map((d) => ({ ...d })), total: docs.length };
    },
  };
}

// The inviter's existing paid referrals, as ledger rows.
const referralRow = (i) => ({
  $id: `r${i}`,
  userId: 'inviter',
  delta: 25,
  source: 'referral',
  idempotencyKey: `referral:inviter:u${i}`,
  occurredAt: new Date().toISOString(),
});

const inviterProfile = {
  $id: 'inviter',
  userId: 'inviter',
  name: 'Hiral',
  referralCode: 'PLANTEE',
  creditsAvailable: 250,
  creditsLifetime: 250,
  creditsSpent: 0,
  xp: 250,
  level: 3,
  trustScore: 100,
  isBanned: false,
};

const config = { 'referral.max_credits_users': 10 };

const newUser = (id) => ({
  $id: id,
  name: 'New Member',
  email: `${id}@example.com`,
});

// bootstrap() is the entry point, so the tests drive the real route.
const call = (db, userId) =>
  bootstrap({
    databases: db,
    user: newUser(userId),
    body: { name: 'New Member', referredBy: 'PLAntee' },
    config,
  });

test('an inviter below the cap gets the 25-credit bonus', async () => {
  const db = fakeDb({
    profiles: [inviterProfile],
    credit_ledger: [referralRow(1), referralRow(2)],
  });

  await call(db, 'newbie');

  const referral = db.rows('credit_ledger').find((r) => r.refId === 'newbie');
  assert.ok(referral, 'a referral ledger row exists');
  assert.equal(referral.delta, 25);
  assert.equal(referral.source, 'referral');
  const newProfile = db.rows('profiles').find((p) => p.$id === 'newbie');
  assert.equal(newProfile.referredBy, 'inviter');
});

test('the 10th referral is the last one that pays', async () => {
  const db = fakeDb({
    profiles: [inviterProfile],
    credit_ledger: Array.from({ length: 9 }, (_, i) => referralRow(i + 1)),
  });

  await call(db, 'tenth');

  const row = db.rows('credit_ledger').find((r) => r.refId === 'tenth');
  assert.equal(row.delta, 25);
});

test('the 11th referral records the link but pays nothing', async () => {
  const db = fakeDb({
    profiles: [inviterProfile],
    credit_ledger: Array.from({ length: 10 }, (_, i) => referralRow(i + 1)),
  });

  const before = db.rows('credit_ledger')
    .filter((r) => r.source === 'referral')
    .reduce((s, r) => s + r.delta, 0);

  await call(db, 'eleventh');

  const rows = db.rows('credit_ledger').filter((r) => r.refId === 'eleventh');
  assert.equal(rows.length, 1, 'one audit row for the invite');
  assert.equal(rows[0].delta, 0, 'the audit row pays nothing');
  assert.ok(/cap/.test(rows[0].note));

  const after = db.rows('credit_ledger')
    .filter((r) => r.source === 'referral')
    .reduce((s, r) => s + r.delta, 0);
  assert.equal(after, before, 'no credits moved');

  // The referredBy link is still set, so attribution survives the cap.
  const newProfile = db.rows('profiles').find((p) => p.userId === 'eleventh' || p.$id === 'eleventh');
  assert.equal(newProfile.referredBy, 'inviter');
});

test('a zero cap disables referral payouts entirely', async () => {
  const db = fakeDb({ profiles: [inviterProfile] });
  const out = await bootstrap({
    databases: db,
    user: newUser('nopay'),
    body: { name: 'New Member', referredBy: 'PLAntee' },
    config: { 'referral.max_credits_users': 0 },
  });

  const rows = db.rows('credit_ledger').filter((r) => r.refId === 'nopay');
  assert.equal(rows.length, 0);
  assert.equal(out.created, true);
});

test('a wrong code links nobody', async () => {
  const db = fakeDb({ profiles: [inviterProfile] });
  await bootstrap({
    databases: db,
    user: newUser('orphan'),
    body: { name: 'New Member', referredBy: 'NOPE123' },
    config,
  });

  assert.equal(db.rows('credit_ledger').filter((r) => r.source === 'referral').length, 0);
  const p = db.rows('profiles').find((x) => x.$id === 'orphan');
  assert.equal(p.referredBy, undefined);
});
