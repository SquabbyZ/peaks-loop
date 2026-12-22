// tests/unit/services/loop/spec-service.test.ts
//
// The loop spec service: origin resolution, lint phases, stable YAML
// serialization, persistence and explicit-path linting.
//
// Dimensions covered:
//   - behavior: every lint error/warning branch and file lint outcomes.
//   - render: the exact serialized YAML text and lint reports.
//   - integration: temp workspace reads/writes through the session helper.
// Dimensions omitted:
//   - a11y: no CLI/stdout or exit-code surface at the service layer.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';
import {
  DEFAULT_MAX_CYCLES,
  MONOTONIC_TERMINATION,
  lintLoopSpec,
  lintSpecFile,
  pathIsInside,
  persistSpec,
  resolveLoopSpec,
  serializeSpec,
  specPath
} from '../../../../src/services/loop/spec-service.js';
import type {
  LoopSpec,
  SpecEvaluatorEntry,
  SpecSlaEntry
} from '../../../../src/services/loop/spec-service-types.js';

declareDimensions(
  'tests/unit/services/loop/spec-service.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'no CLI/stdout or exit-code surface at the service layer' }]
);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-loop-spec-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function validSpec(overrides: Partial<LoopSpec> = {}): LoopSpec {
  return {
    schemaVersion: 1,
    rid: 'spec-rid',
    evaluators: [{ kind: 'qa', gate: 'G1', scope: 'all' }],
    sla: [{ evaluator: 'qa', maxScore: 0.8 }],
    termination: { strategy: 'max-cycles', maxCycles: 3 },
    ...overrides
  };
}

describe('Scenario: behavior — lintLoopSpec validates each spec phase', () => {
  it('when the spec is valid, should report ok with no errors or warnings', () => {
    // given: a fully valid spec
    // when: lintLoopSpec runs
    // then: it is ok, error-free and returns the same spec as normalizedSpec
    const spec = validSpec();
    const report = lintLoopSpec(spec);
    expect(report).toEqual({
      ok: true,
      errors: [],
      warnings: [],
      normalizedSpec: spec
    });
    expect(report.normalizedSpec).toBe(spec);
  });

  it('when header values are unsupported or malformed, should report both header errors', () => {
    // given: a spec with schemaVersion 2 and an uppercase rid
    // when: lintLoopSpec runs
    // then: both header errors are reported in order
    const bad = validSpec({ schemaVersion: 2 as unknown as 1, rid: 'Bad_Rid' });
    const report = lintLoopSpec(bad);
    expect(report.ok).toBe(false);
    expect(report.errors).toEqual([
      'unsupported schemaVersion 2 (expected 1)',
      'rid "Bad_Rid" must match /^[a-z][a-z0-9-]*$/'
    ]);
  });

  it('when an evaluator kind is empty or not a string, should report an empty kind error', () => {
    // given: an evaluator with an empty kind and one with a numeric kind
    // when: lintLoopSpec runs on each
    // then: both report the empty-kind error
    const empty = lintLoopSpec(validSpec({ evaluators: [{ kind: '' }] }));
    expect(empty.errors).toContain('evaluator with empty kind');
    const typed = lintLoopSpec(
      validSpec({ evaluators: [{ kind: 42 } as unknown as SpecEvaluatorEntry] })
    );
    expect(typed.errors).toContain('evaluator with empty kind');
  });

  it('when evaluator kinds repeat, should warn without failing the report', () => {
    // given: two evaluators sharing the kind qa
    // when: lintLoopSpec runs
    // then: a duplicate warning is recorded and ok stays true
    const report = lintLoopSpec(
      validSpec({ evaluators: [{ kind: 'qa' }, { kind: 'qa' }], sla: [] })
    );
    expect(report.ok).toBe(true);
    expect(report.warnings).toEqual(['evaluator kind "qa" duplicated']);
  });

  it('when SLA entries reference unknown evaluators or out-of-range scores, should report them in order', () => {
    // given: SLA entries with an unknown evaluator, a high score and a negative score
    // when: lintLoopSpec runs
    // then: each error appears in validation order and boundary scores are accepted
    const sla: SpecSlaEntry[] = [
      { evaluator: 'missing', maxScore: 1.5 },
      { evaluator: 'qa', maxScore: -0.1 },
      { evaluator: 'qa', maxScore: 0 },
      { evaluator: 'qa', maxScore: 1 }
    ];
    const report = lintLoopSpec(validSpec({ sla }));
    expect(report.ok).toBe(false);
    expect(report.errors).toEqual([
      'sla.evaluator "missing" is not declared in evaluators[]',
      'sla.maxScore for "missing" must be in [0,1] (got 1.5)',
      'sla.maxScore for "qa" must be in [0,1] (got -0.1)'
    ]);
  });

  it('when termination uses max-cycles with missing or zero cycles, should report the limit error', () => {
    // given: max-cycles with no maxCycles, with zero and with one
    // when: lintLoopSpec runs on each
    // then: only the invalid limits report the termination error
    expect(lintLoopSpec(validSpec({ termination: { strategy: 'max-cycles' } })).errors).toEqual([
      'termination.strategy=max-cycles requires maxCycles ≥ 1'
    ]);
    expect(
      lintLoopSpec(validSpec({ termination: { strategy: 'max-cycles', maxCycles: 0 } })).errors
    ).toEqual(['termination.strategy=max-cycles requires maxCycles ≥ 1']);
    expect(
      lintLoopSpec(validSpec({ termination: { strategy: 'max-cycles', maxCycles: 1 } })).ok
    ).toBe(true);
  });

  it('when termination uses manual or monotonic strategy, should accept it without maxCycles', () => {
    // given: manual and monotonic terminations with no maxCycles
    // when: lintLoopSpec runs on each
    // then: both are valid
    expect(lintLoopSpec(validSpec({ termination: { strategy: 'manual' } })).ok).toBe(true);
    expect(lintLoopSpec(validSpec({ termination: { strategy: 'monotonic-violation' } })).ok).toBe(
      true
    );
  });

  it('when several phases fail together, should collect all errors and warnings in one report', () => {
    // given: a spec violating header, evaluator, SLA and termination rules at once
    // when: lintLoopSpec runs
    // then: errors follow phase order and the duplicate warning is present
    const broken: LoopSpec = {
      schemaVersion: 2 as unknown as 1,
      rid: 'Invalid_Rid',
      evaluators: [{ kind: '' }, { kind: 'qa' }, { kind: 'qa' }],
      sla: [
        { evaluator: 'missing', maxScore: 1.5 },
        { evaluator: 'qa', maxScore: -0.1 }
      ],
      termination: { strategy: 'max-cycles' }
    };
    const report = lintLoopSpec(broken);
    expect(report.ok).toBe(false);
    expect(report.errors).toEqual([
      'unsupported schemaVersion 2 (expected 1)',
      'rid "Invalid_Rid" must match /^[a-z][a-z0-9-]*$/',
      'evaluator with empty kind',
      'sla.evaluator "missing" is not declared in evaluators[]',
      'sla.maxScore for "missing" must be in [0,1] (got 1.5)',
      'sla.maxScore for "qa" must be in [0,1] (got -0.1)',
      'termination.strategy=max-cycles requires maxCycles ≥ 1'
    ]);
    expect(report.warnings).toEqual(['evaluator kind "qa" duplicated']);
  });
});

describe('Scenario: render — serializeSpec produces stable YAML', () => {
  it('when evaluators and sla are empty, should serialize empty arrays and a manual termination', () => {
    // given: a minimal spec with no evaluators or SLA rows
    // when: serializeSpec runs
    // then: the exact YAML text ends with a newline
    const spec: LoopSpec = {
      schemaVersion: 1,
      rid: 'demo',
      evaluators: [],
      sla: [],
      termination: { strategy: 'manual' }
    };
    expect(serializeSpec(spec)).toBe(
      '---\nschemaVersion: 1\nrid: demo\nevaluators: []\nsla: []\ntermination:\n  strategy: manual\n'
    );
  });

  it('when entries carry optional gate and scope plus maxCycles, should serialize every field', () => {
    // given: evaluators with and without optional fields plus SLA and maxCycles
    // when: serializeSpec runs
    // then: only present optional fields render in the exact line shape
    const spec: LoopSpec = {
      schemaVersion: 1,
      rid: 'demo',
      evaluators: [{ kind: 'qa' }, { kind: 'lint', gate: 'G1', scope: 'all' }],
      sla: [{ evaluator: 'qa', maxScore: 0.8 }],
      termination: { strategy: 'max-cycles', maxCycles: 3 }
    };
    expect(serializeSpec(spec)).toBe(
      [
        '---',
        'schemaVersion: 1',
        'rid: demo',
        'evaluators:',
        '  - kind: qa',
        '  - kind: lint, gate: G1, scope: all',
        'sla:',
        '  - evaluator: qa, maxScore: 0.8',
        'termination:',
        '  strategy: max-cycles',
        '  maxCycles: 3',
        ''
      ].join('\n')
    );
  });

  it('when constants are re-exported, should expose the canonical defaults', () => {
    // given: the service module's re-exported constants
    // when: they are inspected
    // then: they keep their documented default values
    expect(MONOTONIC_TERMINATION).toBe('monotonic-violation');
    expect(DEFAULT_MAX_CYCLES).toBe(5);
  });
});

describe('Scenario: integration — resolveLoopSpec, persistSpec, specPath and lintSpecFile', () => {
  it('when the session id is invalid or the file is absent, should report a missing origin', () => {
    // given: a valid session with no spec file and an invalid traversing session id
    // when: resolveLoopSpec runs on each
    // then: both return a missing origin with a null spec
    const root = makeRoot();
    expect(resolveLoopSpec(root, 'bad/sid', 'rid-1')).toEqual({
      origin: { kind: 'missing' },
      spec: null
    });
    expect(resolveLoopSpec(root, 'sid-1', 'rid-1')).toEqual({
      origin: { kind: 'missing' },
      spec: null
    });
  });

  it('when a spec is persisted, should write the serialized YAML and resolve it back', () => {
    // given: a valid spec persisted under a session id
    // when: persistSpec writes it and resolveLoopSpec reads it back
    // then: the path, file text and parsed spec all agree
    const root = makeRoot();
    const spec = validSpec();
    const path = persistSpec(root, 'sid-1', spec);

    expect(path).toBe(specPath(root, 'sid-1', 'spec-rid'));
    expect(path).toBe(join(getSessionDir(root, 'sid-1'), 'loop', 'spec-rid', 'spec.yaml'));
    expect(readFileSync(path, 'utf8')).toBe(serializeSpec(spec));

    const resolved = resolveLoopSpec(root, 'sid-1', 'spec-rid');
    expect(resolved.origin).toEqual({ kind: 'project', path });
    expect(resolved.spec).toEqual(spec);
  });

  it('when a persisted spec file is empty, should surface the parser throw', () => {
    // given: a spec file path holding an empty file
    // when: resolveLoopSpec reads it
    // then: the parser's empty-input error propagates
    const root = makeRoot();
    const path = specPath(root, 'sid-2', 'rid-empty');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '', 'utf8');
    expect(() => resolveLoopSpec(root, 'sid-2', 'rid-empty')).toThrow('spec yaml: input is empty');
  });

  it('when lintSpecFile targets a missing file, should return a not-found report', () => {
    // given: a path with no file behind it
    // when: lintSpecFile runs
    // then: raw is empty, spec is null and the error names the path
    const root = makeRoot();
    const missing = join(root, 'nope.yaml');
    expect(lintSpecFile(missing)).toEqual({
      raw: '',
      spec: null,
      report: { ok: false, errors: [`spec file not found: ${missing}`], warnings: [] }
    });
  });

  it('when lintSpecFile derives the rid from the parent directory, should report ok', () => {
    // given: a valid spec file under a directory named after the rid
    // when: lintSpecFile runs without expectedRid
    // then: the parsed spec carries the parent directory name as rid
    const root = makeRoot();
    const path = specPath(root, 'sid-3', 'derived-rid');
    mkdirSync(dirname(path), { recursive: true });
    const raw = serializeSpec(validSpec({ rid: 'ignored-rid' }));
    writeFileSync(path, raw, 'utf8');

    const result = lintSpecFile(path);
    expect(result.raw).toBe(raw);
    expect(result.spec?.rid).toBe('derived-rid');
    expect(result.report.ok).toBe(true);
  });

  it('when lintSpecFile sees an empty parent segment, should fall back to the spec rid', () => {
    // given: a valid spec file addressed with a doubled separator before its name
    // when: lintSpecFile derives the rid from the empty parent segment
    // then: the fallback rid spec is used and the report is ok
    const root = makeRoot();
    const path = join(root, 'spec.yaml');
    writeFileSync(path, serializeSpec(validSpec()), 'utf8');
    const result = lintSpecFile(`${root}//spec.yaml`);
    expect(result.spec?.rid).toBe('spec');
    expect(result.report.ok).toBe(true);
  });

  it('when lintSpecFile receives an explicit rid, should override the parent directory', () => {
    // given: a valid spec file with a valid and an invalid explicit rid
    // when: lintSpecFile runs on each
    // then: the valid rid passes and the invalid rid fails the rid rule
    const root = makeRoot();
    const path = specPath(root, 'sid-4', 'dir-name');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, serializeSpec(validSpec()), 'utf8');

    const valid = lintSpecFile(path, 'explicit-rid');
    expect(valid.spec?.rid).toBe('explicit-rid');
    expect(valid.report.ok).toBe(true);

    const invalid = lintSpecFile(path, 'Bad_Rid');
    expect(invalid.spec?.rid).toBe('Bad_Rid');
    expect(invalid.report.ok).toBe(false);
    expect(invalid.report.errors).toContain('rid "Bad_Rid" must match /^[a-z][a-z0-9-]*$/');
  });

  it('when lintSpecFile parses an empty file, should wrap the parser error in the report', () => {
    // given: an existing spec file with empty content
    // when: lintSpecFile runs
    // then: raw is empty, spec is null and the report wraps the parser message
    const root = makeRoot();
    const path = join(root, 'empty.yaml');
    writeFileSync(path, '', 'utf8');
    expect(lintSpecFile(path, 'rid-empty')).toEqual({
      raw: '',
      spec: null,
      report: {
        ok: false,
        errors: ['failed to parse spec yaml: spec yaml: input is empty'],
        warnings: []
      }
    });
  });

  it('when specPath is called, should join the session loop path for the rid', () => {
    // given: a project root, session id and rid
    // when: specPath and getSessionDir compute the paths
    // then: the spec path sits under loop/<rid>/spec.yaml
    const root = makeRoot();
    const path = specPath(root, 'sid-5', 'rid-5');
    expect(path).toBe(join(getSessionDir(root, 'sid-5'), 'loop', 'rid-5', 'spec.yaml'));
  });

  it('when pathIsInside compares absolute and relative children, should only admit children of the parent', () => {
    // given: an existing project root and inside/outside paths
    // when: pathIsInside checks each pair
    // then: inside absolute and relative paths pass while escaping paths fail
    const root = makeRoot();
    expect(pathIsInside(join(root, 'inside.txt'), root)).toBe(true);
    expect(pathIsInside(join(root, '..', 'outside.txt'), root)).toBe(false);
    expect(pathIsInside(join('nested', 'file.txt'), root)).toBe(true);
    expect(pathIsInside(join('..', 'outside.txt'), root)).toBe(false);
  });
});
