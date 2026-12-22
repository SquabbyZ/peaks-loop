// tests/unit/services/reviewer/anthropic-provider.test.ts
//
// Behaviour, rendering, env/fetch integration and structured-error coverage
// for the Anthropic Messages API provider: env key resolution, request shape,
// response text extraction, HTTP error body decoding, transport failures and
// signal / global-fetch fallbacks.
//
// Dimensions covered: behavior, render, integration, a11y.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { callAnthropic } from '../../../../src/services/reviewer/providers/anthropic.js';
import type {
  ProviderCallInput,
  ProviderCallResult
} from '../../../../src/services/reviewer/providers/ollama.js';

declareDimensions('tests/unit/services/reviewer/anthropic-provider.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const ENV_KEYS = ['ANTHROPIC_API_KEY', 'PEAKS_TEST_ANTHROPIC_KEY'] as const;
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
    provider: { name: 'anthropic', model: 'claude-test-model' },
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

describe('(behavior) API key resolution', () => {
  it('when the default Anthropic env var is absent, should refuse without calling fetch', async () => {
    // given: no ANTHROPIC_API_KEY and a fetch implementation that must not run
    // when: callAnthropic runs with the default env name
    // then: the failure names ANTHROPIC_API_KEY and fetch was never invoked
    let called = false;
    const fetchImpl = (async (): Promise<Response> => {
      called = true;
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const result = await callAnthropic(input({ fetchImpl }));

    expect(expectFailure(result).error).toBe('missing env ANTHROPIC_API_KEY');
    expect(called).toBe(false);
  });

  it('when provider.apiKeyEnv names an unset variable, should report that variable name', async () => {
    // given: a provider configured with a custom env var that is not set
    // when: callAnthropic runs
    // then: the error names the custom variable
    const { fetchImpl } = captureFetch(jsonResponse({}));

    const result = await callAnthropic(
      input({
        provider: { name: 'anthropic', model: 'm', apiKeyEnv: 'PEAKS_TEST_ANTHROPIC_KEY' },
        fetchImpl
      })
    );

    expect(expectFailure(result).error).toBe('missing env PEAKS_TEST_ANTHROPIC_KEY');
  });
});

describe('(integration) request and response exchange', () => {
  it('when the provider succeeds, should post headers and message and return the first text block', async () => {
    // given: a custom env key set and a response with a non-text, numeric-text and text block
    // when: callAnthropic runs with the custom env provider
    // then: the request carries the key, version header and model body, and the text block is returned
    process.env['PEAKS_TEST_ANTHROPIC_KEY'] = 'secret-key';
    const { fetchImpl, captured } = captureFetch(
      jsonResponse({
        content: [
          { type: 'tool_use', text: 'ignored' },
          { type: 'text', text: 42 },
          { type: 'text', text: 'looks good' }
        ]
      })
    );

    const result = await callAnthropic(
      input({
        provider: {
          name: 'anthropic',
          model: 'claude-test-model',
          apiKeyEnv: 'PEAKS_TEST_ANTHROPIC_KEY'
        },
        prompt: 'Review this diff',
        fetchImpl
      })
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected success');
    expect(result).toMatchObject({ modelId: 'claude-test-model', text: 'looks good' });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(captured).toHaveLength(1);
    expect(captured[0]?.url).toBe('https://api.anthropic.com/v1/messages');
    const init = captured[0]?.init;
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      'content-type': 'application/json',
      'x-api-key': 'secret-key',
      'anthropic-version': '2023-06-08'
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      model: 'claude-test-model',
      max_tokens: 1024,
      messages: [{ role: 'user', content: 'Review this diff' }]
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('when the caller supplies a signal, should forward that exact signal to fetch', async () => {
    // given: ANTHROPIC_API_KEY set, a caller AbortSignal and a successful response
    // when: callAnthropic runs with the signal
    // then: fetch received the caller's signal and the default key header
    process.env['ANTHROPIC_API_KEY'] = 'default-key';
    const controller = new AbortController();
    const { fetchImpl, captured } = captureFetch(
      jsonResponse({ content: [{ type: 'text', text: 'ok' }] })
    );

    const result = await callAnthropic(input({ fetchImpl, signal: controller.signal }));

    expect(result.ok).toBe(true);
    expect(captured[0]?.init?.signal).toBe(controller.signal);
    expect((captured[0]?.init?.headers as Record<string, string>)['x-api-key']).toBe('default-key');
  });

  it('when no fetchImpl is supplied, should fall back to globalThis.fetch', async () => {
    // given: ANTHROPIC_API_KEY set and a mocked global fetch returning text
    // when: callAnthropic runs without fetchImpl
    // then: global fetch was used once and its text returned
    process.env['ANTHROPIC_API_KEY'] = 'global-key';
    const stub = vi.fn(async () =>
      jsonResponse({ content: [{ type: 'text', text: 'from global' }] })
    );
    vi.stubGlobal('fetch', stub);

    const result = await callAnthropic(input());

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected success');
    expect(result.text).toBe('from global');
    expect(stub).toHaveBeenCalledTimes(1);
  });

  it('when the request timeout fires, should abort the internal signal and fail', async () => {
    // given: a fetch that rejects when its AbortSignal fires and fake timers
    // when: callAnthropic starts and timers advance past the 30 second timeout
    // then: the signal is aborted and the failure reports the abort message
    process.env['ANTHROPIC_API_KEY'] = 'key';
    vi.useFakeTimers();
    try {
      let observed: AbortSignal | undefined;
      const fetchImpl = (async (_url: unknown, init?: RequestInit): Promise<Response> => {
        observed = init?.signal ?? undefined;
        return await new Promise<Response>((_resolve, reject) => {
          observed?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }) as unknown as typeof fetch;

      const pending = callAnthropic(input({ fetchImpl }));
      await vi.advanceTimersByTimeAsync(30_000);
      const result = await pending;

      expect(observed?.aborted).toBe(true);
      expect(expectFailure(result).error).toBe('anthropic aborted');
    } finally {
      vi.useRealTimers();
    }
  });

  it('when the response has no usable text block, should return empty text', async () => {
    // given: responses missing content, with numeric text and with a null content list
    // when: callAnthropic handles each response
    // then: every response succeeds with an empty string
    process.env['ANTHROPIC_API_KEY'] = 'key';
    const bodies = [{}, { content: [{ type: 'text', text: 7 }] }, { content: null }];

    for (const body of bodies) {
      const { fetchImpl } = captureFetch(jsonResponse(body));
      const result = await callAnthropic(input({ fetchImpl }));
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('expected success');
      expect(result.text).toBe('');
    }
  });
});

describe('(a11y) error reporting', () => {
  it('when the HTTP response is not ok with a message, should include status and truncate to 200', async () => {
    // given: a 429 response whose error.message is 300 characters
    // when: callAnthropic runs
    // then: the error carries the status and the first 200 characters of the message
    process.env['ANTHROPIC_API_KEY'] = 'key';
    const { fetchImpl } = captureFetch(jsonResponse({ error: { message: 'e'.repeat(300) } }, 429));

    const result = await callAnthropic(input({ fetchImpl }));

    expect(expectFailure(result).error).toBe(`anthropic http 429: ${'e'.repeat(200)}`);
  });

  it('when a non-ok body has no string message or is not JSON, should report unknown', async () => {
    // given: a body with a numeric message and a response whose json() rejects
    // when: callAnthropic runs against each failing response
    // then: both surface the status with an unknown detail body
    process.env['ANTHROPIC_API_KEY'] = 'key';
    const nonString = captureFetch(jsonResponse({ error: { message: 123 } }, 500));
    const badJsonResponse = {
      ok: false,
      status: 500,
      json: async () => {
        throw new Error('not json');
      }
    } as unknown as Response;
    const badJson = captureFetch(badJsonResponse);

    const first = await callAnthropic(input({ fetchImpl: nonString.fetchImpl }));
    const second = await callAnthropic(input({ fetchImpl: badJson.fetchImpl }));

    expect(expectFailure(first).error).toBe('anthropic http 500: unknown');
    expect(expectFailure(second).error).toBe('anthropic http 500: unknown');
  });

  it('when fetch throws an Error or a non-Error value, should prefix the message accordingly', async () => {
    // given: one fetch implementation rejecting with an Error and one rejecting with a string
    // when: callAnthropic runs against each rejection
    // then: the Error message is preserved and the string is stringified
    process.env['ANTHROPIC_API_KEY'] = 'key';
    const withError = captureFetch((async () => {
      throw new Error('socket closed');
    }) as unknown as () => Promise<Response>);
    const withString = captureFetch((async () => {
      throw 'boom';
    }) as unknown as () => Promise<Response>);

    const first = await callAnthropic(input({ fetchImpl: withError.fetchImpl }));
    const second = await callAnthropic(input({ fetchImpl: withString.fetchImpl }));

    expect(expectFailure(first).error).toBe('anthropic socket closed');
    expect(expectFailure(second).error).toBe('anthropic boom');
  });
});
