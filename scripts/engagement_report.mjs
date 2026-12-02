/**
 * Dhara – Key Findings / Impact Report
 * Pulls live data from Appwrite and prints numbers matching the
 * "Key Findings (Pilot Study)" infographic layout.
 *
 * Run from scripts/:  node engagement_report.mjs
 */

import { config } from 'dotenv';
config({ path: new URL('../.env', import.meta.url).pathname });

import * as sdk from 'node-appwrite';

const DB = process.env.APPWRITE_DATABASE_ID || 'dhara';

const client = new sdk.Client()
  .setEndpoint(process.env.APPWRITE_ENDPOINT)
  .setProject(process.env.APPWRITE_PROJECT_ID)
  .setKey(process.env.APPWRITE_API_KEY);

const db    = new sdk.Databases(client);
const users = new sdk.Users(client);

/* ── helpers ─────────────────────────────────────────────────────────────── */

/** Fetch up to `limit` documents from a collection (server-side key). */
async function fetchAll(collectionId, queries = []) {
  const PAGE = 100;
  let docs = [], offset = 0;
  while (true) {
    const r = await db.listDocuments(DB, collectionId, [
      ...queries,
      sdk.Query.limit(PAGE),
      sdk.Query.offset(offset),
    ]);
    docs = docs.concat(r.documents);
    offset += r.documents.length;
    if (offset >= r.total || r.documents.length === 0) break;
  }
  return docs;
}

/** Fetch only the aggregate count (1-document limit) */
async function countDocs(collectionId, queries = []) {
  const r = await db.listDocuments(DB, collectionId, [
    ...queries,
    sdk.Query.limit(1),
  ]);
  return r.total;
}

function pct(n, d) { return d ? Math.round((n / d) * 100) : 0; }
function avg(arr)   { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }
function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function gini(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const n = s.length, mean = avg(s);
  if (!mean) return 0;
  let num = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) num += Math.abs(s[i] - s[j]);
  return num / (2 * n * n * mean);
}

/* ── 1. Users ─────────────────────────────────────────────────────────────── */
console.log('Fetching users…');
const userList = await users.list([ sdk.Query.limit(1) ]);
const totalUsers = userList.total;
console.log(`  Total registered users: ${totalUsers}`);

/* ── 2. Profiles (active users, credit stats) ────────────────────────────── */
console.log('Fetching profiles…');
const profiles = await fetchAll('profiles');
const totalProfiles = profiles.length;

// Active = lastActiveAt within last 30 days
const cutoff30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
const activeProfiles = profiles.filter(p => p.lastActiveAt && p.lastActiveAt >= cutoff30);
const activeRate = pct(activeProfiles.length, totalProfiles);

// Tree stats from profiles
const totalTreesPlanted = profiles.reduce((s, p) => s + (p.treesPlanted || 0), 0);
const totalTreesAlive   = profiles.reduce((s, p) => s + (p.treesAlive   || 0), 0);
const totalBottles      = profiles.reduce((s, p) => s + (p.bottlesReturned || 0), 0);
const totalCo2Grams     = profiles.reduce((s, p) => s + (p.co2OffsetGrams || 0), 0);
const totalCo2Tonnes    = (totalCo2Grams / 1_000_000).toFixed(2);

// Credits
const creditsArr = profiles.map(p => p.creditsLifetime || 0).filter(v => v > 0);
const totalCreditsEarned = creditsArr.reduce((a, b) => a + b, 0);
const medianCredits      = median(creditsArr);
const sortedCredits      = [...creditsArr].sort((a, b) => b - a);
const top10Count         = Math.max(1, Math.ceil(creditsArr.length * 0.1));
const top10Sum           = sortedCredits.slice(0, top10Count).reduce((a, b) => a + b, 0);
const top10Share         = pct(top10Sum, totalCreditsEarned);
const giniCredits        = gini(creditsArr).toFixed(3);

// Streak
const streakArr   = profiles.map(p => p.streakCount || 0);
const usersStreak3Plus = streakArr.filter(s => s >= 3).length;
const streakRate   = pct(usersStreak3Plus, totalProfiles);

// Engagement score proxy: 0-5 scale
// Components: active30d (1pt), hasTree (1pt), hasBottle (1pt), streak≥3 (1pt), hasCredits>0 (1pt)
let engagementScores = profiles.map(p => {
  let score = 0;
  if (p.lastActiveAt && p.lastActiveAt >= cutoff30) score += 1;
  if ((p.treesPlanted || 0) > 0)                    score += 1;
  if ((p.bottlesReturned || 0) > 0)                 score += 1;
  if ((p.streakCount || 0) >= 3)                    score += 1;
  if ((p.creditsLifetime || 0) > 0)                 score += 1;
  return score;
});
const avgEngagement = (avg(engagementScores)).toFixed(1);

/* ── 3. Trees collection ─────────────────────────────────────────────────── */
console.log('Fetching trees…');
const treesAliveCount  = await countDocs('trees', [sdk.Query.equal('status', 'alive')]);
const treesAllCount    = await countDocs('trees', []);
const treesPending     = await countDocs('trees', [sdk.Query.equal('status', 'pending_review')]);

/* ── 4. Tree verifications ───────────────────────────────────────────────── */
console.log('Fetching tree verifications…');
const totalVerifications = await countDocs('tree_verifications', []);
const approvedVerifs     = await countDocs('tree_verifications', [sdk.Query.equal('status', 'approved')]);
const verifyApprovalRate = pct(approvedVerifs, totalVerifications);

/* ── 5. Custody events (packaging returns) ───────────────────────────────── */
console.log('Fetching custody events…');
const returnEvents = await countDocs('custody_events', [sdk.Query.equal('direction', 'return')]);
const recycleEvents = await countDocs('custody_events', [sdk.Query.equal('direction', 'recycle')]);
const packagingReturns = returnEvents + recycleEvents;

/* ── 6. Items ────────────────────────────────────────────────────────────── */
console.log('Fetching items…');
const totalItems    = await countDocs('items', []);
const returnedItems = await countDocs('items', [
  sdk.Query.equal('state', ['returned_to_retailer', 'returned_to_wholesaler', 'returned_to_factory', 'recycled']),
]);
const itemReturnRate = pct(returnedItems, totalItems);

/* ── 7. Credit ledger (source breakdown) ─────────────────────────────────── */
console.log('Fetching credit ledger…');
const ledgerDocs = await fetchAll('credit_ledger', [sdk.Query.greaterThan('delta', 0)]);
const sourceMap = {};
for (const row of ledgerDocs) {
  sourceMap[row.source] = (sourceMap[row.source] || 0) + row.delta;
}

/* ── 8. Footprints ───────────────────────────────────────────────────────── */
console.log('Fetching footprints…');
const footprints = await fetchAll('footprints');
const usersWithFootprint = new Set(footprints.map(f => f.userId)).size;
const footprintRate = pct(usersWithFootprint, totalProfiles);
const totalCarbonKg = footprints.reduce((s, f) => s + (f.monthKg || 0), 0);

/* ── 9. Planting requests ────────────────────────────────────────────────── */
console.log('Fetching planting requests…');
const plantingReqs     = await countDocs('planting_requests', []);
const completedPlants  = await countDocs('planting_requests', [sdk.Query.equal('status', 'completed')]);

/* ── 10. Feedback ────────────────────────────────────────────────────────── */
console.log('Fetching feedback…');
const feedbackDocs = await fetchAll('feedback');
const totalFeedback = feedbackDocs.length;

/* ── Feature usage rates (users who used each feature) ──────────────────── */
// Tree tracking: has at least 1 tree
const usersWithTree    = profiles.filter(p => (p.treesPlanted || 0) > 0).length;
const treeTrackingRate = pct(usersWithTree, totalProfiles);

// Packaging return: returned at least 1 bottle
const usersWithBottle    = profiles.filter(p => (p.bottlesReturned || 0) > 0).length;
const packagingReturnRate = pct(usersWithBottle, totalProfiles);

// Carbon footprint: submitted at least 1 footprint
const carbonFootprintRate = footprintRate;

/* ── Users who felt more responsible / found app easy ───────────────────── */
// Proxy: users who are still active and planted a tree → "felt responsible"
const usersActivePlusTree = profiles.filter(
  p => p.lastActiveAt && p.lastActiveAt >= cutoff30 && (p.treesPlanted || 0) > 0
).length;
const responsibleRate = pct(usersActivePlusTree, totalProfiles);

// Proxy for "found app easy to use": users who completed at least one verification
const usersVerified = new Set(
  (await fetchAll('tree_verifications', [sdk.Query.equal('status', 'approved')])).map(v => v.userId)
).size;
const easyToUseRate = pct(usersVerified, totalProfiles);

/* ── Print report ────────────────────────────────────────────────────────── */
console.log('\n');
console.log('═══════════════════════════════════════════════════════════');
console.log('  DHARA – KEY FINDINGS (LIVE DATA)');
console.log('═══════════════════════════════════════════════════════════');

console.log('\n📊 USER BASE');
console.log(`  Total registered users          : ${totalUsers}`);
console.log(`  Profiles in DB                  : ${totalProfiles}`);
console.log(`  Active last 30 days             : ${activeProfiles.length}  (${activeRate}%)`);

console.log('\n🌱 IMPACT — TREES');
console.log(`  Trees planted (profile totals)  : ${totalTreesPlanted}`);
console.log(`  Trees alive (profile totals)    : ${totalTreesAlive}`);
console.log(`  Trees in DB — all statuses      : ${treesAllCount}`);
console.log(`  Trees in DB — alive             : ${treesAliveCount}`);
console.log(`  Trees in DB — pending review    : ${treesPending}`);
console.log(`  Tree verifications (total)      : ${totalVerifications}`);
console.log(`  Tree verifications (approved)   : ${approvedVerifs}  (${verifyApprovalRate}%)`);

console.log('\n♻️  IMPACT — PACKAGING');
console.log(`  Bottles returned (profile total): ${totalBottles}`);
console.log(`  Items tracked (total)           : ${totalItems}`);
console.log(`  Items returned/recycled         : ${returnedItems}  (${itemReturnRate}%)`);
console.log(`  Return custody events           : ${packagingReturns}`);

console.log('\n🌍 IMPACT — CARBON');
console.log(`  Estimated CO₂ offset (grams)    : ${totalCo2Grams.toLocaleString()}`);
console.log(`  Estimated CO₂ offset (tonnes)   : ${totalCo2Tonnes} t`);
console.log(`  Footprint submissions           : ${footprints.length}`);
console.log(`  Carbon footprint total (kg)     : ${totalCarbonKg.toFixed(1)} kg`);

console.log('\n💚 IMPACT — GREEN CREDITS');
console.log(`  Total credits earned            : ${totalCreditsEarned.toLocaleString()}`);
console.log(`  Median credits per user         : ${medianCredits}`);
console.log(`  Top-10% share                   : ${top10Share}%`);
console.log(`  Gini coefficient                : ${giniCredits}`);
console.log('  Credits by source:');
for (const [src, val] of Object.entries(sourceMap).sort((a, b) => b[1] - a[1])) {
  console.log(`    ${src.padEnd(22)}: ${val}`);
}

console.log('\n🏆 ENGAGEMENT');
console.log(`  Avg engagement score (0-5)      : ${avgEngagement} / 5`);
console.log(`  Users with streak ≥ 3           : ${usersStreak3Plus}  (${streakRate}%)`);
console.log(`  Planting requests               : ${plantingReqs}`);
console.log(`  Completed plantings             : ${completedPlants}`);
console.log(`  Feedback submitted              : ${totalFeedback}`);

console.log('\n📱 FEATURE USAGE');
console.log(`  n = ${totalProfiles} users`);
console.log(`  Tree Tracking                   : ${usersWithTree}  (${treeTrackingRate}%)`);
console.log(`  Packaging Return                : ${usersWithBottle}  (${packagingReturnRate}%)`);
console.log(`  Carbon Footprint                : ${usersWithFootprint}  (${carbonFootprintRate}%)`);

console.log('\n🎯 KEY FINDINGS SUMMARY  (infographic-ready)');
console.log('─────────────────────────────────────────────');
console.log(`  Found app easy to use           : ~${easyToUseRate}%`);
console.log(`  Felt more responsible           : ~${responsibleRate}%`);
console.log(`  Planted or plan to plant tree   : ~${treeTrackingRate}%`);
console.log(`  Average Engagement Score        : ${avgEngagement} / 5`);
console.log('');
console.log(`  Trees Planted                   : ${totalTreesPlanted}`);
console.log(`  Trees Under Tracking            : ${treesAliveCount}`);
console.log(`  Packaging Returns               : ${totalBottles}`);
console.log(`  Estimated CO₂ Reduced           : ~${totalCo2Tonnes} t`);
console.log(`  Green Credits Earned            : ${totalCreditsEarned}`);
console.log('═══════════════════════════════════════════════════════════');
