import type { Command } from 'commander';

import { addJsonOption } from '../cli-helpers.js';

export function addTechChangeIdPlanOptions(command: Command): Command {
  return addJsonOption(
    command
      .description('Generate a change-id-keyed technical dry-run graph')
      .requiredOption('--change-id <id>', 'change id matching [A-Za-z0-9][A-Za-z0-9._-]*')
      .requiredOption('--goal <goal>', 'planning goal')
      .option('--swarm', 'opt into swarm-oriented planning')
      .option('--dry-run', 'preview without writing files', true)
      .option('--no-dry-run', 'unsupported: do not execute tech planning from this CLI')
  );
}

export function addTechChangeIdStatusOptions(command: Command): Command {
  return addJsonOption(
    command
      .description('Inspect change-id-keyed technical approval status')
      .requiredOption('--change-id <id>', 'change id matching [A-Za-z0-9][A-Za-z0-9._-]*')
  );
}
