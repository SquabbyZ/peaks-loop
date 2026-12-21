// tests/unit/services/quality/cli-config.test.ts
//
// The project `cli` config: a valid case set parses with documented defaults;
// a shell string, an empty expectation, a duplicate name, an invalid JSON path
// or an out-of-range value is a refusal.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { parseCli } from '~/src/services/quality/quality-cli-config.js';

declareDimensions(
  'tests/unit/services/quality/cli-config.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the parsed object shape is asserted inside behavior' },
    { dim: 'a11y', reason: 'the config has no user-facing text; check tests assert messages' }
  ]
);

const ws = withTmpWorkspacePerTest('peaks-cli-config-');

function root(): string {
  return ws().path;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function config(cli: unknown): ReturnType<typeof loadQualityConfig> {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ cli }, null, 2)}\n`);
  return loadQualityConfig(root());
}

const VALID_CASE = {
  name: 'help-surface',
  args: ['--help'],
  expect: { exitCode: 0, stdoutContains: ['Usage: peaks'] }
};

describe('(behavior) the cli config keeps its contract', () => {
  it('when the block is absent, should default to no cases and 30000ms', () => {
    // given: a config with no cli block
    // when: the quality config loads
    // then: the command and cases are empty and the timeout is the documented default
    const loaded = loadQualityConfig(root());
    expect(loaded.cli).toEqual({ command: [], timeoutMs: 30000, cases: [] });
  });

  it('when a case lists only exitCode, should accept a string expectation list', () => {
    // given: one case with a string stdoutContains and default timeout
    // when: the cli block parses
    // then: the string is normalized to an array and the default timeout applies
    const parsed = parseCli({
      command: ['node', 'cli.js'],
      cases: [
        {
          name: 'version',
          args: ['--version'],
          expect: { exitCode: 0, stdoutContains: '1.0.0' }
        }
      ]
    });
    expect(parsed.timeoutMs).toBe(30000);
    expect(parsed.cases[0]?.expect.stdoutContains).toEqual(['1.0.0']);
    expect(parsed.cases[0]?.expect.stderrEmpty).toBe(false);
  });

  it('when the command is a shell string, should refuse it', () => {
    // given: a command written as one shell string
    // when: the cli block parses
    // then: it is refused as a corrupt config
    expect(() => parseCli({ command: 'node cli.js', cases: [VALID_CASE] })).toThrowError(
      /argument array/
    );
  });

  it('when a case name repeats, should refuse the duplicate', () => {
    // given: two cases with the same name
    // when: the cli block parses
    // then: the duplicate is refused
    expect(() =>
      parseCli({
        command: ['node', 'cli.js'],
        cases: [VALID_CASE, { ...VALID_CASE }]
      })
    ).toThrowError(/duplicate name/);
  });

  it('when a case has no expectation, should refuse it', () => {
    // given: a case whose expect object is empty
    // when: the cli block parses
    // then: the refusal names the missing expectations
    expect(() =>
      parseCli({
        command: ['node', 'cli.js'],
        cases: [{ name: 'empty', args: [], expect: {} }]
      })
    ).toThrowError(/must set exitCode/);
  });

  it('when cases exist without a command, should refuse them', () => {
    // given: a case set with no command prefix
    // when: the cli block parses
    // then: the missing command is refused
    expect(() => parseCli({ cases: [VALID_CASE] })).toThrowError(/cli.command must be a non-empty/);
  });

  it('when a JSON path is invalid, should refuse it', () => {
    // given: an invalid stdoutJsonPath
    // when: the cli block parses
    // then: the path is refused before any run
    expect(() =>
      parseCli({
        command: ['node', 'cli.js'],
        cases: [
          {
            name: 'bad-path',
            args: [],
            expect: { stdoutJsonPath: { path: '$', equals: 'x' } }
          }
        ]
      })
    ).toThrowError(/dotted or indexed JSON path/);
  });

  it('when the timeout or exit code is out of range, should refuse it', () => {
    // given: a timeout over 120000 and an exit code over 255
    // when: each config parses
    // then: both are refused with their bounds
    expect(() =>
      parseCli({ command: ['node', 'cli.js'], timeoutMs: 120001, cases: [VALID_CASE] })
    ).toThrowError(/timeoutMs/);
    expect(() =>
      parseCli({
        command: ['node', 'cli.js'],
        cases: [{ ...VALID_CASE, expect: { exitCode: 256 } }]
      })
    ).toThrowError(/exitCode/);
  });

  it('when stderrEmpty is not a boolean, should refuse it', () => {
    // given: stderrEmpty written as a string
    // when: the cli block parses
    // then: the type error is refused
    expect(() =>
      parseCli({
        command: ['node', 'cli.js'],
        cases: [{ ...VALID_CASE, expect: { exitCode: 0, stderrEmpty: 'yes' } }]
      })
    ).toThrowError(/stderrEmpty/);
  });
});

describe('(integration) the real quality config file carries the cli block', () => {
  it('when config.json declares cases, should load them through loadQualityConfig', () => {
    // given: a project config file with a cli block
    // when: the quality config loads from disk
    // then: the command, timeout and case are present
    const loaded = config({
      command: ['node', 'bin/cli.js'],
      timeoutMs: 45000,
      cases: [
        {
          name: 'json-ok',
          args: ['status', '--json'],
          expect: {
            exitCode: 0,
            stdoutJsonPath: { path: 'data.ok', equals: true },
            stderrEmpty: true
          }
        }
      ]
    });
    expect(loaded.cli.command).toEqual(['node', 'bin/cli.js']);
    expect(loaded.cli.timeoutMs).toBe(45000);
    expect(loaded.cli.cases[0]?.expect.stdoutJsonPath).toEqual({
      path: 'data.ok',
      equals: 'true'
    });
    expect(loaded.cli.cases[0]?.expect.stderrEmpty).toBe(true);
  });
});
