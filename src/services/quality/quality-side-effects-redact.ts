/**
 * Redaction and bounding for side-effect evidence. First the shared secret
 * patterns, then the credential shapes they do not cover (JWT, cloud tokens,
 * private keys, URL userinfo, a long opaque token). A value under a
 * secret-named JSON path is additionally suppressed by the judge, which is why
 * `shownValue` lives here with the same name set.
 */

import { boundEvidence, redactText } from './quality-ai-eval-samples.js';
import { lastPathSegment } from './quality-side-effects-path.js';

const OUTPUT_MAX_BYTES = 8192;

const EXTRA_SECRET_PATTERNS: readonly { readonly pattern: RegExp; readonly replacement: string }[] =
  [
    { pattern: /\beyJ[A-Za-z0-9_-]{4,}(?:\.[A-Za-z0-9_-]+)+/g, replacement: 'eyJ***' },
    { pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replacement: '[aws-key]' },
    { pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, replacement: '[github-token]' },
    {
      pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
      replacement: '[private-key]'
    },
    { pattern: /\b([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, replacement: '$1[credentials]@' },
    {
      // A secret nested inside a JSON value: the key name alone marks the value.
      pattern:
        /(^|[^A-Za-z0-9_])("?(?:token|access_?token|refresh_?token|api_?key|secret|auth|authorization|credential|key|password|passwd|pwd|session|cookie)"?\s*:\s*)("(?:[^"\\]|\\.)*"|[^,}\]]+)/gi,
      replacement: '$1$2"***"'
    },
    { pattern: /\b[A-Za-z0-9+/=_-]{32,}\b/g, replacement: '[token]' }
  ];

/** A value under one of these segment names is suppressed, even when it is short. */
const SECRET_SEGMENTS: ReadonlySet<string> = new Set([
  'token',
  'tokens',
  'access_token',
  'access_tokens',
  'accesstoken',
  'accesstokens',
  'refresh_token',
  'refresh_tokens',
  'refreshtoken',
  'refreshtokens',
  'api_key',
  'api_keys',
  'apikey',
  'apikeys',
  'private_key',
  'private_keys',
  'privatekey',
  'privatekeys',
  'secret',
  'secrets',
  'password',
  'passwords',
  'passwd',
  'pwd',
  'key',
  'keys',
  'credential',
  'credentials',
  'authorization',
  'authorizations',
  'auth',
  'bearer',
  'session',
  'sessions',
  'cookie',
  'cookies'
]);

/** A secret-named path suppresses its value; the raw value is still compared. */
export function shownValue(path: string, value: string): string {
  return SECRET_SEGMENTS.has(lastPathSegment(path)) ? '***' : value;
}

/** Redact secret shapes and bound the text kept in evidence. */
export function boundOutput(text: string): string {
  let redacted = redactText(text, []);
  for (const { pattern, replacement } of EXTRA_SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, replacement);
  }
  return boundEvidence(redacted, OUTPUT_MAX_BYTES);
}
