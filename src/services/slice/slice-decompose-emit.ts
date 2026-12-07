import type { DecompositionResult, ParallelBatch } from './slice-decompose-types.js';
import type { DecomposeState } from './slice-decompose-state.js';

/** Above this slice count, emit a hint to split the pick into sessions. */
const PICK_HINT_SLICE_THRESHOLD = 10;

export function buildDecompositionResult(
  state: DecomposeState,
  batchesWithEstimates: readonly ParallelBatch[]
): DecompositionResult {
  const { criticalPath, scc, minCut } = state;
  if (state.cgStatus === null || criticalPath === null || scc === null || minCut === null) {
    throw new Error('decomposeSlices FSM reached emit stage without completing prior stages');
  }

  const totalSlices = batchesWithEstimates.reduce((sum, b) => sum + b.slices.length, 0);
  const pickHint = buildPickHint(totalSlices);
  const codegraphEnvelope = buildCodegraphEnvelope(state);

  return {
    rid: state.rid,
    generatedAt: new Date().toISOString(),
    codegraph: codegraphEnvelope,
    workUnits: state.workUnits,
    dependencyDAG: { edges: state.depEdges },
    sccAnalysis: scc,
    criticalPath,
    minCutResult: minCut,
    parallelBatches: batchesWithEstimates,
    ...(pickHint !== undefined ? { pickHint } : {})
  };
}

function buildPickHint(totalSlices: number): string | undefined {
  if (totalSlices <= PICK_HINT_SLICE_THRESHOLD) return undefined;
  return `slice count is ${totalSlices} (>${PICK_HINT_SLICE_THRESHOLD}); split into multiple pick sessions for operator comfort`;
}

function buildCodegraphEnvelope(state: DecomposeState): {
  nodes: number;
  edges: number;
  dbMB: number;
  freshness: string;
  affectedCrossFile: boolean;
  note: string;
} {
  const cgStatus = state.cgStatus;
  if (cgStatus === null) {
    throw new Error('buildCodegraphEnvelope called before validate-codegraph stage');
  }
  return {
    nodes: cgStatus.nodes,
    edges: cgStatus.edges,
    dbMB: cgStatus.dbMB,
    freshness: cgStatus.freshness,
    affectedCrossFile: state.codegraphAffectedCrossFile,
    note: state.codegraphAffectedCrossFile
      ? 'cross-file dependents resolved via codegraph.affected'
      : 'codegraph.affected returned 0 cross-file dependents (v0.7.10 limitation); used real import edges'
  };
}
