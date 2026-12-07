import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';
import { getWorkspaceConfigForPath } from '../../services/config/config-service.js';
import { getLocalArtifactPath } from '../../services/artifacts/workspace-service.js';
import { findProjectRoot } from '../../services/config/config-safety.js';
import {
  planAutonomousRdSwarm,
  buildAutonomousGoalPackage,
  buildResumeInstructions,
  type AutonomousMode
} from '../../services/autonomous-swarm/autonomous-swarm-service.js';
import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { mapServiceError } from './_cli-error-envelope.js';

export type AutonomousPlanOptions = {
  mode: string;
  changeId: string;
  goal: string;
  maxWorkers?: string;
  dryRun?: boolean;
  json?: boolean;
};

const SUPPORTED_AUTONOMOUS_MODES: readonly AutonomousMode[] = ['code', 'team'] as const;

function isAutonomousMode(value: string): value is AutonomousMode {
  return (SUPPORTED_AUTONOMOUS_MODES as readonly string[]).includes(value);
}

function projectContext(): {
  workspaceRoot: string;
} {
  const projectRoot = findProjectRoot(process.cwd()) ?? process.cwd();
  const workspace = getWorkspaceConfigForPath(projectRoot);
  return {
    workspaceRoot: workspace ? getLocalArtifactPath(workspace) : projectRoot
  };
}

function autonomousWorkspaceRoot(): string {
  return projectContext().workspaceRoot;
}

type AutonomousOptionError = { code: string; message: string; nextActions: string[] };

type AutonomousPlanValidation =
  { error: AutonomousOptionError } | { mode: AutonomousMode; maxWorkers: number };

function validateAutonomousPlanOptions(options: AutonomousPlanOptions): AutonomousPlanValidation {
  if (options.dryRun === false) {
    return {
      error: {
        code: 'NON_DRY_RUN_UNSUPPORTED',
        message: 'Only dry-run planning is supported',
        nextActions: ['Rerun with --dry-run or omit --no-dry-run']
      }
    };
  }
  const mode = options.mode;
  if (!isAutonomousMode(mode)) {
    return {
      error: {
        code: 'UNSUPPORTED_AUTONOMOUS_MODE',
        message: `Unsupported autonomous mode ${options.mode}`,
        nextActions: ['Use --mode code or --mode team']
      }
    };
  }
  const maxWorkers = Number(options.maxWorkers ?? '40');
  if (!Number.isInteger(maxWorkers) || maxWorkers < 1) {
    return {
      error: {
        code: 'INVALID_MAX_WORKERS',
        message: 'max-workers must be a positive integer',
        nextActions: ['Use --max-workers with a positive integer value']
      }
    };
  }
  return { mode, maxWorkers };
}

function buildAutonomousPlanData(
  plan: ReturnType<typeof planAutonomousRdSwarm>,
  goalPackage: ReturnType<typeof buildAutonomousGoalPackage>,
  resumeInstructions: ReturnType<typeof buildResumeInstructions>
): Record<string, unknown> {
  return {
    goalPackage,
    capabilityReuse: plan.capabilityReuse,
    checkpoints: plan.checkpoints,
    workerQueue: plan.workerQueue,
    evidence: plan.evidence,
    artifactRoot: plan.artifactRoot,
    gateStatus: plan.gateStatus,
    blockedReasons: plan.blockedReasons,
    nextActions: plan.nextActions,
    resumeInstructions,
    autonomyMode: plan.autonomyMode,
    available: plan.available
  };
}

function handleAutonomousPlanError(
  io: ProgramIO,
  options: AutonomousPlanOptions,
  error: unknown
): void {
  const mapping = mapServiceError(error);
  // Re-label change-id validation errors so the envelope code matches
  // the typed `code` we want to surface to the user (rather than the
  // generic INTERNAL_ERROR fallback).
  if (error instanceof Error && /changeId|change-id/.test(error.message)) {
    const code = error.message.includes('empty') ? 'change-id-empty' : 'change-id-format';
    printResult(
      io,
      fail('workflow.autonomous', code, error.message, {}, [
        'Provide a change-id matching [A-Za-z0-9][A-Za-z0-9._-]*'
      ]),
      options.json
    );
    process.exitCode = 1;
    return;
  }
  printResult(
    io,
    fail('workflow.autonomous', mapping.code, getErrorMessage(error), {}, [...mapping.nextActions]),
    options.json
  );
  process.exitCode = 1;
}

export function runAutonomousSwarmPlan(io: ProgramIO, options: AutonomousPlanOptions): void {
  const validated = validateAutonomousPlanOptions(options);
  if ('error' in validated) {
    const { error } = validated;
    printResult(
      io,
      fail('workflow.autonomous', error.code, error.message, {}, error.nextActions),
      options.json
    );
    process.exitCode = 1;
    return;
  }
  const { mode, maxWorkers } = validated;
  const workspaceRoot = autonomousWorkspaceRoot();
  try {
    // Validate inputs that the service enforces as throws so we surface
    // them as typed envelope codes rather than generic INTERNAL_ERROR.
    if (!options.goal.trim()) {
      throw new Error('Goal must be non-empty');
    }
    const goalPackage = buildAutonomousGoalPackage({
      changeId: options.changeId,
      goal: options.goal,
      mode,
      maxWorkers,
      dryRun: true,
      workspaceRoot
    });
    const plan = planAutonomousRdSwarm({
      changeId: options.changeId,
      goal: options.goal,
      mode,
      maxWorkers,
      dryRun: true,
      workspaceRoot,
      requiresTechApproval: false
    });
    const resumeInstructions = buildResumeInstructions(plan);
    printResult(
      io,
      ok('workflow.autonomous', buildAutonomousPlanData(plan, goalPackage, resumeInstructions)),
      options.json
    );
  } catch (error) {
    handleAutonomousPlanError(io, options, error);
  }
}

function addAutonomousPlanOptions(command: Command): Command {
  return addJsonOption(
    command
      .description('Plan an autonomous RD swarm dry-run (slice rid-014).')
      .requiredOption('--mode <mode>', 'autonomous mode: code or team')
      .requiredOption('--change-id <id>', 'change id matching [A-Za-z0-9][A-Za-z0-9._-]*')
      .requiredOption('--goal <goal>', 'planning goal')
      .option('--max-workers <count>', 'maximum worker count', '40')
      .option('--dry-run', 'preview without writing files', true)
      .option('--no-dry-run', 'unsupported: do not execute autonomous planning from this CLI')
  );
}

export function registerAutonomousSwarmCommands(program: Command, io: ProgramIO): void {
  // `peaks workflow autonomous-swarm` (the existing `peaks workflow
  // autonomous` registration owns the bare `autonomous` name and is
  // untouched). The legacy `registerSwarmCommands` and
  // `registerTechCommands` calls in `workflow-commands.ts` are
  // byte-for-byte untouched.
  const workflow = program.commands.find((candidate) => candidate.name() === 'workflow');
  if (workflow) {
    addAutonomousPlanOptions(workflow.command('autonomous-swarm')).action(
      (options: AutonomousPlanOptions) => runAutonomousSwarmPlan(io, options)
    );
  }
  addAutonomousPlanOptions(program.command('autonomous-swarm')).action(
    (options: AutonomousPlanOptions) => runAutonomousSwarmPlan(io, options)
  );
}
