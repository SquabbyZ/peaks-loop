// tests/unit/services/workflow/workflow-spec-parse-lint.test.ts
//
// Direct unit coverage for the hand-rolled workflow YAML parser, its private
// field helpers and the pure lint rules. Before this file the whole family
// (`workflow-spec.ts`, `workflow-spec-builders.ts`, `workflow-spec-yaml.ts`,
// `workflow-spec-lint.ts`) was at 0-4% line coverage.
//
// Dimensions covered: behavior, integration, render, a11y.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { buildSpec } from '../../../../src/services/workflow/workflow-spec-builders.js';
import {
  lintWorkflowSpec,
  parseWorkflowYaml
} from '../../../../src/services/workflow/workflow-spec.js';
import type { WorkflowSpec } from '../../../../src/services/workflow/workflow-spec-types.js';
import {
  arrayField,
  leadingSpaces,
  numberField,
  objectField,
  parseScalar,
  stringArrayField,
  stringField
} from '../../../../src/services/workflow/workflow-spec-yaml.js';

declareDimensions('tests/unit/services/workflow/workflow-spec-parse-lint.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const VALID_YAML = [
  '---',
  '# leading comment',
  '',
  'id: sample-flow',
  'schemaVersion: 1',
  'label: Sample Flow',
  'description: A sample workflow',
  'phases:',
  '  - id: plan',
  '    role: peaks-rd',
  '    promptTemplate: |',
  '      line one',
  '',
  '      line three',
  '    gates: [gate-1, Gate A]',
  '    outputContract: [plan.md, notes.md]',
  '    dependsOn: [setup]',
  '    parallelGroup: grp1',
  '    flagTrue: true',
  '    flagFalse: false',
  '    nothing: null',
  '    tilde: ~',
  '    quoted: "hi"',
  "    single: 'there'",
  '    whole: 42',
  '    ratio: 1.5',
  '    nested: [a, b]',
  '  - id: setup',
  '    role: peaks-qa',
  '    promptTemplate: >',
  '      folded prompt',
  '      second line',
  '    gates: not-an-array',
  '    outputContract: also-not-an-array',
  '    parallelGroup: grp1',
  'gates:',
  '  - id: gate-1',
  '    sopId: sop-1',
  '    description: check the plan',
  '  - id: gate-2',
  '    sopId: sop-2',
  'evaluators:',
  '  - type: karpathy',
  '    gate: gate-1',
  '    scope: src/**',
  '    threshold: "0.9"',
  '  - type: code-review',
  'contextSnapshot:',
  '  files:',
  '    - README.md',
  '    - src/index.ts',
  '  memory:',
  '    - .peaks/memory/a.md',
  'budget:',
  '  tokens: 1000',
  '  wallSeconds: 60',
  '  cycles: 2'
].join('\n');

const VALID_SPEC: WorkflowSpec = {
  schemaVersion: 1,
  id: 'demo',
  label: 'Demo',
  description: 'demo spec',
  phases: [
    {
      id: 'plan',
      role: 'peaks-rd',
      promptTemplate: 'plan',
      gates: ['gate-1', 'Gate A'],
      outputContract: ['plan.md']
    },
    {
      id: 'setup',
      role: 'peaks-qa',
      promptTemplate: 'setup',
      gates: [],
      outputContract: [],
      dependsOn: ['plan']
    }
  ],
  gates: [{ id: 'gate-1', sopId: 'sop-1' }],
  evaluators: [{ type: 'karpathy', gate: 'gate-1', scope: 'src/**', threshold: '0.9' }],
  contextSnapshot: { files: ['README.md'], memory: [] },
  budget: { tokens: 100, wallSeconds: 10, cycles: 1 }
};

describe('behavior — scalar and field helpers map YAML primitives', () => {
  it('when parseScalar receives every YAML scalar form, should return the matching JS value', () => {
    // given: the shapes the parser supports
    // when: each scalar is converted
    // then: booleans, null, inline arrays, quotes and numbers map as expected
    expect(parseScalar('')).toBe('');
    expect(parseScalar('true')).toBe(true);
    expect(parseScalar('false')).toBe(false);
    expect(parseScalar('null')).toBeNull();
    expect(parseScalar('~')).toBeNull();
    expect(parseScalar('[]')).toEqual([]);
    expect(parseScalar('[a, "b", 3]')).toEqual(['a', 'b', 3]);
    expect(parseScalar('"quoted"')).toBe('quoted');
    expect(parseScalar("'single'")).toBe('single');
    expect(parseScalar('42')).toBe(42);
    expect(parseScalar('-7')).toBe(-7);
    expect(parseScalar('1.5')).toBe(1.5);
    expect(parseScalar('plain text')).toBe('plain text');
  });

  it('when leadingSpaces counts indentation, should stop at the first non-space', () => {
    // given: mixed indentation lines
    // when: leadingSpaces runs
    // then: only the leading spaces are counted
    expect(leadingSpaces('    abc')).toBe(4);
    expect(leadingSpaces('abc  ')).toBe(0);
    expect(leadingSpaces('')).toBe(0);
  });

  it('when required fields are missing or wrong, should throw a named field error', () => {
    // given: objects missing the field or carrying the wrong type
    // when: the field helpers read them
    // then: each refusal names the field and expected shape
    expect(() => stringField({}, 'name')).toThrow('missing required string field "name"');
    expect(() => numberField({}, 'count')).toThrow('missing required number field "count"');
    expect(() => arrayField({ list: 'x' }, 'list')).toThrow('field "list" must be an array');
    expect(() => objectField({ obj: [] }, 'obj')).toThrow('field "obj" must be an object');
    expect(() => objectField({ obj: 1 }, 'obj')).toThrow('field "obj" must be an object');
    expect(() => stringArrayField({ files: 'x' }, 'files')).toThrow(
      'field "files" must be an array of strings'
    );
  });

  it('when fallbacks or valid values are supplied, should return them without throwing', () => {
    // given: optional fallbacks and matching types
    // when: the helpers read the values
    // then: valid values win and absent values fall back
    expect(stringField({ name: 'x' }, 'name')).toBe('x');
    expect(stringField({}, 'name', 'fallback')).toBe('fallback');
    expect(numberField({ n: 4 }, 'n')).toBe(4);
    expect(numberField({ n: '4' }, 'n', 9)).toBe(9);
    expect(arrayField({}, 'list')).toEqual([]);
    expect(arrayField({ list: [1] }, 'list')).toEqual([1]);
    expect(objectField({}, 'obj')).toEqual({});
    expect(objectField({ obj: { a: 1 } }, 'obj')).toEqual({ a: 1 });
    expect(stringArrayField({}, 'files')).toEqual([]);
    expect(stringArrayField({ files: [1, 'b'] }, 'files')).toEqual(['1', 'b']);
  });
});

describe('integration — parseWorkflowYaml reads the documented workflow shape', () => {
  it('when a full workflow document is parsed, should keep phases, gates, evaluators and budget', () => {
    // given: a workflow YAML carrying every supported construct
    // when: parseWorkflowYaml runs
    // then: the typed spec holds the parsed values
    const spec = parseWorkflowYaml(VALID_YAML, 'sample-flow');
    expect(spec.id).toBe('sample-flow');
    expect(spec.label).toBe('Sample Flow');
    expect(spec.description).toBe('A sample workflow');
    expect(spec.phases).toHaveLength(2);
    expect(spec.phases[0]?.promptTemplate).toBe('line one\n\nline three');
    expect(spec.phases[0]?.gates).toEqual(['gate-1', 'Gate A']);
    expect(spec.phases[0]?.outputContract).toEqual(['plan.md', 'notes.md']);
    expect(spec.phases[0]?.dependsOn).toEqual(['setup']);
    expect(spec.phases[0]?.parallelGroup).toBe('grp1');
    expect(spec.phases[1]?.promptTemplate).toBe('folded prompt second line');
    expect(spec.phases[1]?.gates).toEqual([]);
    expect(spec.gates).toEqual([
      { id: 'gate-1', sopId: 'sop-1', description: 'check the plan' },
      { id: 'gate-2', sopId: 'sop-2' }
    ]);
    expect(spec.evaluators[0]).toEqual({
      type: 'karpathy',
      gate: 'gate-1',
      scope: 'src/**',
      threshold: '0.9'
    });
    expect(spec.evaluators[1]).toEqual({ type: 'code-review' });
    expect(spec.contextSnapshot).toEqual({
      files: ['README.md', 'src/index.ts'],
      memory: ['.peaks/memory/a.md']
    });
    expect(spec.budget).toEqual({ tokens: 1000, wallSeconds: 60, cycles: 2 });
  });

  it('when optional top-level fields are absent, should apply the documented defaults', () => {
    // given: an empty YAML document with only the document marker
    // when: parsed against an expected id
    // then: id/label/description and empty collections fall back
    const spec = parseWorkflowYaml('---\n', 'bare-flow');
    expect(spec).toEqual({
      schemaVersion: 1,
      id: 'bare-flow',
      label: 'bare-flow',
      description: '',
      phases: [],
      gates: [],
      evaluators: [],
      contextSnapshot: { files: [], memory: [] },
      budget: {}
    });
  });

  it('when top-level scalar values contain colons or an empty collection, should parse them', () => {
    // given: a workflow with an extra colon-bearing scalar and empty inline arrays
    // when: parsed
    // then: the scalar keeps the rest of the line and collections stay empty
    const raw = [
      'id: colon-flow',
      'label: a: b: c',
      'phases:',
      '  - id: one',
      '    role: peaks-rd',
      '    promptTemplate: ok',
      'contextSnapshot:',
      '  files: []',
      '  memory: []',
      'budget:',
      '  tokens: 1',
      'unknownTop: value'
    ].join('\n');
    const spec = parseWorkflowYaml(raw, 'colon-flow');
    expect(spec.label).toBe('a: b: c');
    expect(spec.contextSnapshot.files).toEqual([]);
    expect(spec.contextSnapshot.memory).toEqual([]);
    expect(spec.budget).toEqual({ tokens: 1 });
  });

  it('when a phase item is a nested array wrapper, should reject it for missing required fields', () => {
    // given: a phases list holding an item whose key opens a nested array
    // when: parsed
    // then: buildPhase refuses because the wrapper is not a valid phase object
    const raw = ['id: nested-array', 'phases:', '  - gates:', '      - gate-1'].join('\n');
    expect(() => parseWorkflowYaml(raw, 'nested-array')).toThrow(
      'missing required string field "id"'
    );
  });

  it('when a phase uses a nested-array object entry, should attach the array to that key', () => {
    // given: a valid phase whose gate list is introduced by a key line
    // when: parsed
    // then: the nested array belongs to that phase key
    const raw = [
      'id: nested-key',
      'phases:',
      '  - id: one',
      '    role: peaks-rd',
      '    promptTemplate: ok',
      '    gates:',
      '      - gate-1'
    ].join('\n');
    const spec = parseWorkflowYaml(raw, 'nested-key');
    expect(spec.phases[0]?.gates).toEqual(['gate-1']);
  });
});

describe('render — buildSpec normalizes raw records into the typed spec shape', () => {
  it('when optional phase and gate fields are absent, should emit only the required keys', () => {
    // given: raw phase/gate/evaluator records with minimal properties
    // when: buildSpec runs
    // then: optional keys stay absent and label falls back to the id
    const spec = buildSpec(
      {
        id: 'minimal-flow',
        phases: [{ id: 'p1', role: 'peaks-rd', promptTemplate: 'do it' }],
        gates: [{ id: 'g1', sopId: 's1' }],
        evaluators: [{ type: 'smoke-run' }],
        contextSnapshot: { files: ['a'], memory: ['b'] },
        budget: {}
      },
      'minimal-flow'
    );
    expect(spec.label).toBe('minimal-flow');
    expect(spec.phases[0]).toEqual({
      id: 'p1',
      role: 'peaks-rd',
      promptTemplate: 'do it',
      gates: [],
      outputContract: []
    });
    expect(spec.gates[0]).toEqual({ id: 'g1', sopId: 's1' });
    expect(spec.evaluators[0]).toEqual({ type: 'smoke-run' });
  });

  it('when buildSpec receives invalid ids, roles or evaluator types, should throw', () => {
    // given: raw records violating each schema invariant
    // when: buildSpec runs
    // then: each refusal names the offending value
    expect(() => buildSpec({ id: 'other' }, 'expected')).toThrow(
      'id "other" does not match filename "expected"'
    );
    expect(() => buildSpec({ id: 'flow', schemaVersion: 2 }, 'flow')).toThrow(
      'unsupported schemaVersion 2'
    );
    expect(() =>
      buildSpec(
        { id: 'flow', phases: [{ id: 'Bad', role: 'peaks-rd', promptTemplate: 'x' }] },
        'flow'
      )
    ).toThrow('workflow phase id "Bad" must match');
    expect(() =>
      buildSpec({ id: 'flow', phases: [{ id: 'ok', role: 'rd', promptTemplate: 'x' }] }, 'flow')
    ).toThrow('role "rd" must start with "peaks-"');
    expect(() => buildSpec({ id: 'flow', evaluators: [{ type: 'not-native' }] }, 'flow')).toThrow(
      'workflow evaluator type "not-native" is not a native evaluator'
    );
    expect(() => buildSpec({ id: 'flow', phases: 'nope' }, 'flow')).toThrow(
      'field "phases" must be an array'
    );
    expect(() => buildSpec({ id: 'flow', contextSnapshot: 'nope' }, 'flow')).toThrow(
      'field "contextSnapshot" must be an object'
    );
    expect(() => buildSpec({ id: 'flow', budget: 'nope' }, 'flow')).toThrow(
      'field "budget" must be an object'
    );
    expect(() => buildSpec({ id: 'flow', gates: [{ id: 'g' }] }, 'flow')).toThrow(
      'missing required string field "sopId"'
    );
    expect(() => buildSpec({ id: 'flow', evaluators: [{}] }, 'flow')).toThrow(
      'missing required string field "type"'
    );
  });
});

describe('a11y — parse and lint refusals name the exact problem', () => {
  it('when the input is empty, should throw the empty-input refusal', () => {
    // given: an empty YAML document
    // when: the parser runs
    // then: it says the input is empty
    expect(() => parseWorkflowYaml('', 'flow')).toThrow('workflow yaml: input is empty');
  });

  it('when contextSnapshot arrays are scalar values, should refuse with the field name', () => {
    // given: a snapshot whose files field is a scalar
    // when: the parser builds the spec
    // then: stringArrayField names files and expects an array of strings
    const raw = ['id: bad-snap', 'contextSnapshot:', '  files: nope'].join('\n');
    expect(() => parseWorkflowYaml(raw, 'bad-snap')).toThrow(
      'field "files" must be an array of strings'
    );
  });

  it('when lint sees a clean spec, should report ok with no errors or warnings', () => {
    // given: a valid typed spec
    // when: lintWorkflowSpec runs
    // then: ok is true and normalizedSpec is the same spec
    const report = lintWorkflowSpec(VALID_SPEC);
    expect(report.ok).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.normalizedSpec).toBe(VALID_SPEC);
  });

  it('when phase ids repeat or dependsOn points nowhere, should report both errors', () => {
    // given: a spec with duplicate phase ids and a missing dependency
    // when: lint runs
    // then: both errors are named and ok is false
    const spec: WorkflowSpec = {
      ...VALID_SPEC,
      phases: [
        {
          id: 'dup',
          role: 'peaks-rd',
          promptTemplate: 'a',
          gates: [],
          outputContract: [],
          dependsOn: ['ghost']
        },
        {
          id: 'dup',
          role: 'peaks-qa',
          promptTemplate: 'b',
          gates: [],
          outputContract: []
        }
      ],
      gates: [],
      evaluators: []
    };
    const report = lintWorkflowSpec(spec);
    expect(report.ok).toBe(false);
    expect(report.errors).toEqual([
      'duplicate phase id "dup"',
      'phase "dup" depends on missing phase "ghost"'
    ]);
  });

  it('when gates are unknown but built-in Gate labels are used, should warn only for the unknown one', () => {
    // given: phases and evaluators referencing an unknown gate and a built-in label
    // when: lint runs
    // then: unknown refs warn while Gate labels pass silently
    const spec: WorkflowSpec = {
      ...VALID_SPEC,
      phases: [
        {
          id: 'p1',
          role: 'peaks-rd',
          promptTemplate: 'x',
          gates: ['unknown-gate', 'Gate B'],
          outputContract: []
        }
      ],
      gates: [],
      evaluators: [
        { type: 'karpathy', gate: 'missing-ev-gate' },
        { type: 'code-review', gate: 'Gate C' }
      ],
      budget: {}
    };
    const report = lintWorkflowSpec(spec);
    expect(report.ok).toBe(true);
    expect(report.warnings).toEqual([
      'phase "p1" references unknown gate "unknown-gate" (not in gates[] and not a built-in "Gate …" label)',
      'evaluator "karpathy" references unknown gate "missing-ev-gate"'
    ]);
  });

  it('when a parallel group holds one phase or budgets are below one, should report warnings and errors', () => {
    // given: a single-phase parallel group and non-positive budget values
    // when: lint runs
    // then: the group warns and each budget cap errors
    const spec: WorkflowSpec = {
      ...VALID_SPEC,
      phases: [
        {
          id: 'solo',
          role: 'peaks-rd',
          promptTemplate: 'x',
          gates: [],
          outputContract: [],
          parallelGroup: 'lonely'
        }
      ],
      gates: [],
      evaluators: [],
      budget: { tokens: 0, wallSeconds: 0, cycles: 0 }
    };
    const report = lintWorkflowSpec(spec);
    expect(report.ok).toBe(false);
    expect(report.warnings).toEqual([
      'parallelGroup "lonely" has only 1 phase(s); parallelism requires ≥2'
    ]);
    expect(report.errors).toEqual([
      'budget.cycles must be ≥1 when set (got 0)',
      'budget.tokens must be ≥1 when set (got 0)',
      'budget.wallSeconds must be ≥1 when set (got 0)'
    ]);
  });
});
