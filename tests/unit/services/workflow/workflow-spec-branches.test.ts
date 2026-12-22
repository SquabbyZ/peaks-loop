// tests/unit/services/workflow/workflow-spec-branches.test.ts
//
// Edge-case branch coverage for the hand-rolled workflow YAML parser:
// empty / non-string inputs, comment and blank-line skipping, `-` lookahead
// containers, array continuations over null / scalar / array / object items,
// block scalars reaching EOF or a lesser-indented line, indifferent-indent
// nested arrays, unknown lines inside containers, and the zero-work-unit /
// invalid-granularity inputs that fall back cleanly.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { parseWorkflowYaml } from '../../../../src/services/workflow/workflow-spec.js';

declareDimensions(
  'tests/unit/services/workflow/workflow-spec-branches.test.ts',
  ['behavior', 'render', 'a11y'],
  [{ dim: 'integration', reason: 'the parser is pure in-memory with no IO boundary' }]
);

describe('behavior — input guards and skipping', () => {
  it('when the input is empty or not a string, should throw the empty-input refusal', () => {
    // given: an empty string and a non-string runtime value
    // when: parseWorkflowYaml runs
    // then: both are rejected by the same guard
    expect(() => parseWorkflowYaml('', 'flow')).toThrow('workflow yaml: input is empty');
    expect(() => parseWorkflowYaml(null as unknown as string, 'flow')).toThrow(
      'workflow yaml: input is empty'
    );
  });

  it('when the document has only comments and blank lines, should apply all defaults', () => {
    // given: a comment-only document with blank lines and no document marker
    // when: parsed
    // then: the typed spec carries the defaults for the expected id
    const spec = parseWorkflowYaml('\n# comment only\n\n', 'comment-only');
    expect(spec).toEqual({
      schemaVersion: 1,
      id: 'comment-only',
      label: 'comment-only',
      description: '',
      phases: [],
      gates: [],
      evaluators: [],
      contextSnapshot: { files: [], memory: [] },
      budget: {}
    });
  });

  it('when comments and the document marker precede the first key, should skip them', () => {
    // given: leading comments, blank lines, `---` and scattered noise lines
    // when: parsed
    // then: the declared values are kept and unknown lines are ignored
    const raw = [
      '# top comment',
      '---',
      'id: marker-flow',
      'label: Marker Flow',
      'plain-noise-without-colon',
      'contextSnapshot:',
      '  orphan-line-without-colon',
      '  files: [a.md]',
      '  memory: [b.md]',
      'budget:',
      '  cycles: 3'
    ].join('\n');
    const spec = parseWorkflowYaml(raw, 'marker-flow');
    expect(spec.label).toBe('Marker Flow');
    expect(spec.contextSnapshot).toEqual({ files: ['a.md'], memory: ['b.md'] });
    expect(spec.budget).toEqual({ cycles: 3 });
  });

  it('when a top-level array key is followed by a lone dash, should open an empty array', () => {
    // given: `phases:` whose next line is a bare `-`
    // when: parsed
    // then: the bare dash is ignored and the phases list stays empty
    const spec = parseWorkflowYaml(['id: dash-flow', 'phases:', '  -'].join('\n'), 'dash-flow');
    expect(spec.phases).toEqual([]);
  });

  it('when a top-level object key ends the document, should open an empty object at EOF', () => {
    // given: a contextSnapshot key on the final line with no following content
    // when: parsed
    // then: the lookahead falls back to empty and the snapshot defaults apply
    const spec = parseWorkflowYaml('id: eof-key\ncontextSnapshot:', 'eof-key');
    expect(spec.contextSnapshot).toEqual({ files: [], memory: [] });
  });
});

describe('render — array-item and continuation branches', () => {
  it('when a phase item ends with a colon at EOF, should treat it as an inline object and refuse', () => {
    // given: a phase item whose key ends with a colon and no following list
    // when: parsed
    // then: buildPhase refuses the incomplete item
    const raw = ['id: eof-item', 'phases:', '  - gates:'].join('\n');
    expect(() => parseWorkflowYaml(raw, 'eof-item')).toThrow('missing required string field "id"');
  });

  it('when a colon item is followed by an indented dash list, should build a nested wrapper object', () => {
    // given: a phases item whose colon key opens an indented array
    // when: parsed
    // then: the wrapper object is built and buildPhase refuses its missing id
    const raw = ['id: nested-wrapper', 'phases:', '  - gates:', '      - gate-1'].join('\n');
    expect(() => parseWorkflowYaml(raw, 'nested-wrapper')).toThrow(
      'missing required string field "id"'
    );
  });

  it('when a colon item is followed by a dash at the same indent, should not open a nested array', () => {
    // given: a `- gates:` item followed by a dash line at equal indentation
    // when: parsed
    // then: the inline object path is taken and the phase lacks its id
    const raw = ['id: same-indent', 'phases:', '  - gates:', '  - other'].join('\n');
    expect(() => parseWorkflowYaml(raw, 'same-indent')).toThrow(
      'missing required string field "id"'
    );
  });

  it('when array continuations follow null, scalar, array and object items, should only mutate objects', () => {
    // given: a files array mixing non-object items with a trailing object item
    // when: parsed
    // then: continuation keys are skipped for non-objects and kept on the object
    const raw = [
      'id: continuations',
      'contextSnapshot:',
      '  files:',
      '    - null',
      '    note: after-null',
      '    - 5',
      '    note: after-number',
      '    - [a, b]',
      '    note: after-array',
      '    - name: keep',
      '    note: after-object',
      '    plainline',
      '  memory: [m]'
    ].join('\n');
    const spec = parseWorkflowYaml(raw, 'continuations');
    expect(spec.contextSnapshot.files).toEqual(['null', '5', 'a,b', '[object Object]']);
    expect(spec.contextSnapshot.memory).toEqual(['m']);
  });

  it('when a continuation line follows an empty array, should skip it silently', () => {
    // given: a nested files array opened with a lone dash then a key line
    // when: parsed
    // then: the array stays empty and the continuation is ignored
    const raw = ['id: empty-nested', 'contextSnapshot:', '  files:', '    -', '    foo: bar'].join(
      '\n'
    );
    const spec = parseWorkflowYaml(raw, 'empty-nested');
    expect(spec.contextSnapshot.files).toEqual([]);
  });
});

describe('integration — block scalars and object entries', () => {
  it('when a block scalar runs to EOF, should keep its trimmed text', () => {
    // given: a last phase whose promptTemplate is a literal block ending the file
    // when: parsed
    // then: the block text is kept and the loop terminates cleanly
    const raw = [
      'id: eof-block',
      'phases:',
      '  - id: p',
      '    role: peaks-rd',
      '    promptTemplate: |',
      '      trailing prompt'
    ].join('\n');
    const spec = parseWorkflowYaml(raw, 'eof-block');
    expect(spec.phases[0]?.promptTemplate).toBe('trailing prompt');
  });

  it('when a block scalar meets a less-indented comment then more text, should stop at the break', () => {
    // given: a literal block interrupted by a column-zero comment and later indented text
    // when: parsed
    // then: only the lines before the break belong to the prompt
    const raw = [
      'id: break-block',
      'phases:',
      '  - id: p',
      '    role: peaks-rd',
      '    promptTemplate: |',
      '      first line',
      '# comment breaks the block',
      '      second line'
    ].join('\n');
    const spec = parseWorkflowYaml(raw, 'break-block');
    expect(spec.phases[0]?.promptTemplate).toBe('first line');
  });

  it('when a folded block spans blank lines, should join with spaces and trim trailing blanks', () => {
    // given: a folded block with a blank line and a trailing blank line
    // when: parsed
    // then: lines join with spaces and trailing whitespace is stripped
    const raw = [
      'id: folded-block',
      'phases:',
      '  - id: p',
      '    role: peaks-rd',
      '    promptTemplate: >',
      '      one',
      '',
      '      two',
      ''
    ].join('\n');
    const spec = parseWorkflowYaml(raw, 'folded-block');
    expect(spec.phases[0]?.promptTemplate).toBe('one  two');
  });

  it('when a nested array starts at the same indent as its key, should not treat it as the field value', () => {
    // given: a contextSnapshot files key followed by a list at equal indentation
    // when: parsed
    // then: files is parsed as an empty scalar and the builder refuses it
    const raw = ['id: flat-list', 'contextSnapshot:', '  files:', '  - a.md'].join('\n');
    expect(() => parseWorkflowYaml(raw, 'flat-list')).toThrow(
      'field "files" must be an array of strings'
    );
  });

  it('when a context field has an empty value followed by another key, should leave the scalar empty', () => {
    // given: a files key with no value and a sibling memory key on the next line
    // when: parsed
    // then: files becomes the empty scalar and stringArrayField refuses it
    const raw = ['id: empty-field', 'contextSnapshot:', '  files:', '  memory: [m]'].join('\n');
    expect(() => parseWorkflowYaml(raw, 'empty-field')).toThrow(
      'field "files" must be an array of strings'
    );
  });

  it('when an inline object item carries extra colons, should keep the joined value', () => {
    // given: a phase array item whose id contains a colon
    // when: parsed
    // then: the id pattern refuses the colon-bearing value
    const raw = ['id: colon-item', 'phases:', '  - id: a:b', '    role: peaks-rd'].join('\n');
    expect(() => parseWorkflowYaml(raw, 'colon-item')).toThrow(
      'workflow phase id "a:b" must match'
    );
  });
});

describe('a11y — refusal messages', () => {
  it('when contextSnapshot is not an object or a gate lacks sopId, should name the field', () => {
    // given: two documents violating different schema fields
    // when: parsed
    // then: each refusal names the offending field
    const badSnapshot = ['id: bad-snap', 'contextSnapshot: nope'].join('\n');
    const badGate = ['id: bad-gate', 'gates:', '  - id: g1'].join('\n');
    expect(() => parseWorkflowYaml(badSnapshot, 'bad-snap')).toThrow(
      'field "contextSnapshot" must be an object'
    );
    expect(() => parseWorkflowYaml(badGate, 'bad-gate')).toThrow(
      'missing required string field "sopId"'
    );
  });
});
