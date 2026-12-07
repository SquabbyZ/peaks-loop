/**
 * Slice Decomposition Service -- the 6-stage pure algorithm.
 *
 * See `.peaks/_runtime/2026-06-13-session-86d852/sc/slice-algorithm-design.md`
 * for the full spec, and `slice-decompose-types.ts` for all input/output
 * type contracts.
 *
 * Public surface (one exported function):
 *
 *   decomposeSlices(rid, prdMarkdown, projectRoot, options)
 *
 * Default runners (CLI-mode, real shell-outs):
 *
 *   defaultCodegraphRunner()  -- spawns `npx codegraph <cmd>`
 *   defaultImportEdgeRunner() -- reads source files for import statements
 *
 * Tests inject fakes via the `codegraphRunner` and `importEdgeRunner`
 * fields of `DecomposeOptions`.
 */

import { basename } from 'node:path';
import type {
  CodegraphRunner,
  DecomposeOptions,
  DecompositionResult,
  ImportEdgeRunner,
  ParallelBatch,
  WorkUnit
} from './slice-decompose-types.js';

export type { DecomposeOptions };

import { buildDependencyEdges } from './slice-decompose-import-edges.js';
import { findSCCs } from './slice-decompose-tarjan.js';
import { findCriticalPath } from './slice-decompose-critical-path.js';
import { findMinCut } from './slice-decompose-min-cut.js';
import { estimateSlice, partitionIntoBatches } from './slice-decompose-batches.js';
import { buildDecompositionResult } from './slice-decompose-emit.js';
import {
  createInitialState,
  type DecomposeStage,
  type DecomposeState,
  type Runners
} from './slice-decompose-state.js';
import { extractAcceptanceCriteria, resolveWorkUnits } from './slice-decompose-work-units.js';
import { defaultCodegraphRunner, defaultImportEdgeRunner } from './slice-decompose-runners.js';

// =====================================================================
// PUBLIC: decomposeSlices (FSM orchestrator over the 6-stage pipeline)
// =====================================================================

export async function decomposeSlices(
  rid: string,
  prdMarkdown: string,
  projectRoot: string,
  options: DecomposeOptions = {}
): Promise<DecompositionResult> {
  const runners = resolveRunners(options);
  const stageOrder: readonly DecomposeStage[] = [
    'validate-codegraph',
    'resolve-work-units',
    'build-dep-dag',
    'scc-critical-path',
    'min-cut',
    'partition-estimate-emit'
  ];
  const initial = createInitialState(rid, prdMarkdown, projectRoot, runners);
  const final = await runPipeline(initial, stageOrder);
  if (final.result === null) {
    throw new Error('decomposeSlices FSM completed without emitting a result');
  }
  return final.result;
}

async function runPipeline(
  state: DecomposeState,
  stages: readonly DecomposeStage[]
): Promise<DecomposeState> {
  let current = state;
  for (const stage of stages) {
    current = await runStage(current, stage);
  }
  return current;
}

async function runStage(state: DecomposeState, stage: DecomposeStage): Promise<DecomposeState> {
  switch (stage) {
    case 'validate-codegraph':
      return validateCodegraphStage(state);
    case 'resolve-work-units':
      return resolveWorkUnitsStage(state);
    case 'build-dep-dag':
      return buildDepDagStage(state);
    case 'scc-critical-path':
      return sccCriticalPathStage(state);
    case 'min-cut':
      return minCutStage(state);
    case 'partition-estimate-emit':
      return partitionEstimateEmitStage(state);
  }
}

function resolveRunners(options: DecomposeOptions): Runners {
  return {
    cg: options.codegraphRunner ?? defaultCodegraphRunner(),
    ier: options.importEdgeRunner ?? defaultImportEdgeRunner()
  };
}

// =====================================================================
// Stage 0: validate codegraph index
// =====================================================================

async function validateCodegraphStage(state: DecomposeState): Promise<DecomposeState> {
  const cgStatus = await state.runners.cg.status(state.projectRoot);
  if (!cgStatus.indexed) {
    throw new Error(
      'peaks codegraph not initialised on this project. ' +
        'Run `npx codegraph init` then `npx codegraph index` in ' +
        state.projectRoot +
        ' before invoking `peaks slice decompose`.'
    );
  }
  return { ...state, cgStatus };
}

// =====================================================================
// Stage 1: work-unit resolution
// =====================================================================

async function resolveWorkUnitsStage(state: DecomposeState): Promise<DecomposeState> {
  const acs = extractAcceptanceCriteria(state.prdMarkdown);
  const workUnits = await resolveWorkUnits(state.rid, acs, state.runners.cg, state.projectRoot);
  return { ...state, workUnits };
}

// =====================================================================
// Stage 2: dependency DAG
// =====================================================================

async function buildDepDagStage(state: DecomposeState): Promise<DecomposeState> {
  const fileSet = await collectFileSet(state.workUnits, state.runners.ier, state.projectRoot);
  const allFiles = Array.from(fileSet);
  const codegraphAffectedCrossFile = await probeCrossFileAffected(
    allFiles,
    state.runners.cg,
    state.projectRoot
  );
  const workUnits = applyImplicitWuFallback(state.workUnits, allFiles);
  const importEdges = await state.runners.ier.importsOf(state.projectRoot, allFiles);
  const depEdges = buildDependencyEdges(workUnits, importEdges, state.projectRoot);
  return { ...state, codegraphAffectedCrossFile, workUnits, depEdges };
}

async function collectFileSet(
  workUnits: readonly WorkUnit[],
  ier: ImportEdgeRunner,
  projectRoot: string
): Promise<Set<string>> {
  const explicitFiles = workUnits.flatMap((w) => w.files);
  const probeImports = await ier.importsOf(projectRoot, explicitFiles);
  const fileSet = new Set<string>(explicitFiles);
  for (const e of probeImports) {
    fileSet.add(e.from);
    fileSet.add(e.to);
  }
  return fileSet;
}

async function probeCrossFileAffected(
  allFiles: readonly string[],
  cg: CodegraphRunner,
  projectRoot: string
): Promise<boolean> {
  if (allFiles.length === 0) return false;
  try {
    const aff = await cg.affected(allFiles, projectRoot);
    return aff.totalDependentsTraversed > 0;
  } catch {
    return false;
  }
}

/** If no ACs but the import graph has files, create implicit WUs (one
 *  per file). This is the fallback path for the chain/diamond test
 *  cases. */
function applyImplicitWuFallback(
  workUnits: readonly WorkUnit[],
  allFiles: readonly string[]
): WorkUnit[] {
  if (workUnits.length > 0 || allFiles.length === 0) return [...workUnits];
  return allFiles.map((file, i) => ({
    id: `F${i + 1}`,
    label: basename(file),
    files: [file],
    loc: 110,
    testsAdded: 0,
    filePath: file,
    candidates: [`file:${file}`]
  }));
}

// =====================================================================
// Stage 3: Tarjan SCC + longest path
// =====================================================================

function sccCriticalPathStage(state: DecomposeState): DecomposeState {
  const nodeIds = state.workUnits.map((w) => w.id);
  const scc = findSCCs(nodeIds, state.depEdges);
  const criticalPath = findCriticalPath(state.workUnits, state.depEdges);
  return { ...state, scc, criticalPath };
}

// =====================================================================
// Stage 4: Min-cut
// =====================================================================

function minCutStage(state: DecomposeState): DecomposeState {
  if (state.criticalPath === null) return state;
  const minCut = findMinCut(state.workUnits, state.depEdges, state.criticalPath);
  return { ...state, minCut };
}

// =====================================================================
// Stage 5+6: Estimate + Partition + Emit
// =====================================================================

function partitionEstimateEmitStage(state: DecomposeState): DecomposeState {
  if (state.criticalPath === null) return state;
  const parallelBatches = partitionIntoBatches(state.workUnits, state.depEdges);
  const batchesWithEstimates: readonly ParallelBatch[] = parallelBatches.map((b) => ({
    ...b,
    slices: b.slices.map((s) => ({
      ...s,
      estimate: estimateSlice(s)
    }))
  }));
  const result = buildDecompositionResult(state, batchesWithEstimates);
  return { ...state, batchesWithEstimates, result };
}

// Re-export the 3 default runner factories so external callers (CLI,
// tests) keep importing from this module unchanged. The runners
// (CLI-mode, real shell-outs) live in the sibling
// `slice-decompose-runners.ts` module — see v2.18.3 file-split for
// the rationale. Function signatures and behaviour are unchanged
// (verbatim move).
export { defaultCodegraphRunner, defaultImportEdgeRunner } from './slice-decompose-runners.js';
