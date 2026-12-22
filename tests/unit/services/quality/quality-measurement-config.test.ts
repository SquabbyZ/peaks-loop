// tests/unit/services/quality/quality-measurement-config.test.ts
//
// Config parsing for the slice-D measurements: API latency endpoints, web
// performance budgets and the OpenAPI contract section. Missing fields take
// documented defaults; malformed input is a refusal, never a silent default.
//
// Dimensions: behavior, render, a11y. Omitted: integration — pure in-memory
// parsers with no filesystem or network boundary.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  DEFAULT_API_LATENCY,
  DEFAULT_CONTRACT,
  DEFAULT_WEB_PERF,
  parseApiLatency,
  parseContract,
  parseWebPerf
} from '../../../../src/services/quality/quality-measurement-config.js';
import { QualityInputError } from '../../../../src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/quality-measurement-config.test.ts',
  ['behavior', 'render', 'a11y'],
  [{ dim: 'integration', reason: 'pure in-memory parsers with no filesystem or network boundary' }]
);

function corrupt(fn: () => unknown): QualityInputError {
  try {
    fn();
  } catch (error) {
    if (error instanceof QualityInputError) return error;
    throw error;
  }
  throw new Error('expected QualityInputError');
}

function expectCorrupt(fn: () => unknown, pattern: RegExp): void {
  const error = corrupt(fn);
  expect(error.code).toBe('QUALITY_CONFIG_CORRUPT');
  expect(error.message).toMatch(pattern);
}

const ENDPOINT = {
  id: 'health',
  method: 'GET',
  path: '/ok',
  baseUrlEnv: 'API_URL',
  p95BudgetMs: 100,
  p99BudgetMs: 200,
  minSamples: 5,
  maxErrorRate: 0.01,
  timeoutMs: 1000,
  warmup: 2
};

function apiWith(overrides: Record<string, unknown> = {}): unknown {
  return { endpoints: [{ ...ENDPOINT, ...overrides }] };
}

const VALID_BUDGETS = { lcpMs: 2500, cls: 0.1, tbtMs: 200, totalBytes: 500000 };

describe('(behavior) parseApiLatency', () => {
  it('when apiLatency is absent, should return the documented default object', () => {
    // given: an undefined apiLatency value
    // when: parseApiLatency runs
    // then: the shared default is returned unchanged
    expect(parseApiLatency(undefined)).toBe(DEFAULT_API_LATENCY);
    expect(DEFAULT_API_LATENCY).toEqual({ endpoints: [], connections: 10, requests: 100 });
  });

  it('when apiLatency is not an object, should refuse it', () => {
    // given: null, an array, a string and a number
    // when: parseApiLatency runs for each
    // then: each is refused with the apiLatency object message
    for (const value of [null, [], 'x', 1]) {
      expectCorrupt(() => parseApiLatency(value), /config\.apiLatency must be an object/);
    }
  });

  it('when endpoints is missing, should default to an empty list and default loads', () => {
    // given: an apiLatency object with no endpoints, connections or requests
    // when: parseApiLatency runs
    // then: the empty endpoint list and default connection/request counts apply
    expect(parseApiLatency({})).toEqual({ endpoints: [], connections: 10, requests: 100 });
  });

  it('when endpoints is not an array, should refuse it', () => {
    // given: endpoints set to null, a string, a number and an object
    // when: parseApiLatency runs for each
    // then: each is refused as a non-array
    for (const endpoints of [null, 'x', 1, {}]) {
      expectCorrupt(() => parseApiLatency({ endpoints }), /apiLatency\.endpoints must be an array/);
    }
  });

  it('when an endpoint parses, should trim strings, uppercase the method and keep defaults', () => {
    // given: one spaced endpoint with maxErrorRate 1, warmup 0 and a mobile request count
    // when: parseApiLatency runs with explicit connections and requests
    // then: strings are trimmed, the method uppercased and boundary numbers accepted
    const parsed = parseApiLatency({
      endpoints: [
        {
          ...ENDPOINT,
          id: '  health  ',
          method: ' post ',
          path: '  /ok  ',
          baseUrlEnv: ' API_URL ',
          maxErrorRate: 1,
          warmup: 0
        }
      ],
      connections: 4,
      requests: 20
    });
    expect(parsed.connections).toBe(4);
    expect(parsed.requests).toBe(20);
    expect(parsed.endpoints[0]).toEqual({
      id: 'health',
      method: 'POST',
      path: '/ok',
      baseUrlEnv: 'API_URL',
      p95BudgetMs: 100,
      p99BudgetMs: 200,
      minSamples: 5,
      maxErrorRate: 1,
      timeoutMs: 1000,
      warmup: 0
    });
  });

  it('when an endpoint is not an object, should refuse it with its index', () => {
    // given: endpoint entries that are null, an array and a string
    // when: parseApiLatency runs
    // then: each is refused naming endpoints[0]
    for (const entry of [null, [], 'x']) {
      expectCorrupt(
        () => parseApiLatency({ endpoints: [entry] }),
        /apiLatency\.endpoints\[0\] must be an object/
      );
    }
  });

  it('when an endpoint misses a required string field, should refuse it by name', () => {
    // given: endpoints each missing one of id, method, path and baseUrlEnv
    // when: parseApiLatency runs
    // then: every missing field triggers the needs-id-method-path-baseUrlEnv refusal
    for (const missing of ['id', 'method', 'path', 'baseUrlEnv']) {
      const broken: Record<string, unknown> = { ...ENDPOINT };
      delete broken[missing];
      expectCorrupt(
        () => parseApiLatency({ endpoints: [broken] }),
        /needs id, method, path and baseUrlEnv/
      );
    }
    expectCorrupt(
      () => parseApiLatency(apiWith({ baseUrlEnv: '   ' })),
      /needs id, method, path and baseUrlEnv/
    );
  });

  it('when maxErrorRate leaves 0..1 or is not a number, should refuse it', () => {
    // given: missing, negative, NaN, over-one and string error rates
    // when: parseApiLatency runs for each
    // then: negatives/NaN are non-negative refusals and over-one names the 0..1 range
    for (const maxErrorRate of [undefined, -0.1, Number.NaN, '0.1']) {
      expectCorrupt(
        () => parseApiLatency(apiWith({ maxErrorRate })),
        /apiLatency\.endpoints\[0\]\.maxErrorRate must be a non-negative number/
      );
    }
    expectCorrupt(
      () => parseApiLatency(apiWith({ maxErrorRate: 1.1 })),
      /apiLatency\.endpoints\[0\]\.maxErrorRate must be between 0 and 1/
    );
  });

  it('when an endpoint numeric field is out of range, should refuse it by field name', () => {
    // given: zero, negative, NaN and string values for each numeric endpoint field
    // when: parseApiLatency runs for each
    // then: positive fields refuse non-positive values and warmup refuses negatives
    const positiveFields = ['p95BudgetMs', 'p99BudgetMs', 'minSamples', 'timeoutMs'];
    for (const field of positiveFields) {
      for (const value of [0, -1, Number.NaN, '10']) {
        expectCorrupt(
          () => parseApiLatency(apiWith({ [field]: value })),
          new RegExp(`apiLatency\\.endpoints\\[0\\]\\.${field} must be a positive number`)
        );
      }
    }
    expectCorrupt(
      () => parseApiLatency(apiWith({ warmup: -1 })),
      /apiLatency\.endpoints\[0\]\.warmup must be a non-negative number/
    );
    expectCorrupt(
      () => parseApiLatency(apiWith({ warmup: '1' })),
      /apiLatency\.endpoints\[0\]\.warmup must be a non-negative number/
    );
  });

  it('when connections or requests is not a positive number, should refuse it', () => {
    // given: zero, negative, NaN and string values for connections and requests
    // when: parseApiLatency runs for each
    // then: each field refuses with its positive-number message
    for (const connections of [0, -1, Number.NaN, '4']) {
      expectCorrupt(
        () => parseApiLatency({ connections }),
        /apiLatency\.connections must be a positive number/
      );
    }
    for (const requests of [0, -1, Number.NaN, '20']) {
      expectCorrupt(
        () => parseApiLatency({ requests }),
        /apiLatency\.requests must be a positive number/
      );
    }
  });
});

describe('(behavior) parseWebPerf', () => {
  it('when webPerf is absent or empty, should return documented defaults', () => {
    // given: undefined and an empty webPerf object
    // when: parseWebPerf runs for each
    // then: the shared default is returned or replicated with desktop defaults
    expect(parseWebPerf(undefined)).toBe(DEFAULT_WEB_PERF);
    expect(parseWebPerf({})).toEqual({
      budgets: null,
      runs: 3,
      preset: 'desktop',
      approvedHosts: []
    });
  });

  it('when webPerf is not an object, should refuse it', () => {
    // given: null, an array, a string and a number
    // when: parseWebPerf runs for each
    // then: each is refused as a webPerf object
    for (const value of [null, [], 'x', 1]) {
      expectCorrupt(() => parseWebPerf(value), /config\.webPerf must be an object/);
    }
  });

  it('when webPerf has a valid preset, runs, hosts and budgets, should keep them', () => {
    // given: mobile preset, five runs, approved hosts and boundary-zero cls budget
    // when: parseWebPerf runs
    // then: every field is preserved with cls zero accepted
    const parsed = parseWebPerf({
      preset: 'mobile',
      runs: 5,
      approvedHosts: ['example.com', 'cdn.example.com'],
      budgets: { lcpMs: 2500, cls: 0, tbtMs: 200, totalBytes: 100000 }
    });
    expect(parsed).toEqual({
      preset: 'mobile',
      runs: 5,
      approvedHosts: ['example.com', 'cdn.example.com'],
      budgets: { lcpMs: 2500, cls: 0, tbtMs: 200, totalBytes: 100000 }
    });
  });

  it('when preset or runs is invalid, should refuse each with its own message', () => {
    // given: invalid presets and non-positive run counts
    // when: parseWebPerf runs for each
    // then: preset names desktop/mobile and runs names positive number
    for (const preset of [null, 'tablet', 1]) {
      expectCorrupt(() => parseWebPerf({ preset }), /webPerf\.preset must be desktop or mobile/);
    }
    for (const runs of [0, -1, '3', Number.NaN]) {
      expectCorrupt(() => parseWebPerf({ runs }), /webPerf\.runs must be a positive number/);
    }
  });

  it('when approvedHosts is not a string array, should refuse it', () => {
    // given: a string, an object and an array containing a number
    // when: parseWebPerf runs for each
    // then: each is refused as a string array
    for (const approvedHosts of ['example.com', {}, ['example.com', 1]]) {
      expectCorrupt(
        () => parseWebPerf({ approvedHosts }),
        /webPerf\.approvedHosts must be a string array/
      );
    }
  });

  it('when budgets is null or undefined, should stay null', () => {
    // given: webPerf with budgets null and with budgets omitted
    // when: parseWebPerf runs for each
    // then: budgets is null in both cases
    expect(parseWebPerf({ budgets: null }).budgets).toBeNull();
    expect(parseWebPerf({}).budgets).toBeNull();
  });

  it('when budgets is not an object, should refuse it', () => {
    // given: budgets as an array, a string and a number
    // when: parseWebPerf runs for each
    // then: each is refused as a budgets object
    for (const budgets of [[], 'x', 1]) {
      expectCorrupt(() => parseWebPerf({ budgets }), /webPerf\.budgets must be an object/);
    }
  });

  it('when a budget field is invalid, should refuse it by metric name', () => {
    // given: bad lcpMs, cls, tbtMs and totalBytes values
    // when: parseWebPerf runs for each
    // then: each refusal names its budget field and rule
    const positiveBudgets = ['lcpMs', 'tbtMs', 'totalBytes'];
    for (const field of positiveBudgets) {
      for (const value of [0, -1, Number.NaN, '100']) {
        expectCorrupt(
          () => parseWebPerf({ budgets: { ...VALID_BUDGETS, [field]: value } }),
          new RegExp(`webPerf\\.budgets\\.${field} must be a positive number`)
        );
      }
    }
    expectCorrupt(
      () => parseWebPerf({ budgets: { ...VALID_BUDGETS, cls: -0.01 } }),
      /webPerf\.budgets\.cls must be a non-negative number/
    );
    expectCorrupt(
      () => parseWebPerf({ budgets: { ...VALID_BUDGETS, cls: '0' } }),
      /webPerf\.budgets\.cls must be a non-negative number/
    );
  });
});

describe('(behavior) parseContract', () => {
  it('when contract is absent or empty, should return the all-null default', () => {
    // given: undefined and an empty contract object
    // when: parseContract runs for each
    // then: the shared default is returned or all four fields are null
    expect(parseContract(undefined)).toBe(DEFAULT_CONTRACT);
    expect(parseContract({})).toEqual({
      baselinePath: null,
      currentPath: null,
      baselineConfirmedBy: null,
      baselineConfirmedAt: null
    });
  });

  it('when contract is not an object, should refuse it', () => {
    // given: null, an array, a string and a number
    // when: parseContract runs for each
    // then: each is refused as a contract object
    for (const value of [null, [], 'x', 1]) {
      expectCorrupt(() => parseContract(value), /config\.contract must be an object/);
    }
  });

  it('when direct contract paths and confirmations are present, should trim them', () => {
    // given: spaced paths and confirmation fields plus whitespace-only paths
    // when: parseContract runs
    // then: non-empty strings are trimmed and whitespace-only fields become null
    expect(
      parseContract({
        baselinePath: '  base.json  ',
        currentPath: '  current.json  ',
        baselineConfirmedBy: ' alice ',
        baselineConfirmedAt: ' 2026-12-22T00:00:00.000Z '
      })
    ).toEqual({
      baselinePath: 'base.json',
      currentPath: 'current.json',
      baselineConfirmedBy: 'alice',
      baselineConfirmedAt: '2026-12-22T00:00:00.000Z'
    });
    expect(
      parseContract({
        baselinePath: '   ',
        currentPath: '   ',
        baselineConfirmedBy: '   ',
        baselineConfirmedAt: '   '
      })
    ).toEqual({
      baselinePath: null,
      currentPath: null,
      baselineConfirmedBy: null,
      baselineConfirmedAt: null
    });
  });

  it('when confirmations live in baselineConfirmation, should fall back to them', () => {
    // given: confirmation only in the nested object, a null confirmation, a primitive and an array
    // when: parseContract runs for each
    // then: nested strings are used only when the top-level fields are absent
    expect(
      parseContract({
        baselineConfirmation: { confirmedBy: ' bob ', confirmedAt: ' yesterday ' }
      })
    ).toMatchObject({ baselineConfirmedBy: 'bob', baselineConfirmedAt: 'yesterday' });
    for (const baselineConfirmation of [null, 'x', ['bob']]) {
      expect(parseContract({ baselineConfirmation })).toMatchObject({
        baselineConfirmedBy: null,
        baselineConfirmedAt: null
      });
    }
  });

  it('when top-level and nested confirmations disagree, should prefer the top level', () => {
    // given: top-level and nested confirmation values, then an empty top-level value
    // when: parseContract runs for both
    // then: a non-empty top-level string wins and an empty one falls back to the nested value
    expect(
      parseContract({
        baselineConfirmedBy: 'root',
        baselineConfirmedAt: 'root-time',
        baselineConfirmation: { confirmedBy: 'nested', confirmedAt: 'nested-time' }
      })
    ).toMatchObject({ baselineConfirmedBy: 'root', baselineConfirmedAt: 'root-time' });
    expect(
      parseContract({
        baselineConfirmedBy: '   ',
        baselineConfirmedAt: '',
        baselineConfirmation: { confirmedBy: 'nested', confirmedAt: 'nested-time' }
      })
    ).toMatchObject({ baselineConfirmedBy: 'nested', baselineConfirmedAt: 'nested-time' });
  });
});

describe('(render) parsed measurement config shapes', () => {
  it('when measurement configs parse, should expose the documented top-level and endpoint keys', () => {
    // given: minimal apiLatency, webPerf and contract objects
    // when: each parser runs
    // then: the top-level key sets match the documented config types
    const api = parseApiLatency(apiWith());
    const perf = parseWebPerf({});
    const contract = parseContract({});
    expect(Object.keys(api).sort()).toEqual(['connections', 'endpoints', 'requests']);
    expect(Object.keys(api.endpoints[0] ?? {}).sort()).toEqual([
      'baseUrlEnv',
      'id',
      'maxErrorRate',
      'method',
      'minSamples',
      'p95BudgetMs',
      'p99BudgetMs',
      'path',
      'timeoutMs',
      'warmup'
    ]);
    expect(Object.keys(perf).sort()).toEqual(['approvedHosts', 'budgets', 'preset', 'runs']);
    expect(Object.keys(contract).sort()).toEqual([
      'baselineConfirmedAt',
      'baselineConfirmedBy',
      'baselinePath',
      'currentPath'
    ]);
  });
});

describe('(a11y) measurement config refusals are structured errors', () => {
  it('when a refusal is thrown, should carry the corrupt-config code and a readable message', () => {
    // given: a malformed apiLatency value
    // when: parseApiLatency throws
    // then: the error is a QualityInputError with code QUALITY_CONFIG_CORRUPT and the full text
    const error = corrupt(() => parseApiLatency('not-an-object'));
    expect(error.name).toBe('QualityInputError');
    expect(error.code).toBe('QUALITY_CONFIG_CORRUPT');
    expect(error.message).toBe('config.apiLatency must be an object');
  });
});
