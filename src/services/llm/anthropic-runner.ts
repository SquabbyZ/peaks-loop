/**
 * The first real `LlmRunner` in peaks-loop: it binds a caller to the
 * Anthropic Messages API shape at `<ANTHROPIC_BASE_URL>/v1/messages`,
 * which is the same endpoint the running session is already using.
 *
 * Why this exists: `peaks audit goal` is the entry gate for every
 * peaks-* workflow, and until this file landed the CLI could only answer
 * with a fixed `scaffold-only` envelope — a gate that gated nothing.
 *
 * No SDK and no new runtime dependency: Node 18+ global `fetch` covers it.
 * Every transport concern (auth scheme, timeout, text extraction) lives
 * here so the CLI layer never speaks HTTP itself, and so tests can inject
 * a fake transport instead of reaching the network.
 */

import { getErrorMessage } from 'peaks-loop-shared/result';
import { estimateTokens } from '../memory/llm-reranker-core.js';
import type { LlmRunner } from '../audit/audit-goal-service.js';
import {
  LlmBindingError,
  LlmRequestError,
  type AnthropicConfig,
  type FetchLike,
  type LlmHttpResponse
} from './anthropic-runner-types.js';

export {
  LlmBindingError,
  LlmRequestError,
  type AnthropicAuthScheme,
  type AnthropicConfig,
  type FetchLike,
  type LlmFetchInit,
  type LlmHttpResponse
} from './anthropic-runner-types.js';

/** Public Anthropic endpoint. `ANTHROPIC_BASE_URL` overrides it (gateways, local proxies). */
const DEFAULT_BASE_URL = 'https://api.anthropic.com';

/** One call is bounded: an unbounded gate is a hung gate. */
const DEFAULT_TIMEOUT_MS = 120_000;

/** Enough of an error body to name the cause without dumping a payload into a message. */
const MAX_BODY_SNIPPET = 200;

/**
 * Wrapped rather than aliased: `fetch` takes a wider `RequestInit`, which
 * does not satisfy `LlmFetchInit` under `strictFunctionTypes`.
 */
const defaultFetch: FetchLike = (url, init) => fetch(url, init);

/** A blank value is as unusable as an absent one. */
function readEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

/**
 * Resolve the session's LLM from the environment.
 *
 * Precedence:
 *   - credential: `ANTHROPIC_AUTH_TOKEN` first (it is what a Claude-Code
 *     session exports for a gateway), else `ANTHROPIC_API_KEY`.
 *   - auth header: `Authorization: Bearer` for `ANTHROPIC_AUTH_TOKEN`,
 *     `x-api-key` for `ANTHROPIC_API_KEY` — each matches its own convention.
 *   - model: `ANTHROPIC_MODEL`, else `CLAUDE_CODE_SUBAGENT_MODEL`.
 *   - base URL: `ANTHROPIC_BASE_URL`, else the public Anthropic endpoint.
 *     Expected WITHOUT a trailing `/v1` — this function appends `/v1/messages`.
 *
 * Throws `LlmBindingError` rather than defaulting: a gate that quietly
 * falls back is the bug this file was written to remove.
 */
export function resolveAnthropicConfig(env: NodeJS.ProcessEnv = process.env): AnthropicConfig {
  const authToken = readEnv(env, 'ANTHROPIC_AUTH_TOKEN');
  const apiKey = readEnv(env, 'ANTHROPIC_API_KEY');
  const credential = authToken ?? apiKey;
  if (!credential) {
    throw new LlmBindingError(
      'LLM_CREDENTIAL_MISSING',
      'No LLM credential in the environment: set ANTHROPIC_AUTH_TOKEN (or ANTHROPIC_API_KEY) so the audit gate can reach the LLM this session already uses.',
      ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY']
    );
  }

  const model = readEnv(env, 'ANTHROPIC_MODEL') ?? readEnv(env, 'CLAUDE_CODE_SUBAGENT_MODEL');
  if (!model) {
    throw new LlmBindingError(
      'LLM_MODEL_MISSING',
      'No LLM model in the environment: set ANTHROPIC_MODEL (or CLAUDE_CODE_SUBAGENT_MODEL) so the audit gate knows which model to bind to.',
      ['ANTHROPIC_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL']
    );
  }

  return {
    baseUrl: (readEnv(env, 'ANTHROPIC_BASE_URL') ?? DEFAULT_BASE_URL).replace(/\/+$/, ''),
    authToken: credential,
    authScheme: authToken ? 'bearer' : 'x-api-key',
    model
  };
}

export interface AnthropicRunnerOptions {
  /** Injected transport. Tests pass a fake so no test performs a network call. */
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
}

type AnthropicContentBlock = { readonly type?: string; readonly text?: string };

interface AnthropicMessagePayload {
  readonly content?: readonly AnthropicContentBlock[];
  readonly usage?: { readonly input_tokens?: number; readonly output_tokens?: number };
}

function isTextBlock(block: AnthropicContentBlock): block is { type: 'text'; text: string } {
  return block.type === 'text' && typeof block.text === 'string';
}

/** `fetch` rejects on abort with a DOMException whose `name` says why. */
function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
}

/**
 * The two token counts this call reports, and where they came from.
 *
 * `?? 0` used to stand in for an omitted `usage`, which made "the provider
 * reported zero" and "nobody measured" the same number on the wire. When the
 * reply does not carry BOTH counts, the runner falls back to the estimator the
 * repo already has (`llm-reranker-core.ts` `estimateTokens`, 1 token ≈ 4 bytes)
 * over the request body and the returned text, and says so with
 * `source: 'estimated'` rather than leaving the two states indistinguishable.
 */
function tokenCounts(
  usage: AnthropicMessagePayload['usage'],
  requestBody: string,
  text: string
): { input: number; output: number; source: 'provider' | 'estimated' } {
  const input = usage?.input_tokens;
  const output = usage?.output_tokens;
  if (typeof input !== 'number' || typeof output !== 'number') {
    return {
      input: estimateTokens(requestBody),
      output: estimateTokens(text),
      source: 'estimated'
    };
  }
  return { input, output, source: 'provider' };
}

type LlmCallResult = Awaited<ReturnType<LlmRunner['call']>>;

async function sendAnthropicRequest(
  fetchImpl: FetchLike,
  url: string,
  config: AnthropicConfig,
  payload: { body: string; timeoutMs: number }
): Promise<LlmHttpResponse> {
  const { body, timeoutMs } = payload;
  try {
    return await fetchImpl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'anthropic-version': '2023-06-01',
        ...(config.authScheme === 'bearer'
          ? { authorization: `Bearer ${config.authToken}` }
          : { 'x-api-key': config.authToken })
      },
      body,
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    if (isAbort(error)) {
      throw new LlmRequestError(`LLM request to ${url} timed out after ${timeoutMs}ms`);
    }
    throw new LlmRequestError(`LLM request to ${url} failed: ${getErrorMessage(error)}`);
  }
}

async function parseAnthropicPayload(
  response: LlmHttpResponse,
  url: string
): Promise<AnthropicMessagePayload> {
  if (!response.ok) {
    throw new LlmRequestError(
      `LLM request to ${url} failed: HTTP ${response.status}${await bodySnippet(response)}`
    );
  }
  try {
    return (await response.json()) as AnthropicMessagePayload;
  } catch (error) {
    throw new LlmRequestError(
      `LLM reply from ${url} was not valid JSON: ${getErrorMessage(error)}`
    );
  }
}

interface AnthropicCallInput {
  readonly config: AnthropicConfig;
  readonly url: string;
  readonly fetchImpl: FetchLike;
  readonly timeoutMs: number;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly maxTokens: number;
}

async function callAnthropic(input: AnthropicCallInput): Promise<LlmCallResult> {
  const { config, url, fetchImpl, timeoutMs, systemPrompt, userPrompt, maxTokens } = input;
  const body = JSON.stringify({
    model: config.model,
    max_tokens: maxTokens,
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }]
  });
  const response = await sendAnthropicRequest(fetchImpl, url, config, { body, timeoutMs });
  const payload = await parseAnthropicPayload(response, url);

  const blocks = Array.isArray(payload.content) ? payload.content : [];
  const output = blocks
    .filter(isTextBlock)
    .map((block) => block.text)
    .join('');
  if (!output) {
    throw new LlmRequestError(`LLM reply from ${url} carried no text block`);
  }

  return { output, tokens: tokenCounts(payload.usage, body, output) };
}

export function createAnthropicRunner(
  config: AnthropicConfig,
  options: AnthropicRunnerOptions = {}
): LlmRunner {
  const fetchImpl = options.fetchImpl ?? defaultFetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = `${config.baseUrl}/v1/messages`;

  return {
    async call(systemPrompt: string, userPrompt: string, opts: { maxTokens: number }) {
      return callAnthropic({
        config,
        url,
        fetchImpl,
        timeoutMs,
        systemPrompt,
        userPrompt,
        maxTokens: opts.maxTokens
      });
    }
  };
}

async function bodySnippet(response: LlmHttpResponse): Promise<string> {
  try {
    const text = (await response.text()).trim();
    return text ? `: ${text.slice(0, MAX_BODY_SNIPPET)}` : '';
  } catch {
    return '';
  }
}
