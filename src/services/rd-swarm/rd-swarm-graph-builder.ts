/**
 * RD swarm graph construction — gate/reason calculation and the available
 * graph. Split out of `rd-swarm-service.ts` to keep that module under the
 * raw-line cap; the planner entry point re-exports nothing new from here.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { WorkspaceConfig } from '../config/config-types.js';
import { planArtifactPath } from '../openspec/artifact-boundary.js';
import { getTechStatus as getLegacyTechStatus } from '../tech/tech-service.js';

import type { RdTask, RdTaskGraph, RdWaveName } from './rd-swarm-types.js';

export type RdSwarmPlanRequest = {
  skill: string;
  changeId: string;
  goal: string;
  maxWorkers?: number;
  dryRun: true;
  workspaceRoot: string;
  targetRepoRoot?: string;
  requiresTechApproval?: boolean;
  workspace?: WorkspaceConfig;
};

export type GateStatus = RdTaskGraph['gateStatus'];

export const MIN_WORKERS = 25;
export const MAX_WORKERS = 40;
const WORKER_INDEX_PAD_WIDTH = 3;
const REQUIRED_TECH_FILES = [
  'frontend-tech-doc.md',
  'backend-tech-doc.md',
  'tech-approval-record.md'
];

export function failure(
  input: Pick<RdTaskGraph, 'changeId' | 'goal' | 'artifactRoot'>,
  reasons: string[],
  actions: string[],
  { gateStatus, workerTarget }: { gateStatus: GateStatus; workerTarget: number }
): RdTaskGraph {
  return {
    ...input,
    available: false,
    workerTarget,
    waves: [],
    tasks: [],
    conflictGroups: [],
    outputs: {
      taskGraph: `${input.artifactRoot}/task-graph.json`,
      waveManifests: [],
      workerBriefs: [],
      reducerReport: `${input.artifactRoot}/reducer-report.md`
    },
    gateStatus,
    blockedReasons: reasons,
    nextActions: actions
  };
}

function localTechStatus(input: RdSwarmPlanRequest): string {
  try {
    const canonical = getLegacyTechStatus({
      sessionId: input.changeId,
      artifactWorkspacePath: input.workspaceRoot,
      ...(input.workspace ? { workspace: input.workspace } : {})
    });
    if (canonical.status === 'approved') return 'approved';
  } catch (error: unknown) {
    void error; // pure planner fallback for an unconfigured workspace
  }
  const root = join(input.workspaceRoot, input.changeId, 'rd', 'architecture');
  const missing = REQUIRED_TECH_FILES.filter((name) => !existsSync(join(root, name)));
  if (missing.length > 0)
    return missing.includes('tech-approval-record.md') && missing.length === 1
      ? 'missing-approval'
      : 'missing';
  try {
    return readFileSync(join(root, 'tech-approval-record.md'), 'utf8')
      .split(/\r?\n/)
      .some((line) => line.trim() === 'status: approved')
      ? 'approved'
      : 'not-approved';
  } catch {
    return 'not-approved';
  }
}

function path(input: RdSwarmPlanRequest, template: string): string {
  const result = planArtifactPath({
    changeId: input.changeId,
    workspaceRoot: input.workspaceRoot,
    role: 'rd',
    requestId: 'swarm',
    template
  });
  if (!result.ok) throw new Error(result.error.message);
  return result.value.jsonSafeRelativePath;
}

function createTask(
  taskId: string,
  wave: RdWaveName,
  goal: string,
  { dependencies, index }: { dependencies: string[]; index: number }
): RdTask {
  const output = `workers/${taskId}/brief.md`;
  return {
    taskId,
    wave,
    workerKind: taskId,
    purpose: `${taskId} for ${goal}`,
    inputs: [goal],
    outputs: [output],
    dependsOn: [...dependencies],
    conflictGroup: `group-${wave.replace(/\s/g, '-')}`,
    targetArea: wave === 'implementation candidates' ? `slice-${index + 1}` : wave,
    expectedEvidence: `${taskId}-evidence.md`
  };
}

function taskIds(target: number): Record<RdWaveName, string[]> {
  const discovery = [
    'rd-frontend-scan',
    'rd-backend-scan',
    'rd-test-scan',
    'rd-contract-scan',
    'rd-risk-scan'
  ];
  const planning = [
    'rd-frontend-slicer',
    'rd-backend-slicer',
    'rd-unit-test-slicer',
    'rd-contract-planner',
    'rd-quality-gate-planner'
  ];
  const quality = [
    'rd-code-review-worker',
    'rd-security-review-worker',
    'rd-typecheck-worker',
    'rd-coverage-worker',
    'rd-regression-worker'
  ];
  const implementationCount = Math.max(
    1,
    target - discovery.length - planning.length - quality.length - 1
  );
  const implementation = Array.from(
    { length: implementationCount },
    (_, i) => `rd-impl-${String(i + 1).padStart(WORKER_INDEX_PAD_WIDTH, '0')}`
  );
  return {
    discovery,
    planning,
    'implementation candidates': implementation,
    'quality gates': quality,
    reducer: ['rd-reducer-worker']
  };
}

export interface GateAndReasons {
  readonly target: number;
  readonly reasons: string[];
  readonly required: boolean;
  readonly techStatus: GateStatus['techStatus'];
  readonly gateStatus: GateStatus;
}

/** Worker cap, scope reasons, tech gate and its reasons — in one place. */
export function buildGateAndReasons(
  input: RdSwarmPlanRequest,
  requested: number,
  changeId: string,
  goal: string
): GateAndReasons {
  const target = Math.min(requested, MAX_WORKERS);
  const reasons: string[] = requested > MAX_WORKERS ? ['WORKER_CAP_EXCEEDED'] : [];
  if (requested < MIN_WORKERS) reasons.push('SMALL_SCOPE');
  const required = input.requiresTechApproval === true;
  const techStatus = localTechStatus({ ...input, changeId, goal });
  const gateStatus: GateStatus = {
    techApprovalRequired: required,
    techStatus,
    ...(required ? {} : { skipReason: 'tech-gate-not-required' })
  };
  if (required && techStatus !== 'approved') {
    reasons.push('TECH_APPROVAL_REQUIRED');
    if (techStatus === 'missing-approval' || techStatus === 'missing')
      reasons.push('TECH_APPROVAL_MISSING');
  }
  return { target, reasons, required, techStatus, gateStatus };
}

/** The scope / tech refusals that stop a graph from being planned. */
export function refusalFor(
  state: GateAndReasons,
  fields: { changeId: string; goal: string; artifactRoot: string }
): RdTaskGraph | null {
  if (state.reasons.includes('SMALL_SCOPE'))
    return failure(
      fields,
      state.reasons,
      [
        'Describe the small scope in natural language or increase the worker target to at least 25.'
      ],
      { gateStatus: state.gateStatus, workerTarget: state.target }
    );
  if (state.required && state.techStatus !== 'approved')
    return failure(
      fields,
      state.reasons,
      ['Review and approve the technical plan before running the RD swarm.'],
      { gateStatus: state.gateStatus, workerTarget: state.target }
    );
  return null;
}

/** The available graph: waves, tasks, conflict groups and output paths. */
export function buildAvailableGraph(
  input: RdSwarmPlanRequest,
  changeId: string,
  goal: string,
  { artifactRoot, state }: { artifactRoot: string; state: GateAndReasons }
): RdTaskGraph {
  const { target, reasons, gateStatus } = state;
  const ids = taskIds(target);
  const waves = (Object.entries(ids) as Array<[RdWaveName, string[]]>).map(([name, taskIds]) => ({
    name,
    taskIds
  }));
  const dependencies: Record<RdWaveName, string[]> = {
    discovery: [],
    planning: ids.discovery,
    'implementation candidates': ids.planning,
    'quality gates': ids['implementation candidates'],
    reducer: ids['quality gates']
  };
  const tasks = waves.flatMap(({ name, taskIds: waveTaskIds }) =>
    waveTaskIds.map((id, i) =>
      createTask(id, name, goal, { dependencies: dependencies[name], index: i })
    )
  );
  const conflictGroups = waves.map(({ name, taskIds: waveTaskIds }) => ({
    groupId: `group-${name.replace(/\s/g, '-')}`,
    ownedPaths: waveTaskIds.map((id) => `${artifactRoot}/workers/${id}/brief.md`),
    parallelismPolicy: waveTaskIds.length > 1 ? ('parallel' as const) : ('sequential' as const),
    reason: `${name} workers have isolated artifact ownership`
  }));
  const outputs = buildOutputs(input, waves, tasks);
  return {
    changeId,
    goal,
    available: true,
    workerTarget: target,
    waves,
    tasks,
    conflictGroups,
    artifactRoot,
    outputs,
    gateStatus,
    blockedReasons: reasons,
    nextActions: reasons.includes('WORKER_CAP_EXCEEDED') ? ['Worker target was capped at 40.'] : []
  };
}

/** The artifact paths a planned graph declares. */
function buildOutputs(
  input: RdSwarmPlanRequest,
  waves: RdTaskGraph['waves'],
  tasks: RdTaskGraph['tasks']
): RdTaskGraph['outputs'] {
  return {
    taskGraph: path(input, '<changeId>/swarm/task-graph.json'),
    waveManifests: waves.map((wave, i) =>
      path(input, `<changeId>/swarm/waves/wave-${i + 1}-${wave.name}.json`)
    ),
    workerBriefs: tasks.map((task) => path(input, `<changeId>/swarm/${task.outputs[0]}`)),
    reducerReport: path(input, '<changeId>/swarm/reducer-report.md')
  };
}
