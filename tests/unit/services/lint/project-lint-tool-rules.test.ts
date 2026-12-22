// tests/unit/services/lint/project-lint-tool-rules.test.ts
//
// Project lint tool rule pre-read: rule-map rendering, per-file configuration
// grouping, tool invocation seams, local-script resolution, npx fallbacks,
// failure reasons and a real subprocess round-trip through a fake local script.
//
// Dimensions covered: render, behavior, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { ESLINT_PACKAGE_PINS } from '../../../../src/services/lint/eslint-runner-types.js';
import {
  readProjectLintRules,
  renderRuleMap
} from '../../../../src/services/lint/project-lint-tool-rules.js';
import type {
  ProjectLintTool,
  RulePreReadDeps
} from '../../../../src/services/lint/rule-pre-read-types.js';

declareDimensions('tests/unit/services/lint/project-lint-tool-rules.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeProject(files: Readonly<Record<string, string>> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-tool-rules-'));
  roots.push(root);
  for (const [relative, content] of Object.entries(files)) {
    const absolute = join(root, relative);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content, 'utf8');
  }
  return root;
}

function makeTool(
  name: string,
  command = `${name} .`,
  declaredBy = 'package.json scripts.lint'
): ProjectLintTool {
  return { name, command, declaredBy };
}

function configOutput(rules: Record<string, unknown>): string {
  return JSON.stringify({ rules });
}

function declaredEslintRule(command = 'eslint .'): Record<string, unknown> {
  return {
    layer: 'project',
    source: 'eslint',
    pattern: command,
    rule: `the project runs \`${command}\` (declared at package.json scripts.lint)`
  };
}

describe('render — renderRuleMap', () => {
  it('when config is null or not an object, should return null', () => {
    // given: null, undefined and primitive configuration values
    // when: renderRuleMap formats each one
    // then: each value is unreadable and returns null
    expect(renderRuleMap(null)).toBeNull();
    expect(renderRuleMap(undefined)).toBeNull();
    expect(renderRuleMap('rules')).toBeNull();
    expect(renderRuleMap(42)).toBeNull();
    expect(renderRuleMap(true)).toBeNull();
  });

  it('when rules is missing or not a plain object, should return null', () => {
    // given: configs whose rules field is absent, null, a string, or an array
    // when: renderRuleMap formats each config
    // then: every one is rejected as unreadable
    expect(renderRuleMap({})).toBeNull();
    expect(renderRuleMap({ rules: null })).toBeNull();
    expect(renderRuleMap({ rules: 'all' })).toBeNull();
    expect(renderRuleMap({ rules: [] })).toBeNull();
    expect(renderRuleMap([])).toBeNull();
  });

  it('when rules is an object with entries, should sort ids and stringify values', () => {
    // given: an unsorted rule map with array, number, object and boolean values
    // when: renderRuleMap formats it
    // then: entries are sorted by id with each value rendered as JSON
    const config = { rules: { zeta: ['error'], alpha: 2, beta: { x: true }, gamma: false } };
    expect(renderRuleMap(config)).toBe(
      ['alpha: 2', 'beta: {"x":true}', 'gamma: false', 'zeta: ["error"]'].join('\n')
    );
  });

  it('when rules is an empty object, should return an empty string rather than null', () => {
    // given: a readable configuration that enables no rules
    // when: renderRuleMap formats it
    // then: the result is an empty string, distinct from unreadable null
    expect(renderRuleMap({ rules: {} })).toBe('');
  });
});

describe('behavior — readProjectLintRules aggregation', () => {
  it('when the tool has no config printer, should return its declared command as a project rule', () => {
    // given: a ruff declaration this module cannot query
    // when: project lint rules are read
    // then: the declared command is reported and no reason is recorded
    const result = readProjectLintRules(
      makeProject(),
      [makeTool('ruff', 'ruff check .', 'pyproject.toml [tool.ruff]')],
      ['src/a.py'],
      {}
    );
    expect(result).toEqual({
      rules: [
        {
          layer: 'project',
          source: 'ruff',
          pattern: 'ruff check .',
          rule: 'the project runs `ruff check .` (declared at pyproject.toml [tool.ruff])'
        }
      ],
      reasons: []
    });
  });

  it('when two files share one tool configuration, should group them into a single rule', () => {
    // given: an eslint seam that returns the same rendered config for both files
    // when: rules are read for two files
    // then: one grouped rule covers both files and the tool was invoked once per file
    const root = makeProject();
    const captured: Array<{ args: readonly string[]; cwd: string }> = [];
    const deps: RulePreReadDeps = {
      invokeProjectTool: (args, cwd) => {
        captured.push({ args, cwd });
        return {
          ok: true,
          stdout: configOutput({ 'no-magic-numbers': ['warn'], eqeqeq: ['error'] })
        };
      }
    };
    const result = readProjectLintRules(root, [makeTool('eslint')], ['src/a.ts', 'src/b.ts'], deps);
    expect(result.reasons).toEqual([]);
    expect(result.rules).toEqual([
      {
        layer: 'project',
        source: 'eslint',
        pattern: 'src/a.ts, src/b.ts',
        rule: 'eqeqeq: ["error"]\nno-magic-numbers: ["warn"]'
      }
    ]);
    expect(captured).toHaveLength(2);
    expect(captured[0]?.cwd).toBe(root);
    expect(captured[0]?.args).toContain('--print-config');
    expect(captured[0]?.args).toContain(`eslint@${ESLINT_PACKAGE_PINS.eslint}`);
    expect(captured[1]?.args).toContain('src/b.ts');
  });

  it('when files resolve to different configurations, should emit one grouped rule per config', () => {
    // given: a tool that prints one rule id for a .ts file and another for a .js file
    // when: rules are read for both files
    // then: two rules are emitted, each covering its single file
    const root = makeProject();
    const deps: RulePreReadDeps = {
      invokeProjectTool: (args) => {
        const file = args[args.length - 1] ?? '';
        const ruleId = file.endsWith('.ts') ? 'ts-rule' : 'js-rule';
        return { ok: true, stdout: configOutput({ [ruleId]: 'error' }) };
      }
    };
    const result = readProjectLintRules(root, [makeTool('eslint')], ['src/a.ts', 'src/b.js'], deps);
    expect(result.reasons).toEqual([]);
    expect(result.rules.map((rule) => rule.pattern).sort()).toEqual(['src/a.ts', 'src/b.js']);
    expect(result.rules.find((rule) => rule.pattern === 'src/a.ts')?.rule).toBe('ts-rule: "error"');
    expect(result.rules.find((rule) => rule.pattern === 'src/b.js')?.rule).toBe('js-rule: "error"');
  });

  it('when the tool prints a config with no rules, should report the declared command instead', () => {
    // given: an eslint seam returning an empty rules object
    // when: rules are read for one file
    // then: no effective rule is built and the declaration stands in without a reason
    const deps: RulePreReadDeps = {
      invokeProjectTool: () => ({ ok: true, stdout: configOutput({}) })
    };
    const result = readProjectLintRules(makeProject(), [makeTool('eslint')], ['src/a.ts'], deps);
    expect(result.reasons).toEqual([]);
    expect(result.rules).toEqual([declaredEslintRule()]);
  });

  it('when no files are given for a printer tool, should add only the declared command rule', () => {
    // given: an eslint declaration and an empty file list
    // when: rules are read
    // then: the declaration is returned and the tool seam is never invoked
    let invoked = false;
    const deps: RulePreReadDeps = {
      invokeProjectTool: () => {
        invoked = true;
        return { ok: true, stdout: configOutput({ eqeqeq: 'error' }) };
      }
    };
    const result = readProjectLintRules(makeProject(), [makeTool('eslint')], [], deps);
    expect(invoked).toBe(false);
    expect(result.rules).toEqual([declaredEslintRule()]);
  });

  it('when several tools are declared, should aggregate each tool result in order', () => {
    // given: valid eslint, unknown ruff and failing stylelint declarations
    // when: rules are read for one file
    // then: eslint contributes a rule, ruff and stylelint contribute declarations, and stylelint contributes a reason
    const deps: RulePreReadDeps = {
      invokeProjectTool: (args) => {
        if (args.some((arg) => arg.includes('eslint'))) {
          return { ok: true, stdout: configOutput({ eqeqeq: 'error' }) };
        }
        return { ok: false, reason: 'stylelint exploded' };
      }
    };
    const result = readProjectLintRules(
      makeProject(),
      [makeTool('eslint'), makeTool('ruff'), makeTool('stylelint')],
      ['src/a.ts'],
      deps
    );
    expect(result.reasons).toEqual(['stylelint: src/a.ts: stylelint exploded']);
    expect(result.rules.map((rule) => rule.source)).toEqual(['eslint', 'ruff', 'stylelint']);
    expect(result.rules[2]?.rule).toContain('stylelint .');
  });
});

describe('integration — local script resolution and real subprocess runs', () => {
  it('when the project has a local eslint, should invoke node with the local script path', () => {
    // given: a project carrying node_modules/eslint/bin/eslint.js
    // when: eslint rules are read through the seam
    // then: the local script is the first argument followed by --print-config and the file
    const root = makeProject({ 'node_modules/eslint/bin/eslint.js': 'ignored' });
    const captured: Array<{ args: readonly string[]; cwd: string }> = [];
    const deps: RulePreReadDeps = {
      invokeProjectTool: (args, cwd) => {
        captured.push({ args, cwd });
        return { ok: true, stdout: configOutput({ local: true }) };
      }
    };
    readProjectLintRules(root, [makeTool('eslint')], ['src/a.ts'], deps);
    const args = captured[0]?.args ?? [];
    expect(args[0]).toBe(join(root, 'node_modules', 'eslint', 'bin', 'eslint.js'));
    expect(args.slice(1)).toEqual(['--print-config', 'src/a.ts']);
  });

  it('when local stylelint entries vary, should choose mjs, then js, then the npx fallback', () => {
    // given: three projects with mjs, only js, and no local stylelint
    // when: stylelint rules are read for one css file in each project
    // then: each invocation uses the expected local script or npx package arguments
    const mjsRoot = makeProject({ 'node_modules/stylelint/bin/stylelint.mjs': 'ignored' });
    const jsRoot = makeProject({ 'node_modules/stylelint/bin/stylelint.js': 'ignored' });
    const captured: Array<readonly string[]> = [];
    const deps: RulePreReadDeps = {
      invokeProjectTool: (args) => {
        captured.push(args);
        return { ok: true, stdout: configOutput({ 'block-no-empty': true }) };
      }
    };
    readProjectLintRules(mjsRoot, [makeTool('stylelint')], ['src/a.css'], deps);
    readProjectLintRules(jsRoot, [makeTool('stylelint')], ['src/a.css'], deps);
    readProjectLintRules(makeProject(), [makeTool('stylelint')], ['src/a.css'], deps);
    expect(captured[0]?.[0]).toBe(
      join(mjsRoot, 'node_modules', 'stylelint', 'bin', 'stylelint.mjs')
    );
    expect(captured[1]?.[0]).toBe(join(jsRoot, 'node_modules', 'stylelint', 'bin', 'stylelint.js'));
    expect(captured[2]).toContain('--package');
    expect(captured[2]).toContain('stylelint');
    expect(captured[2]).toContain('--print-config');
    expect(captured[2]).toContain('src/a.css');
  });

  it('when a local eslint script prints valid config JSON, should read those rules through spawnSync', () => {
    // given: a local fake eslint script printing a rules object on stdout
    // when: rules are read without an invocation seam
    // then: the printed rule is returned as a project rule
    const root = makeProject({
      'node_modules/eslint/bin/eslint.js':
        "process.stdout.write(JSON.stringify({ rules: { eqeqeq: ['error'] } }));\n"
    });
    const result = readProjectLintRules(root, [makeTool('eslint')], ['src/a.ts'], {});
    expect(result.reasons).toEqual([]);
    expect(result.rules).toEqual([
      { layer: 'project', source: 'eslint', pattern: 'src/a.ts', rule: 'eqeqeq: ["error"]' }
    ]);
  });

  it('when the local script exits non-zero with stderr, should report the stderr excerpt', () => {
    // given: a local fake eslint script writing a failure to stderr and setting exit code 1
    // when: rules are read without an invocation seam
    // then: the stderr text is surfaced as the reason and the declaration remains
    const root = makeProject({
      'node_modules/eslint/bin/eslint.js':
        "process.stderr.write('boom on stderr'); process.exitCode = 1;\n"
    });
    const result = readProjectLintRules(root, [makeTool('eslint')], ['src/a.ts'], {});
    expect(result.reasons).toEqual(['eslint: src/a.ts: boom on stderr']);
    expect(result.rules).toEqual([declaredEslintRule()]);
  });

  it('when the local script exits non-zero with only stdout, should report the stdout excerpt', () => {
    // given: a local fake eslint script writing a failure to stdout and setting exit code 1
    // when: rules are read without an invocation seam
    // then: the stdout text is surfaced as the reason
    const root = makeProject({
      'node_modules/eslint/bin/eslint.js':
        "process.stdout.write('stdout failure'); process.exitCode = 1;\n"
    });
    const result = readProjectLintRules(root, [makeTool('eslint')], ['src/a.ts'], {});
    expect(result.reasons).toEqual(['eslint: src/a.ts: stdout failure']);
  });

  it('when the local script exits non-zero silently, should report the exit code', () => {
    // given: a local fake eslint script that sets exit code 3 without writing output
    // when: rules are read without an invocation seam
    // then: the reason names the exit status
    const root = makeProject({
      'node_modules/eslint/bin/eslint.js': 'process.exitCode = 3;\n'
    });
    const result = readProjectLintRules(root, [makeTool('eslint')], ['src/a.ts'], {});
    expect(result.reasons).toEqual(['eslint: src/a.ts: exit 3']);
  });

  it('when the local script writes more than 400 stderr characters, should truncate the excerpt', () => {
    // given: a local fake eslint script writing 600 x characters to stderr and failing
    // when: rules are read without an invocation seam
    // then: only the first 400 characters of stderr are quoted in the reason
    const root = makeProject({
      'node_modules/eslint/bin/eslint.js':
        "process.stderr.write('x'.repeat(600)); process.exitCode = 1;\n"
    });
    const result = readProjectLintRules(root, [makeTool('eslint')], ['src/a.ts'], {});
    const prefix = 'eslint: src/a.ts: ';
    expect(result.reasons[0]?.startsWith(prefix)).toBe(true);
    expect(result.reasons[0]?.slice(prefix.length)).toBe('x'.repeat(400));
  });
});

describe('a11y — failure reasons a caller reads', () => {
  it('when the project tool cannot be invoked, should report the reason and keep the declaration', () => {
    // given: an eslint seam returning a failure
    // when: rules are read
    // then: the reason names tool and file, and the declaration remains
    const deps: RulePreReadDeps = {
      invokeProjectTool: () => ({ ok: false, reason: 'spawn ENOENT' })
    };
    const result = readProjectLintRules(makeProject(), [makeTool('eslint')], ['src/a.ts'], deps);
    expect(result.reasons).toEqual(['eslint: src/a.ts: spawn ENOENT']);
    expect(result.rules).toEqual([declaredEslintRule()]);
  });

  it('when the tool prints no JSON object, should report both malformed stdout variants', () => {
    // given: stdout with plain prose and stdout where a closing brace precedes the opening brace
    // when: rules are read for two files
    // then: each file is reported as printing no JSON object
    const outputs = ['plain prose only', '} precedes { here'];
    let index = 0;
    const deps: RulePreReadDeps = {
      invokeProjectTool: () => ({ ok: true, stdout: outputs[index++] ?? '' })
    };
    const result = readProjectLintRules(
      makeProject(),
      [makeTool('eslint')],
      ['src/a.ts', 'src/b.ts'],
      deps
    );
    expect(result.reasons).toEqual([
      'eslint: src/a.ts: the tool printed no JSON object',
      'eslint: src/b.ts: the tool printed no JSON object'
    ]);
    expect(result.rules).toEqual([declaredEslintRule()]);
  });

  it('when the tool prints malformed JSON, should report the parse error message', () => {
    // given: stdout that starts with an opening brace and ends with garbage
    // when: rules are read
    // then: the JSON parse error is surfaced as the reason
    const deps: RulePreReadDeps = {
      invokeProjectTool: () => ({ ok: true, stdout: 'prefix {not-json} suffix' })
    };
    const result = readProjectLintRules(makeProject(), [makeTool('eslint')], ['src/a.ts'], deps);
    expect(result.reasons).toHaveLength(1);
    expect(result.reasons[0]?.startsWith('eslint: src/a.ts: ')).toBe(true);
    expect(result.reasons[0]).not.toContain('printed no JSON object');
    expect(result.reasons[0]).not.toContain('no readable configuration');
  });

  it('when the tool prints JSON the renderer cannot read, should report no readable configuration', () => {
    // given: a JSON object whose rules field is null
    // when: rules are read
    // then: the unreadable-configuration reason is recorded and the declaration remains
    const deps: RulePreReadDeps = {
      invokeProjectTool: () => ({ ok: true, stdout: '{"rules":null}' })
    };
    const result = readProjectLintRules(makeProject(), [makeTool('eslint')], ['src/a.ts'], deps);
    expect(result.reasons).toEqual([
      'eslint: src/a.ts: the tool printed no readable configuration'
    ]);
    expect(result.rules).toEqual([declaredEslintRule()]);
  });
});
