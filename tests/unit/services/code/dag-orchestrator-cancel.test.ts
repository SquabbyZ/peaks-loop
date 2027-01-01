// tests/unit/services/code/dag-orchestrator-cancel.test.ts
//
// DAG cancellation propagation: the orchestrator aborts same-level in-flight
// siblings on the first non-done leaf, passes an AbortSignal context, bounds
// the post-abort grace with timeoutMs, and keeps the success path unchanged.
//
// Observation budget: CANCEL_TIME_BUDGET_MS = 2_000ms (exported by
// src/services/signal/cancel-handler.ts); default DAG cancel grace is 1_000ms.
//
// Dimensions covered: behavior, render.
// Omitted: integration (the orchestrator is pure; filesystem work is in other
// suites), a11y (no user-facing text surface).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  DagPlanError,
  runDag,
  runLayeredDag,
  runWaveWithArtifacts,
  type DagRunResult,
  type DispatchSpec,
  type PublicSurface,
  type SliceOutcome
} from '../../../../src/services/code/dag-orchestrator.js';
import type { DagRunContext } from '../../../../src/services/code/dag-orchestrator-types.js';
import type { SliceContract } from '../../../../src/services/dispatch/contract-store.js';
import {
  DEFAULT_WAVE_OPTIONS,
  type SliceDag,
  type Wave
} from '../../../../src/services/dispatch/slice-dag.js';

declareDimensions(
  'tests/unit/services/code/dag-orchestrator-cancel.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'the orchestrator is pure; fs/subprocess seams live elsewhere' },
    { dim: 'a11y', reason: 'results are structured lists and error messages, not UI text' }
  ]
);

const CANCEL_TIME_BUDGET_MS = 2_000;
const TIMEOUT_MS = 40;
const SESSION = 'sid-dag-cancel';

function surfaceOf(sliceId: string): PublicSurface {
  return { exports: [`e-${sliceId}`], types: [], publicSignatures: [] };
}

function contractOf(sliceId: string): SliceContract {
  return {
    sliceId,
    sessionId: SESSION,
    completedAt: '2026-12-19T08:00:00.000Z',
    exports: [`e-${sliceId}`],
    types: [],
    publicSignatures: [],
    contractHash: `hash-${sliceId}`
  };
}

function diamondDag(): SliceDag {
  return {
    nodes: [
      { id: 'A', role: 'rd' },
      { id: 'L1', role: 'qa' },
      { id: 'L2', role: 'qa' },
      { id: 'L3', role: 'qa' }
    ],
    edges: [
      { from: 'A', to: 'L1' },
      { from: 'A', to: 'L2' },
      { from: 'A', to: 'L3' }
    ]
  };
}

function chainDag(): SliceDag {
  return {
    nodes: [
      { id: 'A', role: 'rd' },
      { id: 'B', role: 'qa' }
    ],
    edges: [{ from: 'A', to: 'B' }]
  };
}

function runOptions(runner: (spec: DispatchSpec, context: DagRunContext) => Promise<SliceOutcome>) {
  const written: string[] = [];
  return {
    written,
    opts: {
      projectRoot: '/tmp/none',
      sessionId: SESSION,
      timeoutMs: TIMEOUT_MS,
      runSlice: runner,
      writeContractFn: (sliceId: string) => {
        written.push(sliceId);
        return contractOf(sliceId);
      }
    }
  };
}

describe('behavior — runDag cancel-on-fail propagation', () => {
  it('when a same-level leaf fails, should abort in-flight siblings and cancel them without contracts', async () => {
    // given: a diamond DAG where L1 fails at once and L2/L3 listen on the abort signal
    // when:  runDag runs the level with a short timeout budget
    // then:  L2/L3 see the same aborted signal, are cancelled and write no contract
    const signals: AbortSignal[] = [];
    const seen: Array<{ id: string; aborted: boolean }> = [];
    const runner = async (spec: DispatchSpec, context: DagRunContext): Promise<SliceOutcome> => {
      if (spec.sliceId === 'A') return { status: 'done', publicSurface: surfaceOf('A') };
      if (spec.sliceId === 'L1') return { status: 'failed', reason: 'boom' };
      signals.push(context.signal);
      return new Promise<SliceOutcome>((resolve) => {
        context.signal.addEventListener('abort', () => {
          seen.push({ id: spec.sliceId, aborted: context.signal.aborted });
          resolve({ status: 'cancelled' });
        });
      });
    };
    const { written, opts } = runOptions(runner);
    const startedAt = Date.now();
    const result: DagRunResult = await runDag(diamondDag(), opts);
    expect(Date.now() - startedAt).toBeLessThanOrEqual(CANCEL_TIME_BUDGET_MS);
    expect(signals).toHaveLength(2);
    expect(signals[0]).toBe(signals[1]);
    expect(signals[0]?.aborted).toBe(true);
    expect(seen.map((entry) => entry.id).sort()).toEqual(['L2', 'L3']);
    expect(seen.every((entry) => entry.aborted)).toBe(true);
    expect(result.completed).toEqual(['A']);
    expect(result.failed).toEqual([{ sliceId: 'L1', reason: 'boom' }]);
    expect(result.cancelled).toEqual(['L2', 'L3']);
    expect(written).toEqual(['A']);
  });

  it('when a sibling ignores the abort signal, should return after the grace window without hanging', async () => {
    // given: a layered DAG where L1 fails, L2 never settles and L3 reacts to abort
    // when:  runLayeredDag runs with timeoutMs as the cancel grace
    // then:  the call returns bounded, L2/L3 are cancelled and a late L2 done is ignored
    let resolveL2: (outcome: SliceOutcome) => void = () => undefined;
    const runner = async (spec: DispatchSpec, context: DagRunContext): Promise<SliceOutcome> => {
      if (spec.sliceId === 'A') return { status: 'done', publicSurface: surfaceOf('A') };
      if (spec.sliceId === 'L1') return { status: 'failed', reason: 'boom' };
      if (spec.sliceId === 'L2') {
        return new Promise<SliceOutcome>((resolve) => {
          resolveL2 = resolve;
        });
      }
      return new Promise<SliceOutcome>((resolve) => {
        context.signal.addEventListener('abort', () => resolve({ status: 'cancelled' }));
      });
    };
    const { written, opts } = runOptions(runner);
    const startedAt = Date.now();
    const result = await runLayeredDag(diamondDag(), opts);
    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeLessThan(CANCEL_TIME_BUDGET_MS);
    expect(elapsed).toBeGreaterThanOrEqual(TIMEOUT_MS - 10);
    expect(result.failed).toEqual([{ sliceId: 'L1', reason: 'boom' }]);
    expect(result.cancelled).toEqual(['L2', 'L3']);
    expect(result.completed).toEqual(['A']);
    expect(written).toEqual(['A']);
    resolveL2({ status: 'done', publicSurface: surfaceOf('L2') });
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    expect(written).toEqual(['A']);
    expect(result.completed).toEqual(['A']);
  }, 2_500);

  it('when a single leaf never responds, should time out with timeoutMs and cancel later levels', async () => {
    // given: a two-level DAG whose only first-level leaf never settles
    // when:  runDag runs with timeoutMs 40
    // then:  the leaf is aborted and cancelled, the second level never runs and the call returns
    const called: string[] = [];
    let leafSignal: AbortSignal | undefined;
    const runner = async (spec: DispatchSpec, context: DagRunContext): Promise<SliceOutcome> => {
      called.push(spec.sliceId);
      leafSignal = context.signal;
      return new Promise<SliceOutcome>(() => undefined);
    };
    const { written, opts } = runOptions(runner);
    const startedAt = Date.now();
    const result = await runDag(chainDag(), opts);
    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeLessThan(CANCEL_TIME_BUDGET_MS);
    expect(called).toEqual(['A']);
    expect(leafSignal?.aborted).toBe(true);
    expect(result.completed).toEqual([]);
    expect(result.failed).toEqual([]);
    expect(result.cancelled).toEqual(['A']);
    expect(written).toEqual([]);
  }, 2_500);
});

describe('behavior — runWaveWithArtifacts cancellation', () => {
  it('when a wave leaf fails, should abort the sibling, reject with DagPlanError and skip its contract', async () => {
    // given: a two-slice wave where s1 fails and s2 waits on the abort signal
    // when:  runWaveWithArtifacts runs with passArtifacts and a short timeout
    // then:  s2 sees the abort, the function rejects with the wave/slice error
    let s2Signal: AbortSignal | undefined;
    let s2Aborted = false;
    const runner = async (spec: DispatchSpec, context: DagRunContext): Promise<SliceOutcome> => {
      if (spec.sliceId === 's1') return { status: 'failed', reason: 'boom' };
      s2Signal = context.signal;
      return new Promise<SliceOutcome>((resolve) => {
        context.signal.addEventListener('abort', () => {
          s2Aborted = context.signal.aborted;
          resolve({ status: 'cancelled' });
        });
      });
    };
    const dag: SliceDag = {
      nodes: [
        { id: 's1', role: 'rd' },
        { id: 's2', role: 'qa' }
      ],
      edges: []
    };
    const wave: Wave = { waveIndex: 1, slices: ['s1', 's2'] };
    const startedAt = Date.now();
    let caught: unknown;
    try {
      await runWaveWithArtifacts(dag, wave, runner, {
        priorArtifacts: [],
        opts: { ...DEFAULT_WAVE_OPTIONS, passArtifacts: true, timeoutMs: TIMEOUT_MS }
      });
    } catch (error) {
      caught = error;
    }
    expect(Date.now() - startedAt).toBeLessThanOrEqual(CANCEL_TIME_BUDGET_MS);
    expect(caught).toBeInstanceOf(DagPlanError);
    expect((caught as Error).message).toBe('wave 1 aborted on slice s1: boom');
    expect(s2Signal).toBeDefined();
    expect(s2Signal?.aborted).toBe(true);
    expect(s2Aborted).toBe(true);
  }, 2_500);
});

describe('behavior — success paths stay unchanged', () => {
  it('when every leaf succeeds, should write contracts in level order and keep empty failure lists', async () => {
    // given: a diamond DAG with a runner that returns done for every slice
    // when:  runDag and runLayeredDag run it with timeoutMs set
    // then:  both report every slice completed, no failures and contracts in ready order
    const started: string[] = [];
    const runner = async (spec: DispatchSpec): Promise<SliceOutcome> => {
      started.push(spec.sliceId);
      await Promise.resolve();
      return { status: 'done', publicSurface: surfaceOf(spec.sliceId) };
    };
    for (const orchestrator of [runDag, runLayeredDag]) {
      started.length = 0;
      const { written, opts } = runOptions(runner);
      const result = await orchestrator(diamondDag(), opts);
      expect(result.completed).toEqual(['A', 'L1', 'L2', 'L3']);
      expect(result.failed).toEqual([]);
      expect(result.cancelled).toEqual([]);
      expect(written).toEqual(['A', 'L1', 'L2', 'L3']);
      expect(result.contracts.map((c) => c.sliceId)).toEqual(['A', 'L1', 'L2', 'L3']);
      expect(started).toHaveLength(4);
    }
  });

  it('when a wave succeeds with passArtifacts, should return the same artifact shape in wave order', async () => {
    // given: a two-slice wave with a runner returning a distinct surface per slice
    // when:  runWaveWithArtifacts runs with passArtifacts enabled
    // then:  the artifact carries completedLeaves in wave order and both contracts
    const dag: SliceDag = {
      nodes: [
        { id: 's1', role: 'rd' },
        { id: 's2', role: 'qa' }
      ],
      edges: []
    };
    const wave: Wave = { waveIndex: 2, slices: ['s1', 's2'] };
    const runner = async (spec: DispatchSpec): Promise<SliceOutcome> => ({
      status: 'done',
      publicSurface: surfaceOf(spec.sliceId)
    });
    const artifact = await runWaveWithArtifacts(dag, wave, runner, {
      priorArtifacts: [],
      opts: { ...DEFAULT_WAVE_OPTIONS, passArtifacts: true }
    });
    expect(artifact.waveIndex).toBe(2);
    expect(artifact.completedLeaves).toEqual(['s1', 's2']);
    expect(artifact.contracts).toEqual({
      s1: surfaceOf('s1'),
      s2: surfaceOf('s2')
    });
    expect(typeof artifact.passedAt).toBe('string');
    expect(Object.keys(artifact).sort()).toEqual([
      'completedLeaves',
      'contracts',
      'passedAt',
      'waveIndex'
    ]);
  });
});
