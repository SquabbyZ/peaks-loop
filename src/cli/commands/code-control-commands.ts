/**
 * `peaks code control` — declare a lane's control contract and a slice's kind.
 *
 * The group hangs under the existing `peaks code` command; nothing here adds a
 * top-level verb. Six surfaces are registered:
 *
 *   - `contract set` / `contract show` — the lane-level declaration: what the
 *     lane controls, the constraint it runs under, the cost of getting it
 *     wrong (which fixes the evidence density), and the version of the criteria
 *     bundle in force at declaration time.
 *   - `slice declare` — whether a slice is execution work that names the point
 *     where its outcome is discovered, or exploration work bounded by a
 *     question and a time box.
 *   - `criterion list` / `criterion promote` — read a lane's criterion store and
 *     run the promotion gate before writing a promoted criterion back.
 *   - `evidence` — the read-only query over a session's control evidence.
 *   - `retro open` / `retro show` — validate and store a retrospective ticket,
 *     then read the ticket stored for a rid.
 *   - `floor run` / `floor compare` — run the capability-floor benchmark and
 *     compare two saved reports.
 *
 * Refusals are raised as `CommanderError`, never `process.exit`: a caller that
 * overrides exit (the real program, and every test) observes a rejection
 * instead of a terminated process.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { CommanderError, Option, type Command } from 'commander';

import type { ProgramIO } from '../cli-helpers.js';
import {
  resolveCanonicalProjectRoot,
  resolveWritableProjectRoot
} from '../../services/config/config-safety.js';
import type {
  ControlContract,
  ControlledQuantity,
  FailureCost
} from '../../services/control/control-contract-types.js';
import {
  readControlContract,
  writeControlContract
} from '../../services/control/contract-store.js';
import {
  emptyCriteriaBundle,
  hashCriteriaBundle,
  readCriteriaBundle
} from '../../services/control/criteria-registry.js';
import { deriveEvidenceDensity } from '../../services/control/evidence-density.js';
import {
  validateSliceDeclaration,
  type SliceDeclaration
} from '../../services/control/slice-declaration.js';
import { registerCodeControlBulkCommand } from './code-control-bulk-command.js';
import { registerCodeControlCriterionCommand } from './code-control-criterion-command.js';
import { registerCodeControlEvidenceCommand } from './code-control-evidence-command.js';
import { registerCodeControlFloorCommand } from './code-control-floor-command.js';
import { registerCodeControlRetroCommand } from './code-control-retro-command.js';

const SAFE_RID = /^[A-Za-z0-9._-]+$/;

type ContractSetOptions = {
  lane: string;
  quantity: ControlledQuantity;
  constraint: string;
  cost: FailureCost;
  project?: string;
  json?: boolean;
};

type ContractShowOptions = {
  lane: string;
  project?: string;
  json?: boolean;
};

type SliceDeclareOptions = {
  rid: string;
  kind: 'execution' | 'exploration';
  discoveryPoint?: string;
  question?: string;
  timeBox?: string;
  project?: string;
  json?: boolean;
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

/** A mandatory option whose value must be one of `choices`. */
function choiceOption(flag: string, description: string, choices: readonly string[]): Option {
  return new Option(flag, description).choices(choices).makeOptionMandatory();
}

function setContract(opts: ContractSetOptions): ControlContract {
  const projectRoot = resolveWritableProjectRoot(opts.project ?? process.cwd());
  const bundle = readCriteriaBundle(projectRoot, opts.lane) ?? emptyCriteriaBundle(opts.lane);
  const contract: ControlContract = {
    lane: opts.lane,
    controlledQuantity: opts.quantity,
    constraint: opts.constraint,
    failureCost: opts.cost,
    evidenceDensity: deriveEvidenceDensity(opts.cost),
    declaredAt: new Date().toISOString(),
    criteriaSetVersion: hashCriteriaBundle(bundle)
  };
  writeControlContract(projectRoot, opts.lane, contract);
  return contract;
}

function showContract(opts: ContractShowOptions): ControlContract {
  const projectRoot = resolveCanonicalProjectRoot(opts.project ?? process.cwd());
  const contract = readControlContract(projectRoot, opts.lane);
  if (contract === null) {
    throw new CommanderError(
      1,
      'CONTROL_CONTRACT_MISSING',
      `no control contract declared for lane "${opts.lane}"`
    );
  }
  return contract;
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
  const filePath = join(projectRoot, '.peaks', 'control', 'slices', `${rid}.json`);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(verdict.value, null, 2)}\n`, 'utf8');
  return verdict.value;
}

function registerContractCommands(control: Command, io: ProgramIO): void {
  const contract = control
    .command('contract')
    .description('Declare and read the control contract of a lane');

  contract
    .command('set')
    .description('Declare the control contract of a lane')
    .addOption(new Option('--lane <lane>', 'lane id (a safe path segment)').makeOptionMandatory())
    .addOption(
      choiceOption('--quantity <quantity>', 'the quantity under control', [
        'correctness',
        'information-gain'
      ])
    )
    .addOption(
      new Option(
        '--constraint <constraint>',
        'the constraint the lane runs under'
      ).makeOptionMandatory()
    )
    .addOption(
      choiceOption('--cost <cost>', 'the cost of a wrong outcome', [
        'reversible',
        'needs-discovery',
        'irreversible'
      ])
    )
    .option('--project <path>', 'project root (defaults to current directory)')
    .option('--json', 'emit machine-readable JSON')
    .action((opts: ContractSetOptions) => {
      emit(io, { ok: true, data: setContract(opts) }, opts.json);
    });

  contract
    .command('show')
    .description('Print the control contract declared for a lane')
    .addOption(new Option('--lane <lane>', 'lane id (a safe path segment)').makeOptionMandatory())
    .option('--project <path>', 'project root (defaults to current directory)')
    .option('--json', 'emit machine-readable JSON')
    .action((opts: ContractShowOptions) => {
      emit(io, { ok: true, data: showContract(opts) }, opts.json);
    });
}

function registerSliceCommands(control: Command, io: ProgramIO): void {
  const slice = control
    .command('slice')
    .description('Declare whether a slice is execution work or exploration work');

  slice
    .command('declare')
    .description('Validate a slice declaration and store it under the project')
    .addOption(new Option('--rid <rid>', 'slice request id').makeOptionMandatory())
    .addOption(
      choiceOption('--kind <kind>', 'the shape of the slice', ['execution', 'exploration'])
    )
    .option('--discovery-point <text>', 'execution: where the outcome is discovered')
    .option('--question <text>', 'exploration: the question the slice answers')
    .option('--time-box <minutes>', 'exploration: the time budget in minutes')
    .option('--project <path>', 'project root (defaults to current directory)')
    .option('--json', 'emit machine-readable JSON')
    .action((opts: SliceDeclareOptions) => {
      emit(io, { ok: true, data: declareSlice(opts) }, opts.json);
    });
}

/** Registers `peaks code control` and its subcommands. */
export function registerCodeControlCommands(code: Command, io: ProgramIO): void {
  const control = code
    .command('control')
    .description('Control-loop declarations: lane contracts and slice kinds');

  registerContractCommands(control, io);
  registerSliceCommands(control, io);
  registerCodeControlBulkCommand(control, io);
  registerCodeControlCriterionCommand(control, io);
  registerCodeControlEvidenceCommand(control, io);
  registerCodeControlRetroCommand(control, io);
  registerCodeControlFloorCommand(control, io);
}
