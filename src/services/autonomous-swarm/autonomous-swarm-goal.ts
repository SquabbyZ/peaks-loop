/**
 * `src/services/autonomous-swarm/autonomous-swarm-goal.ts`
 *
 * Builds the dry-run goal package (done / resume conditions, non-goals, risk
 * notes, non-durable `/goal` marker). Split out of
 * `autonomous-swarm-service.ts` in the size-debt batch: every string and
 * validation error is unchanged.
 */
import { validateChangeId } from '../openspec/artifact-boundary.js';
import type {
  AutonomousGoalPackage,
  BuildAutonomousGoalPackageInput,
  GoalCommandMarker
} from './autonomous-swarm-types.js';

export function buildAutonomousGoalPackage(
  input: BuildAutonomousGoalPackageInput
): AutonomousGoalPackage {
  const trimmedGoal = input.goal.trim();
  if (!trimmedGoal) {
    throw new Error('Goal must be non-empty');
  }
  const id = validateChangeId(input.changeId);
  if (!id.ok) {
    throw new Error(id.error.message);
  }
  const trimmedChangeId = id.value.changeId;

  const doneCondition =
    input.mode === 'code'
      ? 'All checkpoints verified; reducer-report.md committed; validation-report.md and coverage-report.md pass.'
      : 'All team-mode checkpoints verified; team review artifacts persisted; reducer summary committed.';

  const resumeCondition =
    'Re-read the persisted Peaks artifacts (NOT session state); verify the latest checkpoint; re-verify evidence before continuing.';

  const nonGoals: string[] = [
    'Real worker spawning (dry-run only — autonomyMode is hard-coded to dry-run).',
    'No external skill / MCP installation — capability entries are metadata-only.',
    'No target-repo source edits — artifacts land under .peaks/changes/<id>/.'
  ];

  const riskNotes: string[] = [
    'Treating /goal as durable would leak session state across runs; goalCommand is non-durable.',
    'Worker queue is capped at 40; coordinate via checkpoints, not raw fan-out.'
  ];

  const goalCommand: GoalCommandMarker = {
    marker: '/goal',
    nonDurable: true,
    notes:
      'Read-only marker; never persisted as run state. Re-derive from the goal-package on every resume.'
  };

  return {
    changeId: trimmedChangeId,
    goal: trimmedGoal,
    mode: input.mode,
    autonomyMode: 'dry-run',
    nonGoals,
    doneCondition,
    resumeCondition,
    riskNotes,
    goalCommand
  };
}
