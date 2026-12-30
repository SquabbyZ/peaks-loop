// src/cli/commands/hooks-command-shared.ts
//
// What the hooks commands share: the option bag, the scope switch, the
// project-root / IDE resolution, and the session-start hook reconcile used by
// `peaks session primer`. Split out of `hooks-commands.ts`; the defaults and
// the detection order are unchanged.

import { getErrorMessage } from 'peaks-loop-shared/result';
import { findProjectRoot } from '../../services/config/config-safety.js';
import { detectIdeFromContext } from '../../services/ide/hook-translator.js';
import type { IdeId } from '../../services/ide/ide-types.js';
import { resolveLegacySentinels } from '../../services/skills/hooks-codegate-superpowers.js';
import {
  missingDesiredEntries,
  readSettingsFile
} from '../../services/skills/hooks-settings-file-shape.js';
import {
  assertSafeSettingsPathCompat,
  resolveSettingsRoot
} from '../../services/skills/hooks-settings-paths.js';
import {
  applyHookInstall,
  hookTargetsAreSatisfied,
  readHookStatus,
  resolveHookTargets,
  resolveIde,
  resolveSettingsPath,
  type HookScope
} from '../../services/skills/hooks-settings-service.js';
import type {
  HookEntryTarget,
  HookInstallOptions
} from '../../services/skills/hooks-settings-types.js';

export type HookCliOptions = {
  global?: boolean;
  project?: string;
  dryRun?: boolean;
  json?: boolean;
  ide?: string;
  progress?: boolean;
};

/** What a hook-script copy reported back: whether it landed, and where from / to. */
export type HookScriptCopy = { copied: boolean; source: string; target: string };

/** Both copies one install makes, for whichever scope it was asked about. */
export type HookScriptCopies = { bridgeCopy: HookScriptCopy; codeGateCopy: HookScriptCopy };

/** Everything the install verb derived once and hands to both of its envelopes. */
export type InstallContext = {
  scope: HookScope;
  projectRoot: string | undefined;
  ide: IdeId;
  skipProgress: boolean;
};

export function resolveScope(options: { global?: boolean }): HookScope {
  return options.global ? 'global' : 'project';
}

export function resolveProjectRoot(
  scope: HookScope,
  project: string | undefined
): string | undefined {
  return scope === 'project'
    ? (project ?? findProjectRoot(process.cwd()) ?? process.cwd())
    : undefined;
}

/**
 * Resolve the IDE the install should target. The CLI user can override with
 * `--ide <id>`. Otherwise we delegate to `detectIdeFromContext` which checks
 * `process.env[adapter.envVar]` → stdin shape → cwd `.trae`/`.claude` →
 * fallback `'claude-code'`. Pass `parsedStdin: null` since `peaks hooks
 * install` is not invoked from inside an IDE hook — there's no stdin payload.
 */
export function resolveIdeForCommand(
  options: { ide?: string },
  projectRoot: string | undefined
): IdeId {
  if (options.ide !== undefined && options.ide.length > 0) {
    return options.ide as IdeId;
  }
  return detectIdeFromContext({
    env: process.env,
    cwd: projectRoot ?? process.cwd(),
    parsedStdin: null
  });
}

export type HookReconcileOutcome = {
  action: 'current' | 'reconciled';
  added: HookEntryTarget[];
};

export type SessionStartHooksReconcile =
  | HookReconcileOutcome
  | { action: 'skipped'; added: HookEntryTarget[]; reason: 'marker-skipped' | 'no-consent' }
  | { action: 'error'; added: HookEntryTarget[]; warning: string };

export type SessionStartHooksConsent =
  | { status: 'consented' }
  | { status: 'skipped'; reason: 'marker-skipped' | 'no-consent' }
  | { status: 'error'; warning: string };

function reconcileWarning(error: unknown): string {
  return `hooks reconcile failed: ${getErrorMessage(error)}`;
}

/** Capture consent before session init materializes the local settings template. */
export function resolveSessionStartHooksConsent(
  projectRoot: string,
  markerDecision: 'installed' | 'skipped' | null
): SessionStartHooksConsent {
  try {
    if (markerDecision === 'skipped') return { status: 'skipped', reason: 'marker-skipped' };
    if (markerDecision === 'installed') return { status: 'consented' };
    return readHookStatus('project', projectRoot).installed
      ? { status: 'consented' }
      : { status: 'skipped', reason: 'no-consent' };
  } catch (error) {
    return { status: 'error', warning: reconcileWarning(error) };
  }
}

/** Apply the current desired set via `applyHookInstall` when the strict shape is not satisfied. */
export function reconcileHookInstall(
  scope: HookScope,
  projectRoot?: string,
  options?: HookInstallOptions
): HookReconcileOutcome {
  const ide = resolveIde(options);
  assertSafeSettingsPathCompat(
    scope,
    ide,
    resolveSettingsRoot(scope, projectRoot),
    resolveSettingsPath(scope, ide, projectRoot)
  );
  const targets = resolveHookTargets(scope, ide, projectRoot);
  if (hookTargetsAreSatisfied(targets, ide)) return { action: 'current', added: [] };
  const sentinels = resolveLegacySentinels(ide);
  const added = targets.flatMap((target) =>
    missingDesiredEntries(readSettingsFile(target.settingsPath), target.entries, sentinels).map(
      (entry) => ({
        matcher: entry.matcher,
        sentinel: entry.sentinel,
        settingsPath: target.settingsPath
      })
    )
  );
  applyHookInstall(scope, projectRoot, options);
  return { action: 'reconciled', added };
}

export function applySessionStartHooksReconcile(
  projectRoot: string,
  consent: SessionStartHooksConsent
): SessionStartHooksReconcile {
  if (consent.status === 'skipped') {
    return { action: 'skipped', added: [], reason: consent.reason };
  }
  if (consent.status === 'error') {
    return { action: 'error', added: [], warning: consent.warning };
  }
  try {
    return reconcileHookInstall('project', projectRoot);
  } catch (error) {
    return { action: 'error', added: [], warning: reconcileWarning(error) };
  }
}
