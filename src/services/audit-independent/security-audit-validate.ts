// Strict-shape validation for a security-audit envelope.

import type { SecurityAuditEnvelope } from './security-audit-types.js';

function isVerdict(value: unknown): value is 'pass' | 'warn' | 'block' {
  return value === 'pass' || value === 'warn' || value === 'block';
}

function isSeverity(value: unknown): boolean {
  return value === 'CRITICAL' || value === 'HIGH' || value === 'MED' || value === 'LOW';
}

function isViolation(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  const vo = value as Record<string, unknown>;
  return (
    typeof vo.dimension === 'string' &&
    typeof vo.severity === 'string' &&
    isSeverity(vo.severity) &&
    typeof vo.file === 'string' &&
    typeof vo.line === 'number' &&
    Number.isFinite(vo.line) &&
    typeof vo.hint === 'string'
  );
}

export function isSecurityAuditEnvelope(value: unknown): value is SecurityAuditEnvelope {
  if (value === null || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  if (typeof obj.verdict !== 'string' || !isVerdict(obj.verdict)) return false;
  if (!Array.isArray(obj.violations)) return false;
  if (typeof obj.summary !== 'string') return false;
  for (const violation of obj.violations) {
    if (!isViolation(violation)) return false;
  }
  return true;
}
