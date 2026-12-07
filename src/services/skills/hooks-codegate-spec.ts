/**
 * Per-IDE hook command + sentinel table and the adapter-derived hook spec.
 *
 * Resolves the adapter + per-IDE values used to render the settings.json
 * entries. Each adapter that wants its own gate command (Trae / Cursor /
 * Codex use `peaks hook handle`, the new dispatcher) overrides the default
 * here.
 */
import type { IdeId } from '../ide/ide-types.js';

/** Sentinel substring identifying a Claude-Code gate-enforce hook entry. */
export const HOOK_ENFORCE_SENTINEL = 'peaks gate enforce';

export interface ResolvedHookSpec {
  readonly hookEnforceCommand: string;
  readonly hookCodeGateCommand: string;
  readonly hookEnforceSentinel: string;
  readonly hookEnforceMatcher: string;
  readonly hookEnforceEvent: string;
  readonly hookEnforceMcpMatcher: string | undefined;
  /**
   * True when the gate-enforce entry must be materialized into the IDE's
   * MACHINE-LOCAL settings file rather than the shared one (see
   * `hookEnforceShell` below). Set for Claude Code, whose project-scope
   * hooks have a gitignored per-machine sibling file.
   */
  readonly hookEnforceMachineLocal: boolean;
  /**
   * The `shell` field for the gate-enforce handler, or `undefined` to omit
   * the key entirely and let the IDE use its documented default.
   *
   * Claude Code only. See `resolveHookShell` for why Windows needs this.
   */
  readonly hookEnforceShell: string | undefined;
}

/**
 * Claude Code runs a shell-form hook command through a shell that defaults
 * to bash — which on Windows means Git Bash, and MSYS2's bash
 * force-allocates its own console window. The result is a visible window on
 * EVERY Bash tool call. The window is created by the spawner (Claude Code)
 * before any peaks code runs, so `windowsHide` and any in-process hiding
 * cannot help; pinning the hook's `shell` is the only lever the hook schema
 * offers. The platform-neutral default (`undefined` → omit the key) is kept
 * everywhere else.
 *
 * Scope note: this is applied to the `Bash`-matcher handlers only. The three
 * `SessionStart` entries are deliberately NOT pinned, and not because the
 * mechanism is believed absent there — see the block comment in
 * `resolveHookEntries` for what is and is not established, and for why adding
 * the pin in place would break every non-Windows teammate.
 */
export function resolveHookShell(platform: NodeJS.Platform = process.platform): string | undefined {
  return platform === 'win32' ? 'powershell' : undefined;
}

/**
 * Per-IDE hook command + sentinel. The default (Claude Code) uses the
 * legacy `peaks gate enforce` surface; Trae / Cursor / Codex (Cursor-style
 * siblings with `before*` / `pre_*` hook events) use `peaks hook handle`,
 * the new dispatcher. New adapters register by adding a single line here.
 */
export const HOOK_COMMAND_BY_IDE: Readonly<
  Partial<Record<IdeId, { command: string; sentinel: string }>>
> = {
  'claude-code': { command: 'peaks gate enforce', sentinel: 'peaks gate enforce' },
  trae: { command: 'peaks hook handle', sentinel: 'peaks hook handle' },
  cursor: { command: 'peaks hook handle', sentinel: 'peaks hook handle' },
  codex: { command: 'peaks hook handle', sentinel: 'peaks hook handle' },
  hermes: { command: 'peaks gate enforce', sentinel: 'peaks gate enforce' },
  openclaw: { command: 'peaks gate enforce', sentinel: 'peaks gate enforce' }
  // qoder / tongyi-lingma are reserved IdeIds but not yet registered. When a
  // slice adds them, add a HOOK_COMMAND_BY_IDE entry here — the function
  // below fail-closes on missing entries.
};

/**
 * True when the IDE is tabled in `HOOK_COMMAND_BY_IDE`, i.e. peaks can write a
 * hook entry for it. `qoder` / `tongyi-lingma` / `zcode` are reserved adapter
 * ids the registry knows but this table does not, so no hook can exist for
 * them — which makes "uninstall" a no-op (nothing was ever installed) while
 * "install" remains a hard failure.
 */
export function hasHookSpec(ide: IdeId): boolean {
  return HOOK_COMMAND_BY_IDE[ide] !== undefined;
}
