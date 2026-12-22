// tests/unit/services/feishu/lark-cli-resolution-branches.test.ts
//
// Branch coverage for direct lark-cli resolution: shim extensions, Windows
// non-exe refusal, POSIX nested npm layout, PATH separator/quote handling,
// env override trimming, platform/env defaults, and real-fs defaults.
//
// Dimensions covered: behavior, integration, a11y.
// Omitted: render — the resolver returns a small discriminated value, not an
// output surface; refusal reasons and paths are asserted under a11y.

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  resolveLarkCli,
  type LarkCliResolution
} from '../../../../src/services/feishu/lark-cli-resolution.js';

declareDimensions(
  'tests/unit/services/feishu/lark-cli-resolution-branches.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the resolver returns a discriminated value, not an output surface' }]
);

const tempRoots: string[] = [];
afterEach(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-lark-cli-'));
  tempRoots.push(root);
  return root;
}

function withFiles(paths: readonly string[], executable: readonly string[]) {
  const files = new Set(paths);
  const runnable = new Set(executable);
  return {
    isFile: (path: string) => files.has(path),
    isExecutable: (path: string) => runnable.has(path)
  };
}

function expectFailure(result: LarkCliResolution): Extract<LarkCliResolution, { ok: false }> {
  if (result.ok) throw new Error('expected a resolution failure');
  return result;
}

describe('Scenario: behavior — Windows and shim candidates', () => {
  it('when an exe exists but is not executable, should skip it and report not-installed', () => {
    // given: a PATH directory with a non-runnable lark-cli.exe
    // when: resolved on win32
    // then: the exe is skipped and nothing else matched
    const dir = '/opt/npm';
    const exe = join(dir, 'lark-cli.exe');
    const result = expectFailure(
      resolveLarkCli({ platform: 'win32', pathDirs: [dir], ...withFiles([exe], []) })
    );
    expect(result.reason).toBe('not-installed');
  });

  it('when several Windows shims exist, should keep the first shim path', () => {
    // given: a directory holding cmd, bat, ps1 and extensionless shims
    // when: resolved on win32
    // then: the first shim in the scan order is reported
    const dir = '/opt/npm';
    const shims = ['lark-cli.cmd', 'lark-cli.bat', 'lark-cli.ps1', 'lark-cli'].map((name) =>
      join(dir, name)
    );
    const result = expectFailure(
      resolveLarkCli({
        platform: 'win32',
        pathDirs: [dir],
        ...withFiles(shims, shims)
      })
    );
    expect(result.reason).toBe('not-executable');
    expect(result.shimPath).toBe(join(dir, 'lark-cli.cmd'));
  });

  it('when an earlier directory has only a shim and a later one has an exe, should resolve the exe', () => {
    // given: two PATH directories, the first shim-only and the second with the real exe
    // when: resolved on win32
    // then: the later executable wins over the earlier shim
    const first = '/opt/first';
    const second = '/opt/second';
    const shim = join(first, 'lark-cli.cmd');
    const exe = join(second, 'lark-cli.exe');
    const result = resolveLarkCli({
      platform: 'win32',
      pathDirs: [first, second],
      ...withFiles([shim, exe], [shim, exe])
    });
    expect(result).toEqual({ ok: true, executablePath: exe, source: 'path' });
  });

  it('when PEAKS_LARK_CLI names a Windows non-exe file, should refuse it as not-executable', () => {
    // given: an explicit .sh candidate on win32
    // when: resolved
    // then: the Windows executable-extension rule refuses it
    const candidate = '/custom/lark-cli.sh';
    const result = expectFailure(
      resolveLarkCli({
        platform: 'win32',
        env: { PEAKS_LARK_CLI: candidate, PATH: '' },
        ...withFiles([candidate], [candidate])
      })
    );
    expect(result.reason).toBe('not-executable');
    expect(result.shimPath).toBe(candidate);
  });

  it('when PEAKS_LARK_CLI names a cmd, bat or ps1 shim, should refuse each as not-executable', () => {
    // given: explicit candidates with every shim extension
    // when: each is resolved
    // then: every extension is refused with its own path
    for (const extension of ['.cmd', '.bat', '.ps1']) {
      const candidate = `/custom/lark-cli${extension}`;
      const result = expectFailure(
        resolveLarkCli({
          platform: 'linux',
          env: { PEAKS_LARK_CLI: candidate, PATH: '' },
          ...withFiles([candidate], [candidate])
        })
      );
      expect(result.reason).toBe('not-executable');
      expect(result.shimPath).toBe(candidate);
    }
  });

  it('when PEAKS_LARK_CLI exists but is not executable, should refuse it with the path', () => {
    // given: explicit POSIX and Windows candidates lacking execute permission
    // when: each is resolved
    // then: both are refused as not-executable
    const posix = '/custom/lark-cli';
    const windows = '/custom/lark-cli.exe';
    const posixResult = expectFailure(
      resolveLarkCli({
        platform: 'linux',
        env: { PEAKS_LARK_CLI: posix, PATH: '' },
        ...withFiles([posix], [])
      })
    );
    const windowsResult = expectFailure(
      resolveLarkCli({
        platform: 'win32',
        env: { PEAKS_LARK_CLI: windows, PATH: '' },
        ...withFiles([windows], [])
      })
    );
    expect(posixResult).toMatchObject({ reason: 'not-executable', shimPath: posix });
    expect(windowsResult).toMatchObject({ reason: 'not-executable', shimPath: windows });
  });

  it('when PEAKS_LARK_CLI is padded or whitespace, should trim or fall through to PATH', () => {
    // given: one padded override and one whitespace-only override
    // when: resolved with a PATH directory holding the exe
    // then: the padded path is trimmed and the whitespace override falls through
    const dir = '/opt/npm';
    const exe = join(dir, 'lark-cli.exe');
    const trimmed = resolveLarkCli({
      platform: 'win32',
      env: { PEAKS_LARK_CLI: `  ${exe}  `, PATH: '' },
      ...withFiles([exe], [exe])
    });
    expect(trimmed).toEqual({ ok: true, executablePath: exe, source: 'env' });
    const fallthrough = resolveLarkCli({
      platform: 'win32',
      env: { PEAKS_LARK_CLI: '   ', PATH: dir },
      ...withFiles([exe], [exe])
    });
    expect(fallthrough).toEqual({ ok: true, executablePath: exe, source: 'path' });
  });
});

describe('Scenario: behavior — PATH parsing and POSIX nested binaries', () => {
  it('when PATH has quoted entries and empty segments, should split and trim them', () => {
    // given: a Windows PATH with a quoted directory, empty segments and whitespace
    // when: resolved without pathDirs
    // then: the quoted directory is found and empty segments are ignored
    const dir = '/opt/my dir';
    const exe = join(dir, 'lark-cli.exe');
    const result = resolveLarkCli({
      platform: 'win32',
      env: { PATH: `  "${dir}" ;; ; ` },
      ...withFiles([exe], [exe])
    });
    expect(result).toEqual({ ok: true, executablePath: exe, source: 'path' });
  });

  it('when PATH is absent but Path is set, should read Path; when both are absent, should find nothing', () => {
    // given: one env with only Path and one env with neither key
    // when: each is resolved on win32
    // then: Path is honored and an empty environment reports not-installed
    const dir = '/opt/npm';
    const exe = join(dir, 'lark-cli.exe');
    const fromPath = resolveLarkCli({
      platform: 'win32',
      env: { Path: dir },
      ...withFiles([exe], [exe])
    });
    expect(fromPath).toEqual({ ok: true, executablePath: exe, source: 'path' });
    const empty = expectFailure(
      resolveLarkCli({ platform: 'win32', env: {}, ...withFiles([], []) })
    );
    expect(empty.reason).toBe('not-installed');
  });

  it('when the POSIX nested npm layout exists, should resolve it as npm-global', () => {
    // given: a PATH directory whose ../lib layout holds the nested binary
    // when: resolved on linux
    // then: the nested binary is reported with the npm-global source
    const dir = '/opt/npm/bin';
    const nested = join(dir, '..', 'lib', '@larksuite', 'cli', 'bin', 'lark-cli');
    const result = resolveLarkCli({
      platform: 'linux',
      pathDirs: [dir],
      ...withFiles([nested], [nested])
    });
    expect(result).toEqual({ ok: true, executablePath: nested, source: 'npm-global' });
  });

  it('when the POSIX nested binary is not executable, should report not-installed', () => {
    // given: a nested binary file without execute permission and no direct bin
    // when: resolved on linux
    // then: it is not selected and no shim is reported
    const dir = '/opt/npm/bin';
    const nested = join(dir, '..', 'lib', '@larksuite', 'cli', 'bin', 'lark-cli');
    const result = expectFailure(
      resolveLarkCli({
        platform: 'linux',
        pathDirs: [dir],
        ...withFiles([nested], [])
      })
    );
    expect(result.reason).toBe('not-installed');
  });

  it('when two POSIX directories hold non-executable bins, should keep the first shim path', () => {
    // given: two directories each with a non-runnable lark-cli
    // when: resolved on linux
    // then: the first directory's path is reported
    const first = '/opt/first';
    const second = '/opt/second';
    const firstBin = join(first, 'lark-cli');
    const secondBin = join(second, 'lark-cli');
    const result = expectFailure(
      resolveLarkCli({
        platform: 'linux',
        pathDirs: [first, second],
        ...withFiles([firstBin, secondBin], [])
      })
    );
    expect(result).toMatchObject({ reason: 'not-executable', shimPath: firstBin });
  });

  it('when the first POSIX bin is not executable and the second is, should resolve the second', () => {
    // given: a non-runnable bin in the first directory and a runnable one in the second
    // when: resolved on linux
    // then: the loop continues and resolves the second bin
    const first = '/opt/first';
    const second = '/opt/second';
    const firstBin = join(first, 'lark-cli');
    const secondBin = join(second, 'lark-cli');
    const result = resolveLarkCli({
      platform: 'linux',
      pathDirs: [first, second],
      ...withFiles([firstBin, secondBin], [secondBin])
    });
    expect(result).toEqual({ ok: true, executablePath: secondBin, source: 'path' });
  });

  it('when PATH has no directories, should report not-installed on POSIX and Windows', () => {
    // given: empty directory lists on both platforms
    // when: each is resolved
    // then: both report not-installed
    for (const platform of ['linux', 'win32']) {
      const result = expectFailure(
        resolveLarkCli({ platform, pathDirs: [], ...withFiles([], []) })
      );
      expect(result.reason).toBe('not-installed');
    }
  });
});

describe('Scenario: integration — defaults use the host filesystem and process env', () => {
  it('when platform and env are omitted, should use process platform and process env', () => {
    // given: a PATH directory holding the host-platform binary and no injected platform/env
    // when: resolved with PEAKS_LARK_CLI removed from process.env
    // then: the host-platform name is found from the supplied pathDirs
    const dir = '/opt/npm';
    const name = process.platform === 'win32' ? 'lark-cli.exe' : 'lark-cli';
    const bin = join(dir, name);
    const saved = process.env.PEAKS_LARK_CLI;
    delete process.env.PEAKS_LARK_CLI;
    try {
      const result = resolveLarkCli({ pathDirs: [dir], ...withFiles([bin], [bin]) });
      expect(result).toEqual({ ok: true, executablePath: bin, source: 'path' });
    } finally {
      if (saved !== undefined) process.env.PEAKS_LARK_CLI = saved;
    }
  });

  it('when file checks are omitted, should use real stat and execute checks on a temp binary', () => {
    // given: a real executable file in a temp directory
    // when: resolved without injected isFile/isExecutable
    // then: the real fs checks accept the binary
    const root = tempRoot();
    const name = process.platform === 'win32' ? 'lark-cli.exe' : 'lark-cli';
    const bin = join(root, name);
    writeFileSync(bin, '#!/bin/sh\n', 'utf8');
    chmodSync(bin, 0o755);
    const result = resolveLarkCli({
      platform: process.platform === 'win32' ? 'win32' : 'linux',
      env: { PATH: '' },
      pathDirs: [root]
    });
    expect(result).toEqual({ ok: true, executablePath: bin, source: 'path' });
  });

  it('when the env override points at a missing path or a directory, should report not-installed', () => {
    // given: an explicit path that is missing and one that is a directory
    // when: each is resolved using the default file checks
    // then: both fail not-installed because neither is a regular file
    const root = tempRoot();
    const missing = join(root, 'missing-binary.exe');
    const missingResult = expectFailure(
      resolveLarkCli({ platform: 'win32', env: { PEAKS_LARK_CLI: missing, PATH: '' } })
    );
    const dirResult = expectFailure(
      resolveLarkCli({ platform: 'win32', env: { PEAKS_LARK_CLI: root, PATH: '' } })
    );
    expect(missingResult.reason).toBe('not-installed');
    expect(dirResult.reason).toBe('not-installed');
  });

  it('when the default executable check finds no file on Windows, should refuse it', () => {
    // given: an explicit .exe path that does not exist but a custom isFile claims exists
    // when: resolved on win32 with the default isExecutable
    // then: the missing executable check returns not-executable
    const missing = '/custom/ghost.exe';
    const result = expectFailure(
      resolveLarkCli({
        platform: 'win32',
        env: { PEAKS_LARK_CLI: missing, PATH: '' },
        isFile: () => true
      })
    );
    expect(result).toMatchObject({ reason: 'not-executable', shimPath: missing });
  });

  it('when the default execute check runs on POSIX, should honor the host access result', () => {
    // given: a real file with no execute bit and the default access check on linux
    // when: resolved with a custom isFile accepting it
    // then: Windows accepts it through existsSync while POSIX refuses it
    const root = tempRoot();
    const bin = join(root, 'lark-cli');
    writeFileSync(bin, '#!/bin/sh\n', 'utf8');
    const result = resolveLarkCli({
      platform: 'linux',
      env: { PEAKS_LARK_CLI: bin, PATH: '' },
      isFile: () => true
    });
    if (process.platform === 'win32') {
      expect(result).toEqual({ ok: true, executablePath: bin, source: 'env' });
    } else {
      expect(expectFailure(result)).toMatchObject({ reason: 'not-executable', shimPath: bin });
    }
  });
});
