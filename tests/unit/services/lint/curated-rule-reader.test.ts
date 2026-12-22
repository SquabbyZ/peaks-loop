// tests/unit/services/lint/curated-rule-reader.test.ts
//
// Branch coverage for the curated ECC rule reader: frontmatter parsing
// (list, inline, missing close, CRLF), root resolution successes and
// failures, missing/unlistable directories, unreadable rule files, pattern
// matching and the rule-per-file projection.
//
// Dimensions covered: behavior, integration, a11y.
// Dimensions omitted:
//   - render: the reader returns structured rules and reason strings, not output

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const mocks = vi.hoisted(() => ({
  resolveEccPackageRoot: vi.fn(),
  readdirSync: vi.fn(),
  readFileSync: vi.fn()
}));

vi.mock('peaks-loop-mut', () => ({ resolveEccPackageRoot: mocks.resolveEccPackageRoot }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, readdirSync: mocks.readdirSync, readFileSync: mocks.readFileSync };
});

import {
  readCuratedRules,
  resolveCuratedRulesRoot,
  splitFrontmatter,
  type CuratedRoot
} from '../../../../src/services/lint/curated-rule-reader.js';

declareDimensions(
  'tests/unit/services/lint/curated-rule-reader.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the reader returns structured rule data and reason strings' }]
);

let actualFs: typeof import('node:fs');
const roots: string[] = [];

beforeAll(async () => {
  actualFs = await vi.importActual<typeof import('node:fs')>('node:fs');
});

beforeEach(() => {
  mocks.resolveEccPackageRoot.mockReset();
  mocks.readdirSync.mockReset().mockImplementation((...args: unknown[]) => {
    return (actualFs.readdirSync as (...inner: unknown[]) => unknown)(...args);
  });
  mocks.readFileSync.mockReset().mockImplementation((...args: unknown[]) => {
    const read = actualFs.readFileSync as (...inner: unknown[]) => unknown;
    return read(...args);
  });
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // Windows open-handle race; temp dirs are reapable either way.
    }
  }
});

function makeRoot(prefix = 'peaks-curated-'): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeFile(root: string, rel: string, content: string): string {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

describe('(behavior) splitFrontmatter', () => {
  it('when text has no frontmatter, should return empty globs and the original body', () => {
    // given: plain markdown and the empty string
    // when: when text has no frontmatter
    // then: the result should return empty globs and the original body
    expect(splitFrontmatter('# Title\n\nBody')).toEqual({
      globs: [],
      body: '# Title\n\nBody'
    });
    expect(splitFrontmatter('')).toEqual({ globs: [], body: '' });
  });

  it('when frontmatter opens but never closes, should return it as body with no globs', () => {
    // given: a leading delimiter with no closing delimiter
    // when: when frontmatter opens but never closes
    // then: the result should return it as body with no globs
    const text = "---\npaths:\n  - '**/*.ts'\n# Body";

    expect(splitFrontmatter(text)).toEqual({ globs: [], body: text });
  });

  it('when a paths list is quoted, should unquote patterns and trim the body', () => {
    // given: frontmatter with double and single quoted list items plus metadata lines
    // when: when a paths list is quoted
    // then: the result should unquote patterns and trim the body
    const text = [
      '---',
      'paths:',
      '  - "**/*.ts"',
      "  - '**/*.tsx'",
      'title: rule set',
      '---',
      '',
      '# Rule',
      '',
      '- item',
      ''
    ].join('\n');

    expect(splitFrontmatter(text)).toEqual({
      globs: ['**/*.ts', '**/*.tsx'],
      body: '# Rule\n\n- item'
    });
  });

  it('when frontmatter has inline paths and stray list items, should keep only paths globs', () => {
    // given: a list item before paths, an inline array with an empty entry and a reset block
    // when: when frontmatter has inline paths and stray list items
    // then: the result should keep only paths globs
    const beforePaths = splitFrontmatter(
      ['---', 'title: x', '  - "ignored.md"', 'paths:', '  - "**/*.rs"', '---', 'body'].join('\n')
    );
    const inline = splitFrontmatter(
      ['---', "paths: ['**/*.js', '', \"**/*.mjs\"]", '---', 'body'].join('\n')
    );
    const reset = splitFrontmatter(
      ['---', 'paths:', '  - "*.ts"', 'other: y', '  - "*.js"', '---', 'body'].join('\n')
    );

    expect(beforePaths.globs).toEqual(['**/*.rs']);
    expect(inline.globs).toEqual(['**/*.js', '**/*.mjs']);
    expect(reset.globs).toEqual(['*.ts']);
  });

  it('when a rule file uses CRLF line endings, should parse frontmatter and body', () => {
    // given: a frontmatter block with CRLF newlines
    // when: when a rule file uses CRLF line endings
    // then: the result should parse frontmatter and body
    const text = '---\r\npaths:\r\n  - "**/*.ts"\r\n---\r\nbody\r\n';

    expect(splitFrontmatter(text)).toEqual({ globs: ['**/*.ts'], body: 'body' });
  });
});

describe('(behavior) resolveCuratedRulesRoot', () => {
  it('when the ECC package resolves, should join the rules subdirectory', () => {
    // given: a package root returned by the ECC resolver
    // when: when the ECC package resolves
    // then: the result should join the rules subdirectory
    mocks.resolveEccPackageRoot.mockReturnValue('/pkg/ecc');

    expect(resolveCuratedRulesRoot()).toEqual({
      ok: true,
      path: join('/pkg/ecc', 'rules')
    });
  });

  it('when the resolver throws an Error, should return its message as the reason', () => {
    // given: a resolver failure with an Error instance
    // when: when the resolver throws an Error
    // then: the result should return its message as the reason
    mocks.resolveEccPackageRoot.mockImplementation(() => {
      throw new Error('cannot find ecc-universal');
    });

    const root = resolveCuratedRulesRoot();

    expect(root).toEqual({
      ok: false,
      reason: 'the curated rule sets are not available: cannot find ecc-universal'
    });
  });

  it('when the resolver throws a non-Error value, should stringify it in the reason', () => {
    // given: a resolver failure that throws a plain string
    // when: when the resolver throws a non-Error value
    // then: the result should stringify it in the reason
    mocks.resolveEccPackageRoot.mockImplementation(() => {
      throw 'raw resolver failure';
    });

    const root = resolveCuratedRulesRoot();

    expect(root).toEqual({
      ok: false,
      reason: 'the curated rule sets are not available: raw resolver failure'
    });
  });
});

describe('(integration) readCuratedRules', () => {
  it('when the root is unavailable or missing on disk, should return the reason with no rules', () => {
    // given: an unavailable root and a root path that does not exist
    // when: when the root is unavailable or missing on disk
    // then: the result should return the reason with no rules
    const root = makeRoot();
    const missing = join(root, 'missing-rules');
    const unavailable: CuratedRoot = {
      ok: false,
      reason: 'the curated rule sets are not available: x'
    };

    expect(readCuratedRules(['src/a.ts'], unavailable)).toEqual({
      rules: [],
      reasons: ['the curated rule sets are not available: x']
    });
    expect(readCuratedRules(['src/a.ts'], { ok: true, path: missing })).toEqual({
      rules: [],
      reasons: [`the curated rule directory is missing: ${missing}`]
    });
  });

  it('when the curated path is a file, should report that the directory could not be listed', () => {
    // given: a regular file where the curated rules directory is expected
    // when: when the curated path is a file
    // then: the result should report that the directory could not be listed
    const root = makeRoot();
    const rulesPath = writeFile(root, 'rules', 'not a directory');

    const result = readCuratedRules(['src/a.ts'], { ok: true, path: rulesPath });

    expect(result.rules).toEqual([]);
    expect(result.reasons[0]).toContain('the curated rule directory could not be listed:');
  });

  it('when directories hold matching and non-matching rules, should emit one rule per matched file', () => {
    // given: common, javascript and typescript rule files plus ignored entries
    // when: when directories hold matching and non-matching rules
    // then: the result should emit one rule per matched file
    const rules = join(makeRoot(), 'rules');
    writeFile(rules, 'common/style.md', '# Common\n\nUse clear names.\n');
    writeFile(rules, 'common/notes.txt', 'not markdown');
    writeFile(
      rules,
      'javascript/js.md',
      ['---', 'paths: ["**/*.js", ""]', '---', 'Prefer const.'].join('\n')
    );
    writeFile(
      rules,
      'typescript/ts.md',
      ['---', 'paths:', '  - "**/*.ts"', '  - "**/*.mts"', '---', 'Type it.'].join('\n')
    );
    writeFile(
      rules,
      'typescript/tsx.md',
      ['---', 'paths: ["**/*.tsx"]', '---', 'JSX rule.'].join('\n')
    );
    writeFile(rules, 'empty/notes.txt', 'no rules here');
    writeFile(rules, 'loose.txt', 'root file');

    const result = readCuratedRules(['src/a.ts', 'src/a.js', 'README.md'], {
      ok: true,
      path: rules
    });

    expect(result.reasons).toEqual([]);
    expect(result.rules).toEqual([
      {
        layer: 'curated',
        source: 'ecc:common',
        pattern: '*',
        rule: '# Common\n\nUse clear names.\n'
      },
      {
        layer: 'curated',
        source: 'ecc:javascript',
        pattern: '**/*.js',
        rule: 'Prefer const.'
      },
      {
        layer: 'curated',
        source: 'ecc:typescript',
        pattern: '**/*.ts, **/*.mts',
        rule: 'Type it.'
      }
    ]);
  });

  it('when a language directory throws while listing, should report both error kinds and keep others', () => {
    // given: two unlistable language directories and one readable language
    // when: when a language directory throws while listing
    // then: the result should report both error kinds and keep others
    const root = makeRoot();
    const rules = join(root, 'rules');
    const errorDir = join(rules, 'broken');
    const rawDir = join(rules, 'brokenRaw');
    writeFile(rules, 'usable/style.md', 'Usable rule');
    mkdirSync(errorDir, { recursive: true });
    mkdirSync(rawDir, { recursive: true });
    mocks.readdirSync.mockImplementation((...args: unknown[]) => {
      const target = String(args[0]);
      if (target === errorDir) throw new Error('cannot open broken');
      if (target === rawDir) throw 'raw listing failure';
      return (actualFs.readdirSync as (...inner: unknown[]) => unknown)(...args);
    });

    const result = readCuratedRules(['src/a.ts'], { ok: true, path: rules });

    expect(result.rules).toHaveLength(1);
    expect(result.reasons).toContain('broken: cannot open broken');
    expect(result.reasons).toContain('brokenRaw: raw listing failure');
  });

  it('when listing the curated root throws a raw value, should stringify it in the reason', () => {
    // given: a root directory whose readdir throws a string
    // when: when listing the curated root throws a raw value
    // then: the result should stringify it in the reason
    const root = makeRoot();
    const rules = join(root, 'rules');
    mkdirSync(rules, { recursive: true });
    mocks.readdirSync.mockImplementation((...args: unknown[]) => {
      if (String(args[0]) === rules) throw 'raw root failure';
      return (actualFs.readdirSync as (...inner: unknown[]) => unknown)(...args);
    });

    const result = readCuratedRules(['src/a.ts'], { ok: true, path: rules });

    expect(result.rules).toEqual([]);
    expect(result.reasons).toEqual([
      'the curated rule directory could not be listed: raw root failure'
    ]);
  });

  it('when rule files throw on read, should report both error kinds and keep readable rules', () => {
    // given: good, Error-throwing and string-throwing markdown rule files
    // when: when rule files throw on read
    // then: the result should report both error kinds and keep readable rules
    const root = makeRoot();
    const rules = join(root, 'rules');
    const good = writeFile(rules, 'lang/good.md', 'Good rule');
    const bad = writeFile(rules, 'lang/bad.md', 'Bad rule');
    const badRaw = writeFile(rules, 'lang/badRaw.md', 'Raw rule');
    mocks.readFileSync.mockImplementation((...args: unknown[]) => {
      const target = String(args[0]);
      if (target === bad) throw new Error('read denied');
      if (target === badRaw) throw 'raw read failure';
      return (actualFs.readFileSync as (...inner: unknown[]) => unknown)(...args);
    });

    const result = readCuratedRules(['src/a.ts'], { ok: true, path: rules });

    expect(result.rules).toEqual([
      {
        layer: 'curated',
        source: 'ecc:lang',
        pattern: '*',
        rule: 'Good rule'
      }
    ]);
    expect(result.reasons).toContain('lang/bad.md: read denied');
    expect(result.reasons).toContain('lang/badRaw.md: raw read failure');
    expect(good).toBeTruthy();
  });
});

describe('(a11y) diagnostic reasons', () => {
  it('when a layer cannot produce rules, should keep the reason readable and non-empty', () => {
    // given: a root whose reason explains the missing package
    // when: when a layer cannot produce rules
    // then: the result should keep the reason readable and non-empty
    const reason = 'the curated rule sets are not available: package missing';

    const result = readCuratedRules(['src/a.ts'], { ok: false, reason });

    expect(result.reasons).toEqual([reason]);
    expect(result.reasons[0]?.length).toBeGreaterThan(0);
  });
});
