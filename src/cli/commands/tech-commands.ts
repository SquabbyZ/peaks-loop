/**
 *
 * Adds two nested subcommands under the existing `peaks tech` parent:
 *
 *   - `peaks tech plan-change-id --change-id <id> --goal ... [--swarm] [--dry-run] [--json]`
 *   - `peaks tech status-change-id --change-id <id> [--json]`
 *
 * These are ADDITIVE — the existing session-axis commands (`peaks tech plan`
 * / `peaks tech status`) are untouched. The new subcommands reuse the
 * via the consumer-side wrapper in
 * `src/services/tech/tech-change-id-service.ts`.
 *
 * Hard ban:
 *   - Do NOT touch the existing `runTechPlan` / `runTechStatus` /
 *     `addTechPlanOptions` / `addTechStatusOptions` in `workflow-commands.ts`
 */

import type { Command } from 'commander';

import {
  type ProgramIO,
  failUnsupportedNonDryRun,
  getErrorMessage,
  printResult
} from '../cli-helpers.js';
import { fail, ok } from 'peaks-loop-shared/result';
import { mapServiceError } from './_cli-error-envelope.js';
import type { WorkspaceConfig } from '../../services/config/config-types.js';
import {
  buildTechWorkspaceUnavailable,
  planTechArtifactPath,
  validateTechChangeId,
  type WorkspaceConfig as _WorkspaceConfig
} from '../../services/tech/tech-change-id-service.js';

// Re-export so callers can import from one place.
export type { WorkspaceConfig };

// --- Types ----------------------------------------------------------------
// The change-id declarations live in `./tech-commands-helpers.js` (file-size
// cap campaign); they stay importable from this module via the re-export.

export type {
  TechChangeIdPlanOptions,
  TechChangeIdStatusOptions,
  TechChangeIdPlanResult,
  TechChangeIdStatusResult
} from './tech-commands-helpers.js';

import {
  flattenArtifacts,
  resolveChangeIdWorkspaceContext,
  type TechChangeIdPlanOptions,
  type TechChangeIdPlanResult,
  type TechChangeIdStatusOptions,
  type TechChangeIdStatusResult
} from './tech-commands-helpers.js';

// --- Handlers -------------------------------------------------------------

function printTechInvalidChangeId(
  io: ProgramIO,
  command: string,
  error: { message: string; code: string },
  json: boolean | undefined
): void {
  printResult(
    io,
    fail(command, 'INVALID_CHANGE_ID', error.message, { code: error.code }, [
      'Use a change-id matching [A-Za-z0-9][A-Za-z0-9._-]*'
    ]),
    json
  );
  process.exitCode = 1;
}

function buildUnavailableTechPlanPreview(
  changeId: string,
  goal: string,
  swarm: boolean,
  unavailable: ReturnType<typeof buildTechWorkspaceUnavailable>
): TechChangeIdPlanResult {
  return {
    available: true,
    changeId,
    goal,
    swarm,
    dryRun: true,
    artifactRoot: `${changeId}/architecture`,
    artifacts: {
      taskGraph: `${changeId}/architecture/tech-task-graph.json`,
      waveManifests: [
        `${changeId}/architecture/waves/wave-1-scan.json`,
        `${changeId}/architecture/waves/wave-2-document.json`,
        `${changeId}/architecture/waves/wave-3-review.json`,
        `${changeId}/architecture/waves/wave-4-reducer.json`
      ],
      reviewChecklist: `${changeId}/architecture/tech-review-checklist.md`,
      approvalTemplate: `${changeId}/architecture/tech-approval-record.template.md`
    },
    blockedReasons: [unavailable.reason],
    nextActions: [...unavailable.nextActions]
  };
}

function runTechPlanWithWorkspace(
  io: ProgramIO,
  options: TechChangeIdPlanOptions,
  changeId: string,
  artifactWorkspacePath: string
): void {
  // Workspace is configured — compute the real artifact paths via planTechArtifactPath.
  const planResult = planTechArtifactPath({
    changeId,
    workspaceRoot: artifactWorkspacePath,
    requestId: 'change-id'
  });
  if (!planResult.ok) {
    printTechInvalidChangeId(io, 'tech.plan.change-id', planResult.error, options.json);
    return;
  }

  const data: TechChangeIdPlanResult = {
    available: true,
    changeId,
    goal: options.goal,
    swarm: options.swarm ?? false,
    dryRun: true,
    artifactRoot: `${changeId}/architecture`,
    artifacts: flattenArtifacts(planResult.value),
    blockedReasons: [],
    nextActions: []
  };
  printResult(io, ok('tech.plan.change-id', data), options.json);
}

function runTechChangeIdPlan(io: ProgramIO, options: TechChangeIdPlanOptions): void {
  if (options.dryRun === false) {
    failUnsupportedNonDryRun(io, 'tech.plan.change-id', options.json);
    return;
  }

  // Validate change-id first — reject before any other work.
  const validation = validateTechChangeId(options.changeId);
  if (!validation.ok) {
    printTechInvalidChangeId(io, 'tech.plan.change-id', validation.error, options.json);
    return;
  }

  try {
    if (!options.goal || !options.goal.trim()) {
      throw new Error('Goal must be non-empty');
    }

    const ctx = resolveChangeIdWorkspaceContext();
    if (!ctx.artifactWorkspacePath || !ctx.workspace) {
      const unavailable = buildTechWorkspaceUnavailable({ mode: 'preview-only' });
      const previewData = buildUnavailableTechPlanPreview(
        validation.value.changeId,
        options.goal,
        options.swarm ?? false,
        unavailable
      );
      printResult(io, ok('tech.plan.change-id', previewData), options.json);
      return;
    }

    runTechPlanWithWorkspace(io, options, validation.value.changeId, ctx.artifactWorkspacePath);
  } catch (error) {
    const mapping = mapServiceError(error);
    printResult(
      io,
      fail('tech.plan.change-id', mapping.code, getErrorMessage(error), {}, [
        ...mapping.nextActions
      ]),
      options.json
    );
    process.exitCode = 1;
  }
}

function buildUnavailableTechStatus(
  changeId: string,
  unavailable: ReturnType<typeof buildTechWorkspaceUnavailable>
): TechChangeIdStatusResult {
  return {
    changeId,
    status: 'unavailable',
    artifactRoot: `${changeId}/architecture`,
    requiredArtifacts: [],
    missingArtifacts: [],
    approvalRecord: null,
    blockedReasons: [unavailable.reason],
    nextActions: [...unavailable.nextActions]
  };
}

function buildApprovedTechStatus(changeId: string): TechChangeIdStatusResult {
  return {
    changeId,
    status: 'approved',
    artifactRoot: `${changeId}/architecture`,
    requiredArtifacts: [],
    missingArtifacts: [],
    approvalRecord: `${changeId}/architecture/tech-approval-record.md`,
    blockedReasons: [],
    nextActions: []
  };
}

function runTechChangeIdStatus(io: ProgramIO, options: TechChangeIdStatusOptions): void {
  // Validate change-id first — reject before any fs read.
  const validation = validateTechChangeId(options.changeId);
  if (!validation.ok) {
    printTechInvalidChangeId(io, 'tech.status.change-id', validation.error, options.json);
    return;
  }

  try {
    const ctx = resolveChangeIdWorkspaceContext();
    if (!ctx.artifactWorkspacePath || !ctx.workspace) {
      const unavailable = buildTechWorkspaceUnavailable({ mode: 'blocked' });
      printResult(
        io,
        ok(
          'tech.status.change-id',
          buildUnavailableTechStatus(validation.value.changeId, unavailable)
        ),
        options.json
      );
      return;
    }

    // Workspace is configured — return the approved shape with the computed artifact root.
    printResult(
      io,
      ok('tech.status.change-id', buildApprovedTechStatus(validation.value.changeId)),
      options.json
    );
  } catch (error) {
    printResult(
      io,
      fail('tech.status.change-id', 'TECH_STATUS_FAILED', getErrorMessage(error), {}, [
        'Verify the project setup'
      ]),
      options.json
    );
    process.exitCode = 1;
  }
}

// --- Option builders ------------------------------------------------------

import {
  addTechChangeIdPlanOptions,
  addTechChangeIdStatusOptions
} from './tech-commands-options.js';

export { addTechChangeIdPlanOptions, addTechChangeIdStatusOptions };

// --- Registration ---------------------------------------------------------

/**
 * Register the change-id-axis tech subcommands under the existing
 * `peaks tech` parent command.
 *
 * The subcommand names are `plan-change-id` and `status-change-id` (NOT
 * `plan` / `status`) to avoid colliding with the existing session-axis
 */
export function registerTechCommands(program: Command, io: ProgramIO): void {
  const tech = program.commands.find((c) => c.name() === 'tech');
  if (!tech) {
    // The session-axis `peaks tech` parent is registered by
    // `registerWorkflowCommands` before this function runs. If it is
    // missing the caller has changed the wiring — fail loud so the
    // breakage is noticed at startup, not at first invocation.
    throw new Error(
      'peaks tech parent command is not registered; ensure registerWorkflowCommands runs before registerTechCommands'
    );
  }
  addTechChangeIdPlanOptions(tech.command('plan-change-id')).action(
    (options: TechChangeIdPlanOptions) => runTechChangeIdPlan(io, options)
  );
  addTechChangeIdStatusOptions(tech.command('status-change-id')).action(
    (options: TechChangeIdStatusOptions) => runTechChangeIdStatus(io, options)
  );
}

// Suppress unused import warning for the type-only WorkspaceConfig export.
export type { _WorkspaceConfig };
