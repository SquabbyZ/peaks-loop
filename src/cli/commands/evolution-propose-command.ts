/**
 * `peaks evolution propose` — M4 / spec §4.4 / §6.1 #5. Split out of
 * `evolution-commands.ts`. The measured mode adds `--benchmark`,
 * `--after-measurement` and `--before-measurement`: it takes both scores from
 * the frozen benchmark and the re-derived records instead of
 * `--before-score`/`--after-score`, refuses those manual scores alongside
 * `--benchmark`, and its envelope carries the benchmark id, both evidence
 * hashes and both record paths. The validation and payload half lives in
 * `evolution-propose-preparation.ts`.
 */
import type { Command } from 'commander';
import { EvolutionIntegrityError } from '../../services/evolution/evolution-service.js';
import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import { ok } from 'peaks-loop-shared/result';
import {
  reportFailure,
  reportIntegrityFailure,
  resolveEvolutionProjectRoot,
  withEvolutionDb
} from './evolution-command-shared.js';
import {
  preparePropose,
  proposeEnvelopeData,
  proposeInput,
  type ProposeOptions
} from './evolution-propose-preparation.js';

const PROPOSE_DESCRIPTION =
  "M4: persist a new evolution proposal. Enforces AC-8 (single object + single dimension). The proposal's verdict starts at 'needs-user-decision' until the scoring + skeptic step lands.";

/** Print the propose failure envelope for `err` and set exit code 1. */
function reportProposeFailure(io: ProgramIO, err: unknown, options: ProposeOptions): void {
  if (err instanceof EvolutionIntegrityError) {
    reportIntegrityFailure({
      io,
      command: 'evolution.propose',
      error: err,
      nextActions: [
        'Re-shape the proposal per spec §6: single object, single dimension, separate scorer.',
        'If you intended a multi-object change, split it into multiple rounds.'
      ],
      asJson: options.json
    });
    return;
  }
  reportFailure({
    io,
    command: 'evolution.propose',
    code: 'EVOLUTION_PROPOSE_FAILED',
    error: err,
    data: {},
    nextActions: ['Verify the target flag and dimension.'],
    asJson: options.json
  });
}

/** The `propose` action body. */
export function runPropose(options: ProposeOptions, io: ProgramIO): void {
  try {
    const projectRoot = resolveEvolutionProjectRoot(options.project);
    const prep = preparePropose(options, projectRoot);
    if (!prep.ok) {
      printResult(io, prep.failure, options.json);
      process.exitCode = 1;
      return;
    }
    const input = proposeInput(prep, options);
    const proposal = withEvolutionDb(options.project, (svc) =>
      svc.createProposal(
        input,
        prep.measurement !== undefined ? { briefPointer: prep.measurement.pointer } : {}
      )
    );
    printResult(
      io,
      ok('evolution.propose', proposeEnvelopeData(proposal, options, prep.measurement), [], []),
      options.json
    );
  } catch (err) {
    reportProposeFailure(io, err, options);
  }
}

/** Register `peaks evolution propose` on the `evolution` parent. */
export function registerProposeCommand(evolution: Command, io: ProgramIO): void {
  addJsonOption(
    evolution
      .command('propose')
      .description(PROPOSE_DESCRIPTION)
      .requiredOption(
        '--target <kind:id>',
        "target asset, e.g. 'loop:loop-onboarding-research' or 'bee:42'"
      )
      .requiredOption('--dimension <name>', "single optimization dimension (e.g. 'clarity')")
      .option(
        '--before-score <n>',
        'score on the 0..10 scale BEFORE the change (required unless --benchmark is supplied)'
      )
      .option(
        '--after-score <n>',
        'score on the 0..10 scale AFTER the change (required unless --benchmark is supplied)'
      )
      .option(
        '--delta-min <n>',
        `minimum score delta for promotion (default: 1.0; spec §6.1 #5)`,
        '1.0'
      )
      .requiredOption('--author <id>', 'author agent id (the LLM proposing the change)')
      .option(
        '--brief-pointer <ptr>',
        'pointer to the evidence brief used in the recommendation (spec §4.7 / §4.4)'
      )
      .option('--benchmark <id>', 'frozen benchmark id; measured mode supplies both scores')
      .option(
        '--after-measurement <path>',
        "the benchmark's after-window measurement record (required with --benchmark); it is re-derived from the event streams before its scores are trusted"
      )
      .option(
        '--before-measurement <path>',
        "an optional before-window measurement record; defaults to the benchmark's baseline and is re-derived like the after record"
      )
      .option('--project <path>', 'project root (default: cwd)')
  ).action((options: ProposeOptions) => runPropose(options, io));
}
