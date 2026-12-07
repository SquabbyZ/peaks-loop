// Output builders for `peaks codegraph init` (kept beside the command module).

import {
  CodegraphInitConflictError,
  type defaultCodegraphInitGuard
} from '../../services/codegraph/codegraph-service.js';
import { type repairCodegraphExcludeFromProject } from '../../services/codegraph/codegraph-exclude-repair.js';
import { fail, ok } from 'peaks-loop-shared/result';

import { printResult, type ProgramIO } from '../cli-helpers.js';

type InitGuardOutcome = ReturnType<typeof defaultCodegraphInitGuard>;
type ExcludeRepair = Awaited<ReturnType<typeof repairCodegraphExcludeFromProject>>;

export function printInitNoop(
  io: ProgramIO,
  asJson: boolean | undefined,
  guardOutcome: Extract<InitGuardOutcome, { status: 'noop-already-peaks-loop' }>
): void {
  printResult(
    io,
    ok(
      'codegraph.init',
      {
        guard: guardOutcome.status,
        codegraphDir: guardOutcome.codegraphDir,
        markerPresent: true
      },
      [],
      [
        `.codegraph/ is already managed by peaks-loop; init is a no-op. Marker: ${guardOutcome.codegraphDir}/.peaks-loop-marker`,
        'Run `peaks codegraph index` to (re)build the index without touching the schema.'
      ]
    ),
    asJson
  );
}

export function printInitConflict(
  io: ProgramIO,
  asJson: boolean | undefined,
  guardOutcome: Extract<InitGuardOutcome, { status: 'conflict-foreign-schema' }>
): void {
  const conflict = new CodegraphInitConflictError(
    `Refusing to init: ${guardOutcome.codegraphDir} already exists with a non-peaks-loop schema. ` +
      'Move or rename the foreign directory, then re-run `peaks codegraph init`.',
    guardOutcome.codegraphDir
  );
  printResult(
    io,
    fail(
      'codegraph.init',
      conflict.code,
      conflict.message,
      { codegraphDir: conflict.codegraphDir },
      [
        'Move or rename the foreign .codegraph/ directory before retrying.',
        'Or remove .codegraph/ if you are sure no other tool owns it.',
        'Or run `peaks codegraph init --project <path> --force` to delete the foreign directory and initialize fresh (no backup; a link or a peaks-loop-marked directory is refused).'
      ]
    ),
    asJson
  );
  process.exitCode = conflict.exitCode;
}

function buildInitNotes(
  guardOutcome: InitGuardOutcome,
  foreignRemoved: string | null,
  configRepair: ExcludeRepair
): string[] {
  const initNotes: string[] = [
    `Stamped peaks-loop marker at ${guardOutcome.codegraphDir}/.peaks-loop-marker`
  ];
  if (foreignRemoved !== null) {
    initNotes.push(
      `Removed the foreign ${foreignRemoved} (--force: deleted in place, no backup was kept), then initialized a fresh peaks-loop index.`
    );
  }
  if (configRepair.applied) {
    if (configRepair.rulesRemoved.length > 0) {
      initNotes.push(
        `Removed ${configRepair.rulesRemoved.length} exclude rule(s) that blocked tracked source files, recovering ${configRepair.filesRecovered} file(s); config backed up to ${configRepair.backupPath ?? ''}.`
      );
    }
    if (configRepair.reindexed) {
      initNotes.push('Rebuilt the codegraph index over the recovered files.');
    }
  }
  return initNotes;
}

export function printInitSuccess(
  io: ProgramIO,
  asJson: boolean | undefined,
  init: {
    guardOutcome: InitGuardOutcome;
    foreignRemoved: string | null;
    configRepair: ExcludeRepair;
  }
): void {
  const { guardOutcome, foreignRemoved, configRepair } = init;
  const initNotes = buildInitNotes(guardOutcome, foreignRemoved, configRepair);
  printResult(
    io,
    ok(
      'codegraph.init',
      {
        guard: guardOutcome.status,
        codegraphDir: guardOutcome.codegraphDir,
        ...(foreignRemoved === null
          ? {}
          : { foreignCodegraphRemoved: foreignRemoved, foreignCodegraphBackedUp: false }),
        markerWritten: true,
        excludeRepair: {
          applied: configRepair.applied,
          rulesRemoved: configRepair.rulesRemoved,
          filesRecovered: configRepair.filesRecovered,
          reindexed: configRepair.reindexed,
          backupPath: configRepair.backupPath,
          warning: configRepair.warning
        }
      },
      configRepair.warning === null ? [] : [configRepair.warning],
      initNotes
    ),
    asJson
  );
}
