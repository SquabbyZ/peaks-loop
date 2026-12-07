import type { SqliteDatabase } from '../sqlite/sqlite-driver.js';
import { ZodError } from 'zod';
import type { CrystallizationEvent, CrystallizationEventStatus } from './crystallization-types.js';
import {
  ensureCrystallizationEventTable,
  getCrystallizationEvent,
  listCrystallizationEvents,
  newCrystallizationId,
  updateCrystallizationEventStatus
} from './crystallization-store.js';
import {
  BeeCrystallizeInputSchema,
  CrystallizationIntegrityError,
  CrystallizationTaskStateSchema,
  type CrystallizePayload,
  type CrystallizationOptions,
  type CrystallizationResult,
  type CrystallizationTaskState
} from './crystallization-service-schemas.js';
import { executeCrystallization, parseEvidenceBrief } from './crystallization-service-persist.js';

export {
  CRYSTALLIZATION_TASK_STATUSES,
  CrystallizationIntegrityError,
  CrystallizationTaskStateSchema,
  type BeeCrystallizeInput,
  type CrystallizationIntegrityErrorCode,
  type CrystallizationOptions,
  type CrystallizationResult,
  type CrystallizationTaskState,
  type CrystallizationTaskStatus,
  type CrystallizePayload
} from './crystallization-service-schemas.js';

/**
 * CrystallizationService — spec §5 (post-run crystallization)
 * + §4.5 + §4.7 + §10 RL-2 / RL-3 / RL-7.
 *
 * Hard rules enforced at THIS layer (defense in depth; the Zod
 * schemas above and the brief refine guard add the second wall):
 *
 *     candidate task has `task_status === 'completed'` AND
 *     `gates_passed === true` AND `evidence_collected === true`.
 *     Any pre-run attempt (status !== 'completed') is rejected
 *     with `CRYSTALLIZATION_PRE_RUN`. This is the pre-run block
 *     slice.
 *     loop_bee_relation) pair happens in a SINGLE TRANSACTION. The
 *     brief persist on crystallization_event also lives inside
 *     the same transaction (the brief is the durable evidence;
 *     dropping either side would break consistency).
 *     JSON / manifest / CLI verb; all inputs are typed payloads
 *     the LLM submits on the user's behalf.
 *     `EvidenceBriefSchema.refine` guard rejects partial briefs
 *     at the parse boundary.
 *     (what_happened / why_it_matters / what_learned /
 *     what_action). The service throws `BriefSectionError` if the
 *     payload fails the guard.
 *
 * Sub-domain error codes:
 *
 *   - CRYSTALLIZATION_PRE_RUN: task_status / gates_passed /
 *     evidence_collected precondition failed.
 *   - CRYSTALLIZATION_INVALID_TASK_STATE: a task input field is
 *     malformed (e.g. unknown task_status).
 *   - MISSING_BRIEF_SECTION: a brief is missing at least one of
 *     its 4 sections (raised from the evidence-brief-builder
 *     refine; surfaced as-is by the service).
 *   - CRYSTALLIZATION_TX_FAILED: a transaction-side effect failed
 *     (FK constraint, duplicate key, …). The service re-raises
 *     richer domain errors first; this is the catch-all for
 *     unexpected SQL errors.
 */

export class CrystallizationService {
  private readonly db: SqliteDatabase;
  private readonly opts: CrystallizationOptions;

  constructor(db: SqliteDatabase, opts: CrystallizationOptions) {
    this.db = db;
    this.opts = opts;
    // Idempotent — safe to call on every constructor invocation; the
    // openStateDb pipeline already applied the SQL migration, but a
    // caller-built DB (e.g. tests) needs this.
    ensureCrystallizationEventTable(this.db);
  }

  /**
   * Read a CrystallizationEvent by id.
   */
  read(id: string): CrystallizationEvent | undefined {
    return getCrystallizationEvent(this.db, id);
  }

  /**
   * List events. Filter by lifecycle_status and/or the FK pointer
   * columns. When no filters are supplied, lists ALL events
   * (newest-first).
   */
  list(opts: Parameters<typeof listCrystallizationEvents>[1] = {}) {
    return listCrystallizationEvents(this.db, opts);
  }

  /**
   * Update a crystallization event's lifecycle_status. Always allowed
   * (no schema-version gate). Returns the updated row or undefined if
   * the id is absent.
   *
   * A `stable` transition is the natural post-crystallization state;
   * the service does NOT enforce user-confirmation here (per spec
   * §5.6 promotion happens on a separate `peaks loop promote` path).
   * `retired` is the dispose path (`peaks asset dispose`).
   */
  updateStatus(id: string, next: CrystallizationEventStatus): CrystallizationEvent | undefined {
    return updateCrystallizationEventStatus(this.db, id, next);
  }

  /**
   * Pre-run gate: throws if any of `task_status`, `gates_passed`,
   * `evidence_collected` is not as required. Called from
   * `crystallize` BEFORE the transaction begins.
   *
   * Reachable as a public method so the CLI / tests can probe the
   * gate in isolation.
   */
  assertReady(task: CrystallizationTaskState): CrystallizationTaskState {
    let parsed: CrystallizationTaskState;
    try {
      parsed = CrystallizationTaskStateSchema.parse(task);
    } catch (err) {
      if (err instanceof ZodError) {
        const findings = err.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message
        }));
        const first = err.issues[0];
        throw new CrystallizationIntegrityError(
          'CRYSTALLIZATION_PRE_RUN',
          `pre-run gate failed: ${first?.message ?? 'invalid task state'}`,
          findings
        );
      }
      throw err;
    }
    // Defense in depth — re-assert at the service boundary.
    if (
      parsed.task_status !== 'completed' ||
      parsed.gates_passed !== true ||
      parsed.evidence_collected !== true
    ) {
      throw new CrystallizationIntegrityError(
        'CRYSTALLIZATION_PRE_RUN',
        'pre-run gate failed: task must be completed with gates_passed=true AND evidence_collected=true (AC-4 / RL-2)',
        [
          {
            path: 'task',
            message:
              "task_status must equal 'completed' and gates_passed and evidence_collected must both be true"
          }
        ]
      );
    }
    return parsed;
  }

  /**
   * Run the post-run crystallization flow.
   *
   * Steps (all in ONE transaction through the sqlite seam, atomic):
   *
   *   1. Pre-run gate (task must be completed / gates_passed /
   *      evidence_collected).
   *   2. Re-validate the 4-section brief (EvidenceBriefSchema.parse,
   *      EvidenceBriefSchema.refine).
   *   3. Insert loop_release.
   *   4. Insert bee_release header (+ a single bee_manifest row to
   *      keep the 4.x FK contract).
   *   5. Insert loop_bee_relation row with role='main'.
   *   6. Insert crystallization_event with the brief persisted.
   *
   * Returns the four ids + the new loop's lifecycle_status. On any
   * failure the transaction is rolled back and the partial rows
   * disappear.
   *
   * Throws:
   *   - CrystallizationIntegrityError(CRYSTALLIZATION_PRE_RUN) on
   *     the pre-run gate.
   *   - BriefSectionError or ZodError if the brief is malformed;
   *     surfaced as
   *     CrystallizationIntegrityError(MISSING_BRIEF_SECTION).
   *   - CrystallizationIntegrityError(CRYSTALLIZATION_TX_FAILED)
   *     on any SQL transaction failure.
   */
  crystallize(payload: CrystallizePayload): CrystallizationResult {
    const task = this.assertReady(payload.task);
    const brief = parseEvidenceBrief(payload.evidence_brief);

    // Re-validate loop_input via Zod so a hand-crafted caller input
    // cannot bypass the schema. (M8 dogfood follow-up.)
    const loopRow = this.opts.loopReleaseSchema.parse(payload.loop_input) as {
      id: string;
      [k: string]: unknown;
    };

    // Re-validate bee_input.
    const beeRow = BeeCrystallizeInputSchema.parse(payload.bee_input);

    // Loop-bee relation input (the relation's `reason` is the NL
    // account the LLM authored). We validate the shape WITHOUT
    // bee_release_id (which is filled in by the bee insert below),
    // then validate the final tuple after the SQL writes.
    const relationInputShape = this.opts.loopBeeRelationSchema
      .omit({
        id: true,
        created_at: true,
        bee_release_id: true
      })
      .parse({
        loop_release_id: loopRow.id,
        role: 'main',
        reason: payload.bee_relation_reason
      }) as { loop_release_id: string; role: string; reason: string; bee_release_id?: number };

    const eventId = newCrystallizationId();
    const eventCreatedAt = new Date().toISOString();
    const result = executeCrystallization({
      db: this.db,
      opts: this.opts,
      loopRow,
      beeRow,
      relationInputShape,
      brief,
      eventId,
      eventCreatedAt,
      trigger: payload.trigger,
      evidenceBullets: payload.evidence_bullets ?? [],
      sourceTracePointers: payload.source_trace_pointers ?? [],
      evaluatorSummary: payload.evaluator_summary ?? '',
      userDecisionSummary: payload.user_decision_summary ?? ''
    });

    // Silence the unused-variable lint; the parsed task is the source
    // of truth at the entry boundary.
    void task;

    return {
      loop_release_id: loopRow.id,
      bee_release_id: result.beeReleaseId,
      loop_bee_relation_id: result.relationId,
      crystallization_event_id: result.eventPersistedId,
      loop_release_lifecycle_status: 'candidate'
    };
  }
}
