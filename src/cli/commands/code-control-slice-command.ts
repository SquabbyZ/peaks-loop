/**
 * `peaks code control slice` — declare a slice's kind and upstream setpoint,
 * then read the stored declaration back.
 *
 * The group hangs under the existing `peaks code control` command and adds no
 * top-level verb. `declare` validates the slice shape, resolves the setpoint
 * against the project (a brief is frozen by repo-relative path and sha256, or
 * `none` records why no brief exists) and stores the declaration plus the
 * setpoint history a re-declaration appends. `show` re-reads that declaration
 * and reports visible drift in the brief as `setpointState`.
 *
 * Refusals are raised as `CommanderError`, never `process.exit`: a caller that
 * overrides exit (the real program, and every test) observes a rejection
 * instead of a terminated process.
 */

import { CommanderError, Option, type Command } from 'commander';

import type { ProgramIO } from '../cli-helpers.js';
import {
  resolveCanonicalProjectRoot,
  resolveWritableProjectRoot
} from '../../services/config/config-safety.js';
import {
  validateSliceDeclaration,
  type SliceDeclaration
} from '../../services/control/slice-declaration.js';
import {
  readStoredSliceDeclaration,
  writeStoredSliceDeclaration
} from '../../services/control/slice-declaration-store.js';
import {
  appendSetpointHistory,
  deriveSetpointState,
  resolveSetpoint,
  setpointLabel,
  type SetpointRequest,
  type SetpointState
} from '../../services/control/slice-setpoint.js';

const SAFE_RID = /^[A-Za-z0-9._-]+$/;

type SliceDeclareOptions = {
  rid: string;
  kind: 'execution' | 'exploration';
  discoveryPoint?: string;
  question?: string;
  timeBox?: string;
  setpoint?: string;
  setpointReason?: string;
  project?: string;
  json?: boolean;
};

type SliceShowOptions = {
  rid: string;
  project?: string;
  json?: boolean;
};

type SliceShowReport = {
  readonly declaration: SliceDeclaration;
  readonly setpoint: SliceDeclaration['setpoint'];
  readonly setpointHistory: readonly SliceDeclaration['setpoint'][];
  readonly setpointState: SetpointState;
};

function emit(io: ProgramIO, payload: unknown, json: boolean | undefined): void {
  const text = `${JSON.stringify(payload, null, json === true ? 0 : 2)}\n`;
  // The group is also registered without an output sink (the CLI tests do), so
  // a missing writer is silent rather than fatal; every real caller passes one.
  if (typeof io.stdout === 'function') io.stdout(text);
}

function minutesOf(value: string | undefined): number {
  return value === undefined ? Number.NaN : Number(value);
}

/** Exactly one setpoint form: a brief path, or `none` plus its reason. */
function setpointRequest(opts: SliceDeclareOptions): SetpointRequest {
  if (opts.setpoint === undefined) return { kind: 'absent' };
  if (opts.setpoint.trim() === 'none') {
    return { kind: 'none', reason: opts.setpointReason };
  }
  if (opts.setpointReason !== undefined && opts.setpointReason.trim().length > 0) {
    throw new CommanderError(
      2,
      'MISSING_SETPOINT_REASON',
      'setpoint reason is only valid with --setpoint none'
    );
  }
  return { kind: 'brief', path: opts.setpoint };
}

function declareSlice(opts: SliceDeclareOptions): SliceDeclaration {
  const verdict = validateSliceDeclaration({
    rid: opts.rid,
    kind: opts.kind,
    discoveryPoint: opts.discoveryPoint,
    question: opts.question,
    timeBoxMinutes: minutesOf(opts.timeBox)
  });
  if (!verdict.ok) {
    throw new CommanderError(
      2,
      'INVALID_SLICE_DECLARATION',
      `invalid slice declaration: ${verdict.errors.join(', ')}`
    );
  }
  const { rid } = verdict.value;
  if (!SAFE_RID.test(rid) || rid === '.' || rid === '..') {
    throw new CommanderError(
      2,
      'INVALID_SLICE_DECLARATION',
      `rid must be a safe path segment: ${rid}`
    );
  }
  const projectRoot = resolveWritableProjectRoot(opts.project ?? process.cwd());
  const setpoint = resolveSetpoint(projectRoot, setpointRequest(opts));
  if (!setpoint.ok) {
    throw new CommanderError(2, setpoint.code, setpoint.message);
  }
  const previous = readStoredSliceDeclaration(projectRoot, rid);
  const setpointHistory = appendSetpointHistory(
    previous?.declaration.setpoint,
    previous?.setpointHistory ?? [],
    setpoint.value
  );
  const declaration: SliceDeclaration = { ...verdict.value, setpoint: setpoint.value };
  writeStoredSliceDeclaration(projectRoot, rid, declaration, setpointHistory);
  return declaration;
}

function showSlice(opts: SliceShowOptions): SliceShowReport {
  const projectRoot = resolveCanonicalProjectRoot(opts.project ?? process.cwd());
  const rid = opts.rid.trim();
  if (!SAFE_RID.test(rid) || rid === '.' || rid === '..') {
    throw new CommanderError(
      2,
      'INVALID_SLICE_DECLARATION',
      `rid must be a safe path segment: ${rid}`
    );
  }
  const stored = readStoredSliceDeclaration(projectRoot, rid);
  if (stored === undefined) {
    throw new CommanderError(
      1,
      'SLICE_DECLARATION_MISSING',
      `no slice declaration stored for rid "${rid}"`
    );
  }
  const setpoint = stored.declaration.setpoint;
  return {
    declaration: stored.declaration,
    setpoint,
    setpointHistory: stored.setpointHistory,
    setpointState: deriveSetpointState(projectRoot, setpoint)
  };
}

/** One human line for `slice show`: the rid, the upstream, and its drift. */
function formatSliceShow(report: SliceShowReport): string {
  return `rid=${report.declaration.rid} setpoint=${setpointLabel(report.setpoint)} setpointState=${report.setpointState} history=${report.setpointHistory.length}`;
}

/** Registers `peaks code control slice` and its subcommands. */
export function registerCodeControlSliceCommand(control: Command, io: ProgramIO): void {
  const slice = control.command('slice').description('Declare and read a slice declaration');

  slice
    .command('declare')
    .description('Validate a slice declaration and store it under the project')
    .addOption(new Option('--rid <rid>', 'slice request id').makeOptionMandatory())
    .addOption(
      new Option('--kind <kind>', 'the shape of the slice')
        .choices(['execution', 'exploration'])
        .makeOptionMandatory()
    )
    .option('--discovery-point <text>', 'execution: where the outcome is discovered')
    .option('--question <text>', 'exploration: the question the slice answers')
    .option('--time-box <minutes>', 'exploration: the time budget in minutes')
    .option('--setpoint <path>', 'the idea brief the slice implements, or "none"')
    .option('--setpoint-reason <text>', 'why no upstream brief exists (with --setpoint none)')
    .option('--project <path>', 'project root (defaults to current directory)')
    .option('--json', 'emit machine-readable JSON')
    .action((opts: SliceDeclareOptions) => {
      emit(io, { ok: true, data: declareSlice(opts) }, opts.json);
    });

  slice
    .command('show')
    .description('Print a stored slice declaration and its setpoint drift')
    .addOption(new Option('--rid <rid>', 'slice request id').makeOptionMandatory())
    .option('--project <path>', 'project root (defaults to current directory)')
    .option('--json', 'emit machine-readable JSON')
    .action((opts: SliceShowOptions) => {
      const report = showSlice(opts);
      if (opts.json === true) {
        emit(io, { ok: true, data: report }, true);
        return;
      }
      if (typeof io.stdout === 'function') io.stdout(`${formatSliceShow(report)}\n`);
    });
}
