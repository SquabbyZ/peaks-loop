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

interface BlockedPlanReason {
  readonly blockedReasons: string[];
  readonly nextActions: string[];
  readonly summary: string;
}

/** Build the goal package even when the blocked input itself is invalid. */
function buildBlockedGoalPackage(
  input: PlanAutonomousRdSwarmInput,
  changeId: string,
  goal: string
): AutonomousRdPlan['goalPackage'] {
  const safeChangeId = validateChangeId(input.changeId).ok ? input.changeId : 'blocked';
  const safeGoal = input.goal.trim() ? input.goal : 'blocked';
  const seed = buildAutonomousGoalPackage({
    ...input,
    changeId: safeChangeId,
    goal: safeGoal
  });
  return { ...seed, changeId, goal };
}

/** A blocked plan shares one shape; only the reason/action/summary differ. */
function buildBlockedPlan(
  input: PlanAutonomousRdSwarmInput,
  changeId: string,
  goal: string,
  reason: BlockedPlanReason
): AutonomousRdPlan {
  return {
    changeId,
    goal,
    mode: input.mode,
    autonomyMode: 'dry-run',
    available: false,
    goalPackage: buildBlockedGoalPackage(input, changeId, goal),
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
    blockedReasons: reason.blockedReasons,
    nextActions: reason.nextActions,
    resumeInstructions: {
      summary: reason.summary,
      steps: [],
      checkpointStates: []
    }
  };
}

interface GraphPlan {
  readonly graph: RdTaskGraph;
  readonly target: number;
}

/** Plan the RD graph; a planner refusal degrades to an unavailable graph. */
function planGraphOrFallback(
  input: PlanAutonomousRdSwarmInput,
  changeId: string,
  goal: string,
  requested: number
): GraphPlan {
  const target = Math.min(requested, MAX_WORKERS);
  const requiresTechApproval = input.requiresTechApproval === true;
  const workspaceArtifacts = readWorkspaceConfigArtifacts(input.workspaceRoot);
  try {
    const graph = planRdSwarmGraph({
      skill: 'rd',
      changeId,
      goal,
      maxWorkers: target,
      dryRun: true,
      workspaceRoot: input.workspaceRoot,
      requiresTechApproval,
      ...(workspaceArtifacts.workspace ? { workspace: workspaceArtifacts.workspace } : {})
    });
    return { graph, target };
  } catch {
    return {
      target,
      graph: {
        changeId,
        goal,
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
      }
    };
  }
}

interface PlanOutcomes {
  readonly blockedReasons: string[];
  readonly gateStatus: AutonomousRdPlan['gateStatus'];
  readonly available: boolean;
  readonly nextActions: string[];
}

function pushBlockerWhen(blockedReasons: string[], condition: boolean, code: string): void {
  if (condition && !blockedReasons.includes(code)) blockedReasons.push(code);
}

/** Worker-count blockers, tech status, availability and next actions. */
function deriveOutcomes(
  input: PlanAutonomousRdSwarmInput,
  changeId: string,
  graph: RdTaskGraph,
  requested: number
): PlanOutcomes {
  const requiresTechApproval = input.requiresTechApproval === true;
  const blockedReasons: string[] = [...graph.blockedReasons];
  pushBlockerWhen(blockedReasons, requested < MIN_WORKERS, 'SMALL_SCOPE');
  pushBlockerWhen(blockedReasons, requested > MAX_WORKERS, 'WORKER_CAP_EXCEEDED');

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
  return { blockedReasons, gateStatus, available, nextActions };
}

/** Assemble the final plan from the graph and the derived outcomes. */
function assemblePlan(
  input: PlanAutonomousRdSwarmInput,
  changeId: string,
  goal: string,
  { graph, outcomes }: { graph: RdTaskGraph; outcomes: PlanOutcomes }
): AutonomousRdPlan {
  return {
    changeId,
    goal,
    mode: input.mode,
    autonomyMode: 'dry-run',
    available: outcomes.available,
    goalPackage: buildAutonomousGoalPackage(input),
    capabilityReuse: planCapabilityReuse({ workspaceRoot: input.workspaceRoot }),
    checkpoints: deriveCheckpoints(changeId, input.workspaceRoot),
    workerQueue: workerQueueFromGraph(graph),
    evidence: deriveEvidenceRequirements(changeId, input.workspaceRoot),
    artifactRoot: `${changeId}/swarm`,
    gateStatus: outcomes.gateStatus,
    blockedReasons: outcomes.blockedReasons,
    nextActions: outcomes.nextActions,
    resumeInstructions: { summary: '', steps: [], checkpointStates: [] }
  };
}

export function planAutonomousRdSwarm(input: PlanAutonomousRdSwarmInput): AutonomousRdPlan {
  const id = validateChangeId(input.changeId);
  if (!id.ok) {
    return buildBlockedPlan(input, input.changeId, input.goal.trim(), {
      blockedReasons: [id.error.code],
      nextActions: [id.error.message],
      summary: 'Plan is blocked; resume after fixing the change-id format.'
    });
  }

  const trimmedGoal = input.goal.trim();
  if (!trimmedGoal) {
    return buildBlockedPlan(input, id.value.changeId, trimmedGoal, {
      blockedReasons: ['INVALID_GOAL'],
      nextActions: ['Use a non-empty goal'],
      summary: 'Plan is blocked; resume by providing a non-empty goal.'
    });
  }

  const changeId = id.value.changeId;
  const requested = input.maxWorkers;
  if (!Number.isInteger(requested) || requested < 1) {
    return buildBlockedPlan(input, changeId, trimmedGoal, {
      blockedReasons: ['INVALID_MAX_WORKERS'],
      nextActions: ['Use a positive integer for max-workers.'],
      summary: 'Plan is blocked; resume by setting a positive max-workers value.'
    });
  }

  const { graph } = planGraphOrFallback(input, changeId, trimmedGoal, requested);
  const outcomes = deriveOutcomes(input, changeId, graph, requested);
  const draft = assemblePlan(input, changeId, trimmedGoal, { graph, outcomes });
  draft.resumeInstructions = buildResumeInstructions(draft);
  return draft;
}

// Re-export the result types so the CLI module can pull everything from
// one place.
export type { Result, BoundaryError };
// Re-export the workspace-unavailable response so the CLI can map an
// unconfigured artifact workspace to the standard envelope.
export { buildWorkspaceUnavailable };
