/**
 * `src/services/autonomous-swarm/autonomous-swarm-resume.ts`
 *
 * Builds the resume instructions (persisted-artifact steps + checkpoint states)
 * from a composed plan. Split out of `autonomous-swarm-service.ts` in the
 * size-debt batch: the step text and the available/blocked summaries are
 * unchanged.
 */
import type { AutonomousRdPlan, ResumeInstructions } from './autonomous-swarm-types.js';

export function buildResumeInstructions(plan: AutonomousRdPlan): ResumeInstructions {
  const steps: string[] = [
    'Re-read artifact paths under .peaks/changes/<changeId>/swarm/ — do not trust session state.',
    'Verify the latest checkpoint (status: verified | pending | failed) before continuing.',
    'Re-verify evidence: validation-report.md, coverage-report.md, reducer-report.md.',
    'Re-derive the goal package from the persisted request; the /goal marker is non-durable.'
  ];

  const checkpointStates = plan.checkpoints.map((checkpoint) => ({
    id: checkpoint.id,
    status: checkpoint.status
  }));

  return {
    summary: plan.available
      ? 'Plan is available; resume by re-deriving the goal package and verifying the next pending checkpoint.'
      : 'Plan is blocked; resume by re-running planAutonomousRdSwarm and addressing the gateStatus / blockedReasons.',
    steps,
    checkpointStates
  };
}
