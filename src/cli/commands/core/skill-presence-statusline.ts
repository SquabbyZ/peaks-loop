// Ensures the PROJECT-scope Peaks status line after a successful
// `peaks skill presence:set`. Split out of `skill-presence-set-command.ts`
// so the command module stays under the file cap and the side effect has one
// home.
//
// The install is an ADDITIONAL step, never a prerequisite: a failure (unknown
// adapter, unwritable settings file, symlinked `.claude`) is a named warning
// on the presence envelope, and presence still exits 0. An existing non-Peaks
// statusLine is preserved — this path never passes `--force`.
import { getErrorMessage } from 'peaks-loop-shared/result';

import {
  applyStatusLineInstall,
  type StatusLineSettingsResult
} from '../../../services/skills/statusline-settings-service.js';
import { resolveIdeForCommand } from '../statusline-command-shared.js';

export type StatusLineEnsure = { warnings: string[] };

function conflictWarning(result: StatusLineSettingsResult): string | null {
  if (!result.conflict || result.applied) return null;
  const existing = result.conflictCommand ?? 'an unknown command';
  return (
    `An existing statusLine command is set (${existing}); the Peaks status line was NOT ` +
    'installed because that user entry is preserved. Run `peaks statusline install --force` ' +
    'to replace it.'
  );
}

/**
 * Install the Peaks status line for `projectRoot` when it is absent.
 *
 * Idempotent: `applyStatusLineInstall` reports `alreadyInstalled` and writes
 * nothing, so the second call is a no-op. Project scope only — there is no
 * global write on this path.
 */
export function ensureProjectStatusLine(projectRoot: string): StatusLineEnsure {
  const warnings: string[] = [];
  try {
    const ide = resolveIdeForCommand({}, projectRoot);
    const result = applyStatusLineInstall('project', projectRoot, { force: false, ide });
    const warning = conflictWarning(result);
    if (warning !== null) warnings.push(warning);
  } catch (error: unknown) {
    warnings.push(
      `Could not install the Peaks status line in this project: ${getErrorMessage(error)}`
    );
  }
  return { warnings };
}
