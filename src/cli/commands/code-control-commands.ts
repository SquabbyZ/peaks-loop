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
 *   - `slice declare` / `slice show` — whether a slice is execution work that
 *     names the point where its outcome is discovered, or exploration work
 *     bounded by a question and a time box, plus the upstream setpoint the
 *     slice implements; `show` re-reads that declaration and reports visible
 *     drift in the frozen brief.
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
import { registerCodeControlBulkCommand } from './code-control-bulk-command.js';
import { registerCodeControlCriterionCommand } from './code-control-criterion-command.js';
import { registerCodeControlEvidenceCommand } from './code-control-evidence-command.js';
import { registerCodeControlFloorCommand } from './code-control-floor-command.js';
import { registerCodeControlRetroCommand } from './code-control-retro-command.js';
import { registerCodeControlSliceCommand } from './code-control-slice-command.js';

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

function emit(io: ProgramIO, payload: unknown, json: boolean | undefined): void {
  const text = `${JSON.stringify(payload, null, json === true ? 0 : 2)}\n`;
  // The group is also registered without an output sink (the CLI tests do), so
  // a missing writer is silent rather than fatal; every real caller passes one.
  if (typeof io.stdout === 'function') io.stdout(text);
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

/** Registers `peaks code control` and its subcommands. */
export function registerCodeControlCommands(code: Command, io: ProgramIO): void {
  const control = code
    .command('control')
    .description('Control-loop declarations: lane contracts and slice kinds');

  registerContractCommands(control, io);
  registerCodeControlSliceCommand(control, io);
  registerCodeControlBulkCommand(control, io);
  registerCodeControlCriterionCommand(control, io);
  registerCodeControlEvidenceCommand(control, io);
  registerCodeControlRetroCommand(control, io);
  registerCodeControlFloorCommand(control, io);
}
