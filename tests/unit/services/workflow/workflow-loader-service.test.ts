// tests/unit/services/workflow/workflow-loader-service.test.ts
//
// Coverage for the workflow loader/resolver: project → global → bundled
// fallback chain, missing-workflow reporting, plan graph projection and the
// deterministic run planner (dependency order, parallel groups, cycle fallback).
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  planWorkflow,
  planWorkflowRun,
  resolveWorkflow
} from '../../../../src/services/workflow/workflow-loader.js';
import type {
  WorkflowPhase,
  WorkflowSpec
} from '../../../../src/services/workflow/workflow-spec-types.js';

declareDimensions('tests/unit/services/workflow/workflow-loader-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const fakeHome = vi.hoisted(() => ({ path: '' }));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => fakeHome.path };
});

const roots: string[] = [];

afterEach(() => {
  fakeHome.path = '';
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function makeWorkspace(): { root: string; home: string } {
  const root = makeDir('peaks-wf-root-');
  const home = makeDir('peaks-wf-home-');
  fakeHome.path = home;
  return { root, home };
}

function writeAt(base: string, rel: string, content: string): string {
  const abs = join(base, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

function yamlFor(id: string, label: string): string {
  return [
    `id: ${id}`,
    'schemaVersion: 1',
    `label: ${label}`,
    'description: test workflow',
    'phases:',
    '  - id: plan',
    '    role: peaks-rd',
    '    promptTemplate: do the plan',
    '    gates: [Gate A1]',
    '    outputContract: [plan.md]',
    'gates:',
    '  - id: Gate A1',
    '    sopId: sop-1',
    'evaluators:',
    '  - type: karpathy',
    '    gate: Gate A1',
    '    scope: src/',
    'contextSnapshot:',
    '  files:',
    '    - README.md',
    '  memory: []',
    'budget:',
    '  tokens: 100',
    '  wallSeconds: 30',
    '  cycles: 2'
  ].join('\n');
}

function makePhase(overrides: Partial<WorkflowPhase> & { id: string }): WorkflowPhase {
  return {
    id: overrides.id,
    role: overrides.role ?? 'peaks-rd',
    promptTemplate: overrides.promptTemplate ?? 'prompt',
    gates: overrides.gates ?? [],
    outputContract: overrides.outputContract ?? [],
    ...(overrides.dependsOn !== undefined ? { dependsOn: overrides.dependsOn } : {}),
    ...(overrides.parallelGroup !== undefined ? { parallelGroup: overrides.parallelGroup } : {})
  };
}

function makeSpec(
  id: string,
  phases: readonly WorkflowPhase[],
  extras: Partial<WorkflowSpec> = {}
): WorkflowSpec {
  return {
    schemaVersion: 1,
    id,
    label: extras.label ?? id,
    description: extras.description ?? '',
    phases,
    gates: extras.gates ?? [],
    evaluators: extras.evaluators ?? [],
    contextSnapshot: extras.contextSnapshot ?? { files: [], memory: [] },
    budget: extras.budget ?? {}
  };
}

describe('Scenario: behavior — resolution precedence', () => {
  it('when project yaml exists, should resolve it ahead of project yml and global files', () => {
    // given: project yaml, project yml and a global yaml for the same id
    // when: resolveWorkflow runs
    // then: the project yaml path and its label win with a clean lint
    const { root, home } = makeWorkspace();
    const yamlPath = writeAt(root, '.peaks/workflows/demo.yaml', yamlFor('demo', 'Project YAML'));
    writeAt(root, '.peaks/workflows/demo.yml', yamlFor('demo', 'Project YML'));
    writeAt(home, '.peaks/workflows/demo.yaml', yamlFor('demo', 'Global YAML'));

    const resolved = resolveWorkflow(root, 'demo');

    expect(resolved.source).toEqual({ kind: 'project', path: yamlPath });
    expect(resolved.spec.label).toBe('Project YAML');
    expect(resolved.lint.ok).toBe(true);
    expect(resolved.lint.errors).toEqual([]);
  });

  it('when only project yml exists, should resolve the project yml before global', () => {
    // given: no project yaml, one project yml and one global yaml
    // when: resolveWorkflow runs
    // then: the project yml is selected
    const { root, home } = makeWorkspace();
    const ymlPath = writeAt(root, '.peaks/workflows/demo.yml', yamlFor('demo', 'Project YML'));
    writeAt(home, '.peaks/workflows/demo.yaml', yamlFor('demo', 'Global YAML'));

    const resolved = resolveWorkflow(root, 'demo');

    expect(resolved.source).toEqual({ kind: 'project', path: ymlPath });
    expect(resolved.spec.label).toBe('Project YML');
  });

  it('when only a global yaml exists, should resolve it from the home directory', () => {
    // given: a global yaml under the mocked home and no project workflow files
    // when: resolveWorkflow runs
    // then: the global yaml path is returned
    const { root, home } = makeWorkspace();
    const globalPath = writeAt(
      home,
      '.peaks/workflows/global-flow.yaml',
      yamlFor('global-flow', 'Global YAML')
    );

    const resolved = resolveWorkflow(root, 'global-flow');

    expect(resolved.source).toEqual({ kind: 'global', path: globalPath });
    expect(resolved.spec.label).toBe('Global YAML');
    expect(resolved.lint.ok).toBe(true);
  });

  it('when only a global yml exists, should resolve the global yml fallback', () => {
    // given: a global yml under the mocked home
    // when: resolveWorkflow runs
    // then: the global yml path is returned
    const { root, home } = makeWorkspace();
    const globalPath = writeAt(
      home,
      '.peaks/workflows/global-yml.yml',
      yamlFor('global-yml', 'Global YML')
    );

    const resolved = resolveWorkflow(root, 'global-yml');

    expect(resolved.source).toEqual({ kind: 'global', path: globalPath });
    expect(resolved.spec.label).toBe('Global YML');
  });

  it('when a bundled workflow is absent locally, should resolve it from templates', () => {
    // given: only templates/workflows/default-fullauto-md.yaml in the project
    // when: resolveWorkflow runs for the bundled id
    // then: the bundled path is returned and lint passes
    const { root } = makeWorkspace();
    const bundledPath = writeAt(
      root,
      'templates/workflows/default-fullauto-md.yaml',
      yamlFor('default-fullauto-md', 'Bundled')
    );

    const resolved = resolveWorkflow(root, 'default-fullauto-md');

    expect(resolved.source).toEqual({ kind: 'bundled', path: bundledPath });
    expect(resolved.spec.id).toBe('default-fullauto-md');
    expect(resolved.lint.ok).toBe(true);
  });

  it('when a bundled id has no template file, should fall back to missing', () => {
    // given: a temp project with no templates directory
    // when: resolveWorkflow runs for a known bundled id
    // then: the source is missing and an error explains it
    const { root } = makeWorkspace();

    const resolved = resolveWorkflow(root, 'loop-with-quality-md');

    expect(resolved.source).toEqual({ kind: 'missing' });
    expect(resolved.lint.ok).toBe(false);
    expect(resolved.lint.errors[0]).toContain('not found in project, global, or bundled');
  });

  it('when an unknown id is not found anywhere, should return an empty missing spec', () => {
    // given: no workflow files at all
    // when: resolveWorkflow runs for an unknown id
    // then: the empty spec mirrors the id and lint reports one missing error
    const { root } = makeWorkspace();

    const resolved = resolveWorkflow(root, 'no-such-flow');

    expect(resolved.source).toEqual({ kind: 'missing' });
    expect(resolved.spec).toEqual({
      schemaVersion: 1,
      id: 'no-such-flow',
      label: 'no-such-flow',
      description: '',
      phases: [],
      gates: [],
      evaluators: [],
      contextSnapshot: { files: [], memory: [] },
      budget: {}
    });
    expect(resolved.lint).toEqual({
      ok: false,
      errors: ['workflow "no-such-flow" not found in project, global, or bundled locations'],
      warnings: []
    });
  });

  it('when a project workflow file is empty, should propagate the parse error', () => {
    // given: a zero-byte project workflow yaml
    // when: resolveWorkflow runs
    // then: the parser error bubbles up rather than returning a silent missing verdict
    const { root } = makeWorkspace();
    writeAt(root, '.peaks/workflows/empty.yaml', '');

    expect(() => resolveWorkflow(root, 'empty')).toThrow(/workflow yaml: input is empty/);
  });
});

describe('Scenario: render — plan graph projection', () => {
  it('when phases declare parallel groups and optional fields, should project defaults and groups', () => {
    // given: a spec with a shared group, a solo group, and mixed optional fields
    // when: planWorkflow projects it
    // then: only groups with at least two phases survive and missing optionals become null
    const spec = makeSpec(
      'graph-flow',
      [
        makePhase({ id: 'a' }),
        makePhase({ id: 'b', parallelGroup: 'grp', dependsOn: ['a'] }),
        makePhase({ id: 'c', parallelGroup: 'grp' }),
        makePhase({ id: 'd', parallelGroup: 'solo' })
      ],
      {
        label: 'Graph Flow',
        evaluators: [
          { type: 'karpathy', gate: 'Gate A1', scope: 'src/**' },
          { type: 'code-review' }
        ],
        budget: { tokens: 500 }
      }
    );

    const graph = planWorkflow(spec, { kind: 'project', path: '/tmp/graph-flow.yaml' });

    expect(graph.id).toBe('graph-flow');
    expect(graph.label).toBe('Graph Flow');
    expect(graph.source).toEqual({ kind: 'project', path: '/tmp/graph-flow.yaml' });
    expect(graph.phases).toEqual([
      { id: 'a', role: 'peaks-rd', gates: [], parallelGroup: null, dependsOn: [] },
      { id: 'b', role: 'peaks-rd', gates: [], parallelGroup: 'grp', dependsOn: ['a'] },
      { id: 'c', role: 'peaks-rd', gates: [], parallelGroup: 'grp', dependsOn: [] },
      { id: 'd', role: 'peaks-rd', gates: [], parallelGroup: 'solo', dependsOn: [] }
    ]);
    expect(graph.parallelGroups).toEqual([{ id: 'grp', phaseIds: ['b', 'c'] }]);
    expect(graph.evaluators).toEqual([
      { type: 'karpathy', gate: 'Gate A1', scope: 'src/**' },
      { type: 'code-review', gate: null, scope: null }
    ]);
    expect(graph.budget).toEqual({ tokens: 500, wallSeconds: null, cycles: null });
  });

  it('when budget and evaluators are empty, should emit null budget caps and empty lists', () => {
    // given: a minimal spec with no phases, evaluators or budget caps
    // when: planWorkflow projects it
    // then: the result carries empty arrays and all-null budget fields
    const spec = makeSpec('bare-flow', []);

    const graph = planWorkflow(spec, { kind: 'missing' });

    expect(graph.phases).toEqual([]);
    expect(graph.parallelGroups).toEqual([]);
    expect(graph.evaluators).toEqual([]);
    expect(graph.budget).toEqual({ tokens: null, wallSeconds: null, cycles: null });
    expect(graph.source).toEqual({ kind: 'missing' });
  });
});

describe('Scenario: behavior — run plan ordering', () => {
  it('when phases declare dependencies and groups, should order readiness deterministically', () => {
    // given: a chain a -> b/c/d (c,d grouped) -> e, declared out of order
    // when: planWorkflowRun is called
    // then: steps carry pending/ready status and the order respects dependencies and groups
    const spec = makeSpec('run-flow', [
      makePhase({ id: 'b', dependsOn: ['a'] }),
      makePhase({ id: 'a' }),
      makePhase({ id: 'c', dependsOn: ['a'], parallelGroup: 'grp' }),
      makePhase({ id: 'd', dependsOn: ['a'], parallelGroup: 'grp' }),
      makePhase({ id: 'e', dependsOn: ['c'], parallelGroup: 'solo' })
    ]);

    const plan = planWorkflowRun(spec);

    expect(plan.id).toBe('run-flow');
    expect(plan.order).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(plan.steps).toEqual([
      { phaseId: 'b', role: 'peaks-rd', status: 'pending', dependsOn: ['a'], parallelGroup: null },
      { phaseId: 'a', role: 'peaks-rd', status: 'ready', dependsOn: [], parallelGroup: null },
      { phaseId: 'c', role: 'peaks-rd', status: 'pending', dependsOn: ['a'], parallelGroup: 'grp' },
      { phaseId: 'd', role: 'peaks-rd', status: 'pending', dependsOn: ['a'], parallelGroup: 'grp' },
      { phaseId: 'e', role: 'peaks-rd', status: 'pending', dependsOn: ['c'], parallelGroup: 'solo' }
    ]);
  });

  it('when dependencies form a cycle, should still emit every phase in declaration order', () => {
    // given: two phases that depend on each other
    // when: planWorkflowRun is called
    // then: the fallback path emits x then y without looping forever
    const spec = makeSpec('cycle-flow', [
      makePhase({ id: 'x', dependsOn: ['y'] }),
      makePhase({ id: 'y', dependsOn: ['x'] })
    ]);

    const plan = planWorkflowRun(spec);

    expect(plan.order).toEqual(['x', 'y']);
    expect(plan.steps.every((step) => step.status === 'pending')).toBe(true);
  });

  it('when a phase depends on a missing phase, should fall back to declaration order', () => {
    // given: a phase depending on an un-declared id alongside an independent phase
    // when: planWorkflowRun is called
    // then: the ready phase runs first and the dangling phase is emitted via fallback
    const spec = makeSpec('dangling-flow', [
      makePhase({ id: 'first', dependsOn: ['ghost'] }),
      makePhase({ id: 'second' })
    ]);

    const plan = planWorkflowRun(spec);

    expect(plan.order).toEqual(['second', 'first']);
    expect(plan.steps[0]?.status).toBe('pending');
    expect(plan.steps[1]?.status).toBe('ready');
  });
});

describe('Scenario: a11y — operator-visible missing-workflow message', () => {
  it('when resolution misses everywhere, should name the workflow id and search scope', () => {
    // given: no workflow files for id operator-missing
    // when: resolveWorkflow runs
    // then: the lint error names the id and lists project, global, bundled
    const { root } = makeWorkspace();

    const resolved = resolveWorkflow(root, 'operator-missing');

    expect(resolved.lint.ok).toBe(false);
    expect(resolved.lint.errors).toHaveLength(1);
    expect(resolved.lint.errors[0]).toBe(
      'workflow "operator-missing" not found in project, global, or bundled locations'
    );
    expect(resolved.lint.warnings).toEqual([]);
  });
});
