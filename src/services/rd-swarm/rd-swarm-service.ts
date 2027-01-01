import { validateChangeId, type BoundaryError } from '../openspec/artifact-boundary.js';
import type { RdTaskGraph } from './rd-swarm-types.js';
import {
  MAX_WORKERS,
  MIN_WORKERS,
  buildAvailableGraph,
  buildGateAndReasons,
  failure,
  refusalFor,
  type RdSwarmPlanRequest
} from './rd-swarm-graph-builder.js';

export type { RdConflictGroup, RdTask, RdTaskGraph, RdWaveName } from './rd-swarm-types.js';

export type { RdSwarmPlanRequest } from './rd-swarm-graph-builder.js';

type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

function validate(
  input: RdSwarmPlanRequest
): Result<{ changeId: string; goal: string }, { code: string; message: string }> {
  if (input.skill !== 'rd')
    return {
      ok: false,
      error: { code: 'UNSUPPORTED_SWARM_SKILL', message: `Unsupported skill ${input.skill}` }
    };
  const id = validateChangeId(input.changeId);
  if (!id.ok) return { ok: false, error: id.error };
  const goal = input.goal.trim();
  if (!goal)
    return { ok: false, error: { code: 'INVALID_GOAL', message: 'Goal must be non-empty' } };
  return { ok: true, value: { changeId: id.value.changeId, goal } };
}

export function planRdSwarmGraph(input: RdSwarmPlanRequest): RdTaskGraph {
  const checked = validate(input);
  const requested = input.maxWorkers ?? MIN_WORKERS;
  if (!checked.ok)
    return failure(
      {
        changeId: input.changeId,
        goal: input.goal.trim(),
        artifactRoot: `${input.changeId}/swarm`
      },
      [checked.error.code],
      [checked.error.message],
      {
        gateStatus: {
          techApprovalRequired: input.requiresTechApproval === true,
          techStatus: 'unavailable'
        },
        workerTarget:
          Number.isInteger(requested) && requested > 0 ? Math.min(requested, MAX_WORKERS) : 0
      }
    );
  if (!Number.isInteger(requested) || requested < 1)
    return failure(
      {
        changeId: checked.value.changeId,
        goal: checked.value.goal,
        artifactRoot: `${checked.value.changeId}/swarm`
      },
      ['INVALID_MAX_WORKERS'],
      ['Use a positive integer for max-workers.'],
      {
        gateStatus: {
          techApprovalRequired: input.requiresTechApproval === true,
          techStatus: 'unavailable'
        },
        workerTarget: 0
      }
    );
  const goal = checked.value.goal;
  const changeId = checked.value.changeId;
  const artifactRoot = `${changeId}/swarm`;
  const state = buildGateAndReasons(input, requested, changeId, goal);
  const refusal = refusalFor(state, { changeId, goal, artifactRoot });
  if (refusal !== null) return refusal;
  return buildAvailableGraph(input, changeId, goal, { artifactRoot, state });
}

export type { BoundaryError };
