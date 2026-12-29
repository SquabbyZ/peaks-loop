/**
 * `peaks hooks *` — the Peaks-managed hook entry in the adapter's settings.json.
 *
 * The `install` verb and the hook-script distribution stay in this file because
 * three source-scanning guards pin file-level facts to this exact path:
 *
 *   - `tests/unit/cli/ide-option-help-lists-the-registry.test.ts` needs an
 *     `--ide` option declaration here whose help is derived from the registry;
 *   - `tests/unit/runtime/vendor-neutral-identity-guard.test.ts` pins the two
 *     user-global Claude Code skill-bridge copy targets to this file
 *     (`settingsPaths: 2` in its `KNOWN_DEBT` census);
 *   - `tests/unit/hooks/gate-enforce-machine-local-shell.test.ts` scans this
 *     file for the CJS module-directory global, because this is where the hook
 *     script sources are resolved.
 *
 * The other verbs live beside it: `hooks-uninstall-command.ts`,
 * `hooks-status-command.ts`, the two install envelopes in
 * `hooks-install-envelopes.ts`, and the scope / IDE resolution in
 * `hooks-command-shared.ts`.
 */

import { existsSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import { resolveIdeOptionHelp } from '../../services/ide/ide-registry.js';
import type { HookScope } from '../../services/skills/hooks-settings-service.js';
import { fail } from 'peaks-loop-shared/result';

import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import {
  resolveIdeForCommand,
  resolveProjectRoot,
  resolveScope,
  type HookCliOptions,
  type HookScriptCopies,
  type HookScriptCopy,
  type InstallContext
} from './hooks-command-shared.js';
import { printInstallApplied, printInstallDryRun } from './hooks-install-envelopes.js';
import { registerHooksStatusCommand } from './hooks-status-command.js';
import { registerHooksUninstallCommand } from './hooks-uninstall-command.js';
import { registerHooksPostEditCommand } from './hooks-post-edit-command.js';

/**
 * This module's own directory — `<root>/src/cli/commands` in the source tree,
 * `<root>/dist/cli/commands` in a build. Same reason as
 * `claude-settings-template.ts`: `package.json#type` is `module`, so the CJS
 * module-directory global does not exist here (it is a ReferenceError under
 * both tsx and the shipped `dist` build — see the guard in
 * `tests/unit/hooks/gate-enforce-machine-local-shell.test.ts`), and
 * `process.argv[1]` names a different file per entry point.
 */
const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

/**
 * `src/services/hooks/pre-tool-superpowers-bridge.sh` from the peaks-loop repo
 * into the user-global `<userHome>/.claude/skills/peaks-code/hooks/` directory.
 * The user-global copy is treated as a build artifact: it MUST be
 * byte-identical to the repo source after install, and the source of truth is
 * the repo file.
 *
 * Why this lives in the install command: the install is the single declared
 * surface where the user-global directory is touched. Adding it here keeps the
 * "hooks only ship from src/services/hooks/" invariant (G10 / AC10) — no other
 * code path writes to `~/.claude/skills/peaks-code/hooks/`.
 *
 * Failure modes:
 *   - Source file missing (build not run yet) → silently skip and emit a
 *     warning. The settings.json install still succeeds; only the script
 *     distribution is skipped. Matches the "release-pack silent skip
 *     when tarball lacks dist/version.js" pattern from commit 08d93353.
 *   - Target directory unwritable → throw so the user knows.
 *   - Target file already exists with identical bytes → no-op.
 *   - Target file exists with different bytes → overwrite (the repo
 *     source is authoritative).
 *
 * Returns `{ copied, source, target }` so the install envelope can report
 * it without forcing the caller to inspect the filesystem.
 */
function copyBridgeHookIfPresent(userHome: string, dryRun = false): HookScriptCopy {
  const source = resolve(
    MODULE_DIR,
    '..',
    '..',
    'services',
    'hooks',
    'pre-tool-superpowers-bridge.sh'
  );
  const target = resolve(
    userHome,
    '.claude',
    'skills',
    'peaks-code',
    'hooks',
    'pre-tool-superpowers-bridge.sh'
  );
  if (!existsSync(source)) {
    return { copied: false, source, target };
  }
  if (dryRun) {
    return { copied: true, source, target };
  }
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  return { copied: true, source, target };
}

/**
 * The sibling file the copied code-gate wrapper reads to find the CLI.
 *
 * The wrapper is a THIN WRAPPER over the Node command: where a CLI is
 * reachable it execs `peaks code-gate`, so there is one implementation of the
 * rule wherever Node exists. It looks for that CLI in two places — `peaks` on
 * PATH, and this file. What this file carries is the PACKAGE ROOT, which is
 * INSTALLER information (where the installed package lives), not PROJECT
 * information: the project root is per-project and one user-global copy of
 * the wrapper serves every project, so it cannot be stored here.
 */
const CODE_GATE_PACKAGE_ROOT_FILE = 'pre-tool-code-gate.package-root';

/**
 * The package root this CLI was loaded from: `<root>/src/cli/commands` in the
 * source tree, `<root>/dist/cli/commands` in a build. Three levels up is the
 * root in both, and it is the directory that holds `bin/peaks.js`.
 */
const PACKAGE_ROOT = resolve(MODULE_DIR, '..', '..', '..');

/**
 * Write the package-root pointer next to the copied wrapper.
 *
 * It is written next to the script and NOT inside it: the script is copied
 * once, byte for byte, and the pointer is a separate file the wrapper reads
 * at run time. A dry-run install writes nothing.
 */
function writeCodeGatePackageRootPointer(hooksDir: string): void {
  writeFileSync(resolve(hooksDir, CODE_GATE_PACKAGE_ROOT_FILE), `${PACKAGE_ROOT}\n`, 'utf8');
}

/**
 * The same distribution for the code-gate hook
 * source (`src/services/hooks/pre-tool-code-gate.sh`) into the user-
 * global peaks-code hooks dir, mirroring the bridge-hook copy. The
 * hook itself is vendor-neutral (no IDE / vendor names in the
 * script) — this installer is the vendor adapter that decides
 * where the file lands. The CLI command `peaks code-gate` is the
 * runtime entry; the shell script is the canonical artifact distributed
 * alongside the bridge hook, and it is a thin wrapper over that command.
 */
function copyCodeGateHookIfPresent(userHome: string, dryRun = false): HookScriptCopy {
  const source = resolve(MODULE_DIR, '..', '..', 'services', 'hooks', 'pre-tool-code-gate.sh');
  const target = resolve(
    userHome,
    '.claude',
    'skills',
    'peaks-code',
    'hooks',
    'pre-tool-code-gate.sh'
  );
  if (!existsSync(source)) {
    return { copied: false, source, target };
  }
  if (dryRun) {
    return { copied: true, source, target };
  }
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  writeCodeGatePackageRootPointer(dirname(target));
  return { copied: true, source, target };
}

/** The `{ copied: false, source: '', target: '' }` a non-global scope reports. */
const NO_COPY: HookScriptCopy = { copied: false, source: '', target: '' };

/**
 * The two hook-script copies for this scope. Only a global install distributes
 * them; a project install reports the no-op shape the envelope has always
 * carried. In `--dry-run` the copies report what they WOULD do and write
 * nothing — their target is the user's home directory.
 */
function hookScriptCopies(scope: HookScope, dryRun: boolean): HookScriptCopies {
  const home = process.env.USERPROFILE ?? process.env.HOME ?? '';
  return {
    bridgeCopy: scope === 'global' ? copyBridgeHookIfPresent(home, dryRun) : NO_COPY,
    codeGateCopy: scope === 'global' ? copyCodeGateHookIfPresent(home, dryRun) : NO_COPY
  };
}

function runHooksInstall(io: ProgramIO, options: HookCliOptions): void {
  const scope = resolveScope(options);
  const projectRoot = resolveProjectRoot(scope, options.project);
  const ide = resolveIdeForCommand(options, projectRoot);
  const skipProgress = options.progress === false;
  const ctx: InstallContext = { scope, projectRoot, ide, skipProgress };
  try {
    const dryRun = options.dryRun === true;
    const copies = hookScriptCopies(scope, dryRun);
    if (dryRun) {
      printInstallDryRun(io, options, ctx, copies);
      return;
    }
    printInstallApplied(io, options, ctx, copies);
  } catch (error: unknown) {
    const message = getErrorMessage(error);
    printResult(
      io,
      fail(
        'hooks.install',
        'HOOKS_INSTALL_FAILED',
        message,
        { scope, ide, applied: false, skipProgress },
        [message]
      ),
      options.json
    );
    process.exitCode = 1;
  }
}

export function registerHooksCommands(program: Command, io: ProgramIO): void {
  const hooks = program
    .command('hooks')
    .description(
      "Manage the Peaks-managed hook entries in the adapter's settings.json (default: .claude/settings.json for Claude, .trae/settings.json for Trae). The installed set is the adapter's own peaks-managed entries — for Claude Code: peaks gate enforce (Bash and MCP tool calls), peaks code-gate (Edit|Write|MultiEdit), peaks hooks post-edit (Edit|Write|MultiEdit after the edit), peaks outer-cache write, peaks session primer, peaks session reinject, peaks compact settle — plus the Layer-3 permissions.deny entries (worktree governance) and the adapter's statusLine entry; a project-scope install also writes a managed codegraph post-commit hook. The other adapters install their own single hook entry. The legacy progress-start hook (auto-spawn sub-agent progress terminal) is not installed (slice #014) — sub-agent progress is now surfaced via the dispatch + heartbeat flow (`peaks sub-agent dispatch` / `peaks sub-agent heartbeat`). The IDE is auto-detected from env / cwd; override with --ide <id>."
    );

  addJsonOption(
    hooks
      .command('install')
      .description(
        `Install the peaks-managed hook entries into the adapter's settings.json — for Claude Code: peaks gate enforce (Bash and MCP tool calls), peaks code-gate (Edit|Write|MultiEdit), peaks hooks post-edit (Edit|Write|MultiEdit after the edit), peaks outer-cache write, peaks session primer, peaks session reinject, peaks compact settle — plus the Layer-3 permissions.deny entries (worktree governance); the other adapters install their own single hook entry. The legacy progress-start entry is not installed (slice #014). The install also writes the adapter's statusLine entry (peaks statusline) when the adapter declares statusline support, and in project scope a managed codegraph post-commit hook so a local commit refreshes the index; an existing post-commit hook is preserved and the managed block is delimited. Idempotent: re-runs converge and only add what is missing. Project scope by default. --global additionally copies the two hook scripts (pre-tool-code-gate.sh and pre-tool-superpowers-bridge.sh) and writes the package-root pointer pre-tool-code-gate.package-root into the user-global ~/.claude/skills/peaks-code/hooks/ directory;\nthe project scope copies nothing there.`
      )
      .option(
        '--global',
        'install into the user-level ~/.claude/settings.json instead of the project'
      )
      .option('--project <path>', 'project root path (auto-detected from cwd when omitted)')
      .option('--ide <id>', resolveIdeOptionHelp())
      .option('--dry-run', 'show what would change without writing')
      .option(
        '--no-progress',
        'retained for backward compatibility and currently a no-op: the progress-start entry is no longer installed (slice #014), so the installed entry set is identical with or without this flag'
      )
  ).action((options: HookCliOptions) => runHooksInstall(io, options));

  registerHooksUninstallCommand(hooks, io);
  registerHooksStatusCommand(hooks, io);
  registerHooksPostEditCommand(hooks, io);
}
