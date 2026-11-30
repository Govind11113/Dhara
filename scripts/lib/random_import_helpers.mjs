/**
 * Pure, dependency-free helpers for randomized back-dated tree imports.
 * Every function that touches randomness takes an injectable `rng` (a
 * zero-arg function returning a float in [0, 1), defaulting to Math.random)
 * so behaviour is deterministic and testable under a seeded rng.
 */

export const LOCATIONS = [
  {
    key: 'andheri',
    lat: 19.1197,
    lng: 72.8468,
    addressLabel: 'Andheri East, Mumbai, Maharashtra',
  },
  {
    key: 'virar',
    lat: 19.4559,
    lng: 72.8112,
    addressLabel: 'Virar, Palghar, Maharashtra',
  },
  {
    key: 'vasai',
    lat: 19.3919,
    lng: 72.8397,
    addressLabel: 'Vasai, Palghar, Maharashtra',
  },
];

/** Mulberry32: a tiny, fast, seedable PRNG. Returns a zero-arg rng function. */
export function seededRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One random element of a non-empty array. */
export function pickOne(array, rng = Math.random) {
  if (!array.length) throw new Error('pickOne: array is empty');
  return array[Math.floor(rng() * array.length)];
}

/** n distinct random elements of array, order randomized. Throws if n > array.length. */
export function pickDistinct(array, n, rng = Math.random) {
  if (n > array.length) {
    throw new Error(`pickDistinct: cannot pick ${n} distinct items from ${array.length}`);
  }
  const pool = [...array];
  const out = [];
  for (let i = 0; i < n; i++) {
    const idx = Math.floor(rng() * pool.length);
    out.push(pool[idx]);
    pool.splice(idx, 1);
  }
  return out;
}

/**
 * A random Date at noon IST on a random day in September of `year`.
 * Capped to `now` if September would otherwise be in the future (i.e. if
 * `now` itself falls inside that September); never returns a date after now.
 */
export function randomDateInSeptember(year, rng = Math.random, now = new Date()) {
  const day = 1 + Math.floor(rng() * 30); // 1..30
  // Noon IST == 06:30 UTC.
  const candidate = new Date(Date.UTC(year, 8, day, 6, 30, 0));
  return candidate.getTime() > now.getTime() ? new Date(now.getTime()) : candidate;
}

/**
 * Given a planting Date, returns the two monthly check-in dates (same day-of
 * month, +1 and +2 months), each capped at `now`. If capping would make a
 * check-in equal to or earlier than the previous milestone (planting for
 * month1, month1 for month2), that check-in is skipped (set to null) rather
 * than fabricated.
 */
export function checkinDates(plantedAt, now = new Date()) {
  const addMonths = (d, months) => {
    const r = new Date(d.getTime());
    r.setUTCMonth(r.getUTCMonth() + months);
    return r;
  };

  const rawMonth1 = addMonths(plantedAt, 1);
  const month1 = rawMonth1.getTime() > now.getTime() ? new Date(now.getTime()) : rawMonth1;
  const month1Valid = month1.getTime() > plantedAt.getTime();

  const rawMonth2 = addMonths(plantedAt, 2);
  const month2Capped = rawMonth2.getTime() > now.getTime() ? new Date(now.getTime()) : rawMonth2;
  const prevMilestone = month1Valid ? month1 : plantedAt;
  const month2Valid = month2Capped.getTime() > prevMilestone.getTime();

  return {
    month1: month1Valid ? month1 : null,
    month2: month2Valid ? month2Capped : null,
  };
}

/**
 * Jitters a {lat, lng} point by up to `meters` (default 100) in a random
 * direction, approximating a local flat-earth offset (fine at this scale).
 */
export function jitterLatLng(base, rng = Math.random, meters = 100) {
  const distance = rng() * meters;
  const bearing = rng() * 2 * Math.PI;
  const dLat = (distance * Math.cos(bearing)) / 111320; // metres per degree latitude
  const metersPerDegreeLng = 111320 * Math.cos((base.lat * Math.PI) / 180);
  const dLng = (distance * Math.sin(bearing)) / metersPerDegreeLng;
  return { lat: base.lat + dLat, lng: base.lng + dLng };
}

/** Picks a random location from LOCATIONS and jitters it. */
export function randomLocation(rng = Math.random, meters = 100) {
  const base = pickOne(LOCATIONS, rng);
  const { lat, lng } = jitterLatLng(base, rng, meters);
  return { key: base.key, addressLabel: base.addressLabel, lat, lng };
}
