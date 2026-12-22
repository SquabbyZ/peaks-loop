// tests/unit/services/migrate-skill-name/migrate-skill-name-service.test.ts
//
// Coverage for the migrate-skill-name core service: runtime walk, skip rules,
// dry-run/apply rewrites, JSON validation and surfaced errors.
//
// Dimensions covered: behavior, integration, render, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  migrateSkillName,
  shouldSkip,
  walkRuntimeFiles
} from '../../../../src/services/migrate-skill-name/migrate.js';
import { MigrateResultSchema } from '../../../../src/services/migrate-skill-name/schema.js';

declareDimensions('tests/unit/services/migrate-skill-name/migrate-skill-name-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const fsState = vi.hoisted(() => ({ failReadPart: '' }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const wrapped = (path: unknown, ...args: unknown[]): unknown => {
    if (fsState.failReadPart.length > 0 && String(path).includes(fsState.failReadPart)) {
      throw new Error('simulated read failure');
    }
    return (actual.readFileSync as (p: unknown, ...rest: unknown[]) => unknown)(path, ...args);
  };
  return { ...actual, readFileSync: wrapped as unknown as typeof actual.readFileSync };
});

const roots: string[] = [];

afterEach(() => {
  fsState.failReadPart = '';
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-migrate-skill-name-'));
  roots.push(root);
  return root;
}

function writeFileAt(root: string, rel: string, content: string): string {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

describe('Scenario: behavior — rewrite counters and idempotence', () => {
  it('when dry-running against runtime files, should count would-be edits without writing', () => {
    // given: runtime json+md files containing key-value and slash mentions
    // when: migrateSkillName runs with apply false
    // then: counters report every match but disk content and modifiedFiles stay untouched
    const root = makeProject();
    const jsonPath = writeFileAt(
      root,
      '.peaks/_runtime/s1/req.json',
      JSON.stringify({ skill: 'peaks-code', note: 'run /peaks-code now', again: '/peaks-code' })
    );
    const mdPath = writeFileAt(root, '.peaks/_runtime/s1/notes.md', 'Use /peaks-code please');
    const beforeJson = readFileSync(jsonPath, 'utf8');
    const beforeMd = readFileSync(mdPath, 'utf8');

    const result = migrateSkillName({
      projectRoot: root,
      from: 'peaks-code',
      to: 'peaks-dev',
      apply: false
    });

    expect(result.ok).toBe(true);
    expect(result.scannedFiles).toBe(2);
    expect(result.modifiedFiles).toBe(0);
    expect(result.keyValueReplacements).toBe(1);
    expect(result.stringReplacements).toBe(3);
    expect(result.errors).toEqual([]);
    expect(result.skipped).toEqual(['.peaks/memory', '.peaks/skills/.system/bees']);
    expect(readFileSync(jsonPath, 'utf8')).toBe(beforeJson);
    expect(readFileSync(mdPath, 'utf8')).toBe(beforeMd);
  });

  it('when applying, should rewrite both patterns and be idempotent on a second run', () => {
    // given: a runtime json file holding both patterns
    // when: migrateSkillName applies once and then runs again with the same from
    // then: the first run rewrites and counts, the second run reports zero changes
    const root = makeProject();
    const jsonPath = writeFileAt(
      root,
      '.peaks/_runtime/s1/req.json',
      '{\n  "skill" : "peaks-code",\n  "run": "/peaks-code"\n}\n'
    );

    const first = migrateSkillName({
      projectRoot: root,
      from: 'peaks-code',
      to: 'peaks-dev',
      apply: true
    });

    expect(first.ok).toBe(true);
    expect(first.modifiedFiles).toBe(1);
    expect(first.keyValueReplacements).toBe(1);
    expect(first.stringReplacements).toBe(1);
    expect(readFileSync(jsonPath, 'utf8')).toBe(
      '{\n  "skill": "peaks-dev",\n  "run": "/peaks-dev"\n}\n'
    );

    const second = migrateSkillName({
      projectRoot: root,
      from: 'peaks-code',
      to: 'peaks-dev',
      apply: true
    });
    expect(second.ok).toBe(true);
    expect(second.modifiedFiles).toBe(0);
    expect(second.keyValueReplacements).toBe(0);
    expect(second.stringReplacements).toBe(0);
  });

  it('when from contains regex metacharacters, should only rewrite the literal name', () => {
    // given: content with a literal dot name and a near-miss wildcard candidate
    // when: migrateSkillName runs with from peaks.code
    // then: the literal name is rewritten and the near-miss is left alone
    const root = makeProject();
    const mdPath = writeFileAt(
      root,
      '.peaks/_runtime/s1/note.md',
      'old=/peaks.code near=/peaksXcode skill "skill": "peaks.code"'
    );

    const result = migrateSkillName({
      projectRoot: root,
      from: 'peaks.code',
      to: 'peaks.new',
      apply: true
    });

    expect(result.ok).toBe(true);
    expect(result.stringReplacements).toBe(1);
    expect(result.keyValueReplacements).toBe(1);
    expect(readFileSync(mdPath, 'utf8')).toBe(
      'old=/peaks.new near=/peaksXcode skill "skill": "peaks.new"'
    );
  });

  it('when apply is on but content is unchanged, should not bump modifiedFiles', () => {
    // given: a runtime file with no mention of the from name
    // when: migrateSkillName runs with apply true
    // then: no write happens and modifiedFiles stays zero
    const root = makeProject();
    writeFileAt(root, '.peaks/_runtime/s1/plain.md', 'nothing to see here');

    const result = migrateSkillName({
      projectRoot: root,
      from: 'old-skill',
      to: 'new-skill',
      apply: true
    });

    expect(result.ok).toBe(true);
    expect(result.modifiedFiles).toBe(0);
    expect(result.keyValueReplacements).toBe(0);
    expect(result.stringReplacements).toBe(0);
  });
});

describe('Scenario: behavior — skip rules and runtime walking', () => {
  it('when a path sits under a skip directory, shouldSkip should return true', () => {
    // given: a project root with memory and bee manifest paths
    // when: shouldSkip is queried for each candidate
    // then: skip dirs are true and runtime paths are false
    const root = makeProject();
    expect(shouldSkip(root, join(root, '.peaks', 'memory', 'a.md'))).toBe(true);
    expect(
      shouldSkip(root, join(root, '.peaks', 'skills', '.system', 'bees', 'old', 'manifest.json'))
    ).toBe(true);
    expect(shouldSkip(root, join(root, '.peaks', '_runtime', 's1', 'req.json'))).toBe(false);
  });

  it('when runtime files include a skipped subtree, should skip it without opening or erroring', () => {
    // given: an invalid JSON file under a nested memory path inside runtime
    // when: migrateSkillName scans and applies
    // then: the skipped file is not parsed, so no error is surfaced
    const root = makeProject();
    const skipped = writeFileAt(
      root,
      '.peaks/_runtime/sub/.peaks/memory/broken.json',
      '{ not valid json'
    );
    const kept = writeFileAt(root, '.peaks/_runtime/sub/keep.md', '/old-skill');
    writeFileAt(root, '.peaks/_runtime/sub/bypass.json', '{"skill":"old-skill"}');

    const result = migrateSkillName({
      projectRoot: root,
      from: 'old-skill',
      to: 'new-skill',
      apply: true
    });

    expect(result.ok).toBe(true);
    expect(result.scannedFiles).toBe(3);
    expect(result.modifiedFiles).toBe(2);
    expect(readFileSync(skipped, 'utf8')).toBe('{ not valid json');
    expect(readFileSync(kept, 'utf8')).toBe('/new-skill');
    expect(result.errors).toEqual([]);
  });

  it('when walking with a missing root, should return an empty list', () => {
    // given: a temp path with no _runtime directory
    // when: walkRuntimeFiles is called
    // then: it returns an empty array
    const root = makeProject();
    expect(walkRuntimeFiles(join(root, '.peaks', '_runtime'))).toEqual([]);
  });

  it('when walking a populated root, should recurse and return only json and md files', () => {
    // given: a runtime tree with nested json, md, and non-matching extensions
    // when: walkRuntimeFiles is called
    // then: only json and md paths are returned, including nested ones
    const root = makeProject();
    const a = writeFileAt(root, '.peaks/_runtime/s1/a.json', '{}');
    const b = writeFileAt(root, '.peaks/_runtime/s1/nested/b.md', '# hi');
    writeFileAt(root, '.peaks/_runtime/s1/ignore.txt', 'x');
    writeFileAt(root, '.peaks/_runtime/s1/ignore.yaml', 'x');

    const files = walkRuntimeFiles(join(root, '.peaks', '_runtime'));

    expect(files.sort()).toEqual([a, b].sort());
  });
});

describe('Scenario: integration — invalid JSON and unreadable files are surfaced', () => {
  it('when a runtime json file is unparseable, should record an invalid JSON error and continue', () => {
    // given: one broken json file (without the from name) and one good markdown file
    // when: migrateSkillName scans the tree
    // then: the broken file is reported and ok flips to false while the other file is processed
    const root = makeProject();
    const broken = writeFileAt(root, '.peaks/_runtime/s1/broken.json', '{ broken');
    const good = writeFileAt(root, '.peaks/_runtime/s1/good.md', '/old-skill');

    const result = migrateSkillName({
      projectRoot: root,
      from: 'old-skill',
      to: 'new-skill',
      apply: true
    });

    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain(`${broken}: invalid JSON:`);
    expect(result.modifiedFiles).toBe(1);
    expect(readFileSync(good, 'utf8')).toBe('/new-skill');
  });

  it('when a runtime file cannot be read, should record a read failure and continue', () => {
    // given: a runtime file whose read is made to throw, plus a normal file
    // when: migrateSkillName scans the tree
    // then: the read failure is surfaced and the remaining file still migrates
    const root = makeProject();
    const unreadable = writeFileAt(root, '.peaks/_runtime/s1/unreadable.json', '{"skill":"old"}');
    const good = writeFileAt(root, '.peaks/_runtime/s1/good.md', 'old /old');
    fsState.failReadPart = 'unreadable.json';

    const result = migrateSkillName({ projectRoot: root, from: 'old', to: 'new', apply: true });
    fsState.failReadPart = '';

    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([`${unreadable}: read failed: simulated read failure`]);
    expect(result.modifiedFiles).toBe(1);
    expect(readFileSync(good, 'utf8')).toBe('old /new');
  });

  it('when an applied json rewrite would become invalid JSON, should refuse to write and record an error', () => {
    // given: a valid json file and a target name containing a quote
    // when: migrateSkillName applies the rewrite
    // then: post-edit validation fails, the original file is preserved and ok is false
    const root = makeProject();
    const jsonPath = writeFileAt(root, '.peaks/_runtime/s1/req.json', '{"skill":"old"}');

    const result = migrateSkillName({
      projectRoot: root,
      from: 'old',
      to: 'bad"name',
      apply: true
    });

    expect(result.ok).toBe(false);
    expect(result.modifiedFiles).toBe(0);
    expect(result.keyValueReplacements).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain(`${jsonPath}: `);
    expect(readFileSync(jsonPath, 'utf8')).toBe('{"skill":"old"}');
  });
});

describe('Scenario: render — structured result shape', () => {
  it('when migrating, should return a result matching the published schema', () => {
    // given: a small runtime tree with one migratable markdown file
    // when: migrateSkillName runs
    // then: MigrateResultSchema parses the result and all expected keys are present
    const root = makeProject();
    writeFileAt(root, '.peaks/_runtime/s1/note.md', '/old');
    const result = migrateSkillName({ projectRoot: root, from: 'old', to: 'new', apply: false });

    const parsed = MigrateResultSchema.safeParse(result);
    expect(parsed.success).toBe(true);
    expect(Object.keys(result).sort()).toEqual([
      'errors',
      'keyValueReplacements',
      'modifiedFiles',
      'ok',
      'scannedFiles',
      'skipped',
      'stringReplacements'
    ]);
    expect(existsSync(join(root, '.peaks', '_runtime', 's1', 'note.md'))).toBe(true);
  });

  it('when apply is true, should persist only the mutated files on disk', () => {
    // given: one file needing change and one untouched
    // when: migrateSkillName applies
    // then: the changed file shows both rewrites and the untouched file is unchanged
    const root = makeProject();
    const changed = writeFileAt(root, '.peaks/_runtime/s1/change.md', '"skill": "old" and /old');
    const same = writeFileAt(root, '.peaks/_runtime/s1/same.md', 'steady');

    const result = migrateSkillName({ projectRoot: root, from: 'old', to: 'new', apply: true });

    expect(result.modifiedFiles).toBe(1);
    expect(readFileSync(changed, 'utf8')).toBe('"skill": "new" and /new');
    expect(readFileSync(same, 'utf8')).toBe('steady');
  });
});

describe('Scenario: a11y — operator-readable error messages', () => {
  it('when read fails, should name the file and reason in the error entry', () => {
    // given: a runtime file selected for simulated read failure
    // when: migrateSkillName runs
    // then: the error string includes the absolute path and read-failed phrasing
    const root = makeProject();
    const target = writeFileAt(root, '.peaks/_runtime/s1/nope.md', '/old');
    fsState.failReadPart = 'nope.md';

    const result = migrateSkillName({ projectRoot: root, from: 'old', to: 'new', apply: false });
    fsState.failReadPart = '';

    expect(result.errors[0]).toBe(`${target}: read failed: simulated read failure`);
    expect(result.ok).toBe(false);
  });

  it('when post-edit validation fails, should explain the validation failure without claiming success', () => {
    // given: a json file whose rewritten content would be invalid
    // when: migrateSkillName applies
    // then: the error mentions the file and modifiedFiles stays zero
    const root = makeProject();
    writeFileAt(root, '.peaks/_runtime/s1/req.json', '{"skill":"old"}');

    const result = migrateSkillName({
      projectRoot: root,
      from: 'old',
      to: 'bad"name',
      apply: true
    });

    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatch(/req\.json: /);
    expect(result.modifiedFiles).toBe(0);
  });
});
