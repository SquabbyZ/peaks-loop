/**
 * The transport contract for the Anthropic Messages client: the narrow
 * `Response` shape tests inject, the request init, the resolved config, and
 * the two error classes. Split out so the network client stays focused.
 */

/**
 * The subset of `Response` this client touches. Declared narrowly so tests
 * can inject a plain object and stay off the network.
 */
export interface LlmHttpResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export interface LlmFetchInit {
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly signal: AbortSignal;
}

export type FetchLike = (url: string, init: LlmFetchInit) => Promise<LlmHttpResponse>;

/** Which header carries the credential. */
export type AnthropicAuthScheme = 'bearer' | 'x-api-key';

export interface AnthropicConfig {
  readonly baseUrl: string;
  readonly authToken: string;
  readonly authScheme: AnthropicAuthScheme;
  readonly model: string;
}

/**
 * Thrown when the environment cannot name a usable LLM. `code` distinguishes
 * an absent credential from an absent model so the CLI can name the env var
 * to set instead of degrading into a scaffold.
 */
export class LlmBindingError extends Error {
  readonly code: 'LLM_CREDENTIAL_MISSING' | 'LLM_MODEL_MISSING';

  /**
   * The environment variables that were absent, verbatim.
   *
   * `message` also names them, but `fail()` runs every envelope message
   * through `redactSensitiveErrorMessage`, whose catch-all pattern matches
   * the words `token` / `api_key` and would strip them out of this very
   * message. Callers must surface `missingEnv` on a channel the redactor
   * does not touch (envelope `data` / `nextActions`) so the operator is told
   * exactly what to set.
   */
  readonly missingEnv: readonly string[];

  constructor(
    code: 'LLM_CREDENTIAL_MISSING' | 'LLM_MODEL_MISSING',
    message: string,
    missingEnv: readonly string[]
  ) {
    super(message);
    this.name = 'LlmBindingError';
    this.code = code;
    this.missingEnv = missingEnv;
  }
}

/** Thrown when a bound LLM could not be reached, answered non-2xx, or answered without text. */
export class LlmRequestError extends Error {
  readonly code = 'LLM_REQUEST_FAILED' as const;

  constructor(message: string) {
    super(message);
    this.name = 'LlmRequestError';
  }
}
