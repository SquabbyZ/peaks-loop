// tests/unit/cli/dispatch-criteria-injection.test.ts
//
// rid-523 (INJ-runner-wiring): the criteria block reaches a DAG dispatch
// prompt, and the set of criteria actually applied is reported STRUCTURALLY.
//
// The order is pinned here because the plan leaves it open: `spec.prompt`,
// then the machine-injected concurrency block, then the criteria block (only
// when it is non-empty), then the scratch block. With no criteria the prompt
// is exactly the base prompt, the concurrency block and the scratch block, so a
// dispatch that has nothing in force never gains an empty heading.
//
// `appliedCriteria` is written by the runner and read straight off the DAG
// envelope, never inferred from the prompt text (R2-6). That is the point of
// the field: the prompt says which criteria were shown, the envelope says which
// ones the system put there.
//
// Dimensions covered:
//   - behavior: prompt composition, empty-criteria identity, applied-id
//     bookkeeping, the suspect marker and the envelope field.
//   - render: the envelope's JSON body shape.
// Dimensions omitted:
//   - integration: the scratch directory is created by the EXISTING
//     `buildScratchPathInjection`; this slice adds no fs/env/network boundary
//     of its own.
//   - a11y: the prompt is machine input to a sub-agent, not human-visible
//     text or an exit code.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { buildDagSuccessEnvelope } from '../../../src/cli/commands/dispatch-dag-envelope.js';
import {
  makeCliRunner,
  type DagEmissions
} from '../../../src/cli/commands/dispatch-dag-runners.js';
import { buildScratchPathInjection } from '../../../src/cli/commands/dispatch-scratch-path-block.js';
import { CONCURRENCY_DISPATCH_BLOCK } from '../../../src/services/dispatch/concurrency-dispatch-block.js';
import { assessMemory } from '../../../src/services/dispatch/dispatch-waves.js';
import type { DispatchSpec } from '../../../src/services/code/dag-orchestrator.js';
import type { Criterion, CriterionStatus } from '../../../src/services/control/criterion.js';
import { resolveCriteriaInjection } from '../../../src/services/control/criteria-injection.js';
import type { SubAgentDispatcher } from '../../../src/services/dispatch/sub-agent-dispatcher.js';
import type { SliceDag } from '../../../src/services/dispatch/slice-dag.js';
import { isSliceComplexity } from '../../../src/services/dispatch/slice-dag-types.js';

declareDimensions(
  'tests/unit/cli/dispatch-criteria-injection.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason:
        'the scratch directory is created by the existing scratch-block module; no new boundary'
    },
    { dim: 'a11y', reason: 'machine-input prompt text; no human-visible output or exit code' }
  ]
);

const BASE_PROMPT = 'BASE PROMPT';
const SUSPECT_MARKER = '[suspect — do not apply directly]';

const dispatcher: SubAgentDispatcher = {
  label: 'stub',
  supportsRole: () => true,
  buildToolCall: ({ prompt }) => ({ name: 'Task', args: { prompt } })
};

let projectRoot: string;

beforeEach(() => {
  projectRoot = mkdtempSync(join(tmpdir(), 'rid-523-criteria-'));
});

afterEach(() => {
  rmSync(projectRoot, { recursive: true, force: true });
});

function criterion(id: string, status: CriterionStatus): Criterion {
  return {
    id,
    statement: `statement ${id}`,
    layer: 'method',
    status,
    predicate: { kind: 'gate-fail-at-least', gateId: 'verify-pipeline', count: 2 },
    supportingTickets: ['rid-1', 'rid-2'],
    promotedAt: null,
    signature: null
  };
}

function spec(sliceId = 's-1'): DispatchSpec {
  return { sliceId, role: 'rd', label: null, prompt: BASE_PROMPT, contractBlock: '' };
}

function emptyEmissions(): DagEmissions {
  return { toolCalls: [], sliceIds: [], appliedCriteria: {} };
}

function runnerFor(
  emissions: DagEmissions,
  criteria?: readonly Criterion[]
): (dispatchSpec: DispatchSpec) => Promise<unknown> {
  return makeCliRunner({
    firstLevelIds: new Set(['s-1']),
    dispatcher,
    ids: { rid: 'rid-523', sid: 'sid-523', projectRoot },
    emissions,
    ...(criteria !== undefined ? { criteria } : {})
  });
}

function promptOf(emissions: DagEmissions): unknown {
  return emissions.toolCalls[0]?.args.prompt;
}

describe('Scenario: behavior — criteria reach the dispatch prompt', () => {
  it('when two criteria are supplied, should place the block after the prompt and before the scratch block', async () => {
    // given: two active criteria and a first-level slice
    // when:  the CLI runner builds the tool call
    // then:  the prompt is prompt, concurrency block, criteria block, scratch block
    const criteria = [criterion('c-1', 'active'), criterion('c-2', 'active')];
    const emissions = emptyEmissions();
    await runnerFor(emissions, criteria)(spec());
    const { block } = resolveCriteriaInjection(criteria);
    const scratch = buildScratchPathInjection({ projectRoot, sid: 'sid-523', role: 'rd' });
    const prompt = promptOf(emissions) as string;
    expect(prompt).toBe(
      `${BASE_PROMPT}\n\n${CONCURRENCY_DISPATCH_BLOCK}\n\n${block}\n\n${scratch.block}`
    );
    expect(prompt.indexOf(CONCURRENCY_DISPATCH_BLOCK)).toBeLessThan(prompt.indexOf(block));
    expect(prompt.indexOf(block)).toBeLessThan(prompt.indexOf(scratch.block));
  });

  it('when no criterion is supplied, should carry the base prompt plus the concurrency and scratch blocks', async () => {
    // given: no criteria
    // when:  the CLI runner builds the tool call
    // then:  the prompt is exactly the base prompt, concurrency block, scratch block
    const emissions = emptyEmissions();
    await runnerFor(emissions)(spec());
    const scratch = buildScratchPathInjection({ projectRoot, sid: 'sid-523', role: 'rd' });
    expect(promptOf(emissions)).toBe(
      `${BASE_PROMPT}\n\n${CONCURRENCY_DISPATCH_BLOCK}\n\n${scratch.block}`
    );
  });

  it('when a suspect criterion is supplied, should show it carrying the do-not-apply marker', async () => {
    // given: one suspect criterion
    // when:  the CLI runner builds the tool call
    // then:  its line is marked suspect rather than active
    const emissions = emptyEmissions();
    await runnerFor(emissions, [criterion('c-9', 'suspect')])(spec());
    const prompt = promptOf(emissions) as string;
    expect(prompt).toContain(`- c-9 ${SUSPECT_MARKER} statement c-9`);
    expect(prompt).not.toContain('- c-9 [active]');
  });
});

describe('Scenario: behavior — applied criteria are reported structurally', () => {
  it('when criteria are supplied, should record the applied ids under the slice id', async () => {
    // given: two active criteria
    // when:  the first-level slice is emitted
    // then:  the emission records their ids in block order
    const criteria = [criterion('c-2', 'active'), criterion('c-1', 'active')];
    const emissions = emptyEmissions();
    await runnerFor(emissions, criteria)(spec());
    expect(emissions.appliedCriteria['s-1']).toEqual(['c-1', 'c-2']);
  });

  it('when no criterion is supplied, should record an empty applied set for the slice', async () => {
    // given: no criteria
    // when:  the first-level slice is emitted
    // then:  the slice carries an empty applied set, not a missing key
    const emissions = emptyEmissions();
    await runnerFor(emissions)(spec());
    expect(emissions.appliedCriteria['s-1']).toEqual([]);
  });
});

describe('Scenario: render — the DAG envelope reports the applied criteria', () => {
  it('when the envelope is built, should carry appliedCriteria per emitted slice', () => {
    // given: emissions that recorded one applied criterion for a slice
    // when:  the success envelope is built
    // then:  the JSON body carries the same record
    const dag: SliceDag = { nodes: [{ id: 's-1', role: 'rd' }], edges: [] };
    const envelope = buildDagSuccessEnvelope({
      role: 'rd',
      ide: 'stub',
      fromDag: 'dag.json',
      batchId: 'b-1',
      levelsTotal: 1,
      emittedSliceIds: ['s-1'],
      emittedToolCalls: [],
      firstLevelWaves: null,
      existingContractCount: 0,
      dag,
      isSliceComplexity,
      appliedCriteria: { 's-1': ['c-1', 'c-2'] },
      memory: assessMemory({ freeMemMb: 32768, totalMemMb: 65536, cpuCount: 16 })
    });
    expect(envelope.data.appliedCriteria).toEqual({ 's-1': ['c-1', 'c-2'] });
  });
});
