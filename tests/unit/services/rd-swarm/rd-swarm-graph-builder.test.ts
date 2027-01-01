// tests/unit/services/rd-swarm/rd-swarm-graph-builder.test.ts
//
// RD swarm graph construction: gate reason calculation, refusal graphs, tech
// status probing, and the available graph/wave/task/output shape. Dimensions
// covered: behavior, integration, render; a11y omitted — the builder returns
// structured graph data and CLI rendering lives in the command tests.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  MAX_WORKERS,
  MIN_WORKERS,
  buildAvailableGraph,
  buildGateAndReasons,
  failure,
  refusalFor,
  type GateAndReasons,
  type RdSwarmPlanRequest
} from '../../../../src/services/rd-swarm/rd-swarm-graph-builder.js';
import { TECH_REQUIRED_ARTIFACTS } from '../../../../src/services/tech/tech-service-constants.js';
import type { WorkspaceConfig } from '../../../../src/services/config/config-types.js';

declareDimensions(
  'tests/unit/services/rd-swarm/rd-swarm-graph-builder.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'returns structured graph data; CLI rendering is tested elsewhere' }]
);

const roots: string[] = [];
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-rd-swarm-'));
  roots.push(root);
});

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function request(overrides: Partial<RdSwarmPlanRequest> = {}): RdSwarmPlanRequest {
  return {
    skill: 'rd',
    changeId: 'change-1',
    goal: 'ship feature',
    dryRun: true,
    workspaceRoot: root,
    ...overrides
  };
}

function writeLegacyTech(changeId: string, documents: Record<string, string>): string {
  const dir = join(root, changeId, 'rd', 'architecture');
  mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(documents)) {
    writeFileSync(join(dir, name), content, 'utf8');
  }
  return dir;
}

function writeCanonicalTech(changeId: string, approval: string): void {
  const dir = join(root, '.peaks', '_runtime', changeId, 'rd', 'architecture');
  mkdirSync(dir, { recursive: true });
  for (const file of TECH_REQUIRED_ARTIFACTS) {
    const content = file === 'tech-approval-record.md' ? approval : `# ${file}\n`;
    writeFileSync(join(dir, file), content, 'utf8');
  }
  mkdirSync(join(root, '.peaks'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'config.json'), '{"version":"5.0.0"}', 'utf8');
}

const workspaceConfig: WorkspaceConfig = {
  workspaceId: 'ws-1',
  name: 'test workspace',
  rootPath: '',
  installedCapabilityIds: []
};

describe('(behavior) gate reasons and refusals', () => {
  it('when failure is called directly, should build a blocked empty graph', () => {
    // given: a change id, goal and artifact root
    // when: failure builds a graph envelope
    // then: the graph is unavailable with copied reasons and output paths
    const graph = failure(
      { changeId: 'c1', goal: 'g', artifactRoot: 'c1/swarm' },
      ['R1'],
      ['do it'],
      { gateStatus: { techApprovalRequired: true, techStatus: 'missing' }, workerTarget: 25 }
    );
    expect(graph).toEqual({
      changeId: 'c1',
      goal: 'g',
      artifactRoot: 'c1/swarm',
      available: false,
      workerTarget: 25,
      waves: [],
      tasks: [],
      conflictGroups: [],
      outputs: {
        taskGraph: 'c1/swarm/task-graph.json',
        waveManifests: [],
        workerBriefs: [],
        reducerReport: 'c1/swarm/reducer-report.md'
      },
      gateStatus: { techApprovalRequired: true, techStatus: 'missing' },
      blockedReasons: ['R1'],
      nextActions: ['do it']
    });
  });

  it('when target exceeds the cap, should clamp to 40 and add WORKER_CAP_EXCEEDED', () => {
    // given: a request asking for 50 workers without tech approval
    // when: gate reasons are calculated
    // then: the target clamps to MAX_WORKERS and the cap reason is recorded
    const state = buildGateAndReasons(request(), 50, 'change-1', 'ship feature');
    expect(state.target).toBe(MAX_WORKERS);
    expect(state.reasons).toEqual(['WORKER_CAP_EXCEEDED']);
    expect(state.required).toBe(false);
    expect(state.gateStatus).toEqual({
      techApprovalRequired: false,
      techStatus: 'missing',
      skipReason: 'tech-gate-not-required'
    });
  });

  it('when target is exactly the cap, should not add WORKER_CAP_EXCEEDED', () => {
    // given: a request asking for exactly MAX_WORKERS workers
    // when: gate reasons are calculated
    // then: no cap reason is recorded
    const state = buildGateAndReasons(request(), MAX_WORKERS, 'change-1', 'ship feature');
    expect(state.target).toBe(MAX_WORKERS);
    expect(state.reasons).toEqual([]);
  });

  it('when target is below the minimum, should add SMALL_SCOPE', () => {
    // given: a request asking for fewer than MIN_WORKERS workers
    // when: gate reasons are calculated
    // then: SMALL_SCOPE is recorded and the target is unchanged
    const state = buildGateAndReasons(request(), MIN_WORKERS - 1, 'change-1', 'ship feature');
    expect(state.target).toBe(MIN_WORKERS - 1);
    expect(state.reasons).toEqual(['SMALL_SCOPE']);
  });

  it('when tech approval is required and missing, should add both approval reasons', () => {
    // given: a required tech approval with no tech artifacts on disk
    // when: gate reasons are calculated
    // then: TECH_APPROVAL_REQUIRED and TECH_APPROVAL_MISSING are both recorded
    const state = buildGateAndReasons(
      request({ requiresTechApproval: true }),
      25,
      'change-1',
      'ship feature'
    );
    expect(state.techStatus).toBe('missing');
    expect(state.reasons).toEqual(['TECH_APPROVAL_REQUIRED', 'TECH_APPROVAL_MISSING']);
    expect(state.gateStatus).toEqual({
      techApprovalRequired: true,
      techStatus: 'missing'
    });
  });

  it('when tech approval is required and only the approval is missing, should use missing-approval', () => {
    // given: the two docs exist but tech-approval-record.md does not
    // when: gate reasons are calculated
    // then: missing-approval still triggers both approval reasons
    writeLegacyTech('change-1', {
      'frontend-tech-doc.md': '# f\n',
      'backend-tech-doc.md': '# b\n'
    });
    const state = buildGateAndReasons(
      request({ requiresTechApproval: true }),
      25,
      'change-1',
      'ship feature'
    );
    expect(state.techStatus).toBe('missing-approval');
    expect(state.reasons).toEqual(['TECH_APPROVAL_REQUIRED', 'TECH_APPROVAL_MISSING']);
  });

  it('when tech approval is required and not approved, should omit TECH_APPROVAL_MISSING', () => {
    // given: all three legacy files exist with a non-approved record
    // when: gate reasons are calculated
    // then: only TECH_APPROVAL_REQUIRED is recorded
    writeLegacyTech('change-1', {
      'frontend-tech-doc.md': '# f\n',
      'backend-tech-doc.md': '# b\n',
      'tech-approval-record.md': 'status: pending\n'
    });
    const state = buildGateAndReasons(
      request({ requiresTechApproval: true }),
      25,
      'change-1',
      'ship feature'
    );
    expect(state.techStatus).toBe('not-approved');
    expect(state.reasons).toEqual(['TECH_APPROVAL_REQUIRED']);
  });

  it('when tech approval is required and approved, should record no tech reasons', () => {
    // given: all three legacy files exist with a status: approved record
    // when: gate reasons are calculated
    // then: techStatus is approved and reasons is empty
    writeLegacyTech('change-1', {
      'frontend-tech-doc.md': '# f\n',
      'backend-tech-doc.md': '# b\n',
      'tech-approval-record.md': '  status: approved  \n'
    });
    const state = buildGateAndReasons(
      request({ requiresTechApproval: true }),
      25,
      'change-1',
      'ship feature'
    );
    expect(state.techStatus).toBe('approved');
    expect(state.reasons).toEqual([]);
  });

  it('when small scope and missing approval overlap, should refuse on small scope first', () => {
    // given: a small target with a required but missing tech approval
    // when: a refusal is requested
    // then: the small-scope remediation is returned first
    const state = buildGateAndReasons(
      request({ requiresTechApproval: true }),
      10,
      'change-1',
      'ship feature'
    );
    const refusal = refusalFor(state, {
      changeId: 'change-1',
      goal: 'ship feature',
      artifactRoot: 'change-1/swarm'
    });
    expect(refusal?.available).toBe(false);
    expect(refusal?.blockedReasons).toEqual([
      'SMALL_SCOPE',
      'TECH_APPROVAL_REQUIRED',
      'TECH_APPROVAL_MISSING'
    ]);
    expect(refusal?.nextActions).toEqual([
      'Describe the small scope in natural language or increase the worker target to at least 25.'
    ]);
  });

  it('when tech approval is required but not approved, should refuse with approval action', () => {
    // given: a sufficient target with required approval that is not approved
    // when: a refusal is requested
    // then: the approval remediation is returned
    writeLegacyTech('change-1', {
      'frontend-tech-doc.md': '# f\n',
      'backend-tech-doc.md': '# b\n',
      'tech-approval-record.md': 'status: pending\n'
    });
    const state = buildGateAndReasons(
      request({ requiresTechApproval: true }),
      25,
      'change-1',
      'ship feature'
    );
    const refusal = refusalFor(state, {
      changeId: 'change-1',
      goal: 'ship feature',
      artifactRoot: 'change-1/swarm'
    });
    expect(refusal?.available).toBe(false);
    expect(refusal?.workerTarget).toBe(25);
    expect(refusal?.nextActions).toEqual([
      'Review and approve the technical plan before running the RD swarm.'
    ]);
  });

  it('when the scope and approval gates pass, should return no refusal', () => {
    // given: a sufficient target with no required tech approval
    // when: a refusal is requested
    // then: null is returned
    const state = buildGateAndReasons(request(), 25, 'change-1', 'ship feature');
    expect(
      refusalFor(state, {
        changeId: 'change-1',
        goal: 'ship feature',
        artifactRoot: 'change-1/swarm'
      })
    ).toBeNull();
  });
});

describe('(integration) tech status probing', () => {
  it('when the canonical workspace is approved, should report approved', () => {
    // given: a configured workspace whose canonical session has all approved artifacts
    // when: gate reasons are calculated with a workspace
    // then: the canonical approved status short-circuits the legacy probe
    writeCanonicalTech('change-1', 'status: approved\n');
    const state = buildGateAndReasons(
      request({
        requiresTechApproval: true,
        workspace: { ...workspaceConfig, rootPath: root }
      }),
      25,
      'change-1',
      'ship feature'
    );
    expect(state.techStatus).toBe('approved');
    expect(state.reasons).toEqual([]);
  });

  it('when the canonical workspace is not approved but legacy files approve, should report approved', () => {
    // given: a canonical session with a pending record and approved legacy files
    // when: gate reasons are calculated with a workspace
    // then: the fallback legacy probe reports approved
    writeCanonicalTech('change-1', 'status: pending\n');
    writeLegacyTech('change-1', {
      'frontend-tech-doc.md': '# f\n',
      'backend-tech-doc.md': '# b\n',
      'tech-approval-record.md': 'status: approved\n'
    });
    const state = buildGateAndReasons(
      request({
        requiresTechApproval: true,
        workspace: { ...workspaceConfig, rootPath: root }
      }),
      25,
      'change-1',
      'ship feature'
    );
    expect(state.techStatus).toBe('approved');
  });

  it('when the approval record path is a directory, should treat it as not-approved', () => {
    // given: the two docs as files and tech-approval-record.md as a directory
    // when: gate reasons are calculated
    // then: the read failure is caught and techStatus is not-approved
    const dir = writeLegacyTech('change-1', {
      'frontend-tech-doc.md': '# f\n',
      'backend-tech-doc.md': '# b\n'
    });
    mkdirSync(join(dir, 'tech-approval-record.md'));
    const state = buildGateAndReasons(
      request({ requiresTechApproval: true }),
      25,
      'change-1',
      'ship feature'
    );
    expect(state.techStatus).toBe('not-approved');
    expect(state.reasons).toEqual(['TECH_APPROVAL_REQUIRED']);
  });

  it('when the session id is invalid, should fall back to the legacy location', () => {
    // given: an invalid session id that makes the canonical resolver throw
    // when: gate reasons are calculated
    // then: the throw is caught and the missing legacy files produce missing
    const state = buildGateAndReasons(request(), 25, 'bad/id', 'ship feature');
    expect(state.techStatus).toBe('missing');
    expect(state.reasons).toEqual([]);
  });
});

describe('(render) available graph shape', () => {
  it('when planning at the minimum target, should emit 25 tasks across five ordered waves', () => {
    // given: a request for 25 workers with no required approval
    // when: gate state and the available graph are built
    // then: waves, task dependencies, conflict groups and outputs follow the contract
    const input = request();
    const state = buildGateAndReasons(input, 25, 'change-1', 'ship feature');
    const graph = buildAvailableGraph(input, 'change-1', 'ship feature', {
      artifactRoot: 'change-1/swarm',
      state
    });
    expect(graph.available).toBe(true);
    expect(graph.workerTarget).toBe(25);
    expect(graph.blockedReasons).toEqual([]);
    expect(graph.nextActions).toEqual([]);
    expect(graph.waves.map((w) => w.name)).toEqual([
      'discovery',
      'planning',
      'implementation candidates',
      'quality gates',
      'reducer'
    ]);
    expect(graph.waves.map((w) => w.taskIds.length)).toEqual([5, 5, 9, 5, 1]);
    expect(graph.tasks).toHaveLength(25);
    expect(graph.tasks.find((t) => t.taskId === 'rd-frontend-scan')).toMatchObject({
      wave: 'discovery',
      workerKind: 'rd-frontend-scan',
      purpose: 'rd-frontend-scan for ship feature',
      inputs: ['ship feature'],
      outputs: ['workers/rd-frontend-scan/brief.md'],
      dependsOn: [],
      conflictGroup: 'group-discovery',
      targetArea: 'discovery',
      expectedEvidence: 'rd-frontend-scan-evidence.md'
    });
    expect(graph.tasks.find((t) => t.taskId === 'rd-frontend-slicer')?.dependsOn).toEqual(
      graph.waves[0]?.taskIds
    );
    expect(graph.tasks.find((t) => t.taskId === 'rd-impl-001')).toMatchObject({
      wave: 'implementation candidates',
      targetArea: 'slice-1',
      conflictGroup: 'group-implementation-candidates',
      dependsOn: graph.waves[1]?.taskIds
    });
    expect(graph.tasks.find((t) => t.taskId === 'rd-impl-009')?.targetArea).toBe('slice-9');
    expect(graph.tasks.find((t) => t.taskId === 'rd-reducer-worker')).toMatchObject({
      wave: 'reducer',
      conflictGroup: 'group-reducer',
      dependsOn: graph.waves[3]?.taskIds
    });
    const groups = graph.conflictGroups.map((g) => ({
      groupId: g.groupId,
      policy: g.parallelismPolicy,
      count: g.ownedPaths.length
    }));
    expect(groups).toEqual([
      { groupId: 'group-discovery', policy: 'parallel', count: 5 },
      { groupId: 'group-planning', policy: 'parallel', count: 5 },
      { groupId: 'group-implementation-candidates', policy: 'parallel', count: 9 },
      { groupId: 'group-quality-gates', policy: 'parallel', count: 5 },
      { groupId: 'group-reducer', policy: 'sequential', count: 1 }
    ]);
    expect(graph.conflictGroups[0]?.ownedPaths[0]).toBe(
      'change-1/swarm/workers/rd-frontend-scan/brief.md'
    );
    expect(graph.conflictGroups[0]?.reason).toBe(
      'discovery workers have isolated artifact ownership'
    );
    expect(graph.outputs.taskGraph).toBe('change-1/swarm/task-graph.json');
    expect(graph.outputs.reducerReport).toBe('change-1/swarm/reducer-report.md');
    expect(graph.outputs.waveManifests).toEqual([
      'change-1/swarm/waves/wave-1-discovery.json',
      'change-1/swarm/waves/wave-2-planning.json',
      'change-1/swarm/waves/wave-3-implementation candidates.json',
      'change-1/swarm/waves/wave-4-quality gates.json',
      'change-1/swarm/waves/wave-5-reducer.json'
    ]);
    expect(graph.outputs.workerBriefs).toHaveLength(25);
    expect(graph.outputs.workerBriefs[0]).toBe('change-1/swarm/workers/rd-frontend-scan/brief.md');
    expect(graph.gateStatus).toEqual(state.gateStatus);
  });

  it('when target is capped, should report 40 tasks and a cap next action', () => {
    // given: a request for 41 workers
    // when: the graph is built from the capped gate state
    // then: 24 implementation tasks fill the 40 target and a cap action is set
    const input = request();
    const state = buildGateAndReasons(input, 41, 'change-1', 'ship feature');
    const graph = buildAvailableGraph(input, 'change-1', 'ship feature', {
      artifactRoot: 'change-1/swarm',
      state
    });
    expect(state.reasons).toEqual(['WORKER_CAP_EXCEEDED']);
    expect(graph.workerTarget).toBe(40);
    expect(graph.tasks).toHaveLength(40);
    expect(graph.waves[2]?.taskIds).toHaveLength(24);
    expect(graph.blockedReasons).toEqual(['WORKER_CAP_EXCEEDED']);
    expect(graph.nextActions).toEqual(['Worker target was capped at 40.']);
  });

  it('when target is below 17, should keep at least one implementation task', () => {
    // given: a target of one worker
    // when: the graph is built directly from the gate state
    // then: only one implementation task exists and its conflict group is sequential
    const input = request();
    const state: GateAndReasons = {
      ...buildGateAndReasons(input, 1, 'change-1', 'ship feature')
    };
    const graph = buildAvailableGraph(input, 'change-1', 'ship feature', {
      artifactRoot: 'change-1/swarm',
      state
    });
    expect(graph.waves[2]?.taskIds).toEqual(['rd-impl-001']);
    expect(graph.tasks).toHaveLength(17);
    const group = graph.conflictGroups.find((g) => g.groupId === 'group-implementation-candidates');
    expect(group?.parallelismPolicy).toBe('sequential');
    expect(group?.ownedPaths).toEqual(['change-1/swarm/workers/rd-impl-001/brief.md']);
  });

  it('when the change id escapes the workspace, should throw the boundary error message', () => {
    // given: a change id of .. that resolves outside the workspace root
    // when: the graph outputs are planned
    // then: the boundary error is thrown
    const input = request({ changeId: '..' });
    const state = buildGateAndReasons(input, 25, '..', 'ship feature');
    expect(() =>
      buildAvailableGraph(input, '..', 'ship feature', {
        artifactRoot: '../swarm',
        state
      })
    ).toThrow(/resolves outside artifact root/);
  });
});
