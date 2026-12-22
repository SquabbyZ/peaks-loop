// tests/unit/services/design/playwright-browser-resolution.test.ts
//
// Playwright resolution and launch fallback edge cases: containment checks,
// package-version validation, npm exec cache roots, designlang sibling lookup
// and the bundled -> executablePath -> channel -> error chain.
//
// Dimensions: behavior, integration. Omitted: render — browser launch returns a
// handle or throws with no formatted UI; a11y — launch errors are formatted by
// caller adapters.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';

declareDimensions(
  'tests/unit/services/design/playwright-browser-resolution.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'browser launch returns a handle or throws, no formatted UI' },
    { dim: 'a11y', reason: 'launch errors are formatted by caller adapters' }
  ]
);

const MODULE_PATH = '../../../../src/services/design/layout/playwright-browser.js';
const CHROME_MODULE = '../../../../src/shared/chrome-bundles.js';

const roots: string[] = [];

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('node:module');
  vi.doUnmock(CHROME_MODULE);
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'peaks-pw-resolve-'));
  roots.push(dir);
  return dir;
}

function isolateHome(): string {
  const home = makeRoot();
  withEnv('HOME', home);
  withEnv('USERPROFILE', home);
  withEnv('LOCALAPPDATA', join(home, 'AppData', 'Local'));
  withEnv('APPDATA', join(home, 'AppData', 'Roaming'));
  return home;
}

function writePlaywright(pwDir: string, body: string, packageJson?: string | null): string {
  mkdirSync(pwDir, { recursive: true });
  if (packageJson !== null) {
    writeFileSync(
      join(pwDir, 'package.json'),
      packageJson ?? JSON.stringify({ name: 'playwright', version: '1.65.2', main: 'index.cjs' }),
      'utf8'
    );
  }
  const entry = join(pwDir, 'index.cjs');
  writeFileSync(entry, body, 'utf8');
  return entry;
}

const DEFAULT_BODY = 'module.exports = { chromium: { launch: async () => ({ ok: true }) } };';

type ResolveConfig = {
  readonly own?: (id: string) => string | null;
  readonly other?: (filename: string, id: string) => string | null;
};

function mockRequireResolvers(config: ResolveConfig = {}): void {
  vi.doMock('node:module', () => ({
    createRequire: (filename: string | URL) => {
      const real = createRequire(filename);
      const isOwn = typeof filename !== 'string' || filename.startsWith('file:');
      const wrapped = ((id: string) => real(id)) as NodeRequire;
      wrapped.resolve = ((id: string) => {
        if (isOwn) {
          const target = config.own?.(id) ?? null;
          if (target === null) throw new Error(`MODULE_NOT_FOUND: ${id}`);
          return target;
        }
        if (config.other !== undefined) {
          const target = config.other(String(filename), id);
          if (target === null) throw new Error(`MODULE_NOT_FOUND: ${id}`);
          return target;
        }
        return real.resolve(id);
      }) as unknown as NodeRequire['resolve'];
      return wrapped;
    }
  }));
}

function mockChromeExecutable(chromePath: string | null): void {
  vi.doMock(CHROME_MODULE, () => ({
    systemChromeExecutable: () => chromePath,
    macosChromeCandidates: () => [],
    BROWSER_REUSE_HINT: 'reuse'
  }));
}

async function importModule(): Promise<
  typeof import('../../../../src/services/design/layout/playwright-browser.js')
> {
  return import(MODULE_PATH);
}

describe('(integration) resolvePlaywright containment and cache paths', () => {
  it('when the own tree resolves playwright directly, should return that module', async () => {
    // given: the own resolver maps playwright to a fixture entry
    // when: resolvePlaywright runs without a project root
    // then: the fixture module is returned directly
    isolateHome();
    const fixture = makeRoot();
    const entry = writePlaywright(join(fixture, 'node_modules', 'playwright'), DEFAULT_BODY);
    mockRequireResolvers({ own: (id) => (id === 'playwright' ? entry : null) });
    const mod = await importModule();
    const loaded = mod.resolvePlaywright();
    expect(typeof loaded.chromium.launch).toBe('function');
  });

  it('when nothing is installed anywhere, should throw the not-installed error', async () => {
    // given: empty home and project root with no node_modules and absent own tree
    // when: resolvePlaywright runs
    // then: it walks the cache and project and throws the final error
    isolateHome();
    const project = makeRoot();
    mockRequireResolvers();
    const mod = await importModule();
    expect(() => mod.resolvePlaywright(project)).toThrow(/playwright is not installed/);
    expect(() => mod.resolvePlaywright('')).toThrow(/playwright is not installed/);
  });

  it('when a project fixture has no package.json in playwright, should reject it', async () => {
    // given: project node_modules/playwright/index.cjs with no package.json
    // when: resolvePlaywright runs
    // then: package version validation fails and resolution throws
    isolateHome();
    const project = makeRoot();
    writePlaywright(join(project, 'node_modules', 'playwright'), DEFAULT_BODY, null);
    mockRequireResolvers();
    const mod = await importModule();
    expect(() => mod.resolvePlaywright(project)).toThrow(/playwright is not installed/);
  });

  it('when playwright package.json has an invalid version, should reject it', async () => {
    // given: a resolvable playwright package whose version is not a non-empty string
    // when: resolvePlaywright runs
    // then: the invalid version is refused
    isolateHome();
    const project = makeRoot();
    writePlaywright(
      join(project, 'node_modules', 'playwright'),
      DEFAULT_BODY,
      JSON.stringify({ name: 'playwright', version: 123, main: 'index.cjs' })
    );
    mockRequireResolvers();
    const mod = await importModule();
    expect(() => mod.resolvePlaywright(project)).toThrow(/playwright is not installed/);
  });

  it('when controlled resolution points at a missing file, directory or wrong package, should reject each', async () => {
    // given: four project node_modules fixtures with controlled resolve targets
    // when: resolvePlaywright runs for each
    // then: missing realpath, non-file, wrong package dir and missing version are all rejected
    const cases: Array<{
      label: string;
      target: (project: string) => string;
      setup: (project: string) => void;
    }> = [
      {
        label: 'missing file',
        setup: (project) => mkdirSync(join(project, 'node_modules'), { recursive: true }),
        target: (project) => join(project, 'node_modules', 'playwright', 'missing.cjs')
      },
      {
        label: 'directory target',
        setup: (project) =>
          mkdirSync(join(project, 'node_modules', 'playwright'), { recursive: true }),
        target: (project) => join(project, 'node_modules', 'playwright')
      },
      {
        label: 'wrong package name',
        setup: (project) => {
          mkdirSync(join(project, 'node_modules', 'other'), { recursive: true });
          writeFileSync(
            join(project, 'node_modules', 'other', 'package.json'),
            JSON.stringify({ name: 'other', version: '1.0.0' }),
            'utf8'
          );
          writeFileSync(join(project, 'node_modules', 'other', 'index.cjs'), DEFAULT_BODY, 'utf8');
        },
        target: (project) => join(project, 'node_modules', 'other', 'index.cjs')
      },
      {
        label: 'missing package version file',
        setup: (project) =>
          writePlaywright(join(project, 'node_modules', 'playwright'), DEFAULT_BODY, null),
        target: (project) => join(project, 'node_modules', 'playwright', 'index.cjs')
      }
    ];
    for (const testCase of cases) {
      vi.resetModules();
      isolateHome();
      const project = makeRoot();
      testCase.setup(project);
      mockRequireResolvers({
        other: (_filename, id) => (id === 'playwright' ? testCase.target(project) : null)
      });
      const mod = await importModule();
      expect(() => mod.resolvePlaywright(project), testCase.label).toThrow(
        /playwright is not installed/
      );
      vi.doUnmock('node:module');
    }
  });

  it('when a cache entry has no playwright, should skip it and reject the cache', async () => {
    // given: an npm exec cache root whose only entry has an empty node_modules
    // when: resolvePlaywright runs
    // then: the entry is scanned and resolution falls through to the error
    const home = isolateHome();
    mkdirSync(join(home, '.npm', '_npx', 'empty-entry', 'node_modules'), { recursive: true });
    mockRequireResolvers();
    const mod = await importModule();
    expect(() => mod.resolvePlaywright(makeRoot())).toThrow(/playwright is not installed/);
  });

  it('when an npm exec cache entry holds playwright, should resolve it', async () => {
    // given: a valid playwright package inside the fake user cache
    // when: resolvePlaywright runs
    // then: the cached module is returned
    const home = isolateHome();
    writePlaywright(
      join(home, '.npm', '_npx', 'hash-pw', 'node_modules', 'playwright'),
      DEFAULT_BODY
    );
    mockRequireResolvers();
    const mod = await importModule();
    const loaded = mod.resolvePlaywright();
    expect(typeof loaded.chromium.launch).toBe('function');
  });

  it('when designlang resolves from its own package, should resolve sibling playwright', async () => {
    // given: the own resolver maps designlang/package.json but not playwright
    // when: resolvePlaywright runs without a project root
    // then: playwright is found next to the resolved designlang package
    isolateHome();
    const fixture = makeRoot();
    const pnpmNodeModules = join(fixture, 'node_modules', '.pnpm', 'designlang@1', 'node_modules');
    mkdirSync(join(pnpmNodeModules, 'designlang'), { recursive: true });
    const designlangPkg = join(pnpmNodeModules, 'designlang', 'package.json');
    writeFileSync(designlangPkg, JSON.stringify({ name: 'designlang', version: '13.4.1' }), 'utf8');
    writePlaywright(join(pnpmNodeModules, 'playwright'), DEFAULT_BODY);
    mockRequireResolvers({
      own: (id) => (id === 'designlang/package.json' ? designlangPkg : null)
    });
    const mod = await importModule();
    const loaded = mod.resolvePlaywright();
    expect(typeof loaded.chromium.launch).toBe('function');
  });

  it('when designlang has no sibling playwright and no project root, should fail', async () => {
    // given: a resolvable designlang package with no playwright beside it
    // when: resolvePlaywright runs with an undefined and an empty project root
    // then: both calls skip the project walk and throw
    isolateHome();
    const fixture = makeRoot();
    const designlangDir = join(fixture, 'node_modules', 'designlang');
    mkdirSync(designlangDir, { recursive: true });
    const designlangPkg = join(designlangDir, 'package.json');
    writeFileSync(designlangPkg, JSON.stringify({ name: 'designlang', version: '13.4.1' }), 'utf8');
    mockRequireResolvers({
      own: (id) => (id === 'designlang/package.json' ? designlangPkg : null)
    });
    const mod = await importModule();
    expect(() => mod.resolvePlaywright()).toThrow(/playwright is not installed/);
    expect(() => mod.resolvePlaywright('')).toThrow(/playwright is not installed/);
  });

  it('when a project holds designlang and sibling playwright, should resolve through the project walk', async () => {
    // given: project node_modules with designlang and playwright packages
    // when: resolvePlaywright runs with that project root and own tree absent
    // then: the project walk finds playwright through designlang
    isolateHome();
    const project = makeRoot();
    const dlDir = join(project, 'node_modules', 'designlang');
    mkdirSync(dlDir, { recursive: true });
    writeFileSync(
      join(dlDir, 'package.json'),
      JSON.stringify({ name: 'designlang', version: '13.4.1' }),
      'utf8'
    );
    writePlaywright(join(project, 'node_modules', 'playwright'), DEFAULT_BODY);
    mockRequireResolvers();
    const mod = await importModule();
    const loaded = mod.resolvePlaywright(project);
    expect(typeof loaded.chromium.launch).toBe('function');
  });
});

describe('(behavior) launchBrowser fallback chain branches', () => {
  it('when bundled Chromium launches, should return it without trying system Chrome', async () => {
    // given: a fixture whose launch succeeds with no options
    // when: launchBrowser runs
    // then: the bundled browser is returned and no fallback options are passed
    isolateHome();
    const project = makeRoot();
    const calls: unknown[] = [];
    (globalThis as Record<string, unknown>).__peaksPwLaunchCalls = calls;
    writePlaywright(
      join(project, 'node_modules', 'playwright'),
      [
        'module.exports = { chromium: { async launch(opts) {',
        '  globalThis.__peaksPwLaunchCalls.push(opts ?? null);',
        '  return { marker: "bundled" };',
        '} } };'
      ].join('\n')
    );
    mockRequireResolvers();
    const mod = await importModule();
    const browser = await mod.launchBrowser(project);
    expect((browser as unknown as { marker: string }).marker).toBe('bundled');
    expect(calls).toEqual([null]);
    delete (globalThis as Record<string, unknown>).__peaksPwLaunchCalls;
  });

  it('when executablePath Chrome fails but channel chrome succeeds, should return the channel browser', async () => {
    // given: bundled launch is missing and a Chrome path is configured, but only channel succeeds
    // when: launchBrowser runs
    // then: it tries executablePath, then channel chrome and returns the browser
    isolateHome();
    const project = makeRoot();
    const calls: unknown[] = [];
    (globalThis as Record<string, unknown>).__peaksPwLaunchCalls = calls;
    writePlaywright(
      join(project, 'node_modules', 'playwright'),
      [
        'module.exports = { chromium: { async launch(opts) {',
        '  globalThis.__peaksPwLaunchCalls.push(opts ?? null);',
        '  if (!opts) throw new Error("Executable doesn\'t exist");',
        '  if (opts.executablePath) throw new Error("chrome sandbox crash");',
        '  return { marker: "channel" };',
        '} } };'
      ].join('\n')
    );
    mockChromeExecutable('/usr/bin/google-chrome');
    mockRequireResolvers();
    const mod = await importModule();
    const browser = await mod.launchBrowser(project);
    expect((browser as unknown as { marker: string }).marker).toBe('channel');
    expect(calls).toEqual([
      null,
      { executablePath: '/usr/bin/google-chrome' },
      { channel: 'chrome' }
    ]);
    delete (globalThis as Record<string, unknown>).__peaksPwLaunchCalls;
  });

  it('when channel chrome fails with a non-missing error, should throw that error', async () => {
    // given: bundled throws a non-Error missing message and channel throws a non-Error refusal
    // when: launchBrowser runs with no system Chrome path
    // then: the channel error message surfaces as a real Error
    isolateHome();
    const project = makeRoot();
    writePlaywright(
      join(project, 'node_modules', 'playwright'),
      [
        'module.exports = { chromium: { async launch(opts) {',
        '  if (!opts) throw "download new browsers requested";',
        '  throw "permission denied by policy";',
        '} } };'
      ].join('\n')
    );
    mockChromeExecutable(null);
    mockRequireResolvers();
    const mod = await importModule();
    await expect(mod.launchBrowser(project)).rejects.toThrow('permission denied by policy');
  });

  it('when channel chrome reports missing too, should throw the bundled error', async () => {
    // given: bundled throws a non-Error missing message and channel throws enoent
    // when: launchBrowser runs with no system Chrome path
    // then: the original bundled message is surfaced as an Error
    isolateHome();
    const project = makeRoot();
    writePlaywright(
      join(project, 'node_modules', 'playwright'),
      [
        'module.exports = { chromium: { async launch(opts) {',
        '  if (!opts) throw "cannot find bundled chromium";',
        '  throw "ENOENT chrome binary";',
        '} } };'
      ].join('\n')
    );
    mockChromeExecutable(null);
    mockRequireResolvers();
    const mod = await importModule();
    await expect(mod.launchBrowser(project)).rejects.toThrow('cannot find bundled chromium');
  });

  it('when bundled launch fails with a non-missing error, should rethrow without fallback', async () => {
    // given: a fixture whose bundled launch throws a permission error
    // when: launchBrowser runs with a configured Chrome path
    // then: the bundled error surfaces and system Chrome is never probed
    isolateHome();
    const project = makeRoot();
    writePlaywright(
      join(project, 'node_modules', 'playwright'),
      'module.exports = { chromium: { async launch() { throw new Error("permission denied"); } } };'
    );
    const chromeSpy = vi.fn(() => '/usr/bin/google-chrome');
    vi.doMock(CHROME_MODULE, () => ({
      systemChromeExecutable: chromeSpy,
      macosChromeCandidates: () => [],
      BROWSER_REUSE_HINT: 'reuse'
    }));
    mockRequireResolvers();
    const mod = await importModule();
    await expect(mod.launchBrowser(project)).rejects.toThrow('permission denied');
    expect(chromeSpy).not.toHaveBeenCalled();
  });

  it('when both executablePath and channel Chrome fail, should throw the executablePath error', async () => {
    // given: bundled missing, executablePath crashing and channel not found
    // when: launchBrowser runs with a system Chrome path
    // then: the executablePath error wins over the channel error and bundled error
    isolateHome();
    const project = makeRoot();
    writePlaywright(
      join(project, 'node_modules', 'playwright'),
      [
        'module.exports = { chromium: { async launch(opts) {',
        '  if (!opts) throw new Error("Executable doesn\'t exist");',
        '  if (opts.executablePath) throw new Error("chrome sandbox zygote crash");',
        '  throw new Error("Chromium distribution \'chrome\' is not found");',
        '} } };'
      ].join('\n')
    );
    mockChromeExecutable('/usr/bin/google-chrome');
    mockRequireResolvers();
    const mod = await importModule();
    await expect(mod.launchBrowser(project)).rejects.toThrow('chrome sandbox zygote crash');
  });
});
