/**
 * `src/services/autonomous-swarm/autonomous-swarm-plan-helpers.ts`
 *
 * Artifact-path, checkpoint, evidence, worker-queue and tech-status helpers the
 * autonomous planner derives its dry-run plan from. Split out of
 * `autonomous-swarm-service.ts` in the size-debt batch: every path, id, status
 * string and fs probe is unchanged.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { planArtifactPath } from '../openspec/artifact-boundary.js';
import type { RdSwarmPlanRequest, RdTaskGraph } from '../rd-swarm/rd-swarm-service.js';
import type {
  Checkpoint,
  EvidenceRequirement,
  WorkerQueueEntry
} from './autonomous-swarm-types.js';

export function readWorkspaceConfigArtifacts(workspaceRoot: string): {
  workspace?: RdSwarmPlanRequest['workspace'];
} {
  // Read the project's workspace config file if present; the rd-swarm
  // service expects a `workspace` field carrying the resolved config so
  // its `getTechStatus` fallback can query the canonical path.
  const configPath = join(workspaceRoot, '.peaks', 'workspace.json');
  if (!existsSync(configPath)) return {};
  try {
    const raw = readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { workspace?: RdSwarmPlanRequest['workspace'] };
    return parsed.workspace ? { workspace: parsed.workspace } : {};
  } catch {
    return {};
  }
}

export function planSwarmArtifactPath(input: {
  changeId: string;
  workspaceRoot: string;
  requestId: string;
  template: string;
}): string {
  const result = planArtifactPath({
    changeId: input.changeId,
    workspaceRoot: input.workspaceRoot,
    role: 'swarm',
    requestId: input.requestId,
    template: input.template
  });
  if (!result.ok) {
    return `${input.changeId}/swarm/${input.template.replace('<changeId>/swarm/', '')}`;
  }
  return result.value.jsonSafeRelativePath;
}

function buildCheckpoint(input: {
  id: string;
  name: string;
  template: string;
  changeId: string;
  workspaceRoot: string;
}): Checkpoint {
  return {
    id: input.id,
    name: input.name,
    evidencePath: planSwarmArtifactPath({
      changeId: input.changeId,
      workspaceRoot: input.workspaceRoot,
      requestId: 'autonomous',
      template: input.template
    }),
    status: 'pending'
  };
}

export function deriveCheckpoints(changeId: string, workspaceRoot: string): Checkpoint[] {
  const shared = { changeId, workspaceRoot };
  return [
    buildCheckpoint({
      ...shared,
      id: 'checkpoint-1-goal-package',
      name: 'Goal package verified',
      template: `<changeId>/swarm/evidence/goal-package.md`
    }),
    buildCheckpoint({
      ...shared,
      id: 'checkpoint-2-capability-reuse',
      name: 'Capability reuse parsed',
      template: `<changeId>/swarm/evidence/capability-reuse.md`
    }),
    buildCheckpoint({
      ...shared,
      id: 'checkpoint-3-worker-queue',
      name: 'Worker queue composed',
      template: `<changeId>/swarm/evidence/worker-queue.md`
    }),
    buildCheckpoint({
      ...shared,
      id: 'checkpoint-4-evidence-reports',
      name: 'Validation + coverage + reducer reports generated',
      template: `<changeId>/swarm/evidence/evidence-summary.md`
    })
  ];
}

export function deriveEvidenceRequirements(
  changeId: string,
  workspaceRoot: string
): EvidenceRequirement[] {
  const requestId = 'autonomous';
  return [
    {
      id: 'evidence-validation-report',
      kind: 'validation-report',
      path: planSwarmArtifactPath({
        changeId,
        workspaceRoot,
        requestId,
        template: `<changeId>/swarm/evidence/validation-report.md`
      }),
      required: true
    },
    {
      id: 'evidence-coverage-report',
      kind: 'coverage-report',
      path: planSwarmArtifactPath({
        changeId,
        workspaceRoot,
        requestId,
        template: `<changeId>/swarm/evidence/coverage-report.md`
      }),
      required: true
    },
    {
      id: 'evidence-reducer-report',
      kind: 'reducer-report',
      path: planSwarmArtifactPath({
        changeId,
        workspaceRoot,
        requestId,
        template: `<changeId>/swarm/reducer-report.md`
      }),
      required: true
    }
  ];
}

export function workerQueueFromGraph(graph: RdTaskGraph): WorkerQueueEntry[] {
  return graph.tasks.map((task) => ({
    taskId: task.taskId,
    wave: task.wave,
    status: 'planned',
    briefPath: `${graph.artifactRoot}/${task.outputs[0]}`,
    dependsOn: [...task.dependsOn]
  }));
}

export function localTechStatus(workspaceRoot: string, changeId: string): string {
  // Direct fs probe matching `rd-swarm-service.ts#localTechStatus` so the
  // autonomous-swarm composer sees the same per-file presence check that
  // the rd-swarm planner uses. The `getTechStatus` service wrapper requires
  // a fully-configured `workspace` (the workspace-only contract); the
  // rd-swarm planner's fs probe is the cross-mode fallback.
  const root = join(workspaceRoot, changeId, 'rd', 'architecture');
  const required = ['frontend-tech-doc.md', 'backend-tech-doc.md', 'tech-approval-record.md'];
  const missing = required.filter((name) => !existsSync(join(root, name)));
  if (missing.length > 0) {
    return missing.includes('tech-approval-record.md') && missing.length === 1
      ? 'missing-approval'
      : 'missing';
  }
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
