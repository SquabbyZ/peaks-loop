import type {
  DependencyEdge,
  MinCutEdge,
  MinCutPartition,
  MinCutResult,
  WorkUnit
} from './slice-decompose-types.js';
import type { CriticalPathResult } from './slice-decompose-state.js';

/** Edges below this weight are eligible for the v1 simplified cut. */
const MIN_CUT_WEIGHT_THRESHOLD = 0.5;

export function findMinCut(
  wus: readonly WorkUnit[],
  edges: readonly DependencyEdge[],
  criticalPath: Pick<CriticalPathResult, 'nodes'>
): MinCutResult {
  const cpSet = new Set(criticalPath.nodes);

  const nonCpEdges = edges.filter((e) => !cpSet.has(e.from) || !cpSet.has(e.to));
  const sorted = [...nonCpEdges].sort((a, b) => a.weight - b.weight);
  const cutSet: MinCutEdge[] = sorted.filter((e) => e.weight < MIN_CUT_WEIGHT_THRESHOLD);

  const partitions: MinCutPartition[] = [];
  partitions.push({ name: 'critical-path', nodes: criticalPath.nodes });

  // For v1, just label every non-CP WU as its own parallel partition
  const remaining = Array.from(new Set(wus.map((w) => w.id).filter((id) => !cpSet.has(id))));
  let parallelIdx = 1;
  for (const id of remaining) {
    partitions.push({ name: `parallel-${parallelIdx++}`, nodes: [id] });
  }
  if (remaining.length === 0) {
    partitions.push({ name: 'parallel-empty', nodes: [] });
  }

  return {
    algorithm:
      'v1 simplified min-cut: lowest-weight non-critical-path edges; full Stoer-Wagner in v2',
    cutEdges: cutSet.map((e) => ({
      from: e.from,
      to: e.to,
      kind: e.kind,
      weight: e.weight,
      isSemantic: e.isSemantic,
      confidence: e.confidence
    })),
    partitions
  };
}
