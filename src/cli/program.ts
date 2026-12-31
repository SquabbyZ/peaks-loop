import type { Command } from 'commander';
import { repoRoot } from 'peaks-loop-shared/paths';

import { autoRegisterAllCommands } from './commands/_register.js';
import { registerSuperCommands } from './commands/_super.js';
import { registerCoreAndArtifactCommands } from './commands/core-artifact-commands.js';
import { registerWorkflowCommands } from './commands/workflow-commands.js';
import { registerCapabilityWorkerConfigAndSCCommands } from './commands/capability-worker-config-sc-commands.js';
import { registerSubAgentCommands } from './commands/sub-agent-commands.js';
import { registerLeaseMetricsCommand } from './commands/lease-metrics-commands.js';
import { registerMcpCommands } from './commands/mcp-commands.js';
import { registerLeaseStatsCommand } from './commands/lease-stats-commands.js';
import { registerContainerCommand } from './commands/container-commands.js';
import { registerCronCommand } from './commands/cron-commands.js';
import { registerCronSchedulerCommand } from './commands/cron-scheduler-commands.js';
import { registerWorkspaceCommands } from './commands/workspace-commands.js';
import { registerSopCommands } from './commands/sop-commands.js';
import { registerSkillVisibilityCommand } from './commands/skill-visibility.js';
import { registerPrimerCommand } from './commands/primer-command.js';
import { registerReinjectCommand } from './commands/reinject-command.js';
import { createProgramShell } from './program-shell.js';
import type { ProgramIO } from './cli-helpers.js';

export { printErrorEnvelope, printResult, type ProgramIO } from './cli-helpers.js';
export { __resetBootstrapForTests } from './program-shell.js';

function registerAllCommands(program: Command, io: ProgramIO): void {
  registerCoreAndArtifactCommands(program, io);
  registerWorkflowCommands(program, io);
  registerCapabilityWorkerConfigAndSCCommands(program, io);
  registerSubAgentCommands(program, io);
  registerWorkspaceCommands(program, io);
  registerSopCommands(program, io);
  registerSuperCommands(program, io);
  registerLeaseMetricsCommand(program, io);
  registerLeaseStatsCommand(program, io);
  registerContainerCommand(program, io);
  registerCronCommand(program, io);
  registerCronSchedulerCommand(program, io);
  // The read-only MCP surface's command family. `serve` spawns the server
  // module by path rather than importing it, so `src/services/mcp/` stays
  // deletable (see the header of `mcp-commands.ts`).
  registerMcpCommands(program, io);
  // Auto-route the remaining 60+ commands after the orchestrators so the
  // lazy `skill` parent (used by adapter-commands / sediment-commands)
  // finds the existing `peaks skill` group registered by
  // registerCoreAndArtifactCommands instead of being created twice.
  autoRegisterAllCommands(program, io);
  registerSkillVisibilityCommand(program, repoRoot);
  // so it appears in `peaks session --help` for LLM `<TAB>`-discovery.
  // Mounted as a CHILD of the existing `session` commander group
  // (verified at src/cli/commands/core/session-command.ts:32). NOT
  // `program.command('session primer')` (that registers a single
  // literal command name, not a child of the session group).
  registerPrimerCommand(program, io);
  // rid 2026-09-13-a2-post-compact-reinject: register `peaks session reinject`
  // as a sibling child of the same `session` group. It is the transport for
  // the SessionStart (matcher `compact`) hook's post-compaction card.
  registerReinjectCommand(program, io);
}

// The full program: every top-level command and every nested subcommand,
// registered in the historical order. This is the source of truth for the
// complete command list / root `--help`; `src/cli/index.ts` serves single
// commands through the lazy table in `lazy-routes.ts` instead.
export function createProgram(io?: ProgramIO): Command {
  return createProgramShell(io, registerAllCommands);
}
