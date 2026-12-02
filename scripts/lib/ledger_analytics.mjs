/**
 * Ledger analytics: pure aggregation over credit_ledger rows, plus a fetch
 * layer that pages the live collection.
 *
 * The pure functions take plain rows so they can be unit tested without a
 * network; the fetch functions build those rows from Appwrite.
 *
 *   cd scripts && node -e "import('./lib/ledger_analytics.mjs').then(m => m.quickTotals())"
 */
import { config as dotenv } from 'dotenv';
import { Client, Databases, Query } from 'node-appwrite';

dotenv({ path: new URL('../../.env', import.meta.url).pathname });

const DB_ID = process.env.APPWRITE_DATABASE_ID || 'dhara';

const LEDGER = 'credit_ledger';
const PROFILES = 'profiles';
const FLAGS = 'fraud_flags';
const REWARDS = 'rewards';

// ---------------------------------------------------------------------------
// Pure aggregation
// ---------------------------------------------------------------------------

const monthOf = (iso) => String(iso ?? '').slice(0, 7);

const emptyUser = () => ({
  earned: 0,
  spent: 0,
  sources: {},
  referralEntries: 0,
  firstActivity: null,
  lastActivity: null,
});

/**
 * Folds ledger rows into the three cuts the report needs:
 * per-source, per-user and per-month.
 *
 * A `reversal` follows the same accounting as ledger.js's tally(): a positive
 * one unwinds spending, a negative one claws back earnings, and neither is new
 * income.
 */
export function aggregateLedger(rows) {
  const bySource = {};
  const byMonth = {};
  const byUser = {};
  let issued = 0;
  let redeemed = 0;
  let kept = 0;

  for (const row of rows) {
    const delta = Number(row.delta ?? 0);
    const source = String(row.source ?? 'unknown');
    const userId = String(row.userId ?? '');
    const month = monthOf(row.occurredAt);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    kept += 1;

    const s = (bySource[source] ??= { earned: 0, spent: 0, count: 0 });
    const m = (byMonth[month] ??= {});
    const u = (byUser[userId] ??= emptyUser());
    const ms = (m[source] ??= { earned: 0, spent: 0 });

    s.count += 1;
    u.sources[source] = (u.sources[source] ?? 0) + delta;

    if (source === 'reversal') {
      if (delta > 0) {
        u.spent = Math.max(0, u.spent - delta);
        redeemed = Math.max(0, redeemed - delta);
      } else {
        u.earned = Math.max(0, u.earned + delta);
      }
    } else if (delta > 0) {
      s.earned += delta;
      ms.earned += delta;
      u.earned += delta;
      issued += delta;
    } else {
      s.spent += Math.abs(delta);
      ms.spent += Math.abs(delta);
      u.spent += Math.abs(delta);
      redeemed += Math.abs(delta);
    }

    if (source === 'referral' && delta > 0) u.referralEntries += 1;
    if (!u.firstActivity || row.occurredAt < u.firstActivity) u.firstActivity = row.occurredAt;
    if (!u.lastActivity || row.occurredAt > u.lastActivity) u.lastActivity = row.occurredAt;
  }

  return { bySource, byMonth, byUser, issued, redeemed, rows: kept };
}

/** Spread of earnings across users: median, top-10% share, Gini coefficient. */
export function distributionStats(earnedByUser) {
  const values = Object.values(earnedByUser)
    .map((v) => (typeof v === 'number' ? v : v.earned))
    .filter((v) => Number.isFinite(v))
    .sort((a, b) => a - b);

  if (!values.length) {
    return { users: 0, median: 0, top10Share: 0, gini: 0, total: 0 };
  }

  const total = values.reduce((s, v) => s + v, 0);
  const median =
    values.length % 2
      ? values[(values.length - 1) / 2]
      : (values[values.length / 2 - 1] + values[values.length / 2]) / 2;

  // Gini over sorted incomes.
  let cumulative = 0;
  for (let i = 0; i < values.length; i++) cumulative += (i + 1) * values[i];
  const gini = total > 0
    ? (2 * cumulative) / (values.length * total) - (values.length + 1) / values.length
    : 0;

  const topCount = Math.max(1, Math.ceil(values.length * 0.1));
  let topSum = 0;
  for (let i = values.length - topCount; i < values.length; i++) topSum += values[i];
  const top10Share = total > 0 ? topSum / total : 0;

  return {
    users: values.length,
    median,
    top10Share,
    gini: Math.max(0, gini),
    total,
  };
}

/** Buckets the earnings histogram into the bands the report shows. */
export function histogram(earnedByUser) {
  const bands = [0, 1, 51, 151, 501, Infinity];
  const labels = ['0', '1–50', '51–150', '151–500', '500+'];
  const counts = [0, 0, 0, 0, 0];
  for (const v of Object.values(earnedByUser)) {
    const e = typeof v === 'number' ? v : v.earned;
    for (let i = 0; i < labels.length; i++) {
      if (e >= bands[i] && e < bands[i + 1]) {
        counts[i] += 1;
        break;
      }
    }
  }
  return labels.map((label, i) => ({ label, count: counts[i] }));
}

/**
 * Suspicious accounts: >=5 paid referrals, trust score below 40, or at least
 * one unresolved fraud flag. userIds are masked to the first four and last
 * two characters so the report can be shared without exposing accounts.
 */
export function detectSuspicious(users, flags, { referralMin = 5, trustFloor = 40 } = {}) {
  const unresolved = new Set(
    (Array.isArray(flags) ? flags : [])
      .filter((f) => f.resolved !== true)
      .map((f) => String(f.userId ?? '')),
  );

  const out = [];
  for (const [userId, u] of Object.entries(users)) {
    const referrals = u.referralEntries ?? 0;
    const trust = u.trustScore ?? 100;
    const reasons = [];
    if (referrals >= referralMin) reasons.push(`referrals:${referrals}`);
    if (trust < trustFloor) reasons.push(`trust:${trust}`);
    if (unresolved.has(userId)) reasons.push('fraud_flag');
    if (!reasons.length) continue;
    out.push({
      userId: maskUserId(userId),
      reasons,
      earned: u.earned ?? 0,
      referrals,
      trust,
    });
  }
  return out.sort((a, b) => b.earned - a.earned);
}

/** abcd1234efgh -> abcd..gh — enough to recognise, not enough to use. */
export function maskUserId(id) {
  const s = String(id ?? '');
  if (s.length <= 6) return s;
  return `${s.slice(0, 4)}..${s.slice(-2)}`;
}

/**
 * One credit's rupee value, from the live reward catalog: the median of
 * faceValueInr / creditsCost across active rewards that cost at least 50
 * credits (the minimum redemption). Returns per-reward rates too, best first,
 * because those are what users will drain first.
 */
export function creditValueInr(rewards, { fallback = 0.25, minCost = 50 } = {}) {
  const rates = (Array.isArray(rewards) ? rewards : [])
    .filter((r) => r.isActive !== false)
    .filter((r) => Number(r.creditsCost) >= minCost && Number(r.creditsCost) > 0)
    .filter((r) => Number(r.faceValueInr) > 0)
    .map((r) => ({
      title: String(r.title ?? r.$id ?? '?'),
      cost: Number(r.creditsCost),
      faceValueInr: Number(r.faceValueInr),
      rate: Number(r.faceValueInr) / Number(r.creditsCost),
    }))
    .sort((a, b) => b.rate - a.rate);

  if (!rates.length) return { median: fallback, rates, fallback: true };

  const mid = Math.floor(rates.length / 2);
  const median =
    rates.length % 2
      ? rates[mid].rate
      : (rates[mid - 1].rate + rates[mid].rate) / 2;

  return { median, rates, fallback: false };
}

// ---------------------------------------------------------------------------
// Fetch layer (live Appwrite)
// ---------------------------------------------------------------------------

function clientFromEnv() {
  const { APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY } = process.env;
  if (!APPWRITE_ENDPOINT || !APPWRITE_PROJECT_ID || !APPWRITE_API_KEY) {
    throw new Error('Missing APPWRITE_* env vars. Fill in .env first.');
  }
  return new Client()
    .setEndpoint(APPWRITE_ENDPOINT)
    .setProject(APPWRITE_PROJECT_ID)
    .setKey(APPWRITE_API_KEY);
}

/** Pages a collection in $id order, up to [cap] rows. */
async function pageAll(db, col, queries = [], cap = 20000) {
  const rows = [];
  let cursor = null;
  while (rows.length < cap) {
    const q = [...queries, Query.limit(100)];
    if (cursor) q.push(Query.cursorAfter(cursor));
    const res = await db.listDocuments(DB_ID, col, q);
    rows.push(...res.documents);
    if (res.documents.length < 100) break;
    cursor = res.documents[res.documents.length - 1].$id;
  }
  return rows;
}

/** Everything the report needs, in one pass. */
export async function fetchReportData({ cap = 20000 } = {}) {
  const db = new Databases(clientFromEnv());

  const [ledger, profiles, flags, rewards] = await Promise.all([
    pageAll(db, LEDGER, [], cap),
    pageAll(db, PROFILES, [], 20000),
    pageAll(db, FLAGS, [], 20000),
    pageAll(db, REWARDS, [], 500),
  ]);

  const aggregates = aggregateLedger(ledger);

  // Cross-reference the profile fields the ledger does not carry.
  for (const p of profiles) {
    const u = aggregates.byUser[p.userId];
    if (!u) continue;
    u.trustScore = p.trustScore ?? 100;
    u.isBanned = p.isBanned === true;
    u.name = p.name ?? '';
  }

  return {
    aggregates,
    ledgerCount: ledger.length,
    profiles,
    flags,
    rewards,
  };
}

/** Live per-source totals, for a quick console check. */
export async function quickTotals() {
  const { aggregates } = await fetchReportData();
  return aggregates.bySource;
}
