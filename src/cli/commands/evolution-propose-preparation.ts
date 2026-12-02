/**
 * `src/cli/commands/evolution-propose-preparation.ts`
 *
 * The validation and payload half of `peaks evolution propose`, split out so
 * the command module stays under the file-size cap. The option surface, the
 * envelope keys and the exit-code sites stay in the command module; nothing
 * here prints.
 */

import { EvolutionIntegrityError } from '../../services/evolution/evolution-errors.js';
import {
  loadMeasuredProposalEvidence,
  type MeasuredProposalEvidence
} from '../../services/evolution/evolution-measured-proposal.js';
import type {
  EvolutionProposal,
  EvolutionProposalInput
} from '../../services/evolution/evolution-types.js';
import { fail, type ResultEnvelope } from 'peaks-loop-shared/result';
import {
  deltaMinFailure,
  invalidTargetFailure,
  isScoreInRange,
  parseTargetFlag,
  scoreRangeFailure,
  type EvolutionTarget
} from './evolution-command-shared.js';

/** The `--options` Commander hands to the `propose` action. */
export interface ProposeOptions {
  target: string;
  dimension: string;
  beforeScore?: string;
  afterScore?: string;
  deltaMin: string;
  author: string;
  briefPointer?: string;
  benchmark?: string;
  afterMeasurement?: string;
  beforeMeasurement?: string;
  project?: string;
  json?: boolean;
}

/** The validated propose inputs, or the envelope to print instead. */
export type ProposePreparation =
  | {
      ok: true;
      target: EvolutionTarget;
      before: number;
      after: number;
      deltaMin: number;
      measurement?: MeasuredProposalEvidence;
    }
  | { ok: false; failure: ResultEnvelope<unknown> };

function manualScoreRefusedFailure(benchmark: string): ResultEnvelope<unknown> {
  return fail(
    'evolution.propose',
    'EVOLUTION_MANUAL_SCORE_REFUSED',
    '--before-score/--after-score cannot be combined with --benchmark; measured mode takes both scores from the benchmark and measurement records.',
    { benchmark },
    [
      'Omit --before-score and --after-score, or omit --benchmark to use the legacy self-report path.'
    ]
  );
}

function policyRequiresMeasurementFailure(target: string): ResultEnvelope<unknown> {
  return fail(
    'evolution.propose',
    'EVOLUTION_POLICY_REQUIRES_MEASUREMENT',
    "target_kind 'policy' requires measured scores from a frozen benchmark; self-reported scores are refused.",
    { target },
    ['Freeze a benchmark, measure the after window, then pass --benchmark and --after-measurement.']
  );
}

function measurementOptionFailure(message: string): ResultEnvelope<unknown> {
  return fail('evolution.propose', 'EVOLUTION_MEASUREMENT_INVALID', message, {}, [
    'Pass --benchmark <id> together with --after-measurement <path>.'
  ]);
}

/**
 * Validate the target, the scoring mode and the threshold, returning the
 * first failure envelope the action would have printed.
 */
export function preparePropose(options: ProposeOptions, projectRoot: string): ProposePreparation {
  const target = parseTargetFlag(options.target);
  if (!target)
    return { ok: false, failure: invalidTargetFailure('evolution.propose', options.target) };

  const deltaMin = Number(options.deltaMin);
  if (!Number.isFinite(deltaMin) || deltaMin < 0) {
    return { ok: false, failure: deltaMinFailure('evolution.propose', options.deltaMin) };
  }

  if (options.benchmark !== undefined) {
    return prepareMeasured(options, target, deltaMin, projectRoot);
  }
  return prepareLegacy(options, target, deltaMin);
}

/** The measured-mode preconditions, or null when the mode may proceed. */
function measuredPreconditionFailure(options: ProposeOptions): ResultEnvelope<unknown> | null {
  if (options.beforeScore !== undefined || options.afterScore !== undefined) {
    return manualScoreRefusedFailure(options.benchmark ?? '');
  }
  if (options.briefPointer !== undefined) {
    return measurementOptionFailure(
      '--brief-pointer cannot be combined with --benchmark; the measurement evidence pointer is recorded automatically.'
    );
  }
  if (options.afterMeasurement === undefined) {
    return measurementOptionFailure('--benchmark requires --after-measurement <path>.');
  }
  return null;
}

function prepareMeasured(
  options: ProposeOptions,
  target: EvolutionTarget,
  deltaMin: number,
  projectRoot: string
): ProposePreparation {
  const failure = measuredPreconditionFailure(options);
  if (failure !== null) return { ok: false, failure };
  try {
    const measurement = loadMeasuredProposalEvidence(projectRoot, {
      benchmarkId: options.benchmark ?? '',
      afterMeasurementPath: options.afterMeasurement ?? '',
      ...(options.beforeMeasurement !== undefined
        ? { beforeMeasurementPath: options.beforeMeasurement }
        : {})
    });
    return {
      ok: true,
      target,
      before: measurement.beforeScore,
      after: measurement.afterScore,
      deltaMin,
      measurement
    };
  } catch (error) {
    if (error instanceof EvolutionIntegrityError) {
      return {
        ok: false,
        failure: fail(
          'evolution.propose',
          error.code,
          error.message,
          { findings: error.findings },
          [
            'Verify the benchmark artifact and the measurement records were produced by this project.'
          ]
        )
      };
    }
    throw error;
  }
}

function prepareLegacy(
  options: ProposeOptions,
  target: EvolutionTarget,
  deltaMin: number
): ProposePreparation {
  if (options.afterMeasurement !== undefined || options.beforeMeasurement !== undefined) {
    return {
      ok: false,
      failure: measurementOptionFailure(
        '--after-measurement/--before-measurement require --benchmark <id>.'
      )
    };
  }

  if (target.kind === 'policy') {
    return { ok: false, failure: policyRequiresMeasurementFailure(options.target) };
  }

  const before = Number(options.beforeScore);
  if (options.beforeScore === undefined || !isScoreInRange(before)) {
    return {
      ok: false,
      failure: scoreRangeFailure({
        command: 'evolution.propose',
        code: 'EVOLUTION_INVALID_BEFORE_SCORE',
        label: 'before_score',
        flag: '--before-score',
        key: 'beforeScore',
        raw: options.beforeScore ?? 'missing'
      })
    };
  }

  const after = Number(options.afterScore);
  if (options.afterScore === undefined || !isScoreInRange(after)) {
    return {
      ok: false,
      failure: scoreRangeFailure({
        command: 'evolution.propose',
        code: 'EVOLUTION_INVALID_AFTER_SCORE',
        label: 'after_score',
        flag: '--after-score',
        key: 'afterScore',
        raw: options.afterScore ?? 'missing'
      })
    };
  }

  return { ok: true, target, before, after, deltaMin };
}

/** The `EvolutionProposalInput` the service receives. */
export function proposeInput(
  prep: Extract<ProposePreparation, { ok: true }>,
  options: ProposeOptions
): EvolutionProposalInput {
  return {
    target_kind: prep.target.kind,
    target_release_id: prep.target.id,
    optimization_dimension: options.dimension,
    before_snapshot: prep.measurement?.beforeSnapshot ?? {},
    after_snapshot: prep.measurement?.afterSnapshot ?? { after_score: prep.after },
    diff: {},
    before_score: prep.before,
    after_score: prep.after,
    score_delta_min: prep.deltaMin,
    author_id: options.author,
    single_object: true,
    single_optimization_dimension: true,
    rubric: {},
    red_lines: [],
    source_traces: []
  };
}

/** The `ok(...)` `data` payload for a freshly created proposal. */
export function proposeEnvelopeData(
  proposal: EvolutionProposal,
  options: ProposeOptions,
  measurement: MeasuredProposalEvidence | undefined
): Record<string, unknown> {
  return {
    proposal: {
      id: proposal.id,
      target_kind: proposal.target_kind,
      target_release_id: proposal.target_release_id,
      optimization_dimension: proposal.optimization_dimension,
      before_score: proposal.before_score,
      after_score: proposal.after_score,
      score_delta: proposal.score_delta,
      score_delta_min: proposal.score_delta_min,
      author_id: proposal.author_id,
      verdict: 'needs-user-decision',
      ...(measurement !== undefined
        ? {
            measurement: {
              benchmarkId: measurement.benchmarkId,
              beforeHash: measurement.beforeHash,
              afterHash: measurement.afterHash,
              beforePath: measurement.beforePath,
              afterPath: measurement.afterPath
            }
          }
        : {}),
      ...(options.briefPointer !== undefined && measurement === undefined
        ? { brief_pointer: options.briefPointer }
        : {})
    },
    nextActions: [
      `Run \`peaks evolution evaluate --proposal ${proposal.id} --evaluator <id> --skeptic <id> --evaluator-score <n> --json\` to score the proposal.`
    ]
  };
}
