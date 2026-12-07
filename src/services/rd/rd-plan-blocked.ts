/**
 * Early-return payloads for the RD swarm dry-run planner.
 *
 * Split out of `rd-service.ts` so `buildPlan` stays within the
 * `max-lines-per-function` ceiling. Each builder reproduces one of the
 * planner's early exits byte for byte: non-swarm preview, missing tech
 * approval, and a worker target below the safe floor.
 */
import type { RdPlanResult } from './rd-plan-types.js';
import { withStandardsOverlay, type StandardsOverlay } from './rd-plan-standards.js';

const TECH_GATE_SKIP_REASON = 'tech-gate-skipped-clear-implementation-path' as const;
const TECH_APPROVAL_NEXT_ACTION =
  'Run peaks tech plan --dry-run and approve the tech plan before running peaks swarm plan.';
const WORKER_TARGET_NEXT_ACTION =
  'Lower max-workers to match the current change scope or accept the capped target.';

/** Values every early-return builder needs from `buildPlan`'s prelude. */
export type RdPlanBase = {
  sessionId: string;
  goal: string;
  swarmMode: boolean;
  workerTarget: number;
  artifactRoot: string;
  requiresTechApproval: boolean;
  techStatus: string;
  techGateSkipped: boolean;
  blockedReasons: string[];
  standardsOverlay: StandardsOverlay;
};

type PlanPayload = Omit<Extract<RdPlanResult, { available: true }>, 'available'>;

/** The empty plan payload every blocked / preview result carries. */
function emptyPlanSlice(): Pick<PlanPayload, 'waves' | 'tasks' | 'conflictGroups' | 'outputs'> {
  return {
    waves: [],
    tasks: [],
    conflictGroups: [],
    outputs: {
      taskGraph: 'rd/swarm/task-graph.json',
      waveManifests: [],
      workerBriefs: [],
      reducerReport: 'rd/swarm/reducer-report.md'
    }
  };
}

/** `{ !swarmMode }`: a preview with no waves and no next action. */
export function buildNonSwarmPlan(base: RdPlanBase): PlanPayload {
  return {
    sessionId: base.sessionId,
    goal: base.goal,
    swarmMode: base.swarmMode,
    workerTarget: base.workerTarget,
    ...emptyPlanSlice(),
    artifactRoot: base.artifactRoot,
    gateStatus: withStandardsOverlay(
      {
        techApprovalRequired: base.requiresTechApproval,
        techStatus: base.techStatus,
        ...(base.techGateSkipped ? { skipReason: TECH_GATE_SKIP_REASON } : {})
      },
      base.standardsOverlay
    ),
    blockedReasons: base.blockedReasons,
    nextActions: []
  };
}

/** Tech approval is required but the tech status is not `approved`. */
export function buildTechBlockedPlan(base: RdPlanBase): PlanPayload {
  return {
    sessionId: base.sessionId,
    goal: base.goal,
    swarmMode: base.swarmMode,
    workerTarget: base.workerTarget,
    ...emptyPlanSlice(),
    artifactRoot: base.artifactRoot,
    gateStatus: withStandardsOverlay(
      {
        techApprovalRequired: true,
        techStatus: base.techStatus
      },
      base.standardsOverlay
    ),
    blockedReasons: ['tech-approval-required', ...base.blockedReasons],
    nextActions: [TECH_APPROVAL_NEXT_ACTION]
  };
}

/** The requested worker count is below the safe swarm floor. */
export function buildWorkerBelowTargetPlan(base: RdPlanBase): PlanPayload {
  return {
    sessionId: base.sessionId,
    goal: base.goal,
    swarmMode: base.swarmMode,
    workerTarget: base.workerTarget,
    ...emptyPlanSlice(),
    artifactRoot: base.artifactRoot,
    gateStatus: withStandardsOverlay(
      {
        techApprovalRequired: base.requiresTechApproval,
        techStatus: base.techStatus,
        ...(base.techGateSkipped ? { skipReason: TECH_GATE_SKIP_REASON } : {})
      },
      base.standardsOverlay
    ),
    blockedReasons: base.blockedReasons,
    nextActions: [WORKER_TARGET_NEXT_ACTION]
  };
}
