/**
 * `src/cli/commands/observability-commands-first-pass.ts`
 *
 * `peaks observability first-pass` — the read/measure command for the role
 * first-pass signal. It projects the recorded `slice-transition` streams,
 * writes the window artifact, and prints the envelope an LLM consumes.
 *
 * Registered as a SUBCOMMAND of `observability`; it is not a new top-level
 * command.
 */

import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import {
  runFirstPassProjection,
  type FirstPassRunResult
} from '../../services/observability/first-pass-artifact.js';
import type { FirstPassArtifact } from '../../services/observability/first-pass-projection.js';
import { resolveProjectRoot } from './observability-commands-queries.js';

type FirstPassOptions = {
  project?: string;
  json?: boolean;
  from?: string;
  to?: string;
  session?: string;
};

function insufficientReason(artifact: FirstPassArtifact): string {
  const unmeasured = artifact.unmeasured.keys.reduce((sum, row) => sum + row.count, 0);
  const total = artifact.measured.keys + unmeasured;
  const share = total === 0 ? 0 : unmeasured / total;
  if (artifact.measured.keys < artifact.spec.measuredMinKeys) {
    return `measured keys ${String(artifact.measured.keys)} < ${String(artifact.spec.measuredMinKeys)}`;
  }
  return `unmeasured key share ${share.toFixed(2)} > ${artifact.spec.unmeasuredMaxShare.toFixed(2)}`;
}

function envelopeOf(result: FirstPassRunResult): Record<string, unknown> {
  const artifact = result.artifact;
  return {
    signal: artifact.signal,
    spec: artifact.spec,
    window: artifact.window,
    measured: artifact.measured,
    unmeasured: artifact.unmeasured,
    roles: artifact.roles,
    verdict: artifact.verdict,
    artifactPath: result.artifactPath
  };
}

function runFirstPass(io: ProgramIO, options: FirstPassOptions): void {
  const projectRoot = resolveProjectRoot(options.project);
  try {
    const result = runFirstPassProjection(projectRoot, {
      ...(options.from !== undefined ? { from: options.from } : {}),
      ...(options.to !== undefined ? { to: options.to } : {}),
      ...(options.session !== undefined ? { sessionId: options.session } : {})
    });
    const warnings: string[] = [];
    if (result.artifact.window.events === 0) {
      warnings.push(
        'No slice-transition events fall in this window; the projection has no measured keys.'
      );
    }
    if (result.artifact.verdict === 'insufficient-data') {
      warnings.push(`insufficient-data: ${insufficientReason(result.artifact)}`);
    }
    printResult(io, ok('observability.first-pass', envelopeOf(result), warnings), options.json);
  } catch (error) {
    printResult(
      io,
      fail(
        'observability.first-pass',
        'OBSERVABILITY_FIRST_PASS_FAILED',
        getErrorMessage(error),
        { projectRoot },
        ['Pass `--from` / `--to` as ISO timestamps, or omit them for the whole recorded history']
      ),
      options.json
    );
    process.exitCode = 1;
  }
}

export function registerFirstPassCommand(observability: Command, io: ProgramIO): void {
  addJsonOption(
    observability
      .command('first-pass')
      .description(
        'Deterministic role first-pass projection over the slice-transition streams. Key = (sliceRid, detail.to); only a prerequisite CHECK event measures first pass, so move-only keys are reported unmeasured rather than blocked. Writes .peaks/_runtime/<sessionId>/observability/first-pass/<windowId>.json and prints the signal envelope.'
      )
      .option('--project <path>', 'target project root (defaults to git root or cwd)')
      .option('--from <iso>', 'inclusive lower bound on event timestamps (ISO 8601)')
      .option('--to <iso>', 'inclusive upper bound on event timestamps (ISO 8601)')
      .option('--session <sessionId>', 'scope to one session stream (defaults to every stream)')
  ).action((options: FirstPassOptions) => runFirstPass(io, options));
}
