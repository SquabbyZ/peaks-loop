// tests/unit/services/quality/quality-cli-config-branches.test.ts
//
// Branch coverage for the `cli` quality config parser: every malformed shape
// and out-of-range value is refused with the offending field path, while every
// documented default and coercion keeps its contract.
//
// Dimensions covered:
//   - behavior:    accept/refuse decisions for every field and bound
//   - render:      parsed object shape and error message text
//   - a11y:        refusal code/name and human-readable messages
//   - integration: omitted — the parser is pure and touches no fs/process state

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { DEFAULT_CLI, parseCli } from '~/src/services/quality/quality-cli-config.js';
import { QualityInputError } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/quality-cli-config-branches.test.ts',
  ['behavior', 'render', 'a11y'],
  [{ dim: 'integration', reason: 'parseCli is a pure parser with no fs/process boundary' }]
);

const VALID_CASE = {
  name: 'help',
  args: ['--help'],
  expect: { exitCode: 0 }
};

function errorOf(fn: () => unknown): QualityInputError {
  try {
    fn();
  } catch (error) {
    if (error instanceof QualityInputError) return error;
    throw error;
  }
  throw new Error('expected QualityInputError');
}

function expectCorrupt(fn: () => unknown, message: RegExp): QualityInputError {
  const error = errorOf(fn);
  expect(error.code).toBe('QUALITY_CONFIG_CORRUPT');
  expect(error.message).toMatch(message);
  return error;
}

function withCase(overrides: Record<string, unknown>): unknown {
  return { command: ['node', 'cli.js'], cases: [{ ...VALID_CASE, ...overrides }] };
}

describe('(behavior) parseCli accepts defaults, arrays and coercions', () => {
  it('when the value is undefined, should return the shared default config', () => {
    // given: no cli block
    // when: parseCli is called
    // then: the documented defaults are returned
    expect(parseCli(undefined)).toEqual(DEFAULT_CLI);
    expect(parseCli(undefined)).toBe(DEFAULT_CLI);
  });

  it('when all cli fields are present, should parse every list and expectation form', () => {
    // given: a complete cli block with all expectation keys
    // when: parseCli runs
    // then: every value is retained and coerced as documented
    const parsed = parseCli({
      command: ['node', 'cli.js'],
      timeoutMs: 120000,
      cases: [
        {
          name: 'All_1.0-a',
          args: ['a', 'b'],
          expect: {
            exitCode: 0,
            stdoutContains: ['out', 'put'],
            stdoutNotContains: 'bad',
            stdoutJsonPath: { path: 'data.ok', equals: true },
            stderrContains: ['warn'],
            stderrEmpty: true
          }
        }
      ]
    });
    expect(parsed.command).toEqual(['node', 'cli.js']);
    expect(parsed.timeoutMs).toBe(120000);
    expect(parsed.cases[0]).toEqual({
      name: 'All_1.0-a',
      args: ['a', 'b'],
      expect: {
        exitCode: 0,
        stdoutContains: ['out', 'put'],
        stdoutNotContains: ['bad'],
        stdoutJsonPath: { path: 'data.ok', equals: 'true' },
        stderrContains: ['warn'],
        stderrEmpty: true
      }
    });
  });

  it('when numeric and boolean equals values are given, should stringify them', () => {
    // given: jsonPath expectations with number and boolean equals
    // when: parseCli runs
    // then: both become their string form
    const numeric = parseCli({
      command: ['node'],
      cases: [
        {
          name: 'n',
          expect: { stdoutJsonPath: { path: 'items[0].count', equals: 42 } }
        }
      ]
    });
    const boolean = parseCli({
      command: ['node'],
      cases: [
        {
          name: 'b',
          expect: { stdoutJsonPath: { path: 'ok', equals: false } }
        }
      ]
    });
    expect(numeric.cases[0]?.expect.stdoutJsonPath?.equals).toBe('42');
    expect(boolean.cases[0]?.expect.stdoutJsonPath?.equals).toBe('false');
  });

  it('when optional fields are omitted, should default command, timeout, args and expectations', () => {
    // given: a custom timeout boundary of 1ms and a case without args or exitCode
    // when: parseCli runs
    // then: empty arrays and null/false defaults are used
    const parsed = parseCli({
      command: ['node'],
      timeoutMs: 1,
      cases: [{ name: 'x', expect: { stdoutContains: ['yes'] } }]
    });
    expect(parsed.timeoutMs).toBe(1);
    expect(parsed.cases[0]).toEqual({
      name: 'x',
      args: [],
      expect: {
        exitCode: null,
        stdoutContains: ['yes'],
        stdoutNotContains: [],
        stdoutJsonPath: null,
        stderrContains: [],
        stderrEmpty: false
      }
    });
    expect(parseCli({ command: ['node'] })).toEqual({
      command: ['node'],
      timeoutMs: 30000,
      cases: []
    });
    expect(parseCli({})).toEqual(DEFAULT_CLI);
  });

  it('when each single expectation is set, should accept every truthy expectation branch', () => {
    // given: one case per expectation kind
    // when: parseCli runs
    // then: each is accepted without refusal
    const expectations: Record<string, unknown>[] = [
      { exitCode: 1 },
      { stdoutContains: ['a'] },
      { stdoutNotContains: ['b'] },
      { stdoutJsonPath: { path: 'ok', equals: 'x' } },
      { stderrContains: ['c'] },
      { stderrEmpty: true }
    ];
    for (const [index, expectation] of expectations.entries()) {
      const parsed = parseCli({
        command: ['node'],
        cases: [{ name: `case-${String(index)}`, expect: expectation }]
      });
      expect(parsed.cases).toHaveLength(1);
    }
  });
});

describe('(behavior) parseCli refuses malformed values', () => {
  it('when the root is not an object, should refuse null, arrays and scalars', () => {
    // given: invalid cli root values
    // when: parseCli runs on each
    // then: each is refused as a non-object
    for (const root of [null, [], 'x', 3]) {
      expectCorrupt(() => parseCli(root), /config\.cli must be an object/);
    }
  });

  it('when command is missing, empty or malformed, should refuse each shape', () => {
    // given: absent, string, empty, overlong, non-string and empty-argument commands
    // when: parseCli runs on each
    // then: each refusal names cli.command
    expectCorrupt(
      () => parseCli({ command: 'node cli.js', cases: [VALID_CASE] }),
      /non-empty argument array/
    );
    expectCorrupt(() => parseCli({ command: [], cases: [VALID_CASE] }), /non-empty argument array/);
    expectCorrupt(
      () => parseCli({ command: Array.from({ length: 65 }, () => 'a') }),
      /at most 64 arguments/
    );
    expectCorrupt(
      () => parseCli({ command: ['node', 7] }),
      /cli\.command\[1\] must be a non-empty string/
    );
    expectCorrupt(
      () => parseCli({ command: ['   '] }),
      /cli\.command\[0\] must be a non-empty string/
    );
    expectCorrupt(
      () => parseCli({ command: ['a'.repeat(4097)] }),
      /cli\.command\[0\] must be at most 4096 characters/
    );
  });

  it('when timeoutMs is out of bounds or wrong-typed, should refuse it', () => {
    // given: zero, fractional, string and over-max timeouts
    // when: parseCli runs on each
    // then: each refusal names the allowed integer range
    for (const timeoutMs of [0, 1.5, '100', 120001]) {
      expectCorrupt(
        () => parseCli({ command: ['node'], timeoutMs }),
        /cli\.timeoutMs must be an integer between 1 and 120000/
      );
    }
  });

  it('when cases are not an array, too many or have a bad entry, should refuse them', () => {
    // given: a non-array, 51 entries, a null entry and an invalid case name
    // when: parseCli runs on each
    // then: each refusal names the cases field
    expectCorrupt(() => parseCli({ command: ['node'], cases: 'x' }), /cli\.cases must be an array/);
    expectCorrupt(
      () => parseCli({ command: ['node'], cases: Array.from({ length: 51 }, () => null) }),
      /at most 50 cases/
    );
    expectCorrupt(
      () => parseCli({ command: ['node'], cases: [null] }),
      /cli\.cases\[0\] must be an object/
    );
    for (const name of ['', ' '.repeat(2), 'a'.repeat(65)]) {
      expectCorrupt(() => parseCli(withCase({ name })), /cli\.cases\[0\]\.name/);
    }
    for (const name of ['-bad', 'has space', 'a/b']) {
      expectCorrupt(() => parseCli(withCase({ name })), /must match/);
    }
  });

  it('when a case has no expectation object, should refuse it', () => {
    // given: a case with undefined and with non-object expectations
    // when: parseCli runs on each
    // then: the refusal names cli.cases[0].expect
    expectCorrupt(
      () => parseCli({ command: ['node'], cases: [{ name: 'x' }] }),
      /cli\.cases\[0\]\.expect must set at least one expectation/
    );
    for (const expect of [null, [], 'x']) {
      expectCorrupt(
        () => parseCli(withCase({ expect })),
        /cli\.cases\[0\]\.expect must be an object/
      );
    }
  });

  it('when an expectation object is empty, should refuse it', () => {
    // given: an expectation object with no keys
    // when: parseCli runs
    // then: the refusal lists the possible expectation keys
    expectCorrupt(
      () => parseCli(withCase({ expect: { stderrEmpty: false } })),
      /must set exitCode, stdoutContains/
    );
  });

  it('when expectation values have the wrong type, should refuse each field', () => {
    // given: bad exitCode, list, jsonPath and stderrEmpty values
    // when: parseCli runs on each
    // then: each refusal names the offending field
    for (const exitCode of [-1, 256, 1.5, '0']) {
      expectCorrupt(
        () => parseCli(withCase({ expect: { exitCode } })),
        /cli\.cases\[0\]\.expect\.exitCode must be an integer between 0 and 255/
      );
    }
    expectCorrupt(
      () => parseCli(withCase({ expect: { stdoutContains: 5 } })),
      /stdoutContains must be a string or an array of strings/
    );
    expectCorrupt(
      () => parseCli(withCase({ expect: { stdoutContains: Array(21).fill('a') } })),
      /stdoutContains must have at most 20 entries/
    );
    expectCorrupt(
      () => parseCli(withCase({ expect: { stdoutContains: [''] } })),
      /stdoutContains\[0\] must be a non-empty string/
    );
    expectCorrupt(
      () => parseCli(withCase({ expect: { stdoutNotContains: ['x'.repeat(1025)] } })),
      /stdoutNotContains\[0\] must be at most 1024 characters/
    );
    expectCorrupt(
      () => parseCli(withCase({ expect: { stderrContains: 'ok', stderrEmpty: 'yes' } })),
      /stderrEmpty must be a boolean/
    );
  });

  it('when stdoutJsonPath is malformed, should refuse each part', () => {
    // given: non-object, bad path, invalid path and bad equals values
    // when: parseCli runs on each
    // then: each refusal names stdoutJsonPath
    expectCorrupt(
      () => parseCli(withCase({ expect: { stdoutJsonPath: null } })),
      /stdoutJsonPath must be an object/
    );
    expectCorrupt(
      () => parseCli(withCase({ expect: { stdoutJsonPath: { path: '', equals: 'x' } } })),
      /stdoutJsonPath\.path must be a non-empty string/
    );
    expectCorrupt(
      () =>
        parseCli(withCase({ expect: { stdoutJsonPath: { path: 'x'.repeat(1025), equals: 'x' } } })),
      /stdoutJsonPath\.path must be at most 1024 characters/
    );
    expectCorrupt(
      () => parseCli(withCase({ expect: { stdoutJsonPath: { path: '$', equals: 'x' } } })),
      /dotted or indexed JSON path/
    );
    expectCorrupt(
      () => parseCli(withCase({ expect: { stdoutJsonPath: { path: 'ok', equals: null } } })),
      /stdoutJsonPath\.equals must be a string, number or boolean/
    );
  });

  it('when case args are malformed, should refuse each shape', () => {
    // given: non-array, overlong, non-string, empty and overlong argument values
    // when: parseCli runs on each
    // then: each refusal names the args field and index
    expectCorrupt(
      () => parseCli(withCase({ args: 'x' })),
      /cli\.cases\[0\]\.args must be an argument array/
    );
    expectCorrupt(
      () => parseCli(withCase({ args: Array.from({ length: 65 }, () => 'a') })),
      /args must have at most 64 arguments/
    );
    expectCorrupt(() => parseCli(withCase({ args: [7] })), /args\[0\] must be a non-empty string/);
    expectCorrupt(() => parseCli(withCase({ args: [''] })), /args\[0\] must be a non-empty string/);
    expectCorrupt(
      () => parseCli(withCase({ args: ['a'.repeat(4097)] })),
      /args\[0\] must be at most 4096 characters/
    );
  });

  it('when cases are declared without a command or repeat a name, should refuse them', () => {
    // given: cases with no command and two cases sharing a name
    // when: parseCli runs on each
    // then: both are refused
    expectCorrupt(() => parseCli({ cases: [VALID_CASE] }), /must be a non-empty argument array/);
    expectCorrupt(
      () => parseCli({ command: ['node'], cases: [VALID_CASE, { ...VALID_CASE }] }),
      /duplicate name: help/
    );
  });
});

describe('(render) and (a11y) parsed shapes and refusals are stable', () => {
  it('when a refusal is thrown, should carry the structured code and readable message', () => {
    // given: a malformed command written as a shell string
    // when: parseCli throws
    // then: the QualityInputError carries the corrupt code and message
    const error = expectCorrupt(
      () => parseCli({ command: 'node cli.js' }),
      /cli\.command must be a non-empty argument array/
    );
    expect(error).toBeInstanceOf(QualityInputError);
    expect(error.name).toBe('QualityInputError');
    expect(error.message).toBe(
      'cli.command must be a non-empty argument array, not a shell string'
    );
  });

  it('when a valid config parses, should expose exactly command, timeoutMs and cases', () => {
    // given: a minimal valid cli block
    // when: parseCli runs
    // then: the returned object has the three documented keys
    const parsed = parseCli({ command: ['node'] });
    expect(Object.keys(parsed).sort()).toEqual(['cases', 'command', 'timeoutMs']);
  });
});
