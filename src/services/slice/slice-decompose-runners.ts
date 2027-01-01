/**
 * Slice Decomposition Service -- default runners.
 *
 * See `.peaks/_runtime/2026-06-13-session-86d852/sc/slice-algorithm-design.md`
 * for the full spec. This module hosts the 3 default runner factories
 * (CLI-mode, real shell-outs) used by `decomposeSlices` when the caller
 * does not inject fakes via `DecomposeOptions`. The 6-stage pure
 * algorithm itself lives in `slice-decompose-service.ts`.
 *
 * Public surface (2 exported factories):
 *
 *   defaultCodegraphRunner()  -- spawns `npx codegraph <cmd>`
 *   defaultImportEdgeRunner() -- reads source files for import statements
 *
 * v2.18.3 file-split: this module is the extracted sub-tree of the
 * pre-split `slice-decompose-service.ts`. Function signatures are
 * unchanged (verbatim move).
 */

import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import { parseJson } from '../../shared/json-parse.js';
import { resolveNpxInvocation } from '../lint/npx-resolver.js';
// 2026-09-10: the D1 fix (`orchestrator-can-do.ts`) resolved this tree's own CLI
// entry so a bare `peaks` never had to be resolved through a Windows `.cmd`
// shim. `runCodegraph` below needs exactly that, so it reuses the same helper
// rather than growing a second mechanism.
import { cliEntryPath, interpreterArgs } from '../web/daemon-supervisor.js';
import type {
  CodegraphAffectedResult,
  CodegraphQueryHit,
  CodegraphRunner
} from './slice-decompose-types.js';

// The import-edge runner lives in a sibling module to keep this file under the
// 300-line cap; re-exported here so every importer keeps this path.
export { defaultImportEdgeRunner } from './slice-decompose-runners-import-edge.js';

/**
 * The two `codegraph … --json` stdout shapes these runners consume.
 *
 * WHY THESE EXIST (batch B4). `JSON.parse(stdout)` is `any`, so `runCodegraph`
 * — a subprocess whose stdout is not under this module's control — was the
 * entry for eight `no-unsafe-*` findings: three `no-unsafe-assignment` on the
 * parse plus five reads (`parsed.changedFiles`, `.affectedTests`,
 * `.totalDependentsTraversed`) with nothing behind them. The declarations in
 * `slice-decompose-types.js` (`CodegraphAffectedResult`) are the contract these
 * two schemas now actually enforce, instead of the parse silently claiming it.
 *
 * `query`'s schema is `z.array(z.unknown())` and NOT a deeper envelope, and
 * that is a measured choice: an element without `node` is DROPPED by the
 * per-entry guard below rather than failing the whole response, and the guard
 * tolerates `id` / `kind` / `name` / `filePath` / `score` being any JSON value
 * (each is run through `String(...)` / `Number(...)`). A stricter element
 * schema would turn one odd upstream row into an empty result set.
 */
const codegraphQueryOutputSchema = z.array(z.unknown());

/**
 * `codegraph affected --json` stdout. Every field is `.optional()` because the
 * `?? files` / `?? []` / `?? 0` defaults below were already the reading of a
 * missing field — and because the `catch` fallback is those same three values,
 * a response that misses this schema lands on exactly the value the old
 * `any`-typed read produced.
 */
const codegraphAffectedOutputSchema = z.object({
  changedFiles: z.array(z.string()).optional(),
  affectedTests: z.array(z.string()).optional(),
  totalDependentsTraversed: z.number().optional()
});

/**
 * Stringify a JSON value from an upstream row without relying on `Object`'s
 * default `[object Object]` form. Nullish values fall back to the caller's
 * default; every other primitive keeps its plain `String()` rendering.
 */
function isStringifiablePrimitive(
  value: unknown
): value is number | boolean | bigint | symbol | undefined {
  return (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint' ||
    typeof value === 'symbol' ||
    value === undefined
  );
}

function toText(value: unknown, fallback: string): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') return value;
  if (isStringifiablePrimitive(value)) return String(value);
  if (typeof value === 'function') return fallback;
  try {
    return JSON.stringify(value) ?? fallback;
  } catch {
    return fallback;
  }
}

function toCodegraphQueryHit(entry: unknown): CodegraphQueryHit | null {
  if (entry && typeof entry === 'object' && 'node' in entry) {
    const candidate = entry.node;
    if (candidate === null || typeof candidate !== 'object') return null;
    const node = candidate as Record<string, unknown>;
    return {
      id: toText(node.id, ''),
      kind: toText(node.kind, 'unknown'),
      name: toText(node.name, ''),
      filePath: toText(node.filePath, ''),
      score: Number((entry as { score?: number }).score ?? 0)
    };
  }
  return null;
}

// The envelope is an ARRAY; the elements are heterogeneous — an entry that
// carries no `node` is dropped by the guard below rather than rejected as a
// whole, which is what the per-entry check has always done.
function toCodegraphQueryHits(parsed: unknown[]): CodegraphQueryHit[] {
  return parsed
    .map((entry: unknown) => toCodegraphQueryHit(entry))
    .filter(
      (h: CodegraphQueryHit | null): h is CodegraphQueryHit => h !== null && h.filePath !== ''
    );
}

function queryCodegraph(text: string, projectRoot: string): CodegraphQueryHit[] {
  try {
    const stdout = runCodegraph(['query', text, '--json', '--project', projectRoot], projectRoot);
    return toCodegraphQueryHits(parseJson(stdout, codegraphQueryOutputSchema));
  } catch {
    return [];
  }
}

function affectedCodegraph(files: readonly string[], projectRoot: string): CodegraphAffectedResult {
  try {
    const stdout = runCodegraph(
      ['affected', ...files, '--json', '--project', projectRoot],
      projectRoot
    );
    const parsed = parseJson(stdout, codegraphAffectedOutputSchema);
    return {
      changedFiles: parsed.changedFiles ?? files,
      affectedTests: parsed.affectedTests ?? [],
      totalDependentsTraversed: parsed.totalDependentsTraversed ?? 0
    };
  } catch {
    return { changedFiles: files, affectedTests: [], totalDependentsTraversed: 0 };
  }
}

function statusCodegraph(projectRoot: string): {
  indexed: boolean;
  nodes: number;
  edges: number;
  dbMB: number;
  freshness: string;
} {
  try {
    const stdout = runCodegraph(['status', '--project', projectRoot], projectRoot);
    const nodesMatch = /Nodes:\s+([\d,]+)/.exec(stdout);
    const edgesMatch = /Edges:\s+([\d,]+)/.exec(stdout);
    const dbMatch = /DB Size:\s+([\d.]+)\s*MB/.exec(stdout);
    if (!nodesMatch) {
      return { indexed: false, nodes: 0, edges: 0, dbMB: 0, freshness: 'unindexed' };
    }
    return {
      indexed: true,
      nodes: parseInt((nodesMatch[1] ?? '').replace(/,/g, ''), 10),
      edges: parseInt((edgesMatch?.[1] ?? '0').replace(/,/g, ''), 10),
      dbMB: parseFloat(dbMatch?.[1] ?? '0'),
      freshness: 'indexed'
    };
  } catch {
    return { indexed: false, nodes: 0, edges: 0, dbMB: 0, freshness: 'unindexed' };
  }
}

export function defaultCodegraphRunner(): CodegraphRunner {
  return {
    async query(text, projectRoot) {
      return queryCodegraph(text, projectRoot);
    },
    async affected(files, projectRoot): Promise<CodegraphAffectedResult> {
      return affectedCodegraph(files, projectRoot);
    },
    async status(projectRoot) {
      return statusCodegraph(projectRoot);
    }
  };
}

const CODEGRAPH_MAX_BUFFER_BYTES = 33_554_432;

function runCodegraph(args: string[], projectRoot: string): string {
  const execOptions = {
    cwd: projectRoot,
    stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
    maxBuffer: CODEGRAPH_MAX_BUFFER_BYTES,
    windowsHide: true
  };
  // Use `peaks codegraph` (the peaks wrapper), which adds --project support.
  // 2026-09-10: no shell. `peaks` on Windows is a `.cmd` shim, which Node >= 20
  // refuses to spawn without `shell: true` — and `shell: true` concatenates the
  // argv unescaped, so `--project <projectRoot>` was split at the first space in
  // the project path (the same defect that made `peaks slice check` report a
  // phantom failure on such a project). Resolving this tree's own CLI entry and
  // running it through `process.execPath` needs no shim and no shell, so a
  // spaced `projectRoot` is just an argument again.
  try {
    return execFileSync(
      process.execPath,
      [...interpreterArgs(cliEntryPath()), 'codegraph', ...args],
      execOptions
    ).toString('utf8');
  } catch (error: unknown) {
    const err = error as { code?: string; status?: number };
    if (err.code === 'ENOENT') {
      // Fallback: raw `codegraph` (won't accept --project, drop it), reached
      // through the npx resolver so the local `.bin` shim is never spawned.
      const fallbackArgs: string[] = [];
      for (let i = 0; i < args.length; i++) {
        const arg = args[i] ?? '';
        if (arg === '--project') {
          i += 1;
          continue;
        }
        if (arg.startsWith('--project=')) continue;
        fallbackArgs.push(arg);
      }
      const {
        command,
        args: npxArgs,
        baseEnv
      } = resolveNpxInvocation(['codegraph', ...fallbackArgs]);
      return execFileSync(command, npxArgs, { ...execOptions, env: baseEnv }).toString('utf8');
    }
    throw error;
  }
}
