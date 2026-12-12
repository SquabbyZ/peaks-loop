/**
 * Sensitive-data detection for test-case inputs.
 *
 * The scan returns only the case id and the kind of secret found; the matched
 * value is never returned and never written to evidence. A hit makes the check
 * fail and asks the author to mask the data.
 */

import type { TestCaseRecord } from './quality-testcases-input.js';

export type SensitiveHit = {
  readonly caseId: string;
  readonly kind: string;
};

type Pattern = { readonly kind: string; readonly pattern: RegExp };

const PATTERNS: readonly Pattern[] = [
  { kind: 'private-key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { kind: 'aws-access-key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { kind: 'github-token', pattern: /\bghp_[A-Za-z0-9]{20,}\b/ },
  { kind: 'api-key', pattern: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { kind: 'authorization-header', pattern: /Authorization\s*:\s*Bearer\s+\S+/i },
  {
    kind: 'authorization-header',
    // A token-like value: at least 6 chars with a digit/symbol, or 12+ chars.
    // Placeholder prose ("Bearer token", "Bearer header", …) is not a secret.
    pattern:
      /\bBearer\s+(?!(?:token|header|authentication|credential)\b)(?=[A-Za-z0-9._~+/-]{6,}=*)(?=[A-Za-z0-9._~+/-]*[0-9._~+/-]|[A-Za-z0-9._~+/-]{12,})[A-Za-z0-9._~+/-]+=*/i
  },
  { kind: 'cookie', pattern: /\b(?:Cookie|Set-Cookie)\s*[:=]\s*\S+/i },
  { kind: 'cookie', pattern: /\bsessionid\s*=\s*[^;\s]+/i },
  { kind: 'personal-id', pattern: /\b\d{17}[\dXx]\b/ },
  { kind: 'phone', pattern: /\b1[3-9]\d{9}\b/ },
  { kind: 'email', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  {
    kind: 'credential',
    pattern: /(?:api[_-]?key|secret|password|token)\s*[:=]\s*["']?[A-Za-z0-9_-]{8,}/i
  }
];

function textOf(record: TestCaseRecord): string {
  return [
    record.id,
    record.title,
    record.functionPoint,
    record.preconditions,
    record.steps,
    record.expected,
    record.assertions,
    record.testData,
    record.cleanup,
    record.httpStatus,
    record.businessCode,
    record.keyFields
  ].join('\n');
}

/** Replace every sensitive match with a kind marker; safe for evidence text. */
export function redactSensitive(text: string): string {
  return PATTERNS.reduce(
    (current, { kind, pattern }) =>
      current.replace(
        new RegExp(pattern.source, pattern.flags.replace('g', '') + 'g'),
        `[REDACTED:${kind}]`
      ),
    text
  );
}

/** Every sensitive hit, deduplicated by case and kind. */
export function findSensitiveData(records: readonly TestCaseRecord[]): SensitiveHit[] {
  const hits: SensitiveHit[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    const text = textOf(record);
    for (const { kind, pattern } of PATTERNS) {
      if (!pattern.test(text)) continue;
      const key = `${record.id}:${kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({ caseId: record.id.length > 0 ? record.id : `row-${record.line}`, kind });
    }
  }
  return hits;
}
