/**
 * `src/services/observability/observability-schema.ts`
 *
 * The wire format for slice-topology observability events: the schema version,
 * the category and subagent-role vocabularies, the zod schema that is the
 * source of truth for a `slices.jsonl` record, the emit-side contract types
 * (`EmitOptions` / `EmitFailureReason` / `EmitResult`) and the
 * `OBSERVABILITY_CONSTANTS` roll-up over them.
 *
 * Extracted verbatim (wave-3C of the file-size cap campaign) from
 * `observability-service.ts`, which imports what it uses and re-exports every
 * PUBLIC name below, so importers keep resolving all of them from
 * `observability-service.js` unchanged. No emit or read logic lives here — the
 * writer and the reader stay in the service module.
 */

import { z } from 'zod';

export const OBSERVABILITY_SCHEMA_VERSION = 1 as const;

/**
 * The event vocabulary every observability record is drawn from.
 *
 * EVERY CATEGORY MUST BE ABLE TO NAME ITS TRIGGER. A category that cannot say
 * what makes it fire is a promise the schema makes and the program does not
 * keep. The audit that records, for every category, where it is emitted, what
 * triggers it and whether it has ever fired, lives at
 * `.peaks/docs/observability-category-audit.md`; a category added to this list
 * joins that table in the same change that declares it.
 *
 * THE ORDER IS THE ON-DISK ORDER, and the list is APPENDED, never reordered:
 * a reader that stores a category by its index must never watch its meaning
 * change under it.
 */
export const OBSERVABILITY_CATEGORIES = [
  'slice-transition',
  'dispatch',
  'checkpoint',
  'mode-gate',
  'context-trigger',
  'post-compact',
  'cycle',
  'token-usage',
  'monotonic-trigger',
  // metrics. Emitted by `peaks worktree spawn / renew / release /
  // gc` and by the auto-release hook in dispatch finalization (Part
  // 3.A). Read by `peaks lease metrics`. The `detail.kind` field
  // discriminates spawn / renew / release / gc / autoRelease /
  // autoRelease-failed / autoRelease-skipped.
  'lease',
  // The RD transition gates' verdicts. One event per gate DECISION, so a
  // reader can ask which gate was never evaluated: `detail.gateId` names it
  // ('file-size-ratchet' / 'declared-type-corroboration' / 'claim-table'),
  // `detail.outcome` says what it decided ('pass' / 'block' / 'bypass').
  // APPENDED, so no existing category's index shifts.
  'gate',
  // Task-level local usage telemetry. Emitted by
  // `peaks observability task record` for one finished bug fix / feature /
  // refactor / generation task. Detail carries the task kind, the method
  // used, optional template identity, affected scopes/files and outcomes;
  // read back by `peaks observability task export`. APPENDED for the same
  // index-stability reason as every category above.
  'task-outcome',
  // One real `peaks exec` run (not --dry-run). Emitted by `executeExecRun()` in
  // `src/services/exec/exec-service.ts` after the summary is written; detail
  // carries the run id, runner, runner preference, fallback reason, jobs, task
  // counts (`total` / `passed` / `failed` / `timedOut` / `errored` /
  // `cancelled`) and duration. APPENDED, same index-stability reason as above.
  'exec-run'
] as const;
export type ObservabilityCategory = (typeof OBSERVABILITY_CATEGORIES)[number];

// v2.12.0 fan-out collapse: `security-reviewer` (in-process RD slot)
// moved out to the standalone `peaks-security-audit` skill; the matching
// perf slot was `perf-baseline-reviewer` which is replaced by the
// standalone `peaks-perf-audit` skill. The 1-minor-release back-compat
// window keeps `security-reviewer` readable as a deprecated alias (see
// the dispatcher in `src/services/rd/reviewer-dispatch-policy.ts`);
// observability drops it because no new events carry that role tag.
// The full internal sub-agent role set: the orchestration roles (prd / ui /
// rd / qa / sc / txt) plus the review and audit roles. `prd`, `ui`, `sc` and
// `txt` are appended so dispatch events for those roles are no longer dropped
// by schema validation (the 2026-12-02 self-evolution gap report G4).
export const OBSERVABILITY_SUBAGENT_ROLES = [
  'rd',
  'qa',
  'code-reviewer',
  'karpathy-reviewer',
  'peaks-security-audit',
  'peaks-perf-audit',
  'prd',
  'ui',
  'sc',
  'txt'
] as const;
export type ObservabilitySubagentRole = (typeof OBSERVABILITY_SUBAGENT_ROLES)[number];

export const ObservabilityEventSchema = z.object({
  schemaVersion: z.literal(OBSERVABILITY_SCHEMA_VERSION),
  ts: z.string().datetime({ offset: true }),
  sessionId: z.string().min(1),
  category: z.enum(OBSERVABILITY_CATEGORIES),
  sliceRid: z.string().min(1).optional(),
  role: z.enum(OBSERVABILITY_SUBAGENT_ROLES).optional(),
  detail: z.record(z.string(), z.unknown())
});

export type ObservabilityEvent = z.infer<typeof ObservabilityEventSchema>;

export type EmitOptions = {
  /** Absolute path to the project root (where `.peaks/_runtime/` lives). */
  projectRoot: string;
};

export type EmitFailureReason = 'invalid-schema' | 'write-failed' | 'invalid-session-id';

export type EmitResult = {
  /** True when the JSONL line was appended; false on any error path. */
  written: boolean;
  /**
   * Absolute path to the metrics file the event was written to (or would
   * be). Empty string when the session id named no session directory —
   * there is no path to report, and `reason` says so.
   */
  path: string;
  /** Set only when `written` is false. */
  reason?: EmitFailureReason;
};

export const OBSERVABILITY_CONSTANTS = {
  SCHEMA_VERSION: OBSERVABILITY_SCHEMA_VERSION,
  CATEGORIES: OBSERVABILITY_CATEGORIES,
  SUBAGENT_ROLES: OBSERVABILITY_SUBAGENT_ROLES
} as const;
