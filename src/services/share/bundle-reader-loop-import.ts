/**
 * Import a `loop` bundle: related bees first, then the anchor `loop_release` row
 * and its `loop_bee_relation` rows inside one transaction.
 */

import { transaction, type SqliteDatabase } from '../sqlite/sqlite-driver.js';
import { PEAKS_BUNDLE_SCHEMA_VERSIONS, type BundleManifest } from './bundle-types.js';
import {
  bool01,
  enforceImportAsCandidate,
  isoOrNow,
  jsonArr,
  readSourceLifecycle,
  str
} from './bundle-reader-coerce.js';
import { BundleMalformedError } from './bundle-reader-errors.js';
import { materialiseRelatedBees } from './bundle-reader-related-bees.js';

type LoopRow = {
  id: string;
  name: unknown;
  scenario: unknown;
  trigger_policy: unknown;
  success_criteria_json: string;
  interaction_policy: unknown;
  feedback_policy: unknown;
  evolution_policy: unknown;
  evaluator_policy_json: string;
  linked_bees_json: string;
  run_history_json: string;
  crystallization_evidence_json: string;
  lifecycle_status: 'candidate';
  version: unknown;
  schema_version: string;
  archived_at: string;
  shareable: 0 | 1;
  share_excluded_paths: string;
  desktop_visible: 0 | 1;
  export_bundle_format: string;
};

const LOOP_RELEASE_COLUMNS = [
  'id',
  'name',
  'scenario',
  'trigger_policy',
  'success_criteria_json',
  'interaction_policy',
  'feedback_policy',
  'evolution_policy',
  'evaluator_policy_json',
  'linked_bees_json',
  'run_history_json',
  'crystallization_evidence_json',
  'lifecycle_status',
  'version',
  'schema_version',
  'archived_at',
  'shareable',
  'share_excluded_paths',
  'desktop_visible',
  'export_bundle_format'
] as const;

export function importLoopBundle(
  db: SqliteDatabase,
  manifest: BundleManifest,
  asName: string | undefined
): string {
  const srcLoop = (manifest.loop_release ?? {}) as Record<string, unknown>;
  const srcId = String((srcLoop.id as string | undefined) ?? '');
  if (!srcId) throw new BundleMalformedError('loop_release is missing id');

  const srcStatus = readSourceLifecycle(srcLoop);
  enforceImportAsCandidate(srcStatus);

  const targetId = asName ?? srcId;
  const loopRow = buildLoopRow(srcLoop, targetId);
  enforceImportAsCandidate(loopRow.lifecycle_status);

  // First materialise related bee_release rows. The bundle's loop_bee_relations
  // reference these bee ids; re-stamping the relations before the bee rows land
  // would FK-constraint fail on the receiver.
  const beeIdMap = materialiseRelatedBees(db, manifest.related_bee_releases);

  const tx = transaction(db, () => {
    insertLoopReleaseRow(db, loopRow);
    insertLoopBeeRelations(db, manifest, beeIdMap, targetId);
  });
  tx();
  return targetId;
}

/**
 * Pure mapping from a raw loop_release row to the column-shape the receiver
 * writes to `loop_release`, so the SQL INSERT can stay isolated.
 */
function buildLoopRow(srcLoop: Record<string, unknown>, targetId: string): LoopRow {
  return {
    id: targetId,
    name: srcLoop.name,
    scenario: srcLoop.scenario,
    trigger_policy: srcLoop.trigger_policy,
    success_criteria_json: jsonArr(srcLoop.success_criteria),
    interaction_policy: srcLoop.interaction_policy,
    feedback_policy: srcLoop.feedback_policy,
    evolution_policy: srcLoop.evolution_policy,
    evaluator_policy_json: jsonArr(srcLoop.evaluator_policy),
    linked_bees_json: jsonArr(srcLoop.linked_bees),
    run_history_json: jsonArr(srcLoop.run_history),
    crystallization_evidence_json: jsonArr(srcLoop.crystallization_evidence),
    // The reader always lands as candidate — the source's lifecycle status is
    // silently overridden (the hard rule).
    lifecycle_status: 'candidate',
    version: srcLoop.version,
    schema_version:
      typeof srcLoop.schema_version === 'string' && srcLoop.schema_version.length > 0
        ? srcLoop.schema_version
        : PEAKS_BUNDLE_SCHEMA_VERSIONS.loop,
    archived_at: isoOrNow(srcLoop.archived_at),
    shareable: bool01(srcLoop.shareable, 1),
    share_excluded_paths: jsonArr(srcLoop.share_excluded_paths),
    desktop_visible: bool01(srcLoop.desktop_visible, 1),
    export_bundle_format:
      typeof srcLoop.export_bundle_format === 'string'
        ? srcLoop.export_bundle_format
        : 'peaks.bundle/1'
  };
}

/** Insert one loop_release row (or replace on conflict). */
function insertLoopReleaseRow(db: SqliteDatabase, row: Record<string, unknown>): void {
  const placeholders = LOOP_RELEASE_COLUMNS.map(() => '?').join(', ');
  db.prepare(
    `INSERT OR REPLACE INTO loop_release (${LOOP_RELEASE_COLUMNS.join(', ')}) VALUES (${placeholders})`
  ).run(...LOOP_RELEASE_COLUMNS.map((c) => row[c] as never));
}

/**
 * Re-stamp relations, preserving source row content, but the loop_id is
 * rewritten if `asName` was supplied.
 */
function insertLoopBeeRelations(
  db: SqliteDatabase,
  manifest: BundleManifest,
  beeIdMap: Map<number, number>,
  loopReleaseId: string
): void {
  const stmt = db.prepare(
    `INSERT OR REPLACE INTO loop_bee_relation (
       loop_release_id, bee_release_id, role, reason, schema_version, created_at
     ) VALUES (?, ?, ?, ?, ?, ?)`
  );
  for (const rel of manifest.loop_bee_relations) {
    const r = rel as Record<string, unknown>;
    const originalBeeId = Number(r.bee_release_id);
    const newBeeId = beeIdMap.get(originalBeeId) ?? originalBeeId;
    stmt.run(
      loopReleaseId,
      newBeeId,
      str(r.role),
      str(r.reason),
      str(r.schema_version, PEAKS_BUNDLE_SCHEMA_VERSIONS.loop_bee_relation),
      isoOrNow(r.created_at)
    );
  }
}
