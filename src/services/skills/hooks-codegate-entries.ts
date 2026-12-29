/**
 * Shared hook-entry shapes for the Peaks-managed hooks: the entry descriptor,
 * the code-gate constants, the MCP-surface entry builder, and the legacy
 * sentinel set that uninstall + status use to find and remove stale entries.
 */
import type { IdeId } from '../ide/ide-types.js';
import {
  HOOK_COMPACT_SETTLE_SENTINEL,
  HOOK_OUTER_CACHE_SENTINEL,
  HOOK_POST_COMPACT_REINJECT_SENTINEL,
  HOOK_WORKSPACE_INIT_SENTINEL
} from './session-start-hook-constants.js';
import { HOOK_ENFORCE_SENTINEL, type ResolvedHookSpec } from './hooks-codegate-spec.js';

/** A typed descriptor for a single peaks-managed hook entry. */
export type PeaksHookEntry = {
  sentinel: string;
  matcher: string;
  command: string;
  event: string;
  /**
   * When true the entry is written to the machine-local, gitignored settings
   * file (`.claude/settings.local.json`) instead of the shared one, because
   * the entry carries a machine-specific value (the `shell` field).
   */
  machineLocal?: boolean;
  /** Optional `shell` field for the emitted handler. */
  shell?: string;
};

/**
 * The code-gate entry's CLI adapter is `src/cli/commands/code-gate-command.ts`,
 * its decision logic is `src/services/hooks/pre-tool-code-gate.ts`, and the
 * shell-script sibling `src/services/hooks/pre-tool-code-gate.sh` encodes the
 * same logic for non-Node harnesses.
 */
export const HOOK_CODE_GATE_SENTINEL = 'peaks code-gate';
export const HOOK_CODE_GATE_MATCHER = 'Edit|Write|MultiEdit';
export const HOOK_CODE_GATE_EVENT = 'PreToolUse';

/**
 * Edit-time format + lint report entry. Fires AFTER an edit, so it runs the
 * project's own Prettier (write mode) then ESLint (report only) on the single
 * edited file. Lands in the committed settings file, same as `peaks code-gate`.
 */
export const HOOK_POST_EDIT_SENTINEL = 'peaks hooks post-edit';
export const HOOK_POST_EDIT_MATCHER = 'Edit|Write|MultiEdit';
export const HOOK_POST_EDIT_EVENT = 'PostToolUse';
export const HOOK_POST_EDIT_COMMAND = `peaks hooks post-edit --project "\${CLAUDE_PROJECT_DIR}"`;

/** The `PostToolUse` entry descriptor for the edit-time format + lint hook. */
export function postEditHookEntry(): PeaksHookEntry {
  return {
    sentinel: HOOK_POST_EDIT_SENTINEL,
    matcher: HOOK_POST_EDIT_MATCHER,
    command: HOOK_POST_EDIT_COMMAND,
    event: HOOK_POST_EDIT_EVENT
  };
}

/**
 * The read-only MCP surface as a hook entry: the same command under the
 * adapter's MCP matcher, or `undefined` for a harness that declares no MCP
 * naming. A hook fires only for the matchers its OWN entry names, so without this
 * entry the fail-closed branch in `mcp-surface-gate.ts` never runs on a live
 * harness. A second entry rather than a wider matcher on the Bash one: that entry
 * is mirrored by the workspace-init template, and widening it would put installer
 * and template out of step.
 */
export function mcpMatcherEntry(spec: ResolvedHookSpec): PeaksHookEntry | undefined {
  if (spec.hookEnforceMcpMatcher === undefined) return undefined;
  return {
    sentinel: spec.hookEnforceSentinel,
    matcher: spec.hookEnforceMcpMatcher,
    command: spec.hookEnforceCommand,
    event: spec.hookEnforceEvent,
    machineLocal: spec.hookEnforceMachineLocal,
    ...(spec.hookEnforceShell !== undefined ? { shell: spec.hookEnforceShell } : {})
  };
}

/**
 * Legacy sentinel set used by uninstall + status to find and remove stale
 * progress-start entries written by pre-#014 installs. The progress-start
 * sentinel is the literal substring that older installs emitted.
 */
const LEGACY_PROGRESS_START_SENTINEL = 'peaks progress start';

export function resolveLegacySentinels(ide: IdeId): ReadonlyArray<string> {
  if (ide === 'trae') {
    return ['peaks hook handle', LEGACY_PROGRESS_START_SENTINEL];
  }
  // sentinel so uninstall strips it alongside the gate-enforce entry.
  // sentinel so uninstall strips the Edit|Write|MultiEdit entry alongside
  // the rest of the peaks-managed entries.
  const base = [HOOK_ENFORCE_SENTINEL, LEGACY_PROGRESS_START_SENTINEL, HOOK_CODE_GATE_SENTINEL];
  if (ide === 'claude-code') {
    // workspace-init primer sentinel so uninstall strips it alongside
    // the gate-enforce entry, and so hand-added entries matching this
    // sentinel are recognized as peaks-managed (not stripped as
    // non-Peaks).
    // The post-compact re-injection sentinel joins the same set, so uninstall
    // strips it (and status counts it) exactly like the other two
    // SessionStart entries. Without this the entry would be unremovable by
    // `peaks hooks uninstall` — the rollback path T2 requires.
    // too — same rollback argument as the reinject entry above. A hook that
    // `peaks hooks uninstall` cannot remove is a hook the user cannot get rid
    // of, and this one fires on every compaction.
    return [
      ...base,
      HOOK_OUTER_CACHE_SENTINEL,
      HOOK_WORKSPACE_INIT_SENTINEL,
      HOOK_POST_COMPACT_REINJECT_SENTINEL,
      HOOK_COMPACT_SETTLE_SENTINEL,
      HOOK_POST_EDIT_SENTINEL
    ];
  }
  return base;
}
