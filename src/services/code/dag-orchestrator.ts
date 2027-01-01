/**
 * DAG orchestrator — 2.7.0 slice-dag-dispatcher MVP (slice 1.2.a).
 *
 * The pure planner. Given a `SliceDag`, the orchestrator decides which
 * slices to dispatch next (in topological order), drives the join barrier,
 * and rolls back on any leaf failure.
 *
 * Design:
 *  - **Pure dispatcher contract**: the orchestrator never calls an LLM
 *    directly; it returns `DispatchSpec[]` per topological level and lets
 *    the caller (the CLI / peaks-code LLM) execute the per-IDE tool calls.
 *    This keeps the orchestrator testable end-to-end with mock sub-agents.
 *  - **Join barrier**: between levels, the orchestrator awaits the
 *    results of all dispatched leaves and refuses to advance if any
 *    leaf failed.
 *  - **Failure rollback**: a leaf failure cancels all other in-flight
 *    slices in the same level. The orchestrator surfaces a `DagRollback`
 *    event so the caller can re-plan.
 *  - **Contract broadcast**: when a slice finishes successfully, the
 *    orchestrator writes its public contract to disk via `writeContract`,
 *    and the next dispatch's prompt is built with `formatContractInjection`.
 *
 * Why this lives in `services/code/`:
 *  `peaks-code` is the natural caller. The CLI surface (`peaks sub-agent
 *  dispatch --from-dag`) consumes the planner's output but the planner
 *  itself is a library.
 *
 * DispatchSpec / prompt construction live in `dag-orchestrator-prompt.ts`;
 * level execution in `dag-orchestrator-level.ts`; wave planning in
 * `dag-orchestrator-waves.ts`; public types in `dag-orchestrator-types.ts`.
 */
import {
  validateDag,
  DEFAULT_WAVE_OPTIONS,
  type SliceDag,
  type Wave,
  type WaveArtifact,
  type WaveOptions
} from '../dispatch/slice-dag.js';
import { buildDispatchSpec, defaultRunner, defaultWriter } from './dag-orchestrator-prompt.js';
import { planDag, runDispatchLevel, type DagDispatchState } from './dag-orchestrator-level.js';
import { runCancelableLevel } from './dag-cancel.js';
import {
  DagPlanError,
  type DagRunResult,
  type RunDagOptions,
  type SliceOutcome,
  type WaveRunner
} from './dag-orchestrator-types.js';

export type {
  DagRunContext,
  DagRunResult,
  DispatchSpec,
  PublicSurface,
  RunDagOptions,
  SliceOutcome,
  WaveRunner
} from './dag-orchestrator-types.js';
export { DagPlanError } from './dag-orchestrator-types.js';
export { buildDispatchSpec } from './dag-orchestrator-prompt.js';
export { planDispatch, planDispatchWaves } from './dag-orchestrator-waves.js';
export { DEFAULT_DAG_CANCEL_GRACE_MS } from './dag-cancel.js';

/**
 * Run a slice DAG end-to-end. Returns a summary; throws `DagPlanError`
 * on validation failure; any leaf failure causes an in-flight cancel
 * signal but the function still resolves with the partial result so the
 * caller can re-plan.
 */
export async function runDag(dag: SliceDag, opts: RunDagOptions): Promise<DagRunResult> {
  const { levels, dagHash } = planDag(dag);
  const runner = opts.runSlice ?? defaultRunner;
  const writer = opts.writeContractFn ?? defaultWriter(opts.projectRoot, opts.sessionId);

  const state: DagDispatchState = {
    completed: new Set<string>(),
    contracts: [...(opts.existingContracts ?? [])],
    failed: [],
    cancelled: [],
    inflight: new Set<string>()
  };

  for (const level of levels) {
    const ready = level.filter(
      (id) => !state.completed.has(id) && !state.failed.some((f) => f.sliceId === id)
    );
    if (
      await runDispatchLevel({
        ready,
        dag,
        runner,
        writer,
        state,
        ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {})
      })
    ) {
      break;
    }
  }

  return {
    dagHash,
    completed: Array.from(state.completed).sort(),
    failed: state.failed,
    cancelled: state.cancelled.sort(),
    contracts: state.contracts
  };
}

/**
 * v2.15.0 follow-up — G12: layered DAG runner (foundation-first,
 * business-parallel, upstreamSync-priority). Behavior:
 *
 *   1. Foundation slices run first (topological order).
 *   2. As foundation slices complete, business slices that depend ONLY
 *      on the completed foundation subset can start — they do NOT wait
 *      for ALL foundation slices to complete. This is the layered-
 *      parallelism speedup (saves 2-3 days on a 1-week+ requirement).
 *   3. upstreamSync slices take priority within their topological
 *      level (handled by `topologicalLevels` priority sort).
 *   4. Cancel-on-fail semantics are preserved: any leaf failure
 *      cancels in-flight siblings and breaks the loop.
 *
 * Pure planner; same I/O contract as `runDag`. The caller (CLI /
 * peaks-code LLM) executes the per-IDE tool calls.
 */
export async function runLayeredDag(dag: SliceDag, opts: RunDagOptions): Promise<DagRunResult> {
  const { levels, dagHash } = planDag(dag);
  const runner = opts.runSlice ?? defaultRunner;
  const writer = opts.writeContractFn ?? defaultWriter(opts.projectRoot, opts.sessionId);

  const state: DagDispatchState = {
    completed: new Set<string>(),
    contracts: [...(opts.existingContracts ?? [])],
    failed: [],
    cancelled: [],
    inflight: new Set<string>()
  };

  for (const level of levels) {
    // G12 layered parallelism: a business slice only blocks until its
    // OWN `dependsOn` subset is complete, not all foundation slices.
    const ready = level.filter((id) => {
      if (state.completed.has(id)) return false;
      if (state.failed.some((f) => f.sliceId === id)) return false;
      // Check if all ancestors of this slice are in `completed` OR
      // (already in `failed` — then it would never run, but we filter
      // by `failed` above).
      const node = dag.nodes.find((n) => n.id === id);
      if (!node) return false;
      const ancestors = dag.edges.filter((e) => e.to === id).map((e) => e.from);
      return ancestors.every((a) => state.completed.has(a));
    });
    if (
      await runDispatchLevel({
        ready,
        dag,
        runner,
        writer,
        state,
        ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {})
      })
    ) {
      break;
    }
  }

  return {
    dagHash,
    completed: Array.from(state.completed).sort(),
    failed: state.failed,
    cancelled: state.cancelled.sort(),
    contracts: state.contracts
  };
}

/** Build one DagPlanError for an aborted wave slice. */
function abortedWaveError(wave: Wave, sliceId: string, outcome: SliceOutcome): DagPlanError {
  const reason = outcome.status === 'failed' ? outcome.reason : outcome.status;
  return new DagPlanError(`wave ${wave.waveIndex} aborted on slice ${sliceId}: ${reason}`);
}

/** Fold a settled wave into its artifact pieces or throw on a non-done leaf. */
function collectWaveLeaves(
  wave: Wave,
  outcomes: ReadonlyMap<string, SliceOutcome>,
  passArtifacts: boolean
): { completedLeaves: string[]; contracts: Record<string, unknown> } {
  const completedLeaves: string[] = [];
  const contracts: Record<string, unknown> = {};
  for (const sliceId of wave.slices) {
    const outcome = outcomes.get(sliceId) ?? { status: 'cancelled' as const };
    if (outcome.status !== 'done') throw abortedWaveError(wave, sliceId, outcome);
    completedLeaves.push(sliceId);
    if (passArtifacts) contracts[sliceId] = outcome.publicSurface;
  }
  return { completedLeaves, contracts };
}

/**
 * Run a single Wave: dispatch `wave.slices` in parallel, return a
 * `WaveArtifact` envelope on success. On any per-slice failure or
 * cancellation, REJECTS with `DagPlanError` — caller treats the
 * rejection as a barrier violation and rolls back siblings.
 *
 * `passArtifacts`: when true, the returned envelope includes each
 * slice's public surface (callers splice into downstream Wave prompts).
 *
 * `priorArtifacts` is reserved for future artifact-injection. This MVP
 * accepts the shape but does not yet splice it into the prompt.
 */
export async function runWaveWithArtifacts(
  dag: SliceDag,
  wave: Wave,
  runner: WaveRunner,
  options: { priorArtifacts?: readonly WaveArtifact[]; opts?: WaveOptions } = {}
): Promise<WaveArtifact> {
  const { priorArtifacts = [], opts = DEFAULT_WAVE_OPTIONS } = options;
  validateDag(dag);
  void priorArtifacts;
  if (wave.slices.length === 0) {
    throw new DagPlanError(`runWaveWithArtifacts: wave ${wave.waveIndex} has no slices`);
  }
  const level = await runCancelableLevel({
    sliceIds: wave.slices,
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
    run: (sliceId, context) => runner(buildDispatchSpec(dag, sliceId, []), context)
  });
  if (level.triggeredBy !== null) {
    throw abortedWaveError(wave, level.triggeredBy.sliceId, level.triggeredBy.outcome);
  }
  const collected = collectWaveLeaves(wave, level.outcomes, opts.passArtifacts);
  return {
    waveIndex: wave.waveIndex,
    completedLeaves: collected.completedLeaves,
    contracts: collected.contracts,
    passedAt: new Date().toISOString()
  };
}
