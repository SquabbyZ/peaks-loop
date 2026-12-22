// tests/unit/services/loop/evaluator-dispatcher-markdown.test.ts
//
// Best-effort markdown → verdict-envelope fallback: verdict line matching,
// bracket/colon finding bullets, summary extraction and malformed-input
// tolerance. Dimensions covered: behavior, render, integration, a11y.
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { parseAuditMarkdownEnvelope } from '../../../../src/services/loop/evaluator-dispatcher-markdown.js';

declareDimensions('tests/unit/services/loop/evaluator-dispatcher-markdown.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

describe('behavior — input guards and verdict line matching', () => {
  it('when markdown is empty or not a string, should return null', () => {
    // given: an empty string, null, undefined and a number
    // when: each is parsed
    // then: every non-document input is refused
    expect(parseAuditMarkdownEnvelope('', 'security-review')).toBeNull();
    expect(parseAuditMarkdownEnvelope(null as unknown as string, 'security-review')).toBeNull();
    expect(parseAuditMarkdownEnvelope(undefined as unknown as string, 'perf-baseline')).toBeNull();
    expect(parseAuditMarkdownEnvelope(42 as unknown as string, 'perf-baseline')).toBeNull();
  });

  it('when the document has no verdict line, should return null', () => {
    // given: markdown without a verdict line
    // when: parsed
    // then: the result is null
    expect(parseAuditMarkdownEnvelope('# Review\n\nLooks fine.\n', 'security-review')).toBeNull();
  });

  it('when the verdict is unrecognised or wrongly cased, should return null', () => {
    // given: uppercase and unknown verdict values
    // when: parsed
    // then: only exact lowercase pass/warn/block are accepted
    expect(parseAuditMarkdownEnvelope('verdict: PASS\n', 'security-review')).toBeNull();
    expect(parseAuditMarkdownEnvelope('verdict: maybe\n', 'perf-baseline')).toBeNull();
  });

  it('when the verdict is pass, should build a degraded passed envelope', () => {
    // given: a minimal markdown document with verdict pass
    // when: parsed as a security review
    // then: every envelope field matches the degraded contract
    const envelope = parseAuditMarkdownEnvelope('verdict: pass\n', 'security-review');
    expect(envelope).toEqual({
      kind: 'security-review',
      passed: true,
      gateAction: 'pass',
      violations: [],
      summary: '',
      wallSeconds: 0,
      degraded: true
    });
  });

  it('when the verdict is warn or block, should set passed false with that action', () => {
    // given: markdown documents with verdict warn and block
    // when: parsed under both kinds
    // then: failed verdicts never report passed true
    const warn = parseAuditMarkdownEnvelope('verdict: warn\n', 'perf-baseline');
    const block = parseAuditMarkdownEnvelope('verdict: block\n', 'perf-baseline');
    expect(warn).toMatchObject({
      kind: 'perf-baseline',
      passed: false,
      gateAction: 'warn',
      degraded: true
    });
    expect(block).toMatchObject({
      kind: 'perf-baseline',
      passed: false,
      gateAction: 'block',
      degraded: true
    });
  });

  it('when the verdict line has extra whitespace, should still match it', () => {
    // given: an indented and spaced verdict line
    // when: parsed
    // then: pass is recognised
    const envelope = parseAuditMarkdownEnvelope('\n  verdict : pass  \n', 'security-review');
    expect(envelope?.gateAction).toBe('pass');
  });
});

describe('render — findings bullets render into violation entries', () => {
  it('when bracket bullets cover every severity, should map file, line and hint', () => {
    // given: four bracket bullets, one per severity, with em dash and hyphen
    // when: parsed
    // then: each bullet becomes a violation tagged with the envelope kind
    const md = [
      'verdict: warn',
      '## Findings',
      '- [CRITICAL] sec @ src/a.ts:3 — leaked secret',
      '- [HIGH] auth @ src/b.ts:12 - missing guard  ',
      '- [MED] perf @ src/c.ts:7 — slow loop',
      '- [LOW] style @ src/d.ts:1 — trailing space'
    ].join('\n');
    const envelope = parseAuditMarkdownEnvelope(md, 'security-review');
    expect(envelope?.violations).toEqual([
      {
        severity: 'CRITICAL',
        file: 'src/a.ts',
        line: 3,
        hint: 'leaked secret',
        dimension: 'security-review'
      },
      {
        severity: 'HIGH',
        file: 'src/b.ts',
        line: 12,
        hint: 'missing guard',
        dimension: 'security-review'
      },
      {
        severity: 'MED',
        file: 'src/c.ts',
        line: 7,
        hint: 'slow loop',
        dimension: 'security-review'
      },
      {
        severity: 'LOW',
        file: 'src/d.ts',
        line: 1,
        hint: 'trailing space',
        dimension: 'security-review'
      }
    ]);
  });

  it('when colon bullets are used, should parse hint, file and line', () => {
    // given: colon-form finding bullets
    // when: parsed as perf baseline
    // then: both bullets are extracted with trimmed hints
    const md = [
      'verdict: block',
      '## Findings',
      '- HIGH: hardcoded password in src/auth.ts:42',
      '  - LOW: unused import in src/util.ts:9  '
    ].join('\n');
    const envelope = parseAuditMarkdownEnvelope(md, 'perf-baseline');
    expect(envelope?.violations).toEqual([
      {
        severity: 'HIGH',
        file: 'src/auth.ts',
        line: 42,
        hint: 'hardcoded password',
        dimension: 'perf-baseline'
      },
      {
        severity: 'LOW',
        file: 'src/util.ts',
        line: 9,
        hint: 'unused import',
        dimension: 'perf-baseline'
      }
    ]);
  });

  it('when a Findings section is absent or holds no bullets, should return no violations', () => {
    // given: a document with no Findings heading and one with only prose
    // when: parsed
    // then: violations stay empty
    expect(
      parseAuditMarkdownEnvelope('verdict: pass\n\n## Summary\nok\n', 'perf-baseline')?.violations
    ).toEqual([]);
    expect(
      parseAuditMarkdownEnvelope('verdict: pass\n## Findings\nplain prose\n', 'perf-baseline')
        ?.violations
    ).toEqual([]);
  });

  it('when bullets are malformed or non-dash, should skip them without throwing', () => {
    // given: bullets that fail both patterns and a non-bullet line
    // when: parsed
    // then: only the well-formed bullet is kept
    const md = [
      'verdict: warn',
      '## Findings',
      '* [HIGH] star @ src/a.ts:1 — wrong marker',
      '- [INFO] unknown @ src/b.ts:2 — bad severity',
      '- HIGH: missing location',
      '- [HIGH] auth @ src/c.ts — missing line number',
      '- [HIGH] auth @ src/c.ts:4 — valid one'
    ].join('\n');
    const envelope = parseAuditMarkdownEnvelope(md, 'perf-baseline');
    expect(envelope?.violations).toHaveLength(1);
    expect(envelope?.violations[0]?.file).toBe('src/c.ts');
    expect(envelope?.violations[0]?.line).toBe(4);
  });
});

describe('integration — summary section extraction', () => {
  it('when a Summary section exists, should trim it and stop at the next heading', () => {
    // given: a Summary section followed by another H2 heading
    // when: parsed
    // then: the summary is trimmed and excludes the next section
    const md = [
      'verdict: pass',
      '## Summary',
      '',
      '  All checks passed.  ',
      '',
      '## Findings',
      '- [LOW] style @ src/a.ts:1 — irrelevant'
    ].join('\n');
    const envelope = parseAuditMarkdownEnvelope(md, 'security-review');
    expect(envelope?.summary).toBe('All checks passed.');
    expect(envelope?.violations).toHaveLength(1);
  });

  it('when Summary is absent, should report an empty summary', () => {
    // given: a verdict-only document with no Summary heading
    // when: parsed
    // then: summary defaults to the empty string
    expect(parseAuditMarkdownEnvelope('verdict: warn\n', 'perf-baseline')?.summary).toBe('');
  });

  it('when Summary is the last section and empty, should report an empty summary', () => {
    // given: a trailing empty Summary heading
    // when: parsed
    // then: summary is an empty string rather than whitespace
    expect(
      parseAuditMarkdownEnvelope('verdict: pass\n## Summary\n   \n', 'security-review')?.summary
    ).toBe('');
  });

  it('when a heading has trailing spaces, should still recognise it', () => {
    // given: Summary and Findings headings with trailing spaces
    // when: parsed
    // then: both sections are recognised despite the spacing
    const md = 'verdict: pass\n## Summary   \nShort.\n## Findings   \n- [LOW] x @ a.ts:1 — y\n';
    const envelope = parseAuditMarkdownEnvelope(md, 'security-review');
    expect(envelope?.summary).toBe('Short.');
    expect(envelope?.violations).toHaveLength(1);
  });
});

describe('a11y — degraded flag signals the fallback to the reader', () => {
  it('when markdown is parsed, should always mark the envelope degraded', () => {
    // given: a valid markdown document
    // when: parsed
    // then: degraded is true so the user knows it was a best-effort fallback
    const envelope = parseAuditMarkdownEnvelope('verdict: warn\n', 'security-review');
    expect(envelope?.degraded).toBe(true);
    expect(envelope?.wallSeconds).toBe(0);
  });
});
