/**
 * The `e2e` runner seam behind `peaks quality check --kind e2e`.
 *
 * It builds the argv from the shared e2e adapter, restricts the child
 * environment, asks for the machine report, and hands the raw document to the
 * parser (`quality-e2e-report.ts`). Replay passes `--strict-cache` AND strips
 * the known model-provider API-key variables: the vendored engine can still hand
 * a missing/renamed cache key to the agent, so replay is model-free only when the
 * report proves zero model calls — the collector turns any model call in a replay
 * suite into not-run. A cache miss is never a silent live run. Live passes
 * `--no-cache` and keeps the environment.
 *
 * The raw report is parsed from a throwaway temp directory and deleted, so no
 * full model transcript is kept. Only a redacted, short failure snippet
 * survives. `--strict-cache` remains the engine's only replay flag; it has no
 * no-model flag to set.
 */

/* eslint-disable no-magic-numbers -- bounded report reading and a short snippet cap */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { buildToolArgs } from './quality-tool-args.js';
import { defaultRunner } from './quality-tool-run.js';
import type { E2eSuiteMode, E2eSuiteRunner } from './quality-e2e-types.js';

export const E2E_VERSION = '0.26.1';

const SNIPPET_MAX = 300;
const OVERALL_TIMEOUT_MS = 600000;
const REDACTED = '[redacted]';

/** The model-provider API-key variables the engine's providers read. */
export const PROVIDER_KEY_ENVS: readonly string[] = [
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AWS_API_KEY',
  'AZURE_API_KEY',
  'DEEPSEEK_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'GOOGLE_API_KEY',
  'GEMINI_API_KEY',
  'GROQ_API_KEY',
  'MISTRAL_API_KEY',
  'OPENCODE_API_KEY',
  'OPENROUTER_API_KEY',
  'XAI_API_KEY'
];

/**
 * The child environment: live keeps it intact; replay strips the provider keys
 * so a cache miss that falls through to the agent cannot mint a model call.
 */
export function childEnv(
  mode: E2eSuiteMode,
  source: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const env = { ...source };
  if (mode === 'live') return env;
  for (const key of PROVIDER_KEY_ENVS) delete env[key];
  return env;
}

/** Build the exact argv for one suite; deterministic and spawn-free so a test can read it. */
export function buildE2eCheckArgs(input: {
  readonly projectRoot: string;
  readonly file: string;
  readonly mode: E2eSuiteMode;
  readonly timeoutMs: number;
  readonly outputDir: string;
}): string[] {
  const base = buildToolArgs('e2e', input.projectRoot, { files: [input.file] });
  return [
    ...base,
    '--reporter',
    'json',
    '--output',
    input.outputDir,
    '--action-timeout',
    String(input.timeoutMs),
    input.mode === 'live' ? '--no-cache' : '--strict-cache'
  ];
}

/** Redact a short failure snippet; never a full transcript, never a secret. */
export function redactSnippet(text: string): string {
  const single = text.replace(/\s+/g, ' ').trim();
  const redacted = single
    .replace(/(bearer\s+)[A-Za-z0-9._-]+/gi, `$1${REDACTED}`)
    .replace(/((?:token|key|secret|password)=)[^&\s]+/gi, `$1${REDACTED}`);
  return redacted.length > SNIPPET_MAX ? `${redacted.slice(0, SNIPPET_MAX)}…` : redacted;
}

type ReportRead = { readonly ok: true; readonly value: unknown } | { readonly ok: false };

function readReport(file: string): ReportRead {
  try {
    return { ok: true, value: JSON.parse(readFileSync(file, 'utf8')) as unknown };
  } catch {
    // A present-but-unreadable report is a refusal the collector turns into
    // not-run; the read result records the failure instead of swallowing it.
    return { ok: false };
  }
}

export const defaultE2eSuiteRunner: E2eSuiteRunner = async (input) => {
  const outputDir = mkdtempSync(join(tmpdir(), 'peaks-e2e-'));
  try {
    const args = buildE2eCheckArgs({
      projectRoot: input.projectRoot,
      file: input.file,
      mode: input.mode,
      timeoutMs: input.timeoutMs,
      outputDir
    });
    const result = await defaultRunner({
      executable: process.execPath,
      args: [input.binPath, ...args],
      cwd: resolve(input.projectRoot),
      timeoutMs: OVERALL_TIMEOUT_MS,
      env: childEnv(input.mode)
    });
    const reportFile = join(outputDir, 'report.json');
    const reportFound = existsSync(reportFile);
    const read = reportFound ? readReport(reportFile) : null;
    return {
      exitCode: result.exitCode,
      report: read !== null && read.ok ? read.value : null,
      reportFound,
      error: result.exitCode === 0 ? null : redactSnippet(result.stderr || result.stdout)
    };
  } catch (error) {
    return {
      exitCode: null,
      report: null,
      reportFound: false,
      error: redactSnippet(error instanceof Error ? error.message : String(error))
    };
  } finally {
    rmSync(outputDir, { recursive: true, force: true });
  }
};
