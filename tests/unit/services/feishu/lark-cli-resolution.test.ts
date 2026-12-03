// tests/unit/services/feishu/lark-cli-resolution.test.ts
//
// Binary resolution without a shell. The tests inject the filesystem so the
// Windows shim rules can be exercised on any host, and the PATH separator rule
// is checked for both platforms.
//
// Dimensions: render is omitted because the resolver returns a small
// discriminated value.

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  resolveLarkCli,
  type LarkCliResolution
} from '../../../../src/services/feishu/lark-cli-resolution.js';

declareDimensions(
  'tests/unit/services/feishu/lark-cli-resolution.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'the resolver returns a discriminated value, not an output surface' },
    { dim: 'integration', reason: 'the filesystem is injected; no real stat or spawn runs' }
  ]
);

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

describe('Scenario: (behavior) — Windows candidates', () => {
  it('when a real .exe is on PATH, should resolve it from PATH', () => {
    // given: a PATH directory holding the downloaded binary
    // when: it is resolved on win32
    // then: the real executable is chosen
    const dir = '/opt/npm';
    const exe = join(dir, 'lark-cli.exe');
    const result = resolveLarkCli({
      platform: 'win32',
      pathDirs: [dir],
      ...withFiles([exe], [exe])
    });
    expect(result).toEqual({ ok: true, executablePath: exe, source: 'path' });
  });

  it('when only a .cmd shim exists, should report not-executable with the shim path', () => {
    // given: the npm wrapper but no downloaded binary
    // when: it is resolved on win32
    // then: the adapter refuses rather than planning a cmd /c fallback
    const dir = '/opt/npm';
    const shim = join(dir, 'lark-cli.cmd');
    const result = expectFailure(
      resolveLarkCli({
        platform: 'win32',
        pathDirs: [dir],
        ...withFiles([shim], [shim])
      })
    );
    expect(result.reason).toBe('not-executable');
    expect(result.shimPath).toBe(shim);
  });

  it('when a shim and the nested npm binary both exist, should prefer the binary', () => {
    // given: the npm global layout with both wrappers
    // when: it is resolved on win32
    // then: the nested package binary is used
    const dir = '/opt/npm';
    const shim = join(dir, 'lark-cli.cmd');
    const nested = join(dir, 'node_modules', '@larksuite', 'cli', 'bin', 'lark-cli.exe');
    const result = resolveLarkCli({
      platform: 'win32',
      pathDirs: [dir],
      ...withFiles([shim, nested], [shim, nested])
    });
    expect(result).toEqual({ ok: true, executablePath: nested, source: 'npm-global' });
  });

  it('when nothing matches, should report not-installed', () => {
    // given: an empty PATH
    // when: it is resolved on win32
    // then: the result says the CLI is absent
    const result = expectFailure(
      resolveLarkCli({ platform: 'win32', pathDirs: ['/opt/npm'], ...withFiles([], []) })
    );
    expect(result.reason).toBe('not-installed');
  });
});

describe('Scenario: (behavior) — POSIX candidates', () => {
  it('when an executable lark-cli is on PATH, should resolve it', () => {
    // given: an executable npm shim or binary
    // when: it is resolved on linux
    // then: the executable is chosen
    const dir = '/usr/local/bin';
    const bin = join(dir, 'lark-cli');
    const result = resolveLarkCli({
      platform: 'linux',
      pathDirs: [dir],
      ...withFiles([bin], [bin])
    });
    expect(result).toEqual({ ok: true, executablePath: bin, source: 'path' });
  });

  it('when the file is not executable, should report not-executable', () => {
    // given: a matching file without the execute bit
    // when: it is resolved on linux
    // then: it is refused with the path
    const dir = '/usr/local/bin';
    const bin = join(dir, 'lark-cli');
    const result = expectFailure(
      resolveLarkCli({ platform: 'linux', pathDirs: [dir], ...withFiles([bin], []) })
    );
    expect(result.reason).toBe('not-executable');
    expect(result.shimPath).toBe(bin);
  });

  it('when PATH uses the platform separator, should split it correctly', () => {
    // given: two PATH entries with the binary in the second
    // when: PATH is parsed on each platform
    // then: the second entry is found on both
    const first = '/opt/first';
    const second = '/opt/second';
    const winBin = join(second, 'lark-cli.exe');
    const posixBin = join(second, 'lark-cli');
    const win = resolveLarkCli({
      platform: 'win32',
      env: { PATH: `${first};${second}` },
      ...withFiles([winBin], [winBin])
    });
    const posix = resolveLarkCli({
      platform: 'linux',
      env: { PATH: `${first}:${second}` },
      ...withFiles([posixBin], [posixBin])
    });
    expect(win).toEqual({ ok: true, executablePath: winBin, source: 'path' });
    expect(posix).toEqual({ ok: true, executablePath: posixBin, source: 'path' });
  });
});

describe('Scenario: (a11y) — the explicit override is classified', () => {
  it('when PEAKS_LARK_CLI points at a real binary, should use it', () => {
    // given: an explicit binary path
    // when: it is resolved
    // then: the env source is reported
    const exe = '/custom/lark-cli.exe';
    const result = resolveLarkCli({
      platform: 'win32',
      env: { PEAKS_LARK_CLI: exe, PATH: '' },
      ...withFiles([exe], [exe])
    });
    expect(result).toEqual({ ok: true, executablePath: exe, source: 'env' });
  });

  it('when PEAKS_LARK_CLI points at a .cmd shim, should refuse it', () => {
    // given: an explicit shim path
    // when: it is resolved on win32
    // then: the named refusal carries the shim path
    const shim = '/custom/lark-cli.cmd';
    const result = expectFailure(
      resolveLarkCli({
        platform: 'win32',
        env: { PEAKS_LARK_CLI: shim, PATH: '' },
        ...withFiles([shim], [shim])
      })
    );
    expect(result.reason).toBe('not-executable');
    expect(result.shimPath).toBe(shim);
  });

  it('when PEAKS_LARK_CLI points at a missing file, should report not-installed', () => {
    // given: an explicit path that does not exist
    // when: it is resolved
    // then: the result says the CLI is absent
    const result = expectFailure(
      resolveLarkCli({
        platform: 'linux',
        env: { PEAKS_LARK_CLI: '/custom/missing', PATH: '' },
        ...withFiles([], [])
      })
    );
    expect(result.reason).toBe('not-installed');
  });
});
