/**
 * Discovers and validates the plant photo folders used by the random tree
 * import. Each folder under `rootDir` must contain exactly 1.png, 2.png and
 * 3.png (planting, month-1 check-in, month-2 check-in), each a real file no
 * larger than the tree_photos bucket's 12 MB limit.
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
export const PHOTO_FILES = ['1.png', '2.png', '3.png'];

/**
 * Returns an array of { plantKey, dir, files: { plant, month1, month2 } }
 * where each files.* entry is { path, bytes }. Throws a descriptive error
 * naming the offending folder/file if validation fails. Entries are sorted
 * alphabetically by plantKey for stable, reproducible ordering.
 */
export function discoverPlantFolders(rootDir) {
  const entries = readdirSync(rootDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();

  if (entries.length === 0) {
    throw new Error(`No plant folders found under ${rootDir}`);
  }

  return entries.map((plantKey) => {
    const dir = join(rootDir, plantKey);
    const files = {};
    const slots = ['plant', 'month1', 'month2'];
    PHOTO_FILES.forEach((fileName, i) => {
      const path = join(dir, fileName);
      let stat;
      try {
        stat = statSync(path);
      } catch {
        throw new Error(`Plant folder "${plantKey}" is missing ${fileName} (expected at ${path})`);
      }
      if (!stat.isFile()) {
        throw new Error(`Plant folder "${plantKey}": ${path} is not a regular file`);
      }
      if (stat.size > MAX_PHOTO_BYTES) {
        throw new Error(
          `Plant folder "${plantKey}": ${fileName} is ${stat.size} bytes, `
          + `over the ${MAX_PHOTO_BYTES} byte tree_photos bucket limit`,
        );
      }
      files[slots[i]] = { path, bytes: stat.size };
    });
    return { plantKey, dir, files };
  });
}
