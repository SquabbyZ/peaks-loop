// tests/unit/services/codegraph/codegraph-service-invocation.test.ts
//
// Branch-focused coverage for the codegraph invocation builder: subcommand
// and option allow-lists, positional/numeric validation, affected-file
// containment (lexical and realpath), flag ordering, and both runner paths.
//
// Dimensions:
//   - behavior:    validation errors and the resulting argv per subcommand
//   - render:      the CodegraphInvocation / CodegraphExecutionResult shapes
//   - integration: real temp project roots, junctions and a real spawn via node
//   - a11y:        OMITTED — no human-facing text surface

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import {
  createCodegraphInvocation,
  executeCodegraphInvocation,
  type CodegraphInvocation
} from '../../../../src/services/codegraph/codegraph-service-invocation.js';
import { resolveCodegraphUpstreamLayout } from '../../../../src/services/codegraph/codegraph-upstream-layout.js';

declareDimensions(
  'tests/unit/services/codegraph/codegraph-service-invocation.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'errors are thrown messages; there is no rendered UI surface' }]
);

let base: string;
let project: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'peaks-cg-invocation-'));
  project = join(base, 'project');
  mkdirSync(project, { recursive: true });
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

function invoke(options: Record<string, unknown>): CodegraphInvocation {
  return createCodegraphInvocation(options as never);
}

function linkDir(target: string, linkPath: string): boolean {
  try {
    symlinkSync(target, linkPath, 'junction');
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EPERM' || code === 'EACCES' || code === 'UNKNOWN') return false;
    throw error;
  }
}

describe('behavior — subcommand argv and canonical cwd', () => {
  it('when a minimal status invocation is built, should return canonical cwd and metadata', () => {
    // given: a real project directory
    // when: a status invocation is created
    // then: the argv is just the binary and subcommand and the project root is canonical
    withEnv('PEAKS_CODEGRAPH_BIN', undefined);
    const expectedBinary = resolveCodegraphUpstreamLayout().binaryPath;

    const invocation = createCodegraphInvocation({ subcommand: 'status', project });

    expect(invocation.args).toEqual([expectedBinary, 'status']);
    expect(invocation.cwd).toBe(realpathSync.native(project));
    expect(invocation.executable).toBe(process.execPath);
    expect(invocation.packageName).toBe('@colbymchenry/codegraph');
    expect(invocation.packageVersion).toBe('1.6.7');
    expect(invocation.subcommand).toBe('status');
  });

  it('when init or index runs, should forward only whitelisted boolean flags in order', () => {
    // given: init with no flags and index with every allowed flag combination
    // when: each invocation is built
    // then: init carries no flags; index emits --force before --quiet, omitting false flags
    const init = createCodegraphInvocation({ subcommand: 'init', project });
    const index = createCodegraphInvocation({
      subcommand: 'index',
      project,
      force: true,
      quiet: true
    });
    const onlyForce = createCodegraphInvocation({ subcommand: 'index', project, force: true });
    const onlyQuiet = createCodegraphInvocation({ subcommand: 'index', project, quiet: true });

    expect(init.args.slice(1)).toEqual(['init']);
    expect(index.args.slice(1)).toEqual(['index', '--force', '--quiet']);
    expect(onlyForce.args.slice(1)).toEqual(['index', '--force']);
    expect(onlyQuiet.args.slice(1)).toEqual(['index', '--quiet']);
  });

  it('when query, files and affected commands run, should order positionals then flags', () => {
    // given: one invocation of each remaining subcommand and a real affected file
    // when: each is built
    // then: each argv matches the documented order
    mkdirSync(join(project, 'src'), { recursive: true });
    writeFileSync(join(project, 'src', 'a.ts'), 'export const a = 1;\n', 'utf8');

    const query = createCodegraphInvocation({
      subcommand: 'query',
      project,
      search: 'find foo',
      json: true,
      limit: 3
    });
    const bareQuery = createCodegraphInvocation({
      subcommand: 'query',
      project,
      search: 'plain'
    });
    const files = createCodegraphInvocation({
      subcommand: 'files',
      project,
      json: true,
      maxDepth: 2
    });
    const context = createCodegraphInvocation({
      subcommand: 'context',
      project,
      task: 'explain it'
    });
    const affected = createCodegraphInvocation({
      subcommand: 'affected',
      project,
      files: ['src/a.ts'],
      json: true
    });

    expect(query.args.slice(1)).toEqual(['query', 'find foo', '--json', '--limit', '3']);
    expect(bareQuery.args.slice(1)).toEqual(['query', 'plain']);
    expect(files.args.slice(1)).toEqual(['files', '--json', '--max-depth', '2']);
    expect(context.args.slice(1)).toEqual(['context', 'explain it']);
    expect(affected.args.slice(1)).toEqual(['affected', 'src/a.ts', '--json']);
  });
});

describe('behavior — validation refusals', () => {
  it('when the subcommand or option is not allowed, should throw a named error', () => {
    // given: an unknown subcommand, a disallowed status flag and a context-only option
    // when: each request is built
    // then: the error names the offending subcommand or option
    expect(() => invoke({ subcommand: 'bogus', project })).toThrow(
      'Unsupported codegraph subcommand: bogus'
    );
    expect(() => invoke({ subcommand: 'status', project, force: true })).toThrow(
      'Unsupported option force for codegraph status'
    );
    expect(() => invoke({ subcommand: 'context', project, task: 'x', json: true })).toThrow(
      'Unsupported option json for codegraph context'
    );
    expect(() => invoke({ subcommand: 'query', project, search: 'x', task: 'y' })).toThrow(
      'Unsupported option task for codegraph query'
    );
  });

  it('when the project path is missing or a file, should refuse it', () => {
    // given: a nonexistent path and a regular file
    // when: an invocation is built against either
    // then: both are refused as not a directory
    const missing = join(base, 'no-such-project');
    const filePath = join(base, 'not-a-dir.txt');
    writeFileSync(filePath, 'x', 'utf8');

    expect(() => createCodegraphInvocation({ subcommand: 'status', project: missing })).toThrow(
      'Project path must exist and be a directory'
    );
    expect(() => createCodegraphInvocation({ subcommand: 'status', project: filePath })).toThrow(
      'Project path must exist and be a directory'
    );
  });

  it('when query or context positionals are missing, blank or dash-prefixed, should refuse them', () => {
    // given: query with empty, whitespace and dash search; context with dash and whitespace task
    // when: each request is built
    // then: the positional validators report their exact, or non-empty, requirement
    expect(() => createCodegraphInvocation({ subcommand: 'query', project })).toThrow(
      'search must be non-empty'
    );
    expect(() => createCodegraphInvocation({ subcommand: 'query', project, search: '' })).toThrow(
      'search must be non-empty'
    );
    expect(() =>
      createCodegraphInvocation({ subcommand: 'query', project, search: '   ' })
    ).toThrow('search must be non-empty');
    expect(() =>
      createCodegraphInvocation({ subcommand: 'query', project, search: '-bad' })
    ).toThrow('search must not start with -');
    expect(() =>
      createCodegraphInvocation({ subcommand: 'context', project, task: '-bad' })
    ).toThrow('task must not start with -');
    expect(() =>
      createCodegraphInvocation({ subcommand: 'context', project, task: '   ' })
    ).toThrow('task must be non-empty');
  });

  it('when numeric flags are not positive integers, should refuse them', () => {
    // given: zero, fractional and negative limits and maxDepth values
    // when: each request is built
    // then: the flag name is reported in the error
    for (const limit of [0, 1.5, -2]) {
      expect(() =>
        createCodegraphInvocation({ subcommand: 'query', project, search: 'x', limit })
      ).toThrow('limit must be a positive integer');
    }
    for (const maxDepth of [0, 2.5, -1]) {
      expect(() => createCodegraphInvocation({ subcommand: 'files', project, maxDepth })).toThrow(
        'maxDepth must be a positive integer'
      );
    }
  });
});

describe('behavior — affected file containment', () => {
  it('when affected receives no files or unsafe paths, should refuse them', () => {
    // given: absent and empty file lists plus dash-prefixed, escaping and root paths
    // when: each affected invocation is built
    // then: every unsafe list is refused with the documented message
    expect(() => createCodegraphInvocation({ subcommand: 'affected', project })).toThrow(
      'affected requires at least one file'
    );
    expect(() => createCodegraphInvocation({ subcommand: 'affected', project, files: [] })).toThrow(
      'affected requires at least one file'
    );
    expect(() =>
      createCodegraphInvocation({ subcommand: 'affected', project, files: ['-bad.ts'] })
    ).toThrow('Affected files must not start with -');
    expect(() =>
      createCodegraphInvocation({ subcommand: 'affected', project, files: ['../escape.ts'] })
    ).toThrow('Affected files must stay inside the project');
    expect(() =>
      createCodegraphInvocation({ subcommand: 'affected', project, files: ['.'] })
    ).toThrow('Affected files must stay inside the project');
    expect(() =>
      createCodegraphInvocation({ subcommand: 'affected', project, files: [''] })
    ).toThrow('Affected files must stay inside the project');
    if (process.platform === 'win32') {
      expect(() =>
        createCodegraphInvocation({
          subcommand: 'affected',
          project,
          files: ['Z:/outside/file.ts']
        })
      ).toThrow('Affected files must stay inside the project');
    }
  });

  it('when affected receives valid relative or absolute paths, should normalize them to POSIX relative', () => {
    // given: a nested path with an existing ancestor, a real relative file, an absent root child and an absolute path
    // when: the affected invocation is built
    // then: outputs are repository-relative with forward slashes
    mkdirSync(join(project, 'deep'), { recursive: true });
    mkdirSync(join(project, 'absolute'), { recursive: true });
    writeFileSync(join(project, 'b.ts'), 'export const b = 1;\n', 'utf8');
    const absoluteInside = resolve(realpathSync.native(project), 'absolute', 'file.ts');

    const invocation = createCodegraphInvocation({
      subcommand: 'affected',
      project,
      files: ['deep/not/created/file.ts', './b.ts', 'root-missing.ts', absoluteInside]
    });

    expect(invocation.args.slice(1)).toEqual([
      'affected',
      'deep/not/created/file.ts',
      'b.ts',
      'root-missing.ts',
      'absolute/file.ts'
    ]);
  });

  it('when a path resolves through a junction outside the project, should refuse it', () => {
    // given: a junction inside the project pointing at an outside directory that has the file
    // when: affected receives a path through the junction
    // then: the realpath containment check refuses it
    const outside = join(base, 'outside');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, 'out.ts'), 'export const out = 1;\n', 'utf8');
    const linkPath = join(project, 'escape');
    if (!linkDir(outside, linkPath)) {
      expect(linkPath).toContain('escape');
      return;
    }

    expect(() =>
      createCodegraphInvocation({ subcommand: 'affected', project, files: ['escape/out.ts'] })
    ).toThrow('Affected files must stay inside the project');
  });
});

describe('render — execution result pass-through', () => {
  it('when a custom runner is supplied, should return its result unchanged', async () => {
    // given: a valid invocation and a stub runner
    // when: the invocation is executed with the runner
    // then: the runner received the invocation and its result is returned verbatim
    const invocation = createCodegraphInvocation({ subcommand: 'status', project });
    const runner = vi.fn(async () => ({ exitCode: 2, stdout: 'out', stderr: 'err' }));

    const result = await executeCodegraphInvocation(invocation, runner);

    expect(runner).toHaveBeenCalledWith(invocation);
    expect(result).toEqual({ exitCode: 2, stdout: 'out', stderr: 'err' });
  });
});

describe('integration — default process runner', () => {
  it('when no runner is supplied, should spawn the executable and capture streams', async () => {
    // given: an invocation that runs a tiny node script instead of the codegraph binary
    // when: the default runner executes it
    // then: exit code and both streams are captured
    const invocation: CodegraphInvocation = {
      executable: process.execPath,
      args: ['-e', 'process.stdout.write("hello");process.stderr.write("err");'],
      cwd: project,
      packageName: '@colbymchenry/codegraph',
      packageVersion: '1.6.7',
      subcommand: 'status'
    };

    const result = await executeCodegraphInvocation(invocation);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('hello');
    expect(result.stderr).toBe('err');
  });
});
