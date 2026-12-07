import {
  hashDag,
  InvalidSliceDagError,
  topologicalLevels,
  validateDag,
  type SliceDag
} from '../dispatch/slice-dag.js';
import type { SliceContract } from '../dispatch/contract-store.js';
import { buildDispatchSpec } from './dag-orchestrator-prompt.js';
import {
  DagPlanError,
  type DispatchSpec,
  type PublicSurface,
  type SliceOutcome
} from './dag-orchestrator-types.js';

export interface DagDispatchState {
  completed: Set<string>;
  contracts: SliceContract[];
  failed: { sliceId: string; reason: string }[];
  cancelled: string[];
  inflight: Set<string>;
}

/** Validate the DAG and derive its topological levels + hash. Throws
 *  `DagPlanError` on a validation failure and rethrows anything else. */
export function planDag(dag: SliceDag) {
  try {
    validateDag(dag);
  } catch (err) {
    if (err instanceof InvalidSliceDagError) {
      throw new DagPlanError(err.message);
    }
    throw err;
  }
  return { levels: topologicalLevels(dag), dagHash: hashDag(dag) };
}

/**
 * Dispatch one topological level and fold its settled outcomes into `state`.
 * Returns `true` when the level had a failure (caller then breaks and rolls
 * back), `false` otherwise. An empty `ready` list is a no-op.
 */
export async function runDispatchLevel(input: {
  ready: readonly string[];
  dag: SliceDag;
  runner: (spec: DispatchSpec) => Promise<SliceOutcome>;
  writer: (sliceId: string, publicSurface: PublicSurface) => SliceContract;
  state: DagDispatchState;
}): Promise<boolean> {
  if (input.ready.length === 0) return false;
  for (const id of input.ready) input.state.inflight.add(id);

  const settled = await Promise.all(
    input.ready.map(async (sliceId) => {
      const spec = buildDispatchSpec(input.dag, sliceId, input.state.contracts);
      try {
        const outcome = await input.runner(spec);
        return { sliceId, outcome };
      } catch (err) {
        return {
          sliceId,
          outcome: { status: 'failed' as const, reason: (err as Error).message }
        };
      }
    })
  );

  let levelHasFailure = false;
  for (const { sliceId, outcome } of settled) {
    input.state.inflight.delete(sliceId);
    if (outcome.status === 'done') {
      input.state.completed.add(sliceId);
      const contract = input.writer(sliceId, outcome.publicSurface);
      input.state.contracts.push(contract);
    } else if (outcome.status === 'failed') {
      input.state.failed.push({ sliceId, reason: outcome.reason });
      levelHasFailure = true;
    } else {
      input.state.cancelled.push(sliceId);
      levelHasFailure = true;
    }
  }

  if (levelHasFailure) {
    for (const id of input.state.inflight) {
      input.state.cancelled.push(id);
      input.state.inflight.delete(id);
    }
  }
  return levelHasFailure;
}
