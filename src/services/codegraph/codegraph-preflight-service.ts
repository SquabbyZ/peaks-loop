// src/services/codegraph/codegraph-preflight-service.ts
//
// preflight for RD planning. peaks-code's RD dispatch path calls
// `buildCodegraphPreflightBlock` BEFORE composing the RD sub-agent prompt
// (src/cli/commands/dispatch-commands.ts) so the RD plans against the real
// module/file topology in the codegraph index, not LLM memory.
//
// The service does three things, all best-effort and fail-soft (it NEVER
// throws — every failure returns `{ available: false, note }` so the caller
// degrades to a "codegraph unavailable — proceeding on project-scan only"
// note and dispatch proceeds):
//
//   1. Ensure the schema exists: when `<projectRoot>/.codegraph/` is
//      absent, run `codegraph init` + `codegraph index` (best-effort).
//   2. Skip-when-fresh: when `.codegraph/` already carries the
//      peaks-loop marker, do NOT re-init / re-index on every dispatch
//      owns post-slice refresh). A foreign-schema `.codegraph/` is never
//      clobbered — we fail-soft instead.
//   3. Read a BOUNDED project-structure summary from the index
//      (`codegraph files --json`) and render it as a `## Codegraph
//      structure` markdown block.
//
// Bounded-output contract: the rendered block never exceeds a safe prompt
// budget. The pure renderer `renderCodegraphStructureBlock` caps the
// directory histogram at CODEGRAPH_STRUCTURE_MAX_DIRS rows and the root-file
// listing at CODEGRAPH_STRUCTURE_MAX_ROOT_FILES entries; anything beyond
// those caps is summarized with a "… and N more" line and a `truncated: true`
// flag. Documented caps:
//   - CODEGRAPH_STRUCTURE_MAX_DIRS        = 40  directory rows
//   - CODEGRAPH_STRUCTURE_MAX_ROOT_FILES  = 12  bare root files

import { mkdirSync } from 'node:fs';
import {
  CODEGRAPH_DIR_NAME,
  createCodegraphInvocation,
  defaultCodegraphInitGuard,
  executeCodegraphInvocation,
  isCodegraphInitialized,
  writeCodegraphMarker,
  type CodegraphProcessRunner
} from './codegraph-service.js';
import { defaultCodegraphProcessRunner } from './codegraph-process-runner.js';
import { dropSqliteBackendAdvice, isBackendRuleLine } from './codegraph-backend-advice.js';
import { repairCodegraphExcludeFromProject } from './codegraph-exclude-repair.js';
import {
  parseFilesPayload,
  type CodegraphPreflightResult
} from './codegraph-preflight-structure.js';
import { renderCodegraphStructureBlock } from './codegraph-preflight-render.js';

export {
  CODEGRAPH_STRUCTURE_MAX_DIRS,
  CODEGRAPH_STRUCTURE_MAX_ROOT_FILES
} from './codegraph-preflight-structure.js';
export type {
  CodegraphPreflightResult,
  CodegraphStructureFileEntry,
  CodegraphStructureRenderOptions,
  CodegraphStructureSummary
} from './codegraph-preflight-structure.js';
export { renderCodegraphStructureBlock } from './codegraph-preflight-render.js';

const UPSTREAM_OUTPUT_MAX_CHARS = 200;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function firstMeaningfulLine(text: string): string {
  // Upstream writes its SQLite-backend block before anything
  // else, so the raw first line of stderr is a box-drawing frame — and the
  // line after it names a package this project removed. Neither is the
  // failure cause, and this function exists to name the cause.
  //
  // Removing the block is not enough on its own: the frame's CLOSING rule
  // survives whenever the cause follows it with no blank line between, which is
  // exactly what the real binary prints (measured 2026-10-06 — `files` on an
  // unreadable store leaves `────…`, then `[ERR] Failed to list files: file is
  // not a database`). A frame is not a cause, so frames are skipped.
  const first = dropSqliteBackendAdvice(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !isBackendRuleLine(line));
  return first !== undefined ? first.slice(0, UPSTREAM_OUTPUT_MAX_CHARS) : 'no upstream output';
}

async function readStructure(
  projectRoot: string,
  runner: CodegraphProcessRunner
): Promise<CodegraphPreflightResult> {
  let result;
  try {
    const invocation = createCodegraphInvocation({
      subcommand: 'files',
      project: projectRoot,
      json: true
    });
    result = await executeCodegraphInvocation(invocation, runner);
  } catch (error) {
    return { available: false, note: `codegraph files unavailable: ${errorMessage(error)}` };
  }
  if (result.exitCode !== 0) {
    return {
      available: false,
      note: `codegraph files failed (exit ${String(result.exitCode)}): ${firstMeaningfulLine(result.stderr || result.stdout)}`
    };
  }
  const { ok, entries } = parseFilesPayload(result.stdout);
  if (!ok) {
    return {
      available: false,
      note: 'codegraph files returned no parseable structure — run `peaks codegraph index` before dispatch for symbol-accurate structure.'
    };
  }
  if (entries.length === 0) {
    return {
      available: false,
      note: 'codegraph index has no files — run `peaks codegraph index` before dispatch for symbol-accurate structure.'
    };
  }
  const summary = renderCodegraphStructureBlock(entries);
  return {
    available: true,
    block: summary.block,
    fileCount: summary.total,
    truncated: summary.truncated
  };
}

/**
 * Pre-dispatch codegraph preflight. Returns a `## Codegraph structure`
 * block when the index is (or becomes) readable; otherwise an
 * `{ available: false, note }` result. NEVER throws — the caller must be
 * able to degrade gracefully on every failure path.
 *
 * Behavior matrix (acceptance criteria):
 * - `.codegraph/` absent  → init + index (best-effort), then read.
 * - `.codegraph/` present with peaks-loop marker AND `codegraph.db` →
 *   skip init/index (fresh), read directly. No redundant re-index on
 *   every dispatch.
 * - `.codegraph/` present with peaks-loop marker but NO `codegraph.db`
 *   (dangling) → init + index (self-heal), then read.
 * - `.codegraph/` present WITHOUT marker (foreign schema) → fail-soft;
 *   never clobber a foreign store.
 *
 * The optional `runner` mirrors `CodegraphProcessRunner` and is the ONLY
 * injected boundary (tests fake the upstream binary).
 */
async function runInitStep(
  projectRoot: string,
  guard: ReturnType<typeof defaultCodegraphInitGuard>,
  processRunner: CodegraphProcessRunner
): Promise<CodegraphPreflightResult | null> {
  // 1. init (best-effort). Upstream creates the `.codegraph/` dir; we
  //    stamp the peaks-loop marker afterwards so the NEXT dispatch hits
  //    the noop (skip-when-fresh) branch.
  try {
    const initResult = await executeCodegraphInvocation(
      createCodegraphInvocation({ subcommand: 'init', project: projectRoot }),
      processRunner
    );
    if (initResult.exitCode !== 0) {
      return {
        available: false,
        note: `codegraph init failed (exit ${String(initResult.exitCode)}): ${firstMeaningfulLine(initResult.stderr || initResult.stdout)}`
      };
    }
    try {
      // Upstream init creates `.codegraph/`; mkdir is a no-op in the real
      // path and lets the marker write succeed even when the runner is
      // faked (tests). Best-effort: failure must not undo the init.
      mkdirSync(guard.codegraphDir, { recursive: true });
      writeCodegraphMarker(guard.codegraphDir);
    } catch (error: unknown) {
      void error; // Best-effort: a marker-write failure must not undo the init.
    }
    // Upstream init just wrote its 99-rule default `exclude` template,
    // some of which block tracked source files. Without this, a fresh
    // clone is initialized HERE, by the first dispatch's preflight —
    // marker stamped over an incomplete index — and every later
    // `peaks codegraph init` hits `noop-already-peaks-loop`, so the
    // CLI's own self-heal becomes unreachable. Same shared helper, so
    // all three init landing sites behave identically.
    //
    // Never throws, and `reindex: false` because the index call below
    // covers the recovered files anyway.
    await repairCodegraphExcludeFromProject(projectRoot, processRunner, { reindex: false });
    return null;
  } catch (error) {
    return { available: false, note: `codegraph init unavailable: ${errorMessage(error)}` };
  }
}

async function runIndexStep(
  projectRoot: string,
  processRunner: CodegraphProcessRunner
): Promise<CodegraphPreflightResult | null> {
  // 2. index (best-effort).
  try {
    const indexResult = await executeCodegraphInvocation(
      createCodegraphInvocation({ subcommand: 'index', project: projectRoot, quiet: true }),
      processRunner
    );
    if (indexResult.exitCode !== 0) {
      return {
        available: false,
        note: `codegraph index failed (exit ${String(indexResult.exitCode)}): ${firstMeaningfulLine(indexResult.stderr || indexResult.stdout)}`
      };
    }
    return null;
  } catch (error) {
    return { available: false, note: `codegraph index unavailable: ${errorMessage(error)}` };
  }
}

export async function buildCodegraphPreflightBlock(
  projectRoot: string,
  runner?: CodegraphProcessRunner
): Promise<CodegraphPreflightResult> {
  const processRunner: CodegraphProcessRunner = runner ?? defaultCodegraphProcessRunner;
  const guard = defaultCodegraphInitGuard(projectRoot);

  if (guard.status === 'conflict-foreign-schema') {
    return {
      available: false,
      note: `codegraph unavailable: ${CODEGRAPH_DIR_NAME}/ exists with a non-peaks-loop schema and was not touched. Move or rename the foreign directory, then re-run \`peaks codegraph init\` to enable pre-dispatch structure reads.`
    };
  }

  // 'fresh' (no dir) OR a dangling peaks-loop dir (marker present, no
  // codegraph.db) → run init + index. An initialized peaks-loop dir
  // (`noop-already-peaks-loop` with codegraph.db) skips straight to read.
  if (guard.status === 'fresh' || !isCodegraphInitialized(projectRoot)) {
    const initFailure = await runInitStep(projectRoot, guard, processRunner);
    if (initFailure !== null) return initFailure;
    const indexFailure = await runIndexStep(projectRoot, processRunner);
    if (indexFailure !== null) return indexFailure;
  }
  // guard.status === 'noop-already-peaks-loop' with codegraph.db (or we
  // just initialized): the schema exists — do NOT re-index, go straight
  // to the bounded read.
  return readStructure(projectRoot, processRunner);
}
