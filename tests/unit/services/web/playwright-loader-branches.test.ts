// tests/unit/services/web/playwright-loader-branches.test.ts
//
// Branch-level coverage for the Playwright resolution and load paths:
// own-module resolution under a mocked `node_modules` location, cache
// multi-entry scanning, malformed manifests, non-file stats, load shape
// detection (named export, default fallback, missing chromium), import
// failure, the success-path cache, and `playwrightVersion`.
//
// Dimensions covered:
//   - behavior:    admission/refusal decisions and both load shapes
//   - integration: real package trees, reads, and dynamic imports under tmp
//   - a11y:        user-visible error codes/messages (NOT_RESOLVABLE/SHAPE)
// Omitted:
//   - render: the loader returns a path or module object, it prints nothing

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/services/web/playwright-loader-branches.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'the loader returns an absolute path or module object and prints nothing'
    }
  ]
);

const PIN = '1.63.0';
const ENV_KEYS = [
  'HOME',
  'USERPROFILE',
  'LOCALAPPDATA',
  'APPDATA',
  'PATH',
  'npm_config_cache'
] as const;

const hooks = vi.hoisted(() => ({
  urlPath: null as string | null,
  statNotFile: null as string | null,
  statErrorSuffix: null as string | null
}));

vi.mock('node:url', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:url')>();
  return {
    ...actual,
    fileURLToPath: (url: string | URL): string => hooks.urlPath ?? actual.fileURLToPath(url)
  };
});

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const statSync = ((...args: unknown[]) => {
    const target = String(args[0]);
    if (hooks.statErrorSuffix !== null && target.endsWith(hooks.statErrorSuffix)) {
      throw new Error('stat failed');
    }
    if (hooks.statNotFile !== null && target.endsWith(hooks.statNotFile)) {
      return { isFile: (): boolean => false };
    }
    return (actual.statSync as (...a: unknown[]) => unknown)(...args);
  }) as unknown as typeof actual.statSync;
  return { ...actual, statSync };
});

let root = '';
const savedEnv = new Map<string, string | undefined>();

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-pw-loader-branches-'));
  for (const key of ENV_KEYS) savedEnv.set(key, process.env[key]);
  for (const key of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA'] as const) {
    process.env[key] = root;
  }
  delete process.env['npm_config_cache'];
  hooks.urlPath = null;
  hooks.statNotFile = null;
  hooks.statErrorSuffix = null;
  vi.resetModules();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const previous = savedEnv.get(key);
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
  savedEnv.clear();
  hooks.urlPath = null;
  hooks.statNotFile = null;
  hooks.statErrorSuffix = null;
  rmSync(root, { recursive: true, force: true });
});

async function loader(): Promise<
  typeof import('../../../../src/services/web/playwright-loader.js')
> {
  return import('../../../../src/services/web/playwright-loader.js');
}

const cacheRoots = (): string[] => [join(root, '.npm', '_npx'), join(root, 'npm-cache', '_npx')];

const entryModules = (cacheRoot: string, entry = 'deadbeef'): string =>
  join(cacheRoot, entry, 'node_modules');

type PlantOptions = {
  version?: string | number;
  coreVersion?: string | number;
  entrySource?: string;
  writeEntry?: boolean;
  main?: string;
  packageType?: 'module' | 'commonjs';
  manifestText?: string;
  omitManifest?: boolean;
  omitCoreManifest?: boolean;
};

/** Write a playwright + playwright-core package pair under `modulesRoot`. */
function plantPackage(modulesRoot: string, options: PlantOptions = {}): string {
  const playwrightDir = join(modulesRoot, 'playwright');
  const coreDir = join(modulesRoot, 'playwright-core');
  mkdirSync(playwrightDir, { recursive: true });
  mkdirSync(coreDir, { recursive: true });
  const entryPath = join(playwrightDir, 'index.js');
  if (options.writeEntry !== false) {
    writeFileSync(
      entryPath,
      options.entrySource ?? 'module.exports = { chromium: { marker: "cjs-default" } };\n'
    );
  }
  if (options.omitManifest !== true) {
    const manifest =
      options.manifestText ??
      JSON.stringify({
        name: 'playwright',
        version: options.version ?? PIN,
        ...(options.main === undefined ? {} : { main: options.main }),
        ...(options.packageType === undefined ? {} : { type: options.packageType })
      });
    writeFileSync(join(playwrightDir, 'package.json'), manifest);
  }
  if (options.omitCoreManifest !== true) {
    writeFileSync(
      join(coreDir, 'package.json'),
      JSON.stringify({
        name: 'playwright-core',
        version: options.coreVersion ?? options.version ?? PIN
      })
    );
  }
  return entryPath;
}

function plantInEveryCacheRoot(options: PlantOptions = {}, entry = 'deadbeef'): void {
  for (const cacheRoot of cacheRoots()) {
    plantPackage(entryModules(cacheRoot, entry), options);
  }
}

describe('Scenario: behavior — resolution branches', () => {
  it('when the loader runs from a node_modules path, should resolve its sibling and cache it', async () => {
    // given: the module path reports a file under a node_modules directory with a pinned package
    // when: the module is resolved twice, with the package removed between calls
    // then: the verified file is returned both times from the success cache
    hooks.urlPath = join(root, 'node_modules', 'peaks-copy', 'src', 'web', 'playwright-loader.ts');
    const planted = plantPackage(join(root, 'node_modules'));
    const expected = realpathSync(planted);
    const mod = await loader();
    const first = mod.resolvePlaywrightModule();
    rmSync(join(root, 'node_modules', 'playwright'), { recursive: true, force: true });
    const second = mod.resolvePlaywrightModule();
    expect(first).toBe(expected);
    expect(second).toBe(first);
  });

  it('when the own node_modules lacks playwright, should fall back to the exec cache', async () => {
    // given: an own node_modules root with no package and a valid cache entry
    // when: resolution runs
    // then: the cache copy is used rather than failing at the own-module tier
    hooks.urlPath = join(root, 'node_modules', 'peaks-copy', 'src', 'web', 'playwright-loader.ts');
    mkdirSync(join(root, 'node_modules'), { recursive: true });
    plantInEveryCacheRoot();
    const mod = await loader();
    const resolved = mod.resolvePlaywrightModule();
    expect(resolved.replace(/\\/g, '/')).toMatch(/deadbeef\/node_modules\/playwright\/index\.js$/);
  });

  it('when an invalid cache entry precedes a valid one, should skip to the valid entry', async () => {
    // given: two entries under every cache root, the first declaring the wrong pin
    // when: the cache is scanned
    // then: the invalid entry is rejected and the valid entry wins
    for (const cacheRoot of cacheRoots()) {
      plantPackage(entryModules(cacheRoot, 'aaaa1111'), { version: '0.0.1', coreVersion: '0.0.1' });
      plantPackage(entryModules(cacheRoot, 'bbbb2222'), { version: PIN });
    }
    const mod = await loader();
    const resolved = mod.resolvePlaywrightModule();
    expect(resolved.replace(/\\/g, '/')).toMatch(/bbbb2222\/node_modules\/playwright\/index\.js$/);
  });

  it('when the cache root is absent or holds an entry without node_modules, should reject', async () => {
    // given: cache roots with either no directory or a bare entry (no node_modules)
    // when: resolution scans the roots
    // then: absence and a missing node_modules directory are both skipped
    mkdirSync(join(cacheRoots()[0] as string, 'deadbeef'), { recursive: true });
    const mod = await loader();
    expect(() => mod.resolvePlaywrightModule()).toThrow(/PLAYWRIGHT_NOT_RESOLVABLE/);
  });

  it('when no cache directory exists at all, should reject without throwing a readdir error', async () => {
    // given: no cache directories under the relocated home
    // when: resolution tries to scan them
    // then: the absent roots degrade to empty lists and the final refusal surfaces
    const mod = await loader();
    expect(() => mod.resolvePlaywrightModule()).toThrow(/PLAYWRIGHT_NOT_RESOLVABLE/);
  });

  it('when the playwright manifest version is not a string, should reject it', async () => {
    // given: a package whose version field is a number rather than a string
    // when: the manifest is read by the admission test
    // then: the missing string version maps to null and the package is refused
    plantInEveryCacheRoot({ version: 123 });
    const mod = await loader();
    expect(() => mod.resolvePlaywrightModule()).toThrow(/PLAYWRIGHT_NOT_RESOLVABLE/);
  });

  it('when the manifest is missing, should still reject a resolved folder', async () => {
    // given: a folder with index.js but no package.json so the version cannot be read
    // when: the admission test reads the missing manifest
    // then: the read failure maps to null and the package is refused
    plantInEveryCacheRoot({ omitManifest: true });
    const mod = await loader();
    expect(() => mod.resolvePlaywrightModule()).toThrow(/PLAYWRIGHT_NOT_RESOLVABLE/);
  });

  it('when the manifest points the entry outside a playwright dir, should reject it', async () => {
    // given: a pinned manifest whose main resolves into a sibling directory
    // when: the resolved entry's directory name is checked
    // then: a pinned file outside a directory named playwright is refused
    for (const cacheRoot of cacheRoots()) {
      const modulesRoot = entryModules(cacheRoot);
      plantPackage(modulesRoot, { main: '../not-playwright/index.js' });
      const sibling = join(modulesRoot, 'not-playwright');
      mkdirSync(sibling, { recursive: true });
      writeFileSync(join(sibling, 'index.js'), 'module.exports = { chromium: {} };\n');
    }
    const mod = await loader();
    expect(() => mod.resolvePlaywrightModule()).toThrow(/PLAYWRIGHT_NOT_RESOLVABLE/);
  });

  it('when the resolved entry is not a regular file, should reject it', async () => {
    // given: pinned packages whose resolved entry stat reports a non-file
    // when: the admission test stats the resolved real path
    // then: the non-file result is rejected
    plantInEveryCacheRoot({ version: PIN });
    hooks.statNotFile = join('playwright', 'index.js');
    const mod = await loader();
    expect(() => mod.resolvePlaywrightModule()).toThrow(/PLAYWRIGHT_NOT_RESOLVABLE/);
  });

  it('when stat throws for the resolved entry, should reject it', async () => {
    // given: pinned packages whose resolved entry stat call throws
    // when: the admission test stats the resolved real path
    // then: the stat failure is swallowed as a refusal
    plantInEveryCacheRoot({ version: PIN });
    hooks.statErrorSuffix = join('playwright', 'index.js');
    const mod = await loader();
    expect(() => mod.resolvePlaywrightModule()).toThrow(/PLAYWRIGHT_NOT_RESOLVABLE/);
  });
});

describe('Scenario: behavior — loading and version branches', () => {
  it('when a pinned module exports a named chromium, should return that module', async () => {
    // given: an ESM package exporting chromium directly
    // when: the module is loaded
    // then: the named export shape is used and its chromium is exposed
    plantInEveryCacheRoot({
      packageType: 'module',
      entrySource: "export const chromium = { marker: 'esm' }; export const marker = 'named';\n"
    });
    const mod = await loader();
    const loaded = await mod.loadPlaywright();
    expect(loaded.chromium).toBeDefined();
    expect((loaded as unknown as { marker?: string }).marker).toBe('named');
  });

  it('when a pinned module exports only default, should return the default chromium', async () => {
    // given: a CommonJS package whose namespace exposes only a default object
    // when: the module is loaded
    // then: the loader falls back to loaded.default and still returns chromium
    plantInEveryCacheRoot({
      entrySource: 'module.exports = { chromium: { marker: "default-shape" } };\n'
    });
    const mod = await loader();
    const loaded = await mod.loadPlaywright();
    expect(loaded.chromium).toBeDefined();
    expect(loaded.chromium).toEqual({ marker: 'default-shape' });
  });

  it('when the default export has no chromium, should throw PLAYWRIGHT_SHAPE_UNEXPECTED', async () => {
    // given: a CommonJS module exporting an object without chromium
    // when: the module is loaded
    // then: the shape refusal names the resolved path and chromium requirement
    plantInEveryCacheRoot({ entrySource: 'module.exports = {};\n' });
    const mod = await loader();
    const failure = mod.loadPlaywright();
    await expect(failure).rejects.toThrow(
      /PLAYWRIGHT_SHAPE_UNEXPECTED: .* does not export a chromium module/
    );
  });

  it('when the module namespace has no default or chromium, should throw shape unexpected', async () => {
    // given: an ESM module with no exports at all
    // when: the module is loaded
    // then: the missing namespace default is refused by the shape check
    plantInEveryCacheRoot({ packageType: 'module', entrySource: 'export {};\n' });
    const mod = await loader();
    await expect(mod.loadPlaywright()).rejects.toThrow(/PLAYWRIGHT_SHAPE_UNEXPECTED/);
  });

  it('when the verified module fails to import, should wrap it as NOT_RESOLVABLE', async () => {
    // given: a pinned manifest whose index.js has a syntax error
    // when: the module is loaded
    // then: the import failure is wrapped with the pin and the original message
    plantInEveryCacheRoot({ packageType: 'module', entrySource: 'export const chromium = ;\n' });
    const mod = await loader();
    await expect(mod.loadPlaywright()).rejects.toThrow(
      /PLAYWRIGHT_NOT_RESOLVABLE: playwright@1\.63\.0 could not be loaded:/
    );
  });

  it('when the verified module throws a non-Error value, should still stringify it', async () => {
    // given: a pinned module whose top-level code throws a plain string
    // when: the module is loaded
    // then: the non-Error rejection is wrapped and its string value carried
    plantInEveryCacheRoot({ entrySource: 'throw "boom-string";\n' });
    const mod = await loader();
    await expect(mod.loadPlaywright()).rejects.toThrow(
      /PLAYWRIGHT_NOT_RESOLVABLE: playwright@1\.63\.0 could not be loaded: boom-string/
    );
  });

  it('when a pinned package is installed, should report its version and null when absent', async () => {
    // given: an installed pinned package in one module instance
    // when: the version is read from the installed tree
    // then: the pinned version is returned
    plantInEveryCacheRoot({ version: PIN });
    const installed = await loader();
    const version = await installed.playwrightVersion();
    expect(version).toBe(PIN);
    rmSync(root, { recursive: true, force: true });
    mkdirSync(root, { recursive: true });
    vi.resetModules();
    const absent = await loader();
    const missing = await absent.playwrightVersion();
    expect(missing).toBeNull();
  });
});
