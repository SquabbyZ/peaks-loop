// tests/unit/services/workflow/workflow-autonomous-service.test.ts
//
// High-level autonomous workflow planner: ready vs blocked envelopes, resume
// artifact status wiring, mvp/storage projections, workspace resolution and
// request validation errors. All artifact workspaces and project roots live
// under os.tmpdir() and are cleaned up after each test.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  AUTONOMOUS_CONSTRAINTS,
  RESUME_ARTIFACTS_INVALID_NEXT_ACTIONS,
  RESUME_ARTIFACTS_MISSING_NEXT_ACTIONS
} from '../../../../src/services/workflow/workflow-autonomous-helpers.js';
import { createAutonomousWorkflowPlan } from '../../../../src/services/workflow/workflow-autonomous-service.js';
import type { AutonomousWorkflowRequest } from '../../../../src/services/workflow/workflow-autonomous-types.js';
import type { WorkspaceConfig } from '../../../../src/services/config/config-types.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';
import { WORKSPACE_UNAVAILABLE_NEXT_ACTIONS } from '../../../../src/shared/planner-response.js';

declareDimensions('tests/unit/services/workflow/workflow-autonomous-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SID = 'sess-auto';
const GOAL = 'fix typo in docs';
const TECH_ARTIFACTS = [
  'frontend-tech-doc.md',
  'backend-tech-doc.md',
  'contract-tech-doc.md',
  'test-tech-doc.md',
  'platform-tech-doc.md',
  'security-tech-doc.md',
  'ci-tech-doc.md',
  'migration-tech-doc.md',
  'tech-review-report.md',
  'tech-approval-record.md'
] as const;
const roots: string[] = [];

type RequestOverrides = {
  readonly mode?: AutonomousWorkflowRequest['mode'];
  readonly codeMode?: NonNullable<AutonomousWorkflowRequest['codeMode']>;
  readonly goal?: string;
  readonly maxWorkers?: number;
  readonly artifactWorkspacePath?: string;
  readonly workspace?: WorkspaceConfig;
  readonly config?: NonNullable<AutonomousWorkflowRequest['config']>;
};

function tempRoot(prefix = 'peaks-autonomous-'): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function makeRequest(overrides: RequestOverrides = {}): AutonomousWorkflowRequest {
  return {
    mode: overrides.mode ?? 'code',
    ...(overrides.codeMode !== undefined ? { codeMode: overrides.codeMode } : {}),
    sessionId: SID,
    goal: overrides.goal ?? GOAL,
    ...(overrides.maxWorkers !== undefined ? { maxWorkers: overrides.maxWorkers } : {}),
    dryRun: true,
    ...(overrides.artifactWorkspacePath !== undefined
      ? { artifactWorkspacePath: overrides.artifactWorkspacePath }
      : {}),
    ...(overrides.workspace !== undefined ? { workspace: overrides.workspace } : {}),
    ...(overrides.config !== undefined ? { config: overrides.config } : {})
  };
}

function makeWorkspace(): { workspace: WorkspaceConfig; artifactPath: string } {
  const root = tempRoot('peaks-auto-ws-');
  const artifactPath = join(root, 'artifact-workspace');
  mkdirSync(join(artifactPath, '.peaks'), { recursive: true });
  writeFileSync(join(artifactPath, '.peaks', 'config.json'), '{}', 'utf8');
  return {
    workspace: {
      workspaceId: 'ws-auto',
      name: 'Auto Workspace',
      rootPath: root,
      artifactStorage: { mode: 'local', localPath: artifactPath },
      installedCapabilityIds: []
    },
    artifactPath
  };
}

function writeApprovedTechArtifacts(artifactPath: string): void {
  const archDir = join(getSessionDir(artifactPath, SID), 'rd', 'architecture');
  mkdirSync(archDir, { recursive: true });
  for (const name of TECH_ARTIFACTS) {
    const content = name === 'tech-approval-record.md' ? 'status: approved\n' : `# ${name}\n`;
    writeFileSync(join(archDir, name), content, 'utf8');
  }
}

function markdownDoc(artifactType: string, body: readonly string[]): string {
  return [
    '---',
    `sessionId: ${SID}`,
    `artifactType: ${artifactType}`,
    'status: passed',
    '---',
    ...body
  ].join('\n');
}

function writeResumeBundle(artifactPath: string, goal: string): void {
  const sessionDir = getSessionDir(artifactPath, SID);
  const write = (relativePath: string, content: string): void => {
    const full = join(sessionDir, relativePath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  };
  const meta = (artifactType: string): Record<string, unknown> => ({
    sessionId: SID,
    artifactType,
    status: 'ready'
  });
  write(
    'prd/autonomous-goal-package.json',
    JSON.stringify({
      ...meta('goal-package'),
      goal,
      doneCondition: 'all checks pass',
      resumeCondition: 'resume after verification',
      acceptanceCriteria: ['criterion one']
    })
  );
  write(
    'rd/swarm/autonomous-rd-plan.json',
    JSON.stringify({
      ...meta('rd-plan'),
      workerQueueStatus: 'ready',
      taskCount: 2,
      reducerRequired: true
    })
  );
  write(
    'rd/swarm/checkpoints/checkpoint-1.json',
    JSON.stringify({
      ...meta('checkpoint'),
      checkpointId: 'checkpoint-1',
      createdAt: '2026-12-22T00:00:00.000Z',
      workerQueueState: { tasks: [] },
      validationRefs: ['evidence-1.md']
    })
  );
  write(
    'rd/swarm/evidence/validation-report.md',
    markdownDoc('validation-report', [
      'Validation summary: ok',
      'Checks: unit',
      'Result: passed',
      'Evidence refs:',
      '- evidence-1.md'
    ])
  );
  write('rd/swarm/evidence/evidence-1.md', '# evidence\n');
  write(
    'rd/swarm/resume-instructions.md',
    markdownDoc('resume-instructions', [
      'Resume steps: verify checkpoint',
      'Preconditions: artifacts present',
      'Blocked actions: install capabilities',
      'Next actions: continue plan'
    ])
  );
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — readiness and resume artifact status', () => {
  it('when the workspace is valid but resume artifacts are absent, should block with missing guidance', () => {
    // given: a valid workspace with approved tech artifacts and no resume bundle
    // when: createAutonomousWorkflowPlan runs
    // then: the plan is preview with only the resume-missing reason and action
    const { workspace, artifactPath } = makeWorkspace();
    writeApprovedTechArtifacts(artifactPath);

    const plan = createAutonomousWorkflowPlan(makeRequest({ workspace }));

    expect(plan.available).toBe(false);
    expect(plan.behavior).toBe('preview');
    expect(plan.blockedReasons).toEqual(['resume-artifacts-missing']);
    expect(plan.nextActions).toEqual([...RESUME_ARTIFACTS_MISSING_NEXT_ACTIONS]);
    expect(plan.resumePlan.status).toBe('preview');
    expect(plan.mvpPackage.ready).toBe(false);
  });

  it('when resume artifacts are present but invalid, should block with invalid guidance', () => {
    // given: a valid workspace with approved tech artifacts and a goal-mismatched resume bundle
    // when: createAutonomousWorkflowPlan runs
    // then: the plan is preview with the resume-invalid reason and action
    const { workspace, artifactPath } = makeWorkspace();
    writeApprovedTechArtifacts(artifactPath);
    writeResumeBundle(artifactPath, 'a different goal');

    const plan = createAutonomousWorkflowPlan(makeRequest({ workspace }));

    expect(plan.available).toBe(false);
    expect(plan.behavior).toBe('preview');
    expect(plan.blockedReasons).toEqual(['resume-artifacts-invalid']);
    expect(plan.nextActions).toEqual([...RESUME_ARTIFACTS_INVALID_NEXT_ACTIONS]);
    expect(plan.resumePlan.status).toBe('preview');
  });

  it('when no workspace is supplied, should report workspace-unavailable actions and null storage', () => {
    // given: a team request with no workspace and economy mode explicitly disabled
    // when: createAutonomousWorkflowPlan runs
    // then: blocked reasons cover workspace and resume absence, with workspace actions only
    const plan = createAutonomousWorkflowPlan(
      makeRequest({
        mode: 'team',
        goal: 'ship feature',
        config: {
          economyMode: false,
          swarmMode: true,
          providers: { anthropic: { model: 'claude-x' } }
        }
      })
    );

    expect(plan.available).toBe(false);
    expect(plan.behavior).toBe('preview');
    expect(plan.routePlan.routePolicy).toBe('team-rd-limited-multi-model');
    expect(plan.routePlan.modeStatus).toMatchObject({
      economyModeEnabled: false,
      swarmModeEnabled: true,
      executionModelSource: 'planner-reviewer-strongest-model'
    });
    expect(plan.routePlan.modeStatus.executionModelId.length).toBeGreaterThan(0);
    expect(plan.blockedReasons).toContain('artifact-workspace-unavailable');
    expect(plan.blockedReasons).toContain('resume-artifacts-missing');
    expect(plan.nextActions).toEqual([...WORKSPACE_UNAVAILABLE_NEXT_ACTIONS]);
    expect(plan.storagePlan).toEqual({
      scope: 'user-local',
      artifactWorkspacePath: null,
      memoryBackupPath: null
    });
    expect(plan.resumePlan.status).toBe('preview');
    expect(plan.mvpPackage).toMatchObject({
      mode: 'team',
      executionMode: 'preview',
      dryRun: true,
      ready: false,
      routePolicy: 'team-rd-limited-multi-model'
    });
    expect(plan.mvpPackage.codeMode).toBeUndefined();
  });

  it('when no config or maxWorkers is supplied, should default to forty workers and economy routing', () => {
    // given: a code request with no config, maxWorkers, workspace or codeMode
    // when: createAutonomousWorkflowPlan runs
    // then: defaults drive routing, worker target and unavailable next actions
    const plan = createAutonomousWorkflowPlan(makeRequest({ goal: 'ship new feature' }));

    expect(plan.rdPlan.workerTarget).toBe(40);
    expect(plan.rdPlan.swarmMode).toBe(true);
    expect(plan.routePlan.modeStatus).toMatchObject({
      economyModeEnabled: true,
      swarmModeEnabled: true,
      executionModelSource: 'config.providers',
      executionModelId: 'claude-opus-4-7'
    });
    expect(plan.mvpPackage.codeMode).toBe('full-auto');
    expect(plan.blockedReasons).toContain('artifact-workspace-unavailable');
    expect(plan.blockedReasons).toContain('resume-artifacts-missing');
    expect(plan.nextActions).toEqual([...WORKSPACE_UNAVAILABLE_NEXT_ACTIONS]);
  });

  it('when swarm mode is disabled in config, should propagate the disabled flag to both plans', () => {
    // given: a request with swarmMode false and a configured provider
    // when: createAutonomousWorkflowPlan runs
    // then: both the router plan and autonomous rd plan report swarm mode disabled
    const plan = createAutonomousWorkflowPlan(
      makeRequest({
        goal: 'ship feature',
        config: { swarmMode: false, providers: { anthropic: { model: 'claude-x' } } }
      })
    );

    expect(plan.routePlan.modeStatus.swarmModeEnabled).toBe(false);
    expect(plan.routePlan.modeStatus.executionModelId).toBe('claude-x');
    expect(plan.routePlan.rdPlan.swarmMode).toBe(false);
    expect(plan.rdPlan.swarmMode).toBe(false);
    expect(plan.blockedReasons).toContain('artifact-workspace-unavailable');
  });

  it('when maxWorkers is below the safe floor, should carry the worker-count blocked reason', () => {
    // given: a guided code request with explicit maxWorkers ten and configured providers
    // when: createAutonomousWorkflowPlan runs
    // then: economy routing and guided codeMode apply while the worker floor blocks
    const plan = createAutonomousWorkflowPlan(
      makeRequest({
        codeMode: 'guided',
        maxWorkers: 10,
        goal: 'refactor module',
        config: { economyMode: true, providers: { openai: { model: 'gpt-x' } } }
      })
    );

    expect(plan.routePlan.modeStatus).toMatchObject({
      economyModeEnabled: true,
      executionModelSource: 'config.providers',
      executionModelId: 'gpt-x'
    });
    expect(plan.routePlan.codeMode).toBe('guided');
    expect(plan.mvpPackage.codeMode).toBe('guided');
    expect(plan.blockedReasons).toContain('worker-count-below-target');
  });
});

describe('integration — artifact workspace resolution', () => {
  it('when an explicit artifact path is supplied, should prefer it over the workspace local path', () => {
    // given: a workspace whose local artifact path lacks a marker and a valid explicit path
    // when: createAutonomousWorkflowPlan runs with artifactWorkspacePath set
    // then: the explicit path backs storage and the plan becomes ready
    const root = tempRoot('peaks-auto-explicit-');
    const invalidLocal = join(root, 'local-artifacts');
    mkdirSync(invalidLocal, { recursive: true });
    const workspace: WorkspaceConfig = {
      workspaceId: 'ws-auto',
      name: 'Auto Workspace',
      rootPath: root,
      artifactStorage: { mode: 'local', localPath: invalidLocal },
      installedCapabilityIds: []
    };
    const explicit = join(root, 'explicit-artifacts');
    mkdirSync(join(explicit, '.peaks'), { recursive: true });
    writeFileSync(join(explicit, '.peaks', 'config.json'), '{}', 'utf8');
    writeApprovedTechArtifacts(explicit);
    writeResumeBundle(explicit, GOAL);

    const plan = createAutonomousWorkflowPlan(
      makeRequest({ workspace, artifactWorkspacePath: explicit })
    );

    expect(plan.available).toBe(true);
    expect(plan.behavior).toBe('ready');
    expect(plan.blockedReasons).toEqual([]);
    expect(plan.storagePlan.artifactWorkspacePath).toBe(explicit);
    expect(plan.storagePlan.memoryBackupPath).toBe(
      join(explicit, '.peaks', 'memory-backups', 'project-memory-primary')
    );
  });

  it('when only an artifact path is supplied without a workspace, should keep storage paths but stay blocked', () => {
    // given: an explicit artifact path with a valid marker but no workspace config
    // when: createAutonomousWorkflowPlan runs
    // then: storage records the path while availability stays false with workspace actions
    const root = tempRoot('peaks-auto-no-ws-');
    const artifactPath = join(root, 'artifacts');
    mkdirSync(join(artifactPath, '.peaks'), { recursive: true });
    writeFileSync(join(artifactPath, '.peaks', 'config.json'), '{}', 'utf8');

    const plan = createAutonomousWorkflowPlan(makeRequest({ artifactWorkspacePath: artifactPath }));

    expect(plan.available).toBe(false);
    expect(plan.blockedReasons).toContain('artifact-workspace-unavailable');
    expect(plan.blockedReasons).toContain('resume-artifacts-missing');
    expect(plan.nextActions).toEqual([...WORKSPACE_UNAVAILABLE_NEXT_ACTIONS]);
    expect(plan.storagePlan).toEqual({
      scope: 'user-local',
      artifactWorkspacePath: artifactPath,
      memoryBackupPath: join(artifactPath, '.peaks', 'memory-backups', 'project-memory-primary')
    });
  });
});

describe('render — ready plan envelope and mvp projection', () => {
  it('when all artifacts are approved and valid, should return a ready plan with wired projections', () => {
    // given: a valid temp workspace with approved tech artifacts and a complete resume bundle
    // when: createAutonomousWorkflowPlan runs with a goal carrying surrounding spaces
    // then: the plan is ready, unblocked, and mirrors route, rd, capability and resume projections
    const { workspace, artifactPath } = makeWorkspace();
    writeApprovedTechArtifacts(artifactPath);
    writeResumeBundle(artifactPath, GOAL);

    const plan = createAutonomousWorkflowPlan(makeRequest({ goal: `  ${GOAL}  `, workspace }));

    expect(plan.available).toBe(true);
    expect(plan.behavior).toBe('ready');
    expect(plan.goal).toBe(GOAL);
    expect(plan.dryRun).toBe(true);
    expect(plan.blockedReasons).toEqual([]);
    expect(plan.nextActions).toEqual([]);
    expect(plan.goalPackage).toMatchObject({ sessionId: SID, goal: GOAL });
    expect(plan.goalCommand).toMatchObject({
      command: `/goal ${plan.goalPackage.doneCondition}`,
      durable: false
    });
    expect(plan.goalCommand.reason).toContain('Peaks artifacts remain the durable state');
    expect(plan.constraints).toEqual([...AUTONOMOUS_CONSTRAINTS]);
    expect(plan.modelAssignments).toEqual(plan.routePlan.modelAssignments);
    expect(plan.rdPlan.waves.length).toBeGreaterThan(0);
    expect(plan.resumePlan).toMatchObject({ status: 'ready' });
    expect(plan.resumePlan.requiredArtifacts).toHaveLength(5);
    expect(plan.mvpPackage).toMatchObject({
      mode: 'code',
      codeMode: 'full-auto',
      executionMode: 'preview',
      dryRun: true,
      ready: true,
      routePolicy: 'code-broad-multi-model'
    });
    expect(plan.mvpPackage.rdWaveNames).toEqual(plan.rdPlan.waves.map((wave) => wave.name));
    expect(plan.mvpPackage.capabilitySurfaces).toEqual(plan.capabilityPlan.surfaces);
    expect(plan.mvpPackage.capabilityCountBySurface).toEqual(plan.capabilityPlan.surfaceSummary);
    expect(plan.capabilityPlan.surfaces).toEqual(['skill', 'mcp', 'plugin', 'expert']);
    expect(plan.storagePlan).toEqual({
      scope: 'user-local',
      artifactWorkspacePath: artifactPath,
      memoryBackupPath: join(artifactPath, '.peaks', 'memory-backups', 'project-memory-primary')
    });
  });
});

describe('a11y — request validation error messages', () => {
  it('when the goal is blank, should throw the non-empty goal error', () => {
    // given: a request whose goal is only whitespace
    // when: createAutonomousWorkflowPlan runs
    // then: the goal error is thrown before any planning
    expect(() => createAutonomousWorkflowPlan(makeRequest({ goal: '   ' }))).toThrow(
      'Goal must be non-empty'
    );
  });

  it('when the workflow mode is unsupported, should throw the router mode error', () => {
    // given: a request cast to an unsupported workflow mode
    // when: createAutonomousWorkflowPlan runs
    // then: the router rejects the mode with a readable message
    expect(() =>
      createAutonomousWorkflowPlan(
        makeRequest({ mode: 'bogus' as AutonomousWorkflowRequest['mode'] })
      )
    ).toThrow('Unsupported workflow mode');
  });

  it('when team mode is combined with a codeMode, should throw the codeMode constraint error', () => {
    // given: a team request that also supplies a codeMode value
    // when: createAutonomousWorkflowPlan runs
    // then: the router refuses the invalid combination
    expect(() =>
      createAutonomousWorkflowPlan(makeRequest({ mode: 'team', codeMode: 'guided' }))
    ).toThrow('codeMode requires code workflow mode');
  });
});
