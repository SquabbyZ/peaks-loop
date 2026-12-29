/**
 * Code-gate hook entries + superpowers-deny surface for the Peaks-managed
 * hooks.
 *
 * This module is the stable public surface. The per-IDE spec resolver and the
 * hook-entry builder stay here; the spec table, shared entry shapes, superpowers
 * deny list and third-party PreToolUse gate exemptions live in sibling modules
 * and are re-exported so every existing importer keeps working.
 */

import { getAdapter } from '../ide/ide-registry.js';
import type { IdeId } from '../ide/ide-types.js';
import { mcpHookMatcher } from '../ide/mcp-tool-matcher.js';
import {
  HOOK_COMMAND_BY_IDE,
  resolveHookShell,
  type ResolvedHookSpec
} from './hooks-codegate-spec.js';
import {
  HOOK_COMPACT_SETTLE_COMMAND,
  HOOK_COMPACT_SETTLE_EVENT,
  HOOK_COMPACT_SETTLE_MATCHER,
  HOOK_COMPACT_SETTLE_SENTINEL,
  HOOK_OUTER_CACHE_COMMAND,
  HOOK_OUTER_CACHE_EVENT,
  HOOK_OUTER_CACHE_SENTINEL,
  HOOK_POST_COMPACT_REINJECT_COMMAND,
  HOOK_POST_COMPACT_REINJECT_EVENT,
  HOOK_POST_COMPACT_REINJECT_MATCHER,
  HOOK_POST_COMPACT_REINJECT_SENTINEL,
  HOOK_WORKSPACE_INIT_COMMAND,
  HOOK_WORKSPACE_INIT_EVENT,
  HOOK_WORKSPACE_INIT_SENTINEL
} from './session-start-hook-constants.js';

export { HOOK_ENFORCE_SENTINEL, resolveHookShell, hasHookSpec } from './hooks-codegate-spec.js';
import {
  HOOK_CODE_GATE_EVENT,
  HOOK_CODE_GATE_MATCHER,
  HOOK_CODE_GATE_SENTINEL,
  mcpMatcherEntry,
  postEditHookEntry,
  type PeaksHookEntry
} from './hooks-codegate-entries.js';

export {
  HOOK_CODE_GATE_SENTINEL,
  HOOK_CODE_GATE_MATCHER,
  HOOK_CODE_GATE_EVENT,
  HOOK_POST_EDIT_SENTINEL,
  HOOK_POST_EDIT_MATCHER,
  HOOK_POST_EDIT_EVENT,
  HOOK_POST_EDIT_COMMAND,
  resolveLegacySentinels,
  type PeaksHookEntry
} from './hooks-codegate-entries.js';
export {
  SUPERPOWERS_DENIED_SKILLS,
  formatSuperpowersDenyEntry,
  SUPERPOWERS_DENY_SENTINELS
} from './hooks-codegate-superpowers-deny.js';

export function resolveHookSpec(ide: IdeId): ResolvedHookSpec {
  // getAdapter throws on unregistered IDEs — the registry is the source of truth.
  const adapter = getAdapter(ide);
  const spec = HOOK_COMMAND_BY_IDE[ide];
  if (!spec) {
    // Defensive fallback: if an adapter is added to the registry without a
    // HOOK_COMMAND_BY_IDE entry, fail-closed with a clear error instead of
    // silently writing a Claude-shaped entry to a non-Claude settings.json.
    //
    // Caller-neutral on purpose: this one resolver backs install, status,
    // uninstall and the dry-run plan, so the message names neither a verb
    // (naming the install verb made an uninstall failure read as an install
    // failure) nor a file that is not the table.
    throw new Error(
      `unsupported IDE '${ide}': no HOOK_COMMAND_BY_IDE entry (add one in hooks-codegate-superpowers.ts)`
    );
  }
  const isClaudeCode = ide === 'claude-code';
  // Claude Code's gate hook must emit its structured decision as JSON:
  // without `--json` the hook validator rejects the plain `{}` stdout with
  // "Hook JSON output validation failed".
  const jsonFlag = isClaudeCode ? ' --json' : '';
  return {
    hookEnforceCommand: `${spec.command} --project "\${${adapter.envVar}}"${jsonFlag}`,
    hookCodeGateCommand: `peaks code-gate --project "\${${adapter.envVar}}"${jsonFlag}`,
    hookEnforceSentinel: spec.sentinel,
    hookEnforceMatcher: adapter.toolMatcher,
    hookEnforceEvent: adapter.hookEvent,
    hookEnforceMcpMatcher: mcpHookMatcher(adapter),
    // Only Claude Code has the machine-local sibling settings file the
    // routing depends on, and only Claude Code's hook schema accepts a
    // `shell` key.
    hookEnforceMachineLocal: isClaudeCode,
    hookEnforceShell: isClaudeCode ? resolveHookShell() : undefined
  };
}

export function resolveHookEntries(ide: IdeId, _skipProgress = false): PeaksHookEntry[] {
  // Kept in the signature for callers that pass it; it no longer gates anything.
  void _skipProgress;
  const spec = resolveHookSpec(ide);
  const entries: PeaksHookEntry[] = [
    {
      sentinel: spec.hookEnforceSentinel,
      matcher: spec.hookEnforceMatcher,
      command: spec.hookEnforceCommand,
      event: spec.hookEnforceEvent,
      machineLocal: spec.hookEnforceMachineLocal,
      ...(spec.hookEnforceShell !== undefined ? { shell: spec.hookEnforceShell } : {})
    }
  ];
  const mcpEntry = mcpMatcherEntry(spec);
  if (mcpEntry !== undefined) entries.push(mcpEntry);
  // ── Why the three SessionStart entries below carry NO `shell` pin ─────────
  //
  // `resolveHookShell` pins the Bash-matcher entry on Windows because MSYS2
  // bash force-allocates a console window. The same runner-shell reasoning
  // applies to SessionStart, but these entries are written to the COMMITTED
  // `.claude/settings.json`: a macOS / Linux teammate has no `pwsh`, which is
  // exactly the cross-platform damage the machine-local split exists to
  // prevent. A correct fix must therefore move them to the machine-local file
  // too — a product-shape decision, not a leftover. Do not add the pin here.
  if (ide === 'claude-code') {
    entries.push({
      sentinel: HOOK_OUTER_CACHE_SENTINEL,
      matcher: '',
      command: HOOK_OUTER_CACHE_COMMAND,
      event: HOOK_OUTER_CACHE_EVENT
    });
    // write is followed by `peaks session primer` entry so that
    // rotation + presence cleanup fire BEFORE the first statusline
    // render of a fresh session. The new subcommand is idempotent
    // and short-circuits when the binding already matches — safe to
    // call on every SessionStart. Order matters conceptually:
    // outer-cache write must come first (the primer's
    // ensureSessionWithRotation reads the current outer session id).
    entries.push({
      sentinel: HOOK_WORKSPACE_INIT_SENTINEL,
      matcher: '',
      command: HOOK_WORKSPACE_INIT_COMMAND,
      event: HOOK_WORKSPACE_INIT_EVENT
    });
    // Edit|Write|MultiEdit matcher. Vendor-neutral command
    // (`peaks code-gate`); the CLI adapter lives in
    // `src/cli/commands/code-gate-command.ts` and the underlying
    // decision logic is in `src/services/hooks/pre-tool-code-gate.ts`.
    entries.push({
      sentinel: HOOK_CODE_GATE_SENTINEL,
      matcher: HOOK_CODE_GATE_MATCHER,
      command: spec.hookCodeGateCommand,
      event: HOOK_CODE_GATE_EVENT
    });
    // After the edit: format + lint report on the edited file only.
    entries.push(postEditHookEntry());
    // The post-compaction engineering-state re-injection. A THIRD SessionStart
    // entry, on a DIFFERENT matcher (`compact`) than the outer-cache and primer
    // entries (matcher `''`, i.e. every source). The matcher is what scopes it:
    // the card belongs in the context after a compaction emptied it, not on a
    // fresh `startup` where the dispatch context is still present.
    //
    // It rides this table rather than a bespoke installer so install,
    // status, uninstall, the dry-run plan and the workspace-init drift
    // comparator all see it as one more peaks-managed entry — the same
    // contract the other two SessionStart entries have.
    entries.push({
      sentinel: HOOK_POST_COMPACT_REINJECT_SENTINEL,
      matcher: HOOK_POST_COMPACT_REINJECT_MATCHER,
      command: HOOK_POST_COMPACT_REINJECT_COMMAND,
      event: HOOK_POST_COMPACT_REINJECT_EVENT
    });
    // completed" event, which is the only signal that settles a compact as a
    // FACT rather than as an inference from a ratio that fell.
    //
    // No `machineLocal` flag, so this lands in the shared, committed
    // `.claude/settings.json` — the same file as the three SessionStart entries
    // above, and NOT the machine-local file the workspace-init materializer
    // owns. That routing IS the answer to "who owns the `hooks` key for this
    // entry": the only writer that could delete it is the one that installed
    // it. See `session-start-hook-constants.ts` for why it also carries no
    // `shell` pin, and `mergeHooksTree` for the second line of defence if it
    // ever moves.
    entries.push({
      sentinel: HOOK_COMPACT_SETTLE_SENTINEL,
      matcher: HOOK_COMPACT_SETTLE_MATCHER,
      command: HOOK_COMPACT_SETTLE_COMMAND,
      event: HOOK_COMPACT_SETTLE_EVENT
    });
  }
  return entries;
}

// --- External (third-party) PreToolUse gate exemptions ---------------------

/**
 * Adapter table: a Peaks *concept* → the settings value an EXTERNAL,
 * non-Peaks PreToolUse gate must read to honour it.
 *
 * The concept Peaks holds is "the `.peaks/**` workspace tree is not project
 * source, so 'who imports this / what schema' carries no signal there".
 * Peaks already enforces it for its own hooks: a `Write|Edit|MultiEdit`
 * bypass in `.claude/settings.local.json` means the first workspace write is
 * never fact-gated. This table is that same intent declared to a gate Peaks
 * does not own.
 *
 * The mapped key is read by the ECC plugin's `gateguard-fact-force` hook: a
 * comma-separated glob list matched against the normalized (forward-slash,
 * lowercased) path, where a match skips first-touch fact-forcing. The row is
 * INERT when that plugin is absent — an env var nothing reads.
 *
 * The key below is the ONLY occurrence of that third-party name in the source
 * tree (a test pins the count). Vendor-specific translation belongs in the
 * adapter layer — never scattered through the installer. And it is emitted into
 * a MACHINE-LOCAL settings file only (see `resolveHookTargets`): a third-party
 * variable name in the COMMITTED shared settings would be pushed to every
 * consumer of this repo.
 */
export const EXTERNAL_GATE_EXEMPT_ENV: Readonly<Record<string, string>> = Object.freeze({
  // peaks' `.peaks/**` workspace tree is not project source → skip fact-forcing
  GATEGUARD_EXEMPT_GLOBS: '.peaks/**'
});

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Split a comma-separated glob list, dropping blanks and surrounding space. */
function splitGlobList(value: string): string[] {
  return value
    .split(',')
    .map((glob) => glob.trim())
    .filter((glob) => glob.length > 0);
}

/** True when every `EXTERNAL_GATE_EXEMPT_ENV` glob is already declared in `settings.env`. */
export function hasExternalGateExemptions(settings: Record<string, unknown>): boolean {
  const env = isPlainObject(settings.env) ? settings.env : {};
  return Object.entries(EXTERNAL_GATE_EXEMPT_ENV).every(([key, glob]) => {
    const current = env[key];
    return typeof current === 'string' && splitGlobList(current).includes(glob);
  });
}

/**
 * Union every `EXTERNAL_GATE_EXEMPT_ENV` row into `settings.env`. An existing
 * value is EXTENDED, never replaced, so a user who exempted other trees keeps
 * them; unrelated `env` keys are untouched. Rows already carrying our glob are
 * left byte-identical (so a re-run cannot churn the file), and the input object
 * is returned unchanged when there is nothing to add. Pure.
 */
export function withExternalGateExemptions(
  settings: Record<string, unknown>
): Record<string, unknown> {
  const env: Record<string, unknown> = isPlainObject(settings.env) ? { ...settings.env } : {};
  let changed = false;
  for (const [key, glob] of Object.entries(EXTERNAL_GATE_EXEMPT_ENV)) {
    const current = typeof env[key] === 'string' ? env[key] : '';
    const existing = splitGlobList(current);
    if (existing.includes(glob)) continue;
    env[key] = [...existing, glob].join(',');
    changed = true;
  }
  return changed ? { ...settings, env } : settings;
}

/**
 * Inverse of `withExternalGateExemptions`: remove exactly the globs this repo
 * added, keeping any the user wrote. The key is deleted once it holds nothing
 * of ours, and `env` itself is dropped when it becomes empty — so uninstall
 * leaves no orphan field behind. Pure.
 */
export function withoutExternalGateExemptions(
  settings: Record<string, unknown>
): Record<string, unknown> {
  if (!isPlainObject(settings.env)) return settings;
  const env: Record<string, unknown> = { ...settings.env };
  let changed = false;
  for (const [key, glob] of Object.entries(EXTERNAL_GATE_EXEMPT_ENV)) {
    const current = env[key];
    if (typeof current !== 'string') continue;
    const kept = splitGlobList(current).filter((entry) => entry !== glob);
    changed = true;
    if (kept.length > 0) {
      env[key] = kept.join(',');
    } else {
      delete env[key];
    }
  }
  if (!changed) return settings;
  if (Object.keys(env).length === 0) {
    const { env: _omit, ...rest } = settings;
    void _omit;
    return rest;
  }
  return { ...settings, env };
}
