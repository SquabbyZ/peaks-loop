// tests/unit/services/openspec/coverage-evidence-reader.test.ts
//
// Coverage summary discovery and istanbul `coverage-summary.json` parsing:
// explicit-path precedence, default discovery order, structural malformed-input
// rejection, per-metric validation, path normalization and the mtime captured
// on the parsed summary.
//
// Dimensions: behavior, integration (real temp files and stat calls), render
// (parsed map shape and error text), a11y (structured error codes/messages).

import { mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  parseCapabilityMapping,
  readC8Summary,
  resolveCapabilityFiles,
  resolveCoverageSummaryPath,
  validateCapabilityCoverage
} from '../../../../src/services/openspec/coverage-evidence-reader.js';
import { normalizePath } from '../../../../src/shared/path-utils.js';

declareDimensions('tests/unit/services/openspec/coverage-evidence-reader.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-coverage-reader-'));
  roots.push(root);
  return root;
}

function writeText(root: string, relativePath: string, content: string): string {
  const full = join(root, relativePath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
  return full;
}

function metric(pct: number, covered = pct, total = 100): Record<string, number> {
  return { pct, covered, total };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('(behavior) resolveCoverageSummaryPath discovery order', () => {
  it('when an explicit path exists, should return its resolved absolute path', async () => {
    // given: a readable explicit summary file
    // when: the resolver is given that explicit path
    // then: it returns ok with the resolved absolute path
    const root = makeRoot();
    const explicit = writeText(root, 'custom/summary.json', '{}');
    const result = await resolveCoverageSummaryPath({
      projectRoot: root,
      explicitPath: explicit
    });
    expect(result).toEqual({ ok: true, value: resolve(explicit) });
  });

  it('when an explicit path is readable, should win even if default locations exist', async () => {
    // given: both default candidates and a separate explicit file
    // when: the resolver is given the explicit path
    // then: the explicit path is returned rather than a default location
    const root = makeRoot();
    writeText(root, 'coverage/coverage-summary.json', '{}');
    const explicit = writeText(root, 'other.json', '{}');
    const result = await resolveCoverageSummaryPath({
      projectRoot: root,
      explicitPath: explicit
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe(resolve(explicit));
  });

  it('when an explicit path is missing, should report not-readable with the resolved path', async () => {
    // given: a path that does not exist
    // when: the resolver is given it explicitly
    // then: it returns a typed not-readable error naming the path
    const root = makeRoot();
    const missing = join(root, 'missing', 'summary.json');
    const result = await resolveCoverageSummaryPath({
      projectRoot: root,
      explicitPath: missing
    });
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'not-readable',
        path: resolve(missing),
        message: `Cannot read coverage summary at ${resolve(missing)}`
      }
    });
  });

  it('when both default locations exist, should prefer coverage/ over openspec/', async () => {
    // given: both default discovery files on disk
    // when: no explicit path is supplied
    // then: the coverage/ file is selected first
    const root = makeRoot();
    writeText(root, 'coverage/coverage-summary.json', '{}');
    writeText(root, 'openspec/coverage-summary.json', '{}');
    const result = await resolveCoverageSummaryPath({ projectRoot: root });
    expect(result).toEqual({
      ok: true,
      value: `${normalizePath(root)}/coverage/coverage-summary.json`
    });
  });

  it('when only the openspec override exists, should fall back to it', async () => {
    // given: only the openspec/ discovery file on disk
    // when: no explicit path is supplied
    // then: the openspec/ file is returned
    const root = makeRoot();
    writeText(root, 'openspec/coverage-summary.json', '{}');
    const result = await resolveCoverageSummaryPath({ projectRoot: root });
    expect(result).toEqual({
      ok: true,
      value: `${normalizePath(root)}/openspec/coverage-summary.json`
    });
  });

  it('when no summary exists anywhere, should report missing with every tried path', async () => {
    // given: an empty project root
    // when: the resolver runs default discovery
    // then: it reports missing with both candidate paths in order
    const root = makeRoot();
    const result = await resolveCoverageSummaryPath({ projectRoot: root });
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'missing',
        triedPaths: [
          `${normalizePath(root)}/coverage/coverage-summary.json`,
          `${normalizePath(root)}/openspec/coverage-summary.json`
        ]
      }
    });
  });

  it('when the project root has a trailing separator, should normalize it before probing', async () => {
    // given: a project root passed with a trailing slash
    // when: default discovery finds the coverage file
    // then: the path is built without a doubled separator
    const root = makeRoot();
    writeText(root, 'coverage/coverage-summary.json', '{}');
    const result = await resolveCoverageSummaryPath({ projectRoot: `${root}/` });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toBe(`${normalizePath(root)}/coverage/coverage-summary.json`);
      expect(result.value).not.toContain('//');
    }
  });
});

describe('(behavior) readC8Summary structural and metric validation', () => {
  it('when the file is not valid JSON, should reject with a parse error', async () => {
    // given: a summary file containing malformed JSON
    // when: readC8Summary reads it
    // then: it rejects instead of returning a partial summary
    const root = makeRoot();
    const file = writeText(root, 'summary.json', '{ not json');
    await expect(readC8Summary(file)).rejects.toThrow();
  });

  it('when the JSON root is not an object, should reject with a descriptive error', async () => {
    // given: summary files whose JSON root is null, an array, a string or a number
    // when: each file is read
    // then: each rejects with the not-a-JSON-object message naming the path
    const root = makeRoot();
    for (const [index, content] of ['null', '[]', '"text"', '42'].entries()) {
      const file = writeText(root, `bad-${String(index)}.json`, content);
      await expect(readC8Summary(file)).rejects.toThrow(
        `coverage summary at ${file} is not a JSON object`
      );
    }
  });

  it('when the summary file is missing, should reject with the filesystem error', async () => {
    // given: a path that does not exist
    // when: readC8Summary tries to read it
    // then: it rejects with an ENOENT error
    const root = makeRoot();
    await expect(readC8Summary(join(root, 'absent.json'))).rejects.toThrow(/ENOENT/);
  });

  it('when entries or metric blocks are malformed, should skip them and keep valid entries', async () => {
    // given: a summary mixing skip-worthy entries with one valid entry
    // when: readC8Summary parses it
    // then: only the valid entry appears in the files map
    const root = makeRoot();
    const summary = {
      total: {
        lines: metric(50),
        statements: metric(50),
        functions: metric(50),
        branches: metric(50)
      },
      'src/good.ts': {
        lines: metric(12.5, 5, 40),
        statements: metric(50, 2, 4),
        functions: metric(100),
        branches: metric(0, 0, 0)
      },
      'skip/null-entry': null,
      'skip/string-entry': 'nope',
      'skip/array-entry': [],
      'skip/lines-null': {
        lines: null,
        statements: metric(1),
        functions: metric(1),
        branches: metric(1)
      },
      'skip/lines-array': {
        lines: [],
        statements: metric(1),
        functions: metric(1),
        branches: metric(1)
      },
      'skip/lines-string': {
        lines: 'x',
        statements: metric(1),
        functions: metric(1),
        branches: metric(1)
      },
      'skip/pct-not-number': {
        lines: { pct: '1', covered: 1, total: 1 },
        statements: metric(1),
        functions: metric(1),
        branches: metric(1)
      },
      'skip/covered-not-number': {
        lines: metric(1),
        statements: { pct: 1, covered: '1', total: 1 },
        functions: metric(1),
        branches: metric(1)
      },
      'skip/total-not-number': {
        lines: metric(1),
        statements: metric(1),
        functions: metric(1),
        branches: { pct: 1, covered: 1, total: '1' }
      },
      'skip/statements-null': {
        lines: metric(1),
        statements: null,
        functions: metric(1),
        branches: metric(1)
      },
      'skip/functions-null': {
        lines: metric(1),
        statements: metric(1),
        functions: null,
        branches: metric(1)
      },
      'skip/branches-null': {
        lines: metric(1),
        statements: metric(1),
        functions: metric(1),
        branches: null
      }
    };
    const file = writeText(root, 'summary.json', JSON.stringify(summary));
    const parsed = await readC8Summary(file);
    expect([...parsed.files.keys()]).toEqual(['src/good.ts']);
    const entry = parsed.files.get('src/good.ts');
    expect(entry?.lines).toEqual(metric(12.5, 5, 40));
    expect(entry?.branches).toEqual(metric(0, 0, 0));
    expect(entry?.functions).toEqual(metric(100));
  });
});

describe('(render) readC8Summary output shape', () => {
  it('when keys use windows separators or redundant segments, should normalize every path', async () => {
    // given: a summary whose file keys use backslashes and dot/empty segments
    // when: readC8Summary parses it
    // then: keys and paths are normalized to canonical POSIX relative paths
    const root = makeRoot();
    const summary = {
      'src\\services\\alpha.ts': {
        lines: metric(80, 8, 10),
        statements: metric(90, 9, 10),
        functions: metric(70, 7, 10),
        branches: metric(60, 6, 10)
      },
      './src//nested/../beta.ts': {
        lines: metric(100),
        statements: metric(100),
        functions: metric(100),
        branches: metric(100)
      }
    };
    const file = writeText(root, 'summary.json', JSON.stringify(summary));
    const parsed = await readC8Summary(file);
    expect([...parsed.files.keys()].sort()).toEqual(['src/beta.ts', 'src/services/alpha.ts']);
    const alpha = parsed.files.get('src/services/alpha.ts');
    expect(alpha).toEqual({
      path: 'src/services/alpha.ts',
      relativePath: 'src/services/alpha.ts',
      statements: metric(90, 9, 10),
      branches: metric(60, 6, 10),
      functions: metric(70, 7, 10),
      lines: metric(80, 8, 10)
    });
    expect(parsed.path).toBe(file);
    expect(parsed.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('when the summary carries a total entry, should exclude it from the files map', async () => {
    // given: a summary with only a total entry
    // when: readC8Summary parses it
    // then: the files map is empty
    const root = makeRoot();
    const summary = {
      total: {
        lines: metric(100),
        statements: metric(100),
        functions: metric(100),
        branches: metric(100)
      }
    };
    const file = writeText(root, 'summary.json', JSON.stringify(summary));
    const parsed = await readC8Summary(file);
    expect(parsed.files.size).toBe(0);
  });

  it('when the reader module is imported, should re-export the capability helpers', async () => {
    // given: the reader module public re-exports
    // when: each helper is inspected and one is called
    // then: all are functions and the mapping parser reports a missing file
    const root = makeRoot();
    expect(typeof parseCapabilityMapping).toBe('function');
    expect(typeof resolveCapabilityFiles).toBe('function');
    expect(typeof validateCapabilityCoverage).toBe('function');
    expect(await parseCapabilityMapping(join(root, 'missing.md'))).toEqual({
      rows: [],
      present: false
    });
  });
});

describe('(integration) filesystem boundary', () => {
  it('when the summary file has a known mtime, should report it as capturedAt', async () => {
    // given: a summary file whose filesystem mtime is pinned
    // when: readC8Summary parses it
    // then: capturedAt is the ISO form of that mtime
    const root = makeRoot();
    const file = writeText(root, 'summary.json', '{}');
    const pinned = new Date('2026-12-01T10:20:30.000Z');
    utimesSync(file, pinned, pinned);
    const parsed = await readC8Summary(file);
    expect(parsed.capturedAt).toBe(statSync(file).mtime.toISOString());
    expect(parsed.capturedAt).toBe(pinned.toISOString());
  });

  it('when discovery finds a summary on disk, should return a path the reader can parse', async () => {
    // given: a valid summary at the openspec discovery location
    // when: the path is resolved and then read
    // then: both steps agree on the same file
    const root = makeRoot();
    const file = writeText(
      root,
      'openspec/coverage-summary.json',
      JSON.stringify({
        'src/one.ts': {
          lines: metric(100),
          statements: metric(100),
          functions: metric(100),
          branches: metric(100)
        }
      })
    );
    const resolved = await resolveCoverageSummaryPath({ projectRoot: root });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    const summary = await readC8Summary(resolved.value);
    expect(summary.path).toBe(resolved.value);
    expect(summary.files.has('src/one.ts')).toBe(true);
    expect(normalizePath(file)).toBe(resolved.value);
  });
});

describe('(a11y) structured errors and human-readable messages', () => {
  it('when discovery fails, should expose a typed code and a readable message', async () => {
    // given: a missing explicit path and a root with no defaults
    // when: both resolver branches fail
    // then: the error codes distinguish the causes and the message names the path
    const root = makeRoot();
    const explicitMissing = join(root, 'gone.json');
    const explicit = await resolveCoverageSummaryPath({
      projectRoot: root,
      explicitPath: explicitMissing
    });
    expect(explicit.ok).toBe(false);
    if (!explicit.ok) {
      expect(explicit.error.code).toBe('not-readable');
      if (explicit.error.code === 'not-readable') {
        expect(explicit.error.message).toContain(resolve(explicitMissing));
        expect(explicit.error.message).toContain('Cannot read coverage summary');
      }
    }
    const defaults = await resolveCoverageSummaryPath({ projectRoot: root });
    expect(defaults.ok).toBe(false);
    if (!defaults.ok) expect(defaults.error.code).toBe('missing');
  });

  it('when parsing a non-object summary, should name the offending path in the thrown error', async () => {
    // given: an array-rooted summary file
    // when: readC8Summary parses it
    // then: the thrown message includes both the path and the expected shape
    const root = makeRoot();
    const file = writeText(root, 'array.json', '[]');
    await expect(readC8Summary(file)).rejects.toThrow(
      `coverage summary at ${file} is not a JSON object`
    );
  });
});
