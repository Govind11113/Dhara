import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { discoverPlantFolders, MAX_PHOTO_BYTES } from './plant_folders.mjs';

function makeTempRoot() {
  return mkdtempSync(join(tmpdir(), 'plant-folders-test-'));
}

function writePlant(root, name, sizes = [10, 10, 10]) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  ['1.png', '2.png', '3.png'].forEach((file, i) => {
    writeFileSync(join(dir, file), Buffer.alloc(sizes[i], 1));
  });
  return dir;
}

test('discovers all plant folders with their three photo slots, sorted by name', () => {
  const root = makeTempRoot();
  try {
    writePlant(root, 'Neem plant');
    writePlant(root, 'Mango plant');
    const found = discoverPlantFolders(root);
    assert.deepEqual(found.map((f) => f.plantKey), ['Mango plant', 'Neem plant']);
    for (const entry of found) {
      assert.ok(entry.files.plant.path.endsWith('1.png'));
      assert.ok(entry.files.month1.path.endsWith('2.png'));
      assert.ok(entry.files.month2.path.endsWith('3.png'));
      assert.equal(entry.files.plant.bytes, 10);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('throws a descriptive error when a photo is missing', () => {
  const root = makeTempRoot();
  try {
    const dir = join(root, 'Broken plant');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '1.png'), Buffer.alloc(5));
    writeFileSync(join(dir, '2.png'), Buffer.alloc(5));
    // 3.png intentionally missing
    assert.throws(() => discoverPlantFolders(root), /Broken plant.*missing 3\.png/s);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('throws a descriptive error when a photo exceeds the bucket size limit', () => {
  const root = makeTempRoot();
  try {
    writePlant(root, 'Huge plant', [10, 10, MAX_PHOTO_BYTES + 1]);
    assert.throws(() => discoverPlantFolders(root), /Huge plant.*3\.png.*over the/s);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('throws when the root directory has no plant folders', () => {
  const root = makeTempRoot();
  try {
    assert.throws(() => discoverPlantFolders(root), /No plant folders found/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
