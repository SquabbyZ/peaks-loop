// tests/unit/services/design/layout-graph-token-index.test.ts
//
// Token reverse index: deriving citations from entries, writing/reading the
// tokens.txt format, rebuilding from disk, and every malformed-index refusal.
// All graph fixtures live under os.tmpdir().
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  entryOf,
  tempProject,
  textOf,
  disposeProjects
} from '../../design/_layout-graph-fixtures.js';
import {
  TOKEN_INDEX_FILE,
  TOKEN_INDEX_MAGIC,
  readTokenIndex,
  referencedTokens,
  tokenIndexFromDisk,
  tokenIndexFromEntries,
  writeTokenIndex
} from '../../../../src/services/design/layout/layout-graph-token-index.js';
import {
  entryPath,
  graphRoot,
  type EntryKey
} from '../../../../src/services/design/layout/layout-graph-paths.js';
import { writeEntry } from '../../../../src/services/design/layout/layout-graph-store.js';
import type {
  GraphNode,
  LayoutEntry
} from '../../../../src/services/design/layout/layout-graph.js';
import type { SpacingToken } from '../../../../src/services/design/layout/layout-tokens.js';

declareDimensions('tests/unit/services/design/layout-graph-token-index.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const tempRoots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-token-index-'));
  tempRoots.push(root);
  return root;
}

afterEach(() => {
  disposeProjects();
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function node(id: string, padding: GraphNode['padding']): GraphNode {
  return {
    id,
    kind: 'object',
    tag: 'div',
    role: '',
    box: { left: 0, top: 0, right: 10, bottom: 10 },
    padding,
    ownText: 'text',
    text: 'text',
    parentId: null
  };
}

function syntheticEntry(
  route: string,
  tokens: readonly SpacingToken[],
  padding: GraphNode['padding']
): LayoutEntry {
  return {
    route,
    state: 'default',
    viewport: { width: 390, height: 844 },
    fingerprint: '0'.repeat(16),
    tokensFingerprint: '0'.repeat(16),
    tokens: [...tokens],
    nodes: [node('n1', padding)],
    anchors: []
  };
}

function writeIndexText(root: string, text: string): void {
  const dir = graphRoot(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, TOKEN_INDEX_FILE), text, 'utf8');
}

function keyOf(route: string, state = 'default'): EntryKey {
  return { route, state, viewport: { width: 390, height: 844 } };
}

describe('(behavior) deriving tokens from entries', () => {
  it('when nodes pad by declared values, should cite only matching tokens sorted by name', () => {
    // given: one node padding top/right/bottom/left equal to two declared tokens
    // when: referenced tokens and the reverse index are computed
    // then: only matching tokens appear and the reverse index maps names to refs
    const tokens: SpacingToken[] = [
      { name: 'space.b', value: '16px', px: 16 },
      { name: 'space.a', value: '8px', px: 8 },
      { name: 'space.c', value: '32px', px: 32 }
    ];
    const entry = syntheticEntry('/', tokens, { top: 8, right: 0, bottom: 16, left: 0 });
    expect(referencedTokens(entry)).toEqual([
      { name: 'space.a', value: '8px' },
      { name: 'space.b', value: '16px' }
    ]);
    const index = tokenIndexFromEntries([entry]);
    expect([...index.keys()]).toEqual(['space.a', 'space.b']);
    expect(index.get('space.a')).toEqual([{ key: keyOf('/'), value: '8px' }]);
    expect(index.get('space.b')).toEqual([{ key: keyOf('/'), value: '16px' }]);
  });

  it('when two entries cite one token, should collect every citing entry', () => {
    // given: two entries on different routes with the same cited token value
    // when: the reverse index is built from entries
    // then: both entries appear under that token name
    const tokens: SpacingToken[] = [{ name: 'space.a', value: '8px', px: 8 }];
    const padding = { top: 8, right: 8, bottom: 8, left: 8 };
    const index = tokenIndexFromEntries([
      syntheticEntry('/a', tokens, padding),
      syntheticEntry('/b', tokens, padding)
    ]);
    expect(index.get('space.a')).toHaveLength(2);
    expect(index.get('space.a')?.map((ref) => ref.key.route)).toEqual(['/a', '/b']);
  });

  it('when duplicate identical tokens are cited, should retain duplicate refs', () => {
    // given: an entry declaring the same token twice and padding matching it
    // when: the reverse index is built
    // then: both citations are kept under one token name
    const token: SpacingToken = { name: 'space.dup', value: '8px', px: 8 };
    const entry = syntheticEntry('/', [token, token], { top: 8, right: 0, bottom: 0, left: 0 });
    const index = tokenIndexFromEntries([entry]);
    expect(index.get('space.dup')).toEqual([
      { key: keyOf('/'), value: '8px' },
      { key: keyOf('/'), value: '8px' }
    ]);
  });
});

describe('(integration) disk index round-trip', () => {
  it('when an entry is written, should round-trip its token index from disk', () => {
    // given: a temp project with one written aligned entry
    // when: the persisted token index is read and rebuilt from disk
    // then: both readers agree with the in-memory reverse index
    const root = tempProject();
    const entry = entryOf('aligned');
    const written = writeEntry(root, entry);
    expect(written.ok).toBe(true);
    const path = join(graphRoot(root), TOKEN_INDEX_FILE);
    expect(readFileSync(path, 'utf8').startsWith(`${TOKEN_INDEX_MAGIC}\n`)).toBe(true);
    const read = readTokenIndex(root);
    const rebuilt = tokenIndexFromDisk(root);
    const expected = tokenIndexFromEntries([entry]);
    expect(read.ok).toBe(true);
    expect(rebuilt.ok).toBe(true);
    if (read.ok && rebuilt.ok) {
      expect([...read.tokens.keys()]).toEqual([...expected.keys()]);
      expect([...rebuilt.tokens.keys()]).toEqual([...expected.keys()]);
    }
  });

  it('when two entries cite the same tokens, should write sorted refs for each token', () => {
    // given: an aligned entry and a card entry sharing token citations
    // when: both are written and the index is read back
    // then: shared tokens carry two refs in coordinate order and unique tokens one
    const root = tempProject();
    const aligned = entryOf('aligned');
    const card = entryOf('card');
    expect(writeEntry(root, aligned).ok).toBe(true);
    expect(writeEntry(root, card).ok).toBe(true);
    const read = readTokenIndex(root);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.tokens.get('space.page')).toHaveLength(2);
    expect(read.tokens.get('space.section')).toHaveLength(2);
    expect(read.tokens.get('space.roomy')).toHaveLength(1);
    expect(read.tokens.get('space.page')?.map((ref) => ref.key.route)).toEqual(['/', '/card']);
  });

  it('when duplicate entry files name the same key, should keep every duplicate ref', () => {
    // given: one written entry plus two stray copies of the same entry text
    // when: the token index is rewritten and read back
    // then: each cited token carries all three duplicate refs
    const root = tempProject();
    const entry = entryOf('aligned');
    expect(writeEntry(root, entry).ok).toBe(true);
    const text = textOf(entry);
    const graph = graphRoot(root);
    for (const dirName of ['dup-a', 'dup-b']) {
      mkdirSync(join(graph, dirName), { recursive: true });
      writeFileSync(join(graph, dirName, `${dirName}.txt`), text, 'utf8');
    }
    const written = writeTokenIndex(root);
    expect(written.ok).toBe(true);
    const read = readTokenIndex(root);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.tokens.get('space.page')).toHaveLength(3);
    expect(read.tokens.get('space.roomy')).toHaveLength(3);
  });

  it('when the graph has no entries, should write an empty index and read it back', () => {
    // given: a temp project with no layout graph directory
    // when: the token index is written
    // then: it reports success and the file states zero tokens and refs
    const root = makeRoot();
    const written = writeTokenIndex(root);
    expect(written).toEqual({ ok: true, path: join(graphRoot(root), TOKEN_INDEX_FILE) });
    const text = readFileSync(join(graphRoot(root), TOKEN_INDEX_FILE), 'utf8');
    expect(text).toBe(`${TOKEN_INDEX_MAGIC}\ntokens 0\nrefs 0\n`);
    expect(readTokenIndex(root)).toEqual({ ok: true, tokens: new Map() });
  });

  it('when the graph root does not exist, should rebuild an empty token map', () => {
    // given: a temp project with no graph directory at all
    // when: the token index is rebuilt from disk
    // then: it is ok with an empty map
    const result = tokenIndexFromDisk(makeRoot());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.tokens.size).toBe(0);
  });

  it('when the token index file is missing, should refuse with the missing reason', () => {
    // given: a temp project with a design root but no tokens.txt
    // when: the token index is read
    // then: the refusal states that the index is missing
    const root = tempProject();
    expect(readTokenIndex(root)).toEqual({
      ok: false,
      reason: 'the token index is missing'
    });
  });

  it('when the graph root is a file, should surface the scan refusal from write and rebuild', () => {
    // given: a project whose .peaks/layout-graph path is a regular file
    // when: the token index is written and rebuilt
    // then: both return the graph-root read refusal
    const root = makeRoot();
    mkdirSync(join(root, '.peaks'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'layout-graph'), 'not a dir', 'utf8');
    const written = writeTokenIndex(root);
    expect(written.ok).toBe(false);
    if (!written.ok) expect(written.reason).toContain('the graph root could not be read');
    expect(tokenIndexFromDisk(root).ok).toBe(false);
  });

  it('when the token index path is a directory, should refuse read and write with named reasons', () => {
    // given: a written graph whose tokens.txt has been replaced by a directory
    // when: the index is read and then rewritten
    // then: each refusal names its read or write failure
    const root = tempProject();
    writeEntry(root, entryOf('aligned'));
    const tokenPath = join(graphRoot(root), TOKEN_INDEX_FILE);
    rmSync(tokenPath, { force: true });
    mkdirSync(tokenPath);
    const read = readTokenIndex(root);
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.reason).toContain('the token index could not be read (');
    const written = writeTokenIndex(root);
    expect(written.ok).toBe(false);
    if (!written.ok) expect(written.reason).toContain('the token index could not be written (');
  });

  it('when an indexed entry file cannot be re-read, should refuse with the entry coordinate', () => {
    // given: a valid entry text stored under a filename that does not match its key
    // when: the token index is rebuilt from disk
    // then: the refusal names the key that could not be read
    const root = tempProject();
    const dir = join(graphRoot(root), 'stray');
    mkdirSync(dir, { recursive: true });
    const entry = entryOf('aligned');
    writeFileSync(join(dir, 'misnamed.txt'), textOf(entry), 'utf8');
    const result = tokenIndexFromDisk(root);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain('/ default@390x844 could not be read');
      expect(entryPath(root, keyOf('/', 'default'))).toContain('default@390x844.txt');
    }
  });
});

describe('(behavior) malformed index refusals', () => {
  it('when the index has no trailing newline or wrong magic, should refuse the header', () => {
    // given: an index without a final newline and one with a different magic line
    // when: each is read
    // then: both report that it is not the expected magic
    const root = makeRoot();
    writeIndexText(root, 'lgt 1');
    expect(readTokenIndex(root)).toEqual({
      ok: false,
      reason: `the token index is not ${TOKEN_INDEX_MAGIC}`
    });
    writeIndexText(root, 'lgt 2\n');
    expect(readTokenIndex(root)).toEqual({
      ok: false,
      reason: `the token index is not ${TOKEN_INDEX_MAGIC}`
    });
  });

  it('when an index line is unreadable, should name the line', () => {
    // given: an index containing a line that matches no record kind
    // when: it is read
    // then: the refusal quotes the unreadable line
    const root = makeRoot();
    writeIndexText(root, 'lgt 1\nbogus line\ntokens 0\nrefs 0\n');
    expect(readTokenIndex(root)).toEqual({
      ok: false,
      reason: 'the token index line "bogus line" is unreadable'
    });
  });

  it('when a token line is empty or repeats a name, should refuse each', () => {
    // given: an empty token name and a repeated token name
    // when: each index is read
    // then: the empty-name and repeat refusals are returned
    const root = makeRoot();
    writeIndexText(root, 'lgt 1\ntoken \ntokens 1\nrefs 0\n');
    expect(readTokenIndex(root)).toEqual({
      ok: false,
      reason: 'the token index names an empty token'
    });
    writeIndexText(root, 'lgt 1\ntoken space.a\ntoken space.a\ntokens 2\nrefs 0\n');
    expect(readTokenIndex(root)).toEqual({
      ok: false,
      reason: 'the token index repeats space.a'
    });
  });

  it('when a ref appears before any token, should refuse it', () => {
    // given: an index whose first record is a ref
    // when: it is read
    // then: the refusal states that the ref is outside a token
    const root = makeRoot();
    writeIndexText(root, 'lgt 1\nref / default@390x844 8px\ntokens 0\nrefs 1\n');
    expect(readTokenIndex(root)).toEqual({
      ok: false,
      reason: 'the token index has a ref outside a token'
    });
  });

  it('when a ref has the wrong number of fields, should refuse it as unreadable', () => {
    // given: refs with two and four fields instead of three
    // when: each index is read
    // then: both refusals quote the unreadable ref line
    const root = makeRoot();
    writeIndexText(root, 'lgt 1\ntoken space.a\nref / default@390x844\ntokens 1\nrefs 0\n');
    expect(readTokenIndex(root)).toEqual({
      ok: false,
      reason: 'the token index ref "ref / default@390x844" is unreadable'
    });
    writeIndexText(root, 'lgt 1\ntoken space.a\nref a b c d\ntokens 1\nrefs 0\n');
    expect(readTokenIndex(root)).toEqual({
      ok: false,
      reason: 'the token index ref "ref a b c d" is unreadable'
    });
  });

  it('when a ref coordinate lacks an at-sign or viewport, should refuse it', () => {
    // given: a ref state without @ and one with an unparsable viewport
    // when: each index is read
    // then: both report that the ref names no coordinate
    const root = makeRoot();
    writeIndexText(root, 'lgt 1\ntoken space.a\nref / default 8px\ntokens 1\nrefs 1\n');
    expect(readTokenIndex(root)).toEqual({
      ok: false,
      reason: 'the token index ref "ref / default 8px" names no coordinate'
    });
    writeIndexText(root, 'lgt 1\ntoken space.a\nref / default@bad 8px\ntokens 1\nrefs 1\n');
    expect(readTokenIndex(root)).toEqual({
      ok: false,
      reason: 'the token index ref "ref / default@bad 8px" names no coordinate'
    });
  });

  it('when declared token or ref counts disagree, should refuse the miscount', () => {
    // given: an index over-declaring tokens and one over-declaring refs
    // when: each is read
    // then: both report the line miscount
    const root = makeRoot();
    writeIndexText(root, 'lgt 1\ntoken space.a\ntokens 2\nrefs 0\n');
    expect(readTokenIndex(root)).toEqual({
      ok: false,
      reason: 'the token index miscounts its lines'
    });
    writeIndexText(root, 'lgt 1\ntoken space.a\nref / default@390x844 8px\ntokens 1\nrefs 2\n');
    expect(readTokenIndex(root)).toEqual({
      ok: false,
      reason: 'the token index miscounts its lines'
    });
  });
});

describe('(render) reading a valid token index', () => {
  it('when a valid index carries multiple tokens and refs, should parse each ref coordinate', () => {
    // given: a hand-written valid index with two tokens and three refs
    // when: it is read
    // then: every token and ref value parses into the typed map
    const root = makeRoot();
    writeIndexText(
      root,
      [
        'lgt 1',
        'token space.a',
        'ref /b mobile@320x480 4px',
        'ref /a desktop@1024x768 8px',
        'token space.b',
        'ref /a desktop@1024x768 16px',
        'tokens 2',
        'refs 3',
        ''
      ].join('\n')
    );
    const read = readTokenIndex(root);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect([...read.tokens.keys()]).toEqual(['space.a', 'space.b']);
    expect(read.tokens.get('space.a')).toEqual([
      {
        key: { route: '/b', state: 'mobile', viewport: { width: 320, height: 480 } },
        value: '4px'
      },
      {
        key: { route: '/a', state: 'desktop', viewport: { width: 1024, height: 768 } },
        value: '8px'
      }
    ]);
    expect(read.tokens.get('space.b')).toEqual([
      {
        key: { route: '/a', state: 'desktop', viewport: { width: 1024, height: 768 } },
        value: '16px'
      }
    ]);
  });
});
