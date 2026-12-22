// tests/unit/services/retrospective/retrospective-index.test.ts
//
// Behaviour and filesystem coverage for the retrospective index loader.
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  loadRetrospectiveIndex,
  type RetrospectiveEntry
} from '../../../../src/services/retrospective/retrospective-index.js';

declareDimensions('tests/unit/services/retrospective/retrospective-index.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-retro-index-'));
  roots.push(root);
  return root;
}

function indexPathFor(root: string): string {
  return join(root, '.peaks', 'retrospective', 'index.json');
}

function writeIndex(root: string, content: string): string {
  const indexPath = indexPathFor(root);
  mkdirSync(join(indexPath, '..'), { recursive: true });
  writeFileSync(indexPath, content, 'utf8');
  return indexPath;
}

function validEntry(overrides: Partial<RetrospectiveEntry> = {}): RetrospectiveEntry {
  return {
    id: 'retro-1',
    sessionId: 'sess-1',
    type: 'feature',
    title: 'Terminal discovery',
    summary: 'Added cross-terminal discovery.',
    outcome: 'shipped',
    keyDecisions: ['use file locks'],
    lessonsLearned: 2,
    artifactPaths: ['.peaks/runtime/a.md'],
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — index parsing, filtering and ordering', () => {
  it('when the index file is missing, should return an empty result with a migrate warning', () => {
    // given: a project root with no retrospective index
    // when: the retrospective index is loaded
    // then: the result is empty, has no source, and tells the caller how to build one
    const root = tempRoot();

    const result = loadRetrospectiveIndex(root);

    expect(result.projectRoot).toBe(resolve(root));
    expect(result.indexPath).toBe(indexPathFor(resolve(root)));
    expect(result.entries).toEqual([]);
    expect(result.totalCount).toBe(0);
    expect(result.source).toBeNull();
    expect(result.warning).toContain('no retrospective index');
    expect(result.warning).toContain('peaks retrospective migrate --apply');
  });

  it('when entries have different updatedAt values, should sort newest first', () => {
    // given: an index with three valid entries in ascending timestamp order
    // when: the index is loaded
    // then: entries are returned in descending updatedAt order with totalCount matching
    const root = tempRoot();
    writeIndex(
      root,
      JSON.stringify({
        version: 1,
        updatedAt: '2026-12-20T00:00:00.000Z',
        entries: [
          validEntry({ id: 'old', updatedAt: '2026-12-01T00:00:00.000Z' }),
          validEntry({ id: 'new', updatedAt: '2026-12-19T00:00:00.000Z', sliceId: 'slice-9' }),
          validEntry({ id: 'mid', updatedAt: '2026-12-10T00:00:00.000Z' })
        ]
      })
    );

    const result = loadRetrospectiveIndex(root);

    expect(result.entries.map((entry) => entry.id)).toEqual(['new', 'mid', 'old']);
    expect(result.totalCount).toBe(3);
    expect(result.entries[0]?.sliceId).toBe('slice-9');
    expect(result.warning).toBeNull();
  });

  it('when entries include malformed candidates, should keep only the valid entries', () => {
    // given: an index mixing one valid entry with every malformed candidate shape
    // when: the index is loaded
    // then: only the valid entry survives, with no warning raised
    const root = tempRoot();
    const base = validEntry({ id: 'keep' });
    const badCandidates: unknown[] = [
      null,
      'not-an-object',
      42,
      { ...base, id: '' },
      { ...base, id: 7 },
      { ...base, sessionId: 9 },
      { ...base, type: 'unknown-type' },
      { ...base, title: null },
      { ...base, summary: 12 },
      { ...base, outcome: 'exploded' },
      { ...base, keyDecisions: 'nope' },
      { ...base, keyDecisions: ['ok', 3] },
      { ...base, lessonsLearned: '2' },
      { ...base, lessonsLearned: 1.5 },
      { ...base, lessonsLearned: -1 },
      { ...base, artifactPaths: 'nope' },
      { ...base, artifactPaths: ['ok', 3] },
      { ...base, updatedAt: 123 },
      { ...base, sliceId: 5 }
    ];
    writeIndex(root, JSON.stringify({ version: 1, entries: [base, ...badCandidates] }));

    const result = loadRetrospectiveIndex(root);

    expect(result.entries).toEqual([base]);
    expect(result.totalCount).toBe(1);
    expect(result.warning).toBeNull();
    expect(result.source).toBe('index.json');
  });

  it('when the parsed JSON is not an entries-bearing object, should return no entries', () => {
    // given: four index payloads that are primitives or lack an entries array
    // when: each index is loaded
    // then: every payload yields an empty entry list with no warning
    const payloads = ['null', '42', '"text"', '{"version":1}', '{"entries":"none"}'];
    for (const content of payloads) {
      const root = tempRoot();
      writeIndex(root, content);

      const result = loadRetrospectiveIndex(root);

      expect(result.entries, content).toEqual([]);
      expect(result.totalCount, content).toBe(0);
      expect(result.source, content).toBe('index.json');
      expect(result.warning, content).toBeNull();
    }
  });
});

describe('integration — filesystem read failures degrade to warnings', () => {
  it('when the index file contains invalid JSON, should warn that it is not valid JSON', () => {
    // given: an index file with broken JSON syntax
    // when: the index is loaded
    // then: the loader returns empty entries, no source and a JSON warning naming the path
    const root = tempRoot();
    const indexPath = writeIndex(root, '{broken json');

    const result = loadRetrospectiveIndex(root);

    expect(result.entries).toEqual([]);
    expect(result.totalCount).toBe(0);
    expect(result.source).toBeNull();
    expect(result.warning).toContain(`retrospective index at ${indexPath} is not valid JSON`);
  });

  it('when the index path is a directory, should warn that the index could not be read', () => {
    // given: a directory occupying the index.json path so readFileSync fails
    // when: the index is loaded
    // then: the loader returns empty entries and a read-failure warning
    const root = tempRoot();
    const indexPath = indexPathFor(root);
    mkdirSync(indexPath, { recursive: true });

    const result = loadRetrospectiveIndex(root);

    expect(result.entries).toEqual([]);
    expect(result.totalCount).toBe(0);
    expect(result.source).toBeNull();
    expect(result.warning).toContain(`failed to read retrospective index at ${indexPath}`);
  });

  it('when a relative project root is given, should resolve it against the current directory', () => {
    // given: a relative project root with no index file
    // when: the index is loaded
    // then: projectRoot and indexPath are absolute resolved paths
    const relativeRoot = join('.', 'peaks-missing-retro-root');

    const result = loadRetrospectiveIndex(relativeRoot);

    expect(result.projectRoot).toBe(resolve(relativeRoot));
    expect(result.indexPath).toBe(
      join(resolve(relativeRoot), '.peaks', 'retrospective', 'index.json')
    );
  });
});

describe('render — result envelope shape', () => {
  it('when a valid index is loaded, should expose the envelope fields and source marker', () => {
    // given: an index with one valid entry
    // when: the index is loaded
    // then: the envelope reports source index.json, null warning and matching totals
    const root = tempRoot();
    const entry = validEntry({ id: 'shape-1', lessonsLearned: 0, keyDecisions: [] });
    writeIndex(
      root,
      JSON.stringify({ version: 1, updatedAt: '2026-12-20T00:00:00.000Z', entries: [entry] })
    );

    const result = loadRetrospectiveIndex(root);

    expect(Object.keys(result).sort()).toEqual([
      'entries',
      'indexPath',
      'projectRoot',
      'source',
      'totalCount',
      'warning'
    ]);
    expect(result.source).toBe('index.json');
    expect(result.warning).toBeNull();
    expect(result.totalCount).toBe(1);
    expect(result.entries[0]?.lessonsLearned).toBe(0);
    expect(result.entries[0]?.keyDecisions).toEqual([]);
  });

  it('when the index contains zero entries, should still report the index source', () => {
    // given: an index file with an empty entries array
    // when: the index is loaded
    // then: entries is empty and the source is index.json rather than null
    const root = tempRoot();
    writeIndex(root, JSON.stringify({ version: 1, entries: [] }));

    const result = loadRetrospectiveIndex(root);

    expect(result.entries).toEqual([]);
    expect(result.totalCount).toBe(0);
    expect(result.source).toBe('index.json');
    expect(result.warning).toBeNull();
  });
});

describe('a11y — warnings are actionable for a person', () => {
  it('when the index is absent, should name both the CLI command and its purpose', () => {
    // given: a project without an index
    // when: the index is loaded
    // then: the warning names the migrate command and says it builds the index from legacy MDs
    const result = loadRetrospectiveIndex(tempRoot());

    expect(result.warning).toContain('peaks retrospective migrate --apply');
    expect(result.warning).toContain('legacy MDs');
  });

  it('when the index cannot be read or parsed, should name the file path in the warning', () => {
    // given: two broken indexes, one unparsable and one a directory
    // when: both are loaded
    // then: each warning contains the exact index path a person must inspect
    const jsonRoot = tempRoot();
    const jsonPath = writeIndex(jsonRoot, 'not json');
    const dirRoot = tempRoot();
    const dirPath = indexPathFor(dirRoot);
    mkdirSync(dirPath, { recursive: true });

    const jsonResult = loadRetrospectiveIndex(jsonRoot);
    const dirResult = loadRetrospectiveIndex(dirRoot);

    expect(jsonResult.warning).toContain(jsonPath);
    expect(dirResult.warning).toContain(dirPath);
  });
});
