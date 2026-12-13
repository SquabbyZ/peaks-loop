/**
 * Sampling for the AI evaluation check: resolve the target URL and headers from
 * environment-variable names, take N HTTP samples through the project's own
 * endpoint, bound the response size, and redact secrets before anything is
 * stored. A transport failure is not-run; an HTTP response is a sample.
 */

/* eslint-disable no-magic-numbers -- byte and secret-length bounds are protocol constants */

import { QualityInputError } from './quality-types.js';
import type {
  AiEvalFetcher,
  AiEvalHeader,
  AiEvalRawSample,
  AiEvalTarget
} from './quality-ai-eval-types.js';

export const AI_EVAL_RESPONSE_MAX_BYTES = 8192;
const TEXT_DECODER = new TextDecoder();

type SecretPattern = { readonly pattern: RegExp; readonly replacement: string };

const SECRET_PATTERNS: readonly SecretPattern[] = [
  { pattern: /\bsk-[A-Za-z0-9_-]{8,}/g, replacement: 'sk-***' },
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, replacement: 'Bearer ***' },
  {
    pattern:
      /("?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password|authorization)"?\s*[:=]\s*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s,;}]+)/gi,
    replacement: '$1"***"'
  }
];

/** Replace every configured secret first (any length), then the common secret shapes. */
export function redactText(text: string, secrets: readonly string[]): string {
  let redacted = text;
  for (const secret of secrets) {
    if (secret.length === 0) continue;
    redacted = redacted.split(secret).join('***');
  }
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, replacement);
  }
  return redacted;
}

/** Bound an evidence body by UTF-8 bytes after redaction, so the record cap still holds. */
export function boundEvidence(body: string, max: number): string {
  if (Buffer.byteLength(body, 'utf8') <= max) return body;
  let bounded = '';
  let used = 0;
  for (const char of body) {
    const bytes = Buffer.byteLength(char, 'utf8');
    if (used + bytes > max) break;
    bounded += char;
    used += bytes;
  }
  return bounded;
}

/** The URL without credentials, search or hash, so a record never carries a key. */
export function redactedUrlOf(url: string): string {
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
}

/** Resolve the base URL from an env-var name; refuse anything that is not http(s). */
export function resolveTargetUrl(urlEnv: string, label: string): string {
  const raw = process.env[urlEnv];
  if (raw === undefined || raw.trim().length === 0) {
    throw new QualityInputError(
      'QUALITY_AI_EVAL_ENV_MISSING',
      `${label}: environment variable ${urlEnv} is not set`
    );
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new QualityInputError(
      'QUALITY_AI_EVAL_URL_UNSAFE',
      `${label}: ${urlEnv} must resolve to an http(s) URL`
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new QualityInputError(
      'QUALITY_AI_EVAL_URL_UNSAFE',
      `${label}: ${urlEnv} must resolve to an http(s) URL`
    );
  }
  url.username = '';
  url.password = '';
  return url.toString();
}

/** Resolve each header, returning only the env-derived values that must be redacted. */
function resolveHeaders(
  headers: readonly AiEvalHeader[],
  label: string
): { headers: Record<string, string>; secrets: string[] } {
  const resolved: Record<string, string> = {};
  const secrets: string[] = [];
  for (const header of headers) {
    if (header.value !== null) {
      resolved[header.name] = header.value;
      continue;
    }
    const env = header.env ?? '';
    const value = process.env[env];
    if (value === undefined || value.length === 0) {
      throw new QualityInputError(
        'QUALITY_AI_EVAL_ENV_MISSING',
        `${label}: environment variable ${env} for header ${header.name} is not set`
      );
    }
    resolved[header.name] = value;
    secrets.push(value);
  }
  return { headers: resolved, secrets };
}

function decode(chunks: readonly Uint8Array[]): string {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return TEXT_DECODER.decode(joined);
}

type ReadStep = { readonly done: boolean; readonly value?: Uint8Array };

/** Read at most `max` bytes; a larger body is reported, never silently truncated. */
async function readBounded(
  response: Response,
  max: number
): Promise<{ text: string; tooLarge: boolean }> {
  const reader = response.body?.getReader();
  if (reader === undefined) return { text: '', tooLarge: false };
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const step = (await reader.read()) as ReadStep;
    if (step.done) break;
    const value = step.value;
    if (value === undefined) continue;
    if (total + value.byteLength > max) {
      chunks.push(value.subarray(0, max - total));
      await reader.cancel();
      return { text: decode(chunks), tooLarge: true };
    }
    chunks.push(value);
    total += value.byteLength;
  }
  return { text: decode(chunks), tooLarge: false };
}

export const defaultAiEvalFetcher: AiEvalFetcher = async (input) => {
  const init: RequestInit = {
    method: input.method,
    headers: input.headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(input.timeoutMs)
  };
  if (input.body !== null) init.body = input.body;
  const response = await fetch(input.url, init);
  const bounded = await readBounded(response, AI_EVAL_RESPONSE_MAX_BYTES);
  return { status: response.status, text: bounded.text, tooLarge: bounded.tooLarge };
};

function failureOf(error: unknown, label: string): { code: string; message: string } {
  const name = (error as { readonly name?: string } | null)?.name ?? '';
  const detail = error instanceof Error ? error.message : String(error);
  if (name === 'TimeoutError' || name === 'AbortError') {
    return {
      code: 'QUALITY_AI_EVAL_TIMEOUT',
      message: `${label}: a sample timed out`
    };
  }
  return {
    code: 'QUALITY_AI_EVAL_UNREACHABLE',
    message: `${label}: a sample could not reach the endpoint (${detail})`
  };
}

async function takeOne(input: {
  readonly target: AiEvalTarget;
  readonly index: number;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly fetcher: AiEvalFetcher;
}): Promise<
  | { readonly ok: true; readonly sample: AiEvalRawSample }
  | { readonly ok: false; readonly code: string; readonly message: string }
> {
  const started = performance.now();
  let response: Awaited<ReturnType<AiEvalFetcher>>;
  try {
    response = await input.fetcher({
      url: input.url,
      method: input.target.request.method,
      headers: input.headers,
      body: input.target.request.body,
      timeoutMs: input.target.timeoutMs
    });
  } catch (error) {
    return { ok: false, ...failureOf(error, input.target.name) };
  }
  const latencyMs = Math.round(performance.now() - started);
  if (response.tooLarge) {
    return {
      ok: false,
      code: 'QUALITY_AI_EVAL_BODY_TOO_LARGE',
      message: `${input.target.name}: a response exceeded ${AI_EVAL_RESPONSE_MAX_BYTES} bytes and cannot be scored`
    };
  }
  return {
    ok: true,
    sample: {
      index: input.index,
      status: response.status,
      latencyMs,
      body: response.text
    }
  };
}

export type AiEvalSampling =
  | {
      readonly ok: true;
      readonly redactedUrl: string;
      readonly secrets: readonly string[];
      readonly samples: readonly AiEvalRawSample[];
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** Take `target.samples` samples; the first transport failure stops the target. */
export async function sampleTarget(input: {
  readonly target: AiEvalTarget;
  readonly fetcher: AiEvalFetcher;
}): Promise<AiEvalSampling> {
  let url: string;
  let resolved: { headers: Record<string, string>; secrets: string[] };
  try {
    url = resolveTargetUrl(input.target.request.urlEnv, input.target.name);
    resolved = resolveHeaders(input.target.request.headers, input.target.name);
  } catch (error) {
    if (!(error instanceof QualityInputError)) throw error;
    return { ok: false, code: error.code, message: error.message };
  }
  const samples: AiEvalRawSample[] = [];
  for (let index = 0; index < input.target.samples; index += 1) {
    const taken = await takeOne({
      target: input.target,
      index,
      url,
      headers: resolved.headers,
      fetcher: input.fetcher
    });
    if (!taken.ok) return { ok: false, code: taken.code, message: taken.message };
    samples.push(taken.sample);
  }
  return { ok: true, redactedUrl: redactedUrlOf(url), secrets: resolved.secrets, samples };
}
