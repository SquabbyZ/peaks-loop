// tests/integration/_misc-commands-harness.ts
//
// Shared spawn + fixture module for the `peaks` misc CLI e2e suite (P2-B.6).
// Extracted verbatim from `misc-commands-e2e.test.ts` when that file crossed
// the 500-line raw cap for the root `tests/` tree: the first section (prd
// handoff / release) stayed in the original file and the remaining runtime
// commands became `misc-runtime-commands-e2e.test.ts`. Every line below is the
// transport/setup half they have in common; no assertion moved into this
// module.
//
// Envelope parsing is NOT restated here — both files import
// `parseCliEnvelope` from the existing `_envelope-parser.ts`, which is the one
// copy of that brace-walking logic. This module only spawns the real binary and
// allocates the tmp projects.
//
// NOT a test file. `vitest.config.integration.ts` includes only `.test.ts`
// files, so a bare `.ts` sibling is never collected.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const BIN = resolve(__dirname, '../../bin/peaks.js');
export const REPO = resolve(__dirname, '../..');
const BIN_TIMEOUT_MS = 120_000;

export interface RunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;
}

export function runCli(args: readonly string[], cwd: string): RunResult {
  try {
    const stdout = execFileSync('node', [BIN, ...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: BIN_TIMEOUT_MS,
      env: { ...process.env, PEAKS_CALLER_ID: 'misc-commands-e2e' }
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

const projects: string[] = [];

export function makeProject(prefix: string): string {
  const project = mkdtempSync(join(tmpdir(), prefix));
  projects.push(project);
  return project;
}

export function cleanupProjects(): void {
  for (const project of projects) {
    if (existsSync(project)) rmSync(project, { recursive: true, force: true });
  }
  projects.length = 0;
}
