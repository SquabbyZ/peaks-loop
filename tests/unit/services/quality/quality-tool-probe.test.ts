// tests/unit/services/quality/quality-tool-probe.test.ts
//
// Availability probes with mocked fs / child_process / module resolution:
// package root resolution (own tree, project tree walk, malformed package.json
// and resolution failures), version probes, Chrome lookup on win32 / darwin /
// POSIX, the default dependency bundle and version resolution precedence.
//
// Dimensions: behavior (probe outcomes), render (result shapes),
// integration (fs, child_process and module-loader seams), a11y (reason text).
// All four dimensions are covered.

import { join, resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';

type SpawnOutcome = {
  readonly status: number | null;
  readonly stdout?: string | null | undefined;
  readonly stderr?: string | null | undefined;
  readonly error?: { readonly message: string } | null | undefined;
};

const sandbox = vi.hoisted(() => ({
  existing: new Set<string>(),
  contents: new Map<string, string | Error>(),
  home: '/Users/tester',
  resolveHandler: (_id: string): string => {
    throw new Error('MODULE_NOT_FOUND');
  },
  spawnHandler: (_binary: string, _args: readonly string[]): SpawnOutcome => ({
    status: 0,
    stdout: '',
    stderr: '',
    error: undefined
  })
}));

vi.mock('node:fs', () => ({
  existsSync: (path: string) => sandbox.existing.has(path) || sandbox.contents.has(path),
  readFileSync: (path: string) => {
    const entry = sandbox.contents.get(path);
    if (entry === undefined) throw new Error(`ENOENT: ${path}`);
    if (entry instanceof Error) throw entry;
    return entry;
  }
}));

vi.mock('node:child_process', () => ({
  spawnSync: (binary: string, args: readonly string[]) => sandbox.spawnHandler(binary, args)
}));

vi.mock('node:os', () => ({ homedir: () => sandbox.home }));

vi.mock('node:module', () => ({
  createRequire: () => ({
    resolve: (id: string) => sandbox.resolveHandler(id)
  })
}));

import {
  defaultToolProbeDependencies,
  probeChromeVersion,
  probeCommandVersion,
  probePackageVersion,
  resolvePackageRoot,
  resolveToolVersion
} from '../../../../src/services/quality/quality-tool-probe.js';
import type {
  QualityToolDefinition,
  ToolProbeDependencies
} from '../../../../src/services/quality/quality-tool-types.js';

declareDimensions('tests/unit/services/quality/quality-tool-probe.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const HOME = '/Users/tester';
const SYSTEM_CHROME = join(
  '/Applications',
  'Google Chrome.app',
  'Contents',
  'MacOS',
  'Google Chrome'
);
const SYSTEM_CHROMIUM = join('/Applications', 'Chromium.app', 'Contents', 'MacOS', 'Chromium');
const WIN_CHROME = join('C:', 'Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe');

function versionSpawn(version: string): SpawnOutcome {
  return { status: 0, stdout: `tool ${version}`, stderr: '', error: undefined };
}

beforeEach(() => {
  sandbox.existing.clear();
  sandbox.contents.clear();
  sandbox.home = HOME;
  sandbox.resolveHandler = (id) => {
    throw new Error(`MODULE_NOT_FOUND ${id}`);
  };
  sandbox.spawnHandler = () => ({ status: 0, stdout: '', stderr: '', error: undefined });
  delete process.env['CHROME_PATH'];
});

afterEach(() => {
  delete process.env['CHROME_PATH'];
});

describe('(behavior) package roots resolve through the own tree or project tree', () => {
  it('when the package.json is directly resolvable, should return its directory', () => {
    // given: require.resolve answers package.json for the package
    // when: resolvePackageRoot runs
    // then: the directory is returned without touching projectRoot
    const dir = join('/own', 'direct', 'pkg');
    sandbox.resolveHandler = (id) => {
      if (id === 'pkg/package.json') return join(dir, 'package.json');
      throw new Error('unexpected');
    };
    expect(resolvePackageRoot('pkg')).toEqual({ ok: true, dir });
  });

  it('when the direct path is hidden, should walk upward to find the matching package.json', () => {
    // given: package.json at the package root matches while a nested one names another package
    // when: resolvePackageRoot walks the own module tree
    // then: the matching directory wins
    const rootDir = join('/own', 'node_modules', 'walk-pkg');
    sandbox.resolveHandler = (id) => {
      if (id === 'walk-pkg') return join(rootDir, 'lib', 'index.js');
      throw new Error('MODULE_NOT_FOUND');
    };
    sandbox.contents.set(join(rootDir, 'lib', 'package.json'), JSON.stringify({ name: 'other' }));
    sandbox.contents.set(
      join(rootDir, 'package.json'),
      JSON.stringify({ name: 'walk-pkg', version: '2.3.4' })
    );
    expect(resolvePackageRoot('walk-pkg')).toEqual({ ok: true, dir: rootDir });
    expect(probePackageVersion('walk-pkg')).toEqual({ ok: true, version: '2.3.4' });
  });

  it('when require.resolve keeps failing, should report the resolution error for error and non-error throws', () => {
    // given: a resolver that throws an Error, then a raw string
    // when: resolvePackageRoot runs for each
    // then: the reason embeds the error message or stringified value
    sandbox.resolveHandler = () => {
      throw new Error('boom');
    };
    expect(resolvePackageRoot('missing-pkg')).toEqual({
      ok: false,
      reason: 'cannot resolve missing-pkg: boom'
    });
    sandbox.resolveHandler = () => {
      throw 'raw failure';
    };
    expect(resolvePackageRoot('missing-pkg')).toEqual({
      ok: false,
      reason: 'cannot resolve missing-pkg: raw failure'
    });
  });

  it('when resolution succeeds but no package.json names the package, should fail with the root reason', () => {
    // given: a resolvable main file with no matching package.json in any ancestor
    // when: resolvePackageRoot walks to the filesystem root
    // then: it reports cannot find the package root; projectRoot empty or absent keeps the own failure
    sandbox.resolveHandler = (id) => {
      if (id === 'nowhere') return join('/own', 'nowhere', 'index.js');
      throw new Error('MODULE_NOT_FOUND');
    };
    expect(resolvePackageRoot('nowhere')).toEqual({
      ok: false,
      reason: 'cannot find the package root for nowhere'
    });
    expect(resolvePackageRoot('nowhere', '')).toEqual({
      ok: false,
      reason: 'cannot find the package root for nowhere'
    });
  });

  it('when the package lives in the project tree, should find it walking upward and version it', () => {
    // given: @acme/tool installed at project node_modules while own resolution fails
    // when: resolvePackageRoot and probePackageVersion run with a nested projectRoot
    // then: the project package directory and version are returned
    const project = resolve('/project', 'root');
    const pkgDir = join(project, 'node_modules', '@acme', 'tool');
    sandbox.contents.set(
      join(pkgDir, 'package.json'),
      JSON.stringify({ name: '@acme/tool', version: '1.2.3' })
    );
    expect(resolvePackageRoot('@acme/tool', join(project, 'nested', 'app'))).toEqual({
      ok: true,
      dir: pkgDir
    });
    expect(probePackageVersion('@acme/tool', join(project, 'nested', 'app'))).toEqual({
      ok: true,
      version: '1.2.3'
    });
  });

  it('when project tree package.json files are malformed or mismatched, should reject each and fail', () => {
    // given: invalid JSON, null, primitive and wrong-name package.json bodies
    // when: resolvePackageRoot checks the project tree
    // then: every candidate is rejected and the named failure is returned
    const project = resolve('/project', 'bad');
    const candidate = join(project, 'node_modules', 'pkg', 'package.json');
    for (const body of ['{ not json', 'null', '42', '"text"', '[]', '{"name":"other"}']) {
      sandbox.contents.clear();
      sandbox.contents.set(candidate, body);
      expect(resolvePackageRoot('pkg', project)).toEqual({
        ok: false,
        reason: 'cannot find the package root for pkg'
      });
    }
  });

  it('when project tree is absent for a package, should name cannot find even if own also failed', () => {
    // given: a package not installed in the project or own tree
    // when: resolvePackageRoot receives a non-empty projectRoot
    // then: the reason is the cannot-find message rather than the raw own error
    expect(resolvePackageRoot('ghost', join('/project', 'empty'))).toEqual({
      ok: false,
      reason: 'cannot find the package root for ghost'
    });
  });
});

describe('(behavior) probePackageVersion validates the declared version', () => {
  it('when package.json lacks a usable version, should fail with declares no version', () => {
    // given: package.json bodies with missing, empty, non-string and null versions
    // when: probePackageVersion reads each
    // then: each is refused with the named reason
    const dir = join('/own', 'ver-pkg');
    const jsonPath = join(dir, 'package.json');
    sandbox.resolveHandler = (id) => {
      if (id === 'ver-pkg/package.json') return jsonPath;
      throw new Error('unexpected');
    };
    for (const body of ['{}', '{"version":""}', '{"version":42}', 'null', '[]']) {
      sandbox.contents.set(jsonPath, body);
      expect(probePackageVersion('ver-pkg')).toEqual({
        ok: false,
        reason: 'ver-pkg declares no version'
      });
    }
  });

  it('when package.json cannot be parsed or read, should fail naming package.json', () => {
    // given: malformed JSON and a read error for the resolved package.json
    // when: probePackageVersion reads each
    // then: each failure starts with the cannot-read prefix
    const dir = join('/own', 'badread-pkg');
    const jsonPath = join(dir, 'package.json');
    sandbox.resolveHandler = (id) => {
      if (id === 'badread-pkg/package.json') return jsonPath;
      throw new Error('unexpected');
    };
    sandbox.contents.set(jsonPath, '{ broken');
    const parseResult = probePackageVersion('badread-pkg');
    expect(parseResult.ok).toBe(false);
    expect(parseResult.ok ? '' : parseResult.reason).toMatch(
      /^cannot read badread-pkg\/package\.json: /
    );
    sandbox.contents.set(jsonPath, new Error('EACCES'));
    expect(probePackageVersion('badread-pkg')).toEqual({
      ok: false,
      reason: 'cannot read badread-pkg/package.json: EACCES'
    });
  });

  it('when the package root cannot be resolved, should return that failure unchanged', () => {
    // given: an unresolvable package name
    // when: probePackageVersion runs
    // then: the root failure reason is returned
    expect(probePackageVersion('nope-pkg')).toEqual({
      ok: false,
      reason: 'cannot resolve nope-pkg: MODULE_NOT_FOUND nope-pkg'
    });
  });
});

describe('(behavior) probeCommandVersion parses output and names failures', () => {
  it('when the command is empty, should fail without spawning', () => {
    // given: an empty argv and a counting spawn
    // when: probeCommandVersion runs
    // then: it reports empty command and spawns nothing
    let calls = 0;
    sandbox.spawnHandler = () => {
      calls += 1;
      return versionSpawn('9.9.9');
    };
    expect(probeCommandVersion([])).toEqual({ ok: false, reason: 'empty command' });
    expect(calls).toBe(0);
  });

  it('when spawning fails, should name the binary and error message', () => {
    // given: spawnSync returns an ENOENT error
    // when: probeCommandVersion runs
    // then: the failure names the binary and spawn error
    sandbox.spawnHandler = () => ({ status: null, error: new Error('spawn ENOENT') });
    expect(probeCommandVersion(['missing-bin', '--version'])).toEqual({
      ok: false,
      reason: 'missing-bin is not available: spawn ENOENT'
    });
  });

  it('when stdout or stderr carries a version, should parse the first version token', () => {
    // given: version output on stdout and on stderr with a null other stream
    // when: probeCommandVersion runs each
    // then: both versions are returned, including a prerelease suffix
    sandbox.spawnHandler = () => ({ status: 0, stdout: 'tool 1.2.3', stderr: undefined });
    expect(probeCommandVersion(['a'])).toEqual({ ok: true, version: '1.2.3' });
    sandbox.spawnHandler = () => ({ status: 0, stdout: null, stderr: 'tool 2.3.4-beta.1' });
    expect(probeCommandVersion(['b'])).toEqual({ ok: true, version: '2.3.4-beta.1' });
  });

  it('when output has no version, should name the binary that did not report one', () => {
    // given: empty/null output and output without a version
    // when: probeCommandVersion runs each
    // then: both fail with the did-not-report reason
    sandbox.spawnHandler = () => ({ status: 0, stdout: null, stderr: null });
    expect(probeCommandVersion(['quiet'])).toEqual({
      ok: false,
      reason: 'quiet did not report a version'
    });
    sandbox.spawnHandler = () => ({ status: 1, stdout: 'not a version', stderr: '' });
    expect(probeCommandVersion(['odd'])).toEqual({
      ok: false,
      reason: 'odd did not report a version'
    });
  });
});

describe('(integration) Chrome is found through CHROME_PATH, platform bundles and PATH', () => {
  it('when CHROME_PATH points to an existing file, should use it without falling back', () => {
    // given: CHROME_PATH existing and a darwin system bundle also present
    // when: probeChromeVersion runs on darwin
    // then: only CHROME_PATH is executed and its version is returned
    withEnv('CHROME_PATH', '/opt/chrome');
    sandbox.existing.add('/opt/chrome');
    sandbox.existing.add(SYSTEM_CHROME);
    const calls: string[] = [];
    sandbox.spawnHandler = (binary) => {
      calls.push(binary);
      return versionSpawn('119.0.0');
    };
    expect(probeChromeVersion('darwin')).toEqual({ ok: true, version: '119.0.0' });
    expect(calls).toEqual(['/opt/chrome']);
  });

  it('when CHROME_PATH is empty or missing on disk, should fall through to platform lookup', () => {
    // given: an empty CHROME_PATH and then a non-existent one on linux
    // when: probeChromeVersion runs each
    // then: both fall through to google-chrome on PATH
    withEnv('CHROME_PATH', '');
    const callsA: string[] = [];
    sandbox.spawnHandler = (binary) => {
      callsA.push(binary);
      return versionSpawn('120.0.0');
    };
    expect(probeChromeVersion('linux')).toEqual({ ok: true, version: '120.0.0' });
    expect(callsA).toEqual(['google-chrome']);
    withEnv('CHROME_PATH', '/missing/chrome');
    expect(probeChromeVersion('linux')).toEqual({ ok: true, version: '120.0.0' });
  });

  it('when on win32, should check the Windows install paths and fail when none exist', () => {
    // given: the first Windows Chrome path present and an empty machine
    // when: probeChromeVersion runs on win32
    // then: the present path is executed and the empty machine returns the named failure
    const calls: string[] = [];
    sandbox.existing.add(WIN_CHROME);
    sandbox.spawnHandler = (binary) => {
      calls.push(binary);
      return versionSpawn('121.0.0');
    };
    expect(probeChromeVersion('win32')).toEqual({ ok: true, version: '121.0.0' });
    expect(calls).toEqual([WIN_CHROME]);
    sandbox.existing.clear();
    sandbox.spawnHandler = () => ({ status: null, error: new Error('never called') });
    expect(probeChromeVersion('win32')).toEqual({
      ok: false,
      reason: 'Chrome/Chromium not found; install Chrome or set CHROME_PATH'
    });
  });

  it('when on darwin, should try each app bundle and fall back to PATH when all fail', () => {
    // given: a failing system Chrome bundle and a working Chromium bundle, then a PATH fallback
    // when: probeChromeVersion runs on darwin
    // then: it skips the failing bundle and accepts the next success
    sandbox.existing.add(SYSTEM_CHROME);
    sandbox.existing.add(SYSTEM_CHROMIUM);
    sandbox.spawnHandler = (binary) => {
      if (binary === SYSTEM_CHROME) return { status: 0, stdout: 'broken', stderr: '' };
      return versionSpawn('122.0.0');
    };
    expect(probeChromeVersion('darwin')).toEqual({ ok: true, version: '122.0.0' });
    sandbox.existing.clear();
    const calls: string[] = [];
    sandbox.spawnHandler = (binary) => {
      calls.push(binary);
      if (binary === 'chromium') return versionSpawn('123.0.0');
      return { status: null, error: new Error('missing') };
    };
    expect(probeChromeVersion('darwin')).toEqual({ ok: true, version: '123.0.0' });
    expect(calls).toEqual(['google-chrome', 'chromium']);
  });

  it('when every Chrome candidate fails, should return the named not-found failure', () => {
    // given: no bundles and every PATH command failing
    // when: probeChromeVersion runs on linux
    // then: it returns the Chrome/CHROME_PATH failure rather than a false success
    sandbox.spawnHandler = () => ({ status: null, error: new Error('missing') });
    const result = probeChromeVersion('linux');
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.reason).toContain('Chrome/Chromium not found');
    expect(result.ok ? '' : result.reason).toContain('CHROME_PATH');
  });
});

describe('(behavior) default dependencies and version resolution', () => {
  it('when the default dependencies are built, should probe packages, commands, chrome and time', () => {
    // given: a direct package root and a command that reports 5.6.7
    // when: defaultToolProbeDependencies runs each probe
    // then: package, command and ISO time are produced and chrome fails closed
    const dir = join('/own', 'dep-pkg');
    sandbox.resolveHandler = (id) => {
      if (id === 'dep-pkg/package.json') return join(dir, 'package.json');
      throw new Error('MODULE_NOT_FOUND');
    };
    sandbox.contents.set(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'dep-pkg', version: '3.4.5' })
    );
    sandbox.spawnHandler = (binary) =>
      binary === 'dep-tool' ? versionSpawn('5.6.7') : { status: null, error: new Error('missing') };
    const deps = defaultToolProbeDependencies('/project');
    expect(deps.packageVersion('dep-pkg')).toEqual({ ok: true, version: '3.4.5' });
    expect(deps.commandVersion(['dep-tool', '--version'])).toEqual({ ok: true, version: '5.6.7' });
    const stamp = deps.now();
    expect(new Date(stamp).toISOString()).toBe(stamp);
    expect(deps.chromeVersion().ok).toBe(false);
  });

  it('when a tool definition names a package, command or neither, should pick package then command then error', () => {
    // given: a recording dependency bundle and definitions with each field combination
    // when: resolveToolVersion runs for each definition
    // then: packageName wins, then command, and neither returns the named failure
    const calls: string[] = [];
    const dependencies: ToolProbeDependencies = {
      packageVersion: (name) => {
        calls.push(`pkg:${name}`);
        return { ok: true, version: '1.0.0' };
      },
      commandVersion: (command) => {
        calls.push(`cmd:${command.join(' ')}`);
        return { ok: true, version: '2.0.0' };
      },
      chromeVersion: () => ({ ok: false, reason: 'unused' }),
      now: () => '2026-01-01T00:00:00.000Z'
    };
    const base: QualityToolDefinition = {
      id: 'lighthouse',
      label: 'Tool',
      kind: 'required',
      external: false,
      remediation: 'install it'
    };
    expect(resolveToolVersion({ ...base, packageName: 'some-pkg' }, dependencies)).toEqual({
      ok: true,
      version: '1.0.0'
    });
    expect(resolveToolVersion({ ...base, command: ['jmeter', '--version'] }, dependencies)).toEqual(
      { ok: true, version: '2.0.0' }
    );
    expect(
      resolveToolVersion({ ...base, packageName: 'both-pkg', command: ['ignored'] }, dependencies)
    ).toEqual({ ok: true, version: '1.0.0' });
    expect(resolveToolVersion(base, dependencies)).toEqual({
      ok: false,
      reason: 'lighthouse has no package or command to probe'
    });
    expect(calls).toEqual(['pkg:some-pkg', 'cmd:jmeter --version', 'pkg:both-pkg']);
  });
});
