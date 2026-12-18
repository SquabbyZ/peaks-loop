/**
 * Field validators for the P1 experience-evaluation artifact: identity, flags,
 * HEART metrics, evidence triangulation, principle/state maps and findings.
 */
import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';
import {
  EXPERIENCE_EVIDENCE_KINDS,
  EXPERIENCE_HEART,
  EXPERIENCE_MAX_METRICS,
  EXPERIENCE_MIN_METRICS,
  EXPERIENCE_NO_BASELINE,
  EXPERIENCE_STAGES,
  EXPERIENCE_THREE_KINDS,
  EXPERIENCE_VERDICTS,
  isOneOf,
  isRecord,
  isText,
  MAX_EXPERIENCE_SEVERITY,
  type ExperienceRecord
} from './experience-check-schema.js';

export function checkIdentity(record: ExperienceRecord, errors: string[]): void {
  if (record.schemaVersion !== 1) errors.push('schemaVersion must be 1');
  if (!isText(record.surface)) errors.push('surface must be a non-empty string');
  if (!isOneOf(record.stage, EXPERIENCE_STAGES)) {
    errors.push(`stage must be one of: ${EXPERIENCE_STAGES.join(', ')}`);
  }
  if (!isText(record.task)) errors.push('task must be a non-empty string');
}

function isStringArray(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function checkFlags(record: ExperienceRecord, errors: string[]): void {
  if (typeof record.proxyEvidence !== 'boolean') errors.push('proxyEvidence must be a boolean');
  if (typeof record.highStakes !== 'boolean') errors.push('highStakes must be a boolean');
  if (!isOneOf(record.verdict, EXPERIENCE_VERDICTS)) {
    errors.push(`verdict must be one of: ${EXPERIENCE_VERDICTS.join(', ')}`);
  }
  if (!isStringArray(record.limitations)) errors.push('limitations must be an array of strings');
  if (record.conflicts !== undefined && !isStringArray(record.conflicts)) {
    errors.push('conflicts must be an array of strings when present');
  }
}

function isValidCurrent(value: unknown): boolean {
  return isText(value) || (typeof value === 'number' && Number.isFinite(value));
}

interface MetricArgs {
  readonly metric: unknown;
  readonly index: number;
  readonly record: ExperienceRecord;
  readonly seen: Set<string>;
  readonly errors: string[];
}

function checkMetricItem(args: MetricArgs): void {
  const { metric, index, record, seen, errors } = args;
  const label = `metrics[${index}]`;
  if (!isRecord(metric)) {
    errors.push(`${label} must be an object`);
    return;
  }
  if (!isOneOf(metric.dimension, EXPERIENCE_HEART)) {
    errors.push(`${label}.dimension must be one of: ${EXPERIENCE_HEART.join(', ')}`);
  } else if (seen.has(metric.dimension)) {
    errors.push(`${label}.dimension is duplicated: ${metric.dimension}`);
  } else {
    seen.add(metric.dimension);
  }
  for (const field of ['metric', 'baseline', 'target', 'source']) {
    if (!isText(metric[field])) errors.push(`${label}.${field} must be non-empty`);
  }
  if (!isValidCurrent(metric.current)) {
    errors.push(`${label}.current must be a non-empty string or finite number`);
  }
  if (
    isText(metric.baseline) &&
    metric.baseline.toLowerCase() === EXPERIENCE_NO_BASELINE &&
    record.proxyEvidence !== true
  ) {
    errors.push(`${label}.baseline is missing and proxyEvidence is not true`);
  }
}

export function checkMetrics(record: ExperienceRecord, errors: string[]): void {
  const metrics = record.metrics;
  if (
    !Array.isArray(metrics) ||
    metrics.length < EXPERIENCE_MIN_METRICS ||
    metrics.length > EXPERIENCE_MAX_METRICS
  ) {
    errors.push(
      `metrics must contain ${EXPERIENCE_MIN_METRICS} to ${EXPERIENCE_MAX_METRICS} HEART entries`
    );
    return;
  }
  const seen = new Set<string>();
  metrics.forEach((metric, index) => {
    checkMetricItem({ metric, index, record, seen, errors });
  });
}

interface EvidenceItemArgs {
  readonly item: unknown;
  readonly label: string;
  readonly projectRoot: string;
  readonly errors: string[];
}

function checkEvidencePath(
  path: unknown,
  label: string,
  projectRoot: string,
  errors: string[]
): void {
  if (!isText(path)) {
    errors.push(`${label}.path must be a non-empty string when present`);
    return;
  }
  const absolute = resolve(projectRoot, path);
  const rel = normalizePath(relative(resolve(projectRoot), absolute));
  if (rel.startsWith('..') || isAbsolute(rel) || !existsSync(absolute)) {
    errors.push(`${label}.path must exist inside the project root: ${path}`);
  }
}

function checkEvidenceItem(args: EvidenceItemArgs): string | null {
  const { item, label, projectRoot, errors } = args;
  if (!isRecord(item)) {
    errors.push(`${label} must be an object`);
    return null;
  }
  if (!isOneOf(item.kind, EXPERIENCE_EVIDENCE_KINDS)) {
    errors.push(`${label}.kind must be one of: ${EXPERIENCE_EVIDENCE_KINDS.join(', ')}`);
  }
  if (!isText(item.summary)) errors.push(`${label}.summary must be non-empty`);
  if (item.path !== undefined) checkEvidencePath(item.path, label, projectRoot, errors);
  return typeof item.kind === 'string' ? item.kind : null;
}

export function checkEvidence(
  record: ExperienceRecord,
  projectRoot: string,
  errors: string[]
): string[] {
  const evidence = record.evidence;
  if (!Array.isArray(evidence) || evidence.length === 0) {
    errors.push('evidence must be a non-empty array');
    return [];
  }
  const kinds = new Set<string>();
  evidence.forEach((item, index) => {
    const kind = checkEvidenceItem({
      item,
      label: `evidence[${index}]`,
      projectRoot,
      errors
    });
    if (kind !== null) kinds.add(kind);
  });
  if (kinds.size < 2) errors.push('evidence must include at least two independent kinds');
  if (record.highStakes === true && kinds.size < EXPERIENCE_THREE_KINDS) {
    errors.push('highStakes evidence requires quantitative, qualitative and expert kinds');
  }
  return [...kinds].sort();
}

interface MapCheckArgs {
  readonly record: ExperienceRecord;
  readonly field: 'principles' | 'states';
  readonly keys: readonly string[];
  readonly allowed: readonly string[];
  readonly countedValue: string;
  readonly errors: string[];
}

export function checkMap(args: MapCheckArgs): number {
  const { record, field, keys, allowed, countedValue, errors } = args;
  const map = record[field];
  if (!isRecord(map)) {
    errors.push(`${field} must be an object`);
    return 0;
  }
  let count = 0;
  for (const key of keys) {
    const value = map[key];
    if (!isOneOf(value, allowed)) {
      errors.push(`${field}.${key} must be one of: ${allowed.join(', ')}`);
    } else if (value === countedValue) {
      count += 1;
    }
  }
  return count;
}

function checkFindingItem(item: unknown, index: number, errors: string[]): number | null {
  const label = `findings[${index}]`;
  if (!isRecord(item)) {
    errors.push(`${label} must be an object`);
    return null;
  }
  let severity: number | null = null;
  if (
    typeof item.severity !== 'number' ||
    !Number.isInteger(item.severity) ||
    item.severity < 0 ||
    item.severity > MAX_EXPERIENCE_SEVERITY
  ) {
    errors.push(`${label}.severity must be an integer 0-4`);
  } else {
    severity = item.severity;
  }
  if (!isText(item.summary)) errors.push(`${label}.summary must be non-empty`);
  if (!isText(item.evidence)) errors.push(`${label}.evidence must be non-empty`);
  return severity;
}

export function checkFindings(record: ExperienceRecord, errors: string[]): number[] {
  const findings = record.findings;
  if (!Array.isArray(findings)) {
    errors.push('findings must be an array');
    return [];
  }
  const severities: number[] = [];
  findings.forEach((finding, index) => {
    const severity = checkFindingItem(finding, index, errors);
    if (severity !== null) severities.push(severity);
  });
  return severities;
}
