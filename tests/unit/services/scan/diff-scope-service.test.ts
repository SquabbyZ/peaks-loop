// tests/unit/services/scan/diff-scope-service.test.ts
//
// Behavior coverage for glob conversion, red-line scope parsing, file
// classification, and git-backed diff-scope reporting. Integration cases use
// throwaway git repositories and non-repository temp dirs.
//
// Dimensions covered: behavior, integration, a11y (classification reasons and
// structured error shape).
// Omitted: render (no formatted output; the report is a typed data structure).

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  getDiffVsScope,
  globToRegex,
  isDiffScopeError
} from '../../../../src/services/scan/diff-scope-service.js';

declareDimensions(
  'tests/unit/services/scan/diff-scope-service.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'no rendered output; the report is a typed data structure' }]
);

const roots: string[] = [];

function git(root: string, ...args: string[]): void {
  execFileSync('git', ['-C', root, ...args], { stdio: 'pipe', windowsHide: true });
}

function makeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-diff-scope-'));
  roots.push(root);
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'config', 'user.name', 'fixture');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'config', 'core.autocrlf', 'false');
  return root;
}

function makeNonRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-diff-scope-nogit-'));
  roots.push(root);
  return root;
}

function writeFileAt(root: string, relPath: string, content = 'content\n'): void {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function commitAll(root: string, message = 'init'): void {
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', message);
}

function seedRd(
  root: string,
  body: string,
  options: { sessionId?: string; requestId?: string } = {}
): string {
  const sessionId = options.sessionId ?? 'session-1';
  const requestId = options.requestId ?? 'req-1';
  const path = join(root, '.peaks', '_runtime', sessionId, 'rd', 'requests', `${requestId}.md`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
  return path;
}

afterEach(() => {
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('behavior — globToRegex conversion', () => {
  it('when a pattern has no wildcard or dot, should match the path itself and anything beneath it', () => {
    // given: directory-style patterns with leading slash, dot-slash, and trailing slash variants
    // when: each pattern is converted to a regex
    // then: it matches the directory and descendants but not sibling prefixes
    const pattern = globToRegex('src/services/login');
    expect(pattern.test('src/services/login')).toBe(true);
    expect(pattern.test('src/services/login/handler.ts')).toBe(true);
    expect(pattern.test('src/services/loginx/handler.ts')).toBe(false);
    expect(pattern.test('other/src/services/login/handler.ts')).toBe(false);

    expect(globToRegex('/src/services/login/').test('src/services/login/handler.ts')).toBe(true);
    expect(globToRegex('./src/services/login').test('src/services/login')).toBe(true);
  });

  it('when a pattern uses double-star, should match across separators and allow zero directories', () => {
    // given: glob patterns containing double-star in the middle, end, and start
    // when: each pattern is converted to a regex
    // then: nested paths match while non-matching extensions and siblings do not
    const middle = globToRegex('src/**/login.ts');
    expect(middle.test('src/login.ts')).toBe(true);
    expect(middle.test('src/a/b/login.ts')).toBe(true);
    expect(middle.test('src/a/b/login.tsx')).toBe(false);

    const trailing = globToRegex('docs/**');
    expect(trailing.test('docs/a/b.md')).toBe(true);
    expect(trailing.test('other/a.md')).toBe(false);

    const leading = globToRegex('**/*.ts');
    expect(leading.test('root.ts')).toBe(true);
    expect(leading.test('a/b/c.ts')).toBe(true);
    expect(leading.test('a/b/c.js')).toBe(false);
  });

  it('when a pattern uses single-star or question-mark wildcards, should stay within one path segment', () => {
    // given: single-star and question-mark patterns
    // when: each pattern is converted to a regex
    // then: wildcards match one segment only and never a separator
    const star = globToRegex('src/*.ts');
    expect(star.test('src/a.ts')).toBe(true);
    expect(star.test('src/a/b.ts')).toBe(false);

    const question = globToRegex('a/?/c.ts');
    expect(question.test('a/b/c.ts')).toBe(true);
    expect(question.test('a/bc/c.ts')).toBe(false);
    expect(question.test('a//c.ts')).toBe(false);
  });

  it('when a pattern contains regex metacharacters, should escape them literally', () => {
    // given: a pattern containing dot, plus, braces, brackets, parens, pipe, caret, dollar, and backslash
    // when: the pattern is converted to a regex
    // then: it matches the literal text and not the regex interpretations
    const literal = 'a.b+c^d$e{f}g(h)i|j[k]l\\m';
    const pattern = globToRegex(literal);
    expect(pattern.test(literal)).toBe(true);
    expect(pattern.test('a.bc^d$efghijklm')).toBe(false);
  });

  it('when a pattern contains a dot without wildcards, should not add a directory-prefix suffix', () => {
    // given: a dotted literal filename pattern
    // when: the pattern is converted to a regex
    // then: only the exact filename matches, not paths beneath it
    const pattern = globToRegex('package.json');
    expect(pattern.test('package.json')).toBe(true);
    expect(pattern.test('package.json/extra')).toBe(false);
  });

  it('when a pattern is empty or only slashes, should produce a regex matching only the empty string', () => {
    // given: an empty pattern and a slashes-only pattern
    // when: each is converted to a regex
    // then: it matches only an empty path
    expect(globToRegex('').test('')).toBe(true);
    expect(globToRegex('').test('a')).toBe(false);
    expect(globToRegex('///').test('')).toBe(true);
  });
});

describe('behavior — red-line scope parsing and report shape', () => {
  it('when an rd artifact is absent, should return a structured rd-not-found error', async () => {
    // given: a project root with no .peaks runtime artifact
    // when: the diff scope is requested
    // then: the result is the rd-not-found error shape recognised by isDiffScopeError
    const root = makeNonRepo();
    const result = await getDiffVsScope({ projectRoot: root, requestId: 'req-1' });

    expect(result).toEqual({ kind: 'rd-not-found' });
    expect(isDiffScopeError(result)).toBe(true);
  });

  it('when an rd artifact declares a scope section, should parse bullets, subheaders, and placeholders', async () => {
    // given: an rd artifact with mixed bullets, placeholders, prose, and inline out-of-scope notes
    // when: the diff scope is requested from a non-git root
    // then: only path-like patterns are kept in the right lists and the next H2 ends the section
    const root = makeNonRepo();
    const rdPath = seedRd(
      root,
      [
        '# RD artifact',
        '- state: complete',
        '## Red-line scope',
        '- `src/default-inline.ts`',
        '* src/star-bullet.ts',
        '+ src/plus-bullet.ts',
        '1. src/numbered-bullet.ts',
        '- <placeholder>',
        '- ...',
        '- in-scope files',
        '- a prose bullet without a path token',
        '- `src/backtick-out.ts` is out-of-scope',
        '### Out-of-scope:',
        '- `src/forbidden.ts`',
        '- forbidden prose line',
        '### In-scope:',
        '- `src/after-out.ts`',
        'scope:',
        '- `src/scope-alias.ts`',
        '## Next section',
        '- `src/ignored-after-h2.ts`'
      ].join('\n')
    );

    const result = await getDiffVsScope({ projectRoot: root, requestId: 'req-1' });

    expect(isDiffScopeError(result)).toBe(false);
    if (isDiffScopeError(result)) throw new Error('expected report');
    expect(result.rdArtifactPath).toBe(rdPath);
    expect(result.gitAvailable).toBe(false);
    expect(result.patternsDeclared).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.changedFiles).toEqual([]);
    expect(result.inScopePatterns.map((entry) => entry.raw)).toEqual([
      'src/default-inline.ts',
      'src/star-bullet.ts',
      'src/plus-bullet.ts',
      'src/numbered-bullet.ts',
      'src/after-out.ts',
      'src/scope-alias.ts'
    ]);
    expect(result.outOfScopePatterns.map((entry) => entry.raw)).toEqual([
      'src/backtick-out.ts',
      'src/forbidden.ts'
    ]);
    expect(result.inScopePatterns[0]).toMatchObject({ line: 4 });
    expect(result.inScopePatterns[0]?.regex.test('src/default-inline.ts')).toBe(true);
    expect(result.outOfScopePatterns[1]?.regex.test('src/forbidden.ts')).toBe(true);
    expect(result.outOfScopePatterns[1]?.regex.test('src/forbidden.tsx')).toBe(false);
  });

  it('when subheaders use alias labels and CRLF line endings, should recognise each mode', async () => {
    // given: an rd artifact with CRLF endings, padded header, and every subheader alias
    // when: the diff scope is requested from a non-git root
    // then: in-scope and out-of-scope aliases route patterns to the correct list
    const root = makeNonRepo();
    seedRd(
      root,
      [
        '# RD',
        '## Red-line scope   ',
        '### allowed:',
        '- `src/allowed.ts`',
        '### forbidden:',
        '- `src/f.txt`',
        '### not in scope:',
        '- `src/n.ts`',
        '### excluded:',
        '- `src/e.ts`',
        '### do not touch:',
        '- `src/d.ts`',
        '### out of scope:',
        '- `src/o.ts`',
        '### in scope:',
        '- `src/i.ts`'
      ].join('\r\n')
    );

    const result = await getDiffVsScope({ projectRoot: root, requestId: 'req-1' });

    if (isDiffScopeError(result)) throw new Error('expected report');
    expect(result.inScopePatterns.map((entry) => entry.raw)).toEqual([
      'src/allowed.ts',
      'src/i.ts'
    ]);
    expect(result.outOfScopePatterns.map((entry) => entry.raw)).toEqual([
      'src/f.txt',
      'src/n.ts',
      'src/e.ts',
      'src/d.ts',
      'src/o.ts'
    ]);
    expect(result.patternsDeclared).toBe(true);
  });
});

describe('integration — git-backed diff scope report', () => {
  it('when changed files match declared scope or auto-allowed paths, should report ok with no violations', async () => {
    // given: a repo with an rd scope, tracked modifications, and untracked files in every bucket
    // when: the diff scope is requested without an explicit session id
    // then: in-scope and auto-allowed files pass and the report is ok
    const root = makeRepo();
    const rdPath = seedRd(
      root,
      [
        '# RD',
        '## Red-line scope',
        '### In-scope:',
        '- src/',
        '- docs/guide.md',
        '### Out-of-scope:',
        '- docs/secret.md'
      ].join('\n')
    );
    writeFileAt(root, 'src/app.ts', 'v1\n');
    writeFileAt(root, 'docs/guide.md', 'v1\n');
    writeFileAt(root, 'docs/secret.md', 'v1\n');
    writeFileAt(root, '.peaks/notes.md', 'n1\n');
    writeFileAt(root, '.peaks-artifacts/out.md', 'o1\n');
    commitAll(root);
    writeFileAt(root, 'src/app.ts', 'v2\n');
    writeFileAt(root, 'docs/guide.md', 'v2\n');
    writeFileAt(root, '.peaks/notes.md', 'n2\n');
    writeFileAt(root, '.peaks-artifacts/out.md', 'o2\n');
    writeFileAt(root, 'src/extra.ts', 'new\n');
    writeFileAt(root, 'tests/unit/x.test.ts', 'test\n');
    writeFileAt(root, 'tests/helpers/data.json', '{}\n');
    writeFileAt(root, 'root.spec.ts', 'spec\n');

    const result = await getDiffVsScope({ projectRoot: root, requestId: 'req-1' });

    expect(isDiffScopeError(result)).toBe(false);
    if (isDiffScopeError(result)) throw new Error('expected report');
    expect(result.rdArtifactPath).toBe(rdPath);
    expect(result.gitAvailable).toBe(true);
    expect(result.patternsDeclared).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
    expect(result.unclassified).toEqual([]);
    expect(result.changedFiles).toHaveLength(8);

    const byPath = new Map(result.changedFiles.map((file) => [file.path, file]));
    expect(byPath.get('src/app.ts')).toEqual({
      path: 'src/app.ts',
      classification: 'in-scope',
      matchedPattern: 'src/',
      reason: 'Matches in-scope pattern "src/"'
    });
    expect(byPath.get('docs/guide.md')).toEqual({
      path: 'docs/guide.md',
      classification: 'in-scope',
      matchedPattern: 'docs/guide.md',
      reason: 'Matches in-scope pattern "docs/guide.md"'
    });
    for (const path of [
      'tests/unit/x.test.ts',
      'tests/helpers/data.json',
      'root.spec.ts',
      '.peaks/notes.md',
      '.peaks-artifacts/out.md'
    ]) {
      const entry = byPath.get(path);
      expect(entry?.classification).toBe('auto-allowed');
      expect(entry).not.toHaveProperty('matchedPattern');
      expect(entry?.reason).toBe('Auto-allowed (test, mock, or Peaks artifact path)');
    }
    expect(byPath.get('src/extra.ts')?.classification).toBe('in-scope');
  });

  it('when a file matches both scope lists, out-of-scope should win and unclassified files should be listed', async () => {
    // given: a repo whose scope has src/** in-scope and specific files out-of-scope, plus an unrelated untracked file
    // when: the diff scope is requested
    // then: the explicit out-of-scope patterns win over in-scope and the unrelated file is unclassified
    const root = makeRepo();
    seedRd(
      root,
      [
        '# RD',
        '## Red-line scope',
        '### In-scope:',
        '- `src/**`',
        '### Out-of-scope:',
        '- `src/blocked.ts`',
        '- `docs/secret.md`'
      ].join('\n')
    );
    writeFileAt(root, 'src/app.ts', 'v1\n');
    writeFileAt(root, 'src/blocked.ts', 'v1\n');
    writeFileAt(root, 'docs/secret.md', 'v1\n');
    commitAll(root);
    writeFileAt(root, 'src/app.ts', 'v2\n');
    writeFileAt(root, 'src/blocked.ts', 'v2\n');
    writeFileAt(root, 'docs/secret.md', 'v2\n');
    writeFileAt(root, 'misc/notes.txt', 'untracked\n');

    const result = await getDiffVsScope({ projectRoot: root, requestId: 'req-1' });

    if (isDiffScopeError(result)) throw new Error('expected report');
    expect(result.ok).toBe(false);
    expect(result.gitAvailable).toBe(true);
    expect(result.patternsDeclared).toBe(true);
    expect(result.violations).toHaveLength(2);
    expect(result.unclassified).toEqual([
      {
        path: 'misc/notes.txt',
        classification: 'unclassified',
        reason: 'Does not match any declared scope pattern'
      }
    ]);

    const violationByPath = new Map(result.violations.map((entry) => [entry.path, entry]));
    expect(violationByPath.get('src/blocked.ts')).toEqual({
      path: 'src/blocked.ts',
      classification: 'out-of-scope-violation',
      matchedPattern: 'src/blocked.ts',
      reason: 'Matches explicit out-of-scope pattern "src/blocked.ts"'
    });
    expect(violationByPath.get('docs/secret.md')).toEqual({
      path: 'docs/secret.md',
      classification: 'out-of-scope-violation',
      matchedPattern: 'docs/secret.md',
      reason: 'Matches explicit out-of-scope pattern "docs/secret.md"'
    });

    const byPath = new Map(result.changedFiles.map((file) => [file.path, file]));
    expect(byPath.get('src/app.ts')?.classification).toBe('in-scope');
    expect(byPath.get('src/app.ts')?.matchedPattern).toBe('src/**');
  });

  it('when no scope patterns are declared, should report not ok even when git is available', async () => {
    // given: a repo with an rd artifact lacking a Red-line scope section and an explicit session id
    // when: the diff scope is requested with baseRef HEAD
    // then: the report shows git available but patterns missing, so ok is false
    const root = makeRepo();
    const rdPath = seedRd(root, '# RD\n- state: complete\n', {
      sessionId: 'sess-explicit',
      requestId: 'req-1'
    });
    commitAll(root);
    writeFileAt(root, 'README.md', 'untracked\n');

    const result = await getDiffVsScope({
      projectRoot: root,
      requestId: 'req-1',
      sessionId: 'sess-explicit',
      baseRef: 'HEAD'
    });

    if (isDiffScopeError(result)) throw new Error('expected report');
    expect(result.rdArtifactPath).toBe(rdPath);
    expect(result.gitAvailable).toBe(true);
    expect(result.patternsDeclared).toBe(false);
    expect(result.inScopePatterns).toEqual([]);
    expect(result.outOfScopePatterns).toEqual([]);
    expect(result.ok).toBe(false);
    expect(result.unclassified.map((entry) => entry.path)).toEqual(['README.md']);
  });

  it('when the base ref cannot be resolved by git, should report git unavailable and ok false', async () => {
    // given: a repo with a declared scope and a non-existent base ref
    // when: the diff scope is requested against that ref
    // then: git is reported unavailable and no changed files are fabricated
    const root = makeRepo();
    seedRd(root, '## Red-line scope\n- `src/a.ts`\n');
    commitAll(root);

    const result = await getDiffVsScope({
      projectRoot: root,
      requestId: 'req-1',
      baseRef: 'refs/heads/does-not-exist'
    });

    if (isDiffScopeError(result)) throw new Error('expected report');
    expect(result.gitAvailable).toBe(false);
    expect(result.patternsDeclared).toBe(true);
    expect(result.changedFiles).toEqual([]);
    expect(result.violations).toEqual([]);
    expect(result.unclassified).toEqual([]);
    expect(result.ok).toBe(false);
  });
});
