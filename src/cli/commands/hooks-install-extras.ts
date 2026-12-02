// src/cli/commands/hooks-install-extras.ts
//
// The two setup extras `peaks hooks install` writes beside the adapter hook
// entries: the statusLine entry (so a consumer has a status bar at all) and the
// per-repository codegraph post-commit hook (so a local commit refreshes the
// index). Split out of `hooks-install-envelopes.ts` to keep every module inside
// the file-size cap.

import { getAdapter } from '../../services/ide/ide-registry.js';
import {
  applyStatusLineInstall,
  planStatusLineInstall
} from '../../services/skills/statusline-settings-service.js';
import {
  installGitCodegraphHook,
  type GitCodegraphHookResult
} from '../../services/hooks/git-codegraph-hook-service.js';
import { getErrorMessage } from '../cli-helpers.js';
import type { InstallContext } from './hooks-command-shared.js';

/** What the install did (or would do) to the adapter's statusLine entry. */
export type StatusLineSummary = {
  readonly supported: boolean;
  readonly applied: boolean;
  readonly alreadyInstalled: boolean;
  readonly conflict: boolean;
  readonly conflictCommand: string | null;
  readonly settingsPath: string | null;
  readonly error: string | null;
};

/**
 * Install the statusLine entry alongside the hook entries. A downstream report
 * showed projects where this entry was missing, so the status bar never
 * appeared: setup has to be one command, not a second remembered verb. An
 * adapter that declares no statusline support is skipped, and a foreign
 * command already in that slot is left alone (`applyStatusLineInstall` refuses
 * without `--force`).
 */
function installStatusLineEntry(ctx: InstallContext, dryRun: boolean): StatusLineSummary {
  const adapter = getAdapter(ctx.ide);
  const empty: StatusLineSummary = {
    supported: false,
    applied: false,
    alreadyInstalled: false,
    conflict: false,
    conflictCommand: null,
    settingsPath: null,
    error: null
  };
  if (!adapter.capabilities.statusline) return empty;
  try {
    if (dryRun) {
      const plan = planStatusLineInstall(ctx.scope, ctx.projectRoot, { ide: ctx.ide });
      return {
        supported: true,
        applied: false,
        alreadyInstalled: plan.alreadyInstalled,
        conflict: plan.conflict,
        conflictCommand: plan.conflictCommand,
        settingsPath: plan.settingsPath,
        error: null
      };
    }
    const result = applyStatusLineInstall(ctx.scope, ctx.projectRoot, { ide: ctx.ide });
    return {
      supported: true,
      applied: result.applied,
      alreadyInstalled: result.alreadyInstalled,
      conflict: result.conflict,
      conflictCommand: result.conflictCommand,
      settingsPath: result.settingsPath,
      error: null
    };
  } catch (error) {
    return { ...empty, supported: true, error: getErrorMessage(error) };
  }
}

export function describeStatusLine(summary: StatusLineSummary, dryRun: boolean): string | null {
  if (!summary.supported) return null;
  if (summary.error !== null) return `statusLine NOT installed — ${summary.error}`;
  if (summary.conflict) {
    return `statusLine NOT installed — ${summary.settingsPath ?? 'the settings file'} already carries a different command (${summary.conflictCommand ?? 'unknown'})`;
  }
  if (summary.alreadyInstalled) return `statusLine already installed in ${summary.settingsPath}`;
  return dryRun
    ? `would install the statusLine entry in ${summary.settingsPath}`
    : `Installed the statusLine entry in ${summary.settingsPath}`;
}

/** The fixed lines for the statuses that need no per-run wording. */
const GIT_HOOK_FIXED_LINES: Record<
  'already-current' | 'not-a-git-repo' | 'skipped-global-scope' | 'absent' | 'removed',
  string | null
> = {
  'already-current': 'codegraph post-commit hook already current',
  'not-a-git-repo': 'codegraph post-commit hook NOT installed — not a git repository',
  'skipped-global-scope':
    'codegraph post-commit hook left to the project scope (a --global install has no repository to own)',
  absent: null,
  removed: null
};

export function describeGitCodegraphHook(
  result: GitCodegraphHookResult,
  dryRun: boolean
): string | null {
  if (result.status === 'installed') {
    if (dryRun) return `would install the codegraph post-commit hook at ${result.hookPath}`;
    const suffix = result.note === null ? '' : ` (${result.note})`;
    return `Installed the codegraph post-commit hook at ${result.hookPath}${suffix}`;
  }
  if (result.status === 'failed') {
    return `codegraph post-commit hook NOT installed — ${result.note ?? 'unknown error'}`;
  }
  if (result.status === 'skipped-external') {
    return `codegraph post-commit hook NOT installed — ${result.note ?? 'core.hooksPath is outside the project'}`;
  }
  return GIT_HOOK_FIXED_LINES[result.status];
}

/** The two setup extras: the statusLine entry and the per-repository git hook. */
export function installExtras(
  ctx: InstallContext,
  dryRun: boolean
): { statusLine: StatusLineSummary; gitCodegraphHook: GitCodegraphHookResult } {
  return {
    statusLine: installStatusLineEntry(ctx, dryRun),
    gitCodegraphHook: installGitCodegraphHook(ctx.projectRoot ?? process.cwd(), {
      scope: ctx.scope,
      dryRun
    })
  };
}
