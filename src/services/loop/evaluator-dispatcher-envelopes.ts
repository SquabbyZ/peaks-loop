// src/services/loop/evaluator-dispatcher-envelopes.ts
//
// The envelope parsers for the evaluator dispatcher. They are pure and never
// throw: a CLI that exits non-zero still yields an envelope. Split out of
// `evaluator-dispatcher.ts` so that module stays under the raw-line cap; every
// member of the shape and every fallback string is unchanged.
import type { EvaluatorKind } from '../workflow/workflow-spec.js';
import {
  STDOUT_SUMMARY_MAX_CHARS,
  type EvaluatorVerdictEnvelope
} from './evaluator-dispatcher-types.js';

function gateActionFromVerdict(verdict: string): 'pass' | 'warn' | 'block' {
  if (verdict === 'pass' || verdict === 'warn' || verdict === 'block') return verdict;
  return 'warn';
}

/** Discriminated result for safeJson — callers can branch on `ok` instead of
 *  guessing whether a `null` return means "no input" vs "bad JSON". */
type LoadResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: 'PARSE_ERROR' };

export function safeJson(raw: string): LoadResult<unknown> {
  if (typeof raw !== 'string' || raw.length === 0) {
    return { ok: false, reason: 'PARSE_ERROR' };
  }
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, reason: 'PARSE_ERROR' };
  }
}

function normalizeViolation(raw: unknown): EvaluatorVerdictEnvelope['violations'][number] {
  if (raw === null || typeof raw !== 'object') {
    return { severity: 'MED', file: '<unknown>', line: 0, hint: String(raw) };
  }
  const v = raw as Record<string, unknown>;
  const sev =
    typeof v['severity'] === 'string'
      ? (v['severity'] as 'CRITICAL' | 'HIGH' | 'MED' | 'LOW')
      : 'MED';
  const file = typeof v['file'] === 'string' ? v['file'] : '<unknown>';
  const line = typeof v['line'] === 'number' ? v['line'] : 0;
  const hint = typeof v['hint'] === 'string' ? v['hint'] : '';
  const dimension = typeof v['dimension'] === 'string' ? v['dimension'] : undefined;
  const out: EvaluatorVerdictEnvelope['violations'][number] =
    dimension !== undefined
      ? { severity: sev, file, line, hint, dimension }
      : { severity: sev, file, line, hint };
  return out;
}

function reasonToViolation(reason: unknown): EvaluatorVerdictEnvelope['violations'][number] {
  if (typeof reason === 'string') {
    return { severity: 'MED', file: '<verdict>', line: 0, hint: reason };
  }
  if (reason !== null && typeof reason === 'object') {
    const r = reason as Record<string, unknown>;
    return {
      severity:
        typeof r['severity'] === 'string'
          ? (r['severity'] as 'CRITICAL' | 'HIGH' | 'MED' | 'LOW')
          : 'MED',
      file: typeof r['file'] === 'string' ? r['file'] : '<verdict>',
      line: typeof r['line'] === 'number' ? r['line'] : 0,
      hint: typeof r['hint'] === 'string' ? r['hint'] : JSON.stringify(reason)
    };
  }
  return { severity: 'MED', file: '<verdict>', line: 0, hint: String(reason) };
}

export function parseKarpathyEnvelope(
  stdout: string,
  exitCode: number,
  started: number
): EvaluatorVerdictEnvelope {
  const wall = (Date.now() - started) / 1000;
  const parsed = safeJson(stdout);
  if (!parsed.ok) {
    return {
      kind: 'karpathy',
      passed: exitCode === 0,
      gateAction: exitCode === 0 ? 'pass' : 'block',
      violations: [],
      summary: stdout.slice(0, STDOUT_SUMMARY_MAX_CHARS),
      wallSeconds: wall,
      degraded: true
    };
  }
  const obj = parsed.value as Record<string, unknown>;
  const data = (obj['data'] ?? obj) as Record<string, unknown>;
  const passed = data['passed'] === true;
  const gateAction =
    typeof data['gateAction'] === 'string'
      ? gateActionFromVerdict(data['gateAction'])
      : passed
        ? 'pass'
        : 'block';
  const violationsRaw = Array.isArray(data['violations']) ? data['violations'] : [];
  const violations = violationsRaw.map((v) => normalizeViolation(v));
  return {
    kind: 'karpathy',
    passed,
    gateAction,
    violations,
    summary: typeof data['summary'] === 'string' ? data['summary'] : 'karpathy review',
    wallSeconds: wall,
    degraded: false
  };
}

export function parseCodeReviewEnvelope(
  stdout: string,
  exitCode: number,
  started: number
): EvaluatorVerdictEnvelope {
  // code-review emits the same shape as karpathy (Karpathy §4 envelope).
  return envelopeAs(parseKarpathyEnvelope(stdout, exitCode, started), 'code-review');
}

export function parseSecurityEnvelope(
  stdout: string,
  exitCode: number,
  started: number
): EvaluatorVerdictEnvelope {
  const wall = (Date.now() - started) / 1000;
  const parsed = safeJson(stdout);
  if (!parsed.ok) {
    return {
      kind: 'security-review',
      passed: exitCode === 0,
      gateAction: exitCode === 0 ? 'pass' : 'warn',
      violations: [],
      summary: stdout.slice(0, STDOUT_SUMMARY_MAX_CHARS),
      wallSeconds: wall,
      degraded: true
    };
  }
  const obj = parsed.value as Record<string, unknown>;
  const data = (obj['data'] ?? obj) as Record<string, unknown>;
  const verdict =
    typeof data['verdict'] === 'string' ? data['verdict'] : exitCode === 0 ? 'pass' : 'warn';
  const violationsRaw = Array.isArray(data['violations']) ? data['violations'] : [];
  const violations = violationsRaw.map((v) => normalizeViolation(v));
  return {
    kind: 'security-review',
    passed: verdict === 'pass',
    gateAction: gateActionFromVerdict(verdict),
    violations,
    summary: typeof data['summary'] === 'string' ? data['summary'] : 'security review',
    wallSeconds: wall,
    degraded: false
  };
}

export function parsePerfEnvelope(
  stdout: string,
  exitCode: number,
  started: number
): EvaluatorVerdictEnvelope {
  const wall = (Date.now() - started) / 1000;
  const parsed = safeJson(stdout);
  if (!parsed.ok) {
    return {
      kind: 'perf-baseline',
      passed: exitCode === 0,
      gateAction: exitCode === 0 ? 'pass' : 'warn',
      violations: [],
      summary: stdout.slice(0, STDOUT_SUMMARY_MAX_CHARS),
      wallSeconds: wall,
      degraded: true
    };
  }
  const obj = parsed.value as Record<string, unknown>;
  const data = (obj['data'] ?? obj) as Record<string, unknown>;
  const verdict =
    typeof data['verdict'] === 'string' ? data['verdict'] : exitCode === 0 ? 'pass' : 'warn';
  const violationsRaw = Array.isArray(data['violations']) ? data['violations'] : [];
  const violations = violationsRaw.map((v) => normalizeViolation(v));
  return {
    kind: 'perf-baseline',
    passed: verdict === 'pass',
    gateAction: gateActionFromVerdict(verdict),
    violations,
    summary: typeof data['summary'] === 'string' ? data['summary'] : 'perf baseline review',
    wallSeconds: wall,
    degraded: false
  };
}

export function parseVerdictAggregateEnvelope(
  stdout: string,
  exitCode: number,
  started: number
): EvaluatorVerdictEnvelope {
  const wall = (Date.now() - started) / 1000;
  const parsed = safeJson(stdout);
  if (!parsed.ok) {
    return {
      kind: 'verdict-aggregate',
      passed: exitCode === 0,
      gateAction: exitCode === 0 ? 'pass' : 'block',
      violations: [],
      summary: stdout.slice(0, STDOUT_SUMMARY_MAX_CHARS),
      wallSeconds: wall,
      degraded: true
    };
  }
  const obj = parsed.value as Record<string, unknown>;
  const data = (obj['data'] ?? obj) as Record<string, unknown>;
  const verdict =
    typeof data['verdict'] === 'string' ? data['verdict'] : exitCode === 0 ? 'pass' : 'block';
  const reasonsRaw = Array.isArray(data['reasons']) ? data['reasons'] : [];
  const violations = reasonsRaw.map((r) => reasonToViolation(r));
  return {
    kind: 'verdict-aggregate',
    passed: verdict === 'pass',
    gateAction: gateActionFromVerdict(verdict),
    violations,
    summary: `verdict-aggregate: ${verdict}`,
    wallSeconds: wall,
    degraded: false
  };
}

// Tiny ergonomic helper so we can re-emit an envelope with a different `kind`.
// (Implementation note: this is a free function rather than a method — the
// EvaluatorVerdictEnvelope interface is plain data, and adding methods via
// `declare module` makes TS treat them as required properties.)
export function envelopeAs(
  envelope: EvaluatorVerdictEnvelope,
  kind: EvaluatorKind
): EvaluatorVerdictEnvelope {
  return { ...envelope, kind };
}
