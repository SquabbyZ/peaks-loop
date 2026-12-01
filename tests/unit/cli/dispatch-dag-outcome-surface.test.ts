// tests/unit/cli/dispatch-dag-outcome-surface.test.ts
//
// rid-523 ledger, second wave. The criteria-injection test pins what the
// change adds (the prompt block and the applied record). This file pins the
// surface it carries the record through: the remaining fields the DAG
// success envelope reports, the first-level wave plan, the first-level
// emission filter, the runner's outcome and the placeholder contract writer.
//
// The arms exist because the whole-file mutation run for
// `dispatch-dag-runners.ts` and `dispatch-dag-envelope.ts` reported those
// branches as survivors: a field that is emitted but never asserted is a
// field a regression can empty without any test going red.
//
// Dimensions covered:
//   - behavior: the emission filter, the wave planner and the contract writer.
//   - render:   the envelope's body, hint, warnings and next actions.
//   - a11y:     the human-readable warning and next-action sentences.
// Dimensions omitted:
//   - integration: the only fs side effect is the existing scratch-directory
//     creation, which its own suite pins; this slice adds no boundary.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { buildDagSuccessEnvelope } from '../../../src/cli/commands/dispatch-dag-envelope.js';
import {
  makeCliRunner,
  makeNoopWriter,
  planFirstLevelWaves,
  type DagEmissions
} from '../../../src/cli/commands/dispatch-dag-runners.js';
import type { DispatchSpec } from '../../../src/services/code/dag-orchestrator.js';
import type { WriteContractInput } from '../../../src/services/dispatch/contract-store.js';
import { isSliceComplexity } from '../../../src/services/dispatch/slice-dag-types.js';
import { assessMemory } from '../../../src/services/dispatch/dispatch-waves.js';
import type { SliceDag } from '../../../src/services/dispatch/slice-dag.js';
import type { SubAgentDispatcher } from '../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions(
  'tests/unit/cli/dispatch-dag-outcome-surface.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'the scratch-directory side effect is pinned by its own suite; no new boundary'
    }
  ]
);

const dispatcher: SubAgentDispatcher = {
  label: 'stub',
  supportsRole: () => true,
  buildToolCall: ({ prompt }) => ({ name: 'Task', args: { prompt } })
};

let projectRoot: string;

beforeEach(() => {
  projectRoot = mkdtempSync(join(tmpdir(), 'rid-523-outcome-'));
});

afterEach(() => {
  rmSync(projectRoot, { recursive: true, force: true });
});

function spec(sliceId: string): DispatchSpec {
  return { sliceId, role: 'rd', label: null, prompt: 'P', contractBlock: '' };
}

function emissions(): DagEmissions {
  return { toolCalls: [], sliceIds: [], appliedCriteria: {} };
}

function runner(firstLevel: readonly string[], sink: DagEmissions) {
  return makeCliRunner({
    firstLevelIds: new Set(firstLevel),
    dispatcher,
    ids: { rid: 'rid-523', sid: 'sid-523', projectRoot },
    emissions: sink
  });
}

function dagOf(nodes: SliceDag['nodes']): SliceDag {
  return { nodes, edges: [] };
}

function envelopeOf(overrides: {
  lane?: 'fast';
  existingContractCount?: number;
  dag?: SliceDag;
  emittedSliceIds?: readonly string[];
}) {
  return buildDagSuccessEnvelope({
    role: 'rd',
    ide: 'stub',
    fromDag: 'dag.json',
    batchId: 'b-1',
    levelsTotal: 2,
    emittedSliceIds: overrides.emittedSliceIds ?? ['s-1'],
    emittedToolCalls: [{ name: 'Task', args: { prompt: 'P' } }],
    appliedCriteria: { 's-1': ['c-1'] },
    firstLevelWaves: null,
    existingContractCount: overrides.existingContractCount ?? 0,
    dag: overrides.dag ?? dagOf([{ id: 's-1', role: 'rd' }]),
    isSliceComplexity,
    memory: assessMemory({ freeMemMb: 32768, totalMemMb: 65536, cpuCount: 16 }),
    ...(overrides.lane === undefined ? {} : { lane: overrides.lane })
  });
}

describe('Scenario: behavior — only first-level slices are emitted', () => {
  it('when a deeper-level slice runs, should record no tool call and no applied entry', async () => {
    // given: a first-level set that names only s-1
    // when:  the runner is invoked for s-2
    // then:  nothing is emitted and no applied key is invented for s-2
    const sink = emissions();
    await runner(['s-1'], sink)(spec('s-2'));
    expect(sink.toolCalls).toEqual([]);
    expect(sink.sliceIds).toEqual([]);
    expect('s-2' in sink.appliedCriteria).toBe(false);
  });

  it('when a first-level slice runs, should return done with an empty public surface', async () => {
    // given: a first-level set that names s-1
    // when:  the runner is invoked for s-1
    // then:  the outcome is done and its surface is the empty placeholder
    const outcome = await runner(['s-1'], emissions())(spec('s-1'));
    expect(outcome).toEqual({
      status: 'done',
      publicSurface: { exports: [], types: [], publicSignatures: [] }
    });
  });
});

describe('Scenario: behavior — first-level waves are planned only when every node declares files', () => {
  it('when every node declares files, should return the file-overlap waves', () => {
    // given: two first-level nodes with disjoint file sets
    // when:  the waves are planned
    // then:  both slices land in one wave over the sorted union
    const dag = dagOf([
      { id: 'a', role: 'rd', files: ['src/b.ts'] },
      { id: 'b', role: 'rd', files: ['src/a.ts'] }
    ]);
    expect(planFirstLevelWaves(dag, [['a', 'b']])).toEqual([
      {
        waveIndex: 0,
        slices: ['a', 'b'],
        files: ['src/a.ts', 'src/b.ts'],
        deferred: []
      }
    ]);
  });

  it('when two nodes share a file, should defer the second to a later wave', () => {
    // given: two first-level nodes that both declare the same file
    // when:  the waves are planned
    // then:  the second slice is deferred and names the colliding file
    const dag = dagOf([
      { id: 'a', role: 'rd', files: ['src/x.ts'] },
      { id: 'b', role: 'rd', files: ['src/x.ts'] }
    ]);
    const waves = planFirstLevelWaves(dag, [['a', 'b']]);
    expect(waves?.map((wave) => wave.slices)).toEqual([['a'], ['b']]);
    expect(waves?.[1]?.deferred[0]?.collidingFile).toBe('src/x.ts');
    expect(waves?.[1]?.deferred[0]?.collidedWith).toBe('a');
  });

  it('when one node declares no files, should return null', () => {
    // given: a first-level level where one node has no files[]
    // when:  the waves are planned
    // then:  the legacy null is returned instead of a partial plan
    const dag = dagOf([
      { id: 'a', role: 'rd', files: ['src/a.ts'] },
      { id: 'b', role: 'rd' }
    ]);
    expect(planFirstLevelWaves(dag, [['a', 'b']])).toBeNull();
  });

  it('when the level is empty, should return null', () => {
    // given: a DAG whose first level lists no slices
    // when:  the waves are planned
    // then:  no empty wave list is emitted
    expect(planFirstLevelWaves(dagOf([{ id: 'a', role: 'rd' }]), [[]])).toBeNull();
    expect(planFirstLevelWaves(dagOf([{ id: 'a', role: 'rd' }]), [])).toBeNull();
  });

  it('when the level names an id absent from the DAG, should treat it as fileless', () => {
    // given: a level id that no node declares
    // when:  the waves are planned
    // then:  the missing node contributes no files and the plan is null
    expect(
      planFirstLevelWaves(dagOf([{ id: 'a', role: 'rd', files: ['src/a.ts'] }]), [['ghost']])
    ).toBeNull();
  });
});

describe('Scenario: behavior — the noop contract writer is shape-valid', () => {
  it('when the writer hashes a slice, should pass exactly the identity and empty surface', () => {
    // given: a spy hash function and a session id
    // when:  the writer writes the contract for s-1
    // then:  the hash input carries the identity and three empty arrays
    const hash = vi.fn(() => 'h');
    makeNoopWriter(hash, 'sid-1')('s-1');
    expect(hash).toHaveBeenCalledWith({
      sliceId: 's-1',
      sessionId: 'sid-1',
      exports: [],
      types: [],
      publicSignatures: []
    });
  });

  it('when the writer writes a contract, should return the pinned placeholder shape', () => {
    // given: a hash function that names its input
    // when:  the writer writes the contract for s-1
    // then:  the contract carries the identity, the epoch timestamp and the hash
    const hash = (partial: WriteContractInput): string => `${partial.sliceId}|${partial.sessionId}`;
    expect(makeNoopWriter(hash, 'sid-1')('s-1')).toEqual({
      sliceId: 's-1',
      sessionId: 'sid-1',
      completedAt: new Date(0).toISOString(),
      exports: [],
      types: [],
      publicSignatures: [],
      contractHash: 's-1|sid-1'
    });
  });
});

describe('Scenario: render — the success envelope reports its whole body', () => {
  it('when a plain envelope is built, should carry the version, identity and hint', () => {
    // given: one emitted slice and no upstream contracts
    // when:  the success envelope is built
    // then:  the body names the command, version, identity and spawn hint
    const envelope = envelopeOf({});
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('sub-agent.dispatch');
    expect(envelope.data.envelopeVersion).toBe('2.1.0');
    expect(envelope.data.role).toBe('rd');
    expect(envelope.data.ide).toBe('stub');
    expect(envelope.data.fromDag).toBe('dag.json');
    expect(envelope.data.batchId).toBe('b-1');
    expect(envelope.data.dispatchCount).toBe(1);
    expect(envelope.data.levelsTotal).toBe(2);
    expect(envelope.data.firstLevel).toEqual(['s-1']);
    expect(envelope.data.toolCalls).toHaveLength(1);
    expect(envelope.data.existingContractCount).toBe(0);
    expect(envelope.data.expectedCompletionSeconds).toBe(60);
    expect(envelope.data.artifactsPublicPaths).toEqual([]);
    expect(envelope.data.orchestratorVisibleHint).toBe(
      '⏳ Spawning 1 sub-agents via Task tool from DAG dag.json, batch-id=b-1 (ETA ~60s)'
    );
  });

  it('when the DAG carries scheduling metadata, should map it per emitted slice', () => {
    // given: a foundation upstream-sync node, a plain node and an unknown tier
    // when:  the success envelope is built
    // then:  sliceMeta reports every flag and maps an unknown tier to null
    const dag = dagOf([
      { id: 'f', role: 'rd', foundation: true, upstreamSync: true, complexity: 'simple' },
      { id: 'p', role: 'rd' },
      { id: 'u', role: 'rd', complexity: 'bogus' as never }
    ]);
    const envelope = envelopeOf({ dag, emittedSliceIds: ['f', 'p', 'u'] });
    expect(envelope.data.sliceMeta).toEqual([
      { id: 'f', foundation: true, upstreamSync: true, complexity: 'simple' },
      { id: 'p', foundation: false, upstreamSync: false, complexity: null },
      { id: 'u', foundation: false, upstreamSync: false, complexity: null }
    ]);
  });

  it('when no upstream contract exists, should explain the empty ancestor blocks', () => {
    // given: a run with zero existing contracts
    // when:  the success envelope is built
    // then:  the envelope actions carry the MVP note and the empty-ancestor note
    const envelope = envelopeOf({});
    expect(envelope.warnings).toEqual([]);
    expect(envelope.nextActions).toEqual([
      'MVP (1.2) plans the first level via runLayeredDag orchestrator (cancel-on-fail path active); the LLM drives subsequent levels by re-invoking this command after contract writes.',
      'No upstream contracts found; first-level prompts have empty ancestor blocks.'
    ]);
  });

  it('when upstream contracts exist, should report how many were injected', () => {
    // given: a run with two existing contracts
    // when:  the success envelope is built
    // then:  the second envelope action names the injected count
    expect(envelopeOf({ existingContractCount: 2 }).nextActions[1]).toBe(
      'Injected 2 upstream contract(s) into downstream-level prompts via formatContractInjection.'
    );
  });

  it('when a plain dispatch runs, should advertise the two contract-writing actions', () => {
    // given: no lane
    // when:  the success envelope is built
    // then:  the data's next actions are the pre-existing contract-writing pair
    expect(envelopeOf({}).data.nextActions).toEqual([
      'Execute each toolCall in your IDE; on completion, write the slice contract to .peaks/_runtime/<sid>/dispatch/contracts/<slice-id>.json.',
      'Re-invoke `peaks sub-agent dispatch --from-dag <file>` with the same batch-id to advance to the next level once all current-level slices have written contracts.'
    ]);
  });

  it('when the fast lane runs, should advertise verify-files instead of contract writes', () => {
    // given: the fast lane
    // when:  the success envelope is built
    // then:  the next actions are the fast-lane pair and the lane is stamped
    const envelope = envelopeOf({ lane: 'fast' });
    expect(envelope.data.lane).toBe('fast');
    expect(envelope.data.nextActions).toEqual([
      'Execute each toolCall in your IDE. The fast lane writes no rid, no artifact contract and no worktree lease.',
      'After the run, prove the writes stayed inside the declared union: `peaks sub-agent verify-files --dag dag.json --project . --json`. Any file in outside[] aborts the merge.'
    ]);
  });
});
