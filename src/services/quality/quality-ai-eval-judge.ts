/**
 * Judgment and scoring for the AI evaluation check: every sample is scored by
 * every rubric predicate with a reason, then the pass rate, the mean and the
 * variance of the per-sample predicate score are computed. A pass rate below
 * the threshold fails the check; a high variance is reported and never swallowed.
 */

/* eslint-disable no-magic-numbers -- variance thresholds and rounding are scoring constants */

import { measurementFinding } from './quality-measurement-plain-language.js';
import {
  evaluatePredicate,
  needsParsedBody,
  parseBody
} from './quality-ai-eval-predicate-score.js';
import type {
  AiEvalRawSample,
  AiEvalSample,
  AiEvalSampleOutcome,
  AiEvalTarget,
  AiEvalTargetMeasurement
} from './quality-ai-eval-types.js';
import type { QualityFinding, ScoreDimension } from './quality-types.js';

const HIGH_VARIANCE_STDDEV = 20;
const PERCENT = 100;

const PASS_RATE_WEIGHT = 0.5;
const RUBRIC_SCORE_WEIGHT = 0.3;
const STABILITY_WEIGHT = 0.2;

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function scoreSample(
  target: AiEvalTarget,
  sample: AiEvalRawSample,
  parsedBody: unknown
): AiEvalSample {
  const scores = target.rubric.map((predicate) => evaluatePredicate(predicate, sample, parsedBody));
  return {
    index: sample.index,
    status: sample.status,
    latencyMs: sample.latencyMs,
    body: sample.body,
    scores,
    passed: scores.every((score) => score.passed)
  };
}

function sampleScoreOf(sample: AiEvalSample): number {
  if (sample.scores.length === 0) return 0;
  const passed = sample.scores.filter((score) => score.passed).length;
  return (passed / sample.scores.length) * PERCENT;
}

function statsOf(scores: readonly number[]): { mean: number; variance: number; stdDev: number } {
  if (scores.length === 0) return { mean: 0, variance: 0, stdDev: 0 };
  const mean = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  const variance = scores.reduce((sum, score) => sum + (score - mean) ** 2, 0) / scores.length;
  return { mean, variance, stdDev: Math.sqrt(variance) };
}

function outcomeOf(sample: AiEvalSample): AiEvalSampleOutcome {
  return {
    index: sample.index,
    status: sample.status,
    latencyMs: sample.latencyMs,
    scores: sample.scores,
    passed: sample.passed
  };
}

export type AiEvalScoring =
  | {
      readonly ok: true;
      readonly measurement: AiEvalTargetMeasurement;
      readonly findings: readonly QualityFinding[];
      readonly warnings: readonly string[];
      readonly scoredSamples: readonly AiEvalSample[];
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

type ParsedBodies =
  | { readonly ok: true; readonly values: readonly unknown[] }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** Parse each body once; a body-rooted jsonPath makes a non-JSON body unparseable. */
function parseSamples(target: AiEvalTarget, samples: readonly AiEvalRawSample[]): ParsedBodies {
  const needsParsed = needsParsedBody(target.rubric);
  const values: unknown[] = [];
  for (const sample of samples) {
    const body = parseBody(sample.body);
    if (needsParsed && !body.ok) {
      return {
        ok: false,
        code: 'QUALITY_AI_EVAL_BODY_UNPARSEABLE',
        message: `${target.name}: sample ${sample.index} is not JSON, so a body-rooted JSON path cannot be scored`
      };
    }
    values.push(body.ok ? body.value : null);
  }
  return { ok: true, values };
}

export function scoreTarget(
  target: AiEvalTarget,
  samples: readonly AiEvalRawSample[]
): AiEvalScoring {
  const parsed = parseSamples(target, samples);
  if (!parsed.ok) return { ok: false, code: parsed.code, message: parsed.message };
  const scored = samples.map((sample, index) =>
    scoreSample(target, sample, parsed.values[index] ?? null)
  );
  const passedSamples = scored.filter((sample) => sample.passed).length;
  const rawPassRate = samples.length === 0 ? 0 : passedSamples / samples.length;
  const stats = statsOf(scored.map(sampleScoreOf));
  const measurement: AiEvalTargetMeasurement = {
    name: target.name,
    urlEnv: target.request.urlEnv,
    method: target.request.method,
    samples: samples.length,
    passedSamples,
    passRate: round(rawPassRate, 4),
    meanScore: round(stats.mean, 2),
    variance: round(stats.variance, 2),
    stdDev: round(stats.stdDev, 2),
    minPassRate: target.minPassRate,
    thresholdMet: rawPassRate >= target.minPassRate,
    outcomes: scored.map(outcomeOf)
  };
  const warnings: string[] = [];
  if (measurement.samples > 1 && measurement.stdDev > HIGH_VARIANCE_STDDEV) {
    warnings.push(
      `${target.name}: the sample scores vary widely (std dev ${measurement.stdDev}); a single pass rate hides unstable output`
    );
  }
  return {
    ok: true,
    measurement,
    findings: thresholdFindings(measurement),
    warnings,
    scoredSamples: scored
  };
}

function percentOf(rate: number): string {
  return `${Math.round(rate * 10000) / 100}%`;
}

function thresholdFindings(measurement: AiEvalTargetMeasurement): QualityFinding[] {
  if (measurement.thresholdMet) return [];
  const message = `${measurement.name}: ${measurement.passedSamples}/${measurement.samples} samples passed; the pass rate is below the minimum ${percentOf(measurement.minPassRate)} (mean ${measurement.meanScore}/100, variance ${measurement.variance})`;
  return [
    measurementFinding({ checkId: 'ai-eval', ruleId: 'QUALITY_AI_EVAL_BELOW_THRESHOLD', message })
  ];
}

export function dimensionsOf(targets: readonly AiEvalTargetMeasurement[]): ScoreDimension[] {
  const meanOf = (pick: (target: AiEvalTargetMeasurement) => number): number =>
    targets.length === 0
      ? 0
      : Math.round(targets.reduce((sum, target) => sum + pick(target), 0) / targets.length);
  return [
    {
      dimension: 'pass_rate',
      score: meanOf((target) => Math.round(target.passRate * PERCENT)),
      weight: PASS_RATE_WEIGHT,
      evidence: `${targets.reduce((sum, target) => sum + target.passedSamples, 0)} of ${targets.reduce((sum, target) => sum + target.samples, 0)} sample(s) passed`
    },
    {
      dimension: 'rubric_score',
      score: meanOf((target) => target.meanScore),
      weight: RUBRIC_SCORE_WEIGHT,
      evidence: 'the mean per-sample predicate score per target'
    },
    {
      dimension: 'stability',
      score: meanOf((target) => Math.max(0, Math.round(PERCENT - target.stdDev))),
      weight: STABILITY_WEIGHT,
      evidence: '100 minus the standard deviation of the sample scores'
    }
  ];
}

/** The weighted total; a low pass rate lowers it, never raises it. */
export function scorecardOf(dimensions: readonly ScoreDimension[]): {
  readonly total: number;
  readonly dimensions: readonly ScoreDimension[];
} {
  return {
    total: Math.round(dimensions.reduce((sum, entry) => sum + entry.score * entry.weight, 0)),
    dimensions
  };
}
