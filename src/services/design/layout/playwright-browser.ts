/**
 * Resolve Playwright and launch a reusable Chromium/Chrome browser without
 * downloading browser binaries.
 *
 * Resolution checks peaks's own module tree, `designlang`'s module tree,
 * `<projectRoot>/node_modules` (bounded upward walk, containment-verified), and
 * the per-user npm exec cache (`npmExecCacheRoots`, containment-verified).
 * Launch tries bundled Chromium first (reusing Playwright MCP's `ms-playwright`
 * cache when present) and falls back to installed system Chrome
 * (`executablePath: systemChromeExecutable()`, then `{ channel: 'chrome' }`).
 */
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';

import { systemChromeExecutable } from '../../../shared/chrome-bundles.js';
import { npmExecCacheRoots } from '../../../shared/npm-cache.js';
import { isInsidePath } from '../../../shared/path-utils.js';
import type { PlaywrightBrowser } from './playwright-types.js';

export type PlaywrightLaunchOptions = {
  readonly executablePath?: string;
  readonly channel?: string;
};

export type PlaywrightModule = {
  readonly chromium: {
    launch(options?: PlaywrightLaunchOptions): Promise<PlaywrightBrowser>;
  };
};

const PROJECT_WALK_DEPTH = 8;
const MISSING_EXECUTABLE_PATTERN =
  /executable doesn't exist|download new browsers|enoent|not found|cannot find/i;

function realpathOrNull(target: string): string | null {
  let resolved: string | null = null;
  try {
    resolved = realpathSync(target);
  } catch {
    resolved = null;
  }
  return resolved;
}

function readPackageVersion(packageDir: string): string | null {
  let version: string | null = null;
  try {
    const parsed = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as {
      version?: unknown;
    };
    version =
      typeof parsed.version === 'string' && parsed.version.length > 0 ? parsed.version : null;
  } catch {
    version = null;
  }
  return version;
}

function verifyContainedPlaywright(resolved: string, anchor: string): string | null {
  const real = realpathOrNull(resolved);
  if (real === null || !isInsidePath(real, anchor)) return null;
  let isRegularFile = false;
  try {
    isRegularFile = statSync(real).isFile();
  } catch {
    isRegularFile = false;
  }
  if (!isRegularFile) return null;
  const packageDir = dirname(real);
  if (basename(packageDir) !== 'playwright') return null;
  if (readPackageVersion(packageDir) === null) return null;
  return real;
}

function containmentAnchor(moduleRoot: string): string | null {
  const anchor = realpathOrNull(moduleRoot);
  if (anchor === null) return null;
  let highestNodeModules = basename(anchor) === 'node_modules' ? anchor : null;
  let current = anchor;
  for (let depth = 0; depth < PROJECT_WALK_DEPTH; depth += 1) {
    const parent = dirname(current);
    if (parent === current) break;
    if (basename(parent) === 'node_modules') highestNodeModules = parent;
    current = parent;
  }
  return highestNodeModules ?? anchor;
}

function tryResolveContained(moduleRoot: string): string | null {
  const anchor = containmentAnchor(moduleRoot);
  if (anchor === null) return null;
  let resolved: string | null = null;
  try {
    resolved = createRequire(join(moduleRoot, 'index.js')).resolve('playwright');
  } catch {
    resolved = null;
  }
  if (resolved === null) return null;
  return verifyContainedPlaywright(resolved, anchor);
}

function resolveFromProjectRoot(projectRoot: string): string | null {
  let current = resolve(projectRoot);
  for (let depth = 0; depth < PROJECT_WALK_DEPTH; depth += 1) {
    const matched = tryResolveContained(join(current, 'node_modules'));
    if (matched !== null) return matched;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

function resolveFromNpxCache(): string | null {
  for (const cacheRoot of npmExecCacheRoots()) {
    let entries: string[] = [];
    try {
      entries = readdirSync(cacheRoot);
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      const matched = tryResolveContained(join(cacheRoot, entry, 'node_modules'));
      if (matched !== null) return matched;
    }
  }
  return null;
}

function resolvePlaywrightFromDesignlangPkg(pkgJsonPath: string): string | null {
  const realPkg = realpathOrNull(pkgJsonPath);
  if (realPkg === null) return null;
  const realDesignlangDir = dirname(realPkg);
  return tryResolveContained(dirname(realDesignlangDir));
}

function resolveFromDesignlang(req: NodeRequire, projectRoot?: string): string | null {
  let ownPkg: string | null = null;
  try {
    ownPkg = req.resolve('designlang/package.json');
  } catch {
    ownPkg = null;
  }
  if (ownPkg !== null) {
    const matched = resolvePlaywrightFromDesignlangPkg(ownPkg);
    if (matched !== null) return matched;
  }
  if (projectRoot === undefined || projectRoot.length === 0) return null;
  let current = resolve(projectRoot);
  for (let depth = 0; depth < PROJECT_WALK_DEPTH; depth += 1) {
    const candidate = join(current, 'node_modules', 'designlang', 'package.json');
    const matched = resolvePlaywrightFromDesignlangPkg(candidate);
    if (matched !== null) return matched;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

/** Resolve Playwright from own tree, `designlang`, `<projectRoot>/node_modules`, or npm exec cache. */
export function resolvePlaywright(projectRoot?: string): PlaywrightModule {
  const req = createRequire(import.meta.url);
  let direct: string | null = null;
  try {
    direct = req.resolve('playwright');
  } catch {
    direct = null;
  }
  if (direct !== null) return req(direct) as PlaywrightModule;

  const fromDesignlang = resolveFromDesignlang(req, projectRoot);
  if (fromDesignlang !== null) return req(fromDesignlang) as PlaywrightModule;

  if (projectRoot !== undefined && projectRoot.length > 0) {
    const fromProject = resolveFromProjectRoot(projectRoot);
    if (fromProject !== null) return req(fromProject) as PlaywrightModule;
  }

  const fromCache = resolveFromNpxCache();
  if (fromCache !== null) return req(fromCache) as PlaywrightModule;

  throw new Error('playwright is not installed in peaks, the project, or the npm exec cache');
}

function isMissingExecutableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return MISSING_EXECUTABLE_PATTERN.test(message);
}

function toThrownError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

async function launchWithChromeFallback(
  pw: PlaywrightModule,
  bundledError: unknown
): Promise<PlaywrightBrowser> {
  const chromePath = systemChromeExecutable();
  let chromeLaunchError: Error | null = null;
  if (chromePath !== null) {
    try {
      return await pw.chromium.launch({ executablePath: chromePath });
    } catch (chromePathError) {
      chromeLaunchError = toThrownError(chromePathError);
    }
  }
  try {
    return await pw.chromium.launch({ channel: 'chrome' });
  } catch (channelError) {
    if (chromeLaunchError !== null) throw chromeLaunchError;
    if (!isMissingExecutableError(channelError)) throw toThrownError(channelError);
    throw toThrownError(bundledError);
  }
}

/**
 * Launch Chromium reusing Playwright's cache (`ms-playwright`, shared with
 * Playwright MCP) first, then falling back to system Chrome (`executablePath`,
 * then `{ channel: 'chrome' }`) before failing. Never downloads a browser.
 */
export async function launchBrowser(projectRoot?: string): Promise<PlaywrightBrowser> {
  const pw = resolvePlaywright(projectRoot);
  try {
    return await pw.chromium.launch();
  } catch (bundledError) {
    if (!isMissingExecutableError(bundledError)) throw bundledError;
    return launchWithChromeFallback(pw, bundledError);
  }
}
