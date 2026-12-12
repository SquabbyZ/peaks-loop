/**
 * OpenAPI contract check for the quality lane.
 *
 * Reuses the existing `peaks api check --diff` service (DIFF001–DIFF009); the
 * rules are not copied. A baseline must exist and be human-confirmed, a missing
 * or unconfirmed baseline is not-run, and a breaking change fails.
 */

import { existsSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';
import { checkApiDiff } from '../api-check/api-check-diff.js';
import { ApiCheckInputError, type ApiDiffReport } from '../api-check/api-check-types.js';
import type { MeasurementSummary } from './quality-measurement-types.js';
import { CONTRACT_CONTROL_LOOP, measurementFinding } from './quality-measurement-plain-language.js';
import {
  baseMeasurementReport,
  environmentHash,
  finishMeasurementReport,
  ledgerContext,
  type MeasurementCheckOptions
} from './quality-measurement-report.js';
import {
  QualityInputError,
  type QualityCheckReport,
  type QualityFinding
} from './quality-types.js';

function projectFile(projectRoot: string, path: string | null, label: string): string {
  if (path === null) {
    throw new QualityInputError(
      'QUALITY_CONTRACT_PATHS_MISSING',
      `config.contract.${label} is not configured`
    );
  }
  const absolute = resolve(projectRoot, path);
  const rel = normalizePath(relative(projectRoot, absolute));
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new QualityInputError(
      'QUALITY_CONTRACT_PATH_OUTSIDE',
      `config.contract.${label} must stay under the project root`
    );
  }
  if (!existsSync(absolute)) {
    throw new QualityInputError(
      'QUALITY_CONTRACT_DOCUMENT_MISSING',
      `${label} document not found: ${rel}`
    );
  }
  return rel;
}

type DiffOutcome =
  | { readonly ok: true; readonly diff: ApiDiffReport }
  | { readonly ok: false; readonly code: string; readonly message: string };

function compare(projectRoot: string, baseline: string, current: string): DiffOutcome {
  try {
    return {
      ok: true,
      diff: checkApiDiff({
        projectRoot,
        basePath: join(projectRoot, baseline),
        headPath: join(projectRoot, current)
      })
    };
  } catch (error) {
    if (!(error instanceof ApiCheckInputError)) throw error;
    return { ok: false, code: 'QUALITY_CONTRACT_UNEVALUABLE', message: error.message };
  }
}

function breakingFindings(diff: ApiDiffReport): QualityFinding[] {
  return diff.breaking.map((entry) =>
    measurementFinding({
      checkId: 'contract',
      ruleId: 'QUALITY_CONTRACT_BREAKING',
      message: `${entry.code} ${entry.location}: ${entry.message}`
    })
  );
}

function summaryOf(
  baseline: string,
  current: string,
  diff: ApiDiffReport,
  envHash: string
): MeasurementSummary {
  return {
    kind: 'contract',
    toolVersion: 'peaks-api-check',
    environmentHash: envHash,
    endpoints: [],
    retry: null,
    lighthouse: null,
    contract: { baseline, current, breaking: diff.breaking.length }
  };
}

function notRun(input: {
  readonly options: MeasurementCheckOptions;
  readonly context: ReturnType<typeof ledgerContext>;
  readonly base: QualityCheckReport;
  readonly code: string;
  readonly message: string;
}): QualityCheckReport {
  return finishMeasurementReport({
    options: input.options,
    context: input.context,
    report: { ...input.base, reasonCode: input.code, warnings: [input.message] }
  });
}

function finalReport(input: {
  readonly options: MeasurementCheckOptions;
  readonly context: ReturnType<typeof ledgerContext>;
  readonly base: QualityCheckReport;
  readonly baseline: string;
  readonly current: string;
  readonly diff: ApiDiffReport;
  readonly envHash: string;
}): QualityCheckReport {
  const findings = breakingFindings(input.diff);
  return finishMeasurementReport({
    options: input.options,
    context: input.context,
    report: {
      ...input.base,
      status: findings.length === 0 ? 'pass' : 'fail',
      findings,
      scorecard: {
        total: findings.length === 0 ? 100 : 0,
        dimensions: [
          {
            dimension: 'contract_compatibility',
            score: findings.length === 0 ? 100 : 0,
            weight: 1,
            evidence: `${input.diff.breaking.length} breaking change(s); ${input.diff.compatible.length} compatible change(s)`
          }
        ]
      },
      measurements: summaryOf(input.baseline, input.current, input.diff, input.envHash)
    }
  });
}

/** Run the contract check. An unconfirmed or unreadable baseline is not-run. */
export function runContractCheck(options: MeasurementCheckOptions): QualityCheckReport {
  const startedAt = (options.now ?? new Date()).toISOString();
  const context = ledgerContext(options.projectRoot, options.config);
  const envHash = environmentHash('contract');
  const base = baseMeasurementReport({
    options,
    kind: 'contract',
    controlLoop: CONTRACT_CONTROL_LOOP,
    startedAt
  });
  const config = options.config.contract;
  if (config.baselineConfirmedBy === null || config.baselineConfirmedAt === null) {
    return notRun({
      options,
      context,
      base,
      code: 'QUALITY_CONTRACT_BASELINE_UNCONFIRMED',
      message: 'the baseline has no human confirmation record; the comparison is not-run'
    });
  }
  let baseline: string;
  let current: string;
  try {
    baseline = projectFile(options.projectRoot, config.baselinePath, 'baselinePath');
    current = projectFile(options.projectRoot, config.currentPath, 'currentPath');
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    return notRun({ options, context, base, code: error.code, message: error.message });
  }
  const compared = compare(options.projectRoot, baseline, current);
  if (!compared.ok) {
    return notRun({ options, context, base, code: compared.code, message: compared.message });
  }
  return finalReport({
    options,
    context,
    base,
    baseline,
    current,
    diff: compared.diff,
    envHash
  });
}
