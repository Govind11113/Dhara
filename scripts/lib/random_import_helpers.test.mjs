import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LOCATIONS,
  seededRng,
  pickOne,
  pickDistinct,
  randomDateInSeptember,
  checkinDates,
  jitterLatLng,
  randomLocation,
} from './random_import_helpers.mjs';

// ---------------------------------------------------------------------------
// seededRng / pickOne / pickDistinct
// ---------------------------------------------------------------------------

test('seededRng is deterministic for a given seed', () => {
  const a = seededRng(42);
  const b = seededRng(42);
  const seqA = Array.from({ length: 5 }, () => a());
  const seqB = Array.from({ length: 5 }, () => b());
  assert.deepEqual(seqA, seqB);
  assert.ok(seqA.every((v) => v >= 0 && v < 1));
});

test('pickOne always returns an element of the array', () => {
  const rng = seededRng(1);
  for (let i = 0; i < 50; i++) {
    const v = pickOne(['a', 'b', 'c'], rng);
    assert.ok(['a', 'b', 'c'].includes(v));
  }
});

test('pickOne throws on an empty array', () => {
  assert.throws(() => pickOne([]));
});

test('pickDistinct never repeats an element', () => {
  const rng = seededRng(7);
  const picked = pickDistinct([1, 2, 3, 4, 5], 4, rng);
  assert.equal(picked.length, 4);
  assert.equal(new Set(picked).size, 4);
  for (const p of picked) assert.ok([1, 2, 3, 4, 5].includes(p));
});

test('pickDistinct throws when asked for more items than available', () => {
  assert.throws(() => pickDistinct([1, 2], 3));
});

test('pickDistinct with n equal to array length returns every element once', () => {
  const rng = seededRng(3);
  const picked = pickDistinct(['x', 'y', 'z'], 3, rng);
  assert.deepEqual([...picked].sort(), ['x', 'y', 'z']);
});

// ---------------------------------------------------------------------------
// randomDateInSeptember
// ---------------------------------------------------------------------------

test('randomDateInSeptember never falls outside September 1-30', () => {
  const rng = seededRng(99);
  const now = new Date(Date.UTC(2026, 11, 1)); // far future relative to Sep
  for (let i = 0; i < 200; i++) {
    const d = randomDateInSeptember(2026, rng, now);
    assert.equal(d.getUTCFullYear(), 2026);
    assert.equal(d.getUTCMonth(), 8); // September is month index 8
    assert.ok(d.getUTCDate() >= 1 && d.getUTCDate() <= 30);
  }
});

test('randomDateInSeptember is capped at now when now falls inside September', () => {
  const now = new Date(Date.UTC(2026, 8, 10, 3, 0, 0)); // 10 Sep 2026, before noon IST cutoff window
  const rng = () => 0.99; // would pick day 30, which is after `now`
  const d = randomDateInSeptember(2026, rng, now);
  assert.equal(d.getTime(), now.getTime());
});

test('randomDateInSeptember never returns a date after now', () => {
  const now = new Date(Date.UTC(2026, 8, 15, 6, 30, 0));
  const rng = seededRng(5);
  for (let i = 0; i < 100; i++) {
    const d = randomDateInSeptember(2026, rng, now);
    assert.ok(d.getTime() <= now.getTime());
  }
});

// ---------------------------------------------------------------------------
// checkinDates
// ---------------------------------------------------------------------------

test('checkinDates returns both check-ins when now is well after month 2', () => {
  const planted = new Date(Date.UTC(2026, 8, 5, 6, 30, 0)); // 5 Sep
  const now = new Date(Date.UTC(2026, 11, 1));
  const { month1, month2 } = checkinDates(planted, now);
  assert.ok(month1);
  assert.ok(month2);
  assert.equal(month1.getUTCMonth(), 9); // October
  assert.equal(month2.getUTCMonth(), 10); // November
  assert.ok(month1.getTime() > planted.getTime());
  assert.ok(month2.getTime() > month1.getTime());
});

test('checkinDates caps month1 at now and skips month2 when now is before month1 would occur', () => {
  const planted = new Date(Date.UTC(2026, 8, 5, 6, 30, 0));
  const now = new Date(Date.UTC(2026, 8, 20)); // 20 Sep: before October
  const { month1, month2 } = checkinDates(planted, now);
  assert.ok(month1);
  assert.equal(month1.getTime(), now.getTime());
  assert.equal(month2, null);
});

test('checkinDates skips both check-ins when now is before or equal to planting', () => {
  const planted = new Date(Date.UTC(2026, 8, 28, 6, 30, 0));
  const now = new Date(Date.UTC(2026, 8, 28, 6, 30, 0)); // same instant as planting
  const { month1, month2 } = checkinDates(planted, now);
  assert.equal(month1, null);
  assert.equal(month2, null);
});

test('checkinDates caps month2 at now but keeps month1 when now falls between them', () => {
  const planted = new Date(Date.UTC(2026, 8, 5, 6, 30, 0));
  const now = new Date(Date.UTC(2026, 10, 2)); // 2 Nov: after October check-in, before full November point
  const { month1, month2 } = checkinDates(planted, now);
  assert.ok(month1);
  assert.equal(month1.getUTCMonth(), 9);
  assert.ok(month2);
  assert.equal(month2.getTime(), now.getTime());
});

// ---------------------------------------------------------------------------
// jitterLatLng / randomLocation
// ---------------------------------------------------------------------------

function haversineMeters(a, b) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat
    + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinDLng * sinDLng;
  return 2 * R * Math.asin(Math.sqrt(h));
}

test('jitterLatLng stays within the requested bound (with floating-point slack)', () => {
  const rng = seededRng(13);
  const base = { lat: 19.1197, lng: 72.8468 };
  for (let i = 0; i < 200; i++) {
    const jittered = jitterLatLng(base, rng, 100);
    const dist = haversineMeters(base, jittered);
    assert.ok(dist <= 100 + 1e-6, `jitter distance ${dist}m exceeded 100m`);
  }
});

test('randomLocation picks one of the three known locations and stays within ~150m of it', () => {
  const rng = seededRng(21);
  for (let i = 0; i < 100; i++) {
    const loc = randomLocation(rng, 100);
    const known = LOCATIONS.find((l) => l.key === loc.key);
    assert.ok(known, `unknown location key ${loc.key}`);
    assert.equal(loc.addressLabel, known.addressLabel);
    const dist = haversineMeters(known, loc);
    assert.ok(dist <= 150, `location drifted ${dist}m from its base`);
  }
});

test('LOCATIONS contains exactly Andheri, Virar, and Vasai', () => {
  assert.deepEqual(LOCATIONS.map((l) => l.key).sort(), ['andheri', 'vasai', 'virar']);
});
