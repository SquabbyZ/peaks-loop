/**
 * Collection for the AI evaluation check. A live run samples each target and
 * needs both consents; replay reads the stored samples and re-scores them with
 * ZERO new requests. The record keeps only redacted, size-bounded bodies. A
 * missing record, a target absent from the record, zero samples or an
 * unparseable body is not-run, never a pass.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { isInsidePath, stablePath } from '../../shared/path-utils.js';
import { sha256Hex } from './quality-canonical.js';
import { qualityDir, safeFileStem, toProjectRelative } from './quality-evidence.js';
import {
  AI_EVAL_RESPONSE_MAX_BYTES,
  boundEvidence,
  defaultAiEvalFetcher,
  redactText,
  redactedUrlOf,
  resolveTargetUrl,
  sampleTarget
} from './quality-ai-eval-samples.js';
import { scoreTarget } from './quality-ai-eval-judge.js';
import { RECORD_VERSION, parseRecord } from './quality-ai-eval-record.js';
import type {
  AiEvalFetcher,
  AiEvalMeasurements,
  AiEvalRecord,
  AiEvalRecordTarget,
  AiEvalTarget,
  AiEvalTargetMeasurement
} from './quality-ai-eval-types.js';
import type { MeasurementSummary } from './quality-measurement-types.js';
import type { MeasurementCheckOptions } from './quality-measurement-report.js';
import { QualityInputError, type QualityFinding } from './quality-types.js';

export type AiEvalCheckOptions = MeasurementCheckOptions & {
  readonly allowLive?: boolean;
  readonly replay?: boolean;
  readonly fetcher?: AiEvalFetcher;
};

export type AiEvalFailure = { readonly code: string; readonly message: string };

export type AiEvalCollected = {
  targets: AiEvalTargetMeasurement[];
  findings: QualityFinding[];
  warnings: string[];
  allowLive: boolean;
  replay: boolean;
  recordPath: string | null;
};

export const AI_EVAL_TOOL_VERSION = 'ai-eval@1';
const RECORD_FILE = 'record.json';

/** A stable hash of the rubric, so a changed rubric cannot re-score a stale record. */
function rubricHashOf(target: AiEvalTarget): string {
  return sha256Hex(
    JSON.stringify(target.rubric.map((p) => [p.id, p.kind, p.value, p.path, p.expected]))
  );
}

/** The config identity a stored record must still match; a mismatch is not-run, never a re-score. */
function identityFailure(target: AiEvalTarget, stored: AiEvalRecordTarget): AiEvalFailure | null {
  const changed: string[] = [];
  if (stored.urlEnv !== target.request.urlEnv) changed.push('urlEnv');
  if (stored.method !== target.request.method) changed.push('method');
  if (stored.minPassRate !== target.minPassRate) changed.push('minPassRate');
  if (stored.rubricHash !== rubricHashOf(target)) changed.push('rubric');
  try {
    const live = redactedUrlOf(resolveTargetUrl(target.request.urlEnv, target.name));
    if (stored.redactedUrl !== live) changed.push('url');
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    // The env var is unset or invalid on replay: only the stored identity fields are compared.
  }
  if (changed.length === 0) return null;
  return {
    code: 'QUALITY_AI_EVAL_RECORD_STALE',
    message: `${target.name}: the stored record was made with a different config (${changed.join(', ')}); re-run a live evaluation instead of re-scoring stale samples`
  };
}

/** The configured record dir, or the session quality dir; an escape (including a symlink) is refused. */
export function recordDirFor(options: AiEvalCheckOptions): string {
  const configured = options.config.aiEval.recordDir;
  if (configured === null) {
    return join(qualityDir(options.projectRoot), 'ai-eval', safeFileStem(options.releaseId));
  }
  const root = resolve(options.projectRoot);
  const absolute = resolve(root, configured);
  if (!isInsidePath(absolute, root) || !isInsidePath(stablePath(absolute), stablePath(root))) {
    throw new QualityInputError(
      'QUALITY_AI_EVAL_RECORD_UNSAFE',
      `aiEval.recordDir must stay inside the project: ${configured}`
    );
  }
  return absolute;
}

export function preflight(options: AiEvalCheckOptions): AiEvalFailure | null {
  if (options.config.aiEval.targets.length === 0) {
    return {
      code: 'QUALITY_AI_EVAL_NO_TARGETS',
      message: 'config.aiEval has no target to evaluate'
    };
  }
  if (options.replay === true) return null;
  if (!(options.config.aiEval.allowLive && options.allowLive === true)) {
    return {
      code: 'QUALITY_AI_EVAL_LIVE_NOT_ALLOWED',
      message:
        'a live evaluation needs allowLive in the config and the live opt-in on the check; replay the stored samples instead'
    };
  }
  return null;
}

function writeRecord(input: {
  readonly options: AiEvalCheckOptions;
  readonly dir: string;
  readonly targets: readonly AiEvalRecordTarget[];
}): string {
  mkdirSync(input.dir, { recursive: true });
  const record: AiEvalRecord = {
    version: RECORD_VERSION,
    releaseId: input.options.releaseId,
    recordedAt: (input.options.now ?? new Date()).toISOString(),
    targets: input.targets
  };
  const file = join(input.dir, RECORD_FILE);
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  return toProjectRelative(input.options.projectRoot, file);
}

function acceptanceFailure(error: unknown): AiEvalFailure | null {
  if (!(error instanceof QualityInputError)) throw error;
  return { code: error.code, message: error.message };
}

type CollectInput = {
  readonly options: AiEvalCheckOptions;
  readonly collected: AiEvalCollected;
};

/** Redact every per-predicate reason before it reaches the evidence or the CLI envelope. */
function redactReasons(
  measurement: AiEvalTargetMeasurement,
  secrets: readonly string[]
): AiEvalTargetMeasurement {
  return {
    ...measurement,
    outcomes: measurement.outcomes.map((outcome) => ({
      ...outcome,
      scores: outcome.scores.map((score) => ({
        ...score,
        reason: redactText(score.reason, secrets)
      }))
    }))
  };
}

async function liveTargets(input: CollectInput, dir: string): Promise<AiEvalFailure | null> {
  const fetcher = input.options.fetcher ?? defaultAiEvalFetcher;
  const recordTargets: AiEvalRecordTarget[] = [];
  for (const target of input.options.config.aiEval.targets) {
    const sampling = await sampleTarget({ target, fetcher });
    if (!sampling.ok) return { code: sampling.code, message: sampling.message };
    const scoring = scoreTarget(target, sampling.samples);
    if (!scoring.ok) return { code: scoring.code, message: scoring.message };
    input.collected.targets.push(redactReasons(scoring.measurement, sampling.secrets));
    input.collected.findings.push(...scoring.findings);
    input.collected.warnings.push(...scoring.warnings);
    recordTargets.push({
      name: target.name,
      urlEnv: target.request.urlEnv,
      method: target.request.method,
      redactedUrl: sampling.redactedUrl,
      minPassRate: target.minPassRate,
      rubricHash: rubricHashOf(target),
      samples: scoring.scoredSamples.map(({ index, status, latencyMs, body }) => ({
        index,
        status,
        latencyMs,
        body: boundEvidence(redactText(body, sampling.secrets), AI_EVAL_RESPONSE_MAX_BYTES)
      }))
    });
  }
  input.collected.recordPath = writeRecord({ options: input.options, dir, targets: recordTargets });
  return null;
}

export async function collectLive(input: CollectInput): Promise<AiEvalFailure | null> {
  let dir: string;
  try {
    dir = recordDirFor(input.options);
  } catch (error) {
    return acceptanceFailure(error);
  }
  return liveTargets(input, dir);
}

function readRecord(dir: string): AiEvalRecord | AiEvalFailure {
  const file = join(dir, RECORD_FILE);
  if (!existsSync(file)) {
    return {
      code: 'QUALITY_AI_EVAL_RECORD_MISSING',
      message: `no stored record at ${RECORD_FILE}; run a live evaluation with consent first`
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {
      code: 'QUALITY_AI_EVAL_RECORD_CORRUPT',
      message: 'the stored record is not valid JSON'
    };
  }
  const record = parseRecord(parsed);
  if (record === null) {
    return {
      code: 'QUALITY_AI_EVAL_RECORD_CORRUPT',
      message: 'the stored record does not have the expected sample shape'
    };
  }
  return record;
}

function isFailure(value: AiEvalRecord | AiEvalFailure): value is AiEvalFailure {
  return 'code' in value;
}

export async function collectReplay(input: CollectInput): Promise<AiEvalFailure | null> {
  let dir: string;
  try {
    dir = recordDirFor(input.options);
  } catch (error) {
    return acceptanceFailure(error);
  }
  const record = readRecord(dir);
  if (isFailure(record)) return record;
  for (const target of input.options.config.aiEval.targets) {
    const stored = record.targets.find((entry) => entry.name === target.name);
    if (stored === undefined) {
      return {
        code: 'QUALITY_AI_EVAL_RECORD_TARGET_MISSING',
        message: `${target.name}: the stored record has no samples for this target`
      };
    }
    const stale = identityFailure(target, stored);
    if (stale !== null) return stale;
    if (stored.samples.length === 0) {
      return {
        code: 'QUALITY_AI_EVAL_NO_SAMPLES',
        message: `${target.name}: the stored record has zero samples; nothing can be re-scored`
      };
    }
    const scoring = scoreTarget(target, stored.samples);
    if (!scoring.ok) return { code: scoring.code, message: scoring.message };
    input.collected.targets.push(scoring.measurement);
    input.collected.findings.push(...scoring.findings);
    input.collected.warnings.push(...scoring.warnings);
  }
  input.collected.recordPath = toProjectRelative(input.options.projectRoot, join(dir, RECORD_FILE));
  return null;
}

export function summaryOf(collected: AiEvalCollected, envHash: string): MeasurementSummary {
  const aiEval: AiEvalMeasurements = {
    allowLive: collected.allowLive,
    replay: collected.replay,
    recordPath: collected.recordPath,
    targets: collected.targets
  };
  return {
    kind: 'ai-eval',
    toolVersion: AI_EVAL_TOOL_VERSION,
    environmentHash: envHash,
    endpoints: [],
    retry: null,
    lighthouse: null,
    contract: null,
    aiEval
  };
}
