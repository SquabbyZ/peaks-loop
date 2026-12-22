// tests/unit/services/autonomous-swarm/autonomous-swarm-fallback.test.ts
//
// The planner-refusal fallback in `planAutonomousRdSwarm`: when the RD graph
// planner throws, the autonomous plan degrades to an unavailable plan while
// deriving worker-count blockers and gate status from the requested input.
//
// Dimensions covered: behavior, render.
// Dimensions omitted:
//   - integration: the planner seam is mocked; no filesystem or subprocess
//     boundary is crossed by this fallback path.
//   - a11y: the human-readable resume strings are covered in the main service
//     suite; this file focuses on the fallback outcome fields.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { PlanAutonomousRdSwarmInput } from '../../../../src/services/autonomous-swarm/autonomous-swarm-types.js';

const planRdSwarmGraphMock = vi.hoisted(() => vi.fn());

vi.mock('../../../../src/services/rd-swarm/rd-swarm-service.js', () => ({
  planRdSwarmGraph: planRdSwarmGraphMock
}));

import { planAutonomousRdSwarm } from '../../../../src/services/autonomous-swarm/autonomous-swarm-service.js';

declareDimensions(
  'tests/unit/services/autonomous-swarm/autonomous-swarm-fallback.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'the RD graph planner is mocked; the fallback path crosses no fs boundary'
    },
    {
      dim: 'a11y',
      reason: 'the human-readable resume text is asserted in the main service test file'
    }
  ]
);

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-autonomous-fallback-'));
  planRdSwarmGraphMock.mockReset();
  planRdSwarmGraphMock.mockImplementation(() => {
    throw new Error('planner unavailable');
  });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeInput(
  overrides: Partial<PlanAutonomousRdSwarmInput> = {}
): PlanAutonomousRdSwarmInput {
  return {
    changeId: 'fallback-demo',
    goal: 'Plan the work',
    mode: 'code',
    maxWorkers: 25,
    dryRun: true,
    workspaceRoot: root,
    requiresTechApproval: false,
    ...overrides
  };
}

describe('(behavior) planner refusal degrades to an unavailable plan', () => {
  it('when the planner throws at a valid worker count, should return an empty blocked plan', () => {
    // given: planRdSwarmGraph throws and maxWorkers is 25
    // when: planAutonomousRdSwarm runs
    // then: the plan is unavailable with no added blocked reasons
    const plan = planAutonomousRdSwarm(makeInput());

    expect(plan.available).toBe(false);
    expect(plan.blockedReasons).toEqual([]);
    expect(plan.nextActions).toEqual([]);
    expect(plan.workerQueue).toEqual([]);
    expect(plan.artifactRoot).toBe('fallback-demo/swarm');
    expect(plan.checkpoints).toHaveLength(4);
    expect(plan.evidence).toHaveLength(3);
    expect(plan.gateStatus).toEqual({
      techApprovalRequired: false,
      techStatus: 'missing',
      skipReason: 'tech-gate-not-required'
    });
    expect(plan.resumeInstructions.summary).toBe(
      'Plan is blocked; resume by re-running planAutonomousRdSwarm and addressing the gateStatus / blockedReasons.'
    );
  });

  it('when the planner throws below the minimum scope, should add SMALL_SCOPE and review action', () => {
    // given: planRdSwarmGraph throws, maxWorkers is 10 and tech approval is required
    // when: planAutonomousRdSwarm runs
    // then: SMALL_SCOPE is added once and the gate asks for tech approval
    const plan = planAutonomousRdSwarm(makeInput({ maxWorkers: 10, requiresTechApproval: true }));

    expect(plan.available).toBe(false);
    expect(plan.blockedReasons).toEqual(['SMALL_SCOPE']);
    expect(plan.nextActions).toEqual([
      'Review and approve the technical plan before running the autonomous swarm.'
    ]);
    expect(plan.gateStatus).toEqual({ techApprovalRequired: true, techStatus: 'missing' });
  });

  it('when the planner throws above the worker cap, should add WORKER_CAP_EXCEEDED and cap action', () => {
    // given: planRdSwarmGraph throws and maxWorkers is 41
    // when: planAutonomousRdSwarm runs
    // then: the cap reason is added and the cap action is suggested
    const plan = planAutonomousRdSwarm(makeInput({ maxWorkers: 41 }));

    expect(plan.available).toBe(false);
    expect(plan.blockedReasons).toEqual(['WORKER_CAP_EXCEEDED']);
    expect(plan.nextActions).toEqual(['Worker target was capped at 40.']);
    expect(plan.gateStatus.skipReason).toBe('tech-gate-not-required');
  });
});

describe('(render) fallback plan keeps the standard shape', () => {
  it('when the fallback plan is rendered, should keep checkpoints and evidence paths', () => {
    // given: a planner throw at changeId fallback-demo
    // when: planAutonomousRdSwarm returns the degraded plan
    // then: checkpoint/evidence paths are still generated from the change id
    const plan = planAutonomousRdSwarm(makeInput());

    expect(plan.changeId).toBe('fallback-demo');
    expect(plan.goal).toBe('Plan the work');
    expect(plan.mode).toBe('code');
    expect(plan.autonomyMode).toBe('dry-run');
    expect(plan.checkpoints.map((checkpoint) => checkpoint.evidencePath)).toEqual([
      'fallback-demo/swarm/evidence/goal-package.md',
      'fallback-demo/swarm/evidence/capability-reuse.md',
      'fallback-demo/swarm/evidence/worker-queue.md',
      'fallback-demo/swarm/evidence/evidence-summary.md'
    ]);
    expect(plan.evidence[2]?.path).toBe('fallback-demo/swarm/reducer-report.md');
    expect(plan.goalPackage.changeId).toBe('fallback-demo');
    expect(plan.resumeInstructions.checkpointStates).toHaveLength(4);
  });
});
