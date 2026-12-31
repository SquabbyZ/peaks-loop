// src/cli/exec-fast-argv.ts
//
// Strict, light parser for the only argv shape the daemon fast path forwards:
// `peaks exec` with a real run (--manifest required; optional --project, --jobs,
// --runner, --json; each at most once). Anything else — help, --dry-run, `--`,
// unknown or malformed options, extra positionals — returns `null` so the
// invocation falls through to the real Commander route with today's exact
// contract and errors. The parser never builds error envelopes itself.

import { EXEC_MAX_JOBS, type ExecRunnerPreference } from '../services/exec/exec-types.js';

export type ParsedExecFastArgv = {
  readonly manifest: string;
  readonly project?: string;
  readonly jobs?: number;
  readonly runner: ExecRunnerPreference;
  readonly json: boolean;
};

type ParseState = {
  manifest?: string;
  project?: string;
  jobs?: number;
  runner?: ExecRunnerPreference;
  json: boolean;
};

type TokenProgress = { readonly ok: boolean; readonly nextIndex: number };
type OptionToken = { readonly name: string; readonly inline: string | undefined };

function splitOptionToken(token: string): OptionToken | null {
  if (!token.startsWith('--') || token === '--') return null;
  const eqIndex = token.indexOf('=');
  if (eqIndex < 0) return { name: token, inline: undefined };
  return { name: token.slice(0, eqIndex), inline: token.slice(eqIndex + 1) };
}

function readOptionValue(
  argv: readonly string[],
  index: number,
  token: OptionToken
): { readonly value: string; readonly nextIndex: number } | null {
  if (token.inline !== undefined) return { value: token.inline, nextIndex: index };
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('-')) return null;
  return { value, nextIndex: index + 1 };
}

function parseJobsValue(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const jobs = Number(value);
  return jobs >= 1 && jobs <= EXEC_MAX_JOBS ? jobs : null;
}

function parseRunnerValue(value: string): ExecRunnerPreference | null {
  if (value === 'auto' || value === 'go' || value === 'node') return value;
  return null;
}

const OPTION_SETTERS: Readonly<Record<string, (state: ParseState, value: string) => boolean>> = {
  '--manifest': (state, value) => {
    if (value.length === 0) return false;
    state.manifest = value;
    return true;
  },
  '--project': (state, value) => {
    if (value.length === 0) return false;
    state.project = value;
    return true;
  },
  '--jobs': (state, value) => {
    const jobs = parseJobsValue(value);
    if (jobs === null) return false;
    state.jobs = jobs;
    return true;
  },
  '--runner': (state, value) => {
    const runner = parseRunnerValue(value);
    if (runner === null) return false;
    state.runner = runner;
    return true;
  }
};

function consumeToken(
  argv: readonly string[],
  index: number,
  state: ParseState,
  seen: Set<string>
): TokenProgress {
  const token = argv[index];
  const parsed = token === undefined ? null : splitOptionToken(token);
  if (parsed === null || seen.has(parsed.name)) return { ok: false, nextIndex: index };
  seen.add(parsed.name);
  if (parsed.name === '--json') {
    if (parsed.inline !== undefined) return { ok: false, nextIndex: index };
    state.json = true;
    return { ok: true, nextIndex: index };
  }
  const setter = OPTION_SETTERS[parsed.name];
  if (setter === undefined) return { ok: false, nextIndex: index };
  const value = readOptionValue(argv, index, parsed);
  if (value === null) return { ok: false, nextIndex: index };
  return { ok: setter(state, value.value), nextIndex: value.nextIndex };
}

/** Parse argv (including the leading `exec` token) or return `null` to fall back. */
export function parseExecFastArgv(argv: readonly string[]): ParsedExecFastArgv | null {
  if (argv[0] !== 'exec') return null;
  const state: ParseState = { json: false };
  const seen = new Set<string>();
  let index = 1;
  while (index < argv.length) {
    const progress = consumeToken(argv, index, state, seen);
    if (!progress.ok) return null;
    index = progress.nextIndex + 1;
  }
  if (state.manifest === undefined) return null;
  return {
    manifest: state.manifest,
    ...(state.project === undefined ? {} : { project: state.project }),
    ...(state.jobs === undefined ? {} : { jobs: state.jobs }),
    runner: state.runner ?? 'auto',
    json: state.json
  };
}
