import {
  hashDag,
  InvalidSliceDagError,
  topologicalLevels,
  validateDag,
  type SliceDag
} from '../dispatch/slice-dag.js';
import type { SliceContract } from '../dispatch/contract-store.js';
import { buildDispatchSpec } from './dag-orchestrator-prompt.js';
import { runCancelableLevel } from './dag-cancel.js';
import {
  DagPlanError,
  type PublicSurface,
  type SliceOutcome,
  type WaveRunner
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
  runner: WaveRunner;
  writer: (sliceId: string, publicSurface: PublicSurface) => SliceContract;
  state: DagDispatchState;
  timeoutMs?: number;
}): Promise<boolean> {
  if (input.ready.length === 0) return false;
  for (const id of input.ready) input.state.inflight.add(id);

  const level = await runCancelableLevel({
    sliceIds: input.ready,
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    run: (sliceId, context): Promise<SliceOutcome> =>
      input.runner(buildDispatchSpec(input.dag, sliceId, input.state.contracts), context)
  });

  let levelHasFailure = false;
  for (const sliceId of input.ready) {
    input.state.inflight.delete(sliceId);
    const outcome = level.outcomes.get(sliceId) ?? { status: 'cancelled' as const };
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
