/**
 * Back-enters 4 real tree histories (one planting + two monthly check-ins
 * each) for a presentation, using the photos under ../plant 4/. Each tree is
 * assigned to a different random real user account, a random date in
 * Sep-Nov (never in the future), and a random location among Andheri, Virar
 * and Vasai.
 *
 *   cd scripts && node import_random_trees.mjs                # dry run
 *   cd scripts && node import_random_trees.mjs --seed 42       # reproducible dry run
 *   cd scripts && node import_random_trees.mjs --apply         # writes
 *   cd scripts && node import_random_trees.mjs --apply --seed 42
 *
 * Idempotent: every document and ledger key is derived from the user id and
 * plant key, so a second --apply changes nothing. Dates in the future are
 * refused. Always review the dry-run JSON plan before running --apply.
 *
 * Records are marked aiModel='manual-import' and carry a ledger note saying
 * they were back-entered, matching import_plant_history.mjs.
 */
import { config } from 'dotenv';
config({ path: new URL('../.env', import.meta.url).pathname });

import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Client, Databases, Storage, Users, Query, Permission, Role,
} from 'node-appwrite';
import { InputFile } from 'node-appwrite/file';
import { DB_ID } from './schema.mjs';
import { discoverPlantFolders } from './lib/plant_folders.mjs';
import {
  seededRng, pickDistinct, randomDateInSeptember, checkinDates, randomLocation,
} from './lib/random_import_helpers.mjs';

import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const APPLY = process.argv.includes('--apply');
const seedArgIdx = process.argv.indexOf('--seed');
let SEED = seedArgIdx !== -1 ? Number(process.argv[seedArgIdx + 1]) : null;

const rootArgIdx = process.argv.indexOf('--root');
const PLANT_ROOT_NAME = rootArgIdx !== -1 ? process.argv[rootArgIdx + 1] : 'plant 4';
const PLANT_ROOT = fileURLToPath(new URL(`../${PLANT_ROOT_NAME}`, import.meta.url));
const YEAR = new Date().getUTCFullYear();
const HEIGHT_CM = 25;
const SPECIES = { code: 'other', name: 'Other' };

// --apply must be reproducible across invocations so re-running it is a true
// no-op (idempotent), matching import_plant_history.mjs's guarantee. Random
// user/date/location picks are only safe to redo identically under a fixed
// seed, so --apply without --seed would silently create a brand new, extra
// batch of trees on every re-run instead of recognizing the first one.
//
// To make this safe without forcing the caller to remember a seed: the seed
// used for the first successful --apply (or dry run) is cached in
// .random_trees_seed.<root>.json next to this script, namespaced per --root
// so different photo batches don't share or clobber each other's seed.
// Later --apply runs reuse it unless a different --seed is explicitly passed.
const SEED_CACHE_PATH = new URL(`./.random_trees_seed.${PLANT_ROOT_NAME.replace(/[^a-z0-9]+/gi, '_')}.json`, import.meta.url);
if (APPLY) {
  if (SEED === null && existsSync(SEED_CACHE_PATH)) {
    SEED = JSON.parse(readFileSync(SEED_CACHE_PATH, 'utf8')).seed;
    console.log(`No --seed given; reusing cached seed ${SEED} from a previous run so --apply stays idempotent.`);
  }
  if (SEED === null) {
    SEED = Math.floor(Math.random() * 2 ** 31);
    console.log(`No --seed given and no cached seed found; generated seed ${SEED} and caching it for future idempotent re-runs.`);
  }
  writeFileSync(SEED_CACHE_PATH, JSON.stringify({ seed: SEED, cachedAt: new Date().toISOString() }, null, 2));
}
const rng = SEED !== null ? seededRng(SEED) : Math.random;

const BUCKET = 'tree_photos';
const COL = {
  trees: 'trees', verifications: 'tree_verifications', ledger: 'credit_ledger',
  profiles: 'profiles', species: 'species', config: 'app_config',
};

const client = new Client()
  .setEndpoint(process.env.APPWRITE_ENDPOINT)
  .setProject(process.env.APPWRITE_PROJECT_ID)
  .setKey(process.env.APPWRITE_API_KEY);
const users = new Users(client);
const databases = new Databases(client);
const storage = new Storage(client);

const sha = (s) => createHash('sha1').update(s).digest('hex');
const exists = async (fn) => {
  try { return await fn(); } catch (e) { if (e.code === 404) return null; throw e; }
};

function geohash(lat, lng, precision = 9) {
  const B = '0123456789bcdefghjkmnpqrstuvwxyz';
  let latMin = -90, latMax = 90, lngMin = -180, lngMax = 180;
  let hash = '', isLng = true, bit = 0, ch = 0;
  while (hash.length < precision) {
    if (isLng) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) { ch = (ch << 1) | 1; lngMin = mid; } else { ch <<= 1; lngMax = mid; }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) { ch = (ch << 1) | 1; latMin = mid; } else { ch <<= 1; latMax = mid; }
    }
    isLng = !isLng;
    if (++bit === 5) { hash += B[ch]; bit = 0; ch = 0; }
  }
  return hash;
}

/**
 * Task 3: paginated, filtered list of eligible real user accounts: no
 * admin/ngo label, has a profiles doc, and is not banned.
 */
async function listEligibleUsers() {
  const eligible = [];
  let offset = 0;
  const limit = 100;
  for (;;) {
    const page = await users.list([Query.limit(limit), Query.offset(offset)]);
    for (const u of page.users) {
      const labels = u.labels ?? [];
      if (labels.includes('admin') || labels.includes('ngo')) continue;
      const profile = await exists(() => databases.getDocument(DB_ID, COL.profiles, u.$id));
      if (!profile) continue;
      if (profile.isBanned === true) continue;
      eligible.push({ id: u.$id, email: u.email, profile });
    }
    offset += page.users.length;
    if (offset >= page.total || page.users.length === 0) break;
  }
  return eligible;
}

async function main() {
  const now = new Date();

  // --- Task 2: discover + validate the plant photo folders ---------------
  const plants = discoverPlantFolders(PLANT_ROOT);
  const numTrees = plants.length;
  if (numTrees === 0) {
    throw new Error(`No plant folders found under ${PLANT_ROOT}`);
  }

  // --- Task 3: find eligible real accounts, pick N distinct ones ---------
  const eligible = await listEligibleUsers();
  console.log(`Eligible accounts (no admin/ngo label, has profile, not banned): ${eligible.length}`);
  if (eligible.length < numTrees) {
    throw new Error(`Need ${numTrees} distinct eligible accounts, only found ${eligible.length}`);
  }
  const chosenUsers = pickDistinct(eligible, numTrees, rng);

  // --- Config shared by all trees -----------------------------------------
  const species = await exists(() => databases.getDocument(DB_ID, COL.species, SPECIES.code));
  if (!species) throw new Error("Species 'other' is not seeded. Run: cd scripts && npm run seed");

  const cfgRows = (await databases.listDocuments(DB_ID, COL.config, [Query.limit(200)])).documents;
  const cfg = Object.fromEntries(cfgRows.map((r) => {
    let v = r.value;
    try { v = JSON.parse(r.value); } catch { /* plain string */ }
    return [r.key, v];
  }));
  const plantCredits = Number(cfg['tree.plant_credits'] ?? 5);
  const perVerify = Number(species.creditsPerVerification ?? cfg['tree.credits_per_verification'] ?? 10);
  const vestingMonths = Number(cfg['tree.vesting_months'] ?? 12);
  const co2Per = Math.round(Number(species.co2PerYearGrams ?? 18000) / 12);

  // --- Task 4: assemble the full plan for each of the 4 trees ------------
  const perm = (uid) => [Permission.read(Role.user(uid))];

  const treePlans = plants.map((plant, i) => {
    const user = chosenUsers[i];
    const uid = user.id;
    const loc = randomLocation(rng, 100);

    const plantedAt = randomDateInSeptember(YEAR, rng, now);
    const { month1, month2 } = checkinDates(plantedAt, now);
    const checkins = [];
    if (month1) checkins.push({ slot: 'month1', monthKey: isoMonthKey(month1), at: month1, file: plant.files.month1 });
    if (month2) checkins.push({ slot: 'month2', monthKey: isoMonthKey(month2), at: month2, file: plant.files.month2 });

    const treeId = `rimp_${sha(`${PLANT_ROOT_NAME}:${uid}:${plant.plantKey}`).slice(0, 28)}`;
    const fileIdFor = (file) => `rimp_${sha(`${PLANT_ROOT_NAME}:${uid}:${plant.plantKey}:${basename(file.path)}`).slice(0, 28)}`;
    const verifyIdFor = (c) => `rimpv_${sha(`${treeId}:${c.monthKey}`).slice(0, 28)}`;

    const last = checkins.length ? checkins[checkins.length - 1] : { at: plantedAt };
    const nextOpen = new Date(last.at); nextOpen.setUTCMonth(nextOpen.getUTCMonth() + 1);
    const nextClose = new Date(nextOpen); nextClose.setUTCDate(nextClose.getUTCDate() + 7);

    const skipped = [];
    if (!month1) skipped.push('month1 (now is too close to planting date)');
    if (month1 && !month2) skipped.push('month2 (now is too close to month1 check-in)');

    return {
      plantKey: plant.plantKey,
      user: { id: uid, email: user.email, creditsBefore: user.profile.creditsAvailable ?? 0 },
      location: loc,
      skippedCheckins: skipped,
      tree: {
        $id: treeId, ownerId: uid, speciesCode: SPECIES.code, speciesName: SPECIES.name,
        lat: loc.lat, lng: loc.lng, addressLabel: loc.addressLabel,
        plantedAt: plantedAt.toISOString(), status: 'alive',
        verificationCount: checkins.length, heightCm: HEIGHT_CM,
        creditsVested: perVerify * checkins.length, vestingMonths,
        lastVerifiedAt: checkins.length ? last.at.toISOString() : null,
        nextVerifyAfter: nextOpen.toISOString(),
        plantPhotoFileId: fileIdFor(plant.files.plant), aiModel: 'manual-import',
      },
      verifications: checkins.map((c) => ({
        $id: verifyIdFor(c), monthKey: c.monthKey, photoFileId: fileIdFor(c.file),
        verifiedAt: c.at.toISOString(), status: 'approved',
        creditsAwarded: perVerify, heightCm: HEIGHT_CM, aiModel: 'manual-import',
      })),
      ledger: [
        { key: `rimport:tree_plant:${treeId}`, delta: plantCredits, source: 'tree_plant', at: plantedAt },
        ...checkins.map((c) => ({
          key: `rimport:tree_verify:${treeId}:${c.monthKey}`, delta: perVerify,
          source: 'tree_verify', at: c.at, refId: verifyIdFor(c),
        })),
      ],
      files: [
        { id: fileIdFor(plant.files.plant), path: plant.files.plant.path, bytes: plant.files.plant.bytes },
        ...checkins.map((c) => ({ id: fileIdFor(c.file), path: c.file.path, bytes: c.file.bytes })),
      ],
      totalCredits: plantCredits + perVerify * checkins.length,
    };
  });

  console.log(JSON.stringify({ seed: SEED, generatedAt: now.toISOString(), trees: treePlans }, null, 2));

  if (!APPLY) {
    console.log('\nDRY RUN: nothing was written. Review the plan above, then re-run with --apply to write.');
    return;
  }

  // --- Task 5: apply --------------------------------------------------
  for (const plan of treePlans) {
    const uid = plan.user.id;
    const p = perm(uid);
    console.log(`\n=== ${plan.plantKey} -> ${plan.user.email} ===`);

    // 1. Photos
    for (const f of plan.files) {
      if (await exists(() => storage.getFile(BUCKET, f.id))) continue;
      await storage.createFile(BUCKET, f.id, InputFile.fromPath(f.path, basename(f.path)), p);
      console.log('uploaded', basename(f.path), '->', f.id);
    }

    // 2. Planting
    const treeDoc = {
      ownerId: uid, speciesCode: plan.tree.speciesCode, speciesName: plan.tree.speciesName, nickname: '',
      lat: plan.tree.lat, lng: plan.tree.lng, geohash: geohash(plan.tree.lat, plan.tree.lng, 9),
      accuracyM: 5, addressLabel: plan.tree.addressLabel,
      plantPhotoFileId: plan.tree.plantPhotoFileId, plantPhash: '',
      plantedAt: plan.tree.plantedAt, status: 'alive', rejectReason: '',
      verificationCount: plan.tree.verificationCount, consecutiveMisses: 0, heightCm: HEIGHT_CM,
      creditsVested: plan.tree.creditsVested, creditsPending: 0, vestingMonths: plan.tree.vestingMonths,
      nextVerifyAfter: plan.tree.nextVerifyAfter,
      verifyWindowEnd: new Date(new Date(plan.tree.nextVerifyAfter).getTime() + 7 * 86400000).toISOString(),
      lastVerifiedAt: plan.tree.lastVerifiedAt ?? plan.tree.plantedAt,
      mockLocationDetected: false, deviceIntegrityOk: true,
      markerCode: `DT-IMP${sha(plan.tree.$id).slice(0, 5).toUpperCase()}`,
      aiVerdict: 'Back-entered import of real photos; not verified by the vision model.',
      aiConfidence: 0, aiModel: 'manual-import',
    };
    if (!(await exists(() => databases.getDocument(DB_ID, COL.trees, plan.tree.$id)))) {
      await databases.createDocument(DB_ID, COL.trees, plan.tree.$id, treeDoc, p);
      console.log('created tree', plan.tree.$id);
    }

    // 3. Check-ins
    for (const v of plan.verifications) {
      if (await exists(() => databases.getDocument(DB_ID, COL.verifications, v.$id))) continue;
      await databases.createDocument(DB_ID, COL.verifications, v.$id, {
        treeId: plan.tree.$id, userId: uid, monthKey: v.monthKey, photoFileId: v.photoFileId, phash: '',
        lat: plan.tree.lat, lng: plan.tree.lng, accuracyM: 5, distanceM: 0, labels: '[]', plantConfidence: 1,
        heightCm: HEIGHT_CM, status: 'approved', rejectReason: '', creditsAwarded: v.creditsAwarded,
        mockLocationDetected: false, deviceIntegrityOk: true, phashDistanceToNearest: 64,
        aiVerdict: 'Back-entered import of real photos; not verified by the vision model.',
        aiConfidence: 0, aiModel: 'manual-import', verifiedAt: v.verifiedAt,
      }, p);
      console.log('created check-in', v.monthKey);
    }

    // 4. Ledger first (the unique key is the guard), then cached profile totals.
    let profile = await databases.getDocument(DB_ID, COL.profiles, uid);
    let applied = 0;
    for (const row of plan.ledger) {
      const balanceAfter = (profile.creditsAvailable ?? 0) + row.delta;
      try {
        await databases.createDocument(DB_ID, COL.ledger, 'unique()', {
          userId: uid, delta: row.delta, balanceAfter, source: row.source,
          refId: row.refId ?? plan.tree.$id, idempotencyKey: row.key,
          note: 'Back-entered import of real plant photos',
          occurredAt: new Date(row.at).toISOString(),
        }, p);
      } catch (e) {
        if (e.code === 409) { console.log('ledger already has', row.key); continue; }
        throw e;
      }
      const lifetime = (profile.creditsLifetime ?? 0) + row.delta;
      const xp = (profile.xp ?? 0) + row.delta;
      const patch = { creditsAvailable: balanceAfter, creditsLifetime: lifetime, xp };
      if (row.source === 'tree_plant') {
        patch.treesPlanted = (profile.treesPlanted ?? 0) + 1;
        patch.treesAlive = (profile.treesAlive ?? 0) + 1;
      } else {
        patch.co2OffsetGrams = (profile.co2OffsetGrams ?? 0) + co2Per;
      }
      profile = await databases.updateDocument(DB_ID, COL.profiles, uid, patch);
      applied += row.delta;
    }
    if (plan.verifications.length) {
      const lastAt = plan.verifications[plan.verifications.length - 1].verifiedAt;
      if (!profile.lastVerifyAt || new Date(profile.lastVerifyAt) < new Date(lastAt)) {
        await databases.updateDocument(DB_ID, COL.profiles, uid, {
          lastVerifyAt: lastAt,
          streakCount: Math.max(profile.streakCount ?? 0, plan.verifications.length),
          longestStreak: Math.max(profile.longestStreak ?? 0, plan.verifications.length),
        });
      }
    }
    console.log(`Credits added this run for ${plan.user.email}: ${applied}`);
  }
  console.log('\nDone.');
}

function isoMonthKey(d) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
