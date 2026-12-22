// tests/unit/services/quality/quality-side-effects-config-branches.test.ts
//
// Branch coverage for the side-effect probe config parser: root/probe shapes,
// defaults, expectation variants, JSON-path equality values, command array
// limits, probe-name uniqueness and every refusal message.
//
// Dimensions covered: behavior, render, a11y.
// Omitted: integration — this module parses a value in memory; the file-backed
// config read lives in the existing side-effects-config test.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { parseSideEffects } from '../../../../src/services/quality/quality-side-effects-config.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/quality-side-effects-config-branches.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason:
        'the parser is pure; file-backed config loading is covered by side-effects-config.test.ts'
    }
  ]
);

function httpProbe(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { kind: 'http', name: 'order', urlEnv: 'ORDER_URL', expect: { status: 200 }, ...over };
}

function commandProbe(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'command',
    name: 'cmd',
    command: ['redis-cli', 'GET', 'k'],
    expect: { exitCode: 0 },
    ...over
  };
}

function refusalMessage(value: unknown): string {
  try {
    parseSideEffects(value);
  } catch (error: unknown) {
    const typed = error as QualityInputError;
    expect(typed.code).toBe('QUALITY_CONFIG_CORRUPT');
    return typed.message;
  }
  throw new Error('expected the config parser to refuse');
}

function httpRefusal(probe: Record<string, unknown>): string {
  return refusalMessage({ probes: [probe] });
}

function commandRefusal(probe: Record<string, unknown>): string {
  return refusalMessage({ probes: [probe] });
}

function firstProbe(value: unknown): unknown {
  return parseSideEffects(value).probes[0];
}

describe('(behavior) root and probe-list guards', () => {
  it('when the config value is undefined, should default to an empty probe list', () => {
    // given: undefined instead of a sideEffects block
    // when: the parser runs
    // then: the documented empty default is returned
    expect(parseSideEffects(undefined)).toEqual({ probes: [] });
  });

  it('when the root value is null, an array or a primitive, should refuse config.sideEffects', () => {
    // given: non-object root values
    // when: the parser runs for each
    // then: each is refused as not an object with the config path
    for (const value of [null, [], 'text', 42]) {
      expect(refusalMessage(value)).toBe('config.sideEffects must be an object');
    }
  });

  it('when probes is absent or undefined, should return an empty probe list', () => {
    // given: a root object with no probes key and one with undefined
    // when: the parser runs
    // then: both return an empty list
    expect(parseSideEffects({})).toEqual({ probes: [] });
    expect(parseSideEffects({ probes: undefined })).toEqual({ probes: [] });
  });

  it('when probes is not an array, should refuse it', () => {
    // given: string, object and number probes values
    // when: the parser runs
    // then: each is refused with the probes-array message
    for (const probes of ['x', {}, 7]) {
      expect(refusalMessage({ probes })).toBe('sideEffects.probes must be an array');
    }
  });

  it('when a probe entry is not an object, should refuse it', () => {
    // given: null, array and string probe entries
    // when: the parser runs
    // then: each is refused with the indexed object message
    for (const entry of [null, [], 'probe']) {
      expect(refusalMessage({ probes: [entry] })).toBe('sideEffects.probes[0] must be an object');
    }
  });

  it('when a probe kind is missing, blank or not a string, should refuse it as a non-empty string', () => {
    // given: probes with no kind, a blank kind and a numeric kind
    // when: the parser runs
    // then: each is refused with the kind path
    for (const kind of [undefined, '   ', 7]) {
      expect(refusalMessage({ probes: [{ kind }] })).toBe(
        'sideEffects.probes[0].kind must be a non-empty string'
      );
    }
  });

  it('when the probe kind is unknown, should name the two supported kinds', () => {
    // given: a grpc probe kind
    // when: the parser runs
    // then: the refusal names http and command
    expect(refusalMessage({ probes: [{ kind: 'grpc', name: 'a' }] })).toBe(
      'sideEffects.probes[0].kind must be http or command'
    );
  });

  it('when a probe name is missing or too long, should refuse it', () => {
    // given: a blank name and a name one character over the cap
    // when: the parser runs
    // then: the blank name fails non-empty and the long name fails the cap
    expect(httpRefusal(httpProbe({ name: ' ' }))).toBe(
      'sideEffects.probes[0].name must be a non-empty string'
    );
    expect(httpRefusal(httpProbe({ name: 'a'.repeat(129) }))).toBe(
      'sideEffects.probes[0].name must be at most 128 characters'
    );
  });

  it('when urlEnv is blank or not an environment variable name, should refuse it', () => {
    // given: a value literal, a leading-digit name and a URL
    // when: the parser runs
    // then: each is refused as an environment variable name
    expect(httpRefusal(httpProbe({ urlEnv: '' }))).toBe(
      'sideEffects.probes[0].urlEnv must be a non-empty string'
    );
    for (const urlEnv of ['1URL', 'https://example.test', 'A-URL']) {
      expect(httpRefusal(httpProbe({ urlEnv }))).toBe(
        'sideEffects.probes[0].urlEnv must be an environment variable name, not a value or a secret'
      );
    }
  });

  it('when the http method is lowercase, should normalize it to uppercase HEAD', () => {
    // given: an http probe declaring head in lowercase
    // when: the parser runs
    // then: the parsed method is HEAD
    expect(firstProbe({ probes: [httpProbe({ method: 'head' })] })).toMatchObject({
      method: 'HEAD'
    });
  });

  it('when the http method is unsupported or non-string, should refuse it', () => {
    // given: a POST method and a numeric method
    // when: the parser runs
    // then: POST fails the read-only rule and the number fails the string check
    expect(httpRefusal(httpProbe({ method: 'POST' }))).toBe(
      'sideEffects.probes[0].method must be GET or HEAD; a side-effect probe is read-only'
    );
    expect(httpRefusal(httpProbe({ method: 7 }))).toBe(
      'sideEffects.probes[0].method must be a non-empty string'
    );
  });

  it('when timeout is omitted it should default, and explicit bounds should be accepted or refused', () => {
    // given: omitted, 1, 120000, 0.5, 120001 and string timeouts
    // when: the parser runs for each
    // then: omitted defaults to 30000, endpoints parse, others are refused
    expect(firstProbe({ probes: [httpProbe({ timeoutMs: undefined })] })).toMatchObject({
      timeoutMs: 30000
    });
    expect(firstProbe({ probes: [httpProbe({ timeoutMs: 1 })] })).toMatchObject({ timeoutMs: 1 });
    expect(firstProbe({ probes: [httpProbe({ timeoutMs: 120_000 })] })).toMatchObject({
      timeoutMs: 120_000
    });
    for (const timeoutMs of [0.5, 120_001, '5']) {
      expect(httpRefusal(httpProbe({ timeoutMs }))).toBe(
        'sideEffects.probes[0].timeoutMs must be an integer between 1 and 120000'
      );
    }
  });
});

describe('(behavior) expectation variants', () => {
  it('when an http probe omits expect, should refuse the empty expectation', () => {
    // given: an http probe without an expect key
    // when: the parser runs
    // then: it refuses because no comparison could be judged
    expect(httpRefusal(httpProbe({ expect: undefined }))).toBe(
      'sideEffects.probes[0].expect must set status, jsonPath or both'
    );
  });

  it('when an http expectation is not an object, should refuse it', () => {
    // given: string, array and null expectations
    // when: the parser runs
    // then: each is refused as an object
    for (const expectation of ['x', [], null]) {
      expect(httpRefusal(httpProbe({ expect: expectation }))).toBe(
        'sideEffects.probes[0].expect must be an object'
      );
    }
  });

  it('when an http expectation sets only status or only jsonPath, should fill the other with null', () => {
    // given: a status-only expectation and a jsonPath-only expectation
    // when: the parser runs
    // then: omitted halves become null while supplied values survive
    expect(firstProbe({ probes: [httpProbe({ expect: { status: 204 } })] })).toMatchObject({
      expect: { status: 204, jsonPath: null }
    });
    expect(
      firstProbe({
        probes: [httpProbe({ expect: { jsonPath: { path: 'items[0].id', equals: 7 } } })]
      })
    ).toMatchObject({ expect: { status: null, jsonPath: { path: 'items[0].id', equals: '7' } } });
  });

  it('when an http status is out of range or non-integer, should refuse it', () => {
    // given: status 99, 600 and 200.5
    // when: the parser runs
    // then: each is refused with the 100..599 range message
    for (const status of [99, 600, 200.5]) {
      expect(httpRefusal(httpProbe({ expect: { status } }))).toBe(
        'sideEffects.probes[0].expect.status must be an integer between 100 and 599'
      );
    }
  });

  it('when a jsonPath expectation is not an object or has a bad path, should refuse it', () => {
    // given: a string jsonPath, a missing path and malformed paths
    // when: the parser runs
    // then: each is refused with the matching message
    expect(httpRefusal(httpProbe({ expect: { jsonPath: 'items[0]' } }))).toBe(
      'sideEffects.probes[0].expect.jsonPath must be an object'
    );
    expect(httpRefusal(httpProbe({ expect: { jsonPath: { equals: 'x' } } }))).toBe(
      'sideEffects.probes[0].expect.jsonPath.path must be a non-empty string'
    );
    for (const path of ['$', 'items[']) {
      expect(httpRefusal(httpProbe({ expect: { jsonPath: { path, equals: 'x' } } }))).toBe(
        'sideEffects.probes[0].expect.jsonPath.path must be a dotted or indexed JSON path such as items[0].status'
      );
    }
  });

  it('when equals is a boolean or number, should stringify it and accept valid finite values', () => {
    // given: jsonPath expectations with string, boolean and numeric equals values
    // when: the parser runs
    // then: each value is accepted and non-strings serialize to their string form
    expect(
      firstProbe({
        probes: [httpProbe({ expect: { jsonPath: { path: 'state', equals: 'ready' } } })]
      })
    ).toMatchObject({ expect: { jsonPath: { equals: 'ready' } } });
    expect(
      firstProbe({ probes: [httpProbe({ expect: { jsonPath: { path: 'ok', equals: true } } })] })
    ).toMatchObject({ expect: { jsonPath: { equals: 'true' } } });
    expect(
      firstProbe({
        probes: [httpProbe({ expect: { jsonPath: { path: 'items[0].count', equals: 0 } } })]
      })
    ).toMatchObject({ expect: { jsonPath: { equals: '0' } } });
  });

  it('when equals is null, an object or a non-finite number, should refuse it', () => {
    // given: null, object, array, NaN and Infinity equals values
    // when: the parser runs
    // then: each is refused as not string/number/boolean
    for (const equals of [null, {}, [], Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(httpRefusal(httpProbe({ expect: { jsonPath: { path: 'value', equals } } }))).toBe(
        'sideEffects.probes[0].expect.jsonPath.equals must be a string, number or boolean'
      );
    }
  });

  it('when a command expectation is omitted or not an object, should refuse it', () => {
    // given: a command probe with undefined and string expectations
    // when: the parser runs
    // then: undefined reaches the empty-expectation refusal and a string is rejected as an object
    expect(commandRefusal(commandProbe({ expect: undefined }))).toBe(
      'sideEffects.probes[0].expect must set exitCode, stdoutJsonPath, stdoutContains or a combination'
    );
    expect(commandRefusal(commandProbe({ expect: 'yes' }))).toBe(
      'sideEffects.probes[0].expect must be an object'
    );
  });

  it('when a command expectation sets only one field, should leave the other two null', () => {
    // given: exitCode-only, stdoutContains-only and stdoutJsonPath-only expectations
    // when: the parser runs
    // then: only the supplied field is non-null
    expect(firstProbe({ probes: [commandProbe({ expect: { exitCode: 255 } })] })).toMatchObject({
      expect: { exitCode: 255, stdoutJsonPath: null, stdoutContains: null }
    });
    expect(
      firstProbe({ probes: [commandProbe({ expect: { stdoutContains: ' ok ' } })] })
    ).toMatchObject({ expect: { exitCode: null, stdoutJsonPath: null, stdoutContains: 'ok' } });
    expect(
      firstProbe({
        probes: [commandProbe({ expect: { stdoutJsonPath: { path: 'rows[0]', equals: false } } })]
      })
    ).toMatchObject({
      expect: {
        exitCode: null,
        stdoutJsonPath: { path: 'rows[0]', equals: 'false' },
        stdoutContains: null
      }
    });
  });

  it('when exitCode is out of range or non-integer, should refuse it', () => {
    // given: exit codes -1, 256 and 1.5
    // when: the parser runs
    // then: each is refused with the 0..255 range message
    for (const exitCode of [-1, 256, 1.5]) {
      expect(commandRefusal(commandProbe({ expect: { exitCode } }))).toBe(
        'sideEffects.probes[0].expect.exitCode must be an integer between 0 and 255'
      );
    }
  });

  it('when stdoutContains is over the length cap, should refuse it at 1025 but accept 1024', () => {
    // given: a 1025-character and a 1024-character expected substring
    // when: the parser runs
    // then: the longer is refused and the boundary length is preserved
    expect(commandRefusal(commandProbe({ expect: { stdoutContains: 'x'.repeat(1025) } }))).toBe(
      'sideEffects.probes[0].expect.stdoutContains must be at most 1024 characters'
    );
    expect(
      firstProbe({ probes: [commandProbe({ expect: { stdoutContains: 'x'.repeat(1024) } })] })
    ).toMatchObject({ expect: { stdoutContains: 'x'.repeat(1024) } });
  });
});

describe('(behavior) command arrays and probe-list limits', () => {
  it('when a command is not a non-empty array, should refuse shell strings and empty lists', () => {
    // given: a shell string, an empty array, an object and null
    // when: the parser runs
    // then: each is refused as an argument array
    for (const command of ['redis-cli GET k', [], {}, null]) {
      expect(commandRefusal(commandProbe({ command }))).toBe(
        'sideEffects.probes[0].command must be a non-empty argument array, not a shell string'
      );
    }
  });

  it('when a command exceeds the argument count cap, should accept 64 and refuse 65', () => {
    // given: 64 and 65 declared arguments
    // when: the parser runs
    // then: 64 parses and 65 is refused with the cap message
    expect(
      firstProbe({
        probes: [commandProbe({ command: Array.from({ length: 64 }, (_, i) => `a${i}`) })]
      })
    ).toMatchObject({ kind: 'command' });
    expect(
      commandRefusal(commandProbe({ command: Array.from({ length: 65 }, (_, i) => `a${i}`) }))
    ).toBe('sideEffects.probes[0].command must have at most 64');
  });

  it('when a command argument is blank or too long, should refuse it', () => {
    // given: a blank argument and a 4097-character argument
    // when: the parser runs
    // then: each is refused with its indexed message
    expect(commandRefusal(commandProbe({ command: ['  '] }))).toBe(
      'sideEffects.probes[0].command[0] must be a non-empty string'
    );
    expect(commandRefusal(commandProbe({ command: ['a'.repeat(4097)] }))).toBe(
      'sideEffects.probes[0].command[0] must be at most 4096 characters'
    );
  });

  it('when the probe list holds 50 probes, should accept it and refuse 51', () => {
    // given: 50 and 51 uniquely-named probes
    // when: the parser runs
    // then: 50 parses and 51 is refused with the maximum
    const make = (count: number): unknown[] =>
      Array.from({ length: count }, (_, index) =>
        httpProbe({ name: `probe-${index}`, urlEnv: `URL_${index}` })
      );
    expect(parseSideEffects({ probes: make(50) }).probes).toHaveLength(50);
    expect(refusalMessage({ probes: make(51) })).toBe('sideEffects.probes must have at most 50');
  });

  it('when two probes share a name, should refuse the duplicate after parsing', () => {
    // given: two http probes with the same trimmed name
    // when: the parser runs
    // then: the duplicate is refused
    expect(
      refusalMessage({
        probes: [
          httpProbe({ name: 'same', urlEnv: 'A_URL' }),
          httpProbe({ name: ' same ', urlEnv: 'B_URL' })
        ]
      })
    ).toBe('sideEffects.probes has a duplicate name: same');
  });
});

describe('(render) parsed probe shapes', () => {
  it('when a full http probe is given, should trim the name and preserve expectation data', () => {
    // given: an http probe with padded name, lowercase method, timeout and both expectations
    // when: the parser runs
    // then: the parsed probe has trimmed, normalized and preserved fields
    expect(
      firstProbe({
        probes: [
          {
            kind: 'http',
            name: '  queue-depth  ',
            urlEnv: ' QUEUE_URL ',
            method: 'head',
            timeoutMs: 5000,
            expect: { status: 200, jsonPath: { path: '$.items[0].id', equals: true } }
          }
        ]
      })
    ).toEqual({
      kind: 'http',
      name: 'queue-depth',
      urlEnv: 'QUEUE_URL',
      method: 'HEAD',
      timeoutMs: 5000,
      expect: { status: 200, jsonPath: { path: '$.items[0].id', equals: 'true' } }
    });
  });

  it('when a full command probe is given, should trim its arguments and carry all three expectations', () => {
    // given: a command probe with padded arguments, all three expectations and a timeout
    // when: the parser runs
    // then: arguments are trimmed and expectations are preserved
    expect(
      firstProbe({
        probes: [
          {
            kind: 'command',
            name: 'order-row',
            command: [' psql ', ' -t ', '-c', 'select 1'],
            timeoutMs: 7500,
            expect: {
              exitCode: 0,
              stdoutJsonPath: { path: 'rows[0].ok', equals: true },
              stdoutContains: 'ok'
            }
          }
        ]
      })
    ).toEqual({
      kind: 'command',
      name: 'order-row',
      command: ['psql', '-t', '-c', 'select 1'],
      timeoutMs: 7500,
      expect: {
        exitCode: 0,
        stdoutJsonPath: { path: 'rows[0].ok', equals: 'true' },
        stdoutContains: 'ok'
      }
    });
  });
});

describe('(a11y) corruption error surface', () => {
  it('when a malformed probe is refused, should carry the quality config error name, code and field path', () => {
    // given: an http probe missing both urlEnv and a usable expect
    // when: the parser throws
    // then: the error is a QualityInputError with the corrupt code and field path
    let caught: unknown;
    try {
      parseSideEffects({ probes: [httpProbe({ urlEnv: undefined })] });
    } catch (error: unknown) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(QualityInputError);
    const typed = caught as QualityInputError;
    expect(typed.name).toBe('QualityInputError');
    expect(typed.code).toBe('QUALITY_CONFIG_CORRUPT');
    expect(typed.message).toContain('sideEffects.probes[0].urlEnv');
  });
});
