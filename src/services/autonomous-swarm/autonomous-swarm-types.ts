/**
 * `src/services/autonomous-swarm/autonomous-swarm-types.ts`
 *
 * The plan/checkpoint/evidence type surface for the dry-run autonomous RD
 * swarm planner. Split out of `autonomous-swarm-service.ts` in the size-debt
 * batch: no type or field changed.
 */

export type AutonomousMode = 'code' | 'team';

export type GoalCommandMarker = {
  marker: '/goal';
  nonDurable: true;
  notes: string;
};

export type AutonomousGoalPackage = {
  changeId: string;
  goal: string;
  mode: AutonomousMode;
  autonomyMode: 'dry-run';
  nonGoals: string[];
  doneCondition: string;
  resumeCondition: string;
  riskNotes: string[];
  goalCommand?: GoalCommandMarker;
};

export type CheckpointStatus = 'pending' | 'verified' | 'failed';

export type Checkpoint = {
  id: string;
  name: string;
  evidencePath: string;
  status: CheckpointStatus;
};

export type WorkerQueueEntry = {
  taskId: string;
  wave: string;
  status: 'planned' | 'running' | 'done' | 'blocked';
  briefPath: string;
  dependsOn: string[];
};

export type EvidenceRequirement = {
  id: string;
  kind: 'validation-report' | 'coverage-report' | 'reducer-report';
  path: string;
  required: boolean;
};

export type CapabilityEntry = {
  source: string;
  purpose: string;
  trustLevel: 'internal' | 'external' | 'unknown';
  activation: string;
  risk: string;
};

export type CapabilityReuseResult = {
  entries: CapabilityEntry[];
  truncated: boolean;
  warnings: string[];
};

export type ResumeInstructions = {
  summary: string;
  steps: string[];
  checkpointStates: Array<{ id: string; status: CheckpointStatus }>;
};

export type AutonomousRdPlan = {
  changeId: string;
  goal: string;
  mode: AutonomousMode;
  autonomyMode: 'dry-run';
  available: boolean;
  goalPackage: AutonomousGoalPackage;
  capabilityReuse: CapabilityReuseResult;
  checkpoints: Checkpoint[];
  workerQueue: WorkerQueueEntry[];
  evidence: EvidenceRequirement[];
  artifactRoot: string;
  gateStatus: { techApprovalRequired: boolean; techStatus: string; skipReason?: string };
  blockedReasons: string[];
  nextActions: string[];
  resumeInstructions: ResumeInstructions;
};

export type BuildAutonomousGoalPackageInput = {
  changeId: string;
  goal: string;
  mode: AutonomousMode;
  maxWorkers: number;
  dryRun: true;
  workspaceRoot: string;
};

export type PlanAutonomousRdSwarmInput = BuildAutonomousGoalPackageInput & {
  requiresTechApproval?: boolean;
};
