// Wave, task and conflict-group construction for the RD swarm plan.

import {
  RD_DISCOVERY_PLANNING_WAVE_SIZE,
  RD_IMPLEMENTATION_BAND_START,
  RD_QUALITY_GATE_BAND_SIZE,
  buildTaskIds,
  getTaskModelId,
  getTaskModelRole
} from './rd-plan-helpers.js';
import {
  hasConcreteTargetAreas,
  selectConcreteTargetArea,
  type getConcreteTargetAreas
} from './rd-plan-target-areas.js';
import type { RdConflictGroup, RdPlanResult, RdTask, RdWave, RdWaveName } from './rd-plan-types.js';

export interface WaveSlices {
  readonly waves: RdWave[];
  readonly waveDependencies: Record<RdWaveName, string[]>;
  readonly taskIds: string[];
}

/** Split the worker target into the six wave bands. */
export function buildWaveSlices(workerTarget: number): WaveSlices {
  const taskIds = buildTaskIds(workerTarget);
  const discoveryTaskIds = taskIds.slice(0, RD_DISCOVERY_PLANNING_WAVE_SIZE);
  const planningTaskIds = taskIds.slice(
    RD_DISCOVERY_PLANNING_WAVE_SIZE,
    RD_IMPLEMENTATION_BAND_START
  );
  const implementationTaskIds = taskIds.slice(
    RD_IMPLEMENTATION_BAND_START,
    taskIds.length - RD_DISCOVERY_PLANNING_WAVE_SIZE
  );
  const unitTestTaskIds = taskIds.slice(
    taskIds.length - RD_DISCOVERY_PLANNING_WAVE_SIZE,
    taskIds.length - RD_QUALITY_GATE_BAND_SIZE
  );
  const qualityTaskIds = taskIds.slice(
    taskIds.length - RD_QUALITY_GATE_BAND_SIZE,
    taskIds.length - 1
  );
  const reducerTaskIds = taskIds.slice(taskIds.length - 1);

  const waves: RdWave[] = [
    { name: 'discovery', taskIds: [...discoveryTaskIds] },
    { name: 'planning', taskIds: [...planningTaskIds] },
    { name: 'implementation candidates', taskIds: [...implementationTaskIds] },
    { name: 'unit-test execution', taskIds: [...unitTestTaskIds] },
    { name: 'quality gates', taskIds: [...qualityTaskIds] },
    { name: 'reducer', taskIds: [...reducerTaskIds] }
  ];

  const waveDependencies: Record<RdWaveName, string[]> = {
    discovery: [],
    planning: discoveryTaskIds,
    'implementation candidates': planningTaskIds,
    'unit-test execution': implementationTaskIds,
    'quality gates': unitTestTaskIds,
    reducer: qualityTaskIds
  };

  return { waves, waveDependencies, taskIds };
}

/** The wave a task index belongs to. */
function waveForIndex(index: number, taskCount: number): RdWaveName {
  if (index < RD_DISCOVERY_PLANNING_WAVE_SIZE) return 'discovery';
  if (index < RD_IMPLEMENTATION_BAND_START) return 'planning';
  if (index < taskCount - RD_DISCOVERY_PLANNING_WAVE_SIZE) return 'implementation candidates';
  if (index < taskCount - RD_QUALITY_GATE_BAND_SIZE) return 'unit-test execution';
  if (index < taskCount - 1) return 'quality gates';
  return 'reducer';
}

/** The evidence file a wave's task must produce. */
function expectedEvidenceFor(wave: RdWaveName, taskId: string): string {
  if (wave === 'reducer') return 'reducer-report.md';
  if (wave === 'implementation candidates') return `${taskId}-patch-summary.md`;
  if (wave === 'unit-test execution') return `${taskId}-test-command-result.md`;
  if (wave === 'quality gates') return `${taskId}-qa-review.md`;
  return `${taskId}.md`;
}

/** Build one task per worker id, with its wave, target area and evidence. */
export function buildTasks(input: {
  taskIds: string[];
  goal: string;
  artifactRoot: string;
  concreteTargetAreas: ReturnType<typeof getConcreteTargetAreas>;
  waveDependencies: Record<RdWaveName, string[]>;
  executionModelId: string;
  strongestModelId: string;
}): RdTask[] {
  const {
    taskIds,
    goal,
    artifactRoot,
    concreteTargetAreas,
    waveDependencies,
    executionModelId,
    strongestModelId
  } = input;
  return taskIds.map((taskId, index): RdTask => {
    const wave = waveForIndex(index, taskIds.length);
    const briefPath = `rd/swarm/workers/${taskId}/brief.md`;
    const implementationIndex = index - RD_IMPLEMENTATION_BAND_START;
    const targetArea =
      wave === 'implementation candidates' && hasConcreteTargetAreas(concreteTargetAreas)
        ? selectConcreteTargetArea(concreteTargetAreas, implementationIndex)
        : `area-${wave}`;
    const modelRole = getTaskModelRole(wave);
    return {
      taskId,
      wave,
      workerKind: taskId,
      purpose: `${taskId.replace(/^rd-/, '').replace(/-/g, ' ')} for ${goal}`,
      modelRole,
      modelId: getTaskModelId(modelRole, executionModelId, strongestModelId),
      inputs: [goal, artifactRoot],
      outputs: [briefPath] as [string, ...string[]],
      dependsOn: [...waveDependencies[wave]],
      conflictGroup: `group-${wave.replace(/\s+/g, '-')}`,
      targetArea,
      expectedEvidence: expectedEvidenceFor(wave, taskId)
    };
  });
}

/** Conflict groups and artifact paths for a planned wave set. */
export function buildConflictGroups(waves: RdWave[]): RdConflictGroup[] {
  return waves.map((wave) => ({
    groupId: `group-${wave.name.replace(/\s+/g, '-')}`,
    ownedPaths: wave.taskIds.map((taskId) => `rd/swarm/workers/${taskId}/brief.md`),
    parallelismPolicy: wave.taskIds.length > 1 ? 'parallel' : 'sequential',
    reason: `${wave.name} work is isolated by worker output path`
  }));
}

export function buildPlanOutputs(
  waves: RdWave[],
  tasks: RdTask[]
): Extract<RdPlanResult, { available: true }>['outputs'] {
  return {
    taskGraph: 'rd/swarm/task-graph.json',
    waveManifests: waves.map(
      (_wave, index) => `rd/swarm/waves/wave-${index + 1}-${_wave.name}.json`
    ),
    workerBriefs: tasks.map((task) => task.outputs[0]),
    reducerReport: 'rd/swarm/reducer-report.md'
  };
}
