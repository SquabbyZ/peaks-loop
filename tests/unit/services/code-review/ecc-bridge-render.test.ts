// tests/unit/services/code-review/ecc-bridge-render.test.ts
//
// Validation and markdown rendering for the ECC code-review envelope bridge.
//
// Dimensions covered:
//   - behavior: envelope validation accepts only the strict shape; each
//     malformed field is refused without throwing.
//   - render: the rendered rd/code-review.md body, counts and verdict.
// Dimensions omitted:
//   - integration: pure functions; no filesystem, env, process or clock.
//   - a11y: the markdown body is returned data, not a CLI/stdout surface.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  adaptEccEnvelopeToRdCodeReview,
  isEccEnvelope
} from '../../../../src/services/code-review/ecc-bridge-render.js';
import type { EccEnvelope } from '../../../../src/services/code-review/ecc-bridge-types.js';

declareDimensions(
  'tests/unit/services/code-review/ecc-bridge-render.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'pure validation and rendering; no IO boundary' },
    { dim: 'a11y', reason: 'returns a markdown document, not a CLI or stdout surface' }
  ]
);

const VIOLATION = {
  kind: 'correctness',
  line: 12,
  snippet: 'if (x = 1)',
  hint: 'use ==='
};

describe('Scenario: behavior — isEccEnvelope validates the strict shape', () => {
  it('when the envelope is a valid pass, warn or block shape, should accept it', () => {
    // given: three well-formed envelopes, one per gate action
    // when: isEccEnvelope inspects each
    // then: every one is accepted and extra top-level keys are tolerated
    expect(isEccEnvelope({ passed: true, violations: [], gateAction: 'pass' })).toBe(true);
    expect(isEccEnvelope({ passed: false, violations: [VIOLATION], gateAction: 'warn' })).toBe(
      true
    );
    expect(
      isEccEnvelope({
        passed: false,
        violations: [{ ...VIOLATION, kind: 'naming', extra: 'ok' }],
        gateAction: 'block',
        forwardCompat: true
      })
    ).toBe(true);
  });

  it('when the envelope is not a non-null object, should reject it', () => {
    // given: null, undefined, a string, a number and an array
    // when: isEccEnvelope inspects each
    // then: every non-record value is rejected
    for (const value of [null, undefined, 'pass', 42, []]) {
      expect(isEccEnvelope(value)).toBe(false);
    }
  });

  it('when passed, violations or gateAction has the wrong type, should reject it', () => {
    // given: envelopes with malformed top-level fields
    // when: isEccEnvelope inspects each
    // then: every malformed field refuses the envelope
    expect(isEccEnvelope({ passed: 'true', violations: [], gateAction: 'pass' })).toBe(false);
    expect(isEccEnvelope({ violations: [], gateAction: 'pass' })).toBe(false);
    expect(isEccEnvelope({ passed: true, violations: {}, gateAction: 'pass' })).toBe(false);
    expect(isEccEnvelope({ passed: true, gateAction: 'pass' })).toBe(false);
    expect(isEccEnvelope({ passed: true, violations: [], gateAction: 'skip' })).toBe(false);
    expect(isEccEnvelope({ passed: true, violations: [], gateAction: 1 })).toBe(false);
  });

  it('when a violation entry has a malformed field, should reject the envelope', () => {
    // given: violations missing or mistyping each required field
    // when: isEccEnvelope inspects each
    // then: every malformed violation refuses the whole envelope
    const bad = [
      null,
      'violation',
      { ...VIOLATION, kind: 42 },
      { ...VIOLATION, line: '12' },
      { ...VIOLATION, line: Number.NaN },
      { ...VIOLATION, line: Number.POSITIVE_INFINITY },
      { ...VIOLATION, snippet: 7 },
      { ...VIOLATION, hint: undefined }
    ];
    for (const violation of bad) {
      expect(isEccEnvelope({ passed: false, violations: [violation], gateAction: 'warn' })).toBe(
        false
      );
    }
  });
});

describe('Scenario: render — adaptEccEnvelopeToRdCodeReview renders the canonical body', () => {
  it('when the gateAction is pass with no violations, should emit the empty verdict body', () => {
    // given: a passing envelope with no violations
    // when: it is adapted at a fixed rid and timestamp
    // then: Findings is empty, no fix sections appear and CRITICAL is zero
    const env: EccEnvelope = { passed: true, violations: [], gateAction: 'pass' };
    const doc = adaptEccEnvelopeToRdCodeReview(env, {
      rid: 'rid-1',
      generatedAt: '2026-12-01T00:00:00Z'
    });

    expect(doc.verdict).toBe('pass');
    expect(doc.counts).toEqual({ total: 0, byKind: {} });
    expect(doc.body).toContain('# Code review — rid-1');
    expect(doc.body).toContain('- generatedAt: 2026-12-01T00:00:00Z');
    expect(doc.body).toContain('- source: ecc:code-reviewer (Tier 7 bridge)');
    expect(doc.body).toContain('- gateAction: pass');
    expect(doc.body).toContain('- passed: true');
    expect(doc.body).toContain('- violations: 0');
    expect(doc.body).toContain('## Findings\n\n- (none)\n');
    expect(doc.body).not.toContain('## Required Fixes');
    expect(doc.body).not.toContain('## Recommended');
    expect(doc.body).toContain('## Verdict\n\nverdict: pass\nCRITICAL: 0\n');
  });

  it('when the gateAction is warn with violations, should render fixes and recommended sections', () => {
    // given: a warning envelope holding two violations of different kinds
    // when: it is adapted
    // then: both bullets render, counts group by kind and CRITICAL stays zero
    const env: EccEnvelope = {
      passed: false,
      violations: [
        VIOLATION,
        { kind: 'correctness', line: 20, snippet: 'foo()', hint: 'check null' },
        { kind: 'naming', line: 30, snippet: 'const X = 1', hint: 'use camelCase' }
      ],
      gateAction: 'warn'
    };
    const doc = adaptEccEnvelopeToRdCodeReview(env, {
      rid: 'rid-2',
      generatedAt: '2026-12-02T00:00:00Z'
    });

    expect(doc.verdict).toBe('warn');
    expect(doc.counts).toEqual({ total: 3, byKind: { correctness: 2, naming: 1 } });
    expect(doc.body).toContain('- correctness @ line 12: use === (snippet: `if (x = 1)`)');
    expect(doc.body).toContain('- [naming @ line 30] use camelCase (snippet: `const X = 1`)');
    expect(doc.body).toContain('## Recommended');
    expect(doc.body).toContain('- Address each Required Fix before transitioning to `qa-handoff`.');
    expect(doc.body).toContain('## Verdict\n\nverdict: warn\nCRITICAL: 0\n');
  });

  it('when the gateAction is block with violations, should count every violation as CRITICAL', () => {
    // given: a blocking envelope with two violations
    // when: it is adapted
    // then: the verdict block names the CRITICAL count and keeps the recommended section
    const env: EccEnvelope = {
      passed: false,
      violations: [
        VIOLATION,
        { kind: 'mutation', line: 9, snippet: 'x = 2', hint: 'avoid mutation' }
      ],
      gateAction: 'block'
    };
    const doc = adaptEccEnvelopeToRdCodeReview(env, {
      rid: 'rid-3',
      generatedAt: '2026-12-03T00:00:00Z'
    });

    expect(doc.verdict).toBe('block');
    expect(doc.counts.total).toBe(2);
    expect(doc.body).toContain('## Required Fixes');
    expect(doc.body).toContain('## Recommended');
    expect(doc.body).toContain('## Verdict\n\nverdict: block\nCRITICAL: 2\n');
  });

  it('when a pass envelope still carries violations, should render findings without CRITICAL count', () => {
    // given: an envelope whose gateAction is pass despite one reported violation
    // when: it is adapted
    // then: findings and fixes render, Recommended is omitted and CRITICAL stays zero
    const env: EccEnvelope = {
      passed: true,
      violations: [VIOLATION],
      gateAction: 'pass'
    };
    const doc = adaptEccEnvelopeToRdCodeReview(env, {
      rid: 'rid-4',
      generatedAt: '2026-12-04T00:00:00Z'
    });

    expect(doc.verdict).toBe('pass');
    expect(doc.counts).toEqual({ total: 1, byKind: { correctness: 1 } });
    expect(doc.body).toContain('## Findings\n\n- correctness @ line 12');
    expect(doc.body).toContain('## Required Fixes');
    expect(doc.body).not.toContain('## Recommended');
    expect(doc.body).toContain('verdict: pass\nCRITICAL: 0\n');
  });

  it('when a block envelope has no violations, should still emit Recommended and zero CRITICAL', () => {
    // given: a blocking gateAction with an empty violations list
    // when: it is adapted
    // then: the empty Findings and zero CRITICAL marker survive the section filter
    const env: EccEnvelope = { passed: false, violations: [], gateAction: 'block' };
    const doc = adaptEccEnvelopeToRdCodeReview(env, {
      rid: 'rid-5',
      generatedAt: '2026-12-05T00:00:00Z'
    });

    expect(doc.body).toContain('## Findings\n\n- (none)\n');
    expect(doc.body).not.toContain('## Required Fixes');
    expect(doc.body).toContain('## Recommended');
    expect(doc.body).toContain('verdict: block\nCRITICAL: 0\n');
    expect(doc.counts).toEqual({ total: 0, byKind: {} });
  });

  it('when snippets and hints carry markdown-breaking text, should defang them', () => {
    // given: a violation whose hint has CRLF, bullets and backticks and whose snippet has a fence
    // when: it is adapted
    // then: newlines collapse, fence runs disappear and a leading bullet marker is stripped
    const env: EccEnvelope = {
      passed: false,
      violations: [
        {
          kind: 'other',
          line: 1,
          snippet: '```\n- fenced\n```',
          hint: '  - use ===\r\n* careful  '
        },
        {
          kind: 'other',
          line: 2,
          snippet: 'plain `x` text',
          hint: '+ add a test'
        }
      ],
      gateAction: 'warn'
    };
    const doc = adaptEccEnvelopeToRdCodeReview(env, {
      rid: 'rid-6',
      generatedAt: '2026-12-06T00:00:00Z'
    });

    expect(doc.body).toContain('- other @ line 1: - use === * careful (snippet: `- fenced`)');
    expect(doc.body).toContain('- other @ line 2: add a test (snippet: `plain `x` text`)');
    expect(doc.body).not.toContain('```');
  });
});
