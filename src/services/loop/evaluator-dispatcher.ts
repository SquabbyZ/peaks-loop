/**
 * peaks-loop v3.0.0 — Slice B.1
 *
 * Evaluator-as-primitive dispatcher. Each of the 4 evaluator types
 * (karpathy / code-review / security-review / perf-baseline) maps to
 * an existing peaks-loop CLI surface; the dispatcher shells out to the
 * same binary so verdict shape stays byte-compatible with the
 * `verdict-aggregator` envelope union (`karpathy` / `security` / `perf`).
 *
 * Karpathy §2 Simplicity First: no new dependencies, no LLM scheduling,
 * one binary per evaluator. Each returns the same envelope shape the
 * reviewer fan-out produces; verdict-aggregator accepts them via
 * `envelopesToAggregatorInput` unchanged (BC). File budget: ≤ 800 lines.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EvaluatorKind } from '../workflow/workflow-spec.js';
import { tryGetSessionDir } from '../session/getSessionDir.js';
import {
  dispatchCanaryWatch,
  dispatchCodeReview,
  dispatchImpactScan,
  dispatchKarpathy,
  dispatchPerfBaseline,
  dispatchSecurityReview,
  dispatchSmokeRun,
  dispatchVerdictAggregate
} from './evaluator-dispatcher-kinds.js';
import { dispatchMonotonicImprovement } from './evaluator-dispatcher-monotonic.js';
import { parseAuditMarkdownEnvelope } from './evaluator-dispatcher-markdown.js';
import type { DispatchOptions, EvaluatorVerdictEnvelope } from './evaluator-dispatcher-types.js';

// Every existing export stays resolvable from THIS module: the per-kind senders
// live in `-kinds.ts`, the parsers in `-envelopes.ts`, the markdown fallbacks in
// `-markdown.ts` and the types in `-types.ts`.
export { envelopeAs } from './evaluator-dispatcher-envelopes.js';
export type { DispatchOptions, EvaluatorVerdictEnvelope };
export { parseAuditMarkdownEnvelope };

/** Dispatch a single evaluator against the given rid and project. */
export function dispatchEvaluator(
  kind: EvaluatorKind,
  options: DispatchOptions
): EvaluatorVerdictEnvelope {
  const started = Date.now();
  switch (kind) {
    case 'karpathy':
      return dispatchKarpathy(options, started);
    case 'code-review':
      return dispatchCodeReview(options, started);
    case 'security-review':
      return dispatchSecurityReview(options, started);
    case 'perf-baseline':
      return dispatchPerfBaseline(options, started);
    case 'verdict-aggregate':
      return dispatchVerdictAggregate(options, started);
    case 'monotonic-improvement':
      return dispatchMonotonicImprovement(options, started);
    case 'impact-scan':
      return dispatchImpactScan(options, started);
    case 'smoke-run':
      return dispatchSmokeRun(options, started);
    case 'canary-watch':
      return dispatchCanaryWatch(options, started);
    default: {
      // Exhaustiveness guard.
      const exhaustive: never = kind;
      throw new Error(`dispatchEvaluator: unknown evaluator kind ${String(exhaustive)}`);
    }
  }
}

/** Load an on-disk audit file (e.g. `.peaks/_runtime/<sid>/audit/security.md`)
 *  and project it to an `EvaluatorVerdictEnvelope`. Used by workflow yaml
 *  evaluators that point at on-disk artifacts. */
export function loadEnvelopeFromDisk(
  projectRoot: string,
  sid: string,
  rel: string,
  kind: 'security-review' | 'perf-baseline'
): EvaluatorVerdictEnvelope | null {
  const dir = tryGetSessionDir(projectRoot, sid);
  const path = dir.ok ? join(dir.dir, rel) : '';
  if (!path || !existsSync(path)) return null;
  const md = readFileSync(path, 'utf8');
  return parseAuditMarkdownEnvelope(md, kind);
}
