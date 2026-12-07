/**
 * crystallization-service-schemas — Zod schemas, domain error and payload
 * shapes for the post-run crystallization flow. See
 * `crystallization-service.ts` for the service and its hard rules.
 */
import { z } from 'zod';
import type { SqliteDatabase } from '../sqlite/sqlite-driver.js';
import type {
  CrystallizationEventInput,
  CrystallizationEventStatus,
  EvidenceBrief
} from './crystallization-types.js';

// Loop domain (loop-release / loop-bee-relation) lives in the main
// peaks-loop package. Slice-4 (crystallization split) injects the
// loop-side Zod schemas + insert helpers via CrystallizationOptions
// at call-site in src/cli/commands/asset-commands.ts, so this
// subpackage stays standalone and does NOT depend on the main
// peaks-loop package (avoiding workspace:* circular trap).
export type LoopReleaseZodSchema = { parse: (input: unknown) => unknown };
export type LoopBeeRelationZodSchema = {
  parse: (input: unknown) => unknown;
  omit: (keys: Record<string, true>) => { parse: (input: unknown) => unknown };
};
export type InsertLoopReleaseFn = (db: SqliteDatabase, row: unknown) => void;
export type InsertLoopBeeRelationFn = (db: SqliteDatabase, row: unknown) => unknown;

/** Longest accepted task id. */
const TASK_ID_MAX_LENGTH = 256;

/** Longest accepted bee name. */
const BEE_NAME_MAX_LENGTH = 200;

/** Longest accepted bee description. */
const DESCRIPTION_MAX_LENGTH = 4000;

/** Longest accepted parent version string. */
const PARENT_VERSION_MAX_LENGTH = 64;

/** Longest accepted changelog string. */
const CHANGELOG_MAX_LENGTH = 8000;

export const CRYSTALLIZATION_TASK_STATUSES = [
  'completed',
  'in_progress',
  'scratch',
  'blocked',
  'failed'
] as const;
export type CrystallizationTaskStatus = (typeof CRYSTALLIZATION_TASK_STATUSES)[number];

/**
 * The pre-run task state the service requires. Crystallization is
 * GATED on these three flags. The validator rejects any input that
 * does not match. Adding a new flag means a schema-version bump; for
 * now the three are required.
 */
export const CrystallizationTaskStateSchema = z.object({
  task_id: z.string().trim().min(1).max(TASK_ID_MAX_LENGTH),
  task_status: z.literal('completed', {
    error: () => "task_status must be 'completed' for crystallization (AC-4 / RL-2)"
  }),
  gates_passed: z.literal(true, {
    error: () => 'gates_passed must be true for crystallization (AC-4 / RL-2)'
  }),
  evidence_collected: z.literal(true, {
    error: () => 'evidence_collected must be true for crystallization (AC-4 / RL-2)'
  })
});
export type CrystallizationTaskState = z.infer<typeof CrystallizationTaskStateSchema>;

export type CrystallizationIntegrityErrorCode =
  | 'CRYSTALLIZATION_PRE_RUN'
  | 'CRYSTALLIZATION_INVALID_TASK_STATE'
  | 'CRYSTALLIZATION_TX_FAILED'
  | 'MISSING_BRIEF_SECTION';

export class CrystallizationIntegrityError extends Error {
  readonly code: CrystallizationIntegrityErrorCode | 'MISSING_BRIEF_SECTION';
  readonly findings: ReadonlyArray<{ path: string; message: string }>;

  constructor(
    code: CrystallizationIntegrityErrorCode,
    message: string,
    findings: ReadonlyArray<{ path: string; message: string }> = []
  ) {
    super(message);
    this.name = 'CrystallizationIntegrityError';
    this.code = code;
    this.findings = findings;
  }
}

export interface CrystallizePayload {
  /** The candidate task state. Must satisfy the pre-run gate. */
  task: CrystallizationTaskState;
  /** The loop_release to create (new). Must include main bee via relation. */
  loop_input: unknown;
  /**
   * The main bee_release to create. Note: bee_release requires a
   * manifest row to keep the existing 4.x schema consistent;
   * `bee_input` here carries ONLY the manifest-level fields the
   * service uses. A future slice will swap in the full
   * retainRelease() flow.
   */
  bee_input: BeeCrystallizeInput;
  /**
   * Optional NL reason the LLM authored; surfaced on the
   * loop_bee_relation row (spec §4.6 `reason`).
   */
  bee_relation_reason: string;
  /**
   * The 4-section evidence brief (spec §4.7).
   */
  evidence_brief: EvidenceBrief;
  /** Optional structured bullets (RL-7: counts may support the brief, not replace it). */
  evidence_bullets?: string[];
  /** Source trace pointers for the brief (spec §4.5). */
  source_trace_pointers?: string[];
  /** Optional evaluator summary (independent scorers — spec §4.5). */
  evaluator_summary?: string;
  /** Optional user decision summary (spec §4.5). */
  user_decision_summary?: string;
  /** Trigger classification (spec §5.4). */
  trigger: CrystallizationEventInput['trigger'];
}

/**
 * Minimum bee_release payload the service needs to create a main bee
 * alongside a loop. The full bee_release schema (see
 * `src/services/skillhub/release-retain.ts`) carries manifest rows,
 * segment refs, file rows, etc.; M5 only writes the bee_release header
 * + a single bee_manifest row sufficient to keep the 4.x FK
 * constraints green. Full bee retaining lands in a future slice.
 *
 * Schema definition is hoisted above the interface so the typed
 * interface can reference the inferred Zod type without forward-
 * reference gymnastics.
 */
const BeeNameSchema = z
  .string()
  .trim()
  .min(1, 'bee_name is required')
  .max(BEE_NAME_MAX_LENGTH)
  .regex(/^[a-z0-9][a-z0-9._-]*$/, {
    message: 'bee_name must be kebab-/snake-case starting with a lowercase letter or digit'
  });

export const BeeCrystallizeInputSchema = z.object({
  bee_name: BeeNameSchema,
  version: z.string().regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/, {
    message: 'version must be a semver string (e.g. 0.1.0)'
  }),
  description: z.string().trim().min(1).max(DESCRIPTION_MAX_LENGTH),
  user_intent_raw: z.string().trim().max(DESCRIPTION_MAX_LENGTH).optional(),
  parent_version: z.string().trim().max(PARENT_VERSION_MAX_LENGTH).optional(),
  changelog: z.string().trim().max(CHANGELOG_MAX_LENGTH).optional()
});

export interface BeeCrystallizeInput {
  bee_name: z.infer<typeof BeeNameSchema>;
  version: string;
  description: string;
  user_intent_raw?: string;
  parent_version?: string;
  changelog?: string;
}

/** The schema's parsed output (optional keys admit an explicit undefined). */
export type BeeCrystallizeInputParsed = z.infer<typeof BeeCrystallizeInputSchema>;

/**
 * The crystallization result. The brief is returned AS PERSISTED
 * (re-parsed through the schema) so callers receive the canonical
 * shape, not the loose payload.
 */
export interface CrystallizationResult {
  loop_release_id: string;
  bee_release_id: number;
  loop_bee_relation_id: number;
  crystallization_event_id: string;
  loop_release_lifecycle_status: CrystallizationEventStatus;
}

/**
 * Service interface for the post-run crystallization flow.
 */
export interface CrystallizationOptions {
  loopReleaseSchema: LoopReleaseZodSchema;
  loopBeeRelationSchema: LoopBeeRelationZodSchema;
  insertLoopRelease: InsertLoopReleaseFn;
  insertLoopBeeRelation: InsertLoopBeeRelationFn;
}
