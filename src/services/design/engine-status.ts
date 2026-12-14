/**
 * Render-engine availability for `peaks design check`.
 *
 * `designlang` is an optional add-on installed on demand, but the engine is only usable when its bin
 * entry resolves AND a browser exists. A missing binary or browser must produce
 * `blocked`, never a pass — so this module reports every failing reason as a
 * code instead of throwing. `detectBrowser` probes the filesystem only: it never
 * runs `designlang doctor` (which crashes on Node 24 teardown) and never
 * downloads a browser.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { systemChromeExecutable } from '../../shared/chrome-bundles.js';

export type EngineUnavailableCode =
  'DESIGN_ENGINE_UNAVAILABLE' | 'DESIGN_ENGINE_VERSION_UNSUPPORTED' | 'DESIGN_BROWSER_UNAVAILABLE';

/** Where designlang found a browser, if it found one at all. */
export type BrowserKind = 'bundled' | 'system-chrome' | null;

export type EngineAvailability = {
  available: boolean;
  version: string | null;
  entryPath: string | null;
  browserReady: boolean;
  browserKind: BrowserKind;
  codes: EngineUnavailableCode[];
};

export type EngineEvaluationInput = {
  entryPath: string | null;
  version: string | null;
  browserKind: BrowserKind;
  /**
   * Testing seam only: production never supplies this. The adapter constant
   * below is the authoritative gate; `engine.json`'s value is informational.
   */
  supportedMajor?: number;
};

/** Designlang major THIS adapter was written against; never taken from engine.json. */
export const ADAPTER_SUPPORTED_MAJOR = 13;

const PROJECT_WALK_DEPTH = 8;

function majorOf(version: string | null): number | null {
  if (version === null) return null;
  const major = Number.parseInt(version.split('.')[0] ?? '', 10);
  return Number.isNaN(major) ? null : major;
}

/** Pure: every failing condition becomes its own code, in plan order. */
export function evaluateEngine(input: EngineEvaluationInput): EngineAvailability {
  const supportedMajor = input.supportedMajor ?? ADAPTER_SUPPORTED_MAJOR;
  const codes: EngineUnavailableCode[] = [];
  if (input.entryPath === null) codes.push('DESIGN_ENGINE_UNAVAILABLE');
  if (majorOf(input.version) !== supportedMajor) {
    codes.push('DESIGN_ENGINE_VERSION_UNSUPPORTED');
  }
  if (input.browserKind === null) codes.push('DESIGN_BROWSER_UNAVAILABLE');
  return {
    available: codes.length === 0,
    version: input.version,
    entryPath: input.entryPath,
    browserReady: input.browserKind !== null,
    browserKind: input.browserKind,
    codes
  };
}

/** The platform's Playwright browser cache, in probe order. */
function playwrightCacheDirs(): string[] {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA;
    return localAppData === undefined ? [] : [join(localAppData, 'ms-playwright')];
  }
  if (process.platform === 'darwin') {
    return [join(homedir(), 'Library', 'Caches', 'ms-playwright')];
  }
  return [join(homedir(), '.cache', 'ms-playwright')];
}

function hasBundledChromium(): boolean {
  return playwrightCacheDirs().some((dir) => {
    try {
      return readdirSync(dir, { withFileTypes: true }).some(
        (entry) => entry.isDirectory() && entry.name.startsWith('chromium-')
      );
    } catch {
      return false;
    }
  });
}

function hasSystemChrome(): boolean {
  return systemChromeExecutable() !== null;
}

/**
 * Bundled Chromium under the Playwright cache wins, then a system Chrome at
 * `CHROME_PATH`, a known path, or on PATH. Filesystem probes only — no `designlang doctor`.
 */
export function detectBrowser(): BrowserKind {
  if (hasBundledChromium()) return 'bundled';
  if (hasSystemChrome()) return 'system-chrome';
  return null;
}

/** `bin` may be a bare string or a `{ name: path }` map. */
function binPathOf(bin: unknown): string | null {
  if (typeof bin === 'string') return bin;
  if (bin === null || typeof bin !== 'object') return null;
  const entries = bin as Record<string, unknown>;
  const named = entries.designlang;
  if (typeof named === 'string') return named;
  for (const value of Object.values(entries)) {
    if (typeof value === 'string') return value;
  }
  return null;
}

function resolveDesignlangPackageJson(projectRoot?: string): string | null {
  let ownResolved: string | null = null;
  try {
    const require = createRequire(import.meta.url);
    ownResolved = require.resolve('designlang/package.json');
  } catch {
    ownResolved = null;
  }
  if (ownResolved !== null) return ownResolved;
  if (projectRoot === undefined || projectRoot.length === 0) return null;
  let current = resolve(projectRoot);
  for (let depth = 0; depth < PROJECT_WALK_DEPTH; depth += 1) {
    const candidate = join(current, 'node_modules', 'designlang', 'package.json');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

function resolveEngineEntry(projectRoot?: string): {
  entryPath: string | null;
  version: string | null;
} {
  const packageJsonPath = resolveDesignlangPackageJson(projectRoot);
  if (packageJsonPath === null) return { entryPath: null, version: null };
  try {
    const pkg = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as {
      version?: unknown;
      bin?: unknown;
    };
    const version = typeof pkg.version === 'string' ? pkg.version : null;
    const bin = binPathOf(pkg.bin);
    if (bin === null) return { entryPath: null, version };
    const entryPath = resolve(dirname(packageJsonPath), bin);
    return { entryPath: existsSync(entryPath) ? entryPath : null, version };
  } catch {
    return { entryPath: null, version: null };
  }
}

/** Resolve the installed designlang and a browser; never throws. */
export function resolveEngine(
  options: { supportedMajor?: number; projectRoot?: string } = {}
): EngineAvailability {
  const { entryPath, version } = resolveEngineEntry(options.projectRoot);
  return evaluateEngine({
    entryPath,
    version,
    browserKind: detectBrowser(),
    ...(options.supportedMajor === undefined ? {} : { supportedMajor: options.supportedMajor })
  });
}
