// tests/unit/services/quality/e2e-config.test.ts
//
// MVU 6: the project `e2e` config. A valid suite set parses with documented
// defaults; a malformed entry, an absolute path, a `..` segment or a secret
// in place of an env-var NAME is a refusal. A live suite is kept live even
// without consent — the collector turns that into a not-run, never a silent
// downgrade to replay.
//
// Dimensions covered:
//   - behavior:    valid shapes, defaults, each invalid shape throws
//   - render:      the parsed suite/config object shape
//   - integration: the real .peaks/quality/config.json read path
//   - a11y:        omitted — no user-facing text; the CLI envelope test asserts messages

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { parseE2e } from '~/src/services/quality/quality-e2e-config.js';

declareDimensions(
  'tests/unit/services/quality/e2e-config.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'no user-facing text; the CLI envelope test asserts messages' }]
);

const ws = withTmpWorkspacePerTest('peaks-e2e-config-');

function root(): string {
  return ws().path;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function config(e2e: unknown): ReturnType<typeof loadQualityConfig> {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ e2e }, null, 2)}\n`);
  return loadQualityConfig(root());
}

describe('(behavior) the e2e config keeps its contract', () => {
  it('when the block is absent, should default to no suites and no live consent', () => {
    // given: a config with no e2e block
    // when: the quality config loads
    // then: the e2e block is empty and live is off
    const parsed = loadQualityConfig(root());
    expect(parsed.e2e.suites).toEqual([]);
    expect(parsed.e2e.allowLiveAi).toBe(false);
    expect(parsed.e2e.baseUrlEnv).toBeNull();
  });

  it('when a suite omits mode and timeout, should apply replay and 30000ms', () => {
    // given: a minimal suite
    // when: the config parses
    // then: mode is replay and the timeout is the documented default
    const parsed = parseE2e({ suites: [{ name: 'smoke', file: 'e2e/smoke.e2e.ts' }] });
    expect(parsed.suites[0]?.mode).toBe('replay');
    expect(parsed.suites[0]?.timeoutMs).toBe(30000);
  });

  it('when a live suite has no live consent, should keep it live and not downgrade', () => {
    // given: a live suite and allowLiveAi false
    // when: the config parses
    // then: the mode stays live so the collector can turn it into a not-run
    const parsed = parseE2e({
      suites: [{ name: 'checkout', file: 'e2e/checkout.e2e.ts', mode: 'live' }]
    });
    expect(parsed.suites[0]?.mode).toBe('live');
    expect(parsed.allowLiveAi).toBe(false);
  });

  it('when the block is malformed, should refuse each bad shape', () => {
    // given: malformed e2e blocks
    // when: the parser reads them
    // then: each one throws rather than defaulting
    expect(() => parseE2e({ suites: [{ name: '', file: 'a.e2e.ts' }] })).toThrowError(/name/);
    expect(() => parseE2e({ suites: [{ name: 'a', file: '' }] })).toThrowError(/file/);
    expect(() =>
      parseE2e({ suites: [{ name: 'a', file: 'a.e2e.ts', mode: 'maybe' }] })
    ).toThrowError(/replay or live/);
    expect(() =>
      parseE2e({ suites: [{ name: 'a', file: 'a.e2e.ts', timeoutMs: 0 }] })
    ).toThrowError(/timeoutMs/);
    expect(() =>
      parseE2e({ suites: [{ name: 'a', file: 'a.e2e.ts', timeoutMs: 1.5 }] })
    ).toThrowError(/positive integer/);
    expect(() =>
      parseE2e({
        suites: [
          { name: 'dup', file: 'a.e2e.ts' },
          { name: 'dup', file: 'b.e2e.ts' }
        ]
      })
    ).toThrowError(/duplicate name/);
    expect(() => parseE2e({ suites: 'nope' })).toThrowError(/suites must be an array/);
    expect(() => parseE2e({ allowLiveAi: 'yes' })).toThrowError(/boolean/);
  });

  it('when a file escapes the project, should refuse it at parse time', () => {
    // given: absolute and dot-dot suite files
    // when: the parser reads them
    // then: both are refused before anything can spawn
    expect(() => parseE2e({ suites: [{ name: 'a', file: '/etc/passwd' }] })).toThrowError(
      /relative to the project/
    );
    expect(() => parseE2e({ suites: [{ name: 'a', file: '../outside.e2e.ts' }] })).toThrowError(
      /stay inside the project/
    );
    expect(() =>
      parseE2e({ suites: [{ name: 'a', file: 'e2e\\..\\escape.e2e.ts' }] })
    ).toThrowError(/stay inside the project/);
  });

  it('when baseUrlEnv carries a value or a secret, should refuse the name', () => {
    // given: an env assignment instead of an env name
    // when: the parser reads it
    // then: it refuses, because a secret value must never live in config
    expect(() => parseE2e({ baseUrlEnv: 'TOKEN=sk-live-secret' })).toThrowError(
      /environment variable name/
    );
    expect(() => parseE2e({ baseUrlEnv: 'https://example.test' })).toThrowError(
      /environment variable name/
    );
  });
});

describe('(render) the parsed e2e config has the expected shape', () => {
  it('when a full block is given, should carry every field', () => {
    // given: a full e2e block
    // when: the config parses
    // then: every field is present and typed as declared
    const parsed = parseE2e({
      suites: [
        { name: 'smoke', file: 'e2e/smoke.e2e.ts', mode: 'replay', timeoutMs: 45000 },
        { name: 'live', file: 'e2e/live.e2e.ts', mode: 'live' }
      ],
      allowLiveAi: true,
      baseUrlEnv: 'PEAKS_E2E_BASE_URL'
    });
    expect(parsed.suites).toHaveLength(2);
    expect(parsed.suites[0]).toEqual({
      name: 'smoke',
      file: 'e2e/smoke.e2e.ts',
      mode: 'replay',
      timeoutMs: 45000
    });
    expect(parsed.allowLiveAi).toBe(true);
    expect(parsed.baseUrlEnv).toBe('PEAKS_E2E_BASE_URL');
  });
});

describe('(integration) the real config file reaches the e2e parser', () => {
  it('when .peaks/quality/config.json carries an e2e block, should parse it', () => {
    // given: a real config file on disk
    // when: loadQualityConfig reads it
    // then: the e2e suites are the ones written
    const parsed = config({
      suites: [{ name: 'smoke', file: 'e2e/smoke.e2e.ts' }],
      allowLiveAi: false
    });
    expect(parsed.e2e.suites[0]?.name).toBe('smoke');
    expect(parsed.e2e.suites[0]?.file).toBe('e2e/smoke.e2e.ts');
  });
});
