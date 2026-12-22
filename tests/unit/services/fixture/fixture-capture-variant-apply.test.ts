// tests/unit/services/fixture/fixture-capture-variant-apply.test.ts
//
// Deterministic edge-case transformations used by derived fixture capture:
// every variant, both frontmatter and bare-body shapes, parser-load-bearing
// line protection and the default/changed-passthrough arms.
//
// Dimensions: behavior + render. Integration omitted (pure in-memory string
// transform, no fs/process/network boundary); a11y omitted (fixture markdown
// data has no CLI text, exit code or user-facing error surface).

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { applyEdgeCaseVariant } from '../../../../src/services/fixture/fixture-capture-variant-apply.js';
import type { EdgeCaseVariant } from '../../../../src/services/fixture/fixture-capture-types.js';

declareDimensions(
  'tests/unit/services/fixture/fixture-capture-variant-apply.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure in-memory string transform with no filesystem, process or network boundary'
    },
    {
      dim: 'a11y',
      reason: 'output is fixture markdown data; there is no CLI text, exit code or error surface'
    }
  ]
);

const ENVELOPE = [
  '---',
  'verdict: warn',
  'passed: false',
  '---',
  '## Summary',
  'Overall: needs work',
  '## Findings',
  'Issue: broken'
].join('\n');

describe('(behavior) applyEdgeCaseVariant transformations', () => {
  it('when chinese-colon is applied, should fullwidth-mutate body prose but keep frontmatter ASCII', () => {
    // given: a frontmatter envelope with Summary and Findings sections
    // when: the chinese-colon variant is applied
    // then: frontmatter keeps ASCII colons while both body sections get fullwidth colons
    const out = applyEdgeCaseVariant(ENVELOPE, 'chinese-colon');
    expect(out).toBe(
      [
        '---',
        'verdict: warn',
        'passed: false',
        '---',
        '## Summary',
        'Overall： needs work',
        '## Findings',
        'Issue： broken'
      ].join('\n')
    );
  });

  it('when chinese-colon meets body property lines, should mutate prose labels and skip parser keys', () => {
    // given: a frontmatter envelope with no Summary/Findings sections and mixed label lines
    // when: the chinese-colon variant is applied
    // then: prose labels are rewritten while verdict/passed/gateAction lines stay ASCII
    const raw = [
      '---',
      'kind: karpathy-review',
      '---',
      'Authors: Alice',
      'verdict : warn',
      'Verdict: pass',
      'passed: false',
      'gateAction: allow',
      'GATEACTION : deny',
      'details: some text'
    ].join('\n');
    const out = applyEdgeCaseVariant(raw, 'chinese-colon');
    expect(out).toBe(
      [
        '---',
        'kind: karpathy-review',
        '---',
        'Authors：Alice',
        'verdict : warn',
        'Verdict: pass',
        'passed: false',
        'gateAction: allow',
        'GATEACTION : deny',
        'details：some text'
      ].join('\n')
    );
  });

  it('when chinese-colon is applied to a bare body, should mutate it without adding frontmatter', () => {
    // given: markdown with a Summary section and no frontmatter
    // when: the chinese-colon variant is applied
    // then: the bare body is returned with the fullwidth colon preserved and no frontmatter
    const out = applyEdgeCaseVariant('## Summary\nResult: ok', 'chinese-colon');
    expect(out).toBe('## Summary\nResult： ok');
    expect(out.startsWith('---')).toBe(false);
  });

  it('when yaml-frontmatter-variation is applied, should CRLF-ify only the frontmatter', () => {
    // given: a frontmatter envelope with several keys and a multiline body
    // when: the yaml-frontmatter-variation variant is applied
    // then: frontmatter newlines become CRLF while the body newline stays LF
    const raw = '---\nkind: audit\nverdict: warn\n---\nbody line\nsecond';
    const out = applyEdgeCaseVariant(raw, 'yaml-frontmatter-variation');
    expect(out).toBe('---\r\nkind: audit\r\nverdict: warn\r\n---\nbody line\nsecond');
  });

  it('when yaml-frontmatter-variation sees no frontmatter, should prepend a BOM and CRLF the first newline', () => {
    // given: two bare markdown bodies, one multiline and one single-line
    // when: the yaml-frontmatter-variation variant is applied to both
    // then: a BOM is prepended and only the first newline is converted
    const outMulti = applyEdgeCaseVariant(
      'line one\nline two\nline three',
      'yaml-frontmatter-variation'
    );
    const outSingle = applyEdgeCaseVariant('single line', 'yaml-frontmatter-variation');
    expect(outMulti).toBe('\uFEFFline one\r\nline two\nline three');
    expect(outSingle).toBe('\uFEFFsingle line');
  });

  it('when double-format is applied, should append a parseable embedded JSON block', () => {
    // given: an envelope body
    // when: the double-format variant is applied
    // then: the appended fenced JSON block carries the embedded verdict payload
    const raw = '---\nverdict: pass\n---\nbody';
    const out = applyEdgeCaseVariant(raw, 'double-format');
    expect(out.startsWith(`${raw}\n\n## Embedded JSON\n\n\`\`\`json\n`)).toBe(true);
    const match = /```json\n([\s\S]*?)\n```/.exec(out);
    expect(match).not.toBeNull();
    const parsed = JSON.parse(match?.[1] ?? '') as {
      verdict: string;
      summary: string;
      violations: Array<{ dimension: string; severity: string; hint: string }>;
    };
    expect(parsed.verdict).toBe('warn');
    expect(parsed.summary).toBe('embedded json inside markdown');
    expect(parsed.violations[0]).toMatchObject({
      dimension: 'embed',
      severity: 'HIGH',
      hint: 'embedded json'
    });
  });

  it('when empty-body sees a Summary followed by another section, should truncate at that section', () => {
    // given: a frontmatter envelope with Summary followed by Findings
    // when: the empty-body variant is applied
    // then: everything from the following section onward is removed
    const raw = [
      '---',
      'kind: audit',
      '---',
      '## Summary',
      'summary body',
      '## Findings',
      'x'
    ].join('\n');
    const out = applyEdgeCaseVariant(raw, 'empty-body');
    expect(out).toBe('---\nkind: audit\n---\n## Summary\nsummary body');
    expect(out).not.toContain('## Findings');
  });

  it('when empty-body sees a terminal Summary without a trailing section, should replace its body', () => {
    // given: a frontmatter envelope ending in a Summary section
    // when: the empty-body variant is applied
    // then: the Summary body is replaced with the no-body sentinel
    const raw = '---\nkind: audit\n---\n## Summary\nsummary body\nmore body';
    const out = applyEdgeCaseVariant(raw, 'empty-body');
    expect(out).toBe('---\nkind: audit\n---\n## Summary\n\n(no body)\n');
  });

  it('when empty-body sees a sectionless body with frontmatter, should keep only load-bearing lines', () => {
    // given: a frontmatter envelope whose body mixes parser keys and prose
    // when: the empty-body variant is applied
    // then: load-bearing lines and blank lines survive, prose lines do not
    const raw = [
      '---',
      'session: s1',
      '---',
      'verdict: warn',
      'details: drop me',
      '  passed : true',
      'gateAction: allow',
      'verdict ：blocked',
      'free text',
      '',
      'verdict: second'
    ].join('\n');
    const out = applyEdgeCaseVariant(raw, 'empty-body');
    expect(out).toBe(
      [
        '---',
        'session: s1',
        '---',
        'verdict: warn',
        '  passed : true',
        'gateAction: allow',
        'verdict ：blocked',
        '',
        'verdict: second'
      ].join('\n')
    );
  });

  it('when empty-body sees a sectionless bare body, should return kept lines without frontmatter', () => {
    // given: bare markdown with verdict/passed lines and prose
    // when: the empty-body variant is applied
    // then: only the load-bearing lines and blank line remain, with no frontmatter wrapper
    const out = applyEdgeCaseVariant('verdict: warn\nnoise\n\npassed: false', 'empty-body');
    expect(out).toBe('verdict: warn\n\npassed: false');
    expect(out.startsWith('---')).toBe(false);
  });

  it('when empty-body sees a sectionless frontmatter body with no parser keys, should leave an empty body', () => {
    // given: a frontmatter envelope whose body is plain prose
    // when: the empty-body variant is applied
    // then: frontmatter is retained and the body is emptied
    const out = applyEdgeCaseVariant('---\na: b\n---\nhello world', 'empty-body');
    expect(out).toBe('---\na: b\n---\n');
  });

  it('when multi-findings finds a Findings block, should append a duplicate copy', () => {
    // given: an envelope with a Findings block followed by another section
    // when: the multi-findings variant is applied
    // then: the Findings block is appended once with a blank line separator
    const raw = '## Findings\none: x\n## Notes\nafter';
    const out = applyEdgeCaseVariant(raw, 'multi-findings');
    expect(out).toBe(`${raw}\n\n## Findings\none: x`);
  });

  it('when multi-findings sees Findings at the end of the envelope, should append the terminal block', () => {
    // given: a frontmatter envelope ending with a Findings section
    // when: the multi-findings variant is applied
    // then: the terminal Findings block is duplicated
    const raw = '---\na: b\n---\n## Summary\ns\n## Findings\none: x';
    const out = applyEdgeCaseVariant(raw, 'multi-findings');
    expect(out).toBe(`${raw}\n\n## Findings\none: x`);
  });

  it('when multi-findings sees no Findings block, should duplicate the first body line', () => {
    // given: one frontmatter envelope and one bare body without Findings
    // when: the multi-findings variant is applied to both
    // then: each appends its first body line after a newline
    const withFm = '---\na: b\n---\nfirst body\nsecond body';
    const bare = 'first body\nsecond body';
    const outFm = applyEdgeCaseVariant(withFm, 'multi-findings');
    const outBare = applyEdgeCaseVariant(bare, 'multi-findings');
    expect(outFm).toBe(`${withFm}\nfirst body\n`);
    expect(outBare).toBe(`${bare}\nfirst body\n`);
  });

  it('when multi-findings sees a single-line body without frontmatter, should return it unchanged', () => {
    // given: a one-line bare body with no newline
    // when: the multi-findings variant is applied
    // then: there is no line boundary to duplicate so the raw string is returned
    const out = applyEdgeCaseVariant('only line', 'multi-findings');
    expect(out).toBe('only line');
  });

  it('when historical-canonical is requested, should return the capture byte-for-byte', () => {
    // given: an arbitrary raw envelope
    // when: the historical-canonical variant is applied
    // then: no transformation is performed
    const out = applyEdgeCaseVariant(ENVELOPE, 'historical-canonical');
    expect(out).toBe(ENVELOPE);
  });

  it('when an unknown variant reaches the switch default, should return the raw string unchanged', () => {
    // given: a variant value outside the compile-time union
    // when: the unknown variant is applied
    // then: the default arm passes the raw input through
    const raw = 'bare body';
    const unknownVariant = 'not-a-real-variant' as unknown as EdgeCaseVariant;
    const out = applyEdgeCaseVariant(raw, unknownVariant);
    expect(out).toBe(raw);
  });
});

describe('(render) transformed output shape', () => {
  it('when variants wrap the same envelope, should preserve frontmatter delimiters except for BOM cases', () => {
    // given: a frontmatter envelope
    // when: the frontmatter-preserving variants are applied
    // then: each keeps the envelope delimiter lines around the body
    const colon = applyEdgeCaseVariant(ENVELOPE, 'chinese-colon');
    const yaml = applyEdgeCaseVariant(ENVELOPE, 'yaml-frontmatter-variation');
    const doubled = applyEdgeCaseVariant(ENVELOPE, 'double-format');
    expect(colon.startsWith('---\nverdict: warn\npassed: false\n---\n')).toBe(true);
    expect(yaml.startsWith('---\r\nverdict: warn\r\npassed: false\r\n---\n')).toBe(true);
    expect(doubled.startsWith(ENVELOPE)).toBe(true);
  });
});
