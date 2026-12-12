/**
 * `peaks quality scope` — the draft/freeze commands, split from the main quality
 * command so both modules stay under the source line cap.
 */

import type { Command } from 'commander';
import { fail, getErrorMessage, ok } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import {
  buildDraftScope,
  draftScopePath,
  freezeScope,
  readDraftScope,
  writeScope
} from '../../services/quality/quality-scope-io.js';
import { loadQualityConfig } from '../../services/quality/quality-config.js';
import { QualityInputError, type ReleaseScope } from '../../services/quality/quality-types.js';

type CommonOptions = { project?: string; json?: boolean };
type ScopeDraftOptions = CommonOptions & { release?: string; write?: boolean };
type ScopeFreezeOptions = CommonOptions & { by?: string };

function projectRoot(options: CommonOptions): string {
  return options.project ?? process.cwd();
}

function summary(scope: ReleaseScope): {
  production: number;
  inTest: number;
  blocked: number;
  unknown: number;
} {
  const count = (decision: string): number =>
    scope.routeDecisions.filter((entry) => entry.decision === decision).length;
  return {
    production: count('production'),
    inTest: count('in-test'),
    blocked: count('blocked'),
    unknown: count('unknown')
  };
}

function runDraftAction(io: ProgramIO, options: ScopeDraftOptions): void {
  const root = projectRoot(options);
  try {
    if (options.release === undefined || options.release.length === 0) {
      throw new QualityInputError('QUALITY_RELEASE_ID_MISSING', '--release <id> is required');
    }
    const config = loadQualityConfig(root);
    const scope = buildDraftScope({ projectRoot: root, config, releaseId: options.release });
    const draftPath = draftScopePath(config);
    if (options.write === true) writeScope(root, draftPath, scope);
    printResult(
      io,
      {
        ...ok('quality.scope.draft', {
          scope,
          summary: summary(scope),
          draftPath: options.write === true ? draftPath : null
        }),
        nextActions: ['Ask the person to confirm the draft; the tool must not freeze it for them.']
      },
      options.json
    );
    process.exitCode = 0;
  } catch (error) {
    printResult(
      io,
      fail(
        'quality.scope.draft',
        error instanceof QualityInputError ? error.code : 'QUALITY_ERROR',
        getErrorMessage(error),
        { summary: null }
      ),
      options.json
    );
    process.exitCode = 2;
  }
}

function runFreezeAction(io: ProgramIO, options: ScopeFreezeOptions): void {
  const root = projectRoot(options);
  try {
    if (options.by === undefined || options.by.trim().length === 0) {
      throw new QualityInputError('QUALITY_SCOPE_FREEZE_REFUSED', '--by <person> is required');
    }
    const config = loadQualityConfig(root);
    const frozen = freezeScope(readDraftScope(root, config), options.by, new Date().toISOString());
    writeScope(root, config.scopePath, frozen);
    printResult(
      io,
      { ...ok('quality.scope.freeze', { scope: frozen, summary: summary(frozen) }) },
      options.json
    );
    process.exitCode = 0;
  } catch (error) {
    printResult(
      io,
      fail(
        'quality.scope.freeze',
        error instanceof QualityInputError ? error.code : 'QUALITY_ERROR',
        getErrorMessage(error),
        { scope: null }
      ),
      options.json
    );
    process.exitCode = 2;
  }
}

export function registerScopeCommands(quality: Command, io: ProgramIO): void {
  const scope = quality.command('scope').description('Generate and freeze the release scope draft');
  addJsonOption(
    scope
      .command('draft')
      .description(
        'Generate the read-only release-scope draft from tickets, git diff and build manifests'
      )
      .option('--project <path>', 'target project root (default: cwd)')
      .option('--release <id>', 'release identifier')
      .option('--write', 'write the draft next to the frozen scope', false)
  ).action((options: ScopeDraftOptions) => runDraftAction(io, options));

  addJsonOption(
    scope
      .command('freeze')
      .description('Freeze a confirmed draft and write release-scope.json')
      .option('--project <path>', 'target project root (default: cwd)')
      .option('--by <person>', 'person who confirmed the draft')
  ).action((options: ScopeFreezeOptions) => runFreezeAction(io, options));
}
