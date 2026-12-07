import { getLocalArtifactPath, hasValidArtifactWorkspace } from '../artifacts/workspace-service.js';
import type {
  CapabilityAvailabilityStatus,
  CapabilityItemType
} from '../recommendations/recommendation-types.js';
import type {
  AutonomousGoalCommand,
  AutonomousGoalPackage,
  AutonomousWorkflowRequest,
  CapabilityActivation,
  CapabilitySurface
} from './workflow-autonomous-types.js';

export const AUTONOMOUS_CONSTRAINTS = Object.freeze([
  'dry-run-only',
  'do-not-launch-workers',
  'do-not-install-capabilities',
  'do-not-mutate-claude-settings',
  'do-not-mutate-target-repo',
  'artifact-backed-resume-required',
  'evidence-before-resume'
]);

export const RESUME_ARTIFACTS_MISSING_NEXT_ACTIONS = Object.freeze([
  'Persist autonomous goal package, RD plan, checkpoint, validation evidence, and resume instructions before autonomous resume.'
]);

export const RESUME_ARTIFACTS_INVALID_NEXT_ACTIONS = Object.freeze([
  'Refresh autonomous resume artifacts with matching change ids, valid JSON state, and passed validation evidence before autonomous resume.'
]);

export function normalizeGoal(goal: string): string {
  const normalized = goal.trim();
  if (!normalized) {
    throw new Error('Goal must be non-empty');
  }
  return normalized;
}

export function resolveArtifactWorkspacePath(
  request: AutonomousWorkflowRequest
): string | undefined {
  return (
    request.artifactWorkspacePath ??
    (request.workspace ? getLocalArtifactPath(request.workspace) : undefined)
  );
}

export function hasArtifactWorkspace(
  request: AutonomousWorkflowRequest,
  artifactWorkspacePath: string | undefined
): boolean {
  return (
    !!request.workspace &&
    !!artifactWorkspacePath &&
    hasValidArtifactWorkspace(request.workspace, artifactWorkspacePath)
  );
}

export function createGoalPackage(sessionId: string, goal: string): AutonomousGoalPackage {
  return {
    sessionId,
    goal,
    nonGoals: [
      'Change product behavior without explicit approval.',
      'Install MCP servers, hooks, agents, or router configuration during dry-run planning.',
      'Store API keys or provider credentials in Peaks artifacts.'
    ],
    preservedBehavior: [
      'Existing product behavior remains stable unless the accepted goal explicitly changes it.',
      'Existing repository source files are not mutated by dry-run planning.',
      'Intermediate artifacts remain outside the target repository source tree.'
    ],
    acceptanceCriteria: [
      'A resumable autonomous RD plan exists with checkpoints, worker queue, and validation evidence requirements.',
      'Curated capabilities from docs/accessRepo.md and docs/mcpServer.md are considered before custom implementation.',
      'Resume after compact verifies checkpoints and evidence before continuing.',
      'All execution remains dry-run until explicitly approved.'
    ],
    doneCondition: `The ${sessionId} autonomous plan is complete when all acceptance criteria pass, the worker queue is empty or blocked with next actions, and validation evidence is recorded.`,
    resumeCondition: `Resume ${sessionId} only after checkpoint artifacts, worker queue state, and validation evidence requirements have been verified.`,
    riskNotes: [
      'Claude Code /goal is session-scoped and cannot be the only durable state source.',
      'External capabilities may require installation, credentials, network access, or settings changes.',
      'Large swarms need conflict groups and reducer evidence to avoid unsafe parallel edits.'
    ]
  };
}

export const CAPABILITY_SURFACES: readonly CapabilitySurface[] = [
  'skill',
  'mcp',
  'plugin',
  'expert'
];

export function createCapabilitySurfaceSummary(): Record<CapabilitySurface, number> {
  return {
    skill: 0,
    mcp: 0,
    plugin: 0,
    expert: 0
  };
}

export function getCapabilitySurface(itemType: CapabilityItemType): CapabilitySurface {
  if (itemType === 'skill') return 'skill';
  if (itemType === 'mcp') return 'mcp';
  if (itemType === 'agent') return 'expert';
  return 'plugin';
}

export function getCapabilityActivation(
  status: CapabilityAvailabilityStatus,
  itemType: CapabilityItemType
): CapabilityActivation {
  switch (status) {
    case 'available':
      return 'available';
    case 'installable':
      return itemType === 'mcp' ? 'needs-credentials' : 'needs-install';
    case 'disabled':
      return 'not-active';
    case 'unknown':
    default:
      return itemType === 'mcp' ? 'needs-credentials' : 'not-active';
  }
}

export function createGoalCommand(goalPackage: AutonomousGoalPackage): AutonomousGoalCommand {
  return {
    command: `/goal ${goalPackage.doneCondition}`,
    durable: false,
    reason:
      'Claude Code /goal can help continue across turns in the current session, but Peaks artifacts remain the durable state.'
  };
}

export function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)];
}
