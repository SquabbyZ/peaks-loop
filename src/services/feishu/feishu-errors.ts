/**
 * Structured results and error mapping shared by every Feishu command.
 *
 * A lark-cli failure is translated into a named code plus a next action. The
 * adapter never fabricates a result when the external CLI is absent,
 * unauthenticated, or denied access.
 */
import { redactSensitiveErrorMessage } from 'peaks-loop-shared/result';

import type { LarkCliResolution } from './lark-cli-resolution.js';
import type { RunLarkCliResult } from './lark-cli-run.js';

export type FeishuFailure = {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  readonly nextActions: readonly string[];
  readonly data: Record<string, unknown>;
};

export type FeishuResult<T> =
  { readonly ok: true; readonly data: T; readonly warnings: readonly string[] } | FeishuFailure;

export function failure(
  code: string,
  message: string,
  nextActions: readonly string[],
  data: Record<string, unknown> = {}
): FeishuFailure {
  return { ok: false, code, message, nextActions, data };
}

export function success<T>(
  data: T,
  warnings: readonly string[] = []
): Extract<FeishuResult<T>, { ok: true }> {
  return { ok: true, data, warnings };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type JsonParseResult =
  { readonly ok: true; readonly value: Record<string, unknown> } | { readonly ok: false };

/** Parse a JSON object without ever returning null from a catch block. */
export function parseJsonRecord(text: string): JsonParseResult {
  const trimmed = text.trim();
  if (trimmed.length === 0) return { ok: false };
  try {
    const value: unknown = JSON.parse(trimmed);
    return isRecord(value) ? { ok: true, value } : { ok: false };
  } catch {
    return { ok: false };
  }
}

/** Read the shortcut envelope from stdout, else the last JSON line on stderr. */
export function parseLarkPayload(stdout: string, stderr: string): JsonParseResult {
  const fromStdout = parseJsonRecord(stdout);
  if (fromStdout.ok) return fromStdout;
  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const parsed = parseJsonRecord(lines[index] ?? '');
    if (parsed.ok) return parsed;
  }
  return { ok: false };
}

type LarkProblem = {
  readonly type: string;
  readonly subtype: string;
  readonly message: string;
  readonly hint: string;
};

function textField(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  return typeof value === 'string' ? value : '';
}

/** The nested error object of a lark-cli failure envelope, when present. */
function larkProblemOf(payload: Record<string, unknown>): LarkProblem {
  const error = isRecord(payload.error) ? payload.error : payload;
  return {
    type: textField(error, 'type'),
    subtype: textField(error, 'subtype'),
    message: textField(error, 'message'),
    hint: textField(error, 'hint')
  };
}

const INSTALL_NEXT_ACTION =
  'Ask the user before installing, then run `npx @larksuite/cli@latest install`.';

export function cliResolutionFailure(
  resolution: Extract<LarkCliResolution, { ok: false }>
): FeishuFailure {
  if (resolution.reason === 'not-executable') {
    const shim = resolution.shimPath ?? 'a command shim';
    return failure(
      'FEISHU_CLI_NOT_EXECUTABLE',
      `Found ${shim}, but it is a command shim that cannot be started without a shell.`,
      [
        'Install the real binary with the official wizard; this adapter will never route through cmd /c.',
        INSTALL_NEXT_ACTION
      ],
      { shimPath: resolution.shimPath ?? null }
    );
  }
  return failure(
    'FEISHU_CLI_NOT_INSTALLED',
    'lark-cli is not installed or is not on PATH.',
    [INSTALL_NEXT_ACTION],
    {}
  );
}

export type LarkRunFailureInput = RunLarkCliResult & { readonly executablePath: string };

function lowerJoined(input: LarkRunFailureInput, problem: LarkProblem): string {
  return [problem.type, problem.subtype, problem.message, problem.hint, input.stderr, input.stdout]
    .join(' ')
    .toLowerCase();
}

function looksNotConfigured(text: string): boolean {
  return /not configured|no app configured|config init|app secret|appid/.test(text);
}

function looksMissingScope(text: string): boolean {
  return /missing_scope|missing scopes|insufficient scope|scope[^.]*missing/.test(text);
}

function looksPermissionDenied(text: string): boolean {
  return /permission|forbidden|access denied|access_denied|no access|not authorized to/.test(text);
}

function looksUnauthenticated(text: string): boolean {
  return /not logged|no usable identity|auth login|unauthor|invalid token|token expired|missing token|no identity/.test(
    text
  );
}

function spawnFailure(input: LarkRunFailureInput): FeishuFailure | undefined {
  const code = input.spawnErrorCode;
  if (code === null) return undefined;
  const data = { executablePath: input.executablePath, spawnErrorCode: code };
  if (code === 'ENOENT') {
    return failure(
      'FEISHU_CLI_NOT_INSTALLED',
      'lark-cli could not be found at the resolved path.',
      [INSTALL_NEXT_ACTION],
      data
    );
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return failure(
      'FEISHU_CLI_NOT_EXECUTABLE',
      `lark-cli is not executable (${code}).`,
      ['Check the resolved binary’s execute permissions, then retry.'],
      data
    );
  }
  if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    return failure(
      'FEISHU_CLI_OUTPUT_TOO_LARGE',
      'lark-cli produced more output than the adapter allows (16 MiB).',
      ['Narrow the request so lark-cli returns less output, then retry.'],
      data
    );
  }
  return failure(
    'FEISHU_CLI_EXEC_FAILED',
    `lark-cli could not be started (${code}).`,
    ['Inspect the lark-cli process error, then retry.'],
    data
  );
}

function timeoutFailure(input: LarkRunFailureInput): FeishuFailure | undefined {
  if (!input.timedOut) return undefined;
  return failure(
    'FEISHU_CLI_TIMEOUT',
    'lark-cli did not complete in time.',
    [
      'Retry the command; if it keeps timing out, check that the user approved the authorization link.'
    ],
    { executablePath: input.executablePath }
  );
}

function namedFailure(
  text: string,
  detail: string,
  input: LarkRunFailureInput
): FeishuFailure | undefined {
  const data = { executablePath: input.executablePath };
  if (looksNotConfigured(text)) {
    return failure(
      'FEISHU_NOT_CONFIGURED',
      detail.length > 0 ? detail : 'lark-cli has no app configured.',
      ['Complete the one-time official lark-cli setup; this adapter never writes config.'],
      data
    );
  }
  if (looksMissingScope(text)) {
    return failure(
      'FEISHU_NOT_AUTHENTICATED',
      detail.length > 0 ? detail : 'lark-cli is missing a required permission scope.',
      [
        'Run `peaks feishu connect --scope <missing scopes>`, have the user approve the link, then retry.'
      ],
      data
    );
  }
  if (looksPermissionDenied(text)) {
    return failure(
      'FEISHU_PERMISSION_DENIED',
      detail.length > 0 ? detail : 'lark-cli reported a permission error.',
      [
        'Confirm the user can open this resource in Feishu, or re-run `peaks feishu connect` to grant the needed scope.'
      ],
      data
    );
  }
  if (looksUnauthenticated(text)) {
    return failure(
      'FEISHU_NOT_AUTHENTICATED',
      detail.length > 0 ? detail : 'lark-cli is not authenticated.',
      ['Run `peaks feishu connect`, have the user approve the link, then retry.'],
      data
    );
  }
  return undefined;
}

// eslint-disable-next-line no-magic-numbers -- a 500-character error budget
const MAX_DETAIL_LENGTH = 500;

/** Credential-shaped material that must never reach an envelope or a log. */
const CREDENTIAL_DETAIL_PATTERNS: readonly RegExp[] = [
  /\b(?:access[_-]?token|refresh[_-]?token|device[_-]?code|id[_-]?token|token|secret|password|api[_-]?key)\s*[:=]\s*[^\s,;&"']+/gi,
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /\b(?:proxy-)?authorization\s*[:=]\s*[^\s,;]+/gi,
  /\b(?:set-)?cookie\s*[:=]\s*[^\n]+/gi,
  /\bcode\s*=\s*[^\s,;&"']+/gi
];

/** Remove credential-shaped material from a lark-cli detail string. */
export function redactCredentialDetail(text: string): string {
  const scrubbed = CREDENTIAL_DETAIL_PATTERNS.reduce(
    (out, pattern) => out.replace(pattern, '[redacted]'),
    text
  );
  return redactSensitiveErrorMessage(scrubbed);
}

/** Map a lark-cli process failure to a named code and an actionable next step. */
export function mapLarkFailure(input: LarkRunFailureInput): FeishuFailure {
  const spawn = spawnFailure(input);
  if (spawn !== undefined) return spawn;
  const timeout = timeoutFailure(input);
  if (timeout !== undefined) return timeout;

  const parsed = parseLarkPayload(input.stdout, input.stderr);
  const problem = parsed.ok ? larkProblemOf(parsed.value) : larkProblemOf({});
  const detail = redactCredentialDetail(problem.message || problem.hint);
  const named = namedFailure(lowerJoined(input, problem), detail, input);
  if (named !== undefined) return named;

  const fallback = redactCredentialDetail(
    problem.message ||
      problem.hint ||
      input.stderr.trim() ||
      input.stdout.trim() ||
      `exit code ${String(input.exitCode)}`
  );
  return failure('FEISHU_CLI_ERROR', fallback.slice(0, MAX_DETAIL_LENGTH), [
    'Inspect the lark-cli message; peaks-loop does not fabricate a result.'
  ]);
}
