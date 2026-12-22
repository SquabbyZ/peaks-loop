// tests/unit/services/design/audit-color-branches.test.ts
//
// Remaining branch families in the colour detector: token-index edge cases,
// synthetic sample spelling/family buckets, unmeasured variable/null reasons,
// declared-vs-raw literal judgement counts and the no-oracle gap.
//
// Dimensions covered: render, behavior, a11y.
// Omitted: integration — judges in-memory source text and token maps, no IO.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { AuditSource } from '../../../../src/services/design/audit/audit-finding.js';
import {
  auditColor,
  auditColorDimension,
  chromaticFamilies,
  chromaticSpellings,
  declaredColourIndex,
  measureColor,
  type ColorAuditInput,
  type ColorSample
} from '../../../../src/services/design/audit/audit-color.js';
import { buildPavedRoad } from '../../../../src/services/design/paved-road.js';

declareDimensions(
  'tests/unit/services/design/audit-color-branches.test.ts',
  ['render', 'behavior', 'a11y'],
  [{ dim: 'integration', reason: 'pure source-text and token-map judgement with no filesystem IO' }]
);

const scale = buildPavedRoad({
  pageRoots: [],
  componentEntrypoints: []
}).tokenScale;

const TOKENS: ColorAuditInput['tokens'] = {
  color: {
    brand: { $value: '#ff0000' }
  }
};

function source(file: string, className: string, line = 1): AuditSource {
  const prefix = line > 1 ? '\n'.repeat(line - 1) : '';
  return { file, source: `${prefix}<div className="${className}" />\n` };
}

function sample(overrides: Partial<ColorSample> = {}): ColorSample {
  const base: ColorSample = {
    file: 'page.tsx',
    line: 1,
    raw: '#ff0000',
    property: 'color',
    dark: false,
    kind: 'literal',
    literal: '#ff0000',
    hex: '#ff0000',
    hue: 10,
    chroma: 0.1,
    variable: null,
    reason: null
  };
  return { ...base, ...overrides } as ColorSample;
}

function malformedTokens(value: unknown): NonNullable<ColorAuditInput['tokens']> {
  return value as NonNullable<ColorAuditInput['tokens']>;
}

describe('Scenario: behavior — declaredColourIndex token edge cases', () => {
  it('when tokens or their color group are absent, should return an empty index', () => {
    // given: undefined tokens, an empty object and a tokens object with color undefined
    // when: declaredColourIndex builds the lookup for each
    // then: no token is indexed in any of the three cases
    expect(declaredColourIndex(undefined).size).toBe(0);
    expect(declaredColourIndex({}).size).toBe(0);
    expect(declaredColourIndex(malformedTokens({ color: undefined })).size).toBe(0);
  });

  it('when token keys vary, should normalize -- prefix, skip duplicates and skip unreadable values', () => {
    // given: a token group with a -- prefixed key, plain key, duplicate hex, missing value and var()
    // when: declaredColourIndex builds the map
    // then: readable unique values map to normalized token names and the rest are skipped
    const index = declaredColourIndex(
      malformedTokens({
        color: {
          '--primary': { $value: '#0000ff' },
          brand: { $value: '#00ff00' },
          duplicate: { $value: '#00ff00' },
          missing: {},
          dynamic: { $value: 'var(--brand)' }
        }
      })
    );
    expect(index.get('#0000ff')).toBe('--primary');
    expect(index.get('#00ff00')).toBe('--brand');
    expect(index.size).toBe(2);
    expect(index.has('#ff0000')).toBe(false);
  });
});

describe('Scenario: behavior — chromatic families and spellings over synthetic samples', () => {
  it('when literal and raw spellings have no token, should fall back to literal then raw', () => {
    // given: two chromatic samples with an undeclared hex, one with a literal and one without
    // when: chromaticFamilies runs with no tokens
    // then: the witness uses the literal when present and the raw spelling otherwise
    const withLiteral = sample({ file: 'a.tsx', line: 2, literal: 'rgb(1 2 3)', hex: '#010203' });
    const withoutLiteral = sample({
      file: 'b.tsx',
      line: 3,
      raw: '#040506',
      literal: null,
      hex: '#040506'
    });
    const families = chromaticFamilies([withLiteral, withoutLiteral], undefined);
    expect(families).toHaveLength(1);
    expect(families[0]?.witnesses).toEqual(['rgb(1 2 3)@a.tsx:2', '#040506@b.tsx:3']);
  });

  it('when a hex maps to a declared token, should use the token name and mark dark duplicates', () => {
    // given: a light and a dark sample whose hex maps to the declared brand token
    // when: chromaticFamilies runs with the token group
    // then: the witness names the token rather than the literal
    const families = chromaticFamilies(
      [
        sample({ file: 'a.tsx', line: 1, raw: 'bg-[#ff0000]' }),
        sample({ file: 'a.tsx', line: 2, raw: 'dark:bg-[#ee0000]', hex: '#ff0000', dark: true })
      ],
      TOKENS
    );
    expect(families[0]?.witnesses).toEqual(['--brand@a.tsx:1', '--brand@a.tsx:2 dark']);
  });

  it('when more than three distinct witnesses share a family, should dedupe and cap at three', () => {
    // given: a repeated witness, three distinct witnesses and a fifth distinct one in one bucket
    // when: chromaticFamilies runs with no tokens
    // then: the duplicate is suppressed and only the first three distinct witnesses are kept
    const repeated = sample({ file: 'f.tsx', line: 1, raw: 'r-a', literal: null, hue: 10 });
    const samples = [
      repeated,
      repeated,
      sample({ file: 'f.tsx', line: 2, raw: 'r-b', literal: null, hue: 15 }),
      sample({ file: 'f.tsx', line: 3, raw: 'r-c', literal: null, hue: 20 }),
      sample({ file: 'f.tsx', line: 4, raw: 'r-d', literal: null, hue: 25 })
    ];
    const families = chromaticFamilies(samples);
    expect(families).toHaveLength(1);
    expect(families[0]?.witnesses).toEqual(['r-a@f.tsx:1', 'r-b@f.tsx:2', 'r-c@f.tsx:3']);
  });

  it('when samples fall in different hue buckets, should sort families by bucket', () => {
    // given: a blue sample before a red sample
    // when: chromaticFamilies runs
    // then: families are returned in ascending bucket order with their labels
    const families = chromaticFamilies([
      sample({ hue: 200, raw: 'blue-raw', hex: '#0000ff' }),
      sample({ hue: 10, raw: 'red-raw', hex: '#ff0000' })
    ]);
    expect(families.map((family) => family.bucket)).toEqual([0, 6]);
    expect(families.map((family) => family.label)).toEqual(['红', '青']);
  });

  it('when a hue is NaN, should use the unknown-hue label and reuse the family bucket', () => {
    // given: two chromatic samples with a NaN hue
    // when: chromaticFamilies runs
    // then: they share one family labelled 未知色相 with both witnesses
    const families = chromaticFamilies([
      sample({ file: 'n.tsx', line: 1, raw: 'first', literal: null, hue: Number.NaN }),
      sample({ file: 'n.tsx', line: 2, raw: 'second', literal: null, hue: Number.NaN })
    ]);
    expect(families).toHaveLength(1);
    expect(families[0]?.label).toBe('未知色相');
    expect(Number.isNaN(families[0]?.bucket)).toBe(true);
    expect(families[0]?.witnesses).toEqual(['first@n.tsx:1', 'second@n.tsx:2']);
  });

  it('when chromaticSpellings sees non-chromatic samples, should exclude them', () => {
    // given: chromatic samples plus variable, reason-bearing and neutral samples
    // when: chromaticSpellings runs
    // then: only chromatic spellings are returned, sorted
    const spellings = chromaticSpellings([
      sample({ raw: 'red', literal: 'literal-red', hex: '#ff0000', hue: 10 }),
      sample({ raw: 'neutral', variable: '--brand', hue: null }),
      sample({ raw: 'mix', reason: 'color-mix()', hue: 10 }),
      sample({ raw: 'blue', literal: 'blue', hex: '#0000ff', hue: 250 })
    ]);
    expect(spellings).toEqual(['blue', 'literal-red']);
  });
});

describe('Scenario: render — colour dimension finding shapes and judgement counts', () => {
  it('when tokens are absent and a raw literal appears, should emit one no-oracle gap', () => {
    // given: a page with one raw hex literal and no token group
    // when: auditColorDimension and auditColor run
    // then: one unmeasured page-level gap replaces per-literal findings and counts stay zero
    const input: ColorAuditInput = {
      tokenScale: scale,
      sources: [source('page.tsx', 'bg-[#ff00aa]')]
    };
    const dimension = auditColorDimension(input);
    expect(dimension.judgement).toEqual({ measured: 0, onContract: 0 });
    expect(dimension.findings).toHaveLength(1);
    expect(dimension.findings[0]).toEqual({
      dimension: 'color',
      severity: 'unmeasured',
      file: 'page.tsx',
      line: 1,
      value: '1',
      expected: 'tokens.color',
      humanText: '契约没有声明颜色 token，本页的 1 个原始色值无法按 token 判断。',
      techText: 'page.tsx:1 colour-literals:1 unmeasured (tokens.color declares no colour token)'
    });
    expect(auditColor(input)).toEqual(dimension.findings);
  });

  it('when declared, palette and raw literals mix, should count measured/on-contract correctly', () => {
    // given: a palette class, a declared literal and an undeclared literal with a token oracle
    // when: auditColorDimension runs
    // then: only the undeclared literal is a hard finding and all three values are measured
    const input: ColorAuditInput = {
      tokenScale: scale,
      sources: [source('page.tsx', 'bg-red-500 bg-[#ff0000] bg-[#123456]')],
      tokens: TOKENS
    };
    const dimension = auditColorDimension(input);
    expect(dimension.judgement).toEqual({ measured: 3, onContract: 2 });
    expect(dimension.findings).toHaveLength(1);
    expect(dimension.findings[0]?.severity).toBe('hard');
    expect(dimension.findings[0]?.value).toBe('#123456');
  });

  it('when more than five chromatic families appear, should emit one soft family finding', () => {
    // given: six palette families on one page
    // when: auditColorDimension runs
    // then: one soft finding lists six families and every palette sample counts on-contract
    const input: ColorAuditInput = {
      tokenScale: scale,
      sources: [
        source(
          'palette.tsx',
          'bg-red-500 bg-orange-500 bg-amber-500 bg-lime-500 bg-blue-500 bg-violet-500'
        )
      ]
    };
    const dimension = auditColorDimension(input);
    expect(dimension.judgement).toEqual({ measured: 6, onContract: 6 });
    expect(dimension.findings).toHaveLength(1);
    const finding = dimension.findings[0];
    expect(finding?.severity).toBe('soft');
    expect(finding?.value).toBe('红、橙、琥珀、黄绿、蓝、蓝紫');
    expect(finding?.expected).toBe('<=5');
    expect(finding?.techText).toContain('colour-families:6 > 5');
  });

  it('when no colour appears, should return no findings and zero judgement', () => {
    // given: an empty source and a source with no colour utilities
    // when: auditColorDimension runs
    // then: no finding is produced and both counts stay zero
    const dimension = auditColorDimension({
      tokenScale: scale,
      sources: [source('page.tsx', 'flex items-center')]
    });
    expect(dimension).toEqual({ findings: [], judgement: { measured: 0, onContract: 0 } });
  });
});

describe('Scenario: a11y — unmeasured reasons name the cause and variables', () => {
  it('when color-mix has no variable, should name the color-mix reason only', () => {
    // given: a background arbitrary value built from color-mix without var()
    // when: auditColor runs
    // then: the human text names color-mix and the technical text omits a variable part
    const findings = auditColor({
      tokenScale: scale,
      sources: [source('mix.tsx', 'bg-[color-mix(in_srgb,red,blue)]')]
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.severity).toBe('unmeasured');
    expect(findings[0]?.humanText).toContain('它用了 color-mix()');
    expect(findings[0]?.techText).toContain('unmeasured (color-mix())');
    expect(findings[0]?.techText).not.toContain('variable');
  });

  it('when a color-mix depends on a CSS variable, should name both cause and variable', () => {
    // given: a color-mix expression referencing var(--brand)
    // when: auditColor runs
    // then: the finding names the runtime variable in both languages
    const findings = auditColor({
      tokenScale: scale,
      sources: [source('mix-var.tsx', 'bg-[color-mix(in_srgb,var(--brand),blue)]')]
    });
    expect(findings[0]?.techText).toContain('unmeasured (color-mix(); variable --brand)');
    expect(findings[0]?.humanText).toContain('它依赖运行时的 CSS 变量 --brand');
  });

  it('when a value is only var(), should explain that it depends on a runtime variable', () => {
    // given: an arbitrary class whose value is var(--brand)
    // when: auditColor runs
    // then: the technical line names the variable and the human line explains runtime dependency
    const findings = auditColor({
      tokenScale: scale,
      sources: [source('var.tsx', 'bg-[var(--brand)]')]
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.severity).toBe('unmeasured');
    expect(findings[0]?.techText).toContain('unmeasured (variable --brand)');
    expect(findings[0]?.humanText).toContain('它依赖运行时的 CSS 变量 --brand');
  });

  it('when an oracle token value cannot be converted, should treat the literal as no-oracle', () => {
    // given: a raw literal and a colour group whose only value is var()
    // when: measureColor and auditColor run
    // then: the literal is measured as unmeasured and the unconvertible token is absent from the index
    const unconvertible = malformedTokens({ color: { brand: { $value: 'var(--brand)' } } });
    expect(declaredColourIndex(unconvertible).size).toBe(0);
    const measured = measureColor([source('raw.tsx', 'bg-[#ff00aa]')]);
    expect(measured).toHaveLength(1);
    const findings = auditColor({
      tokenScale: scale,
      sources: [source('raw.tsx', 'bg-[#ff00aa]')],
      tokens: unconvertible
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.severity).toBe('unmeasured');
  });
});
