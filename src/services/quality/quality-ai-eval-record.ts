/**
 * Validation for a stored ai-eval record. A record is read back only when its
 * version, counts, statuses, latencies and body sizes are all within the bounds
 * a live run can produce; an impossible record is corrupt, never a pass.
 */

import { AI_EVAL_RESPONSE_MAX_BYTES } from './quality-ai-eval-samples.js';
import type { AiEvalRawSample, AiEvalRecord, AiEvalRecordTarget } from './quality-ai-eval-types.js';

export const RECORD_VERSION = 1;
const RECORD_MAX_SAMPLES = 50;
const RECORD_MAX_TARGETS = 20;
const MAX_LATENCY_MS = 120000;
const MIN_STATUS = 100;
const MAX_STATUS = 599;
const SHA256 = /^[a-f0-9]{64}$/;

function objectOrNull(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function passRateOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : null;
}

function inRange(value: unknown, minimum: number, maximum: number): boolean {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum
  );
}

function validLatency(value: unknown): boolean {
  return (
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_LATENCY_MS
  );
}

function asRawSample(value: unknown): AiEvalRawSample | null {
  const sample = objectOrNull(value);
  if (sample === null) return null;
  const index = sample['index'];
  const status = sample['status'];
  const latencyMs = sample['latencyMs'];
  const body = sample['body'];
  if (!inRange(index, 0, RECORD_MAX_SAMPLES - 1)) return null;
  if (!inRange(status, MIN_STATUS, MAX_STATUS)) return null;
  if (!validLatency(latencyMs)) return null;
  if (typeof body !== 'string' || Buffer.byteLength(body, 'utf8') > AI_EVAL_RESPONSE_MAX_BYTES) {
    return null;
  }
  return { index: index as number, status: status as number, latencyMs: latencyMs as number, body };
}

function asSamples(value: unknown): AiEvalRawSample[] | null {
  if (!Array.isArray(value) || value.length > RECORD_MAX_SAMPLES) return null;
  const samples: AiEvalRawSample[] = [];
  for (const raw of value) {
    const sample = asRawSample(raw);
    if (sample === null) return null;
    samples.push(sample);
  }
  return samples;
}

function asRecordTarget(value: unknown): AiEvalRecordTarget | null {
  const entry = objectOrNull(value);
  if (entry === null) return null;
  const name = nonEmptyString(entry['name']);
  const urlEnv = nonEmptyString(entry['urlEnv']);
  const method = nonEmptyString(entry['method']);
  const redactedUrl = nonEmptyString(entry['redactedUrl']);
  const minPassRate = passRateOf(entry['minPassRate']);
  const rubricHash = entry['rubricHash'];
  if (name === null || urlEnv === null || method === null || redactedUrl === null) return null;
  if (minPassRate === null) return null;
  if (typeof rubricHash !== 'string' || !SHA256.test(rubricHash)) return null;
  const samples = asSamples(entry['samples']);
  if (samples === null) return null;
  return { name, urlEnv, method, redactedUrl, minPassRate, rubricHash, samples };
}

export function parseRecord(value: unknown): AiEvalRecord | null {
  const root = objectOrNull(value);
  if (root === null || root['version'] !== RECORD_VERSION) return null;
  const rawTargets = root['targets'];
  if (!Array.isArray(rawTargets) || rawTargets.length > RECORD_MAX_TARGETS) return null;
  const targets: AiEvalRecordTarget[] = [];
  for (const raw of rawTargets) {
    const target = asRecordTarget(raw);
    if (target === null) return null;
    targets.push(target);
  }
  return {
    version: RECORD_VERSION,
    releaseId: nonEmptyString(root['releaseId']) ?? '',
    recordedAt: nonEmptyString(root['recordedAt']) ?? '',
    targets
  };
}
