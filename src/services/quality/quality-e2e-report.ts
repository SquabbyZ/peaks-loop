/**
 * The report-1 parser for the E2E check. It reads only the bounded fields the
 * verdict needs — run status, summary counts, and each regular AND serial-group
 * step's cache mode, replay progress, model name and call count. A partial
 * document is unparseable, so a truncated report can never pass.
 */

/* eslint-disable no-magic-numbers -- bounded report parsing */

import type { E2eCacheMode, E2eHealedStep } from './quality-e2e-types.js';

const ONE_MODEL_CALL = 1;

export type ParsedE2eStep = {
  readonly test: string;
  readonly step: string;
  readonly status: string;
  readonly cacheMode: E2eCacheMode;
  readonly reason: string | null;
  readonly replayedActions: number;
  readonly totalActions: number;
  readonly model: string | null;
  readonly modelCalls: number;
  readonly healed: boolean;
};

export type ParsedE2eResult = {
  readonly file: string;
  readonly test: string;
  readonly status: string;
  readonly selected: boolean;
  readonly steps: readonly ParsedE2eStep[];
  readonly healedSteps: readonly E2eHealedStep[];
  readonly deterministic: boolean;
  readonly modelCalls: number;
};

export type ParsedE2eReport = {
  readonly runStatus: string;
  readonly exitCode: number | null;
  readonly summary: {
    readonly selected: number;
    readonly executed: number;
    readonly passed: number;
    readonly failed: number;
    readonly interrupted: number;
    readonly flaky: number;
    readonly skipped: number;
  };
  /** `run.usage` model tokens (prompt-cache tokens included); 0 when absent. */
  readonly usageModelTokens: number;
  /** Regular results plus every serial-group member's result. */
  readonly results: readonly ParsedE2eResult[];
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function numberField(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function stringField(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function cacheModeOf(value: unknown): E2eCacheMode {
  if (value === 'self-finalized' || value === 'agent-concluded' || value === 'missed') {
    return value;
  }
  return 'unknown';
}

function titleOf(result: Record<string, unknown>): string {
  const parts = asArray(result['titlePath'])
    .map((part) => stringField(part))
    .filter((part): part is string => part !== null);
  if (parts.length > 0) return parts.join(' › ');
  return stringField(result['file']) ?? '(unnamed test)';
}

function labelOf(step: Record<string, unknown>): string {
  return (
    stringField(step['label']) ??
    stringField(step['api']) ??
    stringField(step['id']) ??
    `step ${numberField(step['index'])}`
  );
}

function cacheNumber(cache: Record<string, unknown> | null, key: string): number {
  return cache === null ? 0 : numberField(cache[key]);
}

function cacheReason(cache: Record<string, unknown> | null): string | null {
  return cache === null ? null : stringField(cache['reason']);
}

function modelCallsOf(
  metrics: Record<string, unknown> | null,
  model: Record<string, unknown> | null
): number {
  const counted = metrics === null ? 0 : numberField(metrics['modelCalls']);
  return counted === 0 && model !== null ? ONE_MODEL_CALL : counted;
}

function healedOf(cacheMode: E2eCacheMode, model: Record<string, unknown> | null): boolean {
  if (cacheMode === 'agent-concluded' || cacheMode === 'missed') return true;
  return model !== null && cacheMode !== 'self-finalized';
}

function stepOf(test: string, raw: unknown): ParsedE2eStep {
  const step = asRecord(raw) ?? {};
  const cache = asRecord(step['cache']);
  const model = asRecord(step['model']);
  const cacheMode = cache === null ? 'unknown' : cacheModeOf(cache['mode']);
  return {
    test,
    step: labelOf(step),
    status: stringField(step['status']) ?? 'unknown',
    cacheMode,
    reason: cacheReason(cache),
    replayedActions: cacheNumber(cache, 'replayedActions'),
    totalActions: cacheNumber(cache, 'totalActions'),
    model: model === null ? null : stringField(model['model']),
    modelCalls: modelCallsOf(asRecord(step['metrics']), model),
    healed: healedOf(cacheMode, model)
  };
}

function builtResult(input: {
  readonly file: string;
  readonly test: string;
  readonly status: string;
  readonly selected: boolean;
  readonly steps: readonly ParsedE2eStep[];
}): ParsedE2eResult {
  const { file, test, status, selected, steps } = input;
  const healedSteps: E2eHealedStep[] = steps
    .filter((step) => step.healed)
    .map((step) => ({
      test: step.test,
      step: step.step,
      cacheMode: step.cacheMode,
      reason: step.reason,
      replayedActions: step.replayedActions,
      totalActions: step.totalActions,
      model: step.model
    }));
  const modelCalls = steps.reduce((sum, step) => sum + step.modelCalls, 0);
  return {
    file,
    test,
    status,
    selected,
    steps,
    healedSteps,
    // A clean pass needs a real, executed, model-free result. A zero-step row
    // (the duplicate serial member in `run.results`) is never deterministic.
    deterministic:
      status === 'passed' && healedSteps.length === 0 && steps.length > 0 && modelCalls === 0,
    modelCalls
  };
}

function resultOf(raw: unknown): ParsedE2eResult {
  const result = asRecord(raw) ?? {};
  const test = titleOf(result);
  const steps = asArray(result['attempts']).flatMap((attempt) =>
    asArray((asRecord(attempt) ?? {})['steps']).map((step) => stepOf(test, step))
  );
  return builtResult({
    file: stringField(result['file']) ?? '',
    test,
    status: stringField(result['status']) ?? 'unknown',
    selected: result['selected'] !== false,
    steps
  });
}

/** Every serial-group member, so its steps reach the model-call accounting. */
function serialResultsOf(raw: unknown): ParsedE2eResult[] {
  return asArray(raw).flatMap((rawGroup) => {
    const group = asRecord(rawGroup) ?? {};
    const title = titleOf(group);
    const file = stringField(group['file']) ?? '';
    return asArray(group['attempts']).flatMap((rawAttempt) => {
      const attempt = asRecord(rawAttempt) ?? {};
      return asArray(attempt['members']).map((rawMember) => {
        const member = asRecord(rawMember) ?? {};
        const memberName = stringField(member['testId']) ?? stringField(member['id']) ?? 'member';
        const test = `${title} › ${memberName}`;
        const steps = asArray(member['steps']).map((step) => stepOf(test, step));
        return builtResult({
          file,
          test,
          status: stringField(member['status']) ?? 'unknown',
          selected: true,
          steps
        });
      });
    });
  });
}

/**
 * Parse a report-1 document. A partial object, a missing summary or a missing
 * `results` array is unparseable (null), so a truncated report can never pass.
 */
export function parseE2eReport(raw: unknown): ParsedE2eReport | null {
  const root = asRecord(raw);
  if (root === null || root['schemaVersion'] !== 'report-1') return null;
  const run = asRecord(root['run']);
  if (run === null) return null;
  const summary = asRecord(run['summary']);
  if (summary === null || !Array.isArray(run['results'])) return null;
  const usage = asRecord(run['usage']);
  const usageModelTokens =
    usage === null
      ? 0
      : numberField(usage['modelTokens']) + numberField(usage['modelCachedTokens']);
  return {
    runStatus: stringField(run['status']) ?? 'unknown',
    exitCode: typeof run['exitCode'] === 'number' ? run['exitCode'] : null,
    summary: {
      selected: numberField(summary['selected']),
      executed: numberField(summary['executed']),
      passed: numberField(summary['passed']),
      failed: numberField(summary['failed']),
      interrupted: numberField(summary['interrupted']),
      flaky: numberField(summary['flaky']),
      skipped: numberField(summary['skipped'])
    },
    usageModelTokens,
    results: [
      // A serial member is counted through `serialGroups` only; its zero-step
      // duplicate row in `results` must not become a clean deterministic pass.
      ...asArray(run['results'])
        .filter((entry) => {
          const row = asRecord(entry);
          return row === null || stringField(row['serialGroupId']) === null;
        })
        .map((result) => resultOf(result)),
      ...serialResultsOf(run['serialGroups'])
    ]
  };
}
