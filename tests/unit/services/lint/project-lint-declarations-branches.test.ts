// tests/unit/services/lint/project-lint-declarations-branches.test.ts
//
// Branch coverage for declaration-site reading: malformed package.json shapes,
// unreadable sites, Go tool directives (single, block, nested path), and CI
// workflow discovery (.yml/.yaml/unrelated/unreadable).
//
// Dimensions covered: render, behavior, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { readProjectDeclarations } from '../../../../src/services/lint/project-lint-declarations.js';

declareDimensions('tests/unit/services/lint/project-lint-declarations-branches.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function newRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-lint-declarations-'));
  roots.push(root);
  return root;
}

function makeProject(files: Readonly<Record<string, string>>): string {
  const root = newRoot();
  for (const [relative, content] of Object.entries(files)) {
    const path = join(root, relative);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf8');
  }
  return root;
}

describe('Scenario: behavior — package.json shapes', () => {
  it('when package.json is a JSON null, should report it as not a JSON object', () => {
    // given: a package.json whose content is null
    // when: project declarations are read
    // then: a problem names the non-object file and no commands are produced
    const declarations = readProjectDeclarations(makeProject({ 'package.json': 'null' }));
    expect(declarations.commands).toEqual([]);
    expect(declarations.problems).toEqual(['package.json is not a JSON object']);
  });

  it('when scripts is absent or an array, should yield no commands and no problems', () => {
    // given: one package.json without scripts and one whose scripts is an array
    // when: each project is read
    // then: both yield no commands, no problems and an empty scripts map
    for (const body of ['{}', JSON.stringify({ scripts: ['lint'] })]) {
      const declarations = readProjectDeclarations(makeProject({ 'package.json': body }));
      expect(declarations.commands).toEqual([]);
      expect(declarations.problems).toEqual([]);
      expect(declarations.scripts.size).toBe(0);
    }
  });

  it('when a script value is not a string, should skip it and keep string scripts', () => {
    // given: a package.json with a string lint script and a numeric script
    // when: project declarations are read
    // then: only the string script is reported and mapped
    const declarations = readProjectDeclarations(
      makeProject({
        'package.json': JSON.stringify({ scripts: { lint: 'eslint .', build: 42 } })
      })
    );
    expect(declarations.commands).toEqual([
      { label: 'lint', command: 'eslint .', declaredBy: 'package.json scripts.lint' }
    ]);
    expect(declarations.scripts.get('lint')).toBe('eslint .');
    expect(declarations.scripts.has('build')).toBe(false);
  });

  it('when package.json is a directory, should treat the site as not present', () => {
    // given: a package.json path that is a directory and unreadable as a file
    // when: project declarations are read
    // then: the read failure is skipped without commands or problems
    const root = newRoot();
    mkdirSync(join(root, 'package.json'));
    const declarations = readProjectDeclarations(root);
    expect(declarations.commands).toEqual([]);
    expect(declarations.problems).toEqual([]);
  });
});

describe('Scenario: render — Go tool directives', () => {
  it('when go.mod declares single and block tools, should emit each label command', () => {
    // given: a go.mod with a single tool line, a block with a nested path and a blank line
    // when: project declarations are read
    // then: each tool becomes a labelled go tool command and the blank line is skipped
    const declarations = readProjectDeclarations(
      makeProject({
        'go.mod':
          'module x\n\ntool golangci-lint\ntool (\n\tgithub.com/foo/bar\n\n\tstaticcheck\n)\n'
      })
    );
    expect(declarations.commands).toEqual([
      {
        label: 'golangci-lint',
        command: 'go tool golangci-lint',
        declaredBy: 'go.mod tool golangci-lint'
      },
      { label: 'bar', command: 'go tool bar', declaredBy: 'go.mod tool github.com/foo/bar' },
      {
        label: 'staticcheck',
        command: 'go tool staticcheck',
        declaredBy: 'go.mod tool staticcheck'
      }
    ]);
    expect(declarations.problems).toEqual([]);
  });
});

describe('Scenario: integration — CI workflow discovery', () => {
  it('when CI files include yml, yaml, an unrelated file and an unreadable directory, should read only workflows', () => {
    // given: workflows in yml and yaml forms, an unrelated README and a broken.yml directory
    // when: project declarations are read
    // then: both workflows yield commands, the README is ignored and the unreadable site is a problem
    const root = makeProject({
      '.github/workflows/ci.yml': '- run: pnpm lint\n',
      '.github/workflows/ci.yaml': 'jobs:\n  b:\n    steps:\n      - run: "eslint ."\n',
      '.github/workflows/README.md': '- run: eslint should-not-appear\n'
    });
    mkdirSync(join(root, '.github', 'workflows', 'broken.yml'));
    const declarations = readProjectDeclarations(root);
    expect(declarations.commands).toHaveLength(2);
    expect(declarations.commands).toEqual(
      expect.arrayContaining([
        { label: '', command: 'pnpm lint', declaredBy: '.github/workflows/ci.yml:1' },
        { label: '', command: 'eslint .', declaredBy: '.github/workflows/ci.yaml:4' }
      ])
    );
    expect(declarations.commands.map((command) => command.command)).not.toContain(
      'eslint should-not-appear'
    );
    expect(declarations.problems).toHaveLength(1);
    expect(declarations.problems[0]?.startsWith('.github/workflows/broken.yml: ')).toBe(true);
  });
});
