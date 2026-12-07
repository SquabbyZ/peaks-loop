// tests/integration/_workflow-eval-commands-harness.ts
//
// Shared spawn + fixture module for the `peaks` workflow/verdict/SOP/QA e2e
// suite (P2-B.5). Extracted verbatim from
// `workflow-eval-commands-e2e.test.ts` when that file crossed the 500-line raw
// cap for the root `tests/` tree: the workflow section stayed in the original
// file and the verdict/SOP/QA section became
// `workflow-eval-verdict-qa-commands-e2e.test.ts`. Every line below is the
// transport/setup half they have in common; no assertion moved into this
// module.
//
// NOT a test file. `vitest.config.integration.ts` includes only `.test.ts`
// files, so a bare `.ts` sibling is never collected.
//
// `projects` is exported because one SOP fixture pushes a tmp `PEAKS_HOME`
// directory into it; `cleanupProjects` is called by each test file, so the
// hook is visibly owned by the file it cleans up for.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const BIN = resolve(__dirname, '../../bin/peaks.js');
export const REPO = resolve(__dirname, '../..');
const BIN_TIMEOUT_MS = 120_000;
export const EXISTING_RID = '2026-07-25-p1-7-sub-agent-dispatch-e2e';
export const EXISTING_SESSION = '2026-07-25-session-6da9d9';

export interface RunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;
}

export function runCli(
  args: readonly string[],
  cwd: string,
  extraEnv: NodeJS.ProcessEnv = {}
): RunResult {
  try {
    const stdout = execFileSync('node', [BIN, ...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: BIN_TIMEOUT_MS,
      env: { ...process.env, PEAKS_CALLER_ID: 'workflow-eval-commands-e2e', ...extraEnv }
    }).toString('utf8');
    return { stdout, stderr: '', code: 0 };
  } catch (error: unknown) {
    const caught = error as { stdout?: Buffer | string; stderr?: Buffer | string; status?: number };
    return {
      stdout:
        typeof caught.stdout === 'string' ? caught.stdout : (caught.stdout?.toString('utf8') ?? ''),
      stderr:
        typeof caught.stderr === 'string' ? caught.stderr : (caught.stderr?.toString('utf8') ?? ''),
      code: caught.status ?? 1
    };
  }
}

export interface Envelope {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: unknown;
  warnings: readonly unknown[];
  nextActions: readonly string[];
}

export function parseEnvelope(result: RunResult): Envelope {
  return JSON.parse(result.stdout) as Envelope;
}

export const projects: string[] = [];

export function makeProject(prefix: string): string {
  const project = mkdtempSync(join(tmpdir(), prefix));
  projects.push(project);
  return project;
}

export function bindSession(project: string): void {
  runCli(
    ['workspace', 'init', '--project', project, '--session-id', EXISTING_SESSION, '--json'],
    project
  );
}

export function cleanupProjects(): void {
  for (const project of projects) {
    if (existsSync(project)) rmSync(project, { recursive: true, force: true });
  }
  projects.length = 0;
}
