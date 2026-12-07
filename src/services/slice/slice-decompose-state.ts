import type {
  CodegraphRunner,
  DecompositionResult,
  DependencyEdge,
  ImportEdgeRunner,
  MinCutResult,
  ParallelBatch,
  SccAnalysis,
  WorkUnit
} from './slice-decompose-types.js';

/** FSM stages for the slice-decompose pipeline. The orchestrator
 *  (`decomposeSlices`) dispatches each stage in strict order; each
 *  stage reads its predecessor's output and produces one new output. */
export type DecomposeStage =
  | 'validate-codegraph'
  | 'resolve-work-units'
  | 'build-dep-dag'
  | 'scc-critical-path'
  | 'min-cut'
  | 'partition-estimate-emit';

/** The critical path computed by the SCC/critical-path stage. */
export interface CriticalPathResult {
  nodes: readonly string[];
  edges: readonly string[];
  totalLoc: number;
  totalDeltaLoc: number;
  rationale: string;
}

/** The injected shell-out runners for codegraph and import-edge reads. */
export interface Runners {
  cg: CodegraphRunner;
  ier: ImportEdgeRunner;
}

/** Mutable FSM state threaded through every stage. Each stage mutates
 *  only the slots it owns; downstream stages read what they need. */
export interface DecomposeState {
  rid: string;
  prdMarkdown: string;
  projectRoot: string;
  runners: Runners;
  cgStatus: Awaited<ReturnType<CodegraphRunner['status']>> | null;
  workUnits: WorkUnit[];
  depEdges: DependencyEdge[];
  codegraphAffectedCrossFile: boolean;
  scc: SccAnalysis | null;
  criticalPath: CriticalPathResult | null;
  minCut: MinCutResult | null;
  batchesWithEstimates: readonly ParallelBatch[];
  result: DecompositionResult | null;
}

export function createInitialState(
  rid: string,
  prdMarkdown: string,
  projectRoot: string,
  runners: Runners
): DecomposeState {
  return {
    rid,
    prdMarkdown,
    projectRoot,
    runners,
    cgStatus: null,
    workUnits: [],
    depEdges: [],
    codegraphAffectedCrossFile: false,
    scc: null,
    criticalPath: null,
    minCut: null,
    batchesWithEstimates: [],
    result: null
  };
}
