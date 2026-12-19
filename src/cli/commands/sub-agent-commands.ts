/**
 *
 * Thin entry point that wires the four sub-command registrars
 * (`dispatch`, `heartbeat`, `share`, `shared-read`, `await`) to the
 * parent `sub-agent` command. The actual implementations live in
 *
 *   - `dispatch-commands.ts`  — `dispatch` single-dispatch action
 *   - `dispatch-from-dag.ts`  — `dispatch --from-dag` codepath (slice 9 perf)
 *   - `heartbeat-commands.ts` — `heartbeat` action (G6)
 *   - `share-commands.ts`     — `share` + `shared-read` + `await` actions (G8.4 / 2.7.0)
 *   - `verify-files-commands.ts` — `verify-files` fast-lane merge gate
 *   - `sub-agent-shared.ts`   — shared types, constants, helpers
 *
 *   These commands are primitives that the peaks-code / peaks-rd /
 *   peaks-qa SKILL.md compose. Users do NOT invoke them directly.
 */
import type { Command } from 'commander';
import type { ProgramIO } from '../cli-helpers.js';
import { registerDispatchCommand } from './dispatch-commands.js';
import { registerHeartbeatCommand } from './heartbeat-commands.js';
import {
  registerShareCommand,
  registerSharedReadCommand,
  registerAwaitCommand,
  registerFinalizeCommand
} from './share-commands.js';
import { registerWavePlanCommand } from './wave-plan-commands.js';
import { registerVerifyFilesCommand } from './verify-files-commands.js';
import { registerLivenessCommand } from './sub-agent-liveness-commands.js';
import { registerCancelCommand } from './cancel-commands.js';

// Re-export `validateRole` for backward compat — the integration test
// suite and any external callers still import it from this entry file.
// The canonical implementation now lives in `sub-agent-shared.ts`.
export { validateRole } from './sub-agent-shared.js';

export function registerSubAgentCommands(program: Command, io: ProgramIO): void {
  const subAgent = program
    .command('sub-agent')
    .description(
      'Sub-agent dispatch primitive (skill-first / CLI-auxiliary). ' +
        'These commands are the primitives that peaks-code / peaks-rd / ' +
        'peaks-qa SKILL.md compose. Users do not invoke this directly.'
    );

  registerDispatchCommand(subAgent, io);
  registerHeartbeatCommand(subAgent, io);
  registerShareCommand(subAgent, io);
  registerSharedReadCommand(subAgent, io);
  registerAwaitCommand(subAgent, io);
  registerFinalizeCommand(subAgent, io); // D21
  registerWavePlanCommand(subAgent, io); // §3 file-overlap wave planner
  registerVerifyFilesCommand(subAgent, io); // fast-lane merge gate
  registerLivenessCommand(subAgent, io); // read-only: is a dispatch really live?
  registerCancelCommand(subAgent, io); // cancel in-flight dispatch records
}
