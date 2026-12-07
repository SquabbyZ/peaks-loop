/**
 *
 * Purpose:
 *   Build a dry-run-only autonomous RD swarm planner that turns a
 *   user-supplied goal + change-id + mode into a *resumable* plan:
 *   goal package (done / resume conditions), capability reuse list,
 *   checkpoint queue, worker-queue placeholders (no spawn), evidence
 *   requirements, and resume instructions.
 *
 *   - `validateChangeId` + `planArtifactPath` + `buildWorkspaceUnavailable`
 *   - `planRdSwarmGraph` shape from `src/services/rd-swarm/rd-swarm-service.ts`
 *
 * Style:
 *   - Named function exports — matches `rd-swarm-service.ts` + `artifact-boundary.ts`.
 *   - Hand-rolled `Result<T, E>` unions — no `neverthrow` dep.
 *   - Pure path math + intentional capability fs reads (no side effects).
 *   - No real workers, no MCP install, no settings mutation, no target-repo edit.
 *
 * Hard ban:
 *   - MUST NOT install / invoke / import any external skill or MCP server.
 *   - MUST NOT launch workers or mutate the target repo.
 *   - MUST NOT touch `src/services/openspec/artifact-boundary.ts`,
 *     `src/services/tech/`, or `src/services/rd-swarm/`.
 *
 * The type surface, goal package, capability reader, plan helpers and resume
 * instructions live in sibling `autonomous-swarm-*.ts` modules; this file keeps
 * `planAutonomousRdSwarm` and re-exports the rest unchanged.
 */

import {
  validateChangeId,
  buildWorkspaceUnavailable,
  type Result,
  type BoundaryError
} from '../openspec/artifact-boundary.js';
import { planRdSwarmGraph, type RdTaskGraph } from '../rd-swarm/rd-swarm-service.js';
import { buildAutonomousGoalPackage } from './autonomous-swarm-goal.js';
import { planCapabilityReuse } from './autonomous-swarm-capability.js';
import {
  deriveCheckpoints,
  deriveEvidenceRequirements,
  localTechStatus,
  readWorkspaceConfigArtifacts,
  workerQueueFromGraph
} from './autonomous-swarm-plan-helpers.js';
import { buildResumeInstructions } from './autonomous-swarm-resume.js';
import type { AutonomousRdPlan, PlanAutonomousRdSwarmInput } from './autonomous-swarm-types.js';

export type {
  AutonomousMode,
  GoalCommandMarker,
  AutonomousGoalPackage,
  CheckpointStatus,
  Checkpoint,
  WorkerQueueEntry,
  EvidenceRequirement,
  CapabilityEntry,
  CapabilityReuseResult,
  ResumeInstructions,
  AutonomousRdPlan,
  BuildAutonomousGoalPackageInput,
  PlanAutonomousRdSwarmInput
} from './autonomous-swarm-types.js';
export { buildAutonomousGoalPackage } from './autonomous-swarm-goal.js';
export { planCapabilityReuse } from './autonomous-swarm-capability.js';
export { buildResumeInstructions } from './autonomous-swarm-resume.js';

const MIN_WORKERS = 25;
const MAX_WORKERS = 40;

export function planAutonomousRdSwarm(input: PlanAutonomousRdSwarmInput): AutonomousRdPlan {
  const id = validateChangeId(input.changeId);
  if (!id.ok) {
    const blocked: AutonomousRdPlan = {
      changeId: input.changeId,
      goal: input.goal.trim(),
      mode: input.mode,
      autonomyMode: 'dry-run',
      available: false,
      goalPackage: buildAutonomousGoalPackage(input),
      capabilityReuse: planCapabilityReuse({ workspaceRoot: input.workspaceRoot }),
      checkpoints: deriveCheckpoints(input.changeId, input.workspaceRoot),
      workerQueue: [],
      evidence: deriveEvidenceRequirements(input.changeId, input.workspaceRoot),
      artifactRoot: `${input.changeId}/swarm`,
      gateStatus: {
        techApprovalRequired: input.requiresTechApproval === true,
        techStatus: 'unavailable',
        ...(input.requiresTechApproval === true ? {} : { skipReason: 'tech-gate-not-required' })
      },
      blockedReasons: [id.error.code],
      nextActions: [id.error.message],
      resumeInstructions: {
        summary: 'Plan is blocked; resume after fixing the change-id format.',
        steps: [],
        checkpointStates: []
      }
    };
    return blocked;
  }

  const trimmedGoal = input.goal.trim();
  if (!trimmedGoal) {
    const blocked: AutonomousRdPlan = {
      changeId: id.value.changeId,
      goal: trimmedGoal,
      mode: input.mode,
      autonomyMode: 'dry-run',
      available: false,
      goalPackage: buildAutonomousGoalPackage(input),
      capabilityReuse: planCapabilityReuse({ workspaceRoot: input.workspaceRoot }),
      checkpoints: deriveCheckpoints(id.value.changeId, input.workspaceRoot),
      workerQueue: [],
      evidence: deriveEvidenceRequirements(id.value.changeId, input.workspaceRoot),
      artifactRoot: `${id.value.changeId}/swarm`,
      gateStatus: {
        techApprovalRequired: input.requiresTechApproval === true,
        techStatus: 'unavailable',
        ...(input.requiresTechApproval === true ? {} : { skipReason: 'tech-gate-not-required' })
      },
      blockedReasons: ['INVALID_GOAL'],
      nextActions: ['Use a non-empty goal'],
      resumeInstructions: {
        summary: 'Plan is blocked; resume by providing a non-empty goal.',
        steps: [],
        checkpointStates: []
      }
    };
    return blocked;
  }

  const changeId = id.value.changeId;
  const workspaceArtifacts = readWorkspaceConfigArtifacts(input.workspaceRoot);

  const requested = input.maxWorkers;
  if (!Number.isInteger(requested) || requested < 1) {
    const blocked: AutonomousRdPlan = {
      changeId,
      goal: trimmedGoal,
      mode: input.mode,
      autonomyMode: 'dry-run',
      available: false,
      goalPackage: buildAutonomousGoalPackage(input),
      capabilityReuse: planCapabilityReuse({ workspaceRoot: input.workspaceRoot }),
      checkpoints: deriveCheckpoints(changeId, input.workspaceRoot),
      workerQueue: [],
      evidence: deriveEvidenceRequirements(changeId, input.workspaceRoot),
      artifactRoot: `${changeId}/swarm`,
      gateStatus: {
        techApprovalRequired: input.requiresTechApproval === true,
        techStatus: 'unavailable',
        ...(input.requiresTechApproval === true ? {} : { skipReason: 'tech-gate-not-required' })
      },
      blockedReasons: ['INVALID_MAX_WORKERS'],
      nextActions: ['Use a positive integer for max-workers.'],
      resumeInstructions: {
        summary: 'Plan is blocked; resume by setting a positive max-workers value.',
        steps: [],
        checkpointStates: []
      }
    };
    return blocked;
  }

  const target = Math.min(requested, MAX_WORKERS);
  const requiresTechApproval = input.requiresTechApproval === true;

  let graph: RdTaskGraph;
  try {
    graph = planRdSwarmGraph({
      skill: 'rd',
      changeId,
      goal: trimmedGoal,
      maxWorkers: target,
      dryRun: true,
      workspaceRoot: input.workspaceRoot,
      requiresTechApproval,
      ...(workspaceArtifacts.workspace ? { workspace: workspaceArtifacts.workspace } : {})
    });
  } catch {
    graph = {
      changeId,
      goal: trimmedGoal,
      available: false,
      workerTarget: target,
      waves: [],
      tasks: [],
      conflictGroups: [],
      artifactRoot: `${changeId}/swarm`,
      outputs: {
        taskGraph: `${changeId}/swarm/task-graph.json`,
        waveManifests: [],
        workerBriefs: [],
        reducerReport: `${changeId}/swarm/reducer-report.md`
      },
      gateStatus: {
        techApprovalRequired: requiresTechApproval,
        techStatus: 'unavailable',
        ...(requiresTechApproval ? {} : { skipReason: 'tech-gate-not-required' })
      },
      blockedReasons: [],
      nextActions: []
    };
  }

  const blockedReasons: string[] = [...graph.blockedReasons];
  if (requested < MIN_WORKERS && !blockedReasons.includes('SMALL_SCOPE')) {
    blockedReasons.push('SMALL_SCOPE');
  }
  if (requested > MAX_WORKERS && !blockedReasons.includes('WORKER_CAP_EXCEEDED')) {
    blockedReasons.push('WORKER_CAP_EXCEEDED');
  }

  const techStatus = localTechStatus(input.workspaceRoot, changeId);
  const gateStatus = {
    techApprovalRequired: requiresTechApproval,
    techStatus,
    ...(requiresTechApproval ? {} : { skipReason: 'tech-gate-not-required' })
  };

  const available =
    graph.available &&
    !blockedReasons.includes('SMALL_SCOPE') &&
    !blockedReasons.includes('INVALID_MAX_WORKERS');

  const nextActions: string[] = [];
  if (blockedReasons.includes('WORKER_CAP_EXCEEDED')) {
    nextActions.push('Worker target was capped at 40.');
  }
  if (requiresTechApproval && techStatus !== 'approved') {
    nextActions.push('Review and approve the technical plan before running the autonomous swarm.');
  }

  const goalPackage = buildAutonomousGoalPackage(input);
  const capabilityReuse = planCapabilityReuse({ workspaceRoot: input.workspaceRoot });
  const checkpoints = deriveCheckpoints(changeId, input.workspaceRoot);
  const evidence = deriveEvidenceRequirements(changeId, input.workspaceRoot);
  const workerQueue = workerQueueFromGraph(graph);

  const draft: AutonomousRdPlan = {
    changeId,
    goal: trimmedGoal,
    mode: input.mode,
    autonomyMode: 'dry-run',
    available,
    goalPackage,
    capabilityReuse,
    checkpoints,
    workerQueue,
    evidence,
    artifactRoot: `${changeId}/swarm`,
    gateStatus,
    blockedReasons,
    nextActions,
    resumeInstructions: { summary: '', steps: [], checkpointStates: [] }
  };

  draft.resumeInstructions = buildResumeInstructions(draft);
  return draft;
}

// Re-export the result types so the CLI module can pull everything from
// one place.
export type { Result, BoundaryError };
// Re-export the workspace-unavailable response so the CLI can map an
// unconfigured artifact workspace to the standard envelope.
export { buildWorkspaceUnavailable };
