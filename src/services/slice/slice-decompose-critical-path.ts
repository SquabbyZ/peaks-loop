import type { DependencyEdge, WorkUnit } from './slice-decompose-types.js';
import type { CriticalPathResult } from './slice-decompose-state.js';

type Adjacency = Map<string, Array<{ to: string; weight: number }>>;

interface LongestPathPhase {
  readonly topoOrder: readonly string[];
  readonly dist: ReadonlyMap<string, number>;
  readonly prev: ReadonlyMap<string, string | null>;
}

/** Critical-path FSM: three sequential phases.
 *  1. `phaseTopoOrder` -- Kahn's algorithm with cycle-tolerance fallback.
 *  2. `phaseLongestDist` -- DP relaxation along the topo order.
 *  3. `phaseReconstruct` -- backtrack + aggregate metrics.
 *  Each phase has its own branch budget; the orchestrator stays linear. */
export function findCriticalPath(
  wus: readonly WorkUnit[],
  edges: readonly DependencyEdge[]
): CriticalPathResult {
  const locById = indexLocById(wus);
  const adj = buildForwardAdjacency(wus, edges, locById);
  const topoOrder = phaseTopoOrder(wus, adj);
  const { dist, prev } = phaseLongestDist(wus, adj, topoOrder, locById);
  return phaseReconstruct(wus, locById, { topoOrder, dist, prev });
}

function indexLocById(wus: readonly WorkUnit[]): Map<string, number> {
  const locById = new Map<string, number>();
  for (const wu of wus) {
    locById.set(wu.id, wu.loc);
  }
  return locById;
}

function buildForwardAdjacency(
  wus: readonly WorkUnit[],
  edges: readonly DependencyEdge[],
  locById: ReadonlyMap<string, number>
): Adjacency {
  const adj: Adjacency = new Map();
  for (const wu of wus) adj.set(wu.id, []);
  for (const e of edges) {
    const list = adj.get(e.from);
    if (list) list.push({ to: e.to, weight: locById.get(e.to) ?? 0 });
  }
  return adj;
}

function phaseTopoOrder(
  wus: readonly WorkUnit[],
  adj: ReadonlyMap<string, readonly { to: string; weight: number }[]>
): string[] {
  const indeg = computeIndegrees(wus, adj);
  const queue = seedQueue(indeg);
  const topoOrder = drainKahnQueue(queue, indeg, adj);
  appendCycleLeftovers(wus, topoOrder);
  return topoOrder;
}

function computeIndegrees(
  wus: readonly WorkUnit[],
  adj: ReadonlyMap<string, readonly { to: string; weight: number }[]>
): Map<string, number> {
  const indeg = new Map<string, number>();
  for (const wu of wus) indeg.set(wu.id, 0);
  for (const e of adj.values()) {
    for (const { to } of e) indeg.set(to, (indeg.get(to) ?? 0) + 1);
  }
  return indeg;
}

function seedQueue(indeg: ReadonlyMap<string, number>): string[] {
  const queue: string[] = [];
  for (const [id, d] of indeg) if (d === 0) queue.push(id);
  return queue;
}

function drainKahnQueue(
  queue: string[],
  indeg: Map<string, number>,
  adj: ReadonlyMap<string, readonly { to: string; weight: number }[]>
): string[] {
  const topoOrder: string[] = [];
  while (queue.length > 0) {
    const n = queue.shift() as string;
    topoOrder.push(n);
    for (const { to } of adj.get(n) ?? []) {
      indeg.set(to, (indeg.get(to) ?? 0) - 1);
      if (indeg.get(to) === 0) queue.push(to);
    }
  }
  return topoOrder;
}

/** Cycle-tolerance fallback: append any wu that didn't make it through Kahn. */
function appendCycleLeftovers(wus: readonly WorkUnit[], topoOrder: string[]): void {
  for (const wu of wus) if (!topoOrder.includes(wu.id)) topoOrder.push(wu.id);
}

function phaseLongestDist(
  wus: readonly WorkUnit[],
  adj: ReadonlyMap<string, readonly { to: string; weight: number }[]>,
  topoOrder: readonly string[],
  locById: ReadonlyMap<string, number>
): { dist: Map<string, number>; prev: Map<string, string | null> } {
  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();
  for (const wu of wus) {
    dist.set(wu.id, locById.get(wu.id) ?? 0);
    prev.set(wu.id, null);
  }
  for (const u of topoOrder) {
    for (const { to, weight } of adj.get(u) ?? []) {
      const newDist = (dist.get(u) ?? 0) + weight;
      if (newDist > (dist.get(to) ?? 0)) {
        dist.set(to, newDist);
        prev.set(to, u);
      }
    }
  }
  return { dist, prev };
}

function phaseReconstruct(
  wus: readonly WorkUnit[],
  locById: ReadonlyMap<string, number>,
  phase: LongestPathPhase
): CriticalPathResult {
  const { topoOrder, dist, prev } = phase;
  const endNode = pickEndNode(topoOrder, dist);
  const path = backtrackPath(endNode, prev);
  const totalLoc = path.reduce((sum, id) => sum + (locById.get(id) ?? 0), 0);
  const totalDeltaLoc = path.reduce((sum, id) => {
    const wu = wus.find((w) => w.id === id);
    return sum + (wu?.deltaLoc ?? wu?.loc ?? 0);
  }, 0);
  const edgeStrs = path.slice(0, -1).map((n, i) => `${n} -> ${path[i + 1] ?? ''}`);
  return {
    nodes: path,
    edges: edgeStrs,
    totalLoc,
    totalDeltaLoc,
    rationale: `Longest path by sum of LoC across the dependency DAG; ${path.length} work units, ${totalLoc} LoC summed`
  };
}

function pickEndNode(topoOrder: readonly string[], dist: ReadonlyMap<string, number>): string {
  let endNode = topoOrder[0] ?? '';
  let maxDist = -1;
  for (const [id, d] of dist) {
    if (d > maxDist) {
      maxDist = d;
      endNode = id;
    }
  }
  return endNode;
}

function backtrackPath(endNode: string, prev: ReadonlyMap<string, string | null>): string[] {
  const path: string[] = [];
  const seen = new Set<string>();
  let cur: string | null = endNode;
  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    path.unshift(cur);
    cur = prev.get(cur) ?? null;
  }
  return path;
}
