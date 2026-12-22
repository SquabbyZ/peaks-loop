// tests/unit/services/autonomous-swarm/autonomous-swarm-service.test.ts
//
// `planAutonomousRdSwarm` — input validation, blocked plans, worker-count
// outcomes, tech-approval gate status, workspace config reads and the plan
// shape it returns.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { planAutonomousRdSwarm } from '../../../../src/services/autonomous-swarm/autonomous-swarm-service.js';
import type { PlanAutonomousRdSwarmInput } from '../../../../src/services/autonomous-swarm/autonomous-swarm-types.js';

declareDimensions('tests/unit/services/autonomous-swarm/autonomous-swarm-service.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-autonomous-swarm-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeInput(
  overrides: Partial<PlanAutonomousRdSwarmInput> = {}
): PlanAutonomousRdSwarmInput {
  return {
    changeId: 'swarm-demo',
    goal: '  Build the feature  ',
    mode: 'code',
    maxWorkers: 30,
    dryRun: true,
    workspaceRoot: root,
    requiresTechApproval: false,
    ...overrides
  };
}

function writeArchFile(changeId: string, name: string, content: string): void {
  const dir = join(root, changeId, 'rd', 'architecture');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), content, 'utf8');
}

function writeApprovedTechDocs(changeId: string, approval = 'status: approved\n'): void {
  writeArchFile(changeId, 'frontend-tech-doc.md', '# frontend\n');
  writeArchFile(changeId, 'backend-tech-doc.md', '# backend\n');
  writeArchFile(changeId, 'tech-approval-record.md', approval);
}

describe('(behavior) input validation returns blocked plans', () => {
  it('when the change-id is invalid, should return a blocked plan with the validation code', () => {
    // given: an invalid change-id and tech approval requested
    // when: planAutonomousRdSwarm runs
    // then: the blocked plan names the format error and unavailable tech gate
    const plan = planAutonomousRdSwarm(
      makeInput({ changeId: 'bad id', goal: '  do work  ', requiresTechApproval: true })
    );

    expect(plan.changeId).toBe('bad id');
    expect(plan.goal).toBe('do work');
    expect(plan.available).toBe(false);
    expect(plan.blockedReasons).toEqual(['change-id-format']);
    expect(plan.nextActions).toHaveLength(1);
    expect(plan.nextActions[0]).toContain('does not match [A-Za-z0-9]');
    expect(plan.gateStatus).toEqual({ techApprovalRequired: true, techStatus: 'unavailable' });
    expect(plan.workerQueue).toEqual([]);
    expect(plan.artifactRoot).toBe('bad id/swarm');
    expect(plan.goalPackage.changeId).toBe('bad id');
    expect(plan.goalPackage.goal).toBe('do work');
    expect(plan.resumeInstructions).toEqual({
      summary: 'Plan is blocked; resume after fixing the change-id format.',
      steps: [],
      checkpointStates: []
    });
  });

  it('when the goal is empty after trimming, should return an INVALID_GOAL blocked plan', () => {
    // given: a valid change-id and a whitespace-only goal
    // when: planAutonomousRdSwarm runs without tech approval
    // then: the plan is blocked on INVALID_GOAL and skips the tech gate
    const plan = planAutonomousRdSwarm(makeInput({ goal: '   ' }));

    expect(plan.goal).toBe('');
    expect(plan.blockedReasons).toEqual(['INVALID_GOAL']);
    expect(plan.nextActions).toEqual(['Use a non-empty goal']);
    expect(plan.available).toBe(false);
    expect(plan.gateStatus).toEqual({
      techApprovalRequired: false,
      techStatus: 'unavailable',
      skipReason: 'tech-gate-not-required'
    });
    expect(plan.goalPackage.goal).toBe('');
    expect(plan.resumeInstructions.summary).toBe(
      'Plan is blocked; resume by providing a non-empty goal.'
    );
  });

  it('when maxWorkers is zero or fractional, should return an INVALID_MAX_WORKERS blocked plan', () => {
    // given: maxWorkers values 0 and 1.5 on otherwise valid inputs
    // when: planAutonomousRdSwarm runs for each
    // then: both are rejected with a positive-integer next action
    for (const maxWorkers of [0, -3, 1.5]) {
      const plan = planAutonomousRdSwarm(makeInput({ maxWorkers }));

      expect(plan.blockedReasons).toEqual(['INVALID_MAX_WORKERS']);
      expect(plan.nextActions).toEqual(['Use a positive integer for max-workers.']);
      expect(plan.available).toBe(false);
      expect(plan.workerQueue).toEqual([]);
      expect(plan.artifactRoot).toBe('swarm-demo/swarm');
    }
  });
});

describe('(render) available plan shape and worker outcomes', () => {
  it('when a valid scope is planned, should build the full available plan', () => {
    // given: a 30-worker code-mode plan with no tech-approval requirement
    // when: planAutonomousRdSwarm runs
    // then: graph tasks, checkpoints, evidence and resume steps are populated
    const plan = planAutonomousRdSwarm(makeInput());

    expect(plan.changeId).toBe('swarm-demo');
    expect(plan.goal).toBe('Build the feature');
    expect(plan.mode).toBe('code');
    expect(plan.autonomyMode).toBe('dry-run');
    expect(plan.available).toBe(true);
    expect(plan.blockedReasons).toEqual([]);
    expect(plan.nextActions).toEqual([]);
    expect(plan.gateStatus).toEqual({
      techApprovalRequired: false,
      techStatus: 'missing',
      skipReason: 'tech-gate-not-required'
    });
    expect(plan.artifactRoot).toBe('swarm-demo/swarm');
    expect(plan.workerQueue).toHaveLength(30);
    expect(plan.workerQueue[0]).toMatchObject({
      taskId: 'rd-frontend-scan',
      wave: 'discovery',
      status: 'planned',
      briefPath: 'swarm-demo/swarm/workers/rd-frontend-scan/brief.md',
      dependsOn: []
    });
    expect(plan.checkpoints).toHaveLength(4);
    expect(plan.checkpoints.every((checkpoint) => checkpoint.status === 'pending')).toBe(true);
    expect(plan.checkpoints[0]?.evidencePath).toBe('swarm-demo/swarm/evidence/goal-package.md');
    expect(plan.evidence.map((item) => item.kind)).toEqual([
      'validation-report',
      'coverage-report',
      'reducer-report'
    ]);
    expect(plan.evidence.every((item) => item.required)).toBe(true);
    expect(plan.evidence[0]?.path).toBe('swarm-demo/swarm/evidence/validation-report.md');
    expect(plan.resumeInstructions.steps).toHaveLength(4);
    expect(plan.resumeInstructions.checkpointStates).toHaveLength(4);
    expect(plan.goalPackage.doneCondition).toContain('reducer-report.md committed');
  });

  it('when the mode is team, should use the team-mode completion condition', () => {
    // given: a team-mode plan at the minimum worker count
    // when: planAutonomousRdSwarm runs
    // then: the goal package carries team review artifacts in its done condition
    const plan = planAutonomousRdSwarm(makeInput({ mode: 'team', maxWorkers: 25 }));

    expect(plan.mode).toBe('team');
    expect(plan.goalPackage.mode).toBe('team');
    expect(plan.goalPackage.doneCondition).toContain('team-mode checkpoints');
    expect(plan.available).toBe(true);
  });

  it('when maxWorkers exceeds 40, should cap the queue and report the cap action', () => {
    // given: maxWorkers 55
    // when: planAutonomousRdSwarm runs
    // then: 40 tasks are queued, the cap reason is kept and one cap action is suggested
    const plan = planAutonomousRdSwarm(makeInput({ maxWorkers: 55 }));

    expect(plan.available).toBe(true);
    expect(plan.blockedReasons).toEqual(['WORKER_CAP_EXCEEDED']);
    expect(plan.nextActions).toEqual(['Worker target was capped at 40.']);
    expect(plan.workerQueue).toHaveLength(40);
  });

  it('when maxWorkers is below 25, should refuse with a single SMALL_SCOPE reason', () => {
    // given: maxWorkers 10
    // when: planAutonomousRdSwarm runs
    // then: the plan is unavailable, has no worker queue and does not duplicate SMALL_SCOPE
    const plan = planAutonomousRdSwarm(makeInput({ maxWorkers: 10 }));

    expect(plan.available).toBe(false);
    expect(plan.blockedReasons).toEqual(['SMALL_SCOPE']);
    expect(plan.nextActions).toEqual([]);
    expect(plan.workerQueue).toEqual([]);
    expect(plan.gateStatus.techStatus).toBe('missing');
  });
});

describe('(integration) tech artifacts and workspace config', () => {
  it('when tech approval is required but docs are missing, should block and ask for approval', () => {
    // given: requiresTechApproval true and no architecture artifacts
    // when: planAutonomousRdSwarm runs
    // then: the gate requires approval and the next action asks for review
    const plan = planAutonomousRdSwarm(makeInput({ requiresTechApproval: true }));

    expect(plan.available).toBe(false);
    expect(plan.blockedReasons).toEqual(['TECH_APPROVAL_REQUIRED', 'TECH_APPROVAL_MISSING']);
    expect(plan.nextActions).toEqual([
      'Review and approve the technical plan before running the autonomous swarm.'
    ]);
    expect(plan.gateStatus).toEqual({ techApprovalRequired: true, techStatus: 'missing' });
  });

  it('when only the approval record is missing, should surface missing-approval status', () => {
    // given: frontend and backend docs present but no approval record
    // when: planAutonomousRdSwarm runs with tech approval required
    // then: the gate reports missing-approval and blocks
    writeArchFile('swarm-demo', 'frontend-tech-doc.md', '# frontend\n');
    writeArchFile('swarm-demo', 'backend-tech-doc.md', '# backend\n');

    const plan = planAutonomousRdSwarm(makeInput({ requiresTechApproval: true }));

    expect(plan.gateStatus.techStatus).toBe('missing-approval');
    expect(plan.available).toBe(false);
    expect(plan.blockedReasons).toContain('TECH_APPROVAL_MISSING');
  });

  it('when the approval record says status approved, should make the plan available', () => {
    // given: all three architecture docs with an approved record
    // when: planAutonomousRdSwarm runs with tech approval required
    // then: the plan is available with no approval next action
    writeApprovedTechDocs('swarm-demo');

    const plan = planAutonomousRdSwarm(makeInput({ requiresTechApproval: true }));

    expect(plan.available).toBe(true);
    expect(plan.blockedReasons).toEqual([]);
    expect(plan.nextActions).toEqual([]);
    expect(plan.gateStatus).toEqual({ techApprovalRequired: true, techStatus: 'approved' });
  });

  it('when the approval record is not approved, should report not-approved status', () => {
    // given: all three docs present with a pending approval record
    // when: planAutonomousRdSwarm runs without requiring tech approval
    // then: the plan stays available while the gate reports not-approved
    writeApprovedTechDocs('swarm-demo', 'status: pending\n');

    const plan = planAutonomousRdSwarm(makeInput());

    expect(plan.available).toBe(true);
    expect(plan.nextActions).toEqual([]);
    expect(plan.gateStatus.techStatus).toBe('not-approved');
  });

  it('when the approval record path is unreadable, should fall back to not-approved', () => {
    // given: a directory where tech-approval-record.md should be
    // when: planAutonomousRdSwarm probes tech status
    // then: the read failure reports not-approved instead of approved
    writeArchFile('swarm-demo', 'frontend-tech-doc.md', '# frontend\n');
    writeArchFile('swarm-demo', 'backend-tech-doc.md', '# backend\n');
    mkdirSync(join(root, 'swarm-demo', 'rd', 'architecture', 'tech-approval-record.md'), {
      recursive: true
    });

    const plan = planAutonomousRdSwarm(makeInput());

    expect(plan.gateStatus.techStatus).toBe('not-approved');
  });

  it('when a workspace.json config exists, should plan successfully with it present', () => {
    // given: a .peaks/workspace.json carrying a workspace object
    // when: planAutonomousRdSwarm reads the project workspace config
    // then: the planner still produces an available plan
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(
      join(root, '.peaks', 'workspace.json'),
      JSON.stringify({
        workspace: {
          workspaceId: 'ws-1',
          name: 'Workspace One',
          rootPath: root,
          installedCapabilityIds: []
        }
      }),
      'utf8'
    );

    const plan = planAutonomousRdSwarm(makeInput());

    expect(plan.available).toBe(true);
    expect(plan.workerQueue).toHaveLength(30);
  });

  it('when workspace.json is malformed, should ignore it and still plan', () => {
    // given: an unparseable .peaks/workspace.json
    // when: planAutonomousRdSwarm reads workspace config
    // then: the read failure is swallowed and the plan remains available
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'workspace.json'), '{not-json', 'utf8');

    const plan = planAutonomousRdSwarm(makeInput());

    expect(plan.available).toBe(true);
    expect(plan.blockedReasons).toEqual([]);
  });
});

describe('(a11y) human-readable resume guidance and next actions', () => {
  it('when the plan is available, should tell the reader how to resume from artifacts', () => {
    // given: an available plan
    // when: its resume instructions are read
    // then: the summary and steps point at persisted swarm artifacts
    const plan = planAutonomousRdSwarm(makeInput());

    expect(plan.resumeInstructions.summary).toBe(
      'Plan is available; resume by re-deriving the goal package and verifying the next pending checkpoint.'
    );
    expect(plan.resumeInstructions.steps[0]).toContain('.peaks/changes/<changeId>/swarm/');
    expect(plan.resumeInstructions.steps.join(' ')).toContain('validation-report.md');
    expect(plan.goalPackage.goalCommand).toMatchObject({
      marker: '/goal',
      nonDurable: true
    });
  });

  it('when the plan is blocked, should explain the blocked resume path in plain language', () => {
    // given: a blocked small-scope plan
    // when: its resume instructions are read
    // then: the summary names blockedReasons and gateStatus without a CLI verb
    const plan = planAutonomousRdSwarm(makeInput({ maxWorkers: 5 }));

    expect(plan.resumeInstructions.summary).toBe(
      'Plan is blocked; resume by re-running planAutonomousRdSwarm and addressing the gateStatus / blockedReasons.'
    );
    expect(plan.resumeInstructions.steps).toHaveLength(4);
    expect(plan.resumeInstructions.checkpointStates).toHaveLength(4);
  });
});
