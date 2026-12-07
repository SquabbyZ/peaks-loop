/**
 * The credential-value content scan for the project memory store.
 *
 * One content rule: a stable id, the pattern that FINDS a candidate, and the
 * predicate that decides whether the candidate is a credential or a sentence.
 * `shaped` is absent for the six prefixes so specific that the shape question
 * does not arise.
 *
 * The `id` is from a CLOSED vocabulary and is what reaches `matchedTerm`. Never
 * the match: for most of these patterns the matched text IS the credential.
 * The ids are also spelled outside the envelope redactor's vocabulary
 * (`secret|token|password|api[-_ ]?key`), so an id survives a trip through a
 * message unchanged.
 */

/**
 * Is this string shaped like a credential VALUE rather than like prose?
 *
 * A value is credential-shaped when it is at least 5 characters AND carries a
 * digit or one of `_ + / =`. `hunter2`, `abcdef123456`, `supp3rSecret` and
 * every base64-ish token pass; `Authorization`, `the`, `from`, `abc`,
 * `well-designed` fail. Given up deliberately: an all-letter opaque run
 * (`bearer abcdefghijklmnopq`) is no longer caught, and neither is a
 * 4-character real password. Digits are the discriminator rather than `-` and
 * `.` because hyphens and full stops belong to ordinary prose; provider
 * tokens in the wild carry digits, and the prefix-shaped patterns keep their
 * own length floors and are untouched by this predicate.
 */
const MIN_VALUE_CHARS = 5;

function isCredentialShapedValue(value: string): boolean {
  return value.length >= MIN_VALUE_CHARS && /[0-9_+/=]/.test(value);
}

/** A placeholder names where a value will go; it is not itself a secret. */
const PLACEHOLDER_VALUE = /^[<[{(]|^(?:your|the|an|some|my|example|placeholder|todo|fake)/i;

function isPlaceholderValue(value: string): boolean {
  return (
    PLACEHOLDER_VALUE.test(value) ||
    /(?:replace|insert|provide|redact|<[a-z_]+>)/i.test(value) ||
    /^[A-Za-z]+(?:_[A-Z*]+)+$/.test(value) // API_KEY_HERE-style constant
  );
}

/**
 * One content rule: a stable id, the pattern that FINDS a candidate, and the
 * predicate that decides whether the candidate is a credential or a sentence.
 *
 * The `g` flag is required by `matchAll`, not chosen: a non-global literal
 * makes `String.prototype.matchAll` throw.
 */
type SensitiveContentRule = {
  readonly id: string;
  readonly pattern: RegExp;
  readonly shaped?: (value: string) => boolean;
};

const SENSITIVE_CONTENT_RULES: ReadonlyArray<SensitiveContentRule> = [
  {
    id: 'credential-assignment',
    pattern:
      /\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|secret|password|passwd|credential|token|bearer)\s*[:=]\s*([^\s,;"'`]+)/gi,
    shaped: (value) => isCredentialShapedValue(value) && !isPlaceholderValue(value)
  },
  {
    id: 'authorization-bearer-header',
    pattern: /\bauthorization\s*:\s*bearer\s+([^\s,;"'`]+)/gi,
    shaped: (value) => isCredentialShapedValue(value) && !isPlaceholderValue(value)
  },
  {
    id: 'bearer-value',
    pattern: /\bbearer\s+([A-Za-z0-9._~+/=-]{8,})/gi,
    shaped: (value) => isCredentialShapedValue(value) && !isPlaceholderValue(value)
  },
  {
    id: 'sk-prefixed-key',
    // The SUFFIX is captured, not the whole `sk-…`: `sk-abcdef is the prefix`
    // is a sentence about the scheme, and the shape test on the suffix is what
    // tells it from `sk-abcdef1234567890`.
    pattern: /\bsk-([A-Za-z0-9_-]{6,})\b/g,
    shaped: (value) => isCredentialShapedValue(value) && !isPlaceholderValue(value)
  },
  { id: 'gh-prefixed-key', pattern: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g },
  { id: 'github-pat', pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { id: 'glpat-prefixed-key', pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
  { id: 'akia-prefixed-key', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { id: 'pem-private-key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { id: 'jwt-shaped-value', pattern: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g }
];

/**
 * Which content rule refused this text — the id, never the match. A rule whose
 * candidate fails `shaped` does not stop the scan: a later rule may still fire,
 * exactly as a later alternative in the old `||` chain would have.
 */
export function findSensitiveMemoryContentRule(content: string): string | null {
  for (const rule of SENSITIVE_CONTENT_RULES) {
    for (const match of content.matchAll(rule.pattern)) {
      const candidate = match[1] ?? match[0];
      if (rule.shaped === undefined || rule.shaped(candidate)) return rule.id;
    }
  }
  return null;
}

export function hasSensitiveMemoryContent(content: string): boolean {
  return findSensitiveMemoryContentRule(content) !== null;
}
