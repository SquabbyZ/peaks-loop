/**
 * The `--url` refusal for `peaks design init`. Split out of
 * `design-commands.ts` to keep that module under the file-size cap; the
 * behavior is unchanged.
 */
import { redactUrl } from '../../services/design/url-redact.js';

/** A fixed `--url` must be an absolute http(s) address before any file is written. */
export function initUrlRefusal(value: string): { code: string; message: string } | null {
  const code = 'DESIGN_URL_INVALID';
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { code, message: `--url must be an absolute URL, got "${redactUrl(value)}"` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { code, message: `--url must use http or https, got "${redactUrl(value)}"` };
  }
  // engine.json is git-tracked: a credential here would be stored forever and
  // refused by the trust boundary anyway, so the write is refused instead.
  if (parsed.username !== '' || parsed.password !== '') {
    return { code, message: `--url must not carry credentials, got "${redactUrl(value)}"` };
  }
  return null;
}
