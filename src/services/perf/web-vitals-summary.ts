/**
 * Parses Web Vitals field records (JSON array, single JSON object, or JSONL)
 * and summarizes each metric by p75 and its official rating. Invalid input is
 * rejected explicitly instead of silently dropped.
 */
import {
  WEB_VITAL_NAMES,
  WEB_VITAL_THRESHOLDS,
  isWebVitalName,
  ratingForVital,
  type WebVitalName,
  type WebVitalRating,
  type WebVitalThreshold,
  type WebVitalUnit
} from './web-vitals-thresholds.js';

export interface WebVitalsMetricRecord {
  readonly name: WebVitalName;
  readonly value: number;
}

export interface WebVitalsSummaryMetric {
  readonly name: WebVitalName;
  readonly count: number;
  readonly p75: number;
  readonly rating: WebVitalRating;
  readonly unit: WebVitalUnit;
  readonly thresholds: WebVitalThreshold;
}

export interface WebVitalsSummary {
  readonly schemaVersion: 1;
  readonly totalRecords: number;
  readonly metrics: readonly WebVitalsSummaryMetric[];
  readonly missingMetrics: readonly WebVitalName[];
}

export class WebVitalsSummaryError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'WebVitalsSummaryError';
    this.code = code;
  }
}

const P75_FRACTION = 0.75;

function fail(code: string, message: string): never {
  throw new WebVitalsSummaryError(code, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseLines(trimmed: string): unknown[] {
  const records: unknown[] = [];
  for (const [index, line] of trimmed.split(/\r?\n/).entries()) {
    const text = line.trim();
    if (text.length === 0) continue;
    try {
      records.push(JSON.parse(text));
    } catch {
      fail('VITALS_SUMMARY_INVALID_JSON', `invalid JSON on line ${String(index + 1)}`);
    }
  }
  return records;
}

function parseInputItems(text: string): unknown[] {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    fail('VITALS_SUMMARY_EMPTY', 'input contains no metric records');
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return parsed;
    if (isRecord(parsed)) return [parsed];
    fail('VITALS_SUMMARY_INVALID_SHAPE', 'input must be a metric object, array, or JSONL');
  } catch (error) {
    if (error instanceof WebVitalsSummaryError) throw error;
    return parseLines(trimmed);
  }
}

function toRecord(raw: unknown, index: number): WebVitalsMetricRecord {
  const position = String(index + 1);
  if (!isRecord(raw)) fail('VITALS_SUMMARY_INVALID_RECORD', `record ${position} must be an object`);
  const rawName = raw['name'];
  if (typeof rawName !== 'string') {
    fail('VITALS_SUMMARY_INVALID_RECORD', `record ${position} has no string name`);
  }
  const name = rawName.toUpperCase();
  if (!isWebVitalName(name)) {
    fail('VITALS_SUMMARY_UNKNOWN_METRIC', `record ${position} has unknown metric "${rawName}"`);
  }
  const value = raw['value'];
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    fail('VITALS_SUMMARY_INVALID_RECORD', `record ${position} has no non-negative numeric value`);
  }
  return { name, value };
}

/** Parse raw JSON / JSONL text into validated metric records. */
export function parseWebVitalsRecords(text: string): WebVitalsMetricRecord[] {
  return parseInputItems(text).map((item, index) => toRecord(item, index));
}

function nearestRankP75(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const rank = Math.ceil(P75_FRACTION * sorted.length);
  const value = sorted[Math.max(0, rank - 1)];
  if (value === undefined) fail('VITALS_SUMMARY_INVALID', 'cannot compute p75 for an empty metric');
  return value;
}

function groupValues(records: readonly WebVitalsMetricRecord[]): Map<WebVitalName, number[]> {
  const grouped = new Map<WebVitalName, number[]>();
  for (const record of records) {
    const values = grouped.get(record.name) ?? [];
    values.push(record.value);
    grouped.set(record.name, values);
  }
  return grouped;
}

/** Build the deterministic p75 summary for validated records. */
export function summarizeWebVitalsRecords(
  records: readonly WebVitalsMetricRecord[]
): WebVitalsSummary {
  if (records.length === 0) fail('VITALS_SUMMARY_EMPTY', 'input contains no metric records');
  const grouped = groupValues(records);
  const metrics: WebVitalsSummaryMetric[] = [];
  const missingMetrics: WebVitalName[] = [];
  for (const name of WEB_VITAL_NAMES) {
    const values = grouped.get(name);
    if (values === undefined || values.length === 0) {
      missingMetrics.push(name);
      continue;
    }
    const p75 = nearestRankP75(values);
    metrics.push({
      name,
      count: values.length,
      p75,
      rating: ratingForVital(name, p75),
      unit: WEB_VITAL_THRESHOLDS[name].unit,
      thresholds: WEB_VITAL_THRESHOLDS[name]
    });
  }
  return { schemaVersion: 1, totalRecords: records.length, metrics, missingMetrics };
}
