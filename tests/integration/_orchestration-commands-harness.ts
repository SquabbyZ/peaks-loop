// tests/integration/_orchestration-commands-harness.ts
//
// Shared spawn + fixture module for the `peaks` orchestration CLI e2e suite
// (P2-B.3). Extracted verbatim from `orchestration-commands-e2e.test.ts` when
// that file crossed the 500-line raw cap for the root `tests/` tree: the
// slice, job, memory and request sections became their own sibling
// `*-e2e.test.ts` files, and every line below is the transport/setup half they
// have in common. No assertion moved into this module: it holds the spawn
// helper, the envelope type, the tmp-project lifecycle and the session/request
// seams, nothing else.
//
// NOT a test file. `vitest.config.integration.ts` includes only `.test.ts`
// files, so a bare `.ts` sibling is never collected — the same convention
// `_adapter-commands-harness.ts` and `_cross-cutting-e2e-harness.ts` use.
//
// `cleanupProjects` is exported rather than registered here on purpose: each
// test file calls `afterEach(cleanupProjects)` itself, so the hook is visibly
// owned by the file it cleans up for. The `PEAKS_CALLER_ID` in `env` is pinned
// to this suite so a command that resolves a caller cannot inherit whatever
// the ambient environment holds.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';

const BIN = resolve(__dirname, '../../bin/peaks.js');
const BIN_TIMEOUT_MS = 120_000;
// The rid + session these tests operate on are CREATED BY THE TESTS in a tmp
// project (see `seedRequestArtifact`), never discovered on disk. They used to
// be `EXISTING_RID`/`EXISTING_SESSION` pointing at
// `.peaks/_runtime/2026-07-25-session-6da9d9/…`, which `.gitignore` excludes
// and which had already been pruned — so five tests here were red for a reason
// that had nothing to do with the product.
export const FIXTURE_RID = 'orchestration-e2e-fixture-rid';
export const FIXTURE_SESSION = '2026-09-13-session-fixture0';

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
      env: { ...process.env, PEAKS_CALLER_ID: 'orchestration-commands-e2e' }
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

const projects: string[] = [];

export function makeProject(prefix: string): string {
  const project = mkdtempSync(join(tmpdir(), prefix));
  projects.push(project);
  return project;
}

/**
 * Bind the session so commands that read from .peaks/_runtime/session.json
 * (job status / progress / checkpoint / block / continue / resume / handoff /
 *  rotate-now / subagent-cleanup) resolve the same session-id used elsewhere.
 */
export function bindSession(project: string): void {
  runCli(
    ['workspace', 'init', '--project', project, '--session-id', FIXTURE_SESSION, '--json'],
    project
  );
}

/**
 * Create the session-scoped RD artifact the request/scan/memory cases read,
 * using the product's own writer rather than a hand-built directory: bind the
 * session, then `peaks request init --apply`. Returns the artifact path so a
 * caller can hand it to `memory extract`.
 *
 * Self-constructed on purpose. The previous fixture was a hardcoded pointer at
 * `.peaks/_runtime/2026-07-25-session-6da9d9/rd/requests/001-…md` — gitignored,
 * single-use, already pruned locally and absent in CI, so every test that read
 * it was red for a reason no product change could fix.
 */
export function seedRequestArtifact(project: string): string {
  bindSession(project);
  const created = runCli(
    [
      'request',
      'init',
      '--role',
      'rd',
      '--id',
      FIXTURE_RID,
      '--project',
      project,
      '--session-id',
      FIXTURE_SESSION,
      '--apply',
      '--json'
    ],
    project
  );
  expect(created.code).toBe(0);
  const envelope = parseEnvelope(created);
  expect(envelope.ok).toBe(true);
  const path = (envelope.data as { path?: string }).path;
  expect(typeof path).toBe('string');
  return path as string;
}

export function cleanupProjects(): void {
  for (const project of projects) {
    if (existsSync(project)) rmSync(project, { recursive: true, force: true });
  }
  projects.length = 0;
}
