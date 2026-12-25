// tests/unit/scripts/skill-block-sync.test.ts
//
// The canonical skill blocks under `config/skill-blocks/` are synced into the
// real skills tree by `scripts/sync-skill-blocks.mjs`. This file drives the
// shipped script as a subprocess over the repository and over throwaway
// fixtures: drift is reported, `--write` repairs only the blocks, a second run
// is a no-op, and a missing marker or heading fails closed without writing.
//
// Dimensions: behavior (drift/repair/no-op/fail-closed), integration (the real
// repository tree, fixture subprocesses), render (deterministic concise report
// shape), a11y (human-readable diagnostics and exit codes).

import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const SCRIPT = join(REPO_ROOT, 'scripts', 'sync-skill-blocks.mjs');
const CANONICAL_DIR = join(REPO_ROOT, 'config', 'skill-blocks');

declareDimensions('tests/unit/scripts/skill-block-sync.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const HYGIENE = readFileSync(join(CANONICAL_DIR, 'loop-hygiene.md'), 'utf8');
const CONCURRENCY = readFileSync(join(CANONICAL_DIR, 'concurrency.md'), 'utf8');

const CLEAN_ALPHA = [
  '# Alpha Skill',
  '',
  'Intro line that must stay.',
  '',
  HYGIENE,
  'Middle paragraph that must stay.',
  '',
  CONCURRENCY,
  '## Next section',
  '',
  'Tail line that must stay.',
  ''
].join('\n');

const CLEAN_BEE = ['# Bee Skill', '', HYGIENE, '## Workflow', '', 'Bee tail.', ''].join('\n');

interface Fixture {
  readonly root: string;
  readonly alphaPath: string;
  readonly beePath: string;
}

const temps: string[] = [];

afterEach(() => {
  for (const root of temps.splice(0)) rmSync(root, { recursive: true, force: true });
});

function runSync(args: readonly string[]): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', windowsHide: true });
}

function makeFixture(alpha = CLEAN_ALPHA, bee = CLEAN_BEE): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'peaks-skill-blocks-'));
  temps.push(root);
  cpSync(CANONICAL_DIR, join(root, 'config', 'skill-blocks'), { recursive: true });
  const alphaPath = join(root, 'skills', 'peaks-alpha', 'SKILL.md');
  const beePath = join(root, 'skills', 'bee', 'peaks-rd', 'SKILL.md');
  mkdirSync(dirname(alphaPath), { recursive: true });
  mkdirSync(dirname(beePath), { recursive: true });
  writeFileSync(alphaPath, alpha, 'utf8');
  writeFileSync(beePath, bee, 'utf8');
  return { root, alphaPath, beePath };
}

function driftHygiene(text: string): string {
  return text.replace(
    '## Loop hygiene (every turn — MANDATORY)',
    '## Loop hygiene (every turn — DRIFTED)'
  );
}

function driftConcurrency(text: string): string {
  return text.replace(
    'Parallel units are read-only unless the task says otherwise.',
    'Parallel units are read-write.'
  );
}

// ── behavior: drift, repair, idempotence, fail-closed ───────────────────────

describe('Scenario: behavior — drift is detected, repaired, and never written on error', () => {
  it(
    'when a skill block drifts, should report it as drift and leave the file unchanged',
    () => {
      // given: an alpha skill whose loop-hygiene and concurrency blocks were altered
      // when: the checker runs against the fixture in --check mode
      // then: it exits 1, names the file and both blocks, and does not write the file
      const fixture = makeFixture(driftConcurrency(driftHygiene(CLEAN_ALPHA)));
      const before = readFileSync(fixture.alphaPath, 'utf8');

      const result = runSync(['--check', '--project', fixture.root]);

      expect(result.status).toBe(1);
      expect(result.stdout).toContain(
        'DRIFT skills/peaks-alpha/SKILL.md (loop-hygiene, concurrency)'
      );
      expect(readFileSync(fixture.alphaPath, 'utf8')).toBe(before);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when --write repairs drifted blocks, should match canonical and be idempotent',
    () => {
      // given: alpha drifted in both blocks and the nested bee skill drifted in loop-hygiene
      // when: --write runs, then --check, then a second --write
      // then: the first write restores clean bytes, check passes, and the second write changes nothing
      const fixture = makeFixture(
        driftHygiene(driftConcurrency(CLEAN_ALPHA)),
        driftHygiene(CLEAN_BEE)
      );

      const first = runSync(['--write', '--project', fixture.root]);
      expect(first.status).toBe(0);
      expect(first.stdout).toContain(
        'UPDATED skills/peaks-alpha/SKILL.md (loop-hygiene, concurrency)'
      );
      expect(first.stdout).toContain('UPDATED skills/bee/peaks-rd/SKILL.md (loop-hygiene)');
      expect(readFileSync(fixture.alphaPath, 'utf8')).toBe(CLEAN_ALPHA);
      expect(readFileSync(fixture.beePath, 'utf8')).toBe(CLEAN_BEE);

      const check = runSync(['--check', '--project', fixture.root]);
      expect(check.status).toBe(0);
      expect(check.stdout).toBe('sync-skill-blocks: ok\n');

      const second = runSync(['--write', '--project', fixture.root]);
      expect(second.status).toBe(0);
      expect(second.stdout).toBe('sync-skill-blocks: no changes\n');
      expect(readFileSync(fixture.alphaPath, 'utf8')).toBe(CLEAN_ALPHA);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when only the blocks drift, should preserve surrounding prose byte-for-byte',
    () => {
      // given: a skill with unique text before the hygiene block, between the blocks, and after the next heading
      // when: --write repairs drifted blocks
      // then: every surrounding line survives intact and only the two block regions change
      const original = [
        '# Custom Skill',
        '',
        'Before block text.',
        '',
        HYGIENE,
        'Between block text.',
        '',
        CONCURRENCY,
        '## Kept heading',
        '',
        'After block text.',
        ''
      ].join('\n');
      const fixture = makeFixture(driftConcurrency(driftHygiene(original)));

      const result = runSync(['--write', '--project', fixture.root]);

      expect(result.status).toBe(0);
      const written = readFileSync(fixture.alphaPath, 'utf8');
      expect(written).toBe(original);
      expect(written).toContain('Before block text.');
      expect(written).toContain('Between block text.');
      expect(written).toContain('After block text.');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when a loop-hygiene end marker is missing, should fail closed without writing any file',
    () => {
      // given: alpha is missing its loop-hygiene end marker while the bee skill has a repairable drift
      // when: --write runs
      // then: it exits 1, names the missing marker, and writes neither file
      const missingEnd = CLEAN_ALPHA.replace('<!-- /peaks:loop-hygiene -->\n', '');
      const fixture = makeFixture(missingEnd, driftHygiene(CLEAN_BEE));
      const beeBefore = readFileSync(fixture.beePath, 'utf8');

      const result = runSync(['--write', '--project', fixture.root]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        'ERROR skills/peaks-alpha/SKILL.md: missing loop-hygiene end marker'
      );
      expect(readFileSync(fixture.alphaPath, 'utf8')).toBe(missingEnd);
      expect(readFileSync(fixture.beePath, 'utf8')).toBe(beeBefore);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when a loop-hygiene start marker is missing, should fail closed',
    () => {
      // given: alpha's loop-hygiene start marker was renamed away so only the end marker remains
      // when: --check runs
      // then: it exits 1 and names the missing start marker
      const missingStart = CLEAN_ALPHA.replace(
        '<!-- peaks:loop-hygiene —',
        '<!-- peaks:hygiene-removed —'
      );
      const fixture = makeFixture(missingStart);

      const result = runSync(['--check', '--project', fixture.root]);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        'ERROR skills/peaks-alpha/SKILL.md: missing loop-hygiene start marker'
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when a top-level skill has no concurrency heading, should fail closed',
    () => {
      // given: an alpha skill whose concurrency section was removed entirely
      // when: --check and --write run
      // then: both exit 1 naming the missing heading, and the file is not rewritten
      const withoutHeading = CLEAN_ALPHA.replace(CONCURRENCY, '');
      const fixture = makeFixture(withoutHeading);

      const check = runSync(['--check', '--project', fixture.root]);
      expect(check.status).toBe(1);
      expect(check.stderr).toContain(
        'ERROR skills/peaks-alpha/SKILL.md: missing concurrency heading'
      );

      const write = runSync(['--write', '--project', fixture.root]);
      expect(write.status).toBe(1);
      expect(readFileSync(fixture.alphaPath, 'utf8')).toBe(withoutHeading);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

// ── integration: the real tree and fixture boundaries ────────────────────────

describe('Scenario: integration — the repository tree matches its canonical blocks', () => {
  it(
    'when the repository is checked, should exit 0',
    () => {
      // given: the repository's skills tree and config/skill-blocks canonical sources
      // when: the sync checker runs in its default --check mode with the default project root
      // then: every block matches and the process exits cleanly with no stderr
      const result = runSync(['--check']);

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toBe('sync-skill-blocks: ok\n');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when a clean fixture has a nested bee skill without concurrency, should accept it',
    () => {
      // given: a clean fixture whose nested bee skill carries only the loop-hygiene block
      // when: --check runs
      // then: the concurrency rule applies only to top-level peaks-* skills and the check exits 0
      const fixture = makeFixture();

      const result = runSync(['--check', '--project', fixture.root]);

      expect(result.status).toBe(0);
      expect(result.stdout).toBe('sync-skill-blocks: ok\n');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

// ── render: deterministic, concise report shape ──────────────────────────────

describe('Scenario: render — drift reports are sorted, relative, and repeatable', () => {
  it(
    'when two files drift, should print the same sorted report on every run',
    () => {
      // given: alpha drifted in both blocks and the bee skill drifted in loop-hygiene
      // when: --check runs twice
      // then: both runs emit the identical two-line report sorted by relative path
      const fixture = makeFixture(
        driftHygiene(driftConcurrency(CLEAN_ALPHA)),
        driftHygiene(CLEAN_BEE)
      );

      const first = runSync(['--check', '--project', fixture.root]);
      const second = runSync(['--check', '--project', fixture.root]);

      const expected = [
        'DRIFT skills/bee/peaks-rd/SKILL.md (loop-hygiene)',
        'DRIFT skills/peaks-alpha/SKILL.md (loop-hygiene, concurrency)',
        ''
      ].join('\n');
      expect(first.stdout).toBe(expected);
      expect(second.stdout).toBe(expected);
      expect(first.stderr).toBe('');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

// ── a11y: readable diagnostics and exit codes ───────────────────────────────

describe('Scenario: a11y — failures name the file and the reason in plain words', () => {
  it(
    'when a drifted file is reported, should name the file and list the drifted blocks',
    () => {
      // given: an alpha skill whose concurrency block drifted
      // when: --check runs
      // then: the diagnostic names the file and block kind and exits 1
      const fixture = makeFixture(driftConcurrency(CLEAN_ALPHA));

      const result = runSync(['--check', '--project', fixture.root]);

      expect(result.status).toBe(1);
      expect(result.stdout).toContain('DRIFT skills/peaks-alpha/SKILL.md (concurrency)');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'when a heading is missing, should explain the error on stderr and keep stdout empty',
    () => {
      // given: an alpha skill whose concurrency heading is absent
      // when: --check runs
      // then: stderr explains the missing heading with the relative path, stdout stays empty, and exit is 1
      const fixture = makeFixture(CLEAN_ALPHA.replace(CONCURRENCY, ''));

      const result = runSync(['--check', '--project', fixture.root]);

      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain(
        'ERROR skills/peaks-alpha/SKILL.md: missing concurrency heading'
      );
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});
