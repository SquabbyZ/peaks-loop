// src/services/exec/exec-windows-argv.ts
//
// Resolves argv[0] on Windows. CreateProcess (used by Go's os/exec and Node's
// spawn without a shell) cannot launch `.cmd`/`.bat` shims directly, so common
// package-manager commands such as `pnpm` are wrapped through `cmd.exe /d /s /c`.
// The resolved executable is also pinned to an absolute path so a per-task PATH
// override behaves the same in both runners. Because cmd.exe parses one opaque
// command string, the wrapper also carries the exact `windowsCmdLine` that both
// runners pass verbatim (Node via windowsVerbatimArguments, Go via CmdLine).

import { existsSync } from 'node:fs';
import { delimiter, extname, isAbsolute, join, resolve } from 'node:path';

const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';
const SHELL_EXTENSIONS = new Set(['.cmd', '.bat']);

type ResolvedExecutable = { readonly path: string; readonly viaShell: boolean };

export type NormalizedArgv = {
  readonly argv: readonly string[];
  readonly windowsCmdLine?: string;
};

function envLookup(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const wanted = key.toLowerCase();
  for (const [name, value] of Object.entries(env)) {
    if (name.toLowerCase() === wanted && value !== undefined) return value;
  }
  return undefined;
}

function mergedEnv(overrides?: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  if (overrides === undefined) return process.env;
  return { ...process.env, ...overrides };
}

function candidateFor(base: string, extensions: readonly string[]): string | null {
  if (extname(base).length > 0) return existsSync(base) ? base : null;
  for (const extension of extensions) {
    const path = `${base}${extension}`;
    if (existsSync(path)) return path;
  }
  return existsSync(base) ? base : null;
}

function searchPath(
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  extensions: readonly string[]
): string | null {
  if (command.includes('/') || command.includes('\\') || isAbsolute(command)) {
    return candidateFor(resolve(cwd, command), extensions);
  }
  const pathValue = envLookup(env, 'PATH') ?? '';
  const directories = pathValue.split(delimiter).filter((entry) => entry.length > 0);
  for (const directory of directories) {
    const found = candidateFor(join(directory, command), extensions);
    if (found !== null) return found;
  }
  return null;
}

function readExtensions(env: NodeJS.ProcessEnv): string[] {
  const raw = envLookup(env, 'PATHEXT') ?? DEFAULT_PATHEXT;
  return raw.split(';').filter((entry) => entry.length > 0);
}

function toExecutable(found: string): ResolvedExecutable {
  return { path: found, viaShell: SHELL_EXTENSIONS.has(extname(found).toLowerCase()) };
}

function quoteCmdArg(value: string): string {
  if (value.length > 0 && !/[\s"&|<>^()%!]/.test(value)) return value;
  return `"${value.replaceAll('"', '\\"')}"`;
}

function wrapWithCmd(path: string, args: readonly string[]): NormalizedArgv {
  const line = [path, ...args].map(quoteCmdArg).join(' ');
  const quotedLine = `"${line}"`;
  return {
    argv: ['cmd.exe', '/d', '/s', '/c', quotedLine],
    windowsCmdLine: `cmd.exe /d /s /c ${quotedLine}`
  };
}

/**
 * Normalize an argv array for the current platform. On POSIX the input is
 * returned unchanged; on Windows argv[0] is resolved and `.cmd`/`.bat` shims
 * are routed through `cmd.exe`.
 */
export function normalizeArgvDetailed(
  argv: readonly string[],
  cwd: string,
  envOverrides?: Readonly<Record<string, string>>,
  platform: NodeJS.Platform = process.platform
): NormalizedArgv {
  if (platform !== 'win32') return { argv: [...argv] };
  const command = argv[0];
  if (command === undefined) return { argv: [...argv] };
  const env = mergedEnv(envOverrides);
  const found = searchPath(command, cwd, env, readExtensions(env));
  if (found === null) return { argv: [...argv] };
  const executable = toExecutable(found);
  if (!executable.viaShell) return { argv: [executable.path, ...argv.slice(1)] };
  return wrapWithCmd(executable.path, argv.slice(1));
}

export function normalizeArgvForPlatform(
  argv: readonly string[],
  cwd: string,
  envOverrides?: Readonly<Record<string, string>>,
  platform: NodeJS.Platform = process.platform
): string[] {
  return [...normalizeArgvDetailed(argv, cwd, envOverrides, platform).argv];
}
