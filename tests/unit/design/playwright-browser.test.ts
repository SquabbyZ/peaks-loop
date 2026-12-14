// tests/unit/design/playwright-browser.test.ts
//
// Resolution and system-Chrome fallback for Playwright layout browser launch:
// checks project-local node_modules containment and falls back from missing
// bundled Chromium to executablePath (systemChromeExecutable) and channel chrome.
//
// Dimensions covered:
//   - behavior:    fallback chain (bundled -> executablePath -> channel -> error)
//   - integration: bounded projectRoot/node_modules containment walk

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/design/playwright-browser.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'browser launch returns a browser handle or throws, no formatted UI' },
    { dim: 'a11y', reason: 'launch errors are formatted by caller adapters' }
  ]
);

const roots: string[] = [];
const savedEnv = new Map<string, string | undefined>();
const ENV_KEYS = ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA'] as const;

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv.has(key)) {
      const value = savedEnv.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  savedEnv.clear();
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.resetModules();
});

function setEnv(key: (typeof ENV_KEYS)[number], value: string): void {
  if (!savedEnv.has(key)) savedEnv.set(key, process.env[key]);
  process.env[key] = value;
}

function makeRoot(): string {
  const created = mkdtempSync(join(tmpdir(), 'peaks-pw-browser-'));
  roots.push(created);
  return created;
}

function mockOwnTreeAbsent(): void {
  vi.doMock('node:module', () => ({
    createRequire: (filename: string | URL) => {
      const real = createRequire(filename);
      const isOwnUrl = typeof filename !== 'string' || filename.startsWith('file:');
      if (!isOwnUrl) return real;
      const wrapped = ((id: string) => real(id)) as NodeRequire;
      wrapped.resolve = ((id: string) => {
        throw new Error(`MODULE_NOT_FOUND: ${id}`);
      }) as unknown as NodeRequire['resolve'];
      return wrapped;
    }
  }));
}

function writeFakePlaywright(root: string, body: string): void {
  const pwDir = join(root, 'node_modules', 'playwright');
  mkdirSync(pwDir, { recursive: true });
  writeFileSync(
    join(pwDir, 'package.json'),
    JSON.stringify({ name: 'playwright', version: '1.65.2', main: 'index.cjs' }),
    'utf8'
  );
  writeFileSync(join(pwDir, 'index.cjs'), body, 'utf8');
}

describe('(behavior) launchBrowser reuses cached Chromium then falls back to system Chrome', () => {
  it('when bundled Chromium executable is missing, should launch system Chrome via executablePath', async () => {
    // given: bundled launch fails with missing executable and systemChromeExecutable returns a Chrome binary
    // when: launchBrowser runs
    // then: it retries with executablePath and returns that browser without downloading
    mockOwnTreeAbsent();
    vi.doMock('../../../src/shared/chrome-bundles.js', () => ({
      systemChromeExecutable: () => '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      macosChromeCandidates: () => [],
      BROWSER_REUSE_HINT: 'reuse'
    }));
    const mod = await import('../../../src/services/design/layout/playwright-browser.js');
    const root = makeRoot();
    const calls: unknown[] = [];
    (globalThis as { __pwLaunchCalls?: unknown[] }).__pwLaunchCalls = calls;
    writeFakePlaywright(
      root,
      [
        'module.exports = {',
        '  chromium: {',
        '    async launch(opts) {',
        '      globalThis.__pwLaunchCalls.push(opts || null);',
        '      if (!opts) throw new Error("Executable doesn\'t exist at /ms-playwright/chromium");',
        '      return { newPage: async () => ({}), close: async () => {} };',
        '    }',
        '  }',
        '};'
      ].join('\n')
    );

    const browser = await mod.launchBrowser(root);
    expect(browser).toBeDefined();
    expect(calls).toEqual([
      null,
      { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' }
    ]);
    delete (globalThis as { __pwLaunchCalls?: unknown[] }).__pwLaunchCalls;
  });

  it('when no executablePath Chrome exists, should fall back to channel chrome', async () => {
    // given: bundled launch fails with missing executable and systemChromeExecutable returns null
    // when: launchBrowser runs
    // then: it retries with { channel: "chrome" }
    mockOwnTreeAbsent();
    vi.doMock('../../../src/shared/chrome-bundles.js', () => ({
      systemChromeExecutable: () => null,
      macosChromeCandidates: () => [],
      BROWSER_REUSE_HINT: 'reuse'
    }));
    const mod = await import('../../../src/services/design/layout/playwright-browser.js');
    const root = makeRoot();
    const calls: unknown[] = [];
    (globalThis as { __pwChannelCalls?: unknown[] }).__pwChannelCalls = calls;
    writeFakePlaywright(
      root,
      [
        'module.exports = {',
        '  chromium: {',
        '    async launch(opts) {',
        '      globalThis.__pwChannelCalls.push(opts || null);',
        '      if (!opts || opts.channel !== "chrome") {',
        '        throw new Error("Executable doesn\'t exist");',
        '      }',
        '      return { newPage: async () => ({}), close: async () => {} };',
        '    }',
        '  }',
        '};'
      ].join('\n')
    );

    const browser = await mod.launchBrowser(root);
    expect(browser).toBeDefined();
    expect(calls).toEqual([null, { channel: 'chrome' }]);
    delete (globalThis as { __pwChannelCalls?: unknown[] }).__pwChannelCalls;
  });

  it('when both executablePath and channel chrome fail, should throw chromePathError rather than bundledError', async () => {
    // given: bundled Chromium is missing and system Chrome fails with a flag/sandbox error
    // when: launchBrowser runs
    // then: the real system Chrome launch error surfaces instead of being masked by bundledError
    mockOwnTreeAbsent();
    vi.doMock('../../../src/shared/chrome-bundles.js', () => ({
      systemChromeExecutable: () => '/usr/bin/google-chrome',
      macosChromeCandidates: () => [],
      BROWSER_REUSE_HINT: 'reuse'
    }));
    const mod = await import('../../../src/services/design/layout/playwright-browser.js');
    const root = makeRoot();
    writeFakePlaywright(
      root,
      [
        'module.exports = {',
        '  chromium: {',
        '    async launch(opts) {',
        '      if (!opts) throw new Error("Executable doesn\'t exist at /ms-playwright/chromium");',
        '      if (opts.executablePath) throw new Error("chrome sandbox zygote crash");',
        '      throw new Error("Chromium distribution \'chrome\' is not found");',
        '    }',
        '  }',
        '};'
      ].join('\n')
    );

    await expect(mod.launchBrowser(root)).rejects.toThrow('chrome sandbox zygote crash');
  });

  it('when bundled launch fails with a non-missing error, should rethrow immediately without Chrome fallback', async () => {
    // given: bundled launch throws a non-missing error
    // when: launchBrowser runs
    // then: it rethrows bundledError without trying system Chrome
    mockOwnTreeAbsent();
    const chromeSpy = vi.fn(() => '/usr/bin/google-chrome');
    vi.doMock('../../../src/shared/chrome-bundles.js', () => ({
      systemChromeExecutable: chromeSpy,
      macosChromeCandidates: () => [],
      BROWSER_REUSE_HINT: 'reuse'
    }));
    const mod = await import('../../../src/services/design/layout/playwright-browser.js');
    const root = makeRoot();
    writeFakePlaywright(
      root,
      'module.exports = { chromium: { async launch() { throw new Error("permission denied"); } } };'
    );

    await expect(mod.launchBrowser(root)).rejects.toThrow('permission denied');
    expect(chromeSpy).not.toHaveBeenCalled();
  });
});

describe('(integration) resolvePlaywright resolves projectRoot, designlang, and npx cache safely', () => {
  it('when projectRoot holds a playwright package, should resolve it via bounded walk', async () => {
    // given: own tree lacks playwright and a nested directory sits under projectRoot/node_modules/playwright
    // when: resolvePlaywright is called with the nested project path
    // then: the local playwright module is returned
    mockOwnTreeAbsent();
    const mod = await import('../../../src/services/design/layout/playwright-browser.js');
    const root = makeRoot();
    mkdirSync(join(root, 'apps', 'web'), { recursive: true });
    writeFakePlaywright(root, 'module.exports = { chromium: { launch: async () => ({}) } };');
    const loaded = mod.resolvePlaywright(join(root, 'apps', 'web'));
    expect(typeof loaded.chromium.launch).toBe('function');
  });

  it('when playwright is symlinked outside node_modules, should reject the containment escape', async () => {
    // given: a playwright directory outside projectRoot symlinked into projectRoot/node_modules/playwright
    // when: resolvePlaywright runs
    // then: containment rejects the escape and throws
    mockOwnTreeAbsent();
    const emptyHome = makeRoot();
    setEnv('HOME', emptyHome);
    setEnv('USERPROFILE', emptyHome);
    setEnv('LOCALAPPDATA', join(emptyHome, 'AppData', 'Local'));
    setEnv('APPDATA', join(emptyHome, 'AppData', 'Roaming'));
    const mod = await import('../../../src/services/design/layout/playwright-browser.js');
    const outside = makeRoot();
    const outsidePw = join(outside, 'escaped-pw');
    mkdirSync(outsidePw, { recursive: true });
    writeFileSync(
      join(outsidePw, 'package.json'),
      JSON.stringify({ name: 'playwright', version: '1.65.2', main: 'index.cjs' }),
      'utf8'
    );
    writeFileSync(join(outsidePw, 'index.cjs'), 'module.exports = { chromium: {} };', 'utf8');
    const project = makeRoot();
    mkdirSync(join(project, 'node_modules'), { recursive: true });
    symlinkSync(outsidePw, join(project, 'node_modules', 'playwright'), 'junction');
    expect(() => mod.resolvePlaywright(project)).toThrow(/playwright is not installed/);
  });

  it('when playwright lives in npmExecCacheRoots, should resolve it inside the cache anchor', async () => {
    // given: own tree and projectRoot lack playwright, while npmExecCacheRoots holds a cached copy
    // when: resolvePlaywright runs
    // then: the cached playwright module is resolved
    mockOwnTreeAbsent();
    const fakeHome = makeRoot();
    setEnv('HOME', fakeHome);
    setEnv('USERPROFILE', fakeHome);
    setEnv('LOCALAPPDATA', join(fakeHome, 'AppData', 'Local'));
    const cacheEntry = join(fakeHome, '.npm', '_npx', 'hash-pw');
    writeFakePlaywright(cacheEntry, 'module.exports = { chromium: { launch: async () => ({}) } };');
    const mod = await import('../../../src/services/design/layout/playwright-browser.js');
    const loaded = mod.resolvePlaywright(makeRoot());
    expect(typeof loaded.chromium.launch).toBe('function');
  });

  it('when projectRoot has pnpm-linked designlang with sibling playwright, should resolve contained playwright', async () => {
    // given: own tree and top-level project node_modules lack playwright, while pnpm store holds designlang + sibling playwright
    // when: resolvePlaywright runs with projectRoot
    // then: playwright resolves from the realpath sibling node_modules inside the pnpm anchor
    mockOwnTreeAbsent();
    const project = makeRoot();
    const pnpmDlNodeModules = join(
      project,
      'node_modules',
      '.pnpm',
      'designlang@13.4.1',
      'node_modules'
    );
    const dlDir = join(pnpmDlNodeModules, 'designlang');
    const pwDir = join(pnpmDlNodeModules, 'playwright');
    mkdirSync(dlDir, { recursive: true });
    mkdirSync(pwDir, { recursive: true });
    writeFileSync(
      join(dlDir, 'package.json'),
      JSON.stringify({ name: 'designlang', version: '13.4.1' }),
      'utf8'
    );
    writeFileSync(
      join(pwDir, 'package.json'),
      JSON.stringify({ name: 'playwright', version: '1.65.2', main: 'index.cjs' }),
      'utf8'
    );
    writeFileSync(
      join(pwDir, 'index.cjs'),
      'module.exports = { chromium: { launch: async () => ({}) } };',
      'utf8'
    );
    symlinkSync(dlDir, join(project, 'node_modules', 'designlang'), 'junction');
    const mod = await import('../../../src/services/design/layout/playwright-browser.js');
    const loaded = mod.resolvePlaywright(project);
    expect(typeof loaded.chromium.launch).toBe('function');
  });
});
