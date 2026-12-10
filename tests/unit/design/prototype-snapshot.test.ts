// tests/unit/design/prototype-snapshot.test.ts
//
// The runtime snapshot directory: slug derivation, collision suffixes, the
// session segment guard, the --out escape refusal and the meta document.
//
// Dimensions covered:
//   - behavior:    slug, collision and refusal rules
//   - integration: real directories under a temp project
//   - a11y:        a refusal is null, never a partial directory
//   - render:      omitted — the module returns paths, not printed output
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  defaultSnapshotDir,
  prepareSnapshotDir,
  slugify,
  writeSnapshotMeta,
  type SnapshotMeta
} from '../../../src/services/design/prototype/prototype-snapshot.js';

declareDimensions(
  'tests/unit/design/prototype-snapshot.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the module returns paths and writes one JSON file, not a view' }]
);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function project(): string {
  const created = mkdtempSync(join(tmpdir(), 'peaks-prototype-snapshot-'));
  roots.push(created);
  return created;
}

describe('Scenario: behavior — slugs and collisions', () => {
  it('when a title has spaces and punctuation, should derive a safe slug', () => {
    // given: a page title with spaces, an em dash and a bang
    // when: the slug is derived
    // then: only lower-case words joined by hyphens survive
    expect(slugify('Neutral Modern — Dashboard!', 'prototype')).toBe('neutral-modern-dashboard');
  });

  it('when the title yields no usable character, should fall back', () => {
    // given: a title made only of punctuation
    // when: the slug is derived
    // then: the caller's fallback is used
    expect(slugify('!!!', 'prototype')).toBe('prototype');
  });

  it('when the same slug is prepared twice, should append a suffix', () => {
    // given: an existing snapshot directory
    // when: the same slug is prepared again
    // then: the second directory gains a suffix instead of overwriting the first
    const root = project();
    const first = prepareSnapshotDir({ projectRoot: root, sessionId: 'sid-1', slugSource: 'same' });
    const second = prepareSnapshotDir({
      projectRoot: root,
      sessionId: 'sid-1',
      slugSource: 'same'
    });
    expect(first?.dir).not.toBe(second?.dir);
    expect(second?.dir.endsWith('same-2')).toBe(true);
  });

  it('when the session id is not one path segment, should refuse', () => {
    // given: a session id with a traversal
    // when: the snapshot directory is prepared
    // then: it refuses before creating anything
    const root = project();
    expect(
      prepareSnapshotDir({ projectRoot: root, sessionId: '../x', slugSource: 'x' })
    ).toBeNull();
  });

  it('when --out escapes the project, should refuse', () => {
    // given: an output path outside the project
    // when: the snapshot directory is prepared
    // then: it refuses
    const root = project();
    expect(
      prepareSnapshotDir({
        projectRoot: root,
        sessionId: 'sid-1',
        slugSource: 'x',
        out: '../escape'
      })
    ).toBeNull();
  });
});

describe('Scenario: integration — directories and meta on disk', () => {
  it('when a snapshot is prepared, should create it under the session runtime with all four directories', () => {
    // given: a session id and a page title
    // when: the snapshot directory is prepared
    // then: the directory and every sibling directory exist under the runtime root
    const root = project();
    const paths = prepareSnapshotDir({
      projectRoot: root,
      sessionId: 'sid-1',
      slugSource: 'My Page'
    });
    expect(paths).not.toBeNull();
    if (paths === null) return;
    expect(paths.dir).toContain(
      join('.peaks', '_runtime', 'sid-1', 'design', 'prototypes', 'my-page')
    );
    expect(existsSync(paths.screenshotsDir)).toBe(true);
    expect(existsSync(paths.implementationDir)).toBe(true);
    expect(existsSync(paths.diffDir)).toBe(true);
    expect(paths.dir).toBe(defaultSnapshotDir(root, 'sid-1', 'my-page'));
  });

  it('when --out stays inside the project, should use that directory', () => {
    // given: a project-relative output path
    // when: the snapshot directory is prepared
    // then: the directory lands there, not under the runtime
    const root = project();
    const paths = prepareSnapshotDir({
      projectRoot: root,
      sessionId: 'sid-1',
      slugSource: 'x',
      out: 'design/prototypes/custom'
    });
    expect(paths?.dir).toBe(join(root, 'design', 'prototypes', 'custom'));
  });

  it('when the meta is written, should round-trip the source and viewports', () => {
    // given: prepared paths and one meta document
    // when: the meta is written
    // then: the JSON round-trips with the source digest and the viewport pair
    const root = project();
    const paths = prepareSnapshotDir({ projectRoot: root, sessionId: 'sid-1', slugSource: 'm' });
    expect(paths).not.toBeNull();
    if (paths === null) return;
    const meta: SnapshotMeta = {
      schemaVersion: 1,
      source: { kind: 'url', ref: 'http://localhost:5173/', sha256: 'a'.repeat(64) },
      finalUrl: 'http://localhost:5173/',
      title: 'Prototype',
      capturedAt: '2026-12-10T00:00:00.000Z',
      viewports: [
        {
          width: 390,
          height: 844,
          file: 'screenshots/390x844.png',
          implementationFile: null
        }
      ],
      implementation: null,
      allowPrivateHosts: []
    };
    writeSnapshotMeta(paths, meta);
    const written = JSON.parse(readFileSync(paths.metaPath, 'utf8')) as SnapshotMeta;
    expect(written.source.sha256).toBe('a'.repeat(64));
    expect(written.viewports[0]?.width).toBe(390);
  });
});

describe('Scenario: a11y — a refusal leaves nothing behind', () => {
  it('when an --out escapes the project, should create no directory at the escape target', () => {
    // given: an outside path that does not exist
    // when: the snapshot is refused
    // then: nothing was created there
    const root = project();
    const outside = join(root, '..', 'peaks-escape-probe');
    const result = prepareSnapshotDir({
      projectRoot: root,
      sessionId: 'sid-1',
      slugSource: 'x',
      out: '../peaks-escape-probe'
    });
    expect(result).toBeNull();
    expect(existsSync(outside)).toBe(false);
  });
});
