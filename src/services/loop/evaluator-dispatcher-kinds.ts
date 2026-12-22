// src/services/loop/evaluator-dispatcher-kinds.ts
//
// One sender per evaluator kind. Each maps the kind to an existing peaks-loop
// CLI surface (or, for the monotonic guard, to an intra-process check) and parses
// the result into the shared verdict envelope. Split out of
// `evaluator-dispatcher.ts`; argv, messages and fallbacks are unchanged.
import { execPeaks } from './evaluator-dispatcher-exec.js';
import {
  parseCodeReviewEnvelope,
  parseKarpathyEnvelope,
  parsePerfEnvelope,
  parseSecurityEnvelope,
  parseVerdictAggregateEnvelope,
  safeJson
} from './evaluator-dispatcher-envelopes.js';
import {
  STDOUT_SUMMARY_MAX_CHARS,
  type DispatchOptions,
  type EvaluatorVerdictEnvelope
} from './evaluator-dispatcher-types.js';

export function dispatchKarpathy(opts: DispatchOptions, started: number): EvaluatorVerdictEnvelope {
  const args = [
    'code-review',
    'karpathy',
    '--project',
    opts.projectRoot,
    '--rid',
    opts.rid,
    '--json'
  ];
  const { stdout, exitCode } = execPeaks(args, opts.projectRoot, opts.peaksBin);
  return parseKarpathyEnvelope(stdout, exitCode, started);
}

export function dispatchCodeReview(
  opts: DispatchOptions,
  started: number
): EvaluatorVerdictEnvelope {
  const args = ['code-review', 'run', '--project', opts.projectRoot, '--rid', opts.rid, '--json'];
  const { stdout, exitCode } = execPeaks(args, opts.projectRoot, opts.peaksBin);
  return parseCodeReviewEnvelope(stdout, exitCode, started);
}

export function dispatchSecurityReview(
  opts: DispatchOptions,
  started: number
): EvaluatorVerdictEnvelope {
  const args = [
    'security-audit',
    'run',
    '--project',
    opts.projectRoot,
    '--rid',
    opts.rid,
    '--json'
  ];
  const { stdout, exitCode } = execPeaks(args, opts.projectRoot, opts.peaksBin);
  return parseSecurityEnvelope(stdout, exitCode, started);
}

export function dispatchPerfBaseline(
  opts: DispatchOptions,
  started: number
): EvaluatorVerdictEnvelope {
  const args = ['perf-audit', 'run', '--project', opts.projectRoot, '--rid', opts.rid, '--json'];
  const { stdout, exitCode } = execPeaks(args, opts.projectRoot, opts.peaksBin);
  return parsePerfEnvelope(stdout, exitCode, started);
}

export function dispatchVerdictAggregate(
  opts: DispatchOptions,
  started: number
): EvaluatorVerdictEnvelope {
  const args = [
    'verdict',
    'aggregate',
    '--from-rid',
    opts.rid,
    '--project',
    opts.projectRoot,
    '--json'
  ];
  const { stdout, exitCode } = execPeaks(args, opts.projectRoot, opts.peaksBin);
  return parseVerdictAggregateEnvelope(stdout, exitCode, started);
}

export function dispatchImpactScan(
  opts: DispatchOptions,
  started: number
): EvaluatorVerdictEnvelope {
  // `peaks impact scan --files <list>` requires a comma-separated file
  // list. From the loop dispatcher we forward `scope` (which is the
  // evaluator scope expression) as the file list when present; when
  // absent we degrade to a warn envelope (sketch-grade acceptance).
  const files = opts.scope && opts.scope.length > 0 ? opts.scope : '';
  if (files.length === 0) {
    const wall = (Date.now() - started) / 1000;
    return {
      kind: 'impact-scan',
      passed: false,
      gateAction: 'warn',
      violations: [
        {
          severity: 'MED',
          file: '<loop>',
          line: 0,
          hint: 'impact-scan dispatcher requires scope (a comma-separated file list); set the evaluator scope on the workflow yaml'
        }
      ],
      summary: 'impact-scan: missing scope/files',
      wallSeconds: wall,
      degraded: true
    };
  }
  const args = ['impact', 'scan', '--files', files, '--project', opts.projectRoot, '--json'];
  const { stdout, exitCode } = execPeaks(args, opts.projectRoot, opts.peaksBin);
  return parseGenericEnvelope(stdout, exitCode, started, {
    kind: 'impact-scan',
    summaryPrefix: 'impact-scan: '
  });
}

export function dispatchSmokeRun(opts: DispatchOptions, started: number): EvaluatorVerdictEnvelope {
  // `peaks smoke run` is a no-op recorder (returns a dry summary by
  // default). Pure sketch-grade surface.
  const args = ['smoke', 'run', '--project', opts.projectRoot, '--json'];
  const { stdout, exitCode } = execPeaks(args, opts.projectRoot, opts.peaksBin);
  return parseGenericEnvelope(stdout, exitCode, started, {
    kind: 'smoke-run',
    summaryPrefix: 'smoke-run: '
  });
}

export function dispatchCanaryWatch(
  opts: DispatchOptions,
  started: number
): EvaluatorVerdictEnvelope {
  // `peaks release canary --version <v>` requires a version label. We
  // forward `scope` when supplied (interpreted as the canary version),
  // otherwise degrade to a warn envelope (sketch-grade acceptance).
  const version = opts.scope && opts.scope.length > 0 ? opts.scope : '';
  if (version.length === 0) {
    const wall = (Date.now() - started) / 1000;
    return {
      kind: 'canary-watch',
      passed: false,
      gateAction: 'warn',
      violations: [
        {
          severity: 'MED',
          file: '<loop>',
          line: 0,
          hint: 'canary-watch dispatcher requires scope (the canary version label); set the evaluator scope on the workflow yaml'
        }
      ],
      summary: 'canary-watch: missing version',
      wallSeconds: wall,
      degraded: true
    };
  }
  const args = ['release', 'canary', '--version', version, '--project', opts.projectRoot, '--json'];
  const { stdout, exitCode } = execPeaks(args, opts.projectRoot, opts.peaksBin);
  return parseGenericEnvelope(stdout, exitCode, started, {
    kind: 'canary-watch',
    summaryPrefix: 'canary-watch: '
  });
}

/** Generic envelope parser for the 3 G13/G14/G15 sketch-grade evaluators
 *  — they share shape (data.ok + data.count + data.summary). */
function parseGenericEnvelope(
  stdout: string,
  exitCode: number,
  started: number,
  options: {
    readonly kind: 'impact-scan' | 'smoke-run' | 'canary-watch';
    readonly summaryPrefix: string;
  }
): EvaluatorVerdictEnvelope {
  const wall = (Date.now() - started) / 1000;
  const parsed = safeJson(stdout);
  if (!parsed.ok) {
    return {
      kind: options.kind,
      passed: exitCode === 0,
      gateAction: exitCode === 0 ? 'pass' : 'warn',
      violations: [],
      summary: stdout.slice(0, STDOUT_SUMMARY_MAX_CHARS),
      wallSeconds: wall,
      degraded: true
    };
  }
  const obj = (parsed.value ?? {}) as Record<string, unknown>;
  const data = (obj['data'] ?? obj) as Record<string, unknown>;
  return {
    kind: options.kind,
    passed: exitCode === 0,
    gateAction: exitCode === 0 ? 'pass' : 'warn',
    violations: [],
    summary:
      typeof data['summary'] === 'string'
        ? options.summaryPrefix + data['summary']
        : options.summaryPrefix + (exitCode === 0 ? 'ok' : 'failed'),
    wallSeconds: wall,
    degraded: false
  };
}
