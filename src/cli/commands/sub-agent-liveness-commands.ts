/**
 * Registrar for `peaks sub-agent liveness`. The command shape lives here and the
 * action body is imported lazily, so wiring it into the `sub-agent` command does
 * not pay for the fs/record modules on every CLI start.
 *
 * The command is read-only by contract: it reports what is live and never
 * finalizes, marks, or otherwise writes a dispatch record.
 */
import type { Command } from 'commander';

import { addJsonOption, type ProgramIO } from '../cli-helpers.js';
import type { LivenessOptions } from './sub-agent-liveness-runner.js';

const LIVENESS_DESCRIPTION =
  'Read-only liveness probe: judges every dispatch record by status, heartbeat age ' +
  'and detached pid. Never writes or finalizes a record.';

export function registerLivenessCommand(parent: Command, io: ProgramIO): void {
  addJsonOption(
    parent
      .command('liveness')
      .description(LIVENESS_DESCRIPTION)
      .option('--project <path>', 'target project root (defaults to cwd)')
      .option('--session-id <sid>', 'override the active session id')
      .option(
        '--quiet-after-ms <n>',
        'heartbeat age after which a running dispatch is a quiet candidate (default 300000)'
      )
      .option(
        '--observed-agents <file>',
        'JSON array of the runtime agent list; a dispatch it does not name reads as quiet'
      )
  ).action((options: LivenessOptions) => {
    void (async () => {
      const { runLiveness } = await import('./sub-agent-liveness-runner.js');
      await runLiveness(options, io);
    })();
  });
}
