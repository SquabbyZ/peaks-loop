// tests/unit/services/verdict/envelopes-adapter.test.ts
//
// Public envelope parsers (karpathy / security / perf) and the
// AnyEnvelope → AggregatorInput union adapter, exercised through the
// `./envelopes.js` re-export path.
//
// Dimensions covered:
//   - behavior:    parser guards, JSON vs markdown fallback and union mapping
//   - a11y:        stable rejection semantics and exact diagnostic fields
// Omitted:
//   - render:      parsers return structured objects, never formatted output
//   - integration: pure string/JSON transforms with no filesystem or process IO

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  envelopesToAggregatorInput,
  parseKarpathyEnvelope,
  parsePerfEnvelope,
  parseSecurityEnvelope,
  type AnyEnvelope
} from '../../../../src/services/verdict/envelopes.js';

declareDimensions(
  'tests/unit/services/verdict/envelopes-adapter.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'returns structured parser results, never formatted output' },
    { dim: 'integration', reason: 'pure string/JSON transforms with no filesystem or process IO' }
  ]
);

describe('Scenario: behavior — envelope parsers and union adapter', () => {
  it('when parseKarpathyEnvelope sees invalid input, should return null', () => {
    // given: empty, non-string and partially specified markdown
    // when: parseKarpathyEnvelope runs
    // then: every incomplete input is rejected
    expect(parseKarpathyEnvelope('')).toBeNull();
    expect(parseKarpathyEnvelope(null as unknown as string)).toBeNull();
    expect(parseKarpathyEnvelope('passed: true')).toBeNull();
    expect(parseKarpathyEnvelope('gateAction: pass')).toBeNull();
  });

  it('when parseKarpathyEnvelope sees gateAction or verdict, should parse state and violations', () => {
    // given: markdown with gateAction plus a violation and one with the verdict alias
    // when: parseKarpathyEnvelope runs
    // then: gateAction, passed and violations are returned
    const md = [
      'gateAction: warn',
      'passed: false',
      '## Violations',
      '- [HIGH] src/a.ts:1 — bad (simplicity-first)'
    ].join('\n');
    expect(parseKarpathyEnvelope(md)).toEqual({
      passed: false,
      gateAction: 'warn',
      violations: [
        {
          guideline: 'simplicity-first',
          severity: 'HIGH',
          file: 'src/a.ts',
          line: 1,
          hint: 'bad'
        }
      ]
    });
    expect(parseKarpathyEnvelope('verdict: block\npassed: true\n')).toEqual({
      passed: true,
      gateAction: 'block',
      violations: []
    });
  });

  it('when parseSecurityEnvelope receives JSON, should accept only a valid envelope', () => {
    // given: an empty string, valid JSON envelope and invalid JSON envelope
    // when: parseSecurityEnvelope parses each input
    // then: only the valid envelope is returned
    const envelope = {
      verdict: 'pass' as const,
      violations: [],
      summary: 'clean'
    };
    expect(parseSecurityEnvelope('')).toBeNull();
    expect(parseSecurityEnvelope(null as unknown as string)).toBeNull();
    expect(parseSecurityEnvelope(JSON.stringify(envelope))).toEqual(envelope);
    expect(parseSecurityEnvelope('{"verdict":"nope"}')).toBeNull();
    expect(
      parseSecurityEnvelope(JSON.stringify({ ...envelope, violations: [{ line: 'x' }] }))
    ).toBeNull();
  });

  it('when parseSecurityEnvelope receives audit markdown, should parse both finding shapes', () => {
    // given: frontmatter markdown with shape A and shape B findings
    // when: parseSecurityEnvelope runs the markdown fallback
    // then: a valid SecurityAuditEnvelope is returned
    const shapeA = [
      '---',
      'verdict: block',
      '---',
      '## Summary',
      'Found secret',
      '## Findings',
      '- [HIGH] auth @ src/a.ts:3 — secret'
    ].join('\n');
    expect(parseSecurityEnvelope(shapeA)).toEqual({
      verdict: 'block',
      summary: 'Found secret',
      violations: [
        {
          dimension: 'auth',
          severity: 'HIGH',
          file: 'src/a.ts',
          line: 3,
          hint: 'secret'
        }
      ]
    });

    const shapeB = [
      '---',
      'verdict: warn',
      '---',
      '## Findings',
      '- HIGH: hardcoded password in src/auth.ts:42'
    ].join('\n');
    expect(parseSecurityEnvelope(shapeB)?.violations).toEqual([
      {
        dimension: 'high',
        severity: 'HIGH',
        file: 'src/auth.ts',
        line: 42,
        hint: 'hardcoded password'
      }
    ]);
    expect(parseSecurityEnvelope('## Summary\nno verdict\n')).toBeNull();
  });

  it('when parsePerfEnvelope receives JSON or markdown, should validate and parse it', () => {
    // given: a valid JSON perf envelope, invalid JSON envelope and markdown audit
    // when: parsePerfEnvelope parses each input
    // then: valid JSON and markdown yield envelopes; malformed inputs yield null
    const envelope = {
      verdict: 'warn' as const,
      violations: [
        {
          dimension: 'render',
          severity: 'HIGH' as const,
          file: 'src/ui.tsx',
          line: 12,
          hint: 'slow render'
        }
      ],
      summary: 'Perf summary'
    };
    expect(parsePerfEnvelope('')).toBeNull();
    expect(parsePerfEnvelope(null as unknown as string)).toBeNull();
    expect(parsePerfEnvelope(JSON.stringify(envelope))).toEqual(envelope);
    expect(parsePerfEnvelope('{"verdict":"pass"}')).toBeNull();
    expect(
      parsePerfEnvelope(
        [
          '---',
          'verdict: warn',
          '---',
          '## Summary',
          'Perf summary',
          '## Findings',
          '- [HIGH] render @ src/ui.tsx:12 — slow render'
        ].join('\n')
      )
    ).toEqual(envelope);
  });

  it('when envelopes mix kinds and nulls, should build the legacy aggregator input', () => {
    // given: one envelope of each kind plus null and empty lists
    // when: envelopesToAggregatorInput adapts them
    // then: nulls are skipped and each kind maps to its legacy key
    const security: AnyEnvelope = {
      kind: 'security',
      envelope: { verdict: 'pass', violations: [], summary: 'security ok' }
    };
    const perf: AnyEnvelope = {
      kind: 'perf',
      envelope: { verdict: 'warn', violations: [], summary: 'perf warn' }
    };
    const karpathy: AnyEnvelope = {
      kind: 'karpathy',
      envelope: { passed: true, violations: [], gateAction: 'pass' }
    };
    const mut: AnyEnvelope = {
      kind: 'mut',
      envelope: { passed: true, killRate: 1, weakRate: 0, violations: [] }
    };
    const qa: AnyEnvelope = {
      kind: 'qa',
      envelope: { verdict: 'return-to-rd', reportPath: 'qa/report.md' }
    };

    expect(envelopesToAggregatorInput([])).toEqual({});
    expect(envelopesToAggregatorInput([null, null])).toEqual({});
    expect(envelopesToAggregatorInput([null, security, perf, karpathy, mut, qa])).toEqual({
      security: security.envelope,
      perf: perf.envelope,
      karpathy: karpathy.envelope,
      mut: mut.envelope,
      qa: qa.envelope
    });
  });
});
