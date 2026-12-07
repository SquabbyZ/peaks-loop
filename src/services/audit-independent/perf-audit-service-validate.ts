/**
 * perf-audit-service-validate — strict envelope validation, split out so the
 * detector module keeps its size budget and each predicate stays simple.
 */
import type { PerfAuditEnvelope, PerfAuditVerdict } from './perf-audit-service-types.js';

const VALID_VERDICTS: readonly string[] = ['pass', 'warn', 'block'];
const VALID_SEVERITIES: readonly string[] = ['CRITICAL', 'HIGH', 'MED', 'LOW'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function isVerdict(value: unknown): value is PerfAuditVerdict {
  return typeof value === 'string' && VALID_VERDICTS.includes(value);
}

function isSeverity(value: unknown): boolean {
  return typeof value === 'string' && VALID_SEVERITIES.includes(value);
}

function isViolation(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (typeof value.dimension !== 'string') return false;
  if (!isSeverity(value.severity)) return false;
  if (typeof value.file !== 'string') return false;
  if (typeof value.line !== 'number' || !Number.isFinite(value.line)) return false;
  return typeof value.hint === 'string';
}

/**
 * Validate a raw value as a PerfAuditEnvelope. Mirrors the
 * `isSecurityAuditEnvelope` strict-shape pattern.
 */
export function isPerfAuditEnvelope(value: unknown): value is PerfAuditEnvelope {
  if (!isRecord(value)) return false;
  if (!isVerdict(value.verdict)) return false;
  if (!Array.isArray(value.violations)) return false;
  if (typeof value.summary !== 'string') return false;
  for (const violation of value.violations) {
    if (!isViolation(violation)) return false;
  }
  return true;
}
