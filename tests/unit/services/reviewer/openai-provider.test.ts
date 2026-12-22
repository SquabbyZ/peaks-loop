// tests/unit/services/reviewer/openai-provider.test.ts
//
// Behaviour, rendering, env/fetch integration and structured-error coverage
// for the OpenAI Chat Completions provider: env key resolution, default and
// custom endpoint, request body/headers, response text extraction, HTTP
// error decoding, transport failures, signal forwarding and timeout abort.
//
// Dimensions: behavior, render, integration, a11y.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { callOpenAI } from '../../../../src/services/reviewer/providers/openai.js';
import type {
  ProviderCallInput,
  ProviderCallResult
} from '../../../../src/services/reviewer/providers/ollama.js';

declareDimensions('tests/unit/services/reviewer/openai-provider.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const ENV_KEYS = ['OPENAI_API_KEY', 'PEAKS_TEST_OPENAI_KEY'] as const;
let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function input(overrides: Partial<ProviderCallInput> = {}): ProviderCallInput {
  return {
    provider: { name: 'openai', model: 'gpt-test-model' },
    prompt: 'Review this diff',
    ...overrides
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  } as unknown as Response;
}

function captureFetch(response: Response | (() => Promise<Response>)): {
  fetchImpl: typeof fetch;
  captured: Array<{ url: string; init: RequestInit | undefined }>;
} {
  const captured: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchImpl = (async (url: unknown, init?: RequestInit): Promise<Response> => {
    captured.push({ url: String(url), init });
    return typeof response === 'function' ? response() : response;
  }) as unknown as typeof fetch;
  return { fetchImpl, captured };
}

function expectFailure(result: ProviderCallResult): { error: string; latencyMs: number } {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a failed provider result');
  expect(typeof result.latencyMs).toBe('number');
  expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  return result;
}

describe('(behavior) API key and endpoint resolution', () => {
  it('when OPENAI_API_KEY is absent, should refuse without calling fetch', async () => {
    // given: no OPENAI_API_KEY and a fetch implementation that must not run
    // when: callOpenAI runs with the default env name
    // then: the failure names OPENAI_API_KEY and fetch was never invoked
    let called = false;
    const fetchImpl = (async (): Promise<Response> => {
      called = true;
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const result = await callOpenAI(input({ fetchImpl }));

    expect(expectFailure(result).error).toBe('missing env OPENAI_API_KEY');
    expect(called).toBe(false);
  });

  it('when provider.apiKeyEnv names an unset variable, should report that variable name', async () => {
    // given: a provider configured with a custom env var that is not set
    // when: callOpenAI runs
    // then: the error names the custom variable
    const { fetchImpl } = captureFetch(jsonResponse({}));

    const result = await callOpenAI(
      input({
        provider: { name: 'openai', model: 'm', apiKeyEnv: 'PEAKS_TEST_OPENAI_KEY' },
        fetchImpl
      })
    );

    expect(expectFailure(result).error).toBe('missing env PEAKS_TEST_OPENAI_KEY');
  });

  it('when defaults apply, should use the default endpoint and global fetch', async () => {
    // given: OPENAI_API_KEY set and a stubbed global fetch returning a text choice
    // when: callOpenAI runs without endpoint or fetchImpl
    // then: global fetch receives the default URL, bearer key and request body
    process.env['OPENAI_API_KEY'] = 'default-key';
    const stub = vi.fn(async (_url: string, _init?: RequestInit) => {
      return jsonResponse({ choices: [{ message: { content: 'from global' } }] });
    });
    vi.stubGlobal('fetch', stub);

    const result = await callOpenAI(input());

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected success');
    expect(result).toMatchObject({ modelId: 'gpt-test-model', text: 'from global' });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(stub).toHaveBeenCalledTimes(1);
    const [url, init] = stub.mock.calls[0] as [string, RequestInit | undefined];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer default-key'
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      model: 'gpt-test-model',
      max_tokens: 1024,
      temperature: 0,
      messages: [{ role: 'user', content: 'Review this diff' }]
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('when a custom endpoint and key env are set, should post to the custom endpoint with that key', async () => {
    // given: PEAKS_TEST_OPENAI_KEY set and a custom endpoint
    // when: callOpenAI runs with the custom provider config
    // then: fetch targets the custom endpoint and carries the custom bearer token
    process.env['PEAKS_TEST_OPENAI_KEY'] = 'secret-key';
    const { fetchImpl, captured } = captureFetch(
      jsonResponse({ choices: [{ message: { content: 'custom' } }] })
    );

    const result = await callOpenAI(
      input({
        provider: {
          name: 'openai',
          model: 'gpt-test-model',
          endpoint: 'https://proxy.example.test/v1/chat',
          apiKeyEnv: 'PEAKS_TEST_OPENAI_KEY'
        },
        fetchImpl
      })
    );

    expect(result.ok).toBe(true);
    expect(captured).toHaveLength(1);
    expect(captured[0]?.url).toBe('https://proxy.example.test/v1/chat');
    expect((captured[0]?.init?.headers as Record<string, string>)['authorization']).toBe(
      'Bearer secret-key'
    );
  });

  it('when the caller supplies a signal, should forward that exact signal to fetch', async () => {
    // given: OPENAI_API_KEY set, a caller AbortSignal and a successful response
    // when: callOpenAI runs with the signal
    // then: fetch received the caller's signal
    process.env['OPENAI_API_KEY'] = 'default-key';
    const controller = new AbortController();
    const { fetchImpl, captured } = captureFetch(
      jsonResponse({ choices: [{ message: { content: 'ok' } }] })
    );

    const result = await callOpenAI(input({ fetchImpl, signal: controller.signal }));

    expect(result.ok).toBe(true);
    expect(captured[0]?.init?.signal).toBe(controller.signal);
  });

  it('when the request timeout fires, should abort the internal signal and fail', async () => {
    // given: a fetch that rejects when its AbortSignal fires and fake timers
    // when: callOpenAI starts and timers advance past the 30 second timeout
    // then: the signal is aborted and the failure reports the abort message
    process.env['OPENAI_API_KEY'] = 'key';
    vi.useFakeTimers();
    try {
      let observed: AbortSignal | undefined;
      const fetchImpl = (async (_url: unknown, init?: RequestInit): Promise<Response> => {
        observed = init?.signal ?? undefined;
        return await new Promise<Response>((_resolve, reject) => {
          observed?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }) as unknown as typeof fetch;

      const pending = callOpenAI(input({ fetchImpl }));
      await vi.advanceTimersByTimeAsync(30_000);
      const result = await pending;

      expect(observed?.aborted).toBe(true);
      expect(expectFailure(result).error).toBe('openai aborted');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('(integration) response and error decoding', () => {
  it('when the response lacks a string content, should return empty text', async () => {
    // given: responses missing choices, empty choices, missing message and numeric content
    // when: callOpenAI handles each response
    // then: every response succeeds with an empty string
    process.env['OPENAI_API_KEY'] = 'key';
    const bodies = [
      {},
      { choices: [] },
      { choices: [{}] },
      { choices: [{ message: {} }] },
      { choices: [{ message: { content: 42 } }] }
    ];

    for (const body of bodies) {
      const { fetchImpl } = captureFetch(jsonResponse(body));
      const result = await callOpenAI(input({ fetchImpl }));
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('expected success');
      expect(result.text).toBe('');
    }
  });

  it('when a non-ok response carries an error message, should include status and truncate to 200', async () => {
    // given: a 429 response whose error.message is 300 characters
    // when: callOpenAI runs
    // then: the error carries the status and the first 200 characters of the message
    process.env['OPENAI_API_KEY'] = 'key';
    const { fetchImpl } = captureFetch(jsonResponse({ error: { message: 'e'.repeat(300) } }, 429));

    const result = await callOpenAI(input({ fetchImpl }));

    expect(expectFailure(result).error).toBe(`openai http 429: ${'e'.repeat(200)}`);
  });

  it('when a non-ok body is unusable, should report unknown detail', async () => {
    // given: responses with numeric message, missing error and rejecting json()
    // when: callOpenAI runs against each failing response
    // then: every error carries the status with an unknown detail body
    process.env['OPENAI_API_KEY'] = 'key';
    const nonString = captureFetch(jsonResponse({ error: { message: 123 } }, 500));
    const missing = captureFetch(jsonResponse({}, 400));
    const badJson = captureFetch({
      ok: false,
      status: 503,
      json: async () => {
        throw new Error('not json');
      }
    } as unknown as Response);

    const first = await callOpenAI(input({ fetchImpl: nonString.fetchImpl }));
    const second = await callOpenAI(input({ fetchImpl: missing.fetchImpl }));
    const third = await callOpenAI(input({ fetchImpl: badJson.fetchImpl }));

    expect(expectFailure(first).error).toBe('openai http 500: unknown');
    expect(expectFailure(second).error).toBe('openai http 400: unknown');
    expect(expectFailure(third).error).toBe('openai http 503: unknown');
  });

  it('when fetch throws an Error or a non-Error value, should prefix the message accordingly', async () => {
    // given: one fetch rejecting with an Error and one rejecting with a string
    // when: callOpenAI runs against each rejection
    // then: the Error message is preserved and the string is stringified
    process.env['OPENAI_API_KEY'] = 'key';
    const withError = captureFetch((async () => {
      throw new Error('socket closed');
    }) as unknown as () => Promise<Response>);
    const withString = captureFetch((async () => {
      throw 'boom';
    }) as unknown as () => Promise<Response>);

    const first = await callOpenAI(input({ fetchImpl: withError.fetchImpl }));
    const second = await callOpenAI(input({ fetchImpl: withString.fetchImpl }));

    expect(expectFailure(first).error).toBe('openai socket closed');
    expect(expectFailure(second).error).toBe('openai boom');
  });
});
