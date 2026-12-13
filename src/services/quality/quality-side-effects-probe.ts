/**
 * The side-effect probe seam: the read-only refusal and the two runners.
 *
 * A command is refused BEFORE the process runner is called unless its binary is
 * one of the known read-only clients and its arguments match that client's
 * read-only grammar (`quality-side-effects-grammar.ts`). A shell, interpreter,
 * wrapper, indirection flag or write form is a visible failure. An HTTP method
 * other than GET/HEAD is refused before any request, at config parse and again
 * at run time. A command runs as a declared argument array through the shared
 * process runner (no shell, bounded timeout, project cwd). A probe that cannot
 * be measured is not-run, never a pass.
 */

import { resolve } from 'node:path';

import { defaultAiEvalFetcher } from './quality-ai-eval-samples.js';
import { kcatRefusal, redisRefusal } from './quality-side-effects-broker-grammar.js';
import {
  ALLOWED_BINARIES,
  REFUSED_BINARIES,
  binaryOf,
  mysqlRefusal,
  psqlRefusal
} from './quality-side-effects-grammar.js';
import { boundOutput } from './quality-side-effects-redact.js';
import { defaultRunner } from './quality-tool-run.js';
import type { ToolProcessRunner } from './quality-tool-types.js';
import type {
  SideEffectCommandProbe,
  SideEffectFetcher,
  SideEffectHttpProbe,
  SideEffectProbe
} from './quality-side-effects-types.js';

const SNIPPET_MAX = 200;

/**
 * Why a probe may not run at all, or null. A command is admitted only for an
 * allow-listed client and a read-only grammar; an http probe is GET/HEAD only,
 * checked here again so a forged object is still refused at run time.
 */
export function refusalOf(probe: SideEffectProbe): string | null {
  if (probe.kind === 'http') {
    const method: string = probe.method;
    return method === 'GET' || method === 'HEAD'
      ? null
      : `${probe.name}: HTTP ${method} is not read-only; only GET and HEAD are allowed`;
  }
  const binary = binaryOf(probe.command[0] ?? '');
  if (REFUSED_BINARIES.includes(binary)) {
    return `${probe.name}: ${binary} is a shell, interpreter or wrapper; declare a known read-only client instead`;
  }
  if (!ALLOWED_BINARIES.includes(binary)) {
    return `${probe.name}: ${binary} is not a supported read-only client (${ALLOWED_BINARIES.join(', ')})`;
  }
  const args = probe.command.slice(1);
  if (binary === 'psql') return psqlRefusal(probe.name, args);
  if (binary === 'mysql') return mysqlRefusal(probe.name, args);
  if (binary === 'redis-cli') return redisRefusal(probe.name, args);
  return kcatRefusal(probe.name, args);
}

function snippetOf(text: string): string {
  return boundOutput(text).replace(/\s+/g, ' ').trim().slice(0, SNIPPET_MAX);
}

export type SideEffectHttpObservation =
  | {
      readonly ok: true;
      readonly status: number;
      readonly body: string;
      readonly tooLarge: boolean;
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

function resolveUrl(
  probe: SideEffectHttpProbe
):
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly code: string; readonly message: string } {
  const raw = process.env[probe.urlEnv];
  if (raw === undefined || raw.trim().length === 0) {
    return {
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_ENV_MISSING',
      message: `${probe.name}: environment variable ${probe.urlEnv} is not set`
    };
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return {
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_URL_UNSAFE',
      message: `${probe.name}: ${probe.urlEnv} must resolve to an http(s) URL`
    };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return {
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_URL_UNSAFE',
      message: `${probe.name}: ${probe.urlEnv} must resolve to an http(s) URL`
    };
  }
  // A credential in the URL is never sent and can never reach a message.
  url.username = '';
  url.password = '';
  return { ok: true, url: url.toString() };
}

function fetchFailure(error: unknown, probe: SideEffectHttpProbe): SideEffectHttpObservation {
  const name = (error as { readonly name?: string } | null)?.name ?? '';
  const detail = error instanceof Error ? error.message : String(error);
  return {
    ok: false,
    code:
      name === 'TimeoutError' || name === 'AbortError'
        ? 'QUALITY_SIDE_EFFECT_TIMEOUT'
        : 'QUALITY_SIDE_EFFECT_UNREACHABLE',
    message: `${probe.name}: ${snippetOf(detail) || 'the endpoint could not be reached'}`
  };
}

/** Take one read-only HTTP observation; a transport failure is not-run. */
export async function runHttpProbe(input: {
  readonly probe: SideEffectHttpProbe;
  readonly fetcher?: SideEffectFetcher;
}): Promise<SideEffectHttpObservation> {
  const resolved = resolveUrl(input.probe);
  if (!resolved.ok) return resolved;
  const fetcher = input.fetcher ?? defaultAiEvalFetcher;
  try {
    const response = await fetcher({
      url: resolved.url,
      method: input.probe.method,
      headers: {},
      body: null,
      timeoutMs: input.probe.timeoutMs
    });
    return { ok: true, status: response.status, body: response.text, tooLarge: response.tooLarge };
  } catch (error) {
    return fetchFailure(error, input.probe);
  }
}

export type SideEffectCommandObservation =
  | {
      readonly ok: true;
      readonly exitCode: number;
      readonly stdout: string;
      readonly stderr: string;
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** Run one declared command array through the shared runner; a null exit is not-run. */
export async function runCommandProbe(input: {
  readonly probe: SideEffectCommandProbe;
  readonly projectRoot: string;
  readonly runner?: ToolProcessRunner;
}): Promise<SideEffectCommandObservation> {
  const runner = input.runner ?? defaultRunner;
  const [executable, ...args] = input.probe.command;
  let result;
  try {
    result = await runner({
      executable: executable ?? '',
      args,
      cwd: resolve(input.projectRoot),
      timeoutMs: input.probe.timeoutMs
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_COMMAND_NOT_RUN',
      message: `${input.probe.name}: the command could not start (${snippetOf(detail)})`
    };
  }
  if (result.exitCode === null) {
    return {
      ok: false,
      code: 'QUALITY_SIDE_EFFECT_COMMAND_NOT_RUN',
      message: `${input.probe.name}: the command did not run to completion (missing binary or timeout)${result.stderr.length > 0 ? `: ${snippetOf(result.stderr)}` : ''}`
    };
  }
  return {
    ok: true,
    exitCode: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr
  };
}
