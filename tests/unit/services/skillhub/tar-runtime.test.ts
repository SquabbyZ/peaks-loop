// tests/unit/services/skillhub/tar-runtime.test.ts
//
// Cross-platform tar binary resolution (env overrides, Windows System32 prod,
// PATH fallback), invocation options and the TAR_NOT_FOUND vs wrapped-error
// split when tar fails. Subprocess and filesystem lookups are seam-mocked so
// no real tar process runs.
//
// Dimensions covered: behavior, integration, a11y.
// Omitted: render — runTar returns void and hands archive output to tar; it
// renders no output of its own.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { runTar, TAR_NOT_FOUND } from '../../../../src/services/skillhub/tar-runtime.js';

const mocks = vi.hoisted(() => ({
  execFileSync: vi.fn<(cmd: string, args: readonly string[], options: unknown) => unknown>(),
  existsSync: vi.fn<(path: string) => boolean>()
}));

vi.mock('node:child_process', () => ({ execFileSync: mocks.execFileSync }));
vi.mock('node:fs', () => ({ existsSync: mocks.existsSync }));

declareDimensions(
  'tests/unit/services/skillhub/tar-runtime.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'runTar returns void and hands archive output to tar; it renders no output itself'
    }
  ]
);

const EXPECTED_OPTIONS = {
  stdio: ['ignore', 'ignore', 'pipe'],
  windowsHide: true
};

const originalPeaksTar = process.env.PEAKS_TAR_BIN;
const originalTar = process.env.TAR;
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');

function restoreEnv(name: 'PEAKS_TAR_BIN' | 'TAR', value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
}

function catchError(action: () => void): unknown {
  try {
    action();
  } catch (error: unknown) {
    return error;
  }
  throw new Error('expected the action to throw');
}

function throwing(caught: unknown): void {
  mocks.execFileSync.mockImplementation(() => {
    throw caught;
  });
}

beforeEach(() => {
  delete process.env.PEAKS_TAR_BIN;
  delete process.env.TAR;
  mocks.execFileSync.mockReset();
  mocks.existsSync.mockReset();
  mocks.existsSync.mockReturnValue(false);
  mocks.execFileSync.mockImplementation(() => undefined);
  setPlatform('linux');
});

afterEach(() => {
  restoreEnv('PEAKS_TAR_BIN', originalPeaksTar);
  restoreEnv('TAR', originalTar);
  if (originalPlatform !== undefined) {
    Object.defineProperty(process, 'platform', originalPlatform);
  }
});

describe('behavior — binary resolution and invocation', () => {
  it('when PEAKS_TAR_BIN is set, should prefer it over TAR and pass args and capture options', () => {
    // given: both PEAKS_TAR_BIN and TAR set
    // when: runTar runs with an argument list
    // then: PEAKS_TAR_BIN wins and execFileSync receives the args and stderr-capturing options
    process.env.PEAKS_TAR_BIN = '/custom/peaks-tar';
    process.env.TAR = '/lower/tar';
    const args = ['-czf', 'out.tgz', '-C', 'stage', '.'];
    runTar(args);
    expect(mocks.execFileSync).toHaveBeenCalledTimes(1);
    expect(mocks.execFileSync).toHaveBeenCalledWith('/custom/peaks-tar', args, EXPECTED_OPTIONS);
  });

  it('when PEAKS_TAR_BIN is empty and TAR is set, should fall back to TAR', () => {
    // given: an empty PEAKS_TAR_BIN and a non-empty TAR
    // when: runTar runs
    // then: the TAR value is used as the command
    process.env.PEAKS_TAR_BIN = '';
    process.env.TAR = '/usr/bin/tar';
    runTar(['-tzf', 'a.tgz']);
    expect(mocks.execFileSync).toHaveBeenCalledWith(
      '/usr/bin/tar',
      ['-tzf', 'a.tgz'],
      EXPECTED_OPTIONS
    );
  });

  it('when no override is set on POSIX, should call bare tar without probing Windows paths', () => {
    // given: no tar overrides on a non-Windows platform
    // when: runTar runs
    // then: the command is bare tar and the Windows System32 path is never probed
    runTar(['-tzf', 'a.tgz']);
    expect(mocks.existsSync).not.toHaveBeenCalled();
    expect(mocks.execFileSync).toHaveBeenCalledWith('tar', ['-tzf', 'a.tgz'], EXPECTED_OPTIONS);
  });

  it('when running on Windows and System32 tar exists, should prefer the System32 bsdtar path', () => {
    // given: Windows platform and an existing C:\\Windows\\System32\\tar.exe
    // when: runTar runs
    // then: the System32 path is probed and invoked
    setPlatform('win32');
    mocks.existsSync.mockReturnValue(true);
    runTar(['-tzf', 'a.tgz']);
    expect(mocks.existsSync).toHaveBeenCalledWith('C:\\Windows\\System32\\tar.exe');
    expect(mocks.execFileSync).toHaveBeenCalledWith(
      'C:\\Windows\\System32\\tar.exe',
      ['-tzf', 'a.tgz'],
      EXPECTED_OPTIONS
    );
  });

  it('when running on Windows and System32 tar is missing, should fall back to PATH tar', () => {
    // given: Windows platform with no System32 tar on disk
    // when: runTar runs
    // then: the System32 path is probed and bare tar is invoked instead
    setPlatform('win32');
    mocks.existsSync.mockReturnValue(false);
    runTar(['-tzf', 'a.tgz']);
    expect(mocks.existsSync).toHaveBeenCalledWith('C:\\Windows\\System32\\tar.exe');
    expect(mocks.execFileSync).toHaveBeenCalledWith('tar', ['-tzf', 'a.tgz'], EXPECTED_OPTIONS);
  });
});

describe('integration — subprocess error wrapping', () => {
  it('when tar exits non-zero with Buffer stderr, should wrap with stderr text and preserve cause', () => {
    // given: execFileSync throws an Error carrying code EACCES and a Buffer stderr
    // when: runTar runs
    // then: a wrapped Error names the command, trims stderr, preserves cause and is not TAR_NOT_FOUND
    const original = Object.assign(new Error('archive failed'), {
      code: 'EACCES',
      stderr: Buffer.from('permission denied\n')
    });
    throwing(original);
    const error = catchError(() => runTar(['-czf', 'a.tgz']));
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(TAR_NOT_FOUND);
    expect((error as Error).message).toBe(
      'tar exited non-zero (cmd="tar"): archive failed\ntar stderr:\npermission denied'
    );
    expect((error as Error & { cause?: unknown }).cause).toBe(original);
  });

  it('when tar exits non-zero with string stderr, should append the string stderr section', () => {
    // given: execFileSync throws an Error carrying string stderr
    // when: runTar runs
    // then: the string stderr text is appended and trimmed
    const original = Object.assign(new Error('string failure'), {
      code: 'E2BIG',
      stderr: 'string stderr\n'
    });
    throwing(original);
    const error = catchError(() => runTar(['-czf', 'a.tgz']));
    expect((error as Error).message).toBe(
      'tar exited non-zero (cmd="tar"): string failure\ntar stderr:\nstring stderr'
    );
    expect((error as Error & { cause?: unknown }).cause).toBe(original);
  });

  it('when tar exits non-zero with empty Buffer stderr, should omit the stderr section', () => {
    // given: execFileSync throws an Error with an empty Buffer stderr and no code
    // when: runTar runs
    // then: the message has no stderr section and the cause is preserved
    const original = Object.assign(new Error('empty stderr'), { stderr: Buffer.alloc(0) });
    throwing(original);
    const error = catchError(() => runTar(['-czf', 'a.tgz']));
    expect((error as Error).message).toBe('tar exited non-zero (cmd="tar"): empty stderr');
    expect((error as Error & { cause?: unknown }).cause).toBe(original);
  });

  it('when tar fails with non-string stderr and no code, should omit the stderr section', () => {
    // given: execFileSync throws an Error with a numeric stderr and no code
    // when: runTar runs
    // then: the non-string stderr is ignored and the base message is used
    const original = Object.assign(new Error('numeric stderr'), { stderr: 42 });
    throwing(original);
    const error = catchError(() => runTar(['-czf', 'a.tgz']));
    expect((error as Error).message).toBe('tar exited non-zero (cmd="tar"): numeric stderr');
  });

  it('when execFileSync throws a plain Error, should wrap its message and preserve cause', () => {
    // given: execFileSync throws an Error with neither code nor stderr
    // when: runTar runs
    // then: the wrapped Error uses the Error message and has no stderr section
    const original = new Error('plain failure');
    throwing(original);
    const error = catchError(() => runTar(['-czf', 'a.tgz']));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('tar exited non-zero (cmd="tar"): plain failure');
    expect((error as Error & { cause?: unknown }).cause).toBe(original);
  });

  it('when execFileSync throws a string, should wrap the string message and preserve cause', () => {
    // given: execFileSync throws the raw string value
    // when: runTar runs
    // then: the wrapped message uses the string and the cause is the raw string
    throwing('raw failure');
    const error = catchError(() => runTar(['-czf', 'a.tgz']));
    expect((error as Error).message).toBe('tar exited non-zero (cmd="tar"): raw failure');
    expect((error as Error & { cause?: unknown }).cause).toBe('raw failure');
  });

  it('when execFileSync throws null, should wrap the String(null) fallback and preserve cause', () => {
    // given: execFileSync throws null
    // when: runTar runs
    // then: the wrapped message uses String(null) and the cause is null
    throwing(null);
    const error = catchError(() => runTar(['-czf', 'a.tgz']));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('tar exited non-zero (cmd="tar"): null');
    expect((error as Error & { cause?: unknown }).cause).toBeNull();
  });
});

describe('a11y — actionable tar error messages', () => {
  it('when TAR_NOT_FOUND is constructed directly, should carry its name and prefixed message', () => {
    // given: a TAR_NOT_FOUND instance created with a detail message
    // when: the error is inspected
    // then: it is an Error with name TAR_NOT_FOUND and the prefixed message
    const error = new TAR_NOT_FOUND('no tar here');
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(TAR_NOT_FOUND);
    expect(error.name).toBe('TAR_NOT_FOUND');
    expect(error.message).toBe('TAR_NOT_FOUND: no tar here');
  });

  it('when tar is missing with ENOENT, should throw TAR_NOT_FOUND with the override and install hints', () => {
    // given: PEAKS_TAR_BIN points at a missing binary and execFileSync throws ENOENT
    // when: runTar runs
    // then: TAR_NOT_FOUND names the command, the override variable and the install hint
    process.env.PEAKS_TAR_BIN = '/missing/tar';
    throwing(Object.assign(new Error('spawn tar ENOENT'), { code: 'ENOENT' }));
    const error = catchError(() => runTar(['-czf', 'a.tgz']));
    expect(error).toBeInstanceOf(TAR_NOT_FOUND);
    const tarError = error as TAR_NOT_FOUND;
    expect(tarError.name).toBe('TAR_NOT_FOUND');
    expect(tarError.message).toContain('TAR_NOT_FOUND: tar binary not found');
    expect(tarError.message).toContain('cmd="/missing/tar"');
    expect(tarError.message).toContain('Set PEAKS_TAR_BIN to override');
    expect(tarError.message).toContain('install tar');
  });
});
