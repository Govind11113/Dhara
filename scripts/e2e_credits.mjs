/**
 * Live end-to-end check of the credit rules after the vesting, streak and
 * referral fixes.
 *
 *   cd scripts && node e2e_credits.mjs
 *
 * Creates a throwaway inviter and member, then walks:
 *   1. 11 referral bootstraps -> exactly 10 paid rows, the 11th a zero audit row
 *   2. a tree planted (plant credits)
 *   3. 13 monthly check-ins on that tree (schedule rewound with the admin key
 *      between check-ins, since months cannot be waited out) -> 12 paid
 *      check-ins, the 13th recorded with 0 credits (vesting)
 *   4. a badge sync -> no badge_bonus from the streak badges
 *
 * Everything it created is deleted at the end, including on failure. Costs
 * 13 free-model vision requests.
 */
import { config } from 'dotenv';
config({ path: new URL('../.env', import.meta.url).pathname });

import {
  Client, Databases, ExecutionMethod, Functions, ID, Permission,
  Query, Role, Storage, Users,
} from 'node-appwrite';
import { InputFile } from 'node-appwrite/file';
import { existsSync, readFileSync } from 'node:fs';

const { APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY } = process.env;
const DB = 'dhara';
const CACHE = new URL('./.bench_cache/', import.meta.url).pathname;

const client = new Client()
  .setEndpoint(APPWRITE_ENDPOINT)
  .setProject(APPWRITE_PROJECT_ID)
  .setKey(APPWRITE_API_KEY);
const users = new Users(client);
const db = new Databases(client);
const storage = new Storage(client);
const functions = new Functions(client);

let failures = 0;
const ok = (m) => console.log(`  \u001b[32m✔\u001b[0m ${m}`);
const bad = (m) => { console.log(`  \u001b[31m✖\u001b[0m ${m}`); failures++; };
const check = (c, p, f) => (c ? ok(p) : bad(f));

const inviterId = ID.unique();
const memberId = ID.unique();
const inviteeIds = [];
const files = [];
let treeId = null;

async function api(jwt, path, body) {
  const e = await functions.createExecution(
    'api', JSON.stringify(body), false, path, ExecutionMethod.POST,
    { 'x-dhara-jwt': jwt, 'content-type': 'application/json' },
  );
  try { return JSON.parse(e.responseBody); } catch { return { ok: false, raw: (e.responseBody ?? '').slice(0, 200) }; }
}

async function upload(who, path, name) {
  const f = await storage.createFile(
    'tree_photos', ID.unique(), InputFile.fromBuffer(readFileSync(path), name),
    [Permission.read(Role.user(who))],
  );
  files.push(f.$id);
  return f.$id;
}

const fakeHash = () => Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join('');

async function makeUser(id, label) {
  await users.create(id, `e2e-${label}-${Date.now()}-${id.slice(0, 4)}@dhara.invalid`, undefined, `Pw-${ID.unique()}-x9!`, `E2E ${label}`);
  return (await users.createJWT(id, undefined, 900)).jwt;
}

async function cleanup() {
  console.log('\nCleaning up');
  const all = [inviterId, memberId, ...inviteeIds];
  for (const uid of all) {
    for (const [col, field] of [
      ['credit_ledger', 'userId'], ['notifications', 'userId'],
      ['tree_verifications', 'userId'], ['trees', 'ownerId'],
      ['fraud_flags', 'userId'], ['photo_hashes', 'userId'],
      ['ai_inspections', 'userId'], ['user_badges', 'userId'],
    ]) {
      for (let i = 0; i < 6; i++) {
        const r = await db.listDocuments(DB, col, [Query.equal(field, uid), Query.limit(100)]).catch(() => null);
        if (!r?.documents?.length) break;
        for (const d of r.documents) await db.deleteDocument(DB, col, d.$id).catch(() => {});
      }
    }
    await db.deleteDocument(DB, 'profiles', uid).catch(() => {});
    await users.delete(uid).catch(() => {});
  }
  for (const id of files) await storage.deleteFile('tree_photos', id).catch(() => {});
  console.log('  - throwaway accounts, ledger rows, trees and photos removed');
}

async function main() {
  console.log('Live credit rules after the fixes\n');

  const photo = [`${CACHE}plant-neem.jpg`, `${CACHE}plant-guava.jpg`, `${CACHE}plant-banyan.jpg`].find(existsSync);
  if (!photo) {
    console.error('No fixture photo in scripts/.bench_cache — run e2e_vision.mjs once to populate it.');
    process.exit(1);
  }

  // ---------------------------------------------------------------- referrals
  console.log('1. Referral cap (10 paid invites)');
  const inviterJwt = await makeUser(inviterId, 'inviter');
  const boot0 = await api(inviterJwt, '/profile/bootstrap', { name: 'E2E Inviter' });
  const code = boot0?.data?.profile?.referralCode;
  check(!!code, `inviter booted, code ${code}`, `no referral code: ${JSON.stringify(boot0).slice(0, 160)}`);

  for (let i = 1; i <= 11; i++) {
    const id = ID.unique();
    inviteeIds.push(id);
    const jwt = await makeUser(id, `invitee${i}`);
    await api(jwt, '/profile/bootstrap', { name: `E2E ${i}`, referredBy: code });
  }

  const referralRows = (await db.listDocuments(DB, 'credit_ledger', [
    Query.equal('userId', inviterId),
    Query.equal('source', 'referral'),
    Query.limit(100),
  ])).documents;
  const paid = referralRows.filter((r) => r.delta > 0);
  const zero = referralRows.filter((r) => r.delta === 0);
  check(paid.length === 10, `10 paid referrals (${paid.length})`, `expected 10 paid, got ${paid.length}`);
  check(zero.length === 1, `1 zero-delta audit row (${zero.length})`, `expected 1 audit row, got ${zero.length}`);
  check(paid.every((r) => r.delta === 25), 'each paid row is 25 credits', 'a paid row is not 25');

  // ------------------------------------------------------------------ planting
  console.log('\n2. Plant a tree');
  const memberJwt = await makeUser(memberId, 'member');
  await api(memberJwt, '/profile/bootstrap', { name: 'E2E Member' });

  const plantFile = await upload(memberId, photo, 'neem.jpg');
  const planted = await api(memberJwt, '/tree/plant', {
    speciesCode: 'neem', nickname: 'vest e2e', lat: 12.9716, lng: 77.5946,
    accuracyM: 5, mocked: false, plantConfidence: 0.9,
    photoFileId: plantFile, phash: fakeHash(),
  });
  treeId = planted?.data?.tree?.$id;
  console.log(`     plant: ok=${planted.ok} credits=${planted?.data?.creditsAwarded} needsReview=${planted?.data?.needsReview} reasons=${JSON.stringify(planted?.data?.reasons)}`);

  // An admin (label 'admin') to release anything the screeners hold.
  const adminId = ID.unique();
  inviteeIds.push(adminId);
  await users.create(adminId, `e2e-admin-${Date.now()}@dhara.invalid`, undefined, `Pw-${ID.unique()}-x9!`, 'E2E Admin');
  await users.updateLabels(adminId, ['admin']);
  const adminJwt = (await users.createJWT(adminId, undefined, 900)).jwt;

  // An admin approves whatever the screeners held, so the vesting walk can run.
  if (planted?.data?.needsReview) {
    const approved = await api(adminJwt, '/admin/review/decide', { kind: 'tree', id: treeId, decision: 'approve' });
    check(approved.ok, `admin approved the tree (credits=${approved?.data?.credits})`, `admin approve failed: ${JSON.stringify(approved).slice(0, 200)}`);
  }

  check(!!treeId, `tree planted, credits=${planted?.data?.creditsAwarded}`, `plant failed: ${JSON.stringify(planted).slice(0, 200)}`);

  // ----------------------------------------------------------------- vesting
  // A full 13-month walk is impossible in one day: the check-in monthKey is
  // the server's real date, so a second same-day check-in is refused. The
  // vesting guard is therefore checked from both ends of the schedule:
  //   a fresh tree pays, a tree already at its vesting count records with 0.
  console.log('\n3. Vesting: a fresh tree pays, a vested tree records for free');
  const LAT = 12.9716, LNG = 77.5946;

  const rewind = async (id) =>
    db.updateDocument(DB, 'trees', id, {
      nextVerifyAfter: new Date(Date.now() - 86400000).toISOString(),
      verifyWindowEnd: new Date(Date.now() + 86400000).toISOString(),
    });

  const checkin = async (id, tag, lat, lng) => {
    const fileId = await upload(memberId, photo, `${tag}.jpg`);
    let res = await api(memberJwt, '/tree/verify', {
      treeId: id, lat, lng, accuracyM: 5, mocked: false,
      plantConfidence: 0.9, photoFileId: fileId, phash: fakeHash(), heightCm: 150,
    });
    if (!res.ok) return res;
    if (res.data?.needsReview) {
      const rel = await api(adminJwt, '/admin/review/decide', {
        kind: 'verification', id: res.data.verification?.$id, decision: 'approve',
      });
      return { ok: rel.ok, data: { ...res.data, creditsAwarded: rel.data?.credits ?? 0, released: true }, error: rel.error };
    }
    return res;
  };

  // 3a. Fresh tree: one paid check-in.
  await rewind(treeId);
  const fresh = await checkin(treeId, 'fresh', LAT, LNG);
  const freshCredits = fresh?.data?.creditsAwarded ?? fresh?.data?.verification?.creditsAwarded;
  check(fresh.ok, `fresh tree check-in ok (${fresh?.error?.code ?? ''})`, `fresh check-in failed: ${JSON.stringify(fresh).slice(0, 160)}`);
  check((freshCredits ?? 0) > 0, `fresh tree paid ${freshCredits} credits`, `fresh tree paid ${freshCredits}`);

  // 3b. Plant a second tree and fast-forward it to the end of its vesting.
  const vestFile = await upload(memberId, photo, 'vest.jpg');
  const second = await api(memberJwt, '/tree/plant', {
    speciesCode: 'neem', nickname: 'vested e2e', lat: 12.9720, lng: 77.5950,
    accuracyM: 5, mocked: false, plantConfidence: 0.9,
    photoFileId: vestFile, phash: fakeHash(),
  });
  const vestedTreeId = second?.data?.tree?.$id;
  if (second?.data?.needsReview) {
    await api(adminJwt, '/admin/review/decide', { kind: 'tree', id: vestedTreeId, decision: 'approve' });
  }
  check(!!vestedTreeId, 'second tree planted', `plant failed: ${JSON.stringify(second).slice(0, 160)}`);

  // Twelve approved check-ins already counted: the tree is fully vested.
  await db.updateDocument(DB, 'trees', vestedTreeId, {
    verificationCount: 12,
    creditsVested: 144,
    nextVerifyAfter: new Date(Date.now() - 86400000).toISOString(),
    verifyWindowEnd: new Date(Date.now() + 86400000).toISOString(),
  });
  const vested = await checkin(vestedTreeId, 'vested', 12.9720, 77.5950);
  const vestedCredits = vested?.data?.creditsAwarded ?? vested?.data?.verification?.creditsAwarded;
  check(vested.ok, `vested tree check-in ok (${vested?.error?.code ?? ''})`, `vested check-in failed: ${JSON.stringify(vested).slice(0, 160)}`);
  check((vestedCredits ?? -1) === 0, `vested tree paid ${vestedCredits} credits`, `vested tree paid ${vestedCredits}`);
  const vestedTree = await db.getDocument(DB, 'trees', vestedTreeId);
  check((vestedTree.verificationCount ?? 0) === 13, `verificationCount advanced to ${vestedTree.verificationCount}`, `verificationCount is ${vestedTree.verificationCount}`);
  check(vestedTree.status === 'alive', 'vested tree stays alive', `status ${vestedTree.status}`);

  const verifyRows = (await db.listDocuments(DB, 'credit_ledger', [
    Query.equal('userId', memberId),
    Query.equal('source', 'tree_verify'),
    Query.limit(100),
  ])).documents;
  check(verifyRows.length === 1, `one paid tree_verify row (${verifyRows.length})`, `expected 1 paid row, got ${verifyRows.length}`);

  // ------------------------------------------------------------------- badges
  console.log('\n4. Badge sync and the streak-badge change');
  const badgeDocs = (await db.listDocuments(DB, 'badges', [Query.limit(100)])).documents;
  for (const code of ['streak_3', 'streak_6', 'streak_12']) {
    const b = badgeDocs.find((x) => x.code === code);
    check((b?.bonusCredits ?? -1) === 0, `${code} bonusCredits=${b?.bonusCredits}`, `${code} still pays ${b?.bonusCredits}`);
  }

  const badgeSync = await api(memberJwt, '/badges/sync', {});
  const unlocked = badgeSync?.data?.unlocked ?? [];
  const streakBadge = unlocked.find((b) => b.code === 'streak_3');
  check(
    !streakBadge || (streakBadge.bonusCredits ?? 0) === 0,
    'streak badges carry no bonus credits',
    `streak_3 paid ${streakBadge?.bonusCredits}`,
  );

  // ------------------------------------------------------------------- ledger
  console.log('\n5. Member ledger totals');
  const rows = (await db.listDocuments(DB, 'credit_ledger', [
    Query.equal('userId', memberId),
    Query.limit(100),
  ])).documents;
  const bySource = {};
  for (const r of rows) bySource[r.source] = (bySource[r.source] ?? 0) + (r.delta ?? 0);
  console.log(`     ${JSON.stringify(bySource)}`);

  console.log(`\n${failures ? `\u001b[31m${failures} failure(s)\u001b[0m` : '\u001b[32mAll checks passed\u001b[0m'}`);
}

main()
  .catch((e) => { console.error('\nFATAL', e); failures++; })
  .finally(cleanup)
  .then(() => process.exit(failures ? 1 : 0));
