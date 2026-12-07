import { WORKSPACE_UNAVAILABLE_NEXT_ACTIONS } from '../../shared/planner-response.js';
import { TECH_WAVE_TASKS } from './tech-service-constants.js';
import type {
  TechPlanGraph,
  TechPlanRequest,
  TechPlanResult,
  TechWaveName
} from './tech-service-types.js';
import { architectureRoot, hasPlannerArtifactWorkspace } from './tech-service-workspace.js';

function assertNonEmptyGoal(goal: string): void {
  if (goal.trim().length === 0) {
    throw new Error('Goal must be non-empty');
  }
}

function waveManifestPath(_sessionId: string, index: number, wave: TechWaveName): string {
  // `rd/architecture/waves/<file>`. The scope root is supplied by the
  // caller via `getSessionDir`.
  return `rd/architecture/waves/wave-${index + 1}-${wave}.json`;
}

function taskPurpose(taskId: string, goal: string): string {
  return `${taskId.replace(/^tech-/, '').replace(/-/g, ' ')} for ${goal}`;
}

function createTechGraph(request: TechPlanRequest): Omit<TechPlanGraph, 'available'> {
  // no structural validation gate fires here.
  assertNonEmptyGoal(request.goal);

  const [scanWave, documentWave, reviewWave] = TECH_WAVE_TASKS;
  const waves = TECH_WAVE_TASKS.map((wave) => ({ name: wave.name, taskIds: [...wave.taskIds] }));
  const tasks = TECH_WAVE_TASKS.flatMap((wave) =>
    wave.taskIds.map((taskId) => {
      const dependsOn =
        wave.name === 'scan'
          ? []
          : wave.name === 'document'
            ? [...scanWave.taskIds]
            : wave.name === 'review'
              ? [...documentWave.taskIds]
              : [...reviewWave.taskIds];
      const briefPath = `rd/architecture/workers/${taskId}/brief.md`;
      return {
        taskId,
        wave: wave.name,
        workerKind: taskId,
        purpose: taskPurpose(taskId, request.goal),
        inputs: [request.goal, architectureRoot()],
        outputs: [briefPath],
        dependsOn,
        conflictGroup: `tech-${wave.name}`,
        briefPath
      };
    })
  );

  return {
    sessionId: request.sessionId,
    goal: request.goal,
    swarm: request.swarm,
    dryRun: true,
    artifactRoot: architectureRoot(),
    waves,
    tasks,
    outputs: {
      taskGraph: 'rd/architecture/tech-task-graph.json',
      waveManifests: waves.map((wave, index) =>
        waveManifestPath(request.sessionId, index, wave.name)
      ),
      reviewChecklist: 'rd/architecture/tech-review-checklist.md',
      approvalTemplate: 'rd/architecture/tech-approval-record.template.md'
    },
    blockedReasons: [],
    nextActions: []
  };
}

export function createTechPlan(request: TechPlanRequest): TechPlanResult {
  const graph = createTechGraph(request);

  if (
    !request.artifactWorkspacePath ||
    !hasPlannerArtifactWorkspace(request.artifactWorkspacePath, request.workspace)
  ) {
    return {
      available: false,
      behavior: 'preview',
      reason: 'artifact-workspace-unavailable',
      preview: graph,
      nextActions: [...WORKSPACE_UNAVAILABLE_NEXT_ACTIONS]
    };
  }

  return {
    available: true,
    ...graph
  };
}
