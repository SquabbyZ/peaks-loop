// tests/unit/services/quality/quality-ai-eval-predicate-score.test.ts
//
// Deterministic ai-eval predicate evaluation: body parsing, rubric body needs,
// the four predicate kinds, JSON-path resolution through the sample envelope
// and body, presence/expected comparison and reason clipping.
//
// Dimensions: behavior, render, a11y. Omitted: integration — scoring is pure
// over an injected sample body; the real fetcher path is covered by
// ai-eval-check.test.ts.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  evaluatePredicate,
  needsParsedBody,
  parseBody
} from '../../../../src/services/quality/quality-ai-eval-predicate-score.js';
import type {
  AiEvalPredicate,
  AiEvalRawSample
} from '../../../../src/services/quality/quality-ai-eval-types.js';

declareDimensions(
  'tests/unit/services/quality/quality-ai-eval-predicate-score.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason:
        'pure predicate scoring over an injected sample; the fetcher path is covered elsewhere'
    }
  ]
);

function predicate(overrides: Partial<AiEvalPredicate> = {}): AiEvalPredicate {
  return {
    id: 'p',
    kind: 'contains',
    value: null,
    path: null,
    expected: null,
    ...overrides
  };
}

function sample(overrides: Partial<AiEvalRawSample> = {}): AiEvalRawSample {
  return { index: 0, status: 200, latencyMs: 10, body: '', ...overrides };
}

describe('(behavior) parseBody and needsParsedBody', () => {
  it('when a body is valid JSON, should return its parsed value; invalid should fail', () => {
    // given: a JSON object, a JSON scalar and a malformed text body
    // when: parseBody parses each one
    // then: valid bodies carry the value and malformed JSON is not ok
    expect(parseBody('{"answer":"yes"}')).toEqual({ ok: true, value: { answer: 'yes' } });
    expect(parseBody('42')).toEqual({ ok: true, value: 42 });
    expect(parseBody('not json')).toEqual({ ok: false });
    expect(parseBody('')).toEqual({ ok: false });
  });

  it('when a rubric only uses envelope or non-jsonPath predicates, should not need a body', () => {
    // given: contains, regex, latency and status/latency jsonPath predicates
    // when: needsParsedBody inspects each rubric
    // then: none of them requires parsing the response body
    expect(needsParsedBody([])).toBe(false);
    expect(needsParsedBody([predicate({ kind: 'contains', value: 'x' })])).toBe(false);
    expect(needsParsedBody([predicate({ kind: 'regex', value: '^x$' })])).toBe(false);
    expect(needsParsedBody([predicate({ kind: 'maxLatencyMs', value: 100 })])).toBe(false);
    expect(needsParsedBody([predicate({ kind: 'jsonPath', path: 'status' })])).toBe(false);
    expect(needsParsedBody([predicate({ kind: 'jsonPath', path: 'latencyMs' })])).toBe(false);
    expect(needsParsedBody([predicate({ kind: 'jsonPath', path: '$.latencyMs' })])).toBe(false);
  });

  it('when a rubric has a body-rooted jsonPath, should need a parsed body', () => {
    // given: jsonPath predicates on a bare path, a body path, a null path and a mix
    // when: needsParsedBody inspects each rubric
    // then: any body-rooted jsonPath makes parsing required
    expect(needsParsedBody([predicate({ kind: 'jsonPath', path: 'answer' })])).toBe(true);
    expect(needsParsedBody([predicate({ kind: 'jsonPath', path: 'body.answer' })])).toBe(true);
    expect(needsParsedBody([predicate({ kind: 'jsonPath', path: null })])).toBe(true);
    expect(
      needsParsedBody([
        predicate({ kind: 'contains', value: 'x' }),
        predicate({ kind: 'jsonPath', path: 'choices[0].content' })
      ])
    ).toBe(true);
  });
});

describe('(behavior) contains, regex and latency predicates', () => {
  it('when contains matches ignoring case, should pass; a miss should fail', () => {
    // given: a mixed-case body and a lowercase needle, plus a missing needle
    // when: evaluatePredicate runs contains
    // then: the match passes and the miss carries a not-contains reason
    const hit = evaluatePredicate(
      predicate({ kind: 'contains', value: 'world' }),
      sample({ body: 'Hello WORLD' }),
      undefined
    );
    expect(hit).toEqual({
      predicateId: 'p',
      kind: 'contains',
      passed: true,
      reason: 'the response contains "world"'
    });
    const miss = evaluatePredicate(
      predicate({ kind: 'contains', value: 'nope' }),
      sample({ body: 'Hello WORLD' }),
      undefined
    );
    expect(miss.passed).toBe(false);
    expect(miss.reason).toContain('does not contain "nope"');
  });

  it('when a contains value is null, should treat the needle as empty and pass', () => {
    // given: a contains predicate with a null value and any body
    // when: evaluatePredicate runs
    // then: the empty needle matches and the reason names the empty string
    const result = evaluatePredicate(
      predicate({ kind: 'contains', value: null }),
      sample({ body: 'anything' }),
      undefined
    );
    expect(result.passed).toBe(true);
    expect(result.reason).toBe('the response contains ""');
  });

  it('when regex matches or misses, should report the pattern source in its reason', () => {
    // given: a digits regex against a matching body and a non-matching body
    // when: evaluatePredicate runs regex
    // then: each outcome names /^\\d+$/ and pass/fail is exact
    const pattern = predicate({ kind: 'regex', value: '^\\d+$' });
    const hit = evaluatePredicate(pattern, sample({ body: '123' }), undefined);
    expect(hit.passed).toBe(true);
    expect(hit.reason).toBe('the response matches /^\\d+$/');
    const miss = evaluatePredicate(pattern, sample({ body: 'abc' }), undefined);
    expect(miss.passed).toBe(false);
    expect(miss.reason).toBe('the response does not match /^\\d+$/');
  });

  it('when a regex value is null, should use an empty pattern that matches everything', () => {
    // given: a regex predicate with a null value and a plain body
    // when: evaluatePredicate runs
    // then: the empty pattern matches and the reason shows an empty regex
    const result = evaluatePredicate(
      predicate({ kind: 'regex', value: null }),
      sample({ body: 'anything' }),
      undefined
    );
    expect(result.passed).toBe(true);
    expect(result.reason).toBe('the response matches /(?:)/');
  });

  it('when latency is at or under the bound, should pass; over should fail', () => {
    // given: a latency sample at the bound and one over a tighter bound
    // when: evaluatePredicate runs maxLatencyMs
    // then: the boundary passes and the excess fails with both numbers
    const atBound = evaluatePredicate(
      predicate({ kind: 'maxLatencyMs', value: 100 }),
      sample({ latencyMs: 100 }),
      undefined
    );
    expect(atBound.passed).toBe(true);
    expect(atBound.reason).toBe('latency 100ms is within 100ms');
    const over = evaluatePredicate(
      predicate({ kind: 'maxLatencyMs', value: 50 }),
      sample({ latencyMs: 100 }),
      undefined
    );
    expect(over.passed).toBe(false);
    expect(over.reason).toBe('latency 100ms exceeds 50ms');
  });

  it('when the latency bound is null, should compare against zero', () => {
    // given: a null bound with zero and positive latency samples
    // when: evaluatePredicate runs maxLatencyMs
    // then: zero passes and any positive latency exceeds the zero bound
    expect(
      evaluatePredicate(
        predicate({ kind: 'maxLatencyMs', value: null }),
        sample({ latencyMs: 0 }),
        undefined
      ).passed
    ).toBe(true);
    expect(
      evaluatePredicate(
        predicate({ kind: 'maxLatencyMs', value: null }),
        sample({ latencyMs: 1 }),
        undefined
      ).passed
    ).toBe(false);
  });
});

describe('(behavior) jsonPath envelope and body resolution', () => {
  it('when a jsonPath reads the envelope, should resolve status and latencyMs', () => {
    // given: status and latencyMs predicates against a sample with body ignored
    // when: evaluatePredicate runs each one
    // then: status and expected latency compare against envelope values
    const status = evaluatePredicate(
      predicate({ kind: 'jsonPath', path: 'status' }),
      sample({ status: 204, latencyMs: 42, body: 'not json' }),
      null
    );
    expect(status.passed).toBe(true);
    expect(status.reason).toBe('status is present');
    const latency = evaluatePredicate(
      predicate({ kind: 'jsonPath', path: 'latencyMs', expected: '42' }),
      sample({ status: 204, latencyMs: 42, body: 'not json' }),
      null
    );
    expect(latency.passed).toBe(true);
    expect(latency.reason).toBe('latencyMs equals "42"');
  });

  it('when a jsonPath omits the body prefix or root, should still read the body', () => {
    // given: answer, $.answer, $answer, .answer and $ predicates over one body
    // when: evaluatePredicate runs each one
    // then: every spelling resolves the same body and passes
    const body = { answer: 'yes' };
    const accepted = [
      predicate({ kind: 'jsonPath', path: 'answer', expected: 'yes' }),
      predicate({ kind: 'jsonPath', path: '$.answer', expected: 'yes' }),
      predicate({ kind: 'jsonPath', path: '$answer', expected: 'yes' }),
      predicate({ kind: 'jsonPath', path: '.answer', expected: 'yes' }),
      predicate({ kind: 'jsonPath', path: '$' })
    ];
    for (const entry of accepted) {
      const result = evaluatePredicate(entry, sample(), body);
      expect(result.passed).toBe(true);
    }
    const root = evaluatePredicate(
      predicate({ kind: 'jsonPath', path: '$', expected: '{"answer":"yes"}' }),
      sample(),
      body
    );
    expect(root.passed).toBe(true);
    expect(root.reason).toBe('$ equals "{"answer":"yes"}"');
  });

  it('when a jsonPath names a body field, should resolve nested and indexed values', () => {
    // given: nested object and array values in the parsed body
    // when: evaluatePredicate reads each path
    // then: each resolves to the expected value
    const body = { items: [{ name: 'first' }, { name: 'second' }], meta: { ok: true } };
    expect(
      evaluatePredicate(
        predicate({ kind: 'jsonPath', path: 'body.items[1].name', expected: 'second' }),
        sample(),
        body
      ).passed
    ).toBe(true);
    expect(
      evaluatePredicate(
        predicate({ kind: 'jsonPath', path: 'items[0].name', expected: 'first' }),
        sample(),
        body
      ).passed
    ).toBe(true);
    expect(
      evaluatePredicate(
        predicate({ kind: 'jsonPath', path: 'body', expected: JSON.stringify(body) }),
        sample(),
        body
      ).passed
    ).toBe(true);
  });

  it('when a jsonPath is null, should fall back to the whole body with an empty-path label', () => {
    // given: a jsonPath predicate whose path is null
    // when: evaluatePredicate runs with an object body
    // then: the label says (empty path) and the body counts as present
    const result = evaluatePredicate(predicate({ kind: 'jsonPath', path: null }), sample(), {
      ok: true
    });
    expect(result.passed).toBe(true);
    expect(result.reason).toBe('(empty path) is present');
  });

  it('when a jsonPath is missing or traverses the wrong shape, should fail as missing', () => {
    // given: bodies where paths miss keys, overflow arrays, index non-arrays or traverse primitives
    // when: evaluatePredicate reads each path
    // then: each unresolved path reports is missing in the response
    const missingCases: Array<[string, unknown]> = [
      ['missing.x', {}],
      ['items[5]', { items: [] }],
      ['answer[0]', { answer: 'yes' }],
      ['answer.x', { answer: 'yes' }],
      ['items.x', { items: [{ x: 1 }] }],
      ['constructor', {}]
    ];
    for (const [path, body] of missingCases) {
      const result = evaluatePredicate(
        predicate({ kind: 'jsonPath', path, expected: 'yes' }),
        sample(),
        body
      );
      expect(result.passed).toBe(false);
      expect(result.reason).toBe(`${path} is missing in the response`);
    }
  });

  it('when a jsonPath has no expected value, should judge presence across value types', () => {
    // given: present, empty and undefined values read through a jsonPath
    // when: evaluatePredicate judges presence with expected null
    // then: only non-empty values pass and empty ones report is empty
    const cases: Array<[unknown, boolean]> = [
      [0, true],
      [false, true],
      ['x', true],
      [[1], true],
      [{ a: 1 }, true],
      [null, false],
      ['', false],
      [[], false],
      [{}, false],
      [undefined, false]
    ];
    for (const [value, present] of cases) {
      const result = evaluatePredicate(predicate({ kind: 'jsonPath', path: 'v' }), sample(), {
        v: value
      });
      expect(result.passed).toBe(present);
      expect(result.reason).toBe(present ? 'v is present' : 'v is empty');
    }
  });

  it('when a jsonPath compares expected values, should stringify every comparable type', () => {
    // given: string, number, boolean, null, object and undefined actual values
    // when: evaluatePredicate compares each against its expected string
    // then: each type serialises deterministically and mismatches name both sides
    const cases: Array<[unknown, string]> = [
      ['yes', 'yes'],
      [42, '42'],
      [true, 'true'],
      [null, 'null'],
      [{ a: 1 }, '{"a":1}'],
      [undefined, '']
    ];
    for (const [value, expected] of cases) {
      const result = evaluatePredicate(
        predicate({ kind: 'jsonPath', path: 'v', expected }),
        sample(),
        { v: value }
      );
      expect(result.passed).toBe(true);
      expect(result.reason).toBe(`v equals "${expected}"`);
    }
    const mismatch = evaluatePredicate(
      predicate({ kind: 'jsonPath', path: 'v', expected: '{"a":2}' }),
      sample(),
      { v: { a: 1 } }
    );
    expect(mismatch.passed).toBe(false);
    expect(mismatch.reason).toBe('v is "{"a":1}", not "{"a":2}"');
  });
});

describe('(render) predicate score shape and clipping', () => {
  it('when a reason is short, should keep it verbatim in the four-field score', () => {
    // given: a passing contains predicate with a short needle
    // when: evaluatePredicate returns its score
    // then: keys are exactly predicateId, kind, passed and reason, unclipped
    const score = evaluatePredicate(
      predicate({ id: 'greet', kind: 'contains', value: 'hi' }),
      sample({ body: 'hi there' }),
      undefined
    );
    expect(Object.keys(score).sort()).toEqual(['kind', 'passed', 'predicateId', 'reason']);
    expect(score.reason).toBe('the response contains "hi"');
  });

  it('when a reason exceeds the cap, should clip it to 200 characters with an ellipsis', () => {
    // given: a contains needle long enough to push the reason past 200 characters
    // when: evaluatePredicate returns its score
    // then: the clipped reason is exactly 200 characters and ends with an ellipsis
    const needle = 'x'.repeat(250);
    const score = evaluatePredicate(
      predicate({ kind: 'contains', value: needle }),
      sample({ body: 'contains it' }),
      undefined
    );
    expect(score.reason.length).toBe(200);
    expect(score.reason.endsWith('…')).toBe(true);
  });
});

describe('(a11y) predicate reasons are structured human-readable messages', () => {
  it('when a jsonPath fails, should name the path and the mismatch in plain words', () => {
    // given: a missing path and a value that differs from its expectation
    // when: evaluatePredicate returns the failed scores
    // then: the reasons explain missing and expected values
    const missing = evaluatePredicate(
      predicate({ kind: 'jsonPath', path: 'choices[1].text' }),
      sample(),
      { choices: [] }
    );
    expect(missing.passed).toBe(false);
    expect(missing.reason).toBe('choices[1].text is missing in the response');
    const wrong = evaluatePredicate(
      predicate({ kind: 'jsonPath', path: 'answer', expected: 'yes' }),
      sample(),
      { answer: 'no' }
    );
    expect(wrong.reason).toBe('answer is "no", not "yes"');
  });
});
