// tests/unit/services/design/layout-graph-index.test.ts
//
// The layout graph index: scanning entries on disk, writing the canonical
// index, and reading it back with every damaged line refused as a reason.
//
// Dimensions covered:
//   - behavior: deterministic scan order and every malformed index refusal.
//   - render: the index file's line shape and round-tripped entry rows.
//   - integration: real temp directories holding serialized entry files.
// Dimensions omitted:
//   - a11y: the reader returns structured reasons, not display text.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { TOKENS, geometryOf, textOf } from '../../design/_layout-graph-fixtures.js';
import {
  INDEX_FILE,
  INDEX_MAGIC,
  entryPath,
  graphRoot
} from '../../../../src/services/design/layout/layout-graph-paths.js';
import {
  readIndex,
  scanEntries,
  writeIndex
} from '../../../../src/services/design/layout/layout-graph-index.js';
import { buildLayoutIndex } from '../../../../src/services/design/layout/layout-align.js';
import { buildLayoutEntry } from '../../../../src/services/design/layout/layout-graph.js';
import type { Viewport } from '../../../../src/services/design/layout/layout-geometry.js';

declareDimensions(
  'tests/unit/services/design/layout-graph-index.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'the reader returns structured reasons, not display text' }]
);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-layout-index-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function entryText(route: string, state: string, viewport: Viewport): string {
  const geometry = { ...geometryOf('aligned'), route, viewport };
  const entry = buildLayoutEntry({
    index: buildLayoutIndex({ geometry, spacingTokens: TOKENS }),
    geometry,
    state,
    tokens: TOKENS
  });
  return textOf(entry);
}

function writeEntry(root: string, route: string, state: string, viewport: Viewport): string {
  const path = entryPath(root, { route, state, viewport });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, entryText(route, state, viewport), 'utf8');
  return path;
}

function writeIndexText(root: string, text: string): void {
  const rootDir = graphRoot(root);
  mkdirSync(rootDir, { recursive: true });
  writeFileSync(join(rootDir, INDEX_FILE), text, 'utf8');
}

function refusalOf(root: string, text: string): string {
  writeIndexText(root, text);
  const read = readIndex(root);
  expect(read.ok).toBe(false);
  return read.ok ? '' : read.reason;
}

const DIGEST = '0123456789abcdef';

describe('Scenario: behavior — scanEntries reads every valid entry in deterministic order', () => {
  it('when the graph root is absent, should return an empty scan', () => {
    // given: a fresh project with no layout graph directory
    // when: scanEntries runs
    // then: it succeeds with no entries
    expect(scanEntries(makeRoot())).toEqual({ ok: true, entries: [] });
  });

  it('when entries vary by route, state and viewport, should sort them deterministically', () => {
    // given: entries across two routes, two states and four viewport combinations
    // when: scanEntries runs
    // then: route, state, width and height order the result
    const root = makeRoot();
    writeEntry(root, '/b', 'default', { width: 390, height: 844 });
    writeEntry(root, '/a', 'hover', { width: 600, height: 800 });
    writeEntry(root, '/a', 'default', { width: 1200, height: 900 });
    writeEntry(root, '/a', 'default', { width: 390, height: 1200 });
    writeEntry(root, '/a', 'default', { width: 390, height: 844 });
    writeEntry(root, '/a', 'default', { width: 1200, height: 800 });
    mkdirSync(graphRoot(root), { recursive: true });
    writeFileSync(join(graphRoot(root), 'stray.txt'), 'ignored', 'utf8');

    const scan = scanEntries(root);
    expect(scan.ok).toBe(true);
    if (!scan.ok) return;
    expect(
      scan.entries.map(
        (entry) => `${entry.route} ${entry.state} ${entry.viewport.width}x${entry.viewport.height}`
      )
    ).toEqual([
      '/a default 390x844',
      '/a default 390x1200',
      '/a default 1200x800',
      '/a default 1200x900',
      '/a hover 600x800',
      '/b default 390x844'
    ]);
  });

  it('when a route directory contains non-text and unreadable entries, should ignore or refuse them', () => {
    // given: a valid entry, a readme file and a directory named like an entry file
    // when: scanEntries runs
    // then: the non-text file is ignored and the unreadable .txt path refuses the scan
    const root = makeRoot();
    writeEntry(root, '/a', 'default', { width: 390, height: 844 });
    const slugDir = dirname(
      entryPath(root, { route: '/a', state: 'default', viewport: { width: 390, height: 844 } })
    );
    writeFileSync(join(slugDir, 'readme.md'), 'note', 'utf8');
    expect(scanEntries(root).ok).toBe(true);

    mkdirSync(join(slugDir, 'folder.txt'), { recursive: true });
    const scan = scanEntries(root);
    expect(scan.ok).toBe(false);
    if (!scan.ok) expect(scan.reason).toContain('folder.txt could not be read (');
  });

  it('when a .txt file is not a readable entry, should refuse the scan with its path', () => {
    // given: a route directory holding a corrupt entry file
    // when: scanEntries runs
    // then: the refusal names the relative path and the parser reason
    const root = makeRoot();
    const slugDir = dirname(
      entryPath(root, { route: '/a', state: 'default', viewport: { width: 390, height: 844 } })
    );
    mkdirSync(slugDir, { recursive: true });
    writeFileSync(join(slugDir, 'bad.txt'), 'not an entry\n', 'utf8');

    const scan = scanEntries(root);
    expect(scan.ok).toBe(false);
    if (!scan.ok) {
      expect(scan.reason).toContain('bad.txt is not a readable entry (');
    }
  });

  it('when the graph root is a file, should refuse the root read', () => {
    // given: a project whose .peaks/layout-graph path is a regular file
    // when: scanEntries runs
    // then: the unreadable root is reported as a refusal
    const root = makeRoot();
    mkdirSync(dirname(graphRoot(root)), { recursive: true });
    writeFileSync(graphRoot(root), 'not a directory', 'utf8');

    const scan = scanEntries(root);
    expect(scan.ok).toBe(false);
    if (!scan.ok) expect(scan.reason).toContain('the graph root could not be read (');
  });
});

describe('Scenario: render — writeIndex writes the canonical index from disk', () => {
  it('when entries exist, should write magic, routes, counts, rows and digests that read back', () => {
    // given: entries under one shared route and one other route
    // when: writeIndex runs
    // then: the file has the canonical line shape and readIndex round-trips it
    const root = makeRoot();
    writeEntry(root, '/a', 'default', { width: 390, height: 844 });
    writeEntry(root, '/a', 'hover', { width: 390, height: 844 });
    writeEntry(root, '/b', 'default', { width: 800, height: 600 });

    const written = writeIndex(root);
    expect(written.ok).toBe(true);
    if (!written.ok) return;
    const expectedPath = join(graphRoot(root), INDEX_FILE);
    expect(written.path).toBe(expectedPath);
    const text = textFor(expectedPath);
    expect(text.startsWith(`${INDEX_MAGIC}\n`)).toBe(true);
    expect(text.endsWith('\n')).toBe(true);
    expect(text).toContain('route /a\nentry-count 2\n');
    expect(text).toContain('routes 2\n');
    expect(text.split('\n').filter((line) => line.startsWith('entry '))).toHaveLength(3);

    const read = readIndex(root);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.entries.map((entry) => `${entry.route} ${entry.state}`)).toEqual([
      '/a default',
      '/a hover',
      '/b default'
    ]);
    for (const entry of read.entries) {
      expect(entry.digest).toMatch(/^[0-9a-f]{16}$/);
      expect(entry.path).toBe(entryPath(root, entry));
    }
  });

  it('when no entries exist, should create the root and write an empty index', () => {
    // given: a fresh project with no graph directory
    // when: writeIndex runs
    // then: the file is created with the magic and a zero route count
    const root = makeRoot();
    const written = writeIndex(root);
    expect(written.ok).toBe(true);
    if (!written.ok) return;
    expect(textFor(written.path)).toBe(`${INDEX_MAGIC}\nroutes 0\n`);
  });

  it('when the scan refuses, should propagate the scan refusal without writing', () => {
    // given: a route directory holding an unreadable entry
    // when: writeIndex runs
    // then: it returns the same refusal and creates no index file
    const root = makeRoot();
    const slugDir = dirname(
      entryPath(root, { route: '/a', state: 'default', viewport: { width: 390, height: 844 } })
    );
    mkdirSync(slugDir, { recursive: true });
    writeFileSync(join(slugDir, 'bad.txt'), 'broken\n', 'utf8');

    const written = writeIndex(root);
    expect(written.ok).toBe(false);
    if (!written.ok) expect(written.reason).toContain('bad.txt is not a readable entry');
    expect(readIndex(root).ok).toBe(false);
  });

  it('when the index path is a directory, should report the write failure', () => {
    // given: a directory occupying the index.txt path
    // when: writeIndex runs
    // then: the failure is returned as a refusal naming the write
    const root = makeRoot();
    mkdirSync(join(graphRoot(root), INDEX_FILE), { recursive: true });

    const written = writeIndex(root);
    expect(written.ok).toBe(false);
    if (!written.ok) expect(written.reason).toContain('the graph index could not be written (');
  });
});

function textFor(path: string): string {
  return readFileSync(path, 'utf8');
}

describe('Scenario: behavior — readIndex validates every index line', () => {
  it('when the index is missing or malformed at the framing, should refuse it', () => {
    // given: a missing index, one without a trailing newline and one with wrong magic
    // when: readIndex runs on each
    // then: each returns the named refusal
    const root = makeRoot();
    expect(readIndex(root)).toEqual({
      ok: false,
      reason: 'the graph index is missing; build the graph first'
    });
    expect(refusalOf(root, `${INDEX_MAGIC}\nroutes 0`)).toBe(
      `the graph index is not ${INDEX_MAGIC}`
    );
    expect(refusalOf(root, 'wrong\n')).toBe(`the graph index is not ${INDEX_MAGIC}`);
  });

  it('when the index is empty with a route count of zero, should read no entries', () => {
    // given: a well-framed index declaring zero routes
    // when: readIndex runs
    // then: it succeeds with an empty entry list
    const root = makeRoot();
    writeIndexText(root, `${INDEX_MAGIC}\nroutes 0\n`);
    expect(readIndex(root)).toEqual({ ok: true, entries: [] });
  });

  it('when route, count and routes lines disagree, should refuse with the specific reason', () => {
    // given: index texts with an empty route, stray count, route mismatch and route miscount
    // when: readIndex runs on each
    // then: each malformed declaration is named
    const root = makeRoot();
    expect(refusalOf(root, `${INDEX_MAGIC}\nroute   \nroutes 1\n`)).toBe(
      'the graph index names an empty route'
    );
    expect(refusalOf(root, `${INDEX_MAGIC}\nentry-count 1\nroutes 0\n`)).toBe(
      'the graph index has a stray count'
    );
    expect(refusalOf(root, `${INDEX_MAGIC}\nentry-count abc\nroutes 0\n`)).toBe(
      'the graph index has a stray count'
    );
    expect(
      refusalOf(
        root,
        `${INDEX_MAGIC}\nroute /a\nentry-count 2\nentry default@390x844 ${DIGEST}\nroute /b\nentry-count 1\nroutes 2\n`
      )
    ).toBe('route /a declares 2 and lists 1');
    expect(refusalOf(root, `${INDEX_MAGIC}\nroutes 1\n`)).toBe(
      'the graph index miscounts its routes'
    );
    expect(
      refusalOf(
        root,
        `${INDEX_MAGIC}\nroute /a\nentry-count 2\nentry default@390x844 ${DIGEST}\nroutes 1\n`
      )
    ).toBe('route /a declares 2 and lists 1');
  });

  it('when an entry appears without a route or count, should refuse it', () => {
    // given: an entry before any route and an entry before the route count
    // when: readIndex runs on each
    // then: both report an entry outside a route
    const root = makeRoot();
    const row = `entry default@390x844 ${DIGEST}`;
    expect(refusalOf(root, `${INDEX_MAGIC}\n${row}\nroutes 0\n`)).toBe(
      'the graph index has an entry outside a route'
    );
    expect(refusalOf(root, `${INDEX_MAGIC}\nroute /a\n${row}\nentry-count 1\nroutes 1\n`)).toBe(
      'the graph index has an entry outside a route'
    );
  });

  it('when an entry row is malformed, should refuse with the unreadable line', () => {
    // given: index rows with wrong field counts, bad coordinates and invalid digests
    // when: readIndex runs on each
    // then: every malformed row is named in the refusal
    const root = makeRoot();
    const prefix = `${INDEX_MAGIC}\nroute /a\nentry-count 1\n`;
    const badRows = [
      'entry onlyone',
      `entry default@390x844 ${DIGEST} extra`,
      `entry default ${DIGEST}`,
      `entry default@abc ${DIGEST}`,
      `entry Bad@390x844 ${DIGEST}`,
      'entry default@390x844 notadigest'
    ];
    for (const row of badRows) {
      expect(refusalOf(root, `${prefix}${row}\nroutes 1\n`)).toBe(
        `the graph index entry "${row}" is unreadable`
      );
    }
  });

  it('when an index line is unrecognised, should refuse it as unreadable', () => {
    // given: an index containing an unknown line between the magic and route count
    // when: readIndex runs
    // then: the exact line is quoted in the refusal
    const root = makeRoot();
    expect(refusalOf(root, `${INDEX_MAGIC}\nunknown thing\nroutes 0\n`)).toBe(
      'the graph index line "unknown thing" is unreadable'
    );
  });

  it('when a valid multi-route index is read, should return its entries in order', () => {
    // given: a hand-written index with two routes and exact digests
    // when: readIndex runs
    // then: both entries come back with parsed viewports and paths
    const root = makeRoot();
    writeIndexText(
      root,
      `${INDEX_MAGIC}\nroute /alpha\nentry-count 1\nentry default@390x844 ${DIGEST}\nroute /beta\nentry-count 1\nentry hover@800x600 fedcba9876543210\nroutes 2\n`
    );
    const read = readIndex(root);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.entries).toHaveLength(2);
    expect(read.entries[0]).toMatchObject({
      route: '/alpha',
      state: 'default',
      viewport: { width: 390, height: 844 },
      digest: DIGEST
    });
    expect(read.entries[1]).toMatchObject({
      route: '/beta',
      state: 'hover',
      viewport: { width: 800, height: 600 },
      digest: 'fedcba9876543210'
    });
  });
});
