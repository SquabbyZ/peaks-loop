// tests/unit/services/quality/quality-load-config-branches.test.ts
//
// Branch coverage for the load-check config parser: defaults never lower a
// budget, every missing or malformed field is a named refusal, endpoint stages
// inherit the endpoint defaults, and every load target is classified.
//
// Dimensions covered:
//   - behavior:    accepted defaults, coercions and refusals per field
//   - render:      parsed object shape and refusal messages
//   - a11y:        structured QualityInputError code and readable path
//   - integration: omitted — parseLoad is a pure parser with no fs/process I/O

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { DEFAULT_LOAD, parseLoad } from '~/src/services/quality/quality-load-config.js';
import { QualityInputError } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/quality-load-config-branches.test.ts',
  ['behavior', 'render', 'a11y'],
  [{ dim: 'integration', reason: 'parseLoad is a pure parser with no filesystem boundary' }]
);

const ENDPOINT = {
  id: 'health',
  method: 'get',
  path: ' /ok ',
  baseUrlEnv: 'BASE_URL',
  p95BudgetMs: 500,
  p99BudgetMs: 900,
  minSamples: 10
};

const SCENARIO = {
  id: 'load-test',
  file: 'load/scenario.yml',
  baseUrlEnv: 'BASE_URL',
  target: 'http',
  p95BudgetMs: 500,
  p99BudgetMs: 900,
  minSamples: 10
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

function loadEndpoints(endpoint: unknown): ReturnType<typeof parseLoad> {
  return parseLoad({ endpoints: [endpoint] });
}

function loadScenario(scenario: unknown): ReturnType<typeof parseLoad> {
  return parseLoad({ scenarios: [scenario] });
}

describe('(behavior) parseLoad defaults and accepted shapes', () => {
  it('when the value is undefined, should return the shared default config', () => {
    // given: no load block
    // when: parseLoad is called
    // then: the documented empty config is returned
    expect(parseLoad(undefined)).toEqual(DEFAULT_LOAD);
    expect(parseLoad(undefined)).toBe(DEFAULT_LOAD);
  });

  it('when endpoints and scenarios are omitted, should default to empty arrays', () => {
    // given: an empty load object
    // when: parseLoad runs
    // then: both lists are empty and distributed is false
    expect(parseLoad({})).toEqual({ endpoints: [], scenarios: [], distributed: false });
  });

  it('when distributed is true, should keep the flag and reject truthy non-booleans', () => {
    // given: distributed set to true, then to a truthy string
    // when: parseLoad runs
    // then: only boolean true enables the flag
    expect(parseLoad({ distributed: true }).distributed).toBe(true);
    expect(parseLoad({ distributed: 'true' }).distributed).toBe(false);
    expect(parseLoad({ distributed: 1 }).distributed).toBe(false);
  });

  it('when only the required endpoint fields are given, should apply documented defaults', () => {
    // given: an endpoint with required fields only and a lowercase method with whitespace
    // when: parseLoad runs
    // then: defaults fill the optional fields, the method is uppercased and path trimmed
    const parsed = loadEndpoints(ENDPOINT);
    expect(parsed.endpoints[0]).toEqual({
      id: 'health',
      method: 'GET',
      path: '/ok',
      baseUrlEnv: 'BASE_URL',
      p95BudgetMs: 500,
      p99BudgetMs: 900,
      minRps: 1,
      maxErrorRate: 0,
      minSamples: 10,
      timeoutMs: 10000,
      warmup: 0,
      stages: [{ connections: 10, requests: 100 }]
    });
  });

  it('when an endpoint sets every optional field, should use the endpoint values for stage defaults', () => {
    // given: an endpoint with every optional field and no stages
    // when: parseLoad runs
    // then: the fallback stage inherits the endpoint connections and requests
    const parsed = loadEndpoints({
      ...ENDPOINT,
      minRps: 5,
      maxErrorRate: 0.25,
      timeoutMs: 2500,
      warmup: 3,
      connections: 7,
      requests: 20
    });
    expect(parsed.endpoints[0]).toMatchObject({
      minRps: 5,
      maxErrorRate: 0.25,
      timeoutMs: 2500,
      warmup: 3,
      stages: [{ connections: 7, requests: 20 }]
    });
  });

  it('when explicit stages are given, should map every stage with its own numbers', () => {
    // given: two stages in one endpoint
    // when: parseLoad runs
    // then: both stages are returned in order
    const parsed = loadEndpoints({
      ...ENDPOINT,
      stages: [
        { connections: 1, requests: 2 },
        { connections: 3, requests: 4 }
      ]
    });
    expect(parsed.endpoints[0]?.stages).toEqual([
      { connections: 1, requests: 2 },
      { connections: 3, requests: 4 }
    ]);
  });

  it('when a scenario sets only required fields, should apply the documented defaults', () => {
    // given: a scenario with required fields and whitespace around its id
    // when: parseLoad runs
    // then: optional thresholds default and strings are trimmed
    const parsed = loadScenario({ ...SCENARIO, id: '  load-test  ' });
    expect(parsed.scenarios[0]).toEqual({
      id: 'load-test',
      file: 'load/scenario.yml',
      baseUrlEnv: 'BASE_URL',
      target: 'http',
      p95BudgetMs: 500,
      p99BudgetMs: 900,
      minRps: 1,
      maxErrorRate: 0,
      minSamples: 10
    });
  });

  it('when target is ws or grpc, should accept both and keep explicit thresholds', () => {
    // given: ws and grpc scenarios with explicit thresholds
    // when: parseLoad runs
    // then: both targets pass through with their values
    for (const target of ['ws', 'grpc']) {
      const parsed = loadScenario({ ...SCENARIO, target, minRps: 2, maxErrorRate: 1 });
      expect(parsed.scenarios[0]).toMatchObject({ target, minRps: 2, maxErrorRate: 1 });
    }
  });

  it('when warmup is zero, should accept the zero boundary', () => {
    // given: an endpoint with warmup 0 and an empty explicit stages array
    // when: parseLoad runs the warmup boundary and then an empty stages list
    // then: warmup 0 is kept while an empty stages list is refused
    expect(loadEndpoints({ ...ENDPOINT, warmup: 0 }).endpoints[0]?.warmup).toBe(0);
    expectCorrupt(
      () => loadEndpoints({ ...ENDPOINT, stages: [] }),
      /load\.endpoints\[0\]\.stages must be a non-empty array/
    );
  });
});

describe('(behavior) parseLoad refuses malformed values', () => {
  it('when the root or list fields are not objects or arrays, should refuse them', () => {
    // given: invalid roots, endpoints and scenarios fields
    // when: parseLoad runs on each
    // then: each refusal names the offending path
    for (const root of [null, [], 'x', 4]) {
      expectCorrupt(() => parseLoad(root), /config\.load must be an object/);
    }
    expectCorrupt(() => parseLoad({ endpoints: 'x' }), /load\.endpoints must be an array/);
    expectCorrupt(() => parseLoad({ scenarios: {} }), /load\.scenarios must be an array/);
    expectCorrupt(() => loadEndpoints(null), /load\.endpoints\[0\] must be an object/);
  });

  it('when required endpoint fields are missing or blank, should refuse each field', () => {
    // given: each required endpoint field omitted in turn
    // when: parseLoad runs on each
    // then: every refusal names the missing field
    const fields = [
      'id',
      'method',
      'path',
      'baseUrlEnv',
      'p95BudgetMs',
      'p99BudgetMs',
      'minSamples'
    ];
    for (const field of fields) {
      const endpoint: Record<string, unknown> = { ...ENDPOINT };
      delete endpoint[field];
      expectCorrupt(
        () => loadEndpoints(endpoint),
        new RegExp(`load\\.endpoints\\[0\\]\\.${field} must be`)
      );
    }
    for (const field of ['id', 'method', 'path', 'baseUrlEnv']) {
      expectCorrupt(
        () => loadEndpoints({ ...ENDPOINT, [field]: '   ' }),
        new RegExp(`load\\.endpoints\\[0\\]\\.${field} must be a non-empty string`)
      );
    }
    expectCorrupt(
      () => loadEndpoints({ ...ENDPOINT, id: 9 }),
      /load\.endpoints\[0\]\.id must be a non-empty string/
    );
  });

  it('when endpoint numbers or rates are below their minimum or not finite, should refuse them', () => {
    // given: zero or non-finite values for each numeric field
    // when: parseLoad runs on each
    // then: each refusal names the field and minimum
    const cases: Array<[string, unknown, RegExp]> = [
      ['connections', 0, /connections must be >= 1/],
      ['requests', 0, /requests must be >= 1/],
      ['p95BudgetMs', 0, /p95BudgetMs must be >= 1/],
      ['p99BudgetMs', 0, /p99BudgetMs must be >= 1/],
      ['minRps', 0, /minRps must be >= 1/],
      ['minSamples', 0, /minSamples must be >= 1/],
      ['timeoutMs', 0, /timeoutMs must be >= 1/],
      ['warmup', -1, /warmup must be >= 0/],
      ['maxErrorRate', -0.1, /maxErrorRate must be >= 0/],
      ['maxErrorRate', 1.1, /maxErrorRate must be between 0 and 1/],
      ['minSamples', Number.NaN, /minSamples must be >= 1/],
      ['minSamples', Number.POSITIVE_INFINITY, /minSamples must be >= 1/],
      ['minSamples', '10', /minSamples must be >= 1/]
    ];
    for (const [field, value, pattern] of cases) {
      expectCorrupt(() => loadEndpoints({ ...ENDPOINT, [field]: value }), pattern);
    }
  });

  it('when stages are malformed, should refuse the array or the stage fields', () => {
    // given: non-array stages, a non-object stage and invalid stage numbers
    // when: parseLoad runs on each
    // then: each refusal names the stage path
    expectCorrupt(
      () => loadEndpoints({ ...ENDPOINT, stages: {} }),
      /load\.endpoints\[0\]\.stages must be a non-empty array/
    );
    expectCorrupt(
      () => loadEndpoints({ ...ENDPOINT, stages: [null] }),
      /load\.endpoints\[0\]\.stages\[0\] must be an object/
    );
    expectCorrupt(
      () => loadEndpoints({ ...ENDPOINT, stages: [{ connections: 0, requests: 1 }] }),
      /stages\[0\]\.connections must be >= 1/
    );
    expectCorrupt(
      () => loadEndpoints({ ...ENDPOINT, stages: [{ connections: 1, requests: 0 }] }),
      /stages\[0\]\.requests must be >= 1/
    );
  });

  it('when a scenario target is playwright or unknown, should refuse it', () => {
    // given: playwright, an unknown target and a non-string target
    // when: parseLoad runs on each
    // then: playwright gets its dedicated message and unknown targets list the allowed ones
    expectCorrupt(
      () => loadScenario({ ...SCENARIO, target: 'playwright' }),
      /must not be playwright; the load check uses/
    );
    expectCorrupt(() => loadScenario({ ...SCENARIO, target: 'ftp' }), /must be http, ws or grpc/);
    expectCorrupt(
      () => loadScenario({ ...SCENARIO, target: 5 }),
      /load\.scenarios\[0\]\.target must be a non-empty string/
    );
  });

  it('when scenario required fields or thresholds are malformed, should refuse each field', () => {
    // given: each required scenario field omitted and each numeric field invalid
    // when: parseLoad runs on each
    // then: each refusal names the scenario path
    const required = [
      'id',
      'file',
      'baseUrlEnv',
      'target',
      'p95BudgetMs',
      'p99BudgetMs',
      'minSamples'
    ];
    for (const field of required) {
      const scenario: Record<string, unknown> = { ...SCENARIO };
      delete scenario[field];
      expectCorrupt(
        () => loadScenario(scenario),
        new RegExp(`load\\.scenarios\\[0\\]\\.${field} must be`)
      );
    }
    expectCorrupt(
      () => loadScenario({ ...SCENARIO, p95BudgetMs: 0.5 }),
      /load\.scenarios\[0\]\.p95BudgetMs must be >= 1/
    );
    expectCorrupt(
      () => loadScenario({ ...SCENARIO, p99BudgetMs: 0 }),
      /load\.scenarios\[0\]\.p99BudgetMs must be >= 1/
    );
    expectCorrupt(
      () => loadScenario({ ...SCENARIO, minRps: 0 }),
      /load\.scenarios\[0\]\.minRps must be >= 1/
    );
    expectCorrupt(
      () => loadScenario({ ...SCENARIO, maxErrorRate: 2 }),
      /load\.scenarios\[0\]\.maxErrorRate must be between 0 and 1/
    );
    expectCorrupt(
      () => loadScenario({ ...SCENARIO, minSamples: 0 }),
      /load\.scenarios\[0\]\.minSamples must be >= 1/
    );
  });
});

describe('(render) and (a11y) parsed shape and refusal envelope', () => {
  it('when both lists parse, should return endpoints, scenarios and distributed keys', () => {
    // given: one endpoint and one scenario
    // when: parseLoad runs
    // then: the config has the three documented top-level keys
    const parsed = parseLoad({ endpoints: [ENDPOINT], scenarios: [SCENARIO], distributed: true });
    expect(Object.keys(parsed).sort()).toEqual(['distributed', 'endpoints', 'scenarios']);
    expect(parsed.endpoints).toHaveLength(1);
    expect(parsed.scenarios).toHaveLength(1);
    expect(parsed.distributed).toBe(true);
  });

  it('when parseLoad refuses a value, should throw QualityInputError with the config code', () => {
    // given: an endpoint with a zero budget
    // when: parseLoad throws
    // then: the error carries name, code and exact message
    const error = expectCorrupt(
      () => loadEndpoints({ ...ENDPOINT, p95BudgetMs: 0 }),
      /p95BudgetMs/
    );
    expect(error).toBeInstanceOf(QualityInputError);
    expect(error.name).toBe('QualityInputError');
    expect(error.message).toBe('load.endpoints[0].p95BudgetMs must be >= 1');
  });
});
