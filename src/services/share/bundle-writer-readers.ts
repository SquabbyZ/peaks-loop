/**
 * bundle-writer readers — the structured-table rows a `peaks.bundle/1` tarball
 * captures, read out of SQLite ready for the manifest.
 *
 * Internal to the writer family: every reader here is a MOVE from
 * `bundle-writer.ts`, so the manifest shape and the SQL it issues are
 * unchanged.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-base-to-string */
import type { SqlInputValue, SqliteDatabase } from '../sqlite/sqlite-driver.js';
import { z } from 'zod';
import { parseJson } from '../../shared/json-parse.js';

/**
 * The three JSON TEXT columns of `crystallization_event`, as they come back
 * OUT of SQLite.
 *
 * They are re-serialized verbatim into the bundle's `evidence_briefs/*.json`,
 * which is why the read schema is the SHAPE OF THE COLUMN and not a deep
 * domain schema: this module copies the stored value, it does not reinterpret
 * it. What it must establish — and SQLite cannot — is the top-level shape its
 * own `?? '{}'` / `?? '[]'` defaults already assume.
 */
const storedJsonObjectSchema = z.record(z.string(), z.unknown());
const storedStringListSchema = z.array(z.string());

/**
 * Internal: extract a serialized LoopRelease row ready for the
 * bundle manifest. The writer does NOT validate with
 * `LoopReleaseSchema` at write time — the source row was already
 * validated when it was written to the DB; the reader validates
 * on the way back in.
 */
export function readLoopReleaseRow(
  db: SqliteDatabase,
  id: string
): Record<string, unknown> | undefined {
  const row = db.prepare('SELECT * FROM loop_release WHERE id = ?').get(id) as
    Record<string, unknown> | undefined;
  if (!row) return undefined;
  // Re-shape SQLite 0/1 INTEGER convention to JS boolean; keep
  // JSON-shaped columns as their parsed-text representation so the
  // JSON.stringify round-trip preserves fidelity.
  return {
    id: row.id,
    name: row.name,
    scenario: row.scenario,
    trigger_policy: row.trigger_policy,
    success_criteria: JSON.parse(String(row.success_criteria_json ?? '[]')),
    interaction_policy: row.interaction_policy,
    feedback_policy: row.feedback_policy,
    evolution_policy: row.evolution_policy,
    evaluator_policy: JSON.parse(String(row.evaluator_policy_json ?? '[]')),
    linked_bees: JSON.parse(String(row.linked_bees_json ?? '[]')),
    run_history: JSON.parse(String(row.run_history_json ?? '[]')),
    crystallization_evidence: JSON.parse(String(row.crystallization_evidence_json ?? '[]')),
    lifecycle_status: row.lifecycle_status,
    version: row.version,
    schema_version: row.schema_version,
    archived_at: row.archived_at,
    shareable: row.shareable === 1,
    share_excluded_paths: JSON.parse(String(row.share_excluded_paths ?? '[]')),
    desktop_visible: row.desktop_visible === 1,
    export_bundle_format: row.export_bundle_format
  };
}

/**
 * Internal: read a single `bee_release` row + its relations/segments/files
 * for the bundle manifest. Mirrors the existing
 * `src/services/skillhub/release-export.ts` shape — the writer
 * includes `bee_release`, plus the inline manifest/segment/file/change
 * rows so the receiver can re-materialize the full bee.
 */
export function readBeeReleaseBundle(
  db: SqliteDatabase,
  id: number
): Record<string, unknown> | undefined {
  const release = db.prepare('SELECT * FROM bee_release WHERE id = ?').get(id) as
    Record<string, unknown> | undefined;
  if (!release) return undefined;
  const manifest = db.prepare('SELECT * FROM bee_manifest WHERE release_id = ?').get(id) as
    Record<string, unknown> | undefined;
  const segments = db
    .prepare('SELECT * FROM bee_segment_ref WHERE release_id = ?')
    .all(id) as Array<Record<string, unknown>>;
  const files = db.prepare('SELECT * FROM bee_file WHERE release_id = ?').all(id) as Array<
    Record<string, unknown>
  >;
  const changes = db.prepare('SELECT * FROM bee_change WHERE release_id = ?').all(id) as Array<
    Record<string, unknown>
  >;
  return {
    bee_release: release,
    manifest,
    segments,
    files,
    changes
  };
}

/**
 * Internal: read loop_bee_relation rows for a given loop.
 */
export function readLoopBeeRelationsForLoop(
  db: SqliteDatabase,
  loopId: string
): Array<Record<string, unknown>> {
  return db
    .prepare('SELECT * FROM loop_bee_relation WHERE loop_release_id = ? ORDER BY id ASC')
    .all(loopId);
}

/**
 * Internal: read loop_bee_relation rows for a given bee.
 */
export function readLoopBeeRelationsForBee(
  db: SqliteDatabase,
  beeReleaseId: number
): Array<Record<string, unknown>> {
  return db
    .prepare('SELECT * FROM loop_bee_relation WHERE bee_release_id = ? ORDER BY id ASC')
    .all(beeReleaseId);
}

/**
 * Internal: read evidence briefs (crystallization_event rows) that
 * reference a given loop / bee. Includes both created_* and
 * updated_* FK pointers so any crystallization event that touched
 * the asset is captured.
 */
export function readEvidenceBriefsForAsset(
  db: SqliteDatabase,
  refs: { loopId?: string; beeReleaseId?: number }
): Array<Record<string, unknown>> {
  const wheres: string[] = [];
  const params: SqlInputValue[] = [];
  if (refs.loopId !== undefined) {
    wheres.push('created_loop_release_id = ?');
    params.push(refs.loopId);
    wheres.push('updated_loop_release_id = ?');
    params.push(refs.loopId);
  }
  if (refs.beeReleaseId !== undefined) {
    wheres.push('created_bee_release_id = ?');
    params.push(refs.beeReleaseId);
    wheres.push('updated_bee_release_id = ?');
    params.push(refs.beeReleaseId);
  }
  if (wheres.length === 0) return [];
  const whereSql = wheres.join(' OR ');
  const rows = db
    .prepare(`SELECT * FROM crystallization_event WHERE ${whereSql} ORDER BY created_at DESC`)
    .all(...params) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: row.id,
    trigger: row.trigger,
    evidence_brief: parseJson(String(row.evidence_brief_json ?? '{}'), storedJsonObjectSchema),
    evidence_bullets: parseJson(String(row.evidence_bullets_json ?? '[]'), storedStringListSchema),
    source_trace_pointers: parseJson(
      String(row.source_trace_pointers_json ?? '[]'),
      storedStringListSchema
    ),
    evaluator_summary: row.evaluator_summary,
    user_decision_summary: row.user_decision_summary,
    created_loop_release_id: row.created_loop_release_id ?? undefined,
    updated_loop_release_id: row.updated_loop_release_id ?? undefined,
    created_bee_release_id: row.created_bee_release_id ?? undefined,
    updated_bee_release_id: row.updated_bee_release_id ?? undefined,
    lifecycle_status: row.lifecycle_status,
    schema_version: row.schema_version,
    created_at: row.created_at
  }));
}
