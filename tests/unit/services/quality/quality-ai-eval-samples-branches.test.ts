// tests/unit/services/quality/quality-ai-eval-samples-branches.test.ts
//
// Branch-level tests for AI-eval sampling primitives: secret redaction, byte
// bounding, URL/header resolution failures, transport failures, and the default
// fetch adapter's bounded reader.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import {
  AI_EVAL_RESPONSE_MAX_BYTES,
  boundEvidence,
  defaultAiEvalFetcher,
  redactedUrlOf,
  redactText,
  resolveTargetUrl,
  sampleTarget
} from '~/src/services/quality/quality-ai-eval-samples.js';
import type {
  AiEvalFetcher,
  AiEvalHeader,
  AiEvalRequest,
  AiEvalTarget
} from '~/src/services/quality/quality-ai-eval-types.js';
import { QualityInputError } from '~/src/services/quality/quality-types.js';

declareDimensions('tests/unit/services/quality/quality-ai-eval-samples-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const URL_ENV = 'PEAKS_TEST_AI_EVAL_SAMPLES_URL';
const TOKEN_ENV = 'PEAKS_TEST_AI_EVAL_SAMPLES_TOKEN';

const okFetcher: AiEvalFetcher = async (input) => ({
  status: 200,
  text: `echo:${input.body ?? 'none'}`,
  tooLarge: false
});

function request(overrides: Partial<AiEvalRequest> = {}): AiEvalRequest {
  return {
    urlEnv: overrides.urlEnv ?? URL_ENV,
    method: overrides.method ?? 'GET',
    body: overrides.body === undefined ? null : overrides.body,
    headers: overrides.headers ?? []
  };
}

function target(
  overrides: {
    readonly request?: AiEvalRequest;
    readonly name?: string;
    readonly samples?: number;
    readonly timeoutMs?: number;
  } = {}
): AiEvalTarget {
  return {
    name: overrides.name ?? 'answer',
    request: overrides.request ?? request(),
    samples: overrides.samples ?? 1,
    timeoutMs: overrides.timeoutMs ?? 1000,
    rubric: [],
    minPassRate: 1
  };
}

function header(name: string, env: string | null, value: string | null): AiEvalHeader {
  return { name, env, value };
}

function inputError(fn: () => unknown): QualityInputError {
  try {
    fn();
  } catch (error) {
    if (error instanceof QualityInputError) return error;
    throw error;
  }
  throw new Error('expected QualityInputError');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('(behavior) sampling stops at the first failure and reports the category', () => {
  it('when the endpoint times out, should return TIMEOUT and stop after one call', async () => {
    // given: a fetcher that throws a TimeoutError and a target with two samples
    // when: sampleTarget runs
    // then: the timeout code is returned and the fetcher ran only once
    withEnv(URL_ENV, 'http://example.test/api');
    let calls = 0;
    const fetcher: AiEvalFetcher = async () => {
      calls += 1;
      const error = new Error('slow');
      error.name = 'TimeoutError';
      throw error;
    };
    const result = await sampleTarget({ target: target({ samples: 2 }), fetcher });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('QUALITY_AI_EVAL_TIMEOUT');
    expect(result.message).toBe('answer: a sample timed out');
    expect(calls).toBe(1);
  });

  it('when the fetch is aborted, should return TIMEOUT', async () => {
    // given: a fetcher that throws an AbortError
    // when: sampleTarget runs
    // then: the timeout code is returned
    withEnv(URL_ENV, 'http://example.test/api');
    const fetcher: AiEvalFetcher = async () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    };
    const result = await sampleTarget({ target: target(), fetcher });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('QUALITY_AI_EVAL_TIMEOUT');
  });

  it('when the transport fails with an Error, should return UNREACHABLE with detail', async () => {
    // given: a fetcher that throws a connection error
    // when: sampleTarget runs
    // then: the unreachable code and the error detail are included
    withEnv(URL_ENV, 'http://example.test/api');
    const fetcher: AiEvalFetcher = async () => {
      throw new Error('connect ECONNREFUSED');
    };
    const result = await sampleTarget({ target: target(), fetcher });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('QUALITY_AI_EVAL_UNREACHABLE');
    expect(result.message).toContain('connect ECONNREFUSED');
  });

  it('when a non-Error value is thrown, should fall back to String and empty name', async () => {
    // given: a fetcher rejecting with a plain string
    // when: sampleTarget runs
    // then: the message carries the stringified detail and the unreachable code
    withEnv(URL_ENV, 'http://example.test/api');
    const fetcher: AiEvalFetcher = async () => {
      const error: unknown = 'boom';
      throw error;
    };
    const result = await sampleTarget({ target: target(), fetcher });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('QUALITY_AI_EVAL_UNREACHABLE');
    expect(result.message).toContain('answer: a sample could not reach the endpoint (boom)');
  });

  it('when the response is too large, should return BODY_TOO_LARGE', async () => {
    // given: a fetcher that reports an oversized response
    // when: sampleTarget runs
    // then: the body-too-large code names the target and byte cap
    withEnv(URL_ENV, 'http://example.test/api');
    let calls = 0;
    const fetcher: AiEvalFetcher = async () => {
      calls += 1;
      return { status: 200, text: '', tooLarge: true };
    };
    const result = await sampleTarget({ target: target({ samples: 2 }), fetcher });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('QUALITY_AI_EVAL_BODY_TOO_LARGE');
    expect(result.message).toContain('answer');
    expect(result.message).toContain(String(AI_EVAL_RESPONSE_MAX_BYTES));
    expect(calls).toBe(1);
  });

  it('when a header iterator throws a non-input error, should rethrow it', async () => {
    // given: a request whose headers iterable throws a raw Error
    // when: sampleTarget resolves the request
    // then: the error propagates instead of becoming a not-run result
    withEnv(URL_ENV, 'http://example.test/api');
    const throwingHeaders = {
      [Symbol.iterator](): Iterator<AiEvalHeader> {
        throw new Error('header iteration boom');
      }
    } as unknown as readonly AiEvalHeader[];
    const badTarget = target({
      request: { urlEnv: URL_ENV, method: 'GET', body: null, headers: throwingHeaders }
    });
    await expect(sampleTarget({ target: badTarget, fetcher: okFetcher })).rejects.toThrow(
      'header iteration boom'
    );
  });

  it('when zero samples are configured, should succeed with an empty sample list', async () => {
    // given: a target configured with zero samples
    // when: sampleTarget runs
    // then: the fetcher is never called and an ok result has no samples
    withEnv(URL_ENV, 'http://example.test/api');
    let calls = 0;
    const fetcher: AiEvalFetcher = async () => {
      calls += 1;
      return { status: 200, text: 'x', tooLarge: false };
    };
    const result = await sampleTarget({ target: target({ samples: 0 }), fetcher });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.samples).toEqual([]);
    expect(calls).toBe(0);
  });

  it('when env headers and literal headers coexist, should sample and list only env secrets', async () => {
    // given: a target with one literal header and one env header, plus credentials in the URL
    // when: sampleTarget takes two samples
    // then: each sample is returned and only the env value is tracked as a secret
    withEnv(URL_ENV, ' https://user:pw@example.test:8443/api/v1?token=abc#frag ');
    withEnv(TOKEN_ENV, 'secret-token-value');
    const seen: Parameters<AiEvalFetcher>[0][] = [];
    const fetcher: AiEvalFetcher = async (input) => {
      seen.push(input);
      return { status: 200, text: 'ok', tooLarge: false };
    };
    const req: AiEvalRequest = {
      urlEnv: URL_ENV,
      method: 'POST',
      body: '{"q":1}',
      headers: [header('X-Literal', null, 'plain'), header('Authorization', TOKEN_ENV, null)]
    };
    const result = await sampleTarget({
      target: target({ request: req, samples: 2, timeoutMs: 1234 }),
      fetcher
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.redactedUrl).toBe('https://example.test:8443/api/v1');
    expect(result.secrets).toEqual(['secret-token-value']);
    expect(result.samples.map((sample) => sample.index)).toEqual([0, 1]);
    expect(result.samples.every((sample) => sample.status === 200 && sample.body === 'ok')).toBe(
      true
    );
    expect(seen[0]?.url).toBe('https://example.test:8443/api/v1?token=abc#frag');
    expect(seen[0]?.method).toBe('POST');
    expect(seen[0]?.body).toBe('{"q":1}');
    expect(seen[0]?.timeoutMs).toBe(1234);
    expect(seen[0]?.headers).toEqual({
      'X-Literal': 'plain',
      Authorization: 'secret-token-value'
    });
  });
});

describe('(integration) environment resolution failures are returned as not-run', () => {
  it('when the URL env var is unset or blank, should return ENV_MISSING', async () => {
    // given: an unset URL env var and then a whitespace-only URL env var
    // when: sampleTarget runs for each
    // then: both return the missing-env code with the variable name
    withEnv(URL_ENV, undefined);
    const unset = await sampleTarget({ target: target(), fetcher: okFetcher });
    expect(unset.ok).toBe(false);
    if (unset.ok) return;
    expect(unset.code).toBe('QUALITY_AI_EVAL_ENV_MISSING');
    expect(unset.message).toContain(URL_ENV);
    withEnv(URL_ENV, '   ');
    const blank = await sampleTarget({ target: target(), fetcher: okFetcher });
    expect(blank.ok).toBe(false);
    if (blank.ok) return;
    expect(blank.code).toBe('QUALITY_AI_EVAL_ENV_MISSING');
  });

  it('when the URL is malformed or not http(s), should return URL_UNSAFE', async () => {
    // given: a non-URL string and then an ftp URL
    // when: resolveTargetUrl and sampleTarget run
    // then: both reject with the unsafe-url code
    withEnv(URL_ENV, 'not a url');
    expect(inputError(() => resolveTargetUrl(URL_ENV, 'answer')).code).toBe(
      'QUALITY_AI_EVAL_URL_UNSAFE'
    );
    const malformed = await sampleTarget({ target: target(), fetcher: okFetcher });
    expect(malformed.ok).toBe(false);
    if (malformed.ok) return;
    expect(malformed.code).toBe('QUALITY_AI_EVAL_URL_UNSAFE');
    withEnv(URL_ENV, 'ftp://example.test/file');
    const ftp = await sampleTarget({ target: target(), fetcher: okFetcher });
    expect(ftp.ok).toBe(false);
    if (ftp.ok) return;
    expect(ftp.code).toBe('QUALITY_AI_EVAL_URL_UNSAFE');
  });

  it('when a header env var is missing or empty, should return ENV_MISSING', async () => {
    // given: an env-backed header whose env var is unset and then empty
    // when: sampleTarget runs for each
    // then: both fail with the missing-env code naming the header
    withEnv(URL_ENV, 'http://example.test/api');
    const req = request({ headers: [header('Authorization', TOKEN_ENV, null)] });
    withEnv(TOKEN_ENV, undefined);
    const missing = await sampleTarget({ target: target({ request: req }), fetcher: okFetcher });
    expect(missing.ok).toBe(false);
    if (missing.ok) return;
    expect(missing.code).toBe('QUALITY_AI_EVAL_ENV_MISSING');
    expect(missing.message).toContain(TOKEN_ENV);
    expect(missing.message).toContain('header Authorization');
    withEnv(TOKEN_ENV, '');
    const empty = await sampleTarget({ target: target({ request: req }), fetcher: okFetcher });
    expect(empty.ok).toBe(false);
    if (empty.ok) return;
    expect(empty.code).toBe('QUALITY_AI_EVAL_ENV_MISSING');
  });

  it('when a header has neither env nor value, should report an empty env variable name', async () => {
    // given: a header whose env and value are both null
    // when: sampleTarget resolves headers
    // then: it fails naming the header and an empty env variable
    withEnv(URL_ENV, 'http://example.test/api');
    const req = request({ headers: [header('X-Empty', null, null)] });
    const result = await sampleTarget({ target: target({ request: req }), fetcher: okFetcher });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('QUALITY_AI_EVAL_ENV_MISSING');
    expect(result.message).toContain('environment variable  for header X-Empty is not set');
  });
});

describe('(render) redaction and byte bounding shape the evidence body', () => {
  it('when secrets include an empty entry, should skip it and replace every occurrence', () => {
    // given: a text with a repeated secret and an empty secret entry
    // when: redactText runs
    // then: the empty entry is ignored and all real occurrences become ***
    expect(redactText('a TOKEN b TOKEN', ['', 'TOKEN'])).toBe('a *** b ***');
  });

  it('when common secret shapes appear, should redact keys, bearer tokens and values', () => {
    // given: text containing an sk key, a bearer token and key-value secrets
    // when: redactText runs with no explicit secrets
    // then: each shape is masked
    expect(redactText('leak sk-abcdefgh1234 end', [])).toBe('leak sk-*** end');
    expect(redactText('header Bearer abc.DEF-_x==', [])).toBe('header Bearer ***');
    const keyed = redactText('api_key="my secret" password: hunter2 secret=plain', []);
    expect(keyed).toContain('api_key="***"');
    expect(keyed).toContain('password: "***"');
    expect(keyed).toContain('secret="***"');
  });

  it('when a body exceeds max bytes, should truncate without splitting UTF-8 chars', () => {
    // given: an ASCII body of ten bytes and a multibyte body of seven bytes
    // when: boundEvidence is called with short and tight caps
    // then: short bodies are untouched and tight caps cut on a character boundary
    expect(boundEvidence('abcdefghij', 10)).toBe('abcdefghij');
    expect(boundEvidence('abcdefghij', 4)).toBe('abcd');
    expect(boundEvidence('aé😀', 3)).toBe('aé');
    expect(boundEvidence('aé😀', 5)).toBe('aé');
    expect(boundEvidence('aé😀', 7)).toBe('aé😀');
    expect(boundEvidence('abc', 0)).toBe('');
    expect(Buffer.byteLength(boundEvidence('aé😀', 5), 'utf8')).toBeLessThanOrEqual(5);
  });

  it('when a URL carries credentials, query and hash, should keep only origin and path', () => {
    // given: a URL with username, password, query and fragment
    // when: redactedUrlOf runs
    // then: only origin and pathname remain
    expect(redactedUrlOf('https://user:pass@example.com:8443/path/x?a=1&key=2#frag')).toBe(
      'https://example.com:8443/path/x'
    );
    expect(redactedUrlOf('https://example.com')).toBe('https://example.com/');
  });
});

describe('(a11y) error codes and messages are readable', () => {
  it('when resolveTargetUrl rejects a missing or unsafe URL, should name the label and env', () => {
    // given: an unset env and a file URL
    // when: resolveTargetUrl throws for each
    // then: the QualityInputError message names the target label and env var
    withEnv(URL_ENV, undefined);
    const missing = inputError(() => resolveTargetUrl(URL_ENV, 'answer'));
    expect(missing.code).toBe('QUALITY_AI_EVAL_ENV_MISSING');
    expect(missing.message).toBe(`answer: environment variable ${URL_ENV} is not set`);
    withEnv(URL_ENV, 'file:///etc/passwd');
    const unsafe = inputError(() => resolveTargetUrl(URL_ENV, 'answer'));
    expect(unsafe.code).toBe('QUALITY_AI_EVAL_URL_UNSAFE');
    expect(unsafe.message).toBe(`answer: ${URL_ENV} must resolve to an http(s) URL`);
  });

  it('when the default fetcher receives a 204 with no body, should return empty text', async () => {
    // given: a fetch stub returning a response with a null body
    // when: defaultAiEvalFetcher runs
    // then: text is empty, tooLarge is false and init.body is absent
    const calls: { readonly init?: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (_url: unknown, init?: RequestInit) => {
      calls.push({ ...(init === undefined ? {} : { init }) });
      return new Response(null, { status: 204 });
    });
    const result = await defaultAiEvalFetcher({
      url: 'http://example.test/api',
      method: 'GET',
      headers: {},
      body: null,
      timeoutMs: 1000
    });
    expect(result).toEqual({ status: 204, text: '', tooLarge: false });
    expect(calls[0]?.init?.body).toBeUndefined();
  });

  it('when the reader reports an undefined chunk before data, should skip and decode later chunks', async () => {
    // given: a fake response body that yields undefined, then hi, then done
    // when: defaultAiEvalFetcher reads it
    // then: the undefined chunk is skipped and the text decodes to hi
    let cancelled = false;
    const steps: { readonly done: boolean; readonly value: Uint8Array | undefined }[] = [
      { done: false, value: undefined },
      { done: false, value: new TextEncoder().encode('hi') },
      { done: true, value: undefined }
    ];
    let index = 0;
    const reader = {
      read: async () => steps[index++] ?? { done: true, value: undefined },
      cancel: async () => {
        cancelled = true;
      }
    };
    const body = { getReader: () => reader } as unknown as ReadableStream<Uint8Array>;
    const response = { status: 200, body } as unknown as Response;
    vi.stubGlobal('fetch', async () => response);
    const result = await defaultAiEvalFetcher({
      url: 'http://example.test/api',
      method: 'POST',
      headers: {},
      body: 'payload',
      timeoutMs: 1000
    });
    expect(result).toEqual({ status: 200, text: 'hi', tooLarge: false });
    expect(cancelled).toBe(false);
  });

  it('when the response exceeds the read cap, should truncate, cancel and mark tooLarge', async () => {
    // given: a fake response streaming two 5000-byte chunks
    // when: defaultAiEvalFetcher reads at most 8192 bytes
    // then: the text is capped at 8192 ASCII bytes, the reader is cancelled and tooLarge is true
    let cancelled = false;
    const first = new Uint8Array(5000).fill(65);
    const second = new Uint8Array(5000).fill(66);
    const steps: { readonly done: boolean; readonly value: Uint8Array | undefined }[] = [
      { done: false, value: first },
      { done: false, value: second },
      { done: true, value: undefined }
    ];
    let index = 0;
    const reader = {
      read: async () => steps[index++] ?? { done: true, value: undefined },
      cancel: async () => {
        cancelled = true;
      }
    };
    const body = { getReader: () => reader } as unknown as ReadableStream<Uint8Array>;
    vi.stubGlobal('fetch', async () => ({ status: 200, body }) as unknown as Response);
    const result = await defaultAiEvalFetcher({
      url: 'http://example.test/api',
      method: 'POST',
      headers: {},
      body: 'payload',
      timeoutMs: 1000
    });
    expect(result.status).toBe(200);
    expect(result.tooLarge).toBe(true);
    expect(result.text.length).toBe(AI_EVAL_RESPONSE_MAX_BYTES);
    expect(result.text.startsWith('A')).toBe(true);
    expect(result.text.endsWith('B')).toBe(true);
    expect(cancelled).toBe(true);
  });
});
