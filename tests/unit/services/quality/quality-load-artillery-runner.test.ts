// tests/unit/services/quality/quality-load-artillery-runner.test.ts
//
// Branch coverage for artillery package resolution, requireArtilleryBin and
// the full defaultScenarioRunner subprocess path driven by a fake artillery
// bin, plus the normalized run shape and remediation guidance.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, parse as parsePath } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  ARTILLERY_REMEDIATION,
  ARTILLERY_VERSION,
  ArtilleryUnavailableError,
  defaultScenarioRunner,
  parseArtilleryReport,
  requireArtilleryBin,
  resolveArtilleryBin
} from '../../../../src/services/quality/quality-load-artillery.js';

declareDimensions('tests/unit/services/quality/quality-load-artillery-runner.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];
const savedEnv = new Map<string, string | undefined>();

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Windows open-handle race; the temp dir is reapable either way.
    }
  }
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedEnv.clear();
});

function tmpRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-artillery-runner-'));
  roots.push(root);
  return root;
}

function writeFile(root: string, rel: string, content: string): string {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

function setEnv(key: string, value: string | undefined): void {
  if (!savedEnv.has(key)) savedEnv.set(key, process.env[key]);
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

describe('integration — artillery package resolution and fake runner', () => {
  function makeFakePackage(root: string, packageJson: string | null, withBin = true): string {
    const pkgDir = join(root, 'node_modules', 'artillery');
    if (packageJson !== null) {
      writeFile(root, join('node_modules', 'artillery', 'package.json'), packageJson);
    } else {
      mkdirSync(pkgDir, { recursive: true });
    }
    if (withBin) writeFile(root, join('node_modules', 'artillery', 'bin', 'run'), '// bin\n');
    return join(pkgDir, 'bin', 'run');
  }

  it('when require.resolve finds the artillery package, should return the adjacent bin path', async () => {
    // given: a mocked node:module whose createRequire resolves artillery/package.json
    // when: the module is imported fresh and resolveArtilleryBin is called
    // then: the bin path adjacent to the resolved package.json is returned
    const pkgPath = join(tmpRoot(), 'node_modules', 'artillery', 'package.json');
    vi.resetModules();
    vi.doMock('node:module', () => ({
      createRequire: () => ({
        resolve: () => pkgPath
      })
    }));
    try {
      const { resolveArtilleryBin: resolveResolved } =
        await import('../../../../src/services/quality/quality-load-artillery.js');
      expect(resolveResolved()).toBe(join(dirname(pkgPath), 'bin', 'run'));
    } finally {
      vi.doUnmock('node:module');
      vi.resetModules();
    }
  });

  it('when projectRoot carries a valid artillery package, should resolve its bin', () => {
    // given: a project tree with artillery package.json and bin/run
    // when: resolveArtilleryBin is called with that project root
    // then: the package-local bin/run path is returned
    const root = tmpRoot();
    const bin = makeFakePackage(root, JSON.stringify({ name: 'artillery' }));
    expect(resolveArtilleryBin(root)).toBe(bin);
  });

  it('when the package.json is missing, should return null even if bin/run exists', () => {
    // given: an artillery directory with bin/run but no package.json
    // when: resolveArtilleryBin walks the tree
    // then: the missing manifest refuses the package
    const root = tmpRoot();
    makeFakePackage(root, null);
    expect(resolveArtilleryBin(root)).toBeNull();
  });

  it('when the package.json is invalid JSON, should return null', () => {
    // given: an artillery package.json with invalid JSON and a bin/run
    // when: resolveArtilleryBin verifies the package
    // then: the parse failure yields null
    const root = tmpRoot();
    makeFakePackage(root, '{ broken');
    expect(resolveArtilleryBin(root)).toBeNull();
  });

  it('when the package is named something other than artillery, should return null', () => {
    // given: a package.json whose name is not artillery
    // when: resolveArtilleryBin verifies the package
    // then: the name mismatch yields null
    const root = tmpRoot();
    makeFakePackage(root, JSON.stringify({ name: 'not-artillery' }));
    expect(resolveArtilleryBin(root)).toBeNull();
  });

  it('when the package lacks bin/run, should return null', () => {
    // given: a valid artillery package.json without a bin directory
    // when: resolveArtilleryBin verifies the package
    // then: the missing bin file yields null
    const root = tmpRoot();
    makeFakePackage(root, JSON.stringify({ name: 'artillery' }), false);
    expect(resolveArtilleryBin(root)).toBeNull();
  });

  it('when there is no projectRoot or it is empty, should return null', () => {
    // given: no artillery installed in the repository and an empty project root
    // when: resolveArtilleryBin is called with no root and with an empty string
    // then: both return null without walking the filesystem
    expect(resolveArtilleryBin()).toBeNull();
    expect(resolveArtilleryBin('')).toBeNull();
  });

  it('when the search reaches the filesystem root, should stop and return null', () => {
    // given: a filesystem root path where dirname(current) === current
    // when: resolveArtilleryBin walks upward from it
    // then: the walk terminates and returns null
    const rootDir = parsePath(tmpRoot()).root;
    expect(resolveArtilleryBin(rootDir)).toBeNull();
  });

  it('when requireArtilleryBin receives a non-null resolver, should return its value', () => {
    // given: a resolver that returns a bin path
    // when: requireArtilleryBin is called with it
    // then: the path is returned unchanged
    expect(requireArtilleryBin(() => '/fake/bin/run')).toBe('/fake/bin/run');
  });

  it('when requireArtilleryBin runs with the default resolver and none is installed, should throw the named error', () => {
    // given: no artillery installation reachable from this repository
    // when: requireArtilleryBin is called with its default resolver
    // then: the named unavailable error carries the remediation text
    let thrown: unknown;
    try {
      requireArtilleryBin();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ArtilleryUnavailableError);
    expect((thrown as Error).message).toBe(ARTILLERY_REMEDIATION);
  });

  function fakeArtilleryProject(binScript: string): { root: string; file: string } {
    const root = tmpRoot();
    writeFile(
      root,
      join('node_modules', 'artillery', 'package.json'),
      JSON.stringify({ name: 'artillery' })
    );
    writeFile(root, join('node_modules', 'artillery', 'bin', 'run'), binScript);
    const file = writeFile(
      root,
      join('load', 'scenario.yml'),
      'config:\ntarget: x\nscenarios: []\n'
    );
    return { root, file };
  }

  const OK_SCRIPT = [
    "const fs = require('node:fs');",
    'const args = process.argv.slice(2);',
    "const index = args.indexOf('--output');",
    'const report = {',
    '  aggregate: {',
    "    counters: { 'http.requests': 4, 'http.codes.200': 4 },",
    "    rates: { 'http.request_rate': 4 },",
    "    histograms: { 'http.response_time': { count: 4, p50: 1, p95: 2, p99: 3 } }",
    '  }',
    '};',
    'fs.writeFileSync(args[index + 1], JSON.stringify(report), "utf8");'
  ].join('\n');

  const FAIL_SCRIPT = ["process.stderr.write('fake artillery boom');", 'process.exit(2);'].join(
    '\n'
  );

  it('when the fake artillery exits zero, should parse the written report', async () => {
    // given: a fake artillery bin that writes a modern report and exits 0
    // when: defaultScenarioRunner runs with the base URL env set
    // then: the parsed ScenarioRun reflects the report
    const { file } = fakeArtilleryProject(OK_SCRIPT);
    setEnv('PEAKS_TEST_ARTILLERY_URL', 'http://127.0.0.1:9');
    const run = await defaultScenarioRunner({
      file,
      baseUrlEnv: 'PEAKS_TEST_ARTILLERY_URL'
    });
    expect(run).toEqual({ samples: 4, p50: 1, p95: 2, p99: 3, rps: 4, errorRate: 0 });
  });

  it('when the fake artillery exits non-zero, should throw with its status and stderr slice', async () => {
    // given: a fake artillery bin that writes stderr and exits 2
    // when: defaultScenarioRunner runs
    // then: it throws an error naming status 2 and the stderr text
    const { file } = fakeArtilleryProject(FAIL_SCRIPT);
    setEnv('PEAKS_TEST_ARTILLERY_URL', 'http://127.0.0.1:9');
    await expect(
      defaultScenarioRunner({ file, baseUrlEnv: 'PEAKS_TEST_ARTILLERY_URL' })
    ).rejects.toThrow('artillery exited 2: fake artillery boom');
  });

  it('when the base URL env is unset, should throw naming the missing variable', async () => {
    // given: a resolvable fake artillery and an unset env variable
    // when: defaultScenarioRunner runs
    // then: it refuses before spawning with a named variable error
    const { file } = fakeArtilleryProject(OK_SCRIPT);
    setEnv('PEAKS_TEST_ARTILLERY_MISSING', undefined);
    await expect(
      defaultScenarioRunner({ file, baseUrlEnv: 'PEAKS_TEST_ARTILLERY_MISSING' })
    ).rejects.toThrow('environment variable PEAKS_TEST_ARTILLERY_MISSING is not set');
  });

  it('when the base URL env is whitespace only, should throw naming the missing variable', async () => {
    // given: a resolvable fake artillery and a blank env variable
    // when: defaultScenarioRunner runs
    // then: the trimmed value is empty so the variable is treated as unset
    const { file } = fakeArtilleryProject(OK_SCRIPT);
    setEnv('PEAKS_TEST_ARTILLERY_BLANK', '   ');
    await expect(
      defaultScenarioRunner({ file, baseUrlEnv: 'PEAKS_TEST_ARTILLERY_BLANK' })
    ).rejects.toThrow('environment variable PEAKS_TEST_ARTILLERY_BLANK is not set');
  });
});

describe('render — normalized scenario run output', () => {
  it('when a modern report is parsed, should emit only the six ScenarioRun fields', () => {
    // given: a minimal modern report
    // when: parseArtilleryReport returns
    // then: the object has exactly the six numeric fields
    const parsed = parseArtilleryReport({
      aggregate: { counters: { 'http.requests': 1, 'http.codes.200': 1 } }
    });
    expect(Object.keys(parsed).sort()).toEqual([
      'errorRate',
      'p50',
      'p95',
      'p99',
      'rps',
      'samples'
    ]);
  });
});

describe('a11y — unavailable artillery guidance text', () => {
  it('when artillery is unavailable, should point at the pinned version and the browser-free install flag', () => {
    // given: the exported remediation string
    // when: its content is inspected
    // then: it names the pinned version and the Playwright skip flag
    expect(ARTILLERY_REMEDIATION).toContain(`artillery@${ARTILLERY_VERSION}`);
    expect(ARTILLERY_REMEDIATION).toContain('PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1');
  });
});
