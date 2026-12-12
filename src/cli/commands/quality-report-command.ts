/**
 * `peaks quality report` — the aggregate release report surface.
 */

import type { Command } from 'commander';
import { fail, getErrorMessage, ok, type ResultEnvelope } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { loadQualityConfig } from '../../services/quality/quality-config.js';
import { loadFrozenScope } from '../../services/quality/quality-scope-io.js';
import {
  runAggregateReport,
  type AggregateOutcome
} from '../../services/quality/quality-report.js';
import type { AggregateReport } from '../../services/quality/quality-report-types.js';
import { QualityInputError } from '../../services/quality/quality-types.js';

type ReportOptions = { project?: string; release?: string; json?: boolean };

function reportEnvelope(outcome: AggregateOutcome): ResultEnvelope<AggregateReport> {
  const { report, code } = outcome;
  if (report.status === 'pass') {
    return { ...ok('quality.report', report), code };
  }
  return {
    ...fail('quality.report', code, report.summary, report, [
      'Run or fix every required check, then generate the report again; a not-run or missing check is never green.'
    ]),
    code
  };
}

export function registerReportCommand(quality: Command, io: ProgramIO): void {
  addJsonOption(
    quality
      .command('report')
      .description(
        'Roll up every check for one release with totals, dimensions, evidence and four role-aware summaries'
      )
      .option('--release <id>', 'release identifier (default: the frozen scope release)')
      .option('--project <path>', 'target project root (default: cwd)')
  ).action((options: ReportOptions) => {
    const root = options.project ?? process.cwd();
    try {
      const config = loadQualityConfig(root);
      const releaseId = options.release ?? loadFrozenScope(root, config).releaseId;
      const outcome = runAggregateReport({ projectRoot: root, config, releaseId });
      printResult(io, reportEnvelope(outcome), options.json ?? false);
      process.exitCode = outcome.exitCode;
    } catch (error) {
      printResult(
        io,
        fail(
          'quality.report',
          error instanceof QualityInputError ? error.code : 'QUALITY_ERROR',
          getErrorMessage(error),
          { status: 'blocked', checks: [] },
          ['Verify the quality config, frozen scope and ledger before generating the report.']
        ),
        options.json ?? false
      );
      process.exitCode = 2;
    }
  });
}
