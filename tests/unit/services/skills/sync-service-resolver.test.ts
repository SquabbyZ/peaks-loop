// tests/unit/services/skills/sync-service-resolver.test.ts
//
// Deterministic branch coverage for `resolvePeaksCliInstallerPath`: the walk
// from the module URL, the process.argv[1] fallback, stopping at the filesystem
// root, and the exists-check on each candidate. `node:fs.existsSync` is mocked
// for the non-real modes so no test depends on the repository layout.

import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const fsControl = vi.hoisted(() => ({
  mode: 'real' as 'real' | 'none' | 'self-pkg' | 'self-script' | 'argv-pkg' | 'argv-script'
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    existsSync: (path: Parameters<typeof actual.existsSync>[0]) => {
      if (fsControl.mode === 'real' || typeof path !== 'string') return actual.existsSync(path);
      const normalized = path.replace(/\\/g, '/');
      const isPkg = normalized.endsWith('/package.json');
      const isScript = normalized.endsWith('/scripts/install-skills.mjs');
      const fromSelf = normalized.includes('/src/services/skills/');
      const fromArgvFixture = normalized.includes('/fake-peaks/');
      switch (fsControl.mode) {
        case 'none':
          return false;
        case 'self-pkg':
          return fromSelf && isPkg;
        case 'self-script':
          return fromSelf && (isPkg || isScript);
        case 'argv-pkg':
          return fromArgvFixture && isPkg;
        case 'argv-script':
          return fromArgvFixture && (isPkg || isScript);
        default:
          return actual.existsSync(path);
      }
    }
  };
});

import { resolvePeaksCliInstallerPath } from '../../../../src/services/skills/sync-service.js';

declareDimensions(
  'tests/unit/services/skills/sync-service-resolver.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'returns a path string or null; no output is rendered' },
    {
      dim: 'integration',
      reason: 'filesystem existence is mocked so no real install layout is walked'
    },
    { dim: 'a11y', reason: 'no human-facing message or exit code is involved' }
  ]
);

const originalArgv = [...process.argv];

/** An absolute fixture root in the host's spelling: `C:/…` is relative on POSIX. */
const FAKE_PEAKS_ROOT = process.platform === 'win32' ? 'C:/fake-peaks' : '/fake-peaks';

function withArgv1<T>(value: string | undefined, action: () => T): T {
  const next = [...originalArgv];
  if (value === undefined) {
    next.splice(1, 1);
  } else {
    next[1] = value;
  }
  process.argv = next;
  try {
    return action();
  } finally {
    process.argv = [...originalArgv];
  }
}

afterEach(() => {
  fsControl.mode = 'real';
  process.argv = [...originalArgv];
  vi.restoreAllMocks();
});

describe('behavior — installer path resolution branches', () => {
  it('when the package walk finds the script, should return the package-relative candidate', () => {
    // given: a package.json and script beside the module tree
    // when: the resolver runs
    // then: it returns the script path under the discovered package root
    fsControl.mode = 'self-script';

    const result = resolvePeaksCliInstallerPath();

    expect(result).not.toBeNull();
    expect(result?.replace(/\\/g, '/')).toMatch(
      /\/src\/services\/skills\/scripts\/install-skills\.mjs$/
    );
  });

  it('when the package walk finds package.json but no script, should return null after checking candidates', () => {
    // given: a package.json beside the module and no install script anywhere
    // when: the resolver runs
    // then: the candidate is rejected and null is returned
    fsControl.mode = 'self-pkg';

    expect(resolvePeaksCliInstallerPath()).toBeNull();
  });

  it('when the module walk finds nothing and argv names a package, should use the argv walk and skip a missing script', () => {
    // given: no package beside the module, but an argv entry under a package root
    // when: the resolver runs
    // then: the argv candidate is checked and rejected, returning null
    fsControl.mode = 'argv-pkg';

    const result = withArgv1(`${FAKE_PEAKS_ROOT}/entry.js`, () => resolvePeaksCliInstallerPath());

    expect(result).toBeNull();
  });

  it('when the argv walk finds a script, should return the argv-derived installer path', () => {
    // given: an argv entry under a package root holding the install script
    // when: the resolver runs
    // then: the returned path is the argv candidate
    fsControl.mode = 'argv-script';

    const result = withArgv1(`${FAKE_PEAKS_ROOT}/bin/peaks.js`, () =>
      resolvePeaksCliInstallerPath()
    );

    expect(result?.replace(/\\/g, '/')).toBe(`${FAKE_PEAKS_ROOT}/bin/scripts/install-skills.mjs`);
  });

  it('when both walks find nothing, should stop at the root and return null', () => {
    // given: no package.json or script exists on any walked path
    // when: the resolver runs with a non-empty argv entry
    // then: both walks end at the filesystem root and null is returned
    fsControl.mode = 'none';

    const result = withArgv1('C:/missing/bin/entry.js', () => resolvePeaksCliInstallerPath());

    expect(result).toBeNull();
  });

  it('when argv[1] is empty, should skip the argv walk and return null', () => {
    // given: no package in the module walk and an empty argv entry
    // when: the resolver runs
    // then: the length guard skips the argv tier and null is returned
    fsControl.mode = 'none';

    const result = withArgv1('', () => resolvePeaksCliInstallerPath());

    expect(result).toBeNull();
  });

  it('when running against the real repository, should return the repository installer path', () => {
    // given: the real module location inside this repository
    // when: the resolver runs without filesystem mocking
    // then: it finds scripts/install-skills.mjs under the repository root
    const result = resolvePeaksCliInstallerPath();

    expect(result).not.toBeNull();
    expect(result?.replace(/\\/g, '/')).toMatch(/\/scripts\/install-skills\.mjs$/);
  });
});
