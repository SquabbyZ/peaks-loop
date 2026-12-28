/**
 * ocr-18-acquire-shell — resolves which shell runs the one-time OCR 1.x
 * acquisition, and builds its argv / shell line.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { probeShell } from '../../../shared/shell-probe.js';
import { OCR_18_PACKAGE } from './ocr-multilang-adapter.js';
import type { AcquireShell, ResolveAcquireShellOptions } from './ocr-18-acquire-types.js';

/**
 * Resolve the shell the acquisition runs through: Git Bash → PowerShell →
 * no shell. Never throws, and never returns a shell without a `note`.
 */
export async function resolveAcquireShell(
  options: ResolveAcquireShellOptions = {}
): Promise<AcquireShell> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const probeFile = options.probeFile ?? existsSync;

  const probe = await probeShell({
    platform,
    env,
    probeFile,
    ...(options.runner !== undefined ? { runner: options.runner } : {})
  });
  if (probe.available && probe.path !== null) {
    return { kind: 'bash', path: probe.path, note: `bash: ${probe.path} (${probe.reason})` };
  }

  const powershell = await findPowershell(platform, env, probeFile);
  if (powershell !== null) {
    return {
      kind: 'powershell',
      path: powershell,
      note: `PowerShell: ${powershell} — Git Bash is absent on this host (${probe.reason})`
    };
  }

  return {
    kind: 'direct',
    path: null,
    note: 'no shell: this host has neither Git Bash nor PowerShell, so npx is launched directly'
  };
}

/**
 * The Windows PowerShell that ships with the OS, or `null`.
 *
 * Its location is not searched for on PATH: `%SystemRoot%\System32\
 * WindowsPowerShell\v1.0\powershell.exe` is where Windows has put it since
 * Windows 7, and a PATH that cannot see it is a PATH problem the `direct`
 * branch below already survives.
 */
async function findPowershell(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  probeFile: (absPath: string) => boolean | Promise<boolean>
): Promise<string | null> {
  if (platform !== 'win32') {
    return null;
  }
  const root = env['SystemRoot'] ?? env['windir'] ?? 'C:\\Windows';
  const candidate = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return (await probeFile(candidate)) ? candidate : null;
}

/**
 * The exact argv of the one-time acquisition. Exported so a unit test can
 * assert the arguments WITHOUT spawning anything — an install is not a test's
 * side effect (same rule as `installCommandLine`).
 *
 * `--yes` is what makes this non-interactive: without it `npx` stops to ask
 * "Ok to proceed?" on a machine that has not cached the package, which is the
 * hang this verb exists to avoid.
 */
export function acquireCommandArgs(): readonly string[] {
  return ['--yes', '--package', OCR_18_PACKAGE, '--', 'ocr', 'version'];
}

/**
 * The same argv as ONE shell line, for the bash / PowerShell branches.
 *
 * Every token is double-quoted, and that is load-bearing rather than
 * cosmetic: a bare `@alibaba-group/…` is PowerShell's array syntax. Every
 * token here is a module constant built from `OCR_18_PACKAGE`, so quoting is
 * sufficient — no token carries a `"`, `\`, `$` or backtick that the two
 * shells would escape differently, and none is caller-supplied.
 */
export function acquireCommandLine(): string {
  return ['npx', ...acquireCommandArgs()].map((token) => `"${token}"`).join(' ');
}
