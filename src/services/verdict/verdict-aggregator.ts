/**
 * peaks-code multi-signal verdict aggregator (v2.13.1 Group A).
 *
 * Implements the 4 aggregation rules documented in
 * `.peaks/project-scan/audit-output-schema.md:66-78` plus 3rd-party
 * inputs (karpathy / peaks-mut / peaks-qa). The 5 envelopes are
 * heterogeneous on purpose — v2.13.1 ships precedence, NOT a schema
 * unification (that's v2.14).
 *
 * 4 aggregation rules (verbatim from audit-output-schema.md):
 *   1. Verdict precedence — `block` > `warn` > `pass`. Top-level
 *      verdict is the highest input verdict.
 *   2. CRITICAL count — sum of CRITICAL markers across inputs.
 *   3. Required fix deduplication — identical `(file, line, hint)`
 *      tuples from different audits are merged.
 *   4. Handoff hash consistency — handled by the audit skills
 *      upstream; the aggregator consumes already-verified envelopes.
 *
 * Top-level precedence: `block` > `return-to-rd` > `warn` > `pass`.
 *
 * The aggregator is intentionally pure (no I/O, no clock, no
 * filesystem). v2.13.1 wires the result into micro-cycle.md as the
 * "re-run reason" payload; v2.14 will wire it into a CLI subcommand.
 *
 * Karpathy §1 — Simplicity First:
 *   - single file, no new imports beyond the existing
 *     SecurityAuditEnvelope / PerfAuditEnvelope type re-exports.
 *   - hard precedence; no scoring, no weighting, no RFC voting.
 */
import type { PerfAuditEnvelope, SecurityAuditEnvelope } from '../audit-independent/index.js';
import type { ThresholdViolation } from 'peaks-loop-mut';

// v2.13.1 — karpathy / mut / qa envelope types are defined locally
// (surgeon change). v2.14 will move them to a shared
// `services/verdict/envelopes.ts` if a unification pass lands.

export interface KarpathyViolation {
  readonly guideline:
    'think-before-coding' | 'simplicity-first' | 'surgical-changes' | 'goal-driven-execution';
  readonly severity: 'CRITICAL' | 'HIGH' | 'MED' | 'LOW';
  readonly file: string;
  readonly line: number;
  readonly hint: string;
}

export interface KarpathyEnvelope {
  readonly passed: boolean;
  readonly violations: ReadonlyArray<KarpathyViolation>;
  readonly gateAction: 'pass' | 'warn' | 'block';
}

export interface MutEnvelope {
  readonly passed: boolean;
  readonly killRate: number;
  readonly weakRate: number;
  readonly violations: ReadonlyArray<ThresholdViolation>;
}

export interface QaEnvelope {
  readonly verdict: 'pass' | 'return-to-rd' | 'blocked';
  readonly reportPath?: string;
}

export interface AggregatorInput {
  readonly security?: SecurityAuditEnvelope;
  readonly perf?: PerfAuditEnvelope;
  readonly karpathy?: KarpathyEnvelope;
  readonly mut?: MutEnvelope;
  readonly qa?: QaEnvelope;
}

export type AggregatorVerdict = 'pass' | 'warn' | 'block' | 'return-to-rd';

export type VerdictSource =
  'security-audit' | 'perf-audit' | 'karpathy-reviewer' | 'peaks-mut' | 'peaks-qa';

export interface VerdictReason {
  /**
   * Primary source — kept for the single-source case. When multiple
   * sources report the same (file,line,hint) tuple, `sources` carries
   * the full list and `source` is the first source that triggered the
   * reason entry (deterministic: security → perf → karpathy order).
   */
  readonly source: VerdictSource;
  /**
   * v2.13.2 — multi-source carrier. Always non-empty when the reason
   * was deduped across sources; equals `[source]` for single-source
   * entries. The dedup key uses (file,line,hint) only — not `source` —
   * per `.peaks/project-scan/audit-output-schema.md:73`.
   */
  readonly sources: ReadonlyArray<VerdictSource>;
  readonly signal: AggregatorVerdict | 'blocked';
  readonly severity?: 'CRITICAL' | 'HIGH' | 'MED' | 'LOW';
  readonly file?: string;
  readonly line?: number;
  readonly hint?: string;
  readonly kind?: string;
  readonly actual?: number;
  readonly threshold?: number;
  readonly reportPath?: string;
}

export interface AggregatorResult {
  readonly verdict: AggregatorVerdict;
  readonly reasons: ReadonlyArray<VerdictReason>;
}

export const VERDICT_PRECEDENCE: ReadonlyArray<AggregatorVerdict> = [
  'pass',
  'warn',
  'return-to-rd',
  'block'
];
const BLOCK_RANK = 4;
const RETURN_TO_RD_RANK = 3;
const RATE_DECIMALS = 3;

function bucketOf(v: AggregatorVerdict): number {
  if (v === 'block') return BLOCK_RANK;
  if (v === 'return-to-rd') return RETURN_TO_RD_RANK;
  if (v === 'warn') return 2;
  return 1; // pass
}

/**
 * Common (file, line, hint) carrier — security / perf / karpathy
 * violations all share this shape. peaks-mut / peaks-qa don't carry
 * (file, line, hint) and skip dedup.
 */
interface FixLocation {
  readonly file: string;
  readonly line: number;
  readonly hint: string;
}

interface DedupState {
  readonly reasons: VerdictReason[];
  readonly seen: Set<string>;
  /**
   * v2.13.2 — maps dedup key → existing reason index in `reasons`.
   * On a hit we mutate the existing reason's `sources` array to
   * append the new source (idempotent — duplicates collapsed).
   */
  readonly indexByKey: Map<string, number>;
}

function pushFix(state: DedupState, proposed: VerdictReason, loc: FixLocation): void {
  // v2.13.2 BLOCKER fix: dedup key is `(file, line, hint)` only,
  // per `.peaks/project-scan/audit-output-schema.md:73`. The previous
  // key `${source}|${file}|${line}|${hint}` over-segmented the
  // reasons list when two audits flagged the same line.
  const key = `${loc.file}|${loc.line}|${loc.hint}`;
  const existingIdx = state.indexByKey.get(key);
  if (existingIdx === undefined) {
    state.indexByKey.set(key, state.reasons.length);
    state.reasons.push({
      ...proposed,
      sources: proposed.sources.length > 0 ? [...proposed.sources] : [proposed.source]
    });
    return;
  }
  const existing = state.reasons[existingIdx];
  if (existing === undefined) return;
  const mergedSources = mergeSources(existing.sources, proposed.source);
  state.reasons[existingIdx] = { ...existing, sources: mergedSources };
}

function mergeSources(
  existing: ReadonlyArray<VerdictSource>,
  next: VerdictSource
): ReadonlyArray<VerdictSource> {
  if (existing.includes(next)) return existing;
  return [...existing, next];
}

type Elevate = (candidate: AggregatorVerdict) => void;

/** 1. Security audit envelope (v2.12.0 schema — preserved). */
function aggregateSecurity(state: DedupState, elevate: Elevate, env: SecurityAuditEnvelope): void {
  if (env.verdict === 'pass') return;
  elevate(env.verdict);
  for (const v of env.violations) {
    pushFix(
      state,
      {
        source: 'security-audit',
        sources: ['security-audit'],
        signal: env.verdict,
        severity: v.severity,
        file: v.file,
        line: v.line,
        hint: v.hint
      },
      { file: v.file, line: v.line, hint: v.hint }
    );
  }
}

/** 2. Perf audit envelope (v2.12.0 schema — preserved). */
function aggregatePerf(state: DedupState, elevate: Elevate, env: PerfAuditEnvelope): void {
  if (env.verdict === 'pass') return;
  elevate(env.verdict);
  for (const v of env.violations) {
    pushFix(
      state,
      {
        source: 'perf-audit',
        sources: ['perf-audit'],
        signal: env.verdict,
        severity: v.severity,
        file: v.file,
        line: v.line,
        hint: v.hint
      },
      { file: v.file, line: v.line, hint: v.hint }
    );
  }
}

/** 3. Karpathy reviewer — gateAction drives precedence. */
function aggregateKarpathy(state: DedupState, elevate: Elevate, env: KarpathyEnvelope): void {
  if (env.gateAction === 'pass') return;
  elevate(env.gateAction);
  for (const v of env.violations) {
    pushFix(
      state,
      {
        source: 'karpathy-reviewer',
        sources: ['karpathy-reviewer'],
        signal: env.gateAction,
        severity: v.severity,
        file: v.file,
        line: v.line,
        hint: v.hint
      },
      { file: v.file, line: v.line, hint: v.hint }
    );
  }
}

/** 4. peaks-mut — passed:false → block with per-violation reason. */
function aggregateMut(state: DedupState, elevate: Elevate, env: MutEnvelope): void {
  if (env.passed) return;
  elevate('block');
  for (const violation of env.violations) {
    state.reasons.push({
      source: 'peaks-mut',
      sources: ['peaks-mut'],
      signal: 'block',
      kind: violation.kind,
      actual: violation.actual,
      threshold: violation.threshold,
      hint:
        violation.kind === 'mutationKillRateMin'
          ? `kill rate ${violation.actual.toFixed(RATE_DECIMALS)} < ${violation.threshold.toFixed(RATE_DECIMALS)}`
          : `weak-assert rate ${violation.actual.toFixed(RATE_DECIMALS)} > ${violation.threshold.toFixed(RATE_DECIMALS)}`
    });
  }
}

/** 5. peaks-qa — verdict drives precedence. */
function aggregateQa(state: DedupState, elevate: Elevate, env: QaEnvelope): void {
  if (env.verdict === 'pass') return;
  if (env.verdict === 'blocked') {
    elevate('block');
    state.reasons.push({
      source: 'peaks-qa',
      sources: ['peaks-qa'],
      signal: 'blocked',
      ...(env.reportPath !== undefined ? { reportPath: env.reportPath } : {})
    });
    return;
  }
  // 'return-to-rd'
  elevate('return-to-rd');
  state.reasons.push({
    source: 'peaks-qa',
    sources: ['peaks-qa'],
    signal: 'return-to-rd',
    ...(env.reportPath !== undefined ? { reportPath: env.reportPath } : {})
  });
}

export function aggregateVerdict(input: AggregatorInput): AggregatorResult {
  const state: DedupState = { reasons: [], seen: new Set(), indexByKey: new Map() };
  let top: AggregatorVerdict = 'pass';
  const elevate: Elevate = (candidate) => {
    if (bucketOf(candidate) > bucketOf(top)) top = candidate;
  };

  if (input.security !== undefined) aggregateSecurity(state, elevate, input.security);
  if (input.perf !== undefined) aggregatePerf(state, elevate, input.perf);
  if (input.karpathy !== undefined) aggregateKarpathy(state, elevate, input.karpathy);
  if (input.mut !== undefined) aggregateMut(state, elevate, input.mut);
  if (input.qa !== undefined) aggregateQa(state, elevate, input.qa);

  return { verdict: top, reasons: state.reasons };
}
