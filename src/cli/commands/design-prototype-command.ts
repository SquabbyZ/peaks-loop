/**
 * `peaks design prototype capture` — the CLI mount. It attaches to the existing
 * `design` parent (never a second `design` group) and delegates to the runner.
 */
import type { Command } from 'commander';

import { addJsonOption, multipleOption, type ProgramIO } from '../cli-helpers.js';
import {
  runDesignPrototypeCapture,
  type DesignPrototypeCaptureOptions
} from '../../services/design/prototype/prototype-run.js';
import { DEFAULT_VIEWPORTS } from '../../services/design/prototype/prototype-run-model.js';

export function registerDesignPrototypeCommand(program: Command, io: ProgramIO): void {
  // Mount on the existing `design` parent, never a bare second `design` group.
  const design = program.commands.find((command) => command.name() === 'design');
  if (design === undefined) {
    throw new Error(
      'registerDesignPrototypeCommand: no `design` command on this program — ' +
        'design-commands must be registered first'
    );
  }
  const prototype = design
    .command('prototype')
    .description('Capture a prototype snapshot at the design viewports');
  addJsonOption(
    prototype
      .command('capture')
      .description('Snapshot a local/loopback/LAN prototype and optionally diff the implementation')
      .requiredOption('--project <path>', 'project root')
      .requiredOption('--prototype <url|file>', 'prototype URL or local HTML/PNG file')
      .option('--implementation <url>', 'URL of the locally running implementation')
      .option(
        '--allow-private-host <host>',
        'exact LAN/private host to allow; repeat for more',
        multipleOption
      )
      .option('--storage-state <file>', 'Playwright storage state for a login-gated page')
      .option('--out <dir>', 'snapshot directory (default under the session runtime)')
      .option('--viewport <list>', `comma-separated WxH viewports (default ${DEFAULT_VIEWPORTS})`)
      .option('--slug <name>', 'snapshot directory slug')
  ).action((options: DesignPrototypeCaptureOptions) => runDesignPrototypeCapture(options, io));
}
