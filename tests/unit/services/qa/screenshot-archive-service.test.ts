// tests/unit/services/qa/screenshot-archive-service.test.ts
//
// Screenshot archiving: one-level scanning, skipped directories, target
// creation, collision suffixes, failure recording and envelope shape.
// Dimensions covered: render, behavior, integration; a11y omitted — the
// service returns a structured envelope and CLI rendering lives elsewhere.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { archiveScreenshots } from '../../../../src/services/qa/screenshot-archive-service.js';

declareDimensions(
  'tests/unit/services/qa/screenshot-archive-service.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'structured envelope; CLI rendering is tested elsewhere' }]
);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-screenshots-'));
  roots.push(root);
  return root;
}

function write(filePath: string, content = 'img'): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

const FIXED_NOW = new Date('2026-01-02T03:04:05.678Z');
const FIXED_STAMP = '2026-01-02T03-04-05-678Z';

describe('(behavior) missing source and collision handling', () => {
  it('when the source directory is missing, should return a skipped envelope', () => {
    // given: a source directory path that does not exist
    // when: screenshots are archived with a fixed clock
    // then: the envelope records the skip, creates nothing and echoes the clock
    const root = makeRoot();
    const source = join(root, 'missing-src');
    const target = join(root, 'runtime', 'qa', 'screenshots');
    const envelope = archiveScreenshots({ sourceDir: source, targetDir: target, now: FIXED_NOW });
    expect(envelope).toEqual({
      scannedSource: resolve(source),
      targetDir: resolve(target),
      moved: [],
      skipped: [{ path: resolve(source), reason: 'source dir not found' }],
      targetContentsBefore: [],
      targetContentsAfter: [],
      archivedAt: FIXED_NOW.toISOString()
    });
    expect(existsSync(target)).toBe(false);
  });

  it('when a destination collides, should suffix the moved file with the ISO timestamp', () => {
    // given: a source screenshot whose basename already exists in the target
    // when: screenshots are archived with a fixed clock
    // then: the existing file stays and the new file lands with a timestamp suffix
    const root = makeRoot();
    const source = join(root, 'src');
    const target = join(root, 'out');
    write(join(source, 'shot.png'), 'new');
    write(join(target, 'shot.png'), 'old');
    const envelope = archiveScreenshots({ sourceDir: source, targetDir: target, now: FIXED_NOW });
    const expectedTo = join(resolve(target), `shot-${FIXED_STAMP}.png`);
    expect(envelope.moved).toEqual([{ from: join(resolve(source), 'shot.png'), to: expectedTo }]);
    expect(readFileSync(expectedTo, 'utf8')).toBe('new');
    expect(readFileSync(join(resolve(target), 'shot.png'), 'utf8')).toBe('old');
    expect(envelope.targetContentsBefore).toEqual(['shot.png']);
  });

  it('when a dotfile screenshot collides, should append the stamp without an extension', () => {
    // given: a source file named .png that collides in the target
    // when: screenshots are archived with a fixed clock
    // then: the destination is .png-<stamp> because the dot index is zero
    const root = makeRoot();
    const source = join(root, 'src');
    const target = join(root, 'out');
    write(join(source, '.png'), 'dot');
    write(join(target, '.png'), 'existing');
    const envelope = archiveScreenshots({ sourceDir: source, targetDir: target, now: FIXED_NOW });
    expect(envelope.moved[0]?.to).toBe(join(resolve(target), `.png-${FIXED_STAMP}`));
    expect(envelope.moved).toHaveLength(1);
  });

  it('when a multi-dot screenshot collides, should split on the last dot', () => {
    // given: a source file named shot.v2.png that collides in the target
    // when: screenshots are archived with a fixed clock
    // then: the stem keeps its earlier dot and the extension stays .png
    const root = makeRoot();
    const source = join(root, 'src');
    const target = join(root, 'out');
    write(join(source, 'shot.v2.png'), 'multi');
    write(join(target, 'shot.v2.png'), 'old');
    const envelope = archiveScreenshots({ sourceDir: source, targetDir: target, now: FIXED_NOW });
    expect(envelope.moved[0]?.to).toBe(join(resolve(target), `shot.v2-${FIXED_STAMP}.png`));
  });

  it('when the destination is an existing directory, should record a skip with the error message', () => {
    // given: a colliding screenshot whose timestamped destination is a directory
    // when: screenshots are archived with a fixed clock
    // then: the move fails into skipped with a non-empty reason and the source remains
    const root = makeRoot();
    const source = join(root, 'src');
    const target = join(root, 'out');
    write(join(source, 'shot.png'), 'new');
    write(join(target, 'shot.png'), 'old');
    mkdirSync(join(target, `shot-${FIXED_STAMP}.png`), { recursive: true });
    const envelope = archiveScreenshots({ sourceDir: source, targetDir: target, now: FIXED_NOW });
    expect(envelope.moved).toEqual([]);
    expect(envelope.skipped).toHaveLength(1);
    expect(envelope.skipped[0]?.path).toBe(join(resolve(source), 'shot.png'));
    expect(envelope.skipped[0]?.reason.length).toBeGreaterThan(0);
    expect(existsSync(join(source, 'shot.png'))).toBe(true);
  });

  it('when no clock is passed, should default archivedAt to the current time', () => {
    // given: a source screenshot and no now option
    // when: screenshots are archived
    // then: archivedAt is a parseable ISO timestamp and the file moves
    const root = makeRoot();
    const source = join(root, 'src');
    const target = join(root, 'out');
    write(join(source, 'only.png'));
    const envelope = archiveScreenshots({ sourceDir: source, targetDir: target });
    expect(Number.isNaN(Date.parse(envelope.archivedAt))).toBe(false);
    expect(envelope.moved).toHaveLength(1);
    expect(envelope.moved[0]?.to).toBe(join(resolve(target), 'only.png'));
  });
});

describe('(integration) directory scanning', () => {
  it('when scanning a source tree, should move only one-level screenshots and skip excluded dirs', () => {
    // given: top-level, nested, hidden, node_modules and target contents
    // when: screenshots are archived into a pre-existing target
    // then: only eligible screenshots move and excluded/nested images stay put
    const root = makeRoot();
    const source = join(root, 'proj');
    const target = join(source, 'shots');
    write(join(source, 'top.png'), '1');
    write(join(source, 'UP.JPG'), '2');
    write(join(source, 'mid.Jpeg'), '3');
    write(join(source, 'note.txt'), '4');
    write(join(source, 'sub', 'c.png'), '5');
    write(join(source, 'sub', 'deep', 'd.png'), '6');
    write(join(source, '.peaks', 'hidden.png'), '7');
    write(join(source, 'node_modules', 'dep.png'), '8');
    write(join(target, 'old.png'), '9');
    const envelope = archiveScreenshots({ sourceDir: source, targetDir: target, now: FIXED_NOW });
    expect(envelope.skipped).toEqual([]);
    expect(envelope.moved).toHaveLength(4);
    expect(envelope.moved.map((m) => basename(m.to)).sort()).toEqual([
      'UP.JPG',
      'c.png',
      'mid.Jpeg',
      'top.png'
    ]);
    for (const move of envelope.moved) {
      expect(existsSync(move.from)).toBe(false);
      expect(existsSync(move.to)).toBe(true);
    }
    expect(existsSync(join(source, 'sub', 'deep', 'd.png'))).toBe(true);
    expect(existsSync(join(source, 'note.txt'))).toBe(true);
    expect(existsSync(join(source, '.peaks', 'hidden.png'))).toBe(true);
    expect(existsSync(join(source, 'node_modules', 'dep.png'))).toBe(true);
    expect(existsSync(join(target, 'old.png'))).toBe(true);
    expect(envelope.targetContentsBefore).toEqual(['old.png']);
    expect([...envelope.targetContentsAfter].sort()).toEqual(
      ['UP.JPG', 'c.png', 'mid.Jpeg', 'old.png', 'top.png'].sort()
    );
  });

  it('when the target does not exist, should create it recursively and report empty before contents', () => {
    // given: a source screenshot and a nested target path that does not exist
    // when: screenshots are archived
    // then: the target is created and its after contents list the moved file
    const root = makeRoot();
    const source = join(root, 'src');
    const target = join(root, 'nested', 'runtime', 'qa', 'screenshots');
    write(join(source, 'new.jpeg'));
    const envelope = archiveScreenshots({ sourceDir: source, targetDir: target, now: FIXED_NOW });
    expect(envelope.targetContentsBefore).toEqual([]);
    expect(existsSync(target)).toBe(true);
    expect(envelope.targetContentsAfter).toEqual(['new.jpeg']);
    expect(envelope.moved[0]?.to).toBe(join(resolve(target), 'new.jpeg'));
  });
});

describe('(render) envelope shape', () => {
  it('when archiving succeeds, should expose the documented envelope keys', () => {
    // given: a single source screenshot and an existing target
    // when: screenshots are archived with a fixed clock
    // then: the envelope carries all documented keys and the fixed archivedAt
    const root = makeRoot();
    const source = join(root, 'src');
    const target = join(root, 'out');
    write(join(source, 'one.png'));
    const envelope = archiveScreenshots({ sourceDir: source, targetDir: target, now: FIXED_NOW });
    expect(Object.keys(envelope).sort()).toEqual([
      'archivedAt',
      'moved',
      'scannedSource',
      'skipped',
      'targetContentsAfter',
      'targetContentsBefore',
      'targetDir'
    ]);
    expect(envelope.scannedSource).toBe(resolve(source));
    expect(envelope.targetDir).toBe(resolve(target));
    expect(envelope.archivedAt).toBe(FIXED_NOW.toISOString());
    expect(Object.keys(envelope.moved[0] ?? {}).sort()).toEqual(['from', 'to']);
  });
});
