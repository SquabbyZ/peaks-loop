import { ok } from 'peaks-loop-shared/result';

import type { SubAgentToolCall } from '../../services/dispatch/sub-agent-dispatcher.js';
import type { SliceDag } from '../../services/dispatch/slice-dag.js';
import type { SliceComplexity } from '../../services/dispatch/slice-dag-types.js';
import {
  chunkWaves,
  memoryWarning,
  type MemoryAssessment
} from '../../services/dispatch/dispatch-waves.js';
import type { HandoffPromptInfo } from './dispatch-handoff-mode.js';

/** The `--max-concurrent` addendum: the cap plus the machine it was sized on. */
export type DagConcurrency = {
  readonly maxConcurrent: number;
  readonly system: MemoryAssessment;
};

/** Everything the `--from-dag` success envelope reports, already resolved. */
export type DagEnvelopeInput = {
  readonly role: string;
  readonly ide: string;
  readonly fromDag: string;
  readonly batchId: string;
  readonly levelsTotal: number;
  readonly emittedSliceIds: readonly string[];
  readonly emittedToolCalls: readonly SubAgentToolCall[];
  /** Per emitted slice, the criterion ids the system put into its prompt. */
  readonly appliedCriteria: Record<string, readonly string[]>;
  readonly firstLevelWaves: unknown;
  readonly existingContractCount: number;
  readonly dag: SliceDag;
  readonly isSliceComplexity: (value: string) => value is SliceComplexity;
  readonly lane?: 'fast';
  /** Always sampled: the memory advice is offered with and without the flag. */
  readonly memory: MemoryAssessment;
  /** Present only when `--max-concurrent` was passed; absent keeps the old bytes. */
  readonly concurrency?: DagConcurrency;
  /** v0.4: per-slice handoff metadata; absent without `--from-handoff`. */
  readonly handoffs?: Record<string, HandoffPromptInfo>;
};

/** Consecutive chunks of the emitted first level, one entry per wave. */
function planConcurrencyWaves(
  toolCalls: readonly SubAgentToolCall[],
  sliceIds: readonly string[],
  maxConcurrent: number
) {
  let offset = 0;
  return chunkWaves(toolCalls, maxConcurrent).map((chunk, waveIndex) => {
    const start = offset;
    offset += chunk.length;
    return {
      waveIndex,
      slices: sliceIds.slice(start, start + chunk.length),
      toolCallIndexes: chunk.map((_, index) => start + index)
    };
  });
}

/**
 * Per-slice scheduling metadata (foundation / upstreamSync / complexity) for
 * the level-1 slices the envelope surfaces.
 */
function sliceMetaFor(
  ids: readonly string[],
  dag: SliceDag,
  isSliceComplexity: (value: string) => value is SliceComplexity
) {
  return ids.map((id) => {
    const node = dag.nodes.find((n) => n.id === id);
    return {
      id,
      foundation: node?.foundation === true,
      upstreamSync: node?.upstreamSync === true,
      complexity:
        node?.complexity !== undefined && isSliceComplexity(node.complexity)
          ? node.complexity
          : null
    };
  });
}

/** The `--max-concurrent` addendum, or an empty spread source when absent. */
function concurrencyFields(
  toolCalls: readonly SubAgentToolCall[],
  sliceIds: readonly string[],
  concurrency: DagConcurrency | undefined
): Record<string, unknown> {
  if (concurrency === undefined) return {};
  return {
    waves: planConcurrencyWaves(toolCalls, sliceIds, concurrency.maxConcurrent),
    maxConcurrent: concurrency.maxConcurrent,
    system: concurrency.system
  };
}

/** The `notices` lines the envelope has always carried. */
function envelopeNotices(existingContractCount: number): string[] {
  return [
    'MVP (1.2) plans the first level via runLayeredDag orchestrator (cancel-on-fail path active); the LLM drives subsequent levels by re-invoking this command after contract writes.',
    existingContractCount > 0
      ? `Injected ${existingContractCount} upstream contract(s) into downstream-level prompts via formatContractInjection.`
      : 'No upstream contracts found; first-level prompts have empty ancestor blocks.'
  ];
}

/** The `ok('sub-agent.dispatch', …)` envelope for a completed `--from-dag` run. */
export function buildDagSuccessEnvelope(input: DagEnvelopeInput) {
  const {
    role,
    ide,
    fromDag,
    batchId,
    levelsTotal,
    emittedSliceIds,
    emittedToolCalls,
    appliedCriteria,
    firstLevelWaves,
    existingContractCount,
    dag,
    isSliceComplexity,
    lane,
    concurrency,
    handoffs,
    memory
  } = input;
  const dispatchCount = emittedSliceIds.length;
  const nextActions = dagNextActions(lane, fromDag, { memory, concurrency }, dispatchCount);
  return ok(
    'sub-agent.dispatch',
    {
      envelopeVersion: '2.1.0',
      role,
      ide,
      fromDag,
      batchId,
      dispatchCount,
      levelsTotal,
      firstLevel: emittedSliceIds,
      firstLevelWaves,
      toolCalls: emittedToolCalls,
      appliedCriteria,
      existingContractCount,
      expectedCompletionSeconds: 60,
      artifactsPublicPaths: [],
      orchestratorVisibleHint: `⏳ Spawning ${dispatchCount} sub-agents via Task tool from DAG ${fromDag}, batch-id=${batchId} (ETA ~60s)`,
      sliceMeta: sliceMetaFor(emittedSliceIds, dag, isSliceComplexity),
      ...(lane !== undefined ? { lane } : {}),
      ...concurrencyFields(emittedToolCalls, emittedSliceIds, concurrency),
      ...(handoffs !== undefined ? { handoffs } : {}),
      nextActions
    },
    concurrency === undefined ? [] : warningFor(concurrency.system.freeMemMb),
    envelopeNotices(existingContractCount)
  );
}

/**
 * The assessment plus the requested cap, as one value so the advice function
 * keeps a small parameter list.
 */
type DagAdvice = {
  readonly memory: MemoryAssessment;
  readonly concurrency: DagConcurrency | undefined;
};

/**
 * The next actions a `--from-dag` envelope advertises. The fast lane writes no
 * artifact contract, so it points at `verify-files` instead of contract writes;
 * every other run keeps the pre-existing contract-writing pair byte-identical.
 * A `--max-concurrent` run whose level needs more than one wave adds the
 * wave-0-first instruction, and a host under memory pressure adds the decision.
 */
function dagNextActions(
  lane: 'fast' | undefined,
  fromDag: string,
  advice: DagAdvice,
  dispatchCount: number
): string[] {
  const actions = baseNextActions(lane, fromDag);
  const waveAction = waveSplitAction(fromDag, advice.concurrency, dispatchCount);
  if (waveAction !== null) actions.push(waveAction);
  const memoryAction = memoryDecisionAction(advice.memory, advice.concurrency?.maxConcurrent);
  if (memoryAction !== null) actions.push(memoryAction);
  return actions;
}

/** The wave-0-first instruction when the level overflows the requested cap. */
function waveSplitAction(
  fromDag: string,
  concurrency: DagConcurrency | undefined,
  dispatchCount: number
): string | null {
  if (concurrency === undefined || dispatchCount <= concurrency.maxConcurrent) return null;
  return `The level has more toolCalls than --max-concurrent ${concurrency.maxConcurrent}: run wave 0 first, then re-invoke \`peaks sub-agent dispatch --from-dag ${fromDag}\` with the same batch-id for the rest.`;
}

/**
 * The operator decision a non-ok assessment asks for, or `null` when the
 * requested cap already respects the host. Advice, never a refusal, and the
 * user — not the CLI — decides whether to free memory or keep the wave size.
 */
function memoryDecisionAction(
  memory: MemoryAssessment,
  requestedMaxConcurrent: number | undefined
): string | null {
  if (requestedMaxConcurrent !== undefined) {
    if (requestedMaxConcurrent <= memory.suggestedMaxConcurrent) return null;
    return `--max-concurrent ${requestedMaxConcurrent} exceeds the ${memory.suggestedMaxConcurrent} this ${memory.pressure} host suggests: ask the user whether to free memory and re-run with a higher cap, or accept ${requestedMaxConcurrent}.`;
  }
  if (memory.pressure === 'ok') return null;
  return `Memory pressure is ${memory.pressure}; this host suggests --max-concurrent ${memory.suggestedMaxConcurrent}. Ask the user whether to free memory and re-run with a higher cap, or keep this wave size.`;
}

/** The envelope warnings: the memory advice, when the floor is breached. */
function warningFor(freeMemMb: number): string[] {
  const warning = memoryWarning(freeMemMb);
  return warning === null ? [] : [warning];
}

function baseNextActions(lane: 'fast' | undefined, fromDag: string): string[] {
  if (lane === 'fast') {
    return [
      'Execute each toolCall in your IDE. The fast lane writes no rid, no artifact contract and no worktree lease.',
      `After the run, prove the writes stayed inside the declared union: \`peaks sub-agent verify-files --dag ${fromDag} --project . --json\`. Any file in outside[] aborts the merge.`
    ];
  }
  return [
    'Execute each toolCall in your IDE; on completion, write the slice contract to .peaks/_runtime/<sid>/dispatch/contracts/<slice-id>.json.',
    'Re-invoke `peaks sub-agent dispatch --from-dag <file>` with the same batch-id to advance to the next level once all current-level slices have written contracts.'
  ];
}
