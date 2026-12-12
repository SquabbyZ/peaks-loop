/**
 * Page-context probe for the design check. The screenshot itself is captured
 * outside the CLI; this probe only records whether the page still answers, so a
 * stale screenshot cannot silently stand in for the current page.
 */

/* eslint-disable no-magic-numbers -- HTTP attempt/timeout values are protocol constants */

const URL_ATTEMPTS = 2;
const URL_TIMEOUT_MS = 5000;
const URL_ACCEPT_MAX = 399;
const LOGIN_REQUIRED = 401;
const FORBIDDEN = 403;

export type UrlProbe =
  | {
      readonly ok: true;
      readonly display: string;
      readonly status: number;
      readonly attempts: number;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly display: string;
      readonly status: number | null;
      readonly attempts: number;
    };

function safeDisplay(raw: string): { display: string; hasCredentials: boolean } | null {
  if (!URL.canParse(raw)) return null;
  const parsed = new URL(raw);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  return {
    display: `${parsed.origin}${parsed.pathname}`,
    hasCredentials: parsed.username.length > 0 || parsed.password.length > 0
  };
}

function unsafeUrl(message: string, display: string): UrlProbe {
  return {
    ok: false,
    code: 'QUALITY_DESIGN_URL_UNSAFE',
    message,
    display,
    status: null,
    attempts: 0
  };
}

async function attemptLoop(display: string): Promise<UrlProbe> {
  let lastStatus: number | null = null;
  let lastError = '';
  for (let attempt = 1; attempt <= URL_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(display, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(URL_TIMEOUT_MS)
      });
      lastStatus = response.status;
      if (response.status === LOGIN_REQUIRED || response.status === FORBIDDEN) {
        return {
          ok: false,
          code: 'QUALITY_DESIGN_PAGE_LOGIN_REQUIRED',
          message: `the page ${display} requires login (HTTP ${response.status}, attempt ${attempt}); the screenshot cannot be trusted as current`,
          display,
          status: response.status,
          attempts: attempt
        };
      }
      if (response.status > 0 && response.status <= URL_ACCEPT_MAX) {
        return { ok: true, display, status: response.status, attempts: attempt };
      }
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = (error as Error).message;
    }
  }
  return {
    ok: false,
    code: 'QUALITY_DESIGN_PAGE_UNREACHABLE',
    message: `the page ${display} did not answer after ${URL_ATTEMPTS} attempt(s): ${lastError}`,
    display,
    status: lastStatus,
    attempts: URL_ATTEMPTS
  };
}

export async function probeUrl(raw: string): Promise<UrlProbe> {
  const safe = safeDisplay(raw);
  if (safe === null) return unsafeUrl('--url must be a valid http(s) URL', '(invalid)');
  if (safe.hasCredentials) {
    return unsafeUrl(
      '--url must not carry credentials; use the configured environment address',
      safe.display
    );
  }
  return attemptLoop(safe.display);
}
