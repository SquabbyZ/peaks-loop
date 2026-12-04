/**
 * reviewer-types.ts — public type surface of the G4 third-party reviewer.
 *
 * Extracted verbatim from `reviewer-service.ts` for the 300-line file-size
 * cap (`.peaks/docs/lint-gate.md` §4 row 5). `reviewer-service.ts` re-exports
 * every name below, so importers keep using the original path unchanged.
 */
import { type SelectionState } from './selection-strategies.js';

export type ReviewerViolation = {
  kind: string;
  file: string;
  line: number;
  hint: string;
};

export type ReviewerEnvelope = {
  reviewerId: string;
  modelId: string;
  modelFamily: string;
  passed: boolean;
  violations: ReviewerViolation[];
  gateAction: 'block' | 'allow' | 'warn';
  reason: string;
};

/** One source that had to be cut to fit the prompt's 8192-byte window. */
export type ReviewerContextTruncation = {
  source: string;
  totalBytes: number;
  includedBytes: number;
};

/** How the working-tree diff was scoped before it reached the prompt. */
export type ReviewerContextDiffMeta = {
  /** `scoped-empty` when the tree is dirty but no reviewable path changed. */
  state: 'ok' | 'scoped-empty';
  /** Paths the review scope excluded (`.peaks/**`, lockfiles, generated, binary). */
  excluded: string[];
  /** UTF-8 bytes those excluded paths' diffs held. */
  excludedBytes: number;
  /** Paths the deterministic diff budget left out. */
  omitted: string[];
  /** UTF-8 bytes the diff budget left out. */
  omittedBytes: number;
};

/**
 * What the caller actually put in front of the model. `absent` is the list of
 * sources the assembler could not read; the run records it in the envelope's
 * reason instead of failing.
 */
export type ReviewerContextMeta = {
  present: string[];
  absent: string[];
  truncated: ReviewerContextTruncation[];
  karpathyFamily: string | null;
  /** Set when the git diff was read; names the scope and what it dropped. */
  diff?: ReviewerContextDiffMeta;
};

/** Whether the A4.4 distinct-family gate could be evaluated, and how it went. */
export type ReviewerDistinctness = 'distinct' | 'same-family-refused' | 'not-checked';

export type ReviewerRunInput = {
  rid: string;
  /** Slice context blob fed to the prompt. Plain text — no PII (A1.5). */
  context: string;
  /** Provenance of `context`; absent sources are surfaced in the envelope. */
  contextMeta?: ReviewerContextMeta;
  /** Optional override of the reviewer section path (`~/.peaks/config.json`). */
  configPath?: string;
  /** Project root the configured `schemaPath` resolves against (default `cwd`). */
  projectRoot?: string;
  /** Optional override of the selection-mode state for cross-slice round-robin. */
  state?: SelectionState;
  /** Optional injected fetch (testability). */
  fetchImpl?: typeof fetch;
  /** Optional injected rng (random mode tests). */
  rng?: () => number;
};

export type ReviewerRunOutput =
  | {
      ok: true;
      envelope: ReviewerEnvelope;
      nextState: SelectionState;
      /** True when no review verdict was produced (skip, provider error, bad JSON). */
      skipped: boolean;
      distinctness: ReviewerDistinctness;
      contextMeta?: ReviewerContextMeta;
    }
  | {
      ok: false;
      reason: 'no-reviewer-config' | 'insufficient-providers' | 'schema-missing';
      envelope: ReviewerEnvelope;
      /** The paths searched, set when `reason === 'schema-missing'`. */
      schemaCandidates?: string[];
      contextMeta?: ReviewerContextMeta;
    };
