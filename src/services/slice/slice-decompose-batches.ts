import { calibrate } from './calibration-store.js';
import type {
  DependencyEdge,
  ParallelBatch,
  SliceCandidate,
  WorkUnit
} from './slice-decompose-types.js';

export function estimateSlice(slice: SliceCandidate): SliceCandidate['estimate'] {
  const sampleSize = 0;
  const complexitySum = 0;
  return calibrate(complexitySum, slice.estimate.testCount, slice.estimate.locSum, sampleSize);
}

export function partitionIntoBatches(
  wus: readonly WorkUnit[],
  edges: readonly DependencyEdge[]
): ParallelBatch[] {
  if (wus.length === 0) return [];
  const upstream = computeUpstream(wus, edges);
  return runBatchScheduler(wus, upstream);
}

/** Build reverse adjacency: id → list of upstream wu ids that depend on it. */
function computeUpstream(
  wus: readonly WorkUnit[],
  edges: readonly DependencyEdge[]
): Map<string, string[]> {
  const upstream = new Map<string, string[]>();
  for (const wu of wus) upstream.set(wu.id, []);
  for (const e of edges) {
    const list = upstream.get(e.to);
    if (list && !list.includes(e.from)) list.push(e.from);
  }
  return upstream;
}

/** Iterate Kahn-style batches until every wu is placed. The seed
 *  batch contains all wus with no upstream; subsequent batches pick
 *  the wus whose upstream is fully placed. */
function runBatchScheduler(
  wus: readonly WorkUnit[],
  upstream: ReadonlyMap<string, readonly string[]>
): ParallelBatch[] {
  const placed = new Set<string>();
  const batches: ParallelBatch[] = [];

  const seedIds = wus.filter((wu) => (upstream.get(wu.id) ?? []).length === 0).map((wu) => wu.id);
  batches.push(materialiseBatch(1, [], seedIds, wus));
  for (const id of seedIds) placed.add(id);

  let batchNum = 2;
  let prevBatchNums: number[] = [1];
  while (placed.size < wus.length) {
    const ready = pickReadyBatch(wus, upstream, placed);
    batches.push(materialiseBatch(batchNum, prevBatchNums, ready, wus));
    for (const id of ready) placed.add(id);
    prevBatchNums = [batchNum];
    batchNum++;
  }
  return batches;
}

function pickReadyBatch(
  wus: readonly WorkUnit[],
  upstream: ReadonlyMap<string, readonly string[]>,
  placed: ReadonlySet<string>
): string[] {
  const ready: string[] = [];
  for (const wu of wus) {
    if (placed.has(wu.id)) continue;
    const ups = upstream.get(wu.id) ?? [];
    if (ups.every((u) => placed.has(u))) {
      ready.push(wu.id);
    }
  }
  if (ready.length > 0) return ready;
  // Fallback: pick whatever is unplaced (shouldn't happen on a valid DAG,
  // but keeps the loop total when cycles sneak through).
  for (const wu of wus) {
    if (!placed.has(wu.id)) ready.push(wu.id);
  }
  return ready;
}

function materialiseBatch(
  batchNum: number,
  dependsOn: readonly number[],
  ids: readonly string[],
  wus: readonly WorkUnit[]
): ParallelBatch {
  const byId = new Map(wus.map((wu) => [wu.id, wu] as const));
  const slices = ids.flatMap((id) => {
    const wu = byId.get(id);
    return wu === undefined ? [] : [wuToSlice(wu)];
  });
  return {
    batch: batchNum,
    dependsOn: [...dependsOn],
    slices,
    parallelizableWithinBatch: ids.length > 1
  };
}

function wuToSlice(wu: WorkUnit): SliceCandidate {
  return {
    rid: `${wu.id}-slice`,
    label: wu.label,
    files: wu.files,
    estimate: {
      complexitySum: 0,
      testCount: wu.testsAdded,
      locSum: wu.loc,
      minutesP50: 0,
      minutesP90: 0,
      confidence: 'low',
      rationale: 'preliminary; replaced by calibrate() in estimateSlice'
    },
    semanticAnchor: `file:${wu.filePath}`
  };
}
