// tests/unit/services/design/audit-type-branches.test.ts
//
// Branch coverage for the type-scale detector: variable resolution, unmeasured
// samples, weight absence/declaration edges, anchors and off-ladder weights.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type {
  AuditFinding,
  AuditSource
} from '../../../../src/services/design/audit/audit-finding.js';
import { auditType, auditTypeDimension } from '../../../../src/services/design/audit/audit-type.js';
import {
  buildVariableTable,
  type CssVariableDefinition,
  type CssVariableTable
} from '../../../../src/services/design/audit/css-variables.js';
import type { DesignTokenScale } from '../../../../src/services/design/paved-road.js';

declareDimensions(
  'tests/unit/services/design/audit-type-branches.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'pure auditing over in-memory sources and variable tables; no fs boundary'
    },
    {
      dim: 'a11y',
      reason: 'findings carry human/tech text covered as structured output; no exit code'
    }
  ]
);

function scale(overrides: Partial<DesignTokenScale> = {}): DesignTokenScale {
  return {
    space: ['4', '8'],
    font: ['12', '14', '16', '20', '24', '32'],
    radius: ['2', '4'],
    color: ['--color-*'],
    ...overrides
  };
}

function source(file: string, body: string): AuditSource {
  return { file, source: body };
}

function def(
  name: string,
  value: string,
  state: string | null = null,
  selector = state ?? ':root'
): CssVariableDefinition {
  return { name, value, selector, state, file: 'theme.css', line: state === null ? 1 : 2 };
}

function variableTable(definitions: readonly CssVariableDefinition[]): CssVariableTable {
  return buildVariableTable(definitions);
}

function byTech(findings: readonly AuditFinding[], needle: string): AuditFinding[] {
  return findings.filter((finding) => finding.techText.includes(needle));
}

describe('Scenario: behavior — resolving type samples through CSS variables', () => {
  it('when a whole var() resolves to a number, should clear the unmeasured sample', () => {
    // given: a page whose size and weight are each one var() reference
    // when: both resolve through single-definition variables
    // then: no unmeasured finding remains and the judgement counts both on-contract
    const table = variableTable([def('--fs', '20px'), def('--fw', '600')]);
    const result = auditTypeDimension({
      tokenScale: scale({ font: ['16', '20'], weight: ['600'] }),
      sources: [
        source(
          'v.tsx',
          'export const X = () => <p className="text-[var(--fs)] font-[var(--fw)]">x</p>;'
        )
      ],
      variables: table
    });
    expect(result.findings).toEqual([]);
    expect(result.judgement).toEqual({ measured: 2, onContract: 2 });
  });

  it('when a variable differs per state, should emit an unmeasured finding naming the states', () => {
    // given: --fs defined as 16px at root and 18px under a compact state
    // when: the page uses text-[var(--fs)]
    // then: the sample stays unmeasured and both languages explain the state split
    const table = variableTable([
      def('--fs', '16px'),
      def('--fs', '18px', '[data-density="compact"]')
    ]);
    const findings = auditType({
      tokenScale: scale({ weight: ['400'] }),
      sources: [source('v.tsx', '<p className="text-[var(--fs)]">x</p>')],
      variables: table
    });
    const unmeasured = byTech(findings, '--fs');
    expect(unmeasured).toHaveLength(1);
    expect(unmeasured[0]?.severity).toBe('unmeasured');
    expect(unmeasured[0]?.techText).toContain('state-dependent:');
    expect(unmeasured[0]?.humanText).toContain('不同状态下取值不同');
  });

  it('when a variable value cannot be parsed, should stay unmeasured without detail', () => {
    // given: size variables holding inherit, calc() and another var(), plus bad weights
    // when: each sample is resolved through the table
    // then: none resolves and each unmeasured finding names its variable without detail
    const table = variableTable([
      def('--s1', 'inherit'),
      def('--s2', 'calc(1rem)'),
      def('--s3', 'var(--other)'),
      def('--w1', '650'),
      def('--w2', 'var(--other)')
    ]);
    const tokens = [
      'text-[var(--s1)]',
      'text-[var(--s2)]',
      'text-[var(--s3)]',
      'font-[var(--w1)]',
      'font-[var(--w2)]'
    ].join(' ');
    const findings = auditType({
      tokenScale: scale({ weight: ['400'] }),
      sources: [source('v.tsx', `<p className="${tokens}">x</p>`)],
      variables: table
    });
    for (const name of ['--s1', '--s2', '--s3', '--w1', '--w2']) {
      const match = findings.find((finding) => finding.techText.includes(`variable ${name}`));
      expect(match, name).toBeDefined();
      expect(match?.severity).toBe('unmeasured');
      expect(match?.techText).not.toContain('state-dependent');
    }
  });

  it('when a var() is mixed with calc(), should not resolve through the table', () => {
    // given: a size token that embeds var() inside calc(), with a valid definition
    // when: the type audit runs
    // then: the sample stays unmeasured because the value is not one whole reference
    const table = variableTable([def('--fs', '20px')]);
    const findings = auditType({
      tokenScale: scale({ weight: ['400'] }),
      sources: [source('v.tsx', '<p className="text-[calc(var(--fs)*2)]">x</p>')],
      variables: table
    });
    const unmeasured = findings.find((finding) => finding.techText.includes('--fs'));
    expect(unmeasured?.severity).toBe('unmeasured');
    expect(unmeasured?.techText).not.toContain('state-dependent');
  });

  it('when a size has a reason but no variable, should report the reason as unmeasured', () => {
    // given: a percent font size that the parser records with a reason
    // when: the type audit runs
    // then: the unmeasured finding names the reason in both languages
    const findings = auditType({
      tokenScale: scale({ weight: ['400'] }),
      sources: [source('v.tsx', '<p className="text-[50%]">x</p>')]
    });
    const unmeasured = findings.find((finding) => finding.severity === 'unmeasured');
    expect(unmeasured?.techText).toContain('unrecognised unit');
    expect(unmeasured?.humanText).toContain('它用了 unrecognised unit');
  });
});

describe('Scenario: behavior — weight scale declarations and anchors', () => {
  it('when the contract declares an empty weight scale, should report it unmeasured', () => {
    // given: a weight scale declared as an empty list
    // when: a page uses font-normal
    // then: the weight part is reported as undeclared, never missing 400
    const findings = auditType({
      tokenScale: scale({ weight: [] }),
      sources: [source('p.tsx', '<p className="font-normal">x</p>')]
    });
    const weight = findings.find((finding) => finding.techText.includes('font-weight'));
    expect(weight?.severity).toBe('unmeasured');
    expect(weight?.techText).toContain('tokenScale.weight not declared');
  });

  it('when the contract omits the weight scale, should report it unmeasured anchored at line one', () => {
    // given: no weight field in the token scale and a source with no type tokens
    // when: the type audit runs
    // then: the unmeasured weight finding anchors at the source file and line 1
    const findings = auditType({
      tokenScale: scale(),
      sources: [source('plain.tsx', 'const x = 1;')]
    });
    expect(findings).toEqual([
      expect.objectContaining({
        dimension: 'type',
        severity: 'unmeasured',
        file: 'plain.tsx',
        line: 1
      })
    ]);
  });

  it('when there are no sources at all, should anchor the weight finding at empty file line zero', () => {
    // given: no sources and a declared weight scale
    // when: the type audit runs
    // then: the missing-weight finding uses the empty anchor and no source line
    const findings = auditType({
      tokenScale: scale({ weight: ['400'] }),
      sources: []
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ file: '', line: 0, severity: 'soft' });
    expect(findings[0]?.techText.startsWith(':0 font-weight:none missing 400')).toBe(true);
  });

  it('when the declared weight scale has non-numeric entries, should ignore them', () => {
    // given: a weight scale holding 400 and a non-numeric string
    // when: a page uses only 400
    // then: 400 satisfies the ladder and no finding is emitted
    const findings = auditType({
      tokenScale: scale({ weight: ['400', 'heavy'] }),
      sources: [source('p.tsx', '<p className="font-normal">x</p>')]
    });
    expect(findings).toEqual([]);
  });

  it('when a weight is unreadable and a weight scale is declared, should not report missing weights', () => {
    // given: a page with one var() weight and a declared weight scale of 400
    // when: the type audit runs
    // then: only the unmeasured sample fires and no missing-weight finding appears
    const findings = auditType({
      tokenScale: scale({ weight: ['400'] }),
      sources: [source('p.tsx', '<p className="font-[var(--w)]">x</p>')]
    });
    expect(findings.some((finding) => finding.techText.includes('missing'))).toBe(false);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.severity).toBe('unmeasured');
  });

  it('when two weights are observed out of order, should sort them and report the missing weight', () => {
    // given: a page using 400 and 700 against an unordered ladder [700, 400, 600]
    // when: the type audit runs
    // then: the declarative sort runs on both sides and 600 is reported missing
    const findings = auditType({
      tokenScale: scale({ weight: ['700', '400', '600'] }),
      sources: [source('p.tsx', '<p className="font-normal font-bold">x</p>')]
    });
    expect(findings).toEqual([
      expect.objectContaining({
        severity: 'soft',
        techText: expect.stringContaining('font-weight:400/700 missing 600')
      })
    ]);
  });

  it('when a weight is off the declared ladder, should emit a weight off-ladder finding', () => {
    // given: a page using weight 300 against a ladder of 400
    // when: the type audit runs
    // then: one off-ladder weight finding names 300 without a px suffix
    const findings = auditType({
      tokenScale: scale({ weight: ['400'] }),
      sources: [source('p.tsx', '<p className="font-light">x</p>')]
    });
    const offLadder = byTech(findings, 'off-ladder');
    expect(offLadder).toHaveLength(1);
    expect(offLadder[0]?.techText).toContain('font-weight:300 off-ladder x1');
    expect(offLadder[0]?.humanText).toContain('字重 300');
  });
});

describe('Scenario: behavior — crowded scale and adjacency branches', () => {
  it('when a page has five crowded sizes, should report levels and each sub-step pair', () => {
    // given: five sizes 12..16 against a font ladder whose minimum step is 2
    // when: the type audit runs
    // then: one levels finding and four adjacency findings fire
    const findings = auditType({
      tokenScale: scale({ font: ['12', '14', '16'], weight: ['400'] }),
      sources: [
        source(
          'p.tsx',
          '<p className="text-[12px] text-[13px] text-[14px] text-[15px] text-[16px]">x</p>'
        )
      ]
    });
    expect(byTech(findings, 'levels=')).toHaveLength(1);
    expect(byTech(findings, 'gap=')).toHaveLength(4);
  });

  it('when adjacent sizes are at least a full step apart, should emit no adjacency finding', () => {
    // given: sizes 16px and 20px with a declared minimum step of 2px
    // when: the type audit runs
    // then: the gap passes the step check and no gap finding is emitted
    const findings = auditType({
      tokenScale: scale({ font: ['12', '14', '16'], weight: ['400'] }),
      sources: [source('p.tsx', '<p className="text-[16px] text-[20px]">x</p>')]
    });
    expect(byTech(findings, 'gap=')).toEqual([]);
  });

  it('when the declared font ladder has one step, should skip adjacency checks', () => {
    // given: a single-step font ladder and a page with adjacent sizes
    // when: the type audit runs
    // then: no gap finding is emitted because there is no declared step
    const findings = auditType({
      tokenScale: scale({ font: ['16'], weight: ['400'] }),
      sources: [source('p.tsx', '<p className="text-[12px] text-[13px]">x</p>')]
    });
    expect(byTech(findings, 'gap=')).toEqual([]);
  });
});
