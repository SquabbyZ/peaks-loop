/**
 * Availability and version probes for the quality toolchain.
 *
 * A probe returns a version or a named reason — never a silent null. The
 * package probe reads the installed package.json; the command probe spawns
 * with an argument array and a timeout, and the installed Chrome is found via
 * CHROME_PATH or the usual executable names.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

import { macosChromeCandidates } from '../../shared/chrome-bundles.js';
import type {
  QualityToolDefinition,
  ToolProbeDependencies,
  ToolProbeResult
} from './quality-tool-types.js';

const require = createRequire(import.meta.url);
const VERSION_PATTERN = /(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/;
const PROBE_TIMEOUT_MS = 5000;
const WINDOWS_CHROME_PATHS = [
  join('C:', 'Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  join('C:', 'Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe')
] as const;
const POSIX_CHROME_COMMANDS = [
  ['google-chrome', '--version'],
  ['chromium', '--version'],
  ['chromium-browser', '--version'],
  ['chrome', '--version']
] as const;

function failure(reason: string): ToolProbeResult {
  return { ok: false, reason };
}

function success(version: string): ToolProbeResult {
  return { ok: true, version };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type PackageRoot =
  { readonly ok: true; readonly dir: string } | { readonly ok: false; readonly reason: string };

const PACKAGE_WALK_DEPTH = 10;
const PROJECT_WALK_DEPTH = 8;

function readMatchingPackageDir(candidate: string, packageName: string): string | null {
  if (!existsSync(candidate)) return null;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(readFileSync(candidate, 'utf8'));
  } catch {
    parsed = null;
  }
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    (parsed as { name?: unknown }).name === packageName
  ) {
    return dirname(candidate);
  }
  return null;
}

function resolveFromProjectTree(packageName: string, projectRoot: string): string | null {
  const segments = packageName.split('/');
  let current = resolve(projectRoot);
  for (let depth = 0; depth < PROJECT_WALK_DEPTH; depth += 1) {
    const candidate = join(current, 'node_modules', ...segments, 'package.json');
    const matched = readMatchingPackageDir(candidate, packageName);
    if (matched !== null) return matched;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

function resolveFromOwnTree(packageName: string): PackageRoot {
  try {
    return { ok: true, dir: dirname(require.resolve(`${packageName}/package.json`)) };
  } catch (directError) {
    void directError;
  }
  try {
    let current = dirname(require.resolve(packageName));
    for (let depth = 0; depth < PACKAGE_WALK_DEPTH; depth += 1) {
      const matched = readMatchingPackageDir(join(current, 'package.json'), packageName);
      if (matched !== null) return { ok: true, dir: matched };
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    return { ok: false, reason: `cannot find the package root for ${packageName}` };
  } catch (error) {
    return { ok: false, reason: `cannot resolve ${packageName}: ${errorMessage(error)}` };
  }
}

/**
 * The installed package's root, even when its `exports` map hides
 * `package.json`. Checks peaks's own module tree first, then walks up from
 * `projectRoot` (`<projectRoot>/node_modules/...`, depth <= 8) when given.
 */
export function resolvePackageRoot(packageName: string, projectRoot?: string): PackageRoot {
  const own = resolveFromOwnTree(packageName);
  if (own.ok) return own;
  if (projectRoot !== undefined && projectRoot.length > 0) {
    const fromProject = resolveFromProjectTree(packageName, projectRoot);
    if (fromProject !== null) return { ok: true, dir: fromProject };
    return { ok: false, reason: `cannot find the package root for ${packageName}` };
  }
  return own;
}

export function probePackageVersion(packageName: string, projectRoot?: string): ToolProbeResult {
  const root = resolvePackageRoot(packageName, projectRoot);
  if (!root.ok) return failure(root.reason);
  const packageJsonPath = join(root.dir, 'package.json');
  try {
    const parsed: unknown = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
    const version =
      typeof parsed === 'object' && parsed !== null && 'version' in parsed
        ? (parsed as { version?: unknown }).version
        : undefined;
    if (typeof version === 'string' && version.length > 0) return success(version);
    return failure(`${packageName} declares no version`);
  } catch (error) {
    return failure(`cannot read ${packageName}/package.json: ${errorMessage(error)}`);
  }
}

export function probeCommandVersion(command: readonly string[]): ToolProbeResult {
  const [binary, ...args] = command;
  if (binary === undefined) return failure('empty command');
  const run = spawnSync(binary, args, {
    encoding: 'utf8',
    timeout: PROBE_TIMEOUT_MS,
    windowsHide: true
  });
  if (run.error !== undefined) return failure(`${binary} is not available: ${run.error.message}`);
  const text = `${run.stdout ?? ''} ${run.stderr ?? ''}`.trim();
  const version = VERSION_PATTERN.exec(text)?.[1];
  return version === undefined ? failure(`${binary} did not report a version`) : success(version);
}

function windowsChrome(): ToolProbeResult {
  for (const path of WINDOWS_CHROME_PATHS) {
    if (existsSync(path)) return probeCommandVersion([path, '--version']);
  }
  return failure('Chrome/Chromium not found; install Chrome or set CHROME_PATH');
}

function macosChrome(): ToolProbeResult {
  for (const path of macosChromeCandidates()) {
    if (!existsSync(path)) continue;
    const result = probeCommandVersion([path, '--version']);
    if (result.ok) return result;
  }
  return failure('Chrome/Chromium not found; install Chrome or set CHROME_PATH');
}

export function probeChromeVersion(
  currentPlatform: NodeJS.Platform = process.platform
): ToolProbeResult {
  const fromEnv = process.env['CHROME_PATH'];
  if (fromEnv !== undefined && fromEnv.length > 0 && existsSync(fromEnv)) {
    return probeCommandVersion([fromEnv, '--version']);
  }
  if (currentPlatform === 'win32') return windowsChrome();
  if (currentPlatform === 'darwin') {
    const fromApp = macosChrome();
    if (fromApp.ok) return fromApp;
  }
  for (const command of POSIX_CHROME_COMMANDS) {
    const result = probeCommandVersion(command);
    if (result.ok) return result;
  }
  return failure('Chrome/Chromium not found; install Chrome or set CHROME_PATH');
}

export function defaultToolProbeDependencies(projectRoot?: string): ToolProbeDependencies {
  return {
    packageVersion: (packageName) => probePackageVersion(packageName, projectRoot),
    commandVersion: probeCommandVersion,
    chromeVersion: probeChromeVersion,
    now: () => new Date().toISOString()
  };
}

/** The version a wrapper records: the package version, or the command version. */
export function resolveToolVersion(
  definition: QualityToolDefinition,
  dependencies: ToolProbeDependencies
): ToolProbeResult {
  if (definition.packageName !== undefined) {
    return dependencies.packageVersion(definition.packageName);
  }
  if (definition.command !== undefined) {
    return dependencies.commandVersion(definition.command);
  }
  return failure(`${definition.id} has no package or command to probe`);
}
