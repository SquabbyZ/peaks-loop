/**
 * `peaks code control criterion` — the criterion promotion surface.
 *
 * `list` reads a lane's criterion store; `promote` runs the promotion gate on a
 * supplied input document and only then writes the criterion back. A successful
 * promotion also rebuilds the lane's ref-only bundle from the store; a bundle
 * sync failure surfaces after the store write rather than rolling it back. Both
 * hang under the existing `peaks code control` group and add no top-level verb.
 *
 * The gate is D12's mechanical half: two distinct clearer tickets that match
 * the criterion's layer, at least one caught by replay, and a human signature
 * that carries the user's choice verbatim. A refusal names every unmet
 * condition and exits 2; refusals are raised as `CommanderError`, never
 * `process.exit`, so a caller that overrides exit observes a rejection instead
 * of a terminated process.
 */

import { readFileSync } from 'node:fs';

import { CommanderError, type Command } from 'commander';

import type { ProgramIO } from '../cli-helpers.js';
import {
  resolveCanonicalProjectRoot,
  resolveWritableProjectRoot
} from '../../services/config/config-safety.js';
import type { Criterion } from '../../services/control/criterion.js';
import { syncCriteriaBundle } from '../../services/control/criteria-bundle-sync.js';
import {
  evaluatePromotion,
  type PromotionInput
} from '../../services/control/criterion-promotion.js';
import { listCriteria, writeCriterion } from '../../services/control/criterion-store.js';

type ListOptions = {
  lane: string;
  project: string;
  json?: boolean;
};

type PromoteOptions = {
  lane: string;
  input: string;
  project: string;
  json?: boolean;
};

function emit(io: ProgramIO, text: string): void {
  // The group is also registered without an output sink (the CLI tests do), so
  // a missing writer is silent rather than fatal; every real caller passes one.
  if (typeof io.stdout === 'function') io.stdout(text);
}

/** One human line: the three fields a reader checks first. */
function criterionLine(criterion: Criterion): string {
  return `${criterion.id} ${criterion.status} ${criterion.statement}`;
}

function listLane(opts: ListOptions, io: ProgramIO): void {
  const projectRoot = resolveCanonicalProjectRoot(opts.project);
  const criteria = listCriteria(projectRoot, opts.lane);
  if (opts.json === true) {
    emit(io, `${JSON.stringify({ ok: true, data: criteria }, null, 2)}\n`);
  } else if (criteria.length > 0) {
    emit(io, `${criteria.map(criterionLine).join('\n')}\n`);
  }
}

/** The parsed input document, or a refusal naming the file that could not be read. */
function readPromotionInput(filePath: string): PromotionInput {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
  } catch {
    throw new CommanderError(
      2,
      'CRITERION_INPUT_UNREADABLE',
      `cannot read criterion input: ${filePath}`
    );
  }
  return parsed as PromotionInput;
}

/** The failure text of an unknown throwable, without leaking a stack. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Rebuild the lane's ref-only bundle after a promotion. The criterion is already
 * stored, so a refusal here is surfaced rather than rolled back: the store keeps
 * the write and the caller learns the bundle is stale.
 */
function syncBundle(projectRoot: string, lane: string): void {
  try {
    syncCriteriaBundle(projectRoot, lane);
  } catch (error) {
    throw new CommanderError(
      2,
      'CRITERION_BUNDLE_SYNC_FAILED',
      `criterion stored but bundle sync failed: ${messageOf(error)}`
    );
  }
}

function promoteCriterion(opts: PromoteOptions, io: ProgramIO): void {
  const verdict = evaluatePromotion(readPromotionInput(opts.input));
  if (!verdict.ok) {
    throw new CommanderError(
      2,
      'CRITERION_PROMOTION_REFUSED',
      `criterion promotion refused: ${verdict.errors.join(', ')}`
    );
  }
  const projectRoot = resolveWritableProjectRoot(opts.project);
  writeCriterion(projectRoot, opts.lane, verdict.value);
  syncBundle(projectRoot, opts.lane);
  emit(
    io,
    opts.json === true
      ? `${JSON.stringify({ ok: true, data: verdict.value }, null, 2)}\n`
      : `${verdict.value.id}\n`
  );
}

/** Registers `peaks code control criterion` and its subcommands. */
export function registerCodeControlCriterionCommand(control: Command, io: ProgramIO): void {
  const criterion = control
    .command('criterion')
    .description('List a lane’s criteria and promote one through the gate');

  criterion
    .command('list')
    .description('Print every stored criterion in a lane')
    .requiredOption('--lane <lane>', 'lane id')
    .requiredOption('--project <path>', 'project root')
    .option('--json', 'emit machine-readable JSON')
    .action((opts: ListOptions) => listLane(opts, io));

  criterion
    .command('promote')
    .description('Run the promotion gate on an input file and store the criterion')
    .requiredOption('--lane <lane>', 'lane id')
    .requiredOption('--input <path>', 'path to the promotion input JSON file')
    .requiredOption('--project <path>', 'project root')
    .option('--json', 'emit machine-readable JSON')
    .action((opts: PromoteOptions) => promoteCriterion(opts, io));
}
