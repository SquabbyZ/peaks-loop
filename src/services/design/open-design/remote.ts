/**
 * Bounded HTTPS reads for the OpenDesign catalog and fetch primitives.
 *
 * Every URL is built here from fixed constants; a caller never passes an
 * arbitrary URL through. The reader accepts only HTTPS on the two official
 * GitHub hosts, refuses credentials, text content only, a per-file byte cap, a
 * timeout and at most three redirects. A failure is always a value with a
 * stable code, never a throw.
 */

export type OpenDesignKind = 'system' | 'template';

export type FetchResponseLike = {
  readonly status: number;
  readonly headers?: { get(name: string): string | null };
  text(): Promise<string>;
};

export type FetchLike = (
  url: string,
  init: { signal: AbortSignal; redirect: 'manual' }
) => Promise<FetchResponseLike>;

export type RemoteFailure = {
  ok: false;
  code: string;
  message: string;
  actions: string[];
};

export type RemoteText = { ok: true; url: string; text: string; bytes: number };
export type RemoteTextResult = RemoteText | RemoteFailure;

export const OPEN_DESIGN_REPO = 'nexu-io/open-design';
export const OPEN_DESIGN_BRANCH = 'main';
export const OPEN_DESIGN_RAW_BASE = `https://raw.githubusercontent.com/${OPEN_DESIGN_REPO}/${OPEN_DESIGN_BRANCH}`;
export const OPEN_DESIGN_API_BASE = `https://api.github.com/repos/${OPEN_DESIGN_REPO}/contents`;
export const OPEN_DESIGN_SLUG_PATTERN = /^[a-z0-9-]+$/;

/* eslint-disable no-magic-numbers -- byte and time caps are named values, not arithmetic. */
export const OPEN_DESIGN_FILE_CAP_BYTES = 1024 * 1024;
export const OPEN_DESIGN_TOTAL_CAP_BYTES = 3 * 1024 * 1024;
export const OPEN_DESIGN_TIMEOUT_MS = 10_000;
export const OPEN_DESIGN_MAX_REDIRECTS = 3;
export const OPEN_DESIGN_CONCURRENCY = 8;
/* eslint-enable no-magic-numbers */

const ALLOWED_HOSTS = new Set(['raw.githubusercontent.com', 'api.github.com']);
const ALLOWED_PROTOCOL = 'https:';
/* eslint-disable no-magic-numbers -- HTTP status codes are protocol values, not arithmetic. */
const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY_REQUESTS = 429;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
/* eslint-enable no-magic-numbers */

export const REMOTE_CODES = {
  urlUnsafe: 'DESIGN_FETCH_URL_UNSAFE',
  redirects: 'DESIGN_FETCH_REDIRECTS',
  notFound: 'DESIGN_FETCH_NOT_FOUND',
  http: 'DESIGN_FETCH_HTTP_ERROR',
  rateLimited: 'DESIGN_FETCH_GITHUB_BLOCKED',
  contentType: 'DESIGN_FETCH_CONTENT_TYPE',
  tooLarge: 'DESIGN_FETCH_TOO_LARGE',
  timeout: 'DESIGN_FETCH_TIMEOUT',
  network: 'DESIGN_FETCH_NETWORK_ERROR'
} as const;

const BLOCKED_ACTIONS = [
  'Provide a local OpenDesign clone or folder and retry; a known slug can still be fetched.'
];

export const defaultOpenDesignFetch: FetchLike = (url, init) => fetch(url, init);

function failure(code: string, message: string, actions: string[] = []): RemoteFailure {
  return { ok: false, code, message, actions };
}

function blocked(code: string, message: string): RemoteFailure {
  return failure(code, message, [...BLOCKED_ACTIONS]);
}

export function isOpenDesignSlug(value: string): boolean {
  return OPEN_DESIGN_SLUG_PATTERN.test(value);
}

/** True only for the two fixed hosts, HTTPS, with no embedded credentials. */
export function isAllowedOpenDesignUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (
      url.protocol === ALLOWED_PROTOCOL &&
      ALLOWED_HOSTS.has(url.hostname) &&
      url.username === '' &&
      url.password === ''
    );
  } catch {
    return false;
  }
}

export function openDesignRawUrl(kind: OpenDesignKind, slug: string, file: string): string {
  const directory = kind === 'system' ? 'design-systems' : 'design-templates';
  return `${OPEN_DESIGN_RAW_BASE}/${directory}/${slug}/${file}`;
}

export function openDesignContentsUrl(path: string): string {
  return `${OPEN_DESIGN_API_BASE}/${path}`;
}

type Requested = { ok: true; response: FetchResponseLike; url: string } | RemoteFailure;

function redirectTarget(response: FetchResponseLike, current: string): string | null {
  const location = response.headers?.get('location') ?? null;
  if (location === null || location === '') return null;
  return new URL(location, current).toString();
}

async function requestWithRedirects(
  fetchImpl: FetchLike,
  url: string,
  signal: AbortSignal
): Promise<Requested> {
  let current = url;
  for (let hop = 0; hop <= OPEN_DESIGN_MAX_REDIRECTS; hop += 1) {
    const response = await fetchImpl(current, { signal, redirect: 'manual' });
    if (!REDIRECT_STATUSES.has(response.status)) return { ok: true, response, url: current };
    const next = redirectTarget(response, current);
    if (next === null) {
      return failure(REMOTE_CODES.redirects, `the redirect from ${current} had no location`);
    }
    if (!isAllowedOpenDesignUrl(next)) {
      return failure(REMOTE_CODES.urlUnsafe, `the redirect to ${next} left the fixed GitHub hosts`);
    }
    current = next;
  }
  return failure(
    REMOTE_CODES.redirects,
    `more than ${String(OPEN_DESIGN_MAX_REDIRECTS)} redirects from ${url}`
  );
}

function isTextContentType(value: string): boolean {
  const lower = value.toLowerCase();
  return lower.startsWith('text/') || lower.includes('json');
}

function bodyWithinCap(response: FetchResponseLike, cap: number): RemoteFailure | null {
  const declared = response.headers?.get('content-length') ?? null;
  if (declared !== null && Number(declared) > cap) {
    return failure(
      REMOTE_CODES.tooLarge,
      `the response declares ${declared} bytes over ${String(cap)}`
    );
  }
  return null;
}

async function readBody(
  response: FetchResponseLike,
  url: string,
  cap: number
): Promise<RemoteTextResult> {
  if (response.status === HTTP_NOT_FOUND) {
    return failure(REMOTE_CODES.notFound, `${url} does not exist`, [
      'Check the slug against the catalog, or provide a local package.'
    ]);
  }
  if (response.status === HTTP_FORBIDDEN || response.status === HTTP_TOO_MANY_REQUESTS) {
    return blocked(REMOTE_CODES.rateLimited, `GitHub rate-limited the request for ${url}`);
  }
  if (response.status !== HTTP_OK) {
    return failure(REMOTE_CODES.http, `GitHub answered ${String(response.status)} for ${url}`);
  }
  const contentType = response.headers?.get('content-type') ?? null;
  if (contentType !== null && !isTextContentType(contentType)) {
    return failure(REMOTE_CODES.contentType, `${url} answered with ${contentType}, not text`);
  }
  const oversized = bodyWithinCap(response, cap);
  if (oversized !== null) return oversized;
  const text = await response.text();
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > cap) {
    return failure(
      REMOTE_CODES.tooLarge,
      `${url} is ${String(bytes)} bytes over the ${String(cap)} cap`
    );
  }
  return { ok: true, url, text, bytes };
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type ReadRemoteInput = {
  fetch: FetchLike;
  url: string;
  perFileCap?: number | undefined;
  timeoutMs?: number | undefined;
};

/** Read one URL through the injected seam; nothing is written or cached here. */
export async function readRemoteText(input: ReadRemoteInput): Promise<RemoteTextResult> {
  if (!isAllowedOpenDesignUrl(input.url)) {
    return failure(
      REMOTE_CODES.urlUnsafe,
      `${input.url} is not an HTTPS URL on the fixed GitHub hosts`,
      BLOCKED_ACTIONS
    );
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? OPEN_DESIGN_TIMEOUT_MS);
  try {
    const requested = await requestWithRedirects(input.fetch, input.url, controller.signal);
    if (!requested.ok) return requested;
    return await readBody(
      requested.response,
      requested.url,
      input.perFileCap ?? OPEN_DESIGN_FILE_CAP_BYTES
    );
  } catch (error) {
    if (controller.signal.aborted) {
      return failure(REMOTE_CODES.timeout, `the request to ${input.url} timed out`);
    }
    return blocked(
      REMOTE_CODES.network,
      `the request to ${input.url} failed: ${describeError(error)}`
    );
  } finally {
    clearTimeout(timer);
  }
}
