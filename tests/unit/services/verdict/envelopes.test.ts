// tests/unit/services/verdict/envelopes.test.ts
//
// Pure parsers for the five verdict envelopes (karpathy violations, mut JSON,
// QA markdown, audit markdown + findings). Public wrappers and the union
// adapter live in `envelopes-adapter.test.ts`.
//
// Dimensions covered:
//   - behavior:    every parser branch, strict validation and null fallbacks
//   - a11y:        stable rejection semantics and exact diagnostic fields
// Omitted:
//   - render:      parsers return structured objects, never formatted output
//   - integration: pure string/JSON transforms with no filesystem or process IO

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  matchEnum,
  parseAuditMarkdown,
  parseFindingBullet,
  parseKarpathyViolations,
  parseMutEnvelope,
  parseQaEnvelope
} from '../../../../src/services/verdict/envelopes.js';

declareDimensions(
  'tests/unit/services/verdict/envelopes.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'returns structured parser results, never formatted output' },
    { dim: 'integration', reason: 'pure string/JSON transforms with no filesystem or process IO' }
  ]
);

type AuditCandidate = {
  verdict: 'pass' | 'warn' | 'block';
  violations: ReadonlyArray<{
    dimension: string;
    severity: 'CRITICAL' | 'HIGH' | 'MED' | 'LOW';
    file: string;
    line: number;
    hint: string;
  }>;
  summary: string;
};

const acceptAudit = (value: unknown): value is AuditCandidate =>
  typeof value === 'object' && value !== null && 'verdict' in value;

describe('Scenario: behavior — karpathy and mut parsers', () => {
  it('when violations markdown has valid and malformed bullets, should parse only valid ones', () => {
    // given: a Violations section with valid bullets, unknown guideline and malformed lines
    // when: parseKarpathyViolations scans it
    // then: only supported guideline tags in valid bullet shape are returned
    const md = [
      '## Violations',
      '- [HIGH] src/a.ts:12 — missing guard (simplicity-first)',
      '- [CRITICAL] src/b.ts:3 - slow loop (think-before-coding)',
      '  - [MED] packages/x/y.ts:99 — nested bullet (surgical-changes)',
      '- [LOW] src/d.ts:1 — unknown guideline (made-up)',
      '- not a violation',
      '- [HIGH] src/no-line.ts — no line (simplicity-first)',
      '- [LOW] src/e.ts:5 — goal ok (goal-driven-execution)'
    ].join('\n');

    expect(parseKarpathyViolations(md)).toEqual([
      {
        guideline: 'simplicity-first',
        severity: 'HIGH',
        file: 'src/a.ts',
        line: 12,
        hint: 'missing guard'
      },
      {
        guideline: 'think-before-coding',
        severity: 'CRITICAL',
        file: 'src/b.ts',
        line: 3,
        hint: 'slow loop'
      },
      {
        guideline: 'surgical-changes',
        severity: 'MED',
        file: 'packages/x/y.ts',
        line: 99,
        hint: 'nested bullet'
      },
      {
        guideline: 'goal-driven-execution',
        severity: 'LOW',
        file: 'src/e.ts',
        line: 5,
        hint: 'goal ok'
      }
    ]);
  });

  it('when no violations section exists, should return an empty list', () => {
    // given: markdown without a Violations heading and one with an empty section
    // when: parseKarpathyViolations runs
    // then: both return an empty list
    expect(parseKarpathyViolations('# Review\nnothing here\n')).toEqual([]);
    expect(parseKarpathyViolations('## Violations\n')).toEqual([]);
  });

  it('when mut input is not an object or misses fields, should return null', () => {
    // given: primitives, non-boolean passed and non-finite rates
    // when: parseMutEnvelope validates each value
    // then: every invalid candidate is rejected with null
    const base = { passed: true, killRate: 0.8, weakRate: 0.1, violations: [] };
    const invalid: unknown[] = [
      null,
      'text',
      5,
      [],
      { ...base, passed: 'yes' },
      { ...base, killRate: '0.8' },
      { ...base, killRate: Number.NaN },
      { ...base, killRate: Number.POSITIVE_INFINITY },
      { ...base, weakRate: '0.1' },
      { ...base, weakRate: Number.NEGATIVE_INFINITY },
      { ...base, violations: 'none' },
      { ...base, violations: [null] },
      { ...base, violations: [{ kind: 1, actual: 1, threshold: 1 }] },
      { ...base, violations: [{ kind: 'k', actual: '1', threshold: 1 }] },
      { ...base, violations: [{ kind: 'k', actual: 1, threshold: '1' }] }
    ];

    for (const candidate of invalid) {
      expect(parseMutEnvelope(candidate)).toBeNull();
    }
  });

  it('when mut input has valid fields, should return the normalized envelope', () => {
    // given: a valid mut JSON object with one violation and an extra field
    // when: parseMutEnvelope validates and projects it
    // then: the projected envelope keeps only the contract fields
    const result = parseMutEnvelope({
      passed: false,
      killRate: 0.42,
      weakRate: 0.15,
      violations: [{ kind: 'survived', actual: 0.42, threshold: 0.9, extra: 'ignored' }],
      extraTop: true
    });
    expect(result).toEqual({
      passed: false,
      killRate: 0.42,
      weakRate: 0.15,
      violations: [{ kind: 'survived', actual: 0.42, threshold: 0.9 }]
    });
  });
});

describe('Scenario: behavior — QA and audit markdown parsers', () => {
  it('when QA markdown is empty, non-string or lacks a valid verdict, should return null', () => {
    // given: empty, non-string and invalid verdict inputs
    // when: parseQaEnvelope parses them
    // then: all malformed inputs are rejected with null
    expect(parseQaEnvelope('')).toBeNull();
    expect(parseQaEnvelope(null as unknown as string)).toBeNull();
    expect(parseQaEnvelope('no verdict line here')).toBeNull();
    expect(parseQaEnvelope('verdict: FAIL')).toBeNull();
  });

  it('when QA markdown carries a verdict, should parse optional reportPath', () => {
    // given: verdict-only markdown and verdict plus reportPath markdown
    // when: parseQaEnvelope parses both
    // then: reportPath is present only when the line exists, trimmed
    expect(parseQaEnvelope('verdict: pass')).toEqual({ verdict: 'pass' });
    expect(parseQaEnvelope('  verdict : return-to-rd  \n reportPath : qa/report.md  \n')).toEqual({
      verdict: 'return-to-rd',
      reportPath: 'qa/report.md'
    });
    expect(parseQaEnvelope('reportPath: qa/x.md\nverdict: blocked')).toEqual({
      verdict: 'blocked',
      reportPath: 'qa/x.md'
    });
  });

  it('when audit markdown has frontmatter and findings, should extract verdict and bullets', () => {
    // given: a frontmatter audit document with both finding shapes and noise bullets
    // when: parseAuditMarkdown runs with an accepting guard
    // then: the verdict, summary and parsed findings are returned
    const md = [
      '---',
      'schemaVersion: 1',
      'verdict: warn',
      'violationsCount: 2',
      '---',
      '## Summary',
      'Test security envelope for dogfood.',
      '',
      '## Findings',
      '- [HIGH] auth @ src/auth.ts:42 — hardcoded password',
      '- CRITICAL: secret leak in src/key.ts:7',
      '- (none)',
      '- malformed bullet',
      '',
      '## Verdict',
      'verdict: pass',
      'CRITICAL: 0'
    ].join('\n');

    expect(parseAuditMarkdown(md, acceptAudit)).toEqual({
      verdict: 'warn',
      violations: [
        {
          dimension: 'auth',
          severity: 'HIGH',
          file: 'src/auth.ts',
          line: 42,
          hint: 'hardcoded password'
        },
        {
          dimension: 'critical',
          severity: 'CRITICAL',
          file: 'src/key.ts',
          line: 7,
          hint: 'secret leak'
        }
      ],
      summary: 'Test security envelope for dogfood.'
    });
  });

  it('when frontmatter lacks a verdict, should fall back to the body Verdict section', () => {
    // given: frontmatter without verdict and a body Verdict block
    // when: parseAuditMarkdown scans the body fallback
    // then: the body verdict wins with the summary above it
    const md = [
      '---',
      'schemaVersion: 1',
      '---',
      '## Summary',
      'Body',
      '## Verdict',
      'verdict: pass'
    ].join('\n');
    expect(parseAuditMarkdown(md, acceptAudit)).toEqual({
      verdict: 'pass',
      violations: [],
      summary: 'Body'
    });
  });

  it('when no frontmatter exists, should read verdict from the body', () => {
    // given: body-only markdown with a Verdict section and one with no section
    // when: parseAuditMarkdown runs both forms
    // then: both yield the line-anchored verdict
    expect(
      parseAuditMarkdown('## Summary\nHello\n## Verdict\nverdict: block\n', acceptAudit)
    ).toEqual({ verdict: 'block', violations: [], summary: 'Hello' });
    expect(parseAuditMarkdown('verdict: warn\n', acceptAudit)).toEqual({
      verdict: 'warn',
      violations: [],
      summary: ''
    });
  });

  it('when no verdict line exists anywhere, should return null', () => {
    // given: frontmatter and body without any valid verdict value
    // when: parseAuditMarkdown runs
    // then: the parse yields null
    expect(parseAuditMarkdown('---\nverdict: maybe\n---\n## Summary\nx\n', acceptAudit)).toBeNull();
    expect(parseAuditMarkdown('## Summary\nx\n', acceptAudit)).toBeNull();
  });

  it('when the envelope guard rejects the candidate, should return null', () => {
    // given: a valid markdown verdict and a rejecting guard that also records the candidate
    // when: parseAuditMarkdown runs
    // then: it returns null while handing the candidate shape to the guard
    let seen: unknown;
    const guard = (value: unknown): value is AuditCandidate => {
      seen = value;
      return false;
    };
    expect(parseAuditMarkdown('verdict: pass\n## Findings\n- bad\n', guard)).toBeNull();
    expect(seen).toEqual({ verdict: 'pass', violations: [], summary: '' });
  });

  it('when a finding bullet matches shape A, should parse em dash and hyphen variants', () => {
    // given: shape A bullets separated by em dash and hyphen with padding
    // when: parseFindingBullet parses each line
    // then: fields are trimmed and severity is preserved
    expect(parseFindingBullet('- [HIGH] security @ src/auth.ts:42 — hardcoded password  ')).toEqual(
      {
        severity: 'HIGH',
        dimension: 'security',
        file: 'src/auth.ts',
        line: 42,
        hint: 'hardcoded password'
      }
    );
    expect(parseFindingBullet('  - [LOW] perf @ src/x.ts:7 - slow path')).toEqual({
      severity: 'LOW',
      dimension: 'perf',
      file: 'src/x.ts',
      line: 7,
      hint: 'slow path'
    });
  });

  it('when a finding bullet matches shape B, should fall back dimension to lowercase severity', () => {
    // given: a shape B bullet with leading spaces and trailing whitespace
    // when: parseFindingBullet parses it
    // then: dimension is the lowercase severity and hint/file are trimmed
    expect(parseFindingBullet('  - MED: slow query in src/db.ts:99  ')).toEqual({
      severity: 'MED',
      dimension: 'med',
      file: 'src/db.ts',
      line: 99,
      hint: 'slow query'
    });
  });

  it('when a finding bullet is malformed, should return null', () => {
    // given: malformed bullets without severity, location or arrow separator
    // when: parseFindingBullet parses each line
    // then: every malformed bullet is rejected with null
    const malformed = [
      '-',
      'not a bullet',
      '- [HIGH] security src/auth.ts:42 — missing at sign',
      '- [HIGH] auth @ src/a.ts — missing line number',
      '- HIGH hint in src/a.ts:3',
      '- UNKNOWN: hint in src/a.ts:3',
      '- HIGH: hint in src/a.ts'
    ];
    for (const line of malformed) {
      expect(parseFindingBullet(line)).toBeNull();
    }
  });

  it('when matchEnum is given a regex, should return the first capture or null', () => {
    // given: a line-anchored enum regex and an unmatched input
    // when: matchEnum runs
    // then: it returns group one on match and null otherwise
    const re = /^\s*value\s*:\s*(yes|no)\s*$/m;
    expect(matchEnum('value: yes', re)).toBe('yes');
    expect(matchEnum('nothing', re)).toBeNull();
  });
});
