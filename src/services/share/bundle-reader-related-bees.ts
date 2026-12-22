/**
 * Materialise the `related_bee_releases` rows of a loop bundle and return a map
 * from source `bee_release.id` → new `bee_release.id`, so the loop and its
 * relations can redirect the foreign keys.
 *
 * On a hash collision (a bee_name already exists on the receiver) we preserve
 * the source row content but keep the existing id; the relations then skip the
 * redirect for that bee. The receiver's existing bee_name wins, and we never
 * overwrite user data.
 */

import type { SqliteDatabase } from '../sqlite/sqlite-driver.js';
import { insertBeeManifestRow } from './bundle-reader-bee-import.js';
import {
  enforceImportAsCandidate,
  nowIso,
  readSourceLifecycle,
  strOrNull
} from './bundle-reader-coerce.js';
import type { BeeBundleEntry } from './bundle-reader-types.js';

export function materialiseRelatedBees(
  db: SqliteDatabase,
  relatedBees: ReadonlyArray<unknown>
): Map<number, number> {
  const map = new Map<number, number>();
  if (relatedBees.length === 0) return map;
  for (const raw of relatedBees) {
    if (raw === null || typeof raw !== 'object') continue;
    const entry = raw as BeeBundleEntry;
    const inserted = materialiseSingleRelatedBee(db, entry);
    if (inserted !== null) map.set(inserted.srcId, inserted.newId);
  }
  return map;
}

/**
 * Materialise one related bee. Returns null if the entry is not importable
 * (missing id or bee_name). Otherwise returns the src→new id pair.
 */
function materialiseSingleRelatedBee(
  db: SqliteDatabase,
  entry: BeeBundleEntry
): { srcId: number; newId: number } | null {
  const release = entry.bee_release ?? {};
  const srcId = Number(release.id);
  if (!Number.isInteger(srcId) || srcId <= 0) return null;
  const beeName = String((release.bee_name as string | undefined) ?? '');
  if (!beeName) return null;

  // Honour the same non-candidate hard rule at the bee row.
  enforceImportAsCandidate(readSourceLifecycle(release));

  // Pre-existing receiver-side bee with the same name → keep its id.
  const existing = db.prepare('SELECT id FROM bee_release WHERE bee_name = ?').get(beeName) as
    { id: number } | undefined;
  if (existing) return { srcId, newId: existing.id };

  return { srcId, newId: insertNewRelatedBee(db, release, entry.manifest) };
}

function insertNewRelatedBee(
  db: SqliteDatabase,
  release: Record<string, unknown>,
  manifest: Record<string, unknown> | undefined
): number {
  const info = db
    .prepare(
      `INSERT INTO bee_release (
         bee_name, version, source, archived_at, archived_by, user_intent_raw,
         description, parent_version, changelog, shareable, desktop_visible
       ) VALUES (?, ?, 'user', ?, 'user', ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String((release.bee_name as string | undefined) ?? ''),
      String((release.version as string | undefined) ?? '0.0.0'),
      nowIso(),
      strOrNull(release.user_intent_raw),
      strOrNull(release.description),
      strOrNull(release.parent_version),
      strOrNull(release.changelog),
      release.shareable === false ? 0 : 1,
      release.desktop_visible === false ? 0 : 1
    );
  const newId = Number(info.lastInsertRowid);
  if (manifest) insertBeeManifestRow(db, newId, manifest);
  return newId;
}
