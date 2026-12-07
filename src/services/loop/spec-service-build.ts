// src/services/loop/spec-service-build.ts
//
// Build a `LoopSpec` from a JSON-derived payload and normalize its evaluator /
// SLA / termination entries. Pure and never throws: out-of-range values are
// preserved so the lint layer reports them. Split out of `spec-service.ts`; the
// mapping is unchanged.
import { isArray } from '../../shared/array-guards.js';
import type {
  LoopSpec,
  SpecEvaluatorEntry,
  SpecSlaEntry,
  SpecTermination,
  SpecTerminationStrategy
} from './spec-service-types.js';

/** `evaluators[]` from a JSON-derived payload, or `[]` when absent / not an
 *  array. Each entry is still inspected field-by-field; `kind` falls back to
 *  `''` so `lintLoopSpec` reports it rather than this function throwing.
 *
 *  S10 (2026-09-20): extracted from `buildSpec` for two reasons. (1) The inline
 *  form used `Array.isArray`, typed `arg is any[]`, which widened
 *  `input.evaluators` — already `readonly SpecEvaluatorEntry[] | undefined` —
 *  to `any[]` and made `e.kind` an `any` access; `isArray` does not widen.
 *  (2) Keeping it inline would have cost `buildSpec` two extra branches, and its
 *  complexity was already exactly at the rule's limit — extracting instead
 *  lowers it. See `src/shared/array-guards.ts`. */
function toEvaluatorEntries(
  value: readonly SpecEvaluatorEntry[] | undefined
): SpecEvaluatorEntry[] {
  if (value === undefined) return [];
  if (!isArray(value)) return [];
  return value.map((e) => ({
    kind: typeof e.kind === 'string' ? e.kind : '',
    ...(typeof e.gate === 'string' ? { gate: e.gate } : {}),
    ...(typeof e.scope === 'string' ? { scope: e.scope } : {})
  }));
}

/** `sla[]` from a JSON-derived payload, or `[]` when absent / not an array. */
function toSlaEntries(value: readonly SpecSlaEntry[] | undefined): SpecSlaEntry[] {
  if (value === undefined) return [];
  if (!isArray(value)) return [];
  return value.map((s) => ({
    evaluator: typeof s.evaluator === 'string' ? s.evaluator : '',
    maxScore:
      typeof s.maxScore === 'number' && Number.isFinite(s.maxScore) ? s.maxScore : Number.NaN
  }));
}

/** Build a spec from a structured object (so CLI callers can pass a
 *  JSON-derived payload through to the writer). Pure, never throws.
 *  Note: numeric range validation is the lint layer's responsibility;
 *  `buildSpec` preserves raw values so out-of-range entries surface in
 *  `lintLoopSpec` rather than being silently clamped. */
export function buildSpec(input: Partial<LoopSpec>, expectedRid: string): LoopSpec {
  const evaluators = toEvaluatorEntries(input.evaluators);
  const sla = toSlaEntries(input.sla);
  const term = input.termination ?? { strategy: 'manual' };
  const strategy: SpecTerminationStrategy =
    term.strategy === 'max-cycles' ||
    term.strategy === 'monotonic-violation' ||
    term.strategy === 'manual'
      ? term.strategy
      : 'manual';
  const termination: SpecTermination = {
    strategy,
    ...(typeof term.maxCycles === 'number' && Number.isFinite(term.maxCycles) && term.maxCycles > 0
      ? { maxCycles: Math.floor(term.maxCycles) }
      : {})
  };
  return {
    schemaVersion: 1,
    rid: expectedRid,
    evaluators,
    sla,
    termination
  };
}
