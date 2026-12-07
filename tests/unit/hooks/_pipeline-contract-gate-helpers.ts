// tests/unit/hooks/_pipeline-contract-gate-helpers.ts
//
// Shared fixtures and module handles for pipeline-contract-gate.test.ts.
// Split out of that file (5.0.8) to keep both under the 500-raw-line cap; the
// fixture values and the seams are unchanged.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRequestType } from '../../../src/services/artifacts/artifact-prerequisites.js';

/** The shapes the two decision modules expose, declared HERE on purpose: they are
 *  plain `.mjs` and `allowJs` is off, so a static import would be an untyped
 *  TS7016 and would take the repo's zero-error tsc ceiling with it. */
export type RidResult = {
  rid: string;
  type?: string | null;
  complete?: boolean;
  violations?: readonly string[];
  error?: string;
  note?: string;
};
export type Carriers = {
  carriers: Map<string, { rank: number; path: string }>;
  failures: string[];
};
// Declared as function-VALUED properties, not methods: destructuring a method
// off an object is `@typescript-eslint/unbound-method` (4 errors here), and the
// shadow's `unbound-method` set is not one this file should move.
export type ContractVerdict = {
  SKIP_TOKEN_ENV: string;
  ridFromCarrier: (
    name: string,
    markdown: string,
    deriveId: (name: string) => string | null
  ) => string | null;
  collectRids: (sessionDir: string, deriveId: (name: string) => string | null) => Carriers;
  resolveRidType: (
    path: string,
    isRequestType: (value: string) => boolean
  ) => { type: string | undefined; note: string | null };
  decidePipelineVerdict: (input: {
    rids: readonly string[];
    results: readonly RidResult[];
    skipToken: string | null | undefined;
    scopeNote: string;
  }) => { exitCode: number; lines: string[] };
};
export type PipelineLeg = {
  loadPeaks: () => Promise<{ requestIdFromFileName: (name: string) => string | null }>;
  runPipelineLeg: (input: {
    projectRoot: string;
    env?: NodeJS.ProcessEnv;
    peaks?: unknown;
  }) => Promise<{ exitCode: number; lines: string[] }>;
  main: (projectRoot?: string, env?: NodeJS.ProcessEnv) => Promise<void>;
};

export const verdictModule = (await import(
  new URL('../../../.husky/pipeline/contract-verdict.mjs', import.meta.url).href
)) as ContractVerdict;
export const legModule = (await import(
  new URL('../../../.husky/peaks-gate-pipeline.mjs', import.meta.url).href
)) as PipelineLeg;
export const {
  SKIP_TOKEN_ENV,
  collectRids,
  decidePipelineVerdict,
  ridFromCarrier,
  resolveRidType
} = verdictModule;

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const HOOK = join(ROOT, '.husky', 'peaks-gate-pipeline.mjs');
const TSX_CLI = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
export const SESSION = 'sess-gate-test';

/** Exactly the seam the leg uses: the composition `loadPeaks` builds, not a copy. */
export const { requestIdFromFileName: deriveId } = await legModule.loadPeaks();

const roots: string[] = [];

/** Remove every throwaway root a test created (registered via `makeRoot`/`trackRoot`). */
export function cleanupRoots(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

/** Track a throwaway root created outside `makeRoot` (e.g. an out-of-root tree). */
export function trackRoot(root: string): void {
  roots.push(root);
}

/** A throwaway project root: a real one, so the leg's own resolution runs. */
export function makeRoot(bind: boolean, sessionId = SESSION): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'peaks-pipeline-gate-')));
  trackRoot(root);
  if (bind) {
    write(
      join(root, '.peaks', '_runtime', 'session.json'),
      JSON.stringify({
        sessionId,
        createdAt: '2026-01-01T00:00:00.000Z',
        projectRoot: root
      })
    );
  }
  return root;
}

export function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** A request artifact whose declared type and state are the ones given. */
export function writeRequest(
  root: string,
  role: string,
  name: string,
  meta: { type: string; state: string }
): void {
  write(
    join(root, '.peaks', '_runtime', SESSION, role, 'requests', name),
    `# ${role} Request ${name}\n\n- session: ${SESSION}\n- type: ${meta.type}\n- state: ${meta.state}\n`
  );
}

/** A `docs` rid is genuinely complete in the contract: its tables are empty. */
export function writeCompleteRid(root: string, name = '001-rid-done.md'): void {
  writeRequest(root, 'rd', name, { type: 'docs', state: 'qa-handoff' });
  writeRequest(root, 'qa', name, { type: 'docs', state: 'verdict-issued' });
}

/** A `feature` rid that never left draft: short by every RD and QA artifact. */
export function writeDraftRid(root: string, name = '002-rid-draft.md'): void {
  writeRequest(root, 'rd', name, { type: 'feature', state: 'draft' });
}

function envWithoutToken(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env[SKIP_TOKEN_ENV];
  return { ...env, ...extra };
}

/** Spawn the leg exactly as `.husky/pre-commit` does; `tsx: false` drops tsx. */
export function runLeg(
  cwd: string,
  { tsx = true, env = {} } = {}
): { status: number | null; out: string } {
  const script = tsx ? [TSX_CLI, HOOK] : [HOOK];
  const run = spawnSync('node', script, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    env: envWithoutToken(env)
  });
  return { status: run.status, out: `${run.stdout ?? ''}${run.stderr ?? ''}` };
}

/** A checker stub: the `peaks` seam `runPipelineLeg` documents, driven for real. */
export function stubPeaks(completeRids: readonly string[]): {
  seen: string[];
  loader: Record<string, unknown>;
} {
  const seen: string[] = [];
  return {
    seen,
    loader: {
      getSessionIdCanonical: (): string => SESSION,
      getSessionDir: (projectRoot: string, sessionId: string): string =>
        join(projectRoot, '.peaks', '_runtime', sessionId),
      requestIdFromFileName: deriveId,
      isRequestType,
      verifyPipeline: ({ rid }: { rid: string }): { complete: boolean; violations: string[] } => {
        seen.push(rid);
        return { complete: completeRids.includes(rid), violations: ['stub says so'] };
      }
    }
  };
}
