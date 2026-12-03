/**
 * Locate a directly executable `lark-cli` without ever going through a shell.
 *
 * The official npm package ships a Node shim plus a downloaded binary under the
 * package's `bin/` directory. On Windows the PATH entry is a `.cmd` wrapper,
 * which `execFile` cannot start directly, so this module prefers the real
 * `.exe` and reports a shim-only setup as a named refusal instead of falling
 * back to `cmd /c`.
 */
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';

export type LarkCliResolution =
  | {
      readonly ok: true;
      readonly executablePath: string;
      readonly source: 'env' | 'path' | 'npm-global';
    }
  | {
      readonly ok: false;
      readonly reason: 'not-installed' | 'not-executable';
      readonly shimPath?: string | undefined;
    };

type ResolveLarkCliDeps = {
  readonly env?: NodeJS.ProcessEnv | undefined;
  readonly platform?: string | undefined;
  readonly pathDirs?: readonly string[] | undefined;
  readonly isFile?: ((path: string) => boolean) | undefined;
  readonly isExecutable?: ((path: string) => boolean) | undefined;
};

/** Wrapper extensions that are not directly executable on any platform. */
const SHIM_EXTENSIONS = new Set(['.cmd', '.bat', '.ps1']);

/** The only extension Windows starts directly for this CLI. */
const WINDOWS_EXECUTABLE_EXTENSION = '.exe';

/** The upstream npm package's nested package directory. */
const NPM_PACKAGE_SEGMENTS = ['@larksuite', 'cli'] as const;

function defaultIsFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function defaultIsExecutable(path: string, windows: boolean): boolean {
  if (!existsSync(path)) return false;
  if (windows) return true;
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function splitPath(value: string, windows: boolean): string[] {
  const separator = windows ? ';' : ':';
  return value
    .split(separator)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter((entry) => entry.length > 0);
}

type CandidateDeps = {
  readonly windows: boolean;
  readonly isFile: (path: string) => boolean;
  readonly isExecutable: (path: string) => boolean;
};

function classifyCandidate(
  path: string,
  source: 'env' | 'path' | 'npm-global',
  deps: CandidateDeps
): LarkCliResolution {
  if (!deps.isFile(path)) return { ok: false, reason: 'not-installed' };
  const extension = extname(path).toLowerCase();
  if (SHIM_EXTENSIONS.has(extension)) {
    return { ok: false, reason: 'not-executable', shimPath: path };
  }
  if (deps.windows && extension !== WINDOWS_EXECUTABLE_EXTENSION) {
    return { ok: false, reason: 'not-executable', shimPath: path };
  }
  if (!deps.isExecutable(path)) {
    return { ok: false, reason: 'not-executable', shimPath: path };
  }
  return { ok: true, executablePath: path, source };
}

function nestedBinary(dir: string, segments: readonly string[], windows: boolean): string {
  const name = windows ? 'lark-cli.exe' : 'lark-cli';
  return join(dir, ...segments, 'bin', name);
}

function scanWindows(
  dirs: readonly string[],
  isFile: (path: string) => boolean,
  isExecutable: (path: string) => boolean
): LarkCliResolution {
  let shimPath: string | undefined;
  for (const dir of dirs) {
    const exe = join(dir, 'lark-cli.exe');
    if (isFile(exe) && isExecutable(exe)) {
      return { ok: true, executablePath: exe, source: 'path' };
    }
    const nested = nestedBinary(dir, ['node_modules', ...NPM_PACKAGE_SEGMENTS], true);
    if (isFile(nested) && isExecutable(nested)) {
      return { ok: true, executablePath: nested, source: 'npm-global' };
    }
    for (const shim of ['lark-cli.cmd', 'lark-cli.bat', 'lark-cli.ps1', 'lark-cli']) {
      const candidate = join(dir, shim);
      if (isFile(candidate) && shimPath === undefined) shimPath = candidate;
    }
  }
  if (shimPath !== undefined) return { ok: false, reason: 'not-executable', shimPath };
  return { ok: false, reason: 'not-installed' };
}

function scanPosix(
  dirs: readonly string[],
  isFile: (path: string) => boolean,
  isExecutable: (path: string) => boolean
): LarkCliResolution {
  let shimPath: string | undefined;
  for (const dir of dirs) {
    const bin = join(dir, 'lark-cli');
    if (isFile(bin) && isExecutable(bin)) {
      return { ok: true, executablePath: bin, source: 'path' };
    }
    if (isFile(bin) && shimPath === undefined) shimPath = bin;
    const nested = join(dir, '..', 'lib', ...NPM_PACKAGE_SEGMENTS, 'bin', 'lark-cli');
    if (isFile(nested) && isExecutable(nested)) {
      return { ok: true, executablePath: nested, source: 'npm-global' };
    }
  }
  if (shimPath !== undefined) return { ok: false, reason: 'not-executable', shimPath };
  return { ok: false, reason: 'not-installed' };
}

function envOverride(
  env: NodeJS.ProcessEnv,
  candidateDeps: CandidateDeps
): LarkCliResolution | undefined {
  const override = (env.PEAKS_LARK_CLI ?? '').trim();
  return override.length > 0 ? classifyCandidate(override, 'env', candidateDeps) : undefined;
}

/** Resolve the binary, or report why it cannot be run directly. */
export function resolveLarkCli(deps: ResolveLarkCliDeps = {}): LarkCliResolution {
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const windows = platform === 'win32';
  const candidateDeps: CandidateDeps = {
    windows,
    isFile: deps.isFile ?? defaultIsFile,
    isExecutable: deps.isExecutable ?? ((path: string) => defaultIsExecutable(path, windows))
  };

  const override = envOverride(env, candidateDeps);
  if (override !== undefined) return override;

  const pathValue = env.PATH ?? env.Path ?? '';
  const dirs = deps.pathDirs ?? splitPath(pathValue, windows);
  return windows
    ? scanWindows(dirs, candidateDeps.isFile, candidateDeps.isExecutable)
    : scanPosix(dirs, candidateDeps.isFile, candidateDeps.isExecutable);
}
