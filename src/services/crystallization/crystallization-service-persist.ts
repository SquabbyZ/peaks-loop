/**
 * crystallization-service-persist — the row writes executed inside the
 * crystallization transaction. Split from the service so each insert stays a
 * small, named step.
 */
import { transaction, type SqliteDatabase } from '../sqlite/sqlite-driver.js';
import { ZodError } from 'zod';
import {
  CrystallizationEventSchema,
  EvidenceBriefSchema,
  type CrystallizationEvent,
  type CrystallizationEventInput,
  type EvidenceBrief
} from './crystallization-types.js';
import { BriefSectionError } from './evidence-brief-builder.js';
import { CRYSTALLIZATION_SCHEMA_VERSION } from './crystallization-store.js';
import {
  CrystallizationIntegrityError,
  type BeeCrystallizeInputParsed,
  type CrystallizationOptions
} from './crystallization-service-schemas.js';

export interface WriteCrystallizationRowsInput {
  readonly db: SqliteDatabase;
  readonly opts: CrystallizationOptions;
  readonly loopRow: { id: string; [k: string]: unknown };
  readonly beeRow: BeeCrystallizeInputParsed;
  readonly relationInputShape: {
    loop_release_id: string;
    role: string;
    reason: string;
    bee_release_id?: number;
  };
  readonly brief: EvidenceBrief;
  readonly eventId: string;
  readonly eventCreatedAt: string;
  readonly trigger: CrystallizationEventInput['trigger'];
  readonly evidenceBullets: string[];
  readonly sourceTracePointers: string[];
  readonly evaluatorSummary: string;
  readonly userDecisionSummary: string;
}

export interface WriteCrystallizationRowsResult {
  readonly beeReleaseId: number;
  readonly relationId: number;
  readonly eventPersistedId: string;
}

function insertBeeReleaseHeader(
  db: SqliteDatabase,
  beeRow: BeeCrystallizeInputParsed,
  eventCreatedAt: string
): number {
  // 2. Insert bee_release header. The existing
  // `retainRelease` adds segment_ref / file / change rows; the
  // minimal crystallization write here only opens the bee_release
  // header row + a bee_manifest row. Future slices can promote
  // the bee retain path to a richer flow.
  const beeInsert = db.prepare(
    `INSERT INTO bee_release (
       bee_name, version, source, archived_at, archived_by,
       user_intent_raw, description, parent_version, changelog,
       shareable, desktop_visible
     ) VALUES (?, ?, 'user', ?, ?, ?, ?, ?, ?, 1, 1)`
  );
  const beeInfo = beeInsert.run(
    beeRow.bee_name,
    beeRow.version,
    eventCreatedAt,
    'llm',
    beeRow.user_intent_raw ?? null,
    beeRow.description,
    beeRow.parent_version ?? null,
    beeRow.changelog ?? null
  );
  return Number(beeInfo.lastInsertRowid);
}

function insertBeeReleasePointer(
  db: SqliteDatabase,
  beeRow: BeeCrystallizeInputParsed,
  eventCreatedAt: string
): void {
  // Update the bee_release_pointer row so the latest version is
  // discoverable via list tooling.
  db.prepare(
    `INSERT OR REPLACE INTO bee_release_pointer (bee_name, latest_version, released_at) VALUES (?, ?, ?)`
  ).run(beeRow.bee_name, beeRow.version, eventCreatedAt);
}

function insertBeeManifestStub(
  db: SqliteDatabase,
  beeReleaseId: number,
  description: string
): void {
  // 3. Insert bee_manifest stub. Mirrors `retainRelease` minimum
  // surface: promotion = 'candidate', requires_human = 0,
  // requires_smoke = 0. Min-cycles left NULL.
  db.prepare(
    `INSERT INTO bee_manifest (
       release_id, schema_version, description, segments_json,
       entrypoint_preamble, promotion, min_cycles,
       requires_human, requires_smoke, retire_on_misses
     ) VALUES (?, ?, ?, '[]', '', 'candidate', NULL, 0, 0, NULL)`
  ).run(beeReleaseId, 'peaks.bee/1', description);
}

function insertRelationRow(
  db: SqliteDatabase,
  opts: CrystallizationOptions,
  relationInputShape: WriteCrystallizationRowsInput['relationInputShape'],
  beeReleaseId: number
): number {
  // 4. Insert the loop_bee_relation row (FKs now valid). Re-parse
  // through the input schema so the bee_release_id is validated
  // too — defense in depth. `id` is autoincrement (not in input).
  const fullRelation = opts.loopBeeRelationSchema
    .omit({
      id: true,
      created_at: true
    })
    .parse({
      loop_release_id: relationInputShape.loop_release_id,
      bee_release_id: beeReleaseId,
      role: relationInputShape.role,
      reason: relationInputShape.reason
    }) as { loop_release_id: string; bee_release_id: number; role: string; reason: string };
  const relationRow = opts.insertLoopBeeRelation(db, fullRelation) as { id: number };
  return relationRow.id;
}

/**
 * Internal thin writer that injects the deterministic eventId +
 *           created_at so the crystallization flow can land all rows in
 *           one tx before any non-idempotent residue lands.
 */
export function insertCrystallizationEventRaw(
  db: SqliteDatabase,
  row: CrystallizationEventInput,
  id: string,
  createdAt: string
): CrystallizationEvent {
  const persisted = CrystallizationEventSchema.parse({
    ...row,
    id,
    schema_version: CRYSTALLIZATION_SCHEMA_VERSION,
    created_at: createdAt
  });
  const stmt = db.prepare(
    `INSERT INTO crystallization_event (
       id, trigger, evidence_brief_json, evidence_bullets_json,
       source_trace_pointers_json, evaluator_summary,
       user_decision_summary,
       created_loop_release_id, updated_loop_release_id,
       created_bee_release_id, updated_bee_release_id,
       lifecycle_status, schema_version, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  stmt.run(
    persisted.id,
    persisted.trigger,
    JSON.stringify(persisted.evidence_brief),
    JSON.stringify(persisted.evidence_bullets),
    JSON.stringify(persisted.source_trace_pointers),
    persisted.evaluator_summary,
    persisted.user_decision_summary,
    persisted.created_loop_release_id ?? null,
    persisted.updated_loop_release_id ?? null,
    persisted.created_bee_release_id ?? null,
    persisted.updated_bee_release_id ?? null,
    persisted.lifecycle_status,
    persisted.schema_version,
    persisted.created_at
  );
  return persisted;
}

export function writeCrystallizationRows(
  input: WriteCrystallizationRowsInput
): WriteCrystallizationRowsResult {
  const { db, opts, loopRow, beeRow } = input;
  // 1. Insert loop_release.
  opts.insertLoopRelease(db, loopRow);
  const beeReleaseId = insertBeeReleaseHeader(db, beeRow, input.eventCreatedAt);
  insertBeeReleasePointer(db, beeRow, input.eventCreatedAt);
  insertBeeManifestStub(db, beeReleaseId, beeRow.description);
  const relationId = insertRelationRow(db, opts, input.relationInputShape, beeReleaseId);
  // 5. Persist the crystallization_event row with the brief inline
  const eventInput: CrystallizationEventInput = {
    trigger: input.trigger,
    evidence_brief: input.brief,
    evidence_bullets: input.evidenceBullets,
    source_trace_pointers: input.sourceTracePointers,
    evaluator_summary: input.evaluatorSummary,
    user_decision_summary: input.userDecisionSummary,
    created_loop_release_id: loopRow.id,
    created_bee_release_id: beeReleaseId,
    // updated_* are not set on a CREATE crystallization; they will
    // be set on future UPDATE crystallizations.
    lifecycle_status: 'candidate'
  };
  const persisted = insertCrystallizationEventRaw(
    db,
    eventInput,
    input.eventId,
    input.eventCreatedAt
  );
  return { beeReleaseId, relationId, eventPersistedId: persisted.id };
}

export function parseEvidenceBrief(payload: EvidenceBrief): EvidenceBrief {
  // Re-validate the 4-section brief up-front; the schema refines
  // gate.
  try {
    const brief = payload;
    // Defensive re-parse even though the input is typed; ensures
    // `parse()` runs the .refine() guard.
    EvidenceBriefSchema.parse(brief);
    return brief;
  } catch (err) {
    if (err instanceof ZodError || err instanceof BriefSectionError) {
      const findings =
        err instanceof ZodError
          ? err.issues.map((i) => ({
              path: i.path.join('.'),
              message: i.message
            }))
          : err.findings;
      throw new CrystallizationIntegrityError(
        'MISSING_BRIEF_SECTION',
        'evidence_brief is missing at least one of the 4 required sections (spec §4.7 / RL-7)',
        [...findings]
      );
    }
    throw err;
  }
}

/**
 * Run the row writes in ONE transaction and map failures to the domain
 * error code the CLI renders.
 */
export function executeCrystallization(
  input: WriteCrystallizationRowsInput
): WriteCrystallizationRowsResult {
  let result: WriteCrystallizationRowsResult = {
    beeReleaseId: -1,
    relationId: -1,
    eventPersistedId: input.eventId
  };
  const tx = transaction(input.db, () => {
    result = writeCrystallizationRows(input);
  });

  try {
    tx();
  } catch (err) {
    // Map known SQLite constraint errors to friendlier codes; raise
    // CrystallizationIntegrityError so the CLI can render the JSON
    // envelope.
    if (err instanceof CrystallizationIntegrityError || err instanceof BriefSectionError) {
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new CrystallizationIntegrityError(
      'CRYSTALLIZATION_TX_FAILED',
      `crystallization transaction failed: ${message}`,
      [
        {
          path: 'tx',
          message: 'transaction rolled back; verify loop/bee ids are unique and FK targets exist'
        }
      ]
    );
  }
  return result;
}
