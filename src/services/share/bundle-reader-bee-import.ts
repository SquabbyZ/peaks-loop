/**
 * Import a `bee` bundle: the anchor `bee_release` row plus its manifest,
 * segment refs, files and changes. Every row lands inside one transaction.
 */

import { transaction, type SqliteDatabase } from '../sqlite/sqlite-driver.js';
import type { BundleManifest } from './bundle-types.js';
import {
  enforceImportAsCandidate,
  nowIso,
  readSourceLifecycle,
  strOrNull
} from './bundle-reader-coerce.js';
import { BundleMalformedError } from './bundle-reader-errors.js';
import type { BeeBundleEntry } from './bundle-reader-types.js';

export function importBeeBundle(
  db: SqliteDatabase,
  manifest: BundleManifest,
  _blobsDir: string,
  asName: string | undefined
): number {
  const beeObj = manifest.bee_release as BeeBundleEntry | undefined;
  if (!beeObj) {
    throw new BundleMalformedError('bee_release payload missing from bee bundle');
  }
  const release = beeObj.bee_release;
  if (!release || typeof release !== 'object') {
    throw new BundleMalformedError('bee_release payload missing from bee bundle');
  }
  const newBeeName = asName ?? String((release.bee_name as string | undefined) ?? '');
  if (!newBeeName) throw new BundleMalformedError('bee_release.bee_name missing');
  // Same hard rule: any non-candidate import is refused. The reader does not
  // honor --as-stable switches.
  enforceImportAsCandidate(readSourceLifecycle(release));

  const tx = transaction(db, () => {
    const newId = insertAnchorBeeRelease(db, release, newBeeName);
    if (beeObj.manifest) insertBeeManifestRow(db, newId, beeObj.manifest);
    insertBeeSegmentRows(db, newId, beeObj.segments ?? []);
    insertBeeFileRows(db, newId, newBeeName, beeObj.files ?? []);
    insertBeeChangeRows(db, newId, beeObj.changes ?? []);
    return newId;
  });
  return tx();
}

/** Insert the anchor bee_release row for a `bee` bundle and return its new id. */
function insertAnchorBeeRelease(
  db: SqliteDatabase,
  release: Record<string, unknown>,
  beeName: string
): number {
  const info = db
    .prepare(
      `INSERT INTO bee_release (
         bee_name, version, source, archived_at, archived_by, user_intent_raw,
         description, parent_version, changelog, shareable, desktop_visible
       ) VALUES (?, ?, 'user', ?, 'user', ?, ?, ?, ?, ?, ?)`
    )
    .run(
      beeName,
      String((release.version as string | undefined) ?? '0.0.0'),
      nowIso(),
      strOrNull(release.user_intent_raw),
      strOrNull(release.description),
      strOrNull(release.parent_version),
      strOrNull(release.changelog),
      release.shareable === false ? 0 : 1,
      release.desktop_visible === false ? 0 : 1
    );
  return Number(info.lastInsertRowid);
}

/** Insert one bee_manifest row. */
export function insertBeeManifestRow(
  db: SqliteDatabase,
  releaseId: number,
  manifest: Record<string, unknown>
): void {
  db.prepare(
    `INSERT INTO bee_manifest (
       release_id, schema_version, description, segments_json,
       entrypoint_preamble, promotion, min_cycles,
       requires_human, requires_smoke, retire_on_misses
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    releaseId,
    String((manifest.schema_version as string | undefined) ?? 'peaks.bee/1'),
    String((manifest.description as string | undefined) ?? ''),
    JSON.stringify(manifest.segments_json ?? []),
    strOrNull(manifest.entrypoint_preamble),
    String((manifest.promotion as string | undefined) ?? 'manual'),
    manifest.min_cycles === undefined ? null : Number(manifest.min_cycles),
    manifest.requires_human === undefined ? 1 : Number(manifest.requires_human),
    manifest.requires_smoke === undefined ? 1 : Number(manifest.requires_smoke),
    manifest.retire_on_misses === undefined ? null : Number(manifest.retire_on_misses)
  );
}

/** Insert bee_segment_ref rows. */
function insertBeeSegmentRows(
  db: SqliteDatabase,
  releaseId: number,
  segments: ReadonlyArray<Record<string, unknown>>
): void {
  if (segments.length === 0) return;
  const stmt = db.prepare(
    `INSERT INTO bee_segment_ref (
       release_id, segment_name, inputs_json, outputs_json, side_effects
     ) VALUES (?, ?, ?, ?, ?)`
  );
  for (const s of segments) {
    stmt.run(
      releaseId,
      String((s.segment_name as string | undefined) ?? ''),
      strOrNull(s.inputs_json),
      strOrNull(s.outputs_json),
      strOrNull(s.side_effects)
    );
  }
}

/** Insert bee_file rows. */
function insertBeeFileRows(
  db: SqliteDatabase,
  releaseId: number,
  beeName: string,
  files: ReadonlyArray<Record<string, unknown>>
): void {
  if (files.length === 0) return;
  const stmt = db.prepare(
    `INSERT INTO bee_file (
       release_id, owner_kind, owner_name, path, kind, size_bytes, sha256, blob_path
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const f of files) {
    stmt.run(
      releaseId,
      String((f.owner_kind as string | undefined) ?? 'bee'),
      beeName,
      String((f.path as string | undefined) ?? ''),
      String((f.kind as string | undefined) ?? 'other'),
      Number(f.size_bytes ?? 0),
      String((f.sha256 as string | undefined) ?? ''),
      String((f.blob_path as string | undefined) ?? '')
    );
  }
}

/** Insert bee_change rows. */
function insertBeeChangeRows(
  db: SqliteDatabase,
  releaseId: number,
  changes: ReadonlyArray<Record<string, unknown>>
): void {
  if (changes.length === 0) return;
  const stmt = db.prepare(
    `INSERT INTO bee_change (
       release_id, change_kind, target_kind, target_name, detail
     ) VALUES (?, ?, ?, ?, ?)`
  );
  for (const c of changes) {
    stmt.run(
      releaseId,
      String((c.change_kind as string | undefined) ?? ''),
      String((c.target_kind as string | undefined) ?? ''),
      String((c.target_name as string | undefined) ?? ''),
      strOrNull(c.detail)
    );
  }
}
