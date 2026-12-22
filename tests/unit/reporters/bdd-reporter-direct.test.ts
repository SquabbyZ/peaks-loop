// tests/unit/reporters/bdd-reporter-direct.test.ts
//
// In-process behavior and render coverage for the BDD reporter class. The
// existing bdd-reporter.test.ts spawns a nested vitest run; this file drives
// the reporter hooks directly with structural test trees and captured stdout.
//
// Dimensions covered: behavior, render.
// Omitted: integration (in-process hooks only; no fs or subprocess boundary),
// a11y (the emitted document is plain text with no exit codes or errors thrown).

import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import BddReporter from '../../../src/reporters/bdd-reporter.js';

type ModuleArg = Parameters<BddReporter['onTestModuleEnd']>[0];

declareDimensions(
  'tests/unit/reporters/bdd-reporter-direct.test.ts',
  ['behavior', 'render'],
  [
    { dim: 'integration', reason: 'in-process hooks only; no fs or subprocess boundary' },
    { dim: 'a11y', reason: 'emitted document is plain text; no exit codes or thrown errors' }
  ]
);

function asModule(node: unknown): ModuleArg {
  return node as ModuleArg;
}

function testNode(name: string, result?: () => unknown): Record<string, unknown> {
  return result ? { type: 'test', name, result } : { type: 'test', name };
}

function suiteNode(
  name: string | undefined,
  tests: () => Iterable<unknown>,
  suites: () => Iterable<unknown> = () => []
): Record<string, unknown> {
  const node: Record<string, unknown> = { children: { tests, suites } };
  if (name !== undefined) node.name = name;
  return node;
}

function moduleNode(
  ids: { relativeModuleId?: string; moduleId?: string },
  tests: () => Iterable<unknown>,
  suites: () => Iterable<unknown> = () => []
): unknown {
  return { ...ids, children: { tests, suites } };
}

function render(reporter: BddReporter): string[] {
  const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    reporter.onTestRunEnd();
    const call = spy.mock.calls[0];
    const output = typeof call?.[0] === 'string' ? call[0] : '';
    return output.split('\n');
  } finally {
    spy.mockRestore();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('bdd-reporter direct — behavior', () => {
  it('when a module mixes passing, failing, and skipped tests, should render each Then branch', () => {
    // given: a module with a root test and a suite with pass, fail, and skip tests
    // when: onTestModuleEnd and onTestRunEnd run
    // then: the emitted document renders the exact Feature/Scenario/Given/When/Then lines
    const reporter = new BddReporter();
    reporter.onTestModuleEnd(
      asModule(
        moduleNode(
          { relativeModuleId: 'tests/a/mix.test.ts' },
          () => [testNode('root pass', () => ({ state: 'passed' }))],
          () => [
            suiteNode('outer', () => [
              testNode('outer pass', () => ({ state: 'passed' })),
              testNode('outer fail', () => ({
                state: 'failed',
                errors: [{ message: 'boom' }]
              })),
              testNode('outer skip', () => ({ state: 'skipped' }))
            ])
          ]
        )
      )
    );
    expect(render(reporter)).toEqual([
      'Feature: mix.test.ts',
      '  Scenario: <root>',
      '    Given root pass',
      '    When  vitest runs this test',
      '    Then  should pass',
      '  Scenario: outer',
      '    Given outer pass',
      '    When  vitest runs this test',
      '    Then  should pass',
      '  Scenario: outer',
      '    Given outer fail',
      '    When  vitest runs this test',
      '    Then  FAILED: outer fail (boom)',
      '  Scenario: outer',
      '    Given outer skip',
      '    When  vitest runs this test',
      '    Then  should skip',
      ''
    ]);
  });

  it('when test results are missing or have unknown state, should treat them as skipped', () => {
    // given: tests with no result callback and with an unrecognized state
    // when: the reporter renders the module
    // then: both scenarios show the skipped Then line
    const reporter = new BddReporter();
    reporter.onTestModuleEnd(
      asModule(
        moduleNode({ relativeModuleId: 'tests/skip.test.ts' }, () => [
          testNode('no result'),
          testNode('odd state', () => ({ state: 'pending' }))
        ])
      )
    );
    const lines = render(reporter);
    expect(lines.filter((l) => l === '    Then  should skip')).toHaveLength(2);
    expect(lines).toContain('    Given no result');
    expect(lines).toContain('    Given odd state');
  });

  it('when a failed test lacks error details, should render with fallback reason only when one exists', () => {
    // given: failed results with an empty error object, no errors, and an empty errors array
    // when: the reporter renders the module
    // then: a missing message becomes "unknown failure" and absent errors add no parenthetical
    const reporter = new BddReporter();
    reporter.onTestModuleEnd(
      asModule(
        moduleNode({ relativeModuleId: 'tests/err.test.ts' }, () => [
          testNode('no message', () => ({ state: 'failed', errors: [{}] })),
          testNode('no errors', () => ({ state: 'failed' })),
          testNode('empty errors', () => ({ state: 'failed', errors: [] }))
        ])
      )
    );
    const lines = render(reporter);
    expect(lines).toContain('    Then  FAILED: no message (unknown failure)');
    expect(lines).toContain('    Then  FAILED: no errors');
    expect(lines).toContain('    Then  FAILED: empty errors');
  });

  it('when failure messages cross the truncation boundary, should keep 200 chars and ellipsis beyond', () => {
    // given: one failed test with a 200-char message and one with 205 chars
    // when: the reporter renders the module
    // then: the boundary message is intact and the longer one is cut to 197 + ellipsis
    const reporter = new BddReporter();
    const exact = 'a'.repeat(200);
    const long = 'b'.repeat(205);
    reporter.onTestModuleEnd(
      asModule(
        moduleNode({ relativeModuleId: 'tests/long.test.ts' }, () => [
          testNode('exact', () => ({ state: 'failed', errors: [{ message: exact }] })),
          testNode('longer', () => ({ state: 'failed', errors: [{ message: long }] }))
        ])
      )
    );
    const lines = render(reporter);
    expect(lines).toContain(`    Then  FAILED: exact (${exact})`);
    expect(lines).toContain(`    Then  FAILED: longer (${'b'.repeat(197)}...)`);
    expect(lines.join('\n')).not.toContain('b'.repeat(198));
  });

  it('when module ids vary, should derive Feature names from relative, absolute, or empty ids', () => {
    // given: four modules using relative id, backslash module id, plain id, and no id
    // when: each module ends and the document renders
    // then: basenames are extracted and features sorted alphabetically
    const reporter = new BddReporter();
    const passing = () => [testNode('ok', () => ({ state: 'passed' }))];
    reporter.onTestModuleEnd(
      asModule(moduleNode({ relativeModuleId: 'tests/x/rel.test.ts' }, passing))
    );
    reporter.onTestModuleEnd(asModule(moduleNode({ moduleId: 'C:\\dir\\win.test.ts' }, passing)));
    reporter.onTestModuleEnd(asModule(moduleNode({}, passing)));
    reporter.onTestModuleEnd(asModule(moduleNode({ moduleId: 'plain.test.ts' }, passing)));
    const features = render(reporter)
      .filter((l) => l.startsWith('Feature: '))
      .map((l) => l.slice('Feature: '.length));
    expect(features).toEqual(
      ['', 'plain.test.ts', 'rel.test.ts', 'win.test.ts'].sort((a, b) => a.localeCompare(b))
    );
  });

  it('when a module has no scenarios, should render only its Feature line and blank spacer', () => {
    // given: a module whose children yield no tests or suites
    // when: the reporter renders the module
    // then: only the Feature header is emitted
    const reporter = new BddReporter();
    reporter.onTestModuleEnd(
      asModule(moduleNode({ relativeModuleId: 'tests/empty.test.ts' }, () => []))
    );
    expect(render(reporter)).toEqual(['Feature: empty.test.ts', '']);
  });

  it('when suites throw while iterating children, should skip that suite and collect siblings', () => {
    // given: a throwing suite followed by a healthy suite and a root test
    // when: the reporter collects scenarios
    // then: collection does not throw and healthy scenarios are rendered
    const reporter = new BddReporter();
    const throwing = {
      name: 'broken',
      children: {
        tests: (): Iterable<unknown> => {
          throw new Error('teardown');
        },
        suites: (): Iterable<unknown> => []
      }
    };
    reporter.onTestModuleEnd(
      asModule(
        moduleNode(
          { relativeModuleId: 'tests/throw.test.ts' },
          () => [testNode('root pass', () => ({ state: 'passed' }))],
          () => [
            throwing,
            suiteNode('good', () => [testNode('good pass', () => ({ state: 'passed' }))])
          ]
        )
      )
    );
    const lines = render(reporter);
    expect(lines).toContain('    Given root pass');
    expect(lines).toContain('  Scenario: good');
    expect(lines).toContain('    Given good pass');
    expect(lines.join('\n')).not.toContain('broken');
  });

  it('when children include null, primitives, unnamed, and childless suites, should ignore them safely', () => {
    // given: tests yielding null/string/number plus a valid test, and odd suites
    // when: the reporter walks the tree
    // then: only the valid tests render, with the root scenario label preserved
    const reporter = new BddReporter();
    reporter.onTestModuleEnd(
      asModule(
        moduleNode(
          { relativeModuleId: 'tests/odd.test.ts' },
          () => [null, 'text', 7, testNode('valid pass', () => ({ state: 'passed' }))],
          () => [
            {},
            {
              children: {
                tests: () => [testNode('unnamed pass', () => ({ state: 'passed' }))],
                suites: () => []
              }
            }
          ]
        )
      )
    );
    const lines = render(reporter);
    expect(lines).toContain('  Scenario: <root>');
    expect(lines).toContain('    Given valid pass');
    expect(lines).toContain('    Given unnamed pass');
    expect(lines.filter((l) => l === '  Scenario: <root>')).toHaveLength(2);
  });

  it('when a nested unnamed suite sits under a named suite, should keep the parent scenario label', () => {
    // given: outer suite containing an unnamed inner suite with a test
    // when: the reporter collects scenarios
    // then: the inner test is labelled with the outer suite name
    const reporter = new BddReporter();
    const inner = {
      children: {
        tests: () => [testNode('inner pass', () => ({ state: 'passed' }))],
        suites: () => []
      }
    };
    reporter.onTestModuleEnd(
      asModule(
        moduleNode(
          { relativeModuleId: 'tests/nest.test.ts' },
          () => [],
          () => [
            suiteNode(
              'outer',
              () => [],
              () => [inner]
            )
          ]
        )
      )
    );
    const lines = render(reporter);
    expect(lines).toContain('  Scenario: outer');
    expect(lines).toContain('    Given inner pass');
  });

  it('when a suite graph contains a cycle, should visit each node only once', () => {
    // given: a suite whose suites() iterator yields itself
    // when: the reporter walks the tree
    // then: its single test renders exactly once without infinite recursion
    const reporter = new BddReporter();
    const cyclic: {
      name: string;
      children: { tests(): Iterable<unknown>; suites(): Iterable<unknown> };
    } = {
      name: 'loop',
      children: {
        tests: () => [testNode('once', () => ({ state: 'passed' }))],
        suites: () => [cyclic]
      }
    };
    reporter.onTestModuleEnd(
      asModule(
        moduleNode(
          { relativeModuleId: 'tests/cycle.test.ts' },
          () => [],
          () => [cyclic]
        )
      )
    );
    const lines = render(reporter);
    expect(lines.filter((l) => l === '    Given once')).toHaveLength(1);
    expect(lines).toContain('  Scenario: loop');
  });

  it('when the module root node is itself a test node, should still render its scenario', () => {
    // given: a module-shaped object with type "test" and a result callback
    // when: onTestModuleEnd runs
    // then: the root test is collected as a scenario
    const reporter = new BddReporter();
    reporter.onTestModuleEnd(
      asModule({
        relativeModuleId: 'tests/root.test.ts',
        type: 'test',
        name: 'root test',
        result: () => ({ state: 'passed' }),
        children: { tests: () => [], suites: () => [] }
      })
    );
    const lines = render(reporter);
    expect(lines).toContain('  Scenario: <root>');
    expect(lines).toContain('    Given root test');
    expect(lines).toContain('    Then  should pass');
  });

  it('when the same module file ends twice, should replace the earlier scenarios', () => {
    // given: the same relative module id reported once passing and once failing
    // when: the document renders
    // then: only the latest scenario set appears for that feature
    const reporter = new BddReporter();
    reporter.onTestModuleEnd(
      asModule(
        moduleNode({ relativeModuleId: 'tests/repeat.test.ts' }, () => [
          testNode('first', () => ({ state: 'passed' }))
        ])
      )
    );
    reporter.onTestModuleEnd(
      asModule(
        moduleNode({ relativeModuleId: 'tests/repeat.test.ts' }, () => [
          testNode('second', () => ({ state: 'failed', errors: [{ message: 'late' }] }))
        ])
      )
    );
    const lines = render(reporter);
    expect(lines.filter((l) => l === 'Feature: repeat.test.ts')).toHaveLength(1);
    expect(lines).not.toContain('    Given first');
    expect(lines).toContain('    Given second');
    expect(lines).toContain('    Then  FAILED: second (late)');
  });
});

describe('bdd-reporter direct — render', () => {
  it('when multiple modules are recorded, should sort features alphabetically in the document', () => {
    // given: two modules recorded out of alphabetical order
    // when: the document renders
    // then: the alphabetically first Feature appears before the second
    const reporter = new BddReporter();
    const passing = () => [testNode('ok', () => ({ state: 'passed' }))];
    reporter.onTestModuleEnd(
      asModule(moduleNode({ relativeModuleId: 'tests/z.test.ts' }, passing))
    );
    reporter.onTestModuleEnd(
      asModule(moduleNode({ relativeModuleId: 'tests/a.test.ts' }, passing))
    );
    const output = render(reporter).join('\n');
    expect(output.indexOf('Feature: a.test.ts')).toBeGreaterThanOrEqual(0);
    expect(output.indexOf('Feature: a.test.ts')).toBeLessThan(output.indexOf('Feature: z.test.ts'));
  });
});
