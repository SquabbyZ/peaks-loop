// tests/unit/services/loop/spec-yaml-parser.test.ts
//
// The minimal hand-rolled spec YAML parser: line classification, nested
// arrays/objects, block-scalar placeholders and malformed indentation.
//
// Dimensions covered:
//   - behavior: parsed YAML maps to buildSpec's normalized LoopSpec, and
//     malformed scaffolds fall back to defaults or throw on empty input.
//   - render: the exact evaluator, SLA and termination values exposed.
// Dimensions omitted:
//   - integration: pure string parsing; no filesystem, env, process or clock.
//   - a11y: no human-facing message, exit-code or stdout surface.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { parseSpecYaml } from '../../../../src/services/loop/spec-yaml-parser.js';

declareDimensions(
  'tests/unit/services/loop/spec-yaml-parser.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'pure string parsing; no IO boundary' },
    { dim: 'a11y', reason: 'returns a LoopSpec; owns no message or exit code' }
  ]
);

describe('Scenario: behavior — parseSpecYaml parses a complete spec document', () => {
  it('when a document has frontmatter, comments, arrays and a nested termination, should build the spec', () => {
    // given: YAML with frontmatter, an inline-object array, scalar items and a nested object
    // when: parseSpecYaml parses it with an expected rid
    // then: buildSpec normalizes every section while keeping the expected rid
    const raw = [
      '---',
      'schemaVersion: 1',
      'rid: ignored-file-rid',
      '# a root comment',
      'evaluators:',
      '  - kind: qa, gate: Gate 1, scope: workspace',
      '  - {kind: lint, gate: G2}',
      '  - plainword',
      '',
      'sla:',
      '  - evaluator: qa, maxScore: 0.75',
      'termination:',
      '  strategy: max-cycles',
      '  maxCycles: 4'
    ].join('\n');
    const spec = parseSpecYaml(raw, 'expected-rid');

    expect(spec.schemaVersion).toBe(1);
    expect(spec.rid).toBe('expected-rid');
    expect(spec.evaluators).toEqual([
      { kind: 'qa', gate: 'Gate 1', scope: 'workspace' },
      { kind: 'lint', gate: 'G2' },
      { kind: '' }
    ]);
    expect(spec.sla).toEqual([{ evaluator: 'qa', maxScore: 0.75 }]);
    expect(spec.termination).toEqual({ strategy: 'max-cycles', maxCycles: 4 });
  });

  it('when the document has CRLF line endings and only a frontmatter marker, should build defaults', () => {
    // given: a CRLF document holding only the frontmatter marker
    // when: parseSpecYaml parses it
    // then: the marker is stripped and every section defaults
    const spec = parseSpecYaml('---\r\n', 'rid-1');
    expect(spec).toEqual({
      schemaVersion: 1,
      rid: 'rid-1',
      evaluators: [],
      sla: [],
      termination: { strategy: 'manual' }
    });
  });

  it('when the input is empty or not a string, should throw the named error', () => {
    // given: an empty string, a non-string value and a frontmatter-only empty body
    // when: parseSpecYaml parses each
    // then: empty/non-string inputs throw while the frontmatter-only body parses
    expect(() => parseSpecYaml('', 'rid-1')).toThrow('spec yaml: input is empty');
    expect(() => parseSpecYaml(null as unknown as string, 'rid-1')).toThrow(
      'spec yaml: input is empty'
    );
    expect(parseSpecYaml('---\n', 'rid-1').rid).toBe('rid-1');
  });
});

describe('Scenario: behavior — nested block parsing tolerates noise and dedents', () => {
  it('when an evaluator array has comments, blank lines, over-indent and empty dashes, should keep valid items', () => {
    // given: an array block mixing noise lines with inline-object and braced items
    // when: parseSpecYaml parses it
    // then: only the three well-formed evaluator items survive
    const raw = [
      'evaluators:',
      '  - kind: first',
      '  # comment inside the array',
      '     over-indented noise',
      '  -',
      '  - {kind: second}',
      '',
      '  - kind: third',
      'sla:'
    ].join('\n');
    const spec = parseSpecYaml(raw, 'rid-noise');

    expect(spec.evaluators.map((entry) => entry.kind)).toEqual(['first', 'second', 'third']);
    expect(spec.sla).toEqual([]);
  });

  it('when root lines carry comments, indented noise and lines without a colon, should skip them', () => {
    // given: a document with root comment, noise, indented noise and a nested termination
    // when: parseSpecYaml parses it
    // then: the noise is ignored and termination parses normally
    const raw = [
      'rid: demo',
      'this line has no colon',
      '   indented noise line',
      '# another comment',
      'termination:',
      '  strategy: manual'
    ].join('\n');
    const spec = parseSpecYaml(raw, 'rid-root');

    expect(spec.evaluators).toEqual([]);
    expect(spec.termination).toEqual({ strategy: 'manual' });
  });

  it('when a nested object dedents back to a root key, should keep parsing root siblings', () => {
    // given: a termination object block followed by another root-level key
    // when: parseSpecYaml parses it
    // then: termination keeps its nested fields and the dedent returns to root
    const raw = [
      'termination:',
      '  strategy: max-cycles',
      '  maxCycles: 2',
      'rid: root-sibling'
    ].join('\n');
    const spec = parseSpecYaml(raw, 'rid-dedent');
    expect(spec.termination).toEqual({ strategy: 'max-cycles', maxCycles: 2 });
  });

  it('when an array holds scalar items, should parse them into scalar SLA entries', () => {
    // given: an SLA array whose items are a number, quoted string and boolean
    // when: parseSpecYaml parses it
    // then: buildSpec maps non-record entries to empty evaluators with NaN score
    const raw = ['sla:', '  - 42', '  - "quoted"', '  - true'].join('\n');
    const spec = parseSpecYaml(raw, 'rid-scalars');

    expect(spec.sla).toHaveLength(3);
    for (const entry of spec.sla) {
      expect(entry.evaluator).toBe('');
      expect(Number.isNaN(entry.maxScore)).toBe(true);
    }
  });
});

describe('Scenario: behavior — block scalar placeholders and malformed keys', () => {
  it('when a nested key has a literal or folded block placeholder with no children, should keep an empty value', () => {
    // given: termination with `|` and with `>` and no indented children
    // when: parseSpecYaml parses each
    // then: both collapse to an empty string and buildSpec falls back to manual
    for (const marker of ['|', '>']) {
      const spec = parseSpecYaml(`termination: ${marker}\n`, 'rid-block');
      expect(spec.termination).toEqual({ strategy: 'manual' });
    }
  });

  it('when a nested key has an empty value and no children, should default termination', () => {
    // given: a bare termination key with no children at EOF and one followed by a root line
    // when: parseSpecYaml parses each
    // then: the null termination falls back to manual
    expect(parseSpecYaml('termination:\n', 'rid-null').termination).toEqual({
      strategy: 'manual'
    });
    expect(parseSpecYaml('termination:\nstrategy: manual\n', 'rid-null-2').termination).toEqual({
      strategy: 'manual'
    });
  });

  it('when a key line is malformed colon-only or value-only, should not throw', () => {
    // given: lines with only a colon, a trailing colon and a bare key
    // when: parseSpecYaml parses each
    // then: every malformed line yields a default spec without throwing
    expect(parseSpecYaml(':\n', 'rid-colon').evaluators).toEqual([]);
    expect(parseSpecYaml('key:\n', 'rid-key').sla).toEqual([]);
    expect(parseSpecYaml('evaluators:\n', 'rid-eval').evaluators).toEqual([]);
  });

  it('when termination carries an unknown strategy or non-positive cycles, should normalize it', () => {
    // given: termination with an unknown strategy and zero cycles, and a decimal cycle count
    // when: parseSpecYaml parses each
    // then: unknown strategy becomes manual, zero is dropped and decimals floor
    const unknown = parseSpecYaml(
      ['termination:', '  strategy: nonsense', '  maxCycles: 0'].join('\n'),
      'rid-term'
    );
    expect(unknown.termination).toEqual({ strategy: 'manual' });

    const decimal = parseSpecYaml(
      ['termination:', '  strategy: max-cycles', '  maxCycles: 3.9'].join('\n'),
      'rid-decimal'
    );
    expect(decimal.termination).toEqual({ strategy: 'max-cycles', maxCycles: 3 });
  });

  it('when a scalar value contains a comma without a colon, should keep it as a raw string', () => {
    // given: a quoted value with a colon and an unquoted comma-separated word list
    // when: parseSpecYaml parses it
    // then: both stay as strings and no error is thrown
    const raw = ['note: "a: 1, b: 2"', 'evaluators:', '  - kind: qa, scope: one, two'].join('\n');
    const spec = parseSpecYaml(raw, 'rid-values');
    expect(spec.evaluators).toHaveLength(1);
    expect(spec.evaluators[0]?.kind).toBe('qa');
  });
});
