// tests/unit/services/code/dag-orchestrator-branches.test.ts
//
// Branch coverage for `dag-orchestrator.ts`: default runner/writer fallbacks,
// existing contract carry-over, validation wrapping, wave default options,
// artifact-pass on/off, empty-wave refusal and cancelled-leaf wave errors.
//
// Dimensions covered:
//   - behavior:    orchestration results, defaults and error messages
//   - integration: default contract writer against a temp project root
//   - render:      DagPlanError messages and artifact envelopes
//
// Omitted:
//   - a11y: results are structured lists and error messages, not UI text

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  DagPlanError,
  runDag,
  runLayeredDag,
  runWaveWithArtifacts,
  type DagRunContext,
  type DispatchSpec,
  type PublicSurface,
  type SliceOutcome
} from '../../../../src/services/code/dag-orchestrator.js';
import {
  contractPath,
  type SliceContract
} from '../../../../src/services/dispatch/contract-store.js';
import {
  DEFAULT_WAVE_OPTIONS,
  InvalidSliceDagError,
  type SliceDag,
  type Wave
} from '../../../../src/services/dispatch/slice-dag.js';

declareDimensions(
  'tests/unit/services/code/dag-orchestrator-branches.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'results are structured lists and error messages, not UI text' }]
);

const SESSION = 'sid-dag-branches';
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function workspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-dag-branches-'));
  roots.push(root);
  return root;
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

function surfaceOf(sliceId: string): PublicSurface {
  return { exports: [`e-${sliceId}`], types: [], publicSignatures: [] };
}

function contractOf(sliceId: string, broadcastTo?: readonly string[]): SliceContract {
  return {
    sliceId,
    sessionId: SESSION,
    completedAt: '2026-12-22T00:00:00.000Z',
    exports: [`e-${sliceId}`],
    types: [],
    publicSignatures: [],
    contractHash: `hash-${sliceId}`,
    ...(broadcastTo === undefined ? {} : { broadcastTo })
  };
}

function doneRunner(spec: DispatchSpec): Promise<SliceOutcome> {
  return Promise.resolve({ status: 'done', publicSurface: surfaceOf(spec.sliceId) });
}

describe('Scenario: integration — default runner and writer fallbacks', () => {
  it('when each orchestrator receives only projectRoot and sessionId, should complete with default runner and writer', async () => {
    // given: a chain DAG and a temp project with no injected seams
    // when: each orchestrator runs with only projectRoot and sessionId
    // then: every slice completes, contracts are written to disk and lists stay empty
    for (const orchestrator of [runDag, runLayeredDag]) {
      const root = workspace();
      const result = await orchestrator(chainDag(), { projectRoot: root, sessionId: SESSION });
      expect(result.completed).toEqual(['A', 'B']);
      expect(result.failed).toEqual([]);
      expect(result.cancelled).toEqual([]);
      expect(result.contracts.map((contract) => contract.sliceId)).toEqual(['A', 'B']);
      for (const sliceId of ['A', 'B']) {
        const path = contractPath(root, SESSION, sliceId);
        expect(path).not.toBeNull();
        expect(existsSync(path as string)).toBe(true);
      }
    }
  });
});

describe('Scenario: behavior — existing contracts and custom seams flow through', () => {
  it('when existing contracts are supplied to each orchestrator, should prepend them and pass a runner context', async () => {
    // given: an upstream contract broadcast to A, a custom runner and a custom writer
    // when: each orchestrator runs the chain
    // then: the upstream contract stays first and injected specs carry a contract block
    for (const orchestrator of [runDag, runLayeredDag]) {
      const root = workspace();
      const existing = contractOf('UP', ['A']);
      const specs: DispatchSpec[] = [];
      const result = await orchestrator(chainDag(), {
        projectRoot: root,
        sessionId: SESSION,
        existingContracts: [existing],
        timeoutMs: 500,
        runSlice: (spec) => {
          specs.push(spec);
          return doneRunner(spec);
        },
        writeContractFn: (sliceId) => contractOf(sliceId)
      });
      expect(result.contracts.map((contract) => contract.sliceId)).toEqual(['UP', 'A', 'B']);
      expect(result.contracts[0]).toBe(existing);
      expect(specs.map((spec) => spec.sliceId).sort()).toEqual(['A', 'B']);
      expect(specs.find((spec) => spec.sliceId === 'A')?.contractBlock).toContain('e-UP');
    }
  });

  it('when the DAG is invalid, should reject with DagPlanError from both orchestrators', async () => {
    // given: a DAG whose node id is duplicated
    // when: each orchestrator plans it
    // then: each rejects with DagPlanError
    const invalid: SliceDag = {
      nodes: [
        { id: 'X', role: 'rd' },
        { id: 'X', role: 'qa' }
      ],
      edges: []
    };
    for (const orchestrator of [runDag, runLayeredDag]) {
      await expect(
        orchestrator(invalid, {
          projectRoot: workspace(),
          sessionId: SESSION,
          runSlice: doneRunner,
          writeContractFn: (sliceId) => contractOf(sliceId)
        })
      ).rejects.toBeInstanceOf(DagPlanError);
    }
  });
});

describe('Scenario: behavior — leaf failures stop later levels', () => {
  it('when a leaf fails, should record the failure, cancel siblings and break both orchestrators', async () => {
    // given: an A-then-siblings DAG where L1 fails and L2/NEXT wait for abort
    // when: runDag and runLayeredDag each run the level with a short timeout
    // then: only A completes and writes a contract while L2 and NEXT are cancelled
    const dag: SliceDag = {
      nodes: [
        { id: 'A', role: 'rd' },
        { id: 'L1', role: 'qa' },
        { id: 'L2', role: 'qa' },
        { id: 'NEXT', role: 'qa' }
      ],
      edges: [
        { from: 'A', to: 'L1' },
        { from: 'A', to: 'L2' },
        { from: 'A', to: 'NEXT' }
      ]
    };
    for (const orchestrator of [runDag, runLayeredDag]) {
      const written: string[] = [];
      const runner = (spec: DispatchSpec, context: DagRunContext): Promise<SliceOutcome> => {
        if (spec.sliceId === 'A') {
          return Promise.resolve({ status: 'done', publicSurface: surfaceOf('A') });
        }
        if (spec.sliceId === 'L1') {
          return Promise.resolve({ status: 'failed', reason: 'boom' });
        }
        return new Promise<SliceOutcome>((resolve) => {
          context.signal.addEventListener('abort', () => resolve({ status: 'cancelled' }));
        });
      };
      const result = await orchestrator(dag, {
        projectRoot: workspace(),
        sessionId: SESSION,
        timeoutMs: 40,
        runSlice: runner,
        writeContractFn: (sliceId) => {
          written.push(sliceId);
          return contractOf(sliceId);
        }
      });
      expect(result.completed).toEqual(['A']);
      expect(result.failed).toEqual([{ sliceId: 'L1', reason: 'boom' }]);
      expect([...result.cancelled].sort()).toEqual(['L2', 'NEXT']);
      expect(written).toEqual(['A']);
    }
  });
});

describe('Scenario: behavior — runWaveWithArtifacts defaults and refusals', () => {
  const dag: SliceDag = {
    nodes: [
      { id: 's1', role: 'rd' },
      { id: 's2', role: 'qa' }
    ],
    edges: []
  };

  it('when options and prior artifacts are omitted, should default to artifact-pass off', async () => {
    // given: a single-slice wave and a runner returning done
    // when: runWaveWithArtifacts is called with only the required arguments
    // then: the artifact lists the completed leaf and carries no contracts
    const wave: Wave = { waveIndex: 0, slices: ['s1'] };
    const artifact = await runWaveWithArtifacts(dag, wave, doneRunner);
    expect(artifact).toMatchObject({
      waveIndex: 0,
      completedLeaves: ['s1'],
      contracts: {}
    });
  });

  it('when passArtifacts is enabled, should include each leaf public surface', async () => {
    // given: a two-slice wave and explicit passArtifacts options
    // when: runWaveWithArtifacts runs
    // then: contracts map both slices to their public surfaces
    const wave: Wave = { waveIndex: 1, slices: ['s1', 's2'] };
    const artifact = await runWaveWithArtifacts(dag, wave, doneRunner, {
      priorArtifacts: [],
      opts: { ...DEFAULT_WAVE_OPTIONS, passArtifacts: true, timeoutMs: 500 }
    });
    expect(artifact.completedLeaves).toEqual(['s1', 's2']);
    expect(artifact.contracts).toEqual({ s1: surfaceOf('s1'), s2: surfaceOf('s2') });
  });

  it('when a wave has no slices, should reject with DagPlanError naming the wave', async () => {
    // given: an empty slice list for wave 3
    // when: runWaveWithArtifacts runs
    // then: it rejects before starting any runner
    const wave: Wave = { waveIndex: 3, slices: [] };
    await expect(runWaveWithArtifacts(dag, wave, doneRunner)).rejects.toMatchObject({
      name: 'DagPlanError',
      message: 'runWaveWithArtifacts: wave 3 has no slices'
    });
  });

  it('when a slice returns cancelled, should reject with the cancelled status', async () => {
    // given: a runner whose only leaf reports cancelled
    // when: runWaveWithArtifacts runs wave 4
    // then: the barrier error names the slice and the cancelled status
    const wave: Wave = { waveIndex: 4, slices: ['s1'] };
    const runner = (): Promise<SliceOutcome> => Promise.resolve({ status: 'cancelled' });
    await expect(runWaveWithArtifacts(dag, wave, runner)).rejects.toMatchObject({
      message: 'wave 4 aborted on slice s1: cancelled'
    });
  });

  it('when a wave leaf fails, should reject naming the failure reason', async () => {
    // given: a single-leaf wave whose runner reports failed with a reason
    // when: runWaveWithArtifacts runs wave 6
    // then: the barrier error uses the failure reason
    const wave: Wave = { waveIndex: 6, slices: ['s1'] };
    const runner = (): Promise<SliceOutcome> =>
      Promise.resolve({ status: 'failed', reason: 'boom' });
    await expect(runWaveWithArtifacts(dag, wave, runner)).rejects.toMatchObject({
      message: 'wave 6 aborted on slice s1: boom'
    });
  });

  it('when the wave slice list gains an unknown leaf mid-run, should refuse it as cancelled', async () => {
    // given: a wave whose slice array is mutated after dispatch starts
    // when: runWaveWithArtifacts collects settled outcomes for the mutated list
    // then: the unknown leaf falls back to cancelled and the barrier refuses it
    const slices = ['s1'];
    const wave: Wave = { waveIndex: 5, slices };
    let pushed = false;
    const runner = async (): Promise<SliceOutcome> => {
      await Promise.resolve();
      if (!pushed) {
        pushed = true;
        slices.push('ghost');
      }
      return { status: 'done', publicSurface: surfaceOf('s1') };
    };
    await expect(runWaveWithArtifacts(dag, wave, runner)).rejects.toMatchObject({
      message: 'wave 5 aborted on slice ghost: cancelled'
    });
  });

  it('when the DAG is invalid, should reject with InvalidSliceDagError', async () => {
    // given: a DAG with no nodes
    // when: runWaveWithArtifacts validates it
    // then: validation refuses before dispatching the wave
    const invalid: SliceDag = { nodes: [], edges: [] };
    const wave: Wave = { waveIndex: 0, slices: ['s1'] };
    await expect(runWaveWithArtifacts(invalid, wave, doneRunner)).rejects.toBeInstanceOf(
      InvalidSliceDagError
    );
  });
});
