// tests/unit/services/loop/evaluator-dispatcher-envelopes.test.ts
//
// Direct coverage for the pure evaluator envelope parsers. Each parser must
// never throw: bad JSON and non-zero exits degrade into a named envelope, while
// valid JSON is normalized field by field.
//
// Dimensions covered: behavior, render, integration, a11y.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  envelopeAs,
  parseCodeReviewEnvelope,
  parseKarpathyEnvelope,
  parsePerfEnvelope,
  parseSecurityEnvelope,
  parseVerdictAggregateEnvelope,
  safeJson
} from '../../../../src/services/loop/evaluator-dispatcher-envelopes.js';
import { STDOUT_SUMMARY_MAX_CHARS } from '../../../../src/services/loop/evaluator-dispatcher-types.js';

declareDimensions('tests/unit/services/loop/evaluator-dispatcher-envelopes.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

describe('behavior — safeJson and degraded envelopes', () => {
  it('when safeJson receives valid JSON, should return ok with the parsed value', () => {
    // given: object, array, null and primitive JSON documents
    // when: safeJson parses them
    // then: each returns ok true with the exact parsed value
    expect(safeJson('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    expect(safeJson('[1,2]')).toEqual({ ok: true, value: [1, 2] });
    expect(safeJson('null')).toEqual({ ok: true, value: null });
  });

  it('when safeJson receives invalid, empty or non-string input, should refuse without throwing', () => {
    // given: malformed JSON, an empty string and a null value
    // when: safeJson runs
    // then: every case returns the PARSE_ERROR result
    expect(safeJson('{bad')).toEqual({ ok: false, reason: 'PARSE_ERROR' });
    expect(safeJson('')).toEqual({ ok: false, reason: 'PARSE_ERROR' });
    expect(safeJson(null as unknown as string)).toEqual({ ok: false, reason: 'PARSE_ERROR' });
  });

  it('when any parser receives non-JSON stdout, should degrade using the exit code', () => {
    // given: plain text stdout and both exit codes
    // when: each evaluator parser runs
    // then: degraded is true and the gate action follows the exit code
    const started = Date.now();
    const karpathyOk = parseKarpathyEnvelope('not json', 0, started);
    const karpathyFail = parseKarpathyEnvelope('not json', 1, started);
    expect(karpathyOk).toMatchObject({
      kind: 'karpathy',
      passed: true,
      gateAction: 'pass',
      violations: [],
      degraded: true
    });
    expect(karpathyFail).toMatchObject({
      kind: 'karpathy',
      passed: false,
      gateAction: 'block',
      degraded: true
    });
    expect(parseSecurityEnvelope('x', 0, started)).toMatchObject({
      kind: 'security-review',
      gateAction: 'pass',
      degraded: true
    });
    expect(parseSecurityEnvelope('x', 1, started)).toMatchObject({
      kind: 'security-review',
      gateAction: 'warn',
      degraded: true
    });
    expect(parsePerfEnvelope('x', 0, started)).toMatchObject({
      kind: 'perf-baseline',
      gateAction: 'pass',
      degraded: true
    });
    expect(parsePerfEnvelope('x', 1, started)).toMatchObject({
      kind: 'perf-baseline',
      gateAction: 'warn',
      degraded: true
    });
    expect(parseVerdictAggregateEnvelope('x', 0, started)).toMatchObject({
      kind: 'verdict-aggregate',
      gateAction: 'pass',
      degraded: true
    });
    expect(parseVerdictAggregateEnvelope('x', 1, started)).toMatchObject({
      kind: 'verdict-aggregate',
      gateAction: 'block',
      degraded: true
    });
  });

  it('when degraded stdout is long, should truncate the summary to the published cap', () => {
    // given: stdout longer than STDOUT_SUMMARY_MAX_CHARS
    // when: the parser degrades
    // then: the summary keeps exactly the leading cap
    const long = 'z'.repeat(STDOUT_SUMMARY_MAX_CHARS + 50);
    const envelope = parseKarpathyEnvelope(long, 0, Date.now());
    expect(envelope.summary).toHaveLength(STDOUT_SUMMARY_MAX_CHARS);
    expect(envelope.degraded).toBe(true);
  });
});

describe('integration — valid JSON envelopes normalize to the shared shape', () => {
  it('when karpathy returns a data envelope, should read passed, gateAction, violations and summary', () => {
    // given: a data-wrapped karpathy verdict with mixed violation shapes
    // when: parsed
    // then: string and object violations normalize and the optional dimension survives
    const payload = {
      data: {
        passed: true,
        gateAction: 'warn',
        summary: 'review done',
        violations: [
          null,
          { severity: 'HIGH', file: 'a.ts', line: 3, hint: 'fix', dimension: 'd1' },
          { file: 'b.ts' }
        ]
      }
    };
    const envelope = parseKarpathyEnvelope(JSON.stringify(payload), 0, Date.now());
    expect(envelope).toMatchObject({
      kind: 'karpathy',
      passed: true,
      gateAction: 'warn',
      summary: 'review done',
      degraded: false
    });
    expect(envelope.violations).toEqual([
      { severity: 'MED', file: '<unknown>', line: 0, hint: 'null' },
      { severity: 'HIGH', file: 'a.ts', line: 3, hint: 'fix', dimension: 'd1' },
      { severity: 'MED', file: 'b.ts', line: 0, hint: '' }
    ]);
  });

  it('when karpathy omits gateAction or summary, should derive them from passed', () => {
    // given: root-level payloads with passed true and false
    // when: parsed
    // then: gateAction follows passed and the summary falls back
    const passed = parseKarpathyEnvelope(JSON.stringify({ passed: true }), 1, Date.now());
    expect(passed).toMatchObject({
      passed: true,
      gateAction: 'pass',
      summary: 'karpathy review',
      violations: []
    });
    const failed = parseKarpathyEnvelope(JSON.stringify({ passed: false }), 0, Date.now());
    expect(failed).toMatchObject({ passed: false, gateAction: 'block' });
    const oddAction = parseKarpathyEnvelope(
      JSON.stringify({ passed: true, gateAction: 'strange' }),
      0,
      Date.now()
    );
    expect(oddAction.gateAction).toBe('warn');
  });

  it('when code-review emits the karpathy shape, should only change the kind', () => {
    // given: a valid karpathy-compatible payload
    // when: parseCodeReviewEnvelope runs
    // then: the result is identical except for kind code-review
    const raw = JSON.stringify({ data: { passed: true, gateAction: 'pass', summary: 'ok' } });
    const review = parseCodeReviewEnvelope(raw, 0, Date.now());
    expect(review.kind).toBe('code-review');
    expect(review.passed).toBe(true);
    expect(review.summary).toBe('ok');
  });

  it('when security emits a verdict, should map verdict to passed and gateAction', () => {
    // given: security payloads for pass, warn, block and a missing verdict
    // when: parsed
    // then: passed is true only for pass and an invalid verdict warns
    const pass = parseSecurityEnvelope(
      JSON.stringify({ data: { verdict: 'pass', summary: 's', violations: ['raw'] } }),
      0,
      Date.now()
    );
    expect(pass).toMatchObject({ passed: true, gateAction: 'pass', summary: 's' });
    expect(pass.violations).toEqual([{ severity: 'MED', file: '<unknown>', line: 0, hint: 'raw' }]);
    const warn = parseSecurityEnvelope(JSON.stringify({ verdict: 'warn' }), 0, Date.now());
    expect(warn).toMatchObject({ passed: false, gateAction: 'warn', summary: 'security review' });
    const block = parseSecurityEnvelope(JSON.stringify({ verdict: 'block' }), 1, Date.now());
    expect(block).toMatchObject({ passed: false, gateAction: 'block' });
    const fallback = parseSecurityEnvelope(JSON.stringify({}), 1, Date.now());
    expect(fallback).toMatchObject({ passed: false, gateAction: 'warn' });
  });

  it('when perf emits a verdict, should use the same verdict mapping with a perf summary', () => {
    // given: perf payloads with and without verdict
    // when: parsed
    // then: verdict drives passed/gateAction and summary falls back
    const ok = parsePerfEnvelope(JSON.stringify({ data: { verdict: 'pass' } }), 0, Date.now());
    expect(ok).toMatchObject({
      kind: 'perf-baseline',
      passed: true,
      gateAction: 'pass',
      summary: 'perf baseline review'
    });
    const bad = parsePerfEnvelope(JSON.stringify({ verdict: 'block' }), 0, Date.now());
    expect(bad).toMatchObject({ passed: false, gateAction: 'block' });
    const fallback = parsePerfEnvelope(JSON.stringify({}), 0, Date.now());
    expect(fallback).toMatchObject({ passed: true, gateAction: 'pass' });
  });

  it('when verdict-aggregate lists reasons, should normalize strings, objects and primitives', () => {
    // given: a verdict payload with every reason shape
    // when: parsed
    // then: each reason becomes a graded violation and the summary names the verdict
    const payload = {
      data: {
        verdict: 'block',
        reasons: [
          'string reason',
          { severity: 'CRITICAL', file: 'x.ts', line: 9, hint: 'fix it' },
          {},
          null,
          42
        ]
      }
    };
    const envelope = parseVerdictAggregateEnvelope(JSON.stringify(payload), 1, Date.now());
    expect(envelope).toMatchObject({
      kind: 'verdict-aggregate',
      passed: false,
      gateAction: 'block',
      summary: 'verdict-aggregate: block'
    });
    expect(envelope.violations).toEqual([
      { severity: 'MED', file: '<verdict>', line: 0, hint: 'string reason' },
      { severity: 'CRITICAL', file: 'x.ts', line: 9, hint: 'fix it' },
      { severity: 'MED', file: '<verdict>', line: 0, hint: '{}' },
      { severity: 'MED', file: '<verdict>', line: 0, hint: 'null' },
      { severity: 'MED', file: '<verdict>', line: 0, hint: '42' }
    ]);
  });

  it('when verdict-aggregate has no verdict, should fall back to the exit code', () => {
    // given: empty payloads with exit 0 and exit 1
    // when: parsed
    // then: pass or block is derived from exit code and reasons default to empty
    expect(parseVerdictAggregateEnvelope('{}', 0, Date.now())).toMatchObject({
      passed: true,
      gateAction: 'pass',
      summary: 'verdict-aggregate: pass',
      violations: []
    });
    expect(parseVerdictAggregateEnvelope('{}', 1, Date.now())).toMatchObject({
      passed: false,
      gateAction: 'block',
      summary: 'verdict-aggregate: block'
    });
  });
});

describe('render — envelopeAs and wall clock', () => {
  it('when envelopeAs renames the kind, should return a copy with every field preserved', () => {
    // given: a security envelope
    // when: envelopeAs changes its kind to code-review
    // then: kind changes and the other fields stay equal
    const base = parseSecurityEnvelope('not json', 0, Date.now());
    const renamed = envelopeAs(base, 'code-review');
    expect(renamed).not.toBe(base);
    expect(renamed).toEqual({ ...base, kind: 'code-review' });
  });

  it('when a parser measures wall time, should report a non-negative elapsed duration', () => {
    // given: a start time two seconds in the past
    // when: parsed
    // then: wallSeconds reports the elapsed seconds
    const wall = parseKarpathyEnvelope('{}', 0, Date.now() - 2000).wallSeconds;
    expect(wall).toBeGreaterThanOrEqual(1.5);
    expect(wall).toBeLessThan(30);
  });
});

describe('a11y — degraded summaries preserve the operator-facing text', () => {
  it('when a parser degrades, should keep the raw stdout summary readable', () => {
    // given: short non-JSON stdout
    // when: each non-aggregate parser degrades
    // then: the summary is the raw text rather than an empty string
    expect(parseSecurityEnvelope('boom', 1, Date.now()).summary).toBe('boom');
    expect(parsePerfEnvelope('boom', 1, Date.now()).summary).toBe('boom');
    expect(parseVerdictAggregateEnvelope('boom', 1, Date.now()).summary).toBe('boom');
  });

  it('when a violation lacks a hint, should still emit a structured violation', () => {
    // given: an object violation with only a file
    // when: normalized through karpathy
    // then: the hint defaults to an empty string rather than throwing
    const raw = JSON.stringify({ data: { passed: false, violations: [{ file: 'only.ts' }] } });
    const envelope = parseKarpathyEnvelope(raw, 0, Date.now());
    expect(envelope.violations[0]).toEqual({
      severity: 'MED',
      file: 'only.ts',
      line: 0,
      hint: ''
    });
  });
});
