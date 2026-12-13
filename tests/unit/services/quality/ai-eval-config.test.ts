// tests/unit/services/quality/ai-eval-config.test.ts
//
// MVU 16: the project `aiEval` config. A valid target parses with bounded
// defaults; a malformed entry, an out-of-range sample count, an empty rubric, a
// URL or secret in place of an env-var NAME, or a duplicate name is a refusal,
// never a default.
//
// Dimensions covered:
//   - behavior:    valid shapes, defaults, each invalid shape throws
//   - render:      the parsed target/config object shape
//   - integration: the real .peaks/quality/config.json read path
//   - a11y:        omitted — no user-facing text; the CLI envelope test asserts messages

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { parseAiEval } from '~/src/services/quality/quality-ai-eval-config.js';

declareDimensions(
  'tests/unit/services/quality/ai-eval-config.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'no user-facing text; the AI-eval CLI test asserts messages' }]
);

const ws = withTmpWorkspacePerTest('peaks-ai-eval-config-');
const ENV_NAME = 'PEAKS_TEST_AI_EVAL_URL';
const KEY_ENV = 'PEAKS_TEST_AI_EVAL_KEY';

function root(): string {
  return ws().path;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

const TARGET = {
  name: 'answer',
  request: {
    urlEnv: ENV_NAME,
    method: 'post',
    body: '{"q":"hi"}',
    headers: [
      { name: 'content-type', value: 'application/json' },
      { name: 'authorization', env: KEY_ENV }
    ]
  },
  samples: 3,
  timeoutMs: 5000,
  rubric: [
    { id: 'ok', kind: 'jsonPath', path: 'status', expected: '200' },
    { id: 'answer', kind: 'jsonPath', path: 'answer', expected: 'yes' },
    { id: 'greet', kind: 'contains', value: 'answer' },
    { id: 'shape', kind: 'regex', value: '"answer"\\s*:' },
    { id: 'fast', kind: 'maxLatencyMs', value: 2000 }
  ],
  threshold: { minPassRate: 0.8 }
};

describe('(behavior) the aiEval config keeps its contract', () => {
  it('when the block is absent, should default to no targets and no live consent', () => {
    // given: a config with no aiEval block
    // when: the quality config loads
    // then: the block is empty, live is off and no record dir is set
    const parsed = loadQualityConfig(root());
    expect(parsed.aiEval.targets).toEqual([]);
    expect(parsed.aiEval.allowLive).toBe(false);
    expect(parsed.aiEval.recordDir).toBeNull();
  });

  it('when a target omits method and timeout, should apply POST and 30000ms', () => {
    // given: a target with no method or timeout
    // when: the config parses
    // then: the documented defaults are applied
    const parsed = parseAiEval({
      targets: [
        {
          name: 'x',
          request: { urlEnv: ENV_NAME },
          samples: 1,
          rubric: [{ id: 'a', kind: 'contains', value: 'ok' }],
          threshold: { minPassRate: 1 }
        }
      ]
    });
    expect(parsed.targets[0]?.request.method).toBe('POST');
    expect(parsed.targets[0]?.timeoutMs).toBe(30000);
  });

  it('when the sample count leaves 1..50, should refuse it', () => {
    // given: zero and over-limit sample counts
    // when: the parser reads them
    // then: each is refused with the samples bounds
    expect(() => parseAiEval({ targets: [{ ...TARGET, samples: 0 }] })).toThrowError(/samples/);
    expect(() => parseAiEval({ targets: [{ ...TARGET, samples: 51 }] })).toThrowError(/samples/);
    expect(() => parseAiEval({ targets: [{ ...TARGET, samples: 2.5 }] })).toThrowError(/samples/);
  });

  it('when the rubric is empty or duplicated, should refuse it', () => {
    // given: an empty rubric and a repeated predicate id
    // when: the parser reads them
    // then: both are refused
    expect(() => parseAiEval({ targets: [{ ...TARGET, rubric: [] }] })).toThrowError(/rubric/);
    expect(() =>
      parseAiEval({
        targets: [
          {
            ...TARGET,
            rubric: [
              { id: 'same', kind: 'contains', value: 'a' },
              { id: 'same', kind: 'contains', value: 'b' }
            ]
          }
        ]
      })
    ).toThrowError(/duplicate id/);
  });

  it('when urlEnv carries a URL literal, should refuse the name', () => {
    // given: a URL instead of an environment variable name
    // when: the parser reads it
    // then: it refuses, because a URL value must never live in config
    expect(() =>
      parseAiEval({ targets: [{ ...TARGET, request: { urlEnv: 'https://api.example' } }] })
    ).toThrowError(/environment variable name/);
    expect(() =>
      parseAiEval({ targets: [{ ...TARGET, request: { urlEnv: `${ENV_NAME}=secret` } }] })
    ).toThrowError(/environment variable name/);
  });

  it('when a credential header carries a literal, should refuse it', () => {
    // given: authorization, x-openai-key and token headers with literal values
    // when: the parser reads each
    // then: each is refused with the allow-list message, asking for env
    const withHeader = (name: string): unknown => ({
      targets: [
        {
          ...TARGET,
          request: {
            ...TARGET.request,
            headers: [{ name, value: 'Bearer x' }]
          }
        }
      ]
    });
    expect(() => parseAiEval(withHeader('authorization'))).toThrowError(/only allowed for/);
    expect(() => parseAiEval(withHeader('x-openai-key'))).toThrowError(/use env/);
    expect(() => parseAiEval(withHeader('token'))).toThrowError(/use env/);
    expect(() =>
      parseAiEval({
        targets: [
          {
            ...TARGET,
            request: {
              ...TARGET.request,
              headers: [{ name: 'authorization', env: KEY_ENV, value: 'x' }]
            }
          }
        ]
      })
    ).toThrowError(/exactly one of env or value/);
  });

  it('when an allowed literal header is used, should accept it', () => {
    // given: a content-type literal (a non-credential header)
    // when: the parser reads it
    // then: it is accepted as a literal, not stored as a secret
    const parsed = parseAiEval({
      targets: [
        {
          ...TARGET,
          request: {
            ...TARGET.request,
            headers: [{ name: 'content-type', value: 'application/json' }]
          }
        }
      ]
    });
    expect(parsed.targets[0]?.request.headers[0]?.value).toBe('application/json');
  });

  it('when the pass-rate threshold leaves 0..1, should refuse it', () => {
    // given: thresholds below zero and above one
    // when: the parser reads them
    // then: both are refused
    expect(() =>
      parseAiEval({ targets: [{ ...TARGET, threshold: { minPassRate: 1.5 } }] })
    ).toThrowError(/between 0 and 1/);
    expect(() =>
      parseAiEval({ targets: [{ ...TARGET, threshold: { minPassRate: -0.1 } }] })
    ).toThrowError(/between 0 and 1/);
  });

  it('when two targets share a name, should refuse it', () => {
    // given: two targets named the same
    // when: the parser reads them
    // then: the duplicate is refused
    expect(() => parseAiEval({ targets: [TARGET, TARGET] })).toThrowError(/duplicate name/);
  });

  it('when a regex predicate is invalid, should refuse it at parse time', () => {
    // given: an unbalanced regular expression
    // when: the parser reads it
    // then: it refuses instead of failing later
    expect(() =>
      parseAiEval({
        targets: [{ ...TARGET, rubric: [{ id: 'bad', kind: 'regex', value: '([' }] }]
      })
    ).toThrowError(/valid regular expression/);
  });

  it('when a regex source is too long, should refuse it at parse time', () => {
    // given: a regular expression source over the length bound
    // when: the parser reads it
    // then: it refuses an over-long source; the bound is not a safe-regex proof
    expect(() =>
      parseAiEval({
        targets: [{ ...TARGET, rubric: [{ id: 'long', kind: 'regex', value: 'a'.repeat(300) }] }]
      })
    ).toThrowError(/at most 256 characters/);
  });

  it('when a JSON path has an empty segment, should refuse it', () => {
    // given: a path with a double dot
    // when: the parser reads it
    // then: it refuses instead of resolving a key that cannot exist
    expect(() =>
      parseAiEval({
        targets: [{ ...TARGET, rubric: [{ id: 'p', kind: 'jsonPath', path: 'a..b' }] }]
      })
    ).toThrowError(/JSON path/);
  });

  it('when optional fields are an explicit null, should treat them as absent', () => {
    // given: a jsonPath with a null expected and a null record dir
    // when: the parser reads them
    // then: both are accepted as "not set"
    const parsed = parseAiEval({
      recordDir: null,
      targets: [
        {
          ...TARGET,
          rubric: [{ id: 'ok', kind: 'jsonPath', path: 'answer', expected: null }]
        }
      ]
    });
    expect(parsed.recordDir).toBeNull();
    expect(parsed.targets[0]?.rubric[0]?.expected).toBeNull();
  });

  it('when a body is set on a GET request, should refuse it', () => {
    // given: a GET request with a body
    // when: the parser reads it
    // then: it refuses the impossible request
    expect(() =>
      parseAiEval({
        targets: [{ ...TARGET, request: { ...TARGET.request, method: 'GET' } }]
      })
    ).toThrowError(/not allowed on a GET/);
  });

  it('when recordDir escapes the project, should refuse it', () => {
    // given: an absolute and a dot-dot record dir
    // when: the parser reads them
    // then: both are refused
    expect(() => parseAiEval({ recordDir: '../outside' })).toThrowError(/stay inside the project/);
    expect(() => parseAiEval({ recordDir: '/outside' })).toThrowError(/relative to the project/);
  });
});

describe('(render) the parsed aiEval config has the expected shape', () => {
  it('when a full target is given, should carry every field', () => {
    // given: a full aiEval block
    // when: the config parses
    // then: every field is present and normalised
    const parsed = parseAiEval({ allowLive: true, recordDir: 'records/ai', targets: [TARGET] });
    expect(parsed.allowLive).toBe(true);
    expect(parsed.recordDir).toBe('records/ai');
    expect(parsed.targets[0]?.request.method).toBe('POST');
    expect(parsed.targets[0]?.request.body).toBe('{"q":"hi"}');
    expect(parsed.targets[0]?.request.headers).toEqual([
      { name: 'content-type', env: null, value: 'application/json' },
      { name: 'authorization', env: KEY_ENV, value: null }
    ]);
    expect(parsed.targets[0]?.rubric).toHaveLength(5);
    expect(parsed.targets[0]?.minPassRate).toBe(0.8);
  });
});

describe('(integration) the real config file reaches the aiEval parser', () => {
  it('when .peaks/quality/config.json carries an aiEval block, should parse it', () => {
    // given: a real config file on disk
    // when: loadQualityConfig reads it
    // then: the target is the one written
    write(
      root(),
      '.peaks/quality/config.json',
      `${JSON.stringify({ aiEval: { allowLive: false, targets: [TARGET] } }, null, 2)}\n`
    );
    const parsed = loadQualityConfig(root());
    expect(parsed.aiEval.targets[0]?.name).toBe('answer');
    expect(parsed.aiEval.targets[0]?.samples).toBe(3);
  });
});
