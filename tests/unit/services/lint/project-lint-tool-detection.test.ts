// tests/unit/services/lint/project-lint-tool-detection.test.ts
//
// The lint-tool detector: command-line resolution (package managers, direct
// runners, special wrappers, path/extension folding), tool-name recognition,
// and declaration-site discovery including malformed sites.
// Dimensions covered: behavior, render, integration, a11y.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  detectProjectLintTools,
  isLintToolName,
  NO_LINT_TOOL_REASON,
  toolNameFromCommand
} from '../../../../src/services/lint/project-lint-tool-detection.js';

declareDimensions('tests/unit/services/lint/project-lint-tool-detection.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];
const NO_SCRIPTS: ReadonlyMap<string, string> = new Map();

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeProject(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-lint-detect-'));
  roots.push(root);
  for (const [relative, content] of Object.entries(files)) {
    const path = join(root, relative);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf8');
  }
  return root;
}

describe('behavior — toolNameFromCommand resolves a command line to its tool', () => {
  it('when the command is empty or whitespace, should return null', () => {
    // given: an empty and a whitespace-only command
    // when: each is parsed
    // then: neither names a tool
    expect(toolNameFromCommand('', NO_SCRIPTS)).toBeNull();
    expect(toolNameFromCommand('   \t ', NO_SCRIPTS)).toBeNull();
  });

  it('when environment assignments precede the executable, should ignore them', () => {
    // given: a command prefixed with environment assignments
    // when: the tool name is resolved
    // then: the assignments are stripped and eslint is returned
    expect(toolNameFromCommand('NODE_ENV=test ESLINT=1 eslint .', NO_SCRIPTS)).toBe('eslint');
  });

  it('when a wrapper or path carries dirs and an extension, should base-name it', () => {
    // given: Windows and POSIX executable spellings in upper case
    // when: parsed as direct-runner and plain commands
    // then: the directory and extension are stripped and the name is lowercase
    expect(toolNameFromCommand('npx C:\\Tools\\ESLint.CMD --fix', NO_SCRIPTS)).toBe('eslint');
    expect(toolNameFromCommand('/usr/local/bin/ruff check .', NO_SCRIPTS)).toBe('ruff');
    expect(toolNameFromCommand('npx', NO_SCRIPTS)).toBeNull();
  });

  it('when a package manager names a script directly, should resolve the script body', () => {
    // given: a scripts map whose lint entry runs eslint
    // when: the package manager invokes it by bare script name
    // then: the script body is resolved to eslint
    const scripts = new Map([['lint', 'eslint .']]);
    expect(toolNameFromCommand('pnpm lint', scripts)).toBe('eslint');
    expect(toolNameFromCommand('yarn lint', scripts)).toBe('eslint');
  });

  it('when a package manager uses run, exec or dlx, should take the next token', () => {
    // given: package managers with run/exec/dlx subcommands and a bare manager
    // when: parsed
    // then: the next token is base-named, and a missing next token returns null
    expect(toolNameFromCommand('npm run build', NO_SCRIPTS)).toBe('build');
    expect(toolNameFromCommand('npm exec eslint .', NO_SCRIPTS)).toBe('eslint');
    expect(toolNameFromCommand('pnpm dlx prettier .', NO_SCRIPTS)).toBe('prettier');
    expect(toolNameFromCommand('pnpm', NO_SCRIPTS)).toBeNull();
  });

  it('when a script name is unknown or recursive, should return null without looping', () => {
    // given: a project with no such script and one with a self-referencing script
    // when: both are resolved
    // then: unknown names and recursion past depth 0 both yield null
    const scripts = new Map([['loop', 'pnpm loop']]);
    expect(toolNameFromCommand('pnpm missing', NO_SCRIPTS)).toBeNull();
    expect(toolNameFromCommand('pnpm loop', scripts)).toBeNull();
  });

  it('when a known wrapper runs a tool, should map the wrapped tool name', () => {
    // given: poetry, go, cargo, dotnet and python command spellings
    // when: each is parsed
    // then: the wrapped lint tool is named
    expect(toolNameFromCommand('poetry run ruff check .', NO_SCRIPTS)).toBe('ruff');
    expect(toolNameFromCommand('go vet ./...', NO_SCRIPTS)).toBe('go vet');
    expect(toolNameFromCommand('go fmt ./...', NO_SCRIPTS)).toBe('gofmt');
    expect(toolNameFromCommand('go tool golangci-lint run', NO_SCRIPTS)).toBe('golangci-lint');
    expect(toolNameFromCommand('cargo clippy', NO_SCRIPTS)).toBe('clippy');
    expect(toolNameFromCommand('cargo fmt', NO_SCRIPTS)).toBe('rustfmt');
    expect(toolNameFromCommand('dotnet format', NO_SCRIPTS)).toBe('dotnet format');
    expect(toolNameFromCommand('python -m flake8 .', NO_SCRIPTS)).toBe('flake8');
    expect(toolNameFromCommand('python3 -m mypy .', NO_SCRIPTS)).toBe('mypy');
  });

  it('when a wrapper runs no known tool, should fall back to the wrapper name', () => {
    // given: wrapper invocations with non-tool subcommands
    // when: parsed
    // then: the wrapper executable itself is returned as the tool name
    expect(toolNameFromCommand('poetry install', NO_SCRIPTS)).toBe('poetry');
    expect(toolNameFromCommand('go build ./...', NO_SCRIPTS)).toBe('go');
    expect(toolNameFromCommand('cargo build', NO_SCRIPTS)).toBe('cargo');
    expect(toolNameFromCommand('dotnet build', NO_SCRIPTS)).toBe('dotnet');
    expect(toolNameFromCommand('python -c "print(1)"', NO_SCRIPTS)).toBe('python');
  });
});

describe('behavior — isLintToolName recognises listed and marked names', () => {
  it('when a name is listed or carries a marker, should report a lint tool', () => {
    // given: listed names and marker-bearing names
    // when: each is classified
    // then: all are lint tools
    expect(isLintToolName('ruff')).toBe(true);
    expect(isLintToolName('tsc')).toBe(true);
    expect(isLintToolName('eslint')).toBe(true);
    expect(isLintToolName('golangci-lint')).toBe(true);
    expect(isLintToolName('gofmt')).toBe(true);
    expect(isLintToolName('clang-format')).toBe(true);
    expect(isLintToolName('stylelint')).toBe(true);
  });

  it('when a name is neither listed nor marked, should report no lint tool', () => {
    // given: ordinary runner names
    // when: each is classified
    // then: none is a lint tool
    expect(isLintToolName('vitest')).toBe(false);
    expect(isLintToolName('node')).toBe(false);
    expect(isLintToolName('')).toBe(false);
  });
});

describe('render — detection reports tool entries, dedupes and names the reason', () => {
  it('when a project declares no lint tool anywhere, should return the explicit reason only', () => {
    // given: a project with only a non-lint readme
    // when: detection runs
    // then: tools and problems are empty and the reason is exact
    const root = makeProject({ 'README.md': '# nothing' });
    expect(detectProjectLintTools(root)).toEqual({
      tools: [],
      reason: NO_LINT_TOOL_REASON,
      problems: []
    });
  });

  it('when two sites declare the same tool and command, should keep one entry', () => {
    // given: package.json and a Makefile target that both run `eslint .`
    // when: detection runs
    // then: only one eslint declaration survives and non-lint scripts are skipped
    const root = makeProject({
      'package.json': JSON.stringify({ scripts: { lint: 'eslint .', test: 'vitest run' } }),
      Makefile: 'lint:\n\teslint .\n'
    });
    const detection = detectProjectLintTools(root);
    expect(detection.tools).toEqual([
      { name: 'eslint', declaredBy: 'package.json scripts.lint', command: 'eslint .' }
    ]);
    expect(detection.reason).toBe('1 lint tool(s) declared by this project');
  });

  it('when a wrapper script has a lint namespace, should report it under its own label', () => {
    // given: a `lint:check` script wrapping a node helper
    // when: detection runs
    // then: the tool is reported under the full script label
    const root = makeProject({
      'package.json': JSON.stringify({ scripts: { 'lint:check': 'node scripts/check.mjs' } })
    });
    const detection = detectProjectLintTools(root);
    expect(detection.tools.map((tool) => tool.name)).toEqual(['lint:check']);
    expect(detection.reason).toBe('1 lint tool(s) declared by this project');
  });

  it('when a label namespaces a lint segment under a non-lint root, should skip it', () => {
    // given: scripts whose root namespace is not a lint tool
    // when: detection runs
    // then: neither declaration is reported as a lint tool
    const root = makeProject({
      'package.json': JSON.stringify({
        scripts: { 'test:lint': 'vitest run', 'docs/lint': 'node build.mjs' }
      })
    });
    expect(detectProjectLintTools(root).tools).toEqual([]);
  });

  it('when two distinct tools are declared, should report both and a plural reason', () => {
    // given: scripts declaring eslint and prettier
    // when: detection runs
    // then: both tools are named and the count is two
    const root = makeProject({
      'package.json': JSON.stringify({
        scripts: { lint: 'eslint .', format: 'prettier --check .' }
      })
    });
    const detection = detectProjectLintTools(root);
    expect(detection.tools.map((tool) => tool.name)).toEqual(['eslint', 'prettier']);
    expect(detection.reason).toBe('2 lint tool(s) declared by this project');
  });
});

describe('integration — declaration sites on disk are read end to end', () => {
  it('when package.json is malformed, should report no tools with the problem in the reason', () => {
    // given: a package.json that is not valid JSON
    // when: detection runs
    // then: the problem is surfaced, not swallowed
    const root = makeProject({ 'package.json': '{not json' });
    const detection = detectProjectLintTools(root);
    expect(detection.tools).toEqual([]);
    expect(detection.reason.startsWith(`${NO_LINT_TOOL_REASON} (`)).toBe(true);
    expect(detection.reason).toContain('not valid JSON');
    expect(detection.problems).toHaveLength(1);
  });

  it('when pyproject, go.mod and CI declare tools, should detect all of them', () => {
    // given: a Python tool table, a Go tool block and a GitLab CI script
    // when: detection runs
    // then: ruff, golangci-lint and shellcheck are found
    const root = makeProject({
      'pyproject.toml': '[tool.ruff]\nline-length = 100\n[tool.pytest.ini_options]\n',
      'go.mod': 'module x\n\ntool (\n\tgolangci-lint\n)\n',
      '.gitlab-ci.yml': 'stages:\n  - test\nlint:\n  script: "npx shellcheck script.sh"\n'
    });
    const names = detectProjectLintTools(root).tools.map((tool) => tool.name);
    expect(names).toContain('ruff');
    expect(names).toContain('golangci-lint');
    expect(names).toContain('shellcheck');
  });

  it('when a CI workflow runs a pipe block, should not treat the pipe as a command', () => {
    // given: a workflow step with a literal block indicator and a quoted run
    // when: detection runs
    // then: the block indicator is ignored and eslint is detected
    const root = makeProject({
      '.github/workflows/ci.yml':
        "jobs:\n  b:\n    steps:\n      - run: |\n          npm run lint\n      - run: 'eslint .'\n"
    });
    const detection = detectProjectLintTools(root);
    expect(detection.tools.map((tool) => tool.name)).toContain('eslint');
    expect(detection.tools.map((tool) => tool.command)).not.toContain('|');
  });
});

describe('a11y — reasons and problems are readable to a person', () => {
  it('when no tool is found despite a problem, should keep the base reason readable', () => {
    // given: a project whose only file is an invalid package.json
    // when: detection runs
    // then: the reason begins with the plain-language base sentence
    const root = makeProject({ 'package.json': '[1,2' });
    const detection = detectProjectLintTools(root);
    expect(detection.reason).toContain('no lint tool declared by this project');
    expect(detection.problems[0]).toContain('package.json is not valid JSON');
  });
});
