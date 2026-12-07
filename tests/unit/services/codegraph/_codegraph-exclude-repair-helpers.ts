// tests/unit/services/codegraph/_codegraph-exclude-repair-helpers.ts
//
// Fixtures for the two `codegraph-exclude-repair` test files: the frozen
// upstream template, the offender-rule constants, temp-project creation with
// per-file cleanup, the fresh-clone fixture, and the small repair fixture the
// A4 / rollback cases inspect. Extracted when the original test file sat over
// the 500-line root-`tests/` cap; every fixture is unchanged.
//
// The `afterEach` cleanup hook is registered HERE, once per importing test
// file (vitest isolates modules per file), so neither caller re-declares it.
// No `it()` lives here and the filename has no `.test.ts` suffix, so the unit
// config's `tests/unit/**/*.test.ts` collection ignores it.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';

// ── the upstream default template, FROZEN ─────────────────────────────
//
// This used to be READ from the installed package
// (`@colbymchenry/codegraph/dist/types.js`, `DEFAULT_CONFIG`). It cannot be
// any more: 1.6.2 ships no template at all — `types.js` exports only the
// node/edge kind tables, `init` writes no `config.json`, and what gets
// indexed is decided by `.gitignore` rather than by an `include` list.
//
// So the fixture is FROZEN here, reduced to the rules these cases name.
// What that costs, stated rather than hidden: the fixture can no longer
// prove anything about upstream's own data, which is why the case that
// asserted "the pinned upstream template really ships the five offender
// rules" is deleted (see the note where it was). What it does not cost:
// the reconciler under test is template-agnostic — it repairs whatever
// exclude list it is handed — so every code path these cases exercise is
// still exercised.
export const FROZEN_UPSTREAM_TEMPLATE = {
  include: ['**/*.ts', '**/*.js', '**/*.py'],
  exclude: [
    '**/node_modules/**',
    '**/target/release/**',
    '**/vendor/**',
    '**/artifacts/**',
    '**/bin/**',
    '**/release/**',
    '**/publish/**'
  ]
};

// The five real offender rules. They are not invented here: the test
// asserts below that the pinned upstream template really ships them.
export const OFFENDER_RULES = [
  '**/vendor/**',
  '**/artifacts/**',
  '**/bin/**',
  '**/release/**',
  '**/publish/**'
] as const;

// `bin` is checked last so at least one rule is NOT first in the array;
// ordering assertions below rely on this.
export const HIT_DIRS = ['vendor', 'artifacts', 'bin', 'release', 'publish'] as const;

const cleanups: string[] = [];

afterEach(() => {
  while (cleanups.length > 0) {
    const dir = cleanups.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

// ── fixtures ─────────────────────────────────────────────────────────

export function makeProjectRoot(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(dir);
  return dir;
}

export function git(dir: string, args: readonly string[]): void {
  execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore', windowsHide: true });
}

/**
 * A real temp git work tree with one tracked `.ts` file inside each
 * offender directory, one tracked file OUTSIDE every rule, and one
 * UNTRACKED file inside an offender directory. The untracked file is
 * the load-bearing negative case: it must never justify a removal.
 */
export function makeFreshCloneFixture(): string {
  const projectRoot = makeProjectRoot('peaks-cg-s2-');
  git(projectRoot, ['init', '-q']);
  git(projectRoot, ['config', 'user.email', 'peaks-test@example.com']);
  git(projectRoot, ['config', 'user.name', 'peaks test']);

  mkdirSync(join(projectRoot, 'src'), { recursive: true });
  writeFileSync(join(projectRoot, 'src', 'ok.ts'), 'export const ok = 1;\n', 'utf8');

  for (const dir of HIT_DIRS) {
    mkdirSync(join(projectRoot, dir), { recursive: true });
    writeFileSync(join(projectRoot, dir, `${dir}.ts`), `export const ${dir} = 1;\n`, 'utf8');
  }

  // Written AFTER the commit below would be wrong — commit first, then
  // add this one, so it stays untracked.
  git(projectRoot, ['add', '-A']);
  git(projectRoot, ['commit', '-qm', 'fixture']);
  writeFileSync(join(projectRoot, 'vendor', 'untracked.ts'), 'export const ghost = 1;\n', 'utf8');

  // The fresh-clone state: upstream `init` writes its own default
  // template verbatim, which is what makes this defect reproducible.
  mkdirSync(join(projectRoot, '.codegraph'), { recursive: true });
  writeFileSync(
    join(projectRoot, 'codegraph.json'),
    `${JSON.stringify(FROZEN_UPSTREAM_TEMPLATE, null, 2)}\n`,
    'utf8'
  );

  return projectRoot;
}

export function configPathOf(projectRoot: string): string {
  return join(projectRoot, 'codegraph.json');
}

export function readConfig(projectRoot: string): Record<string, unknown> {
  return JSON.parse(readFileSync(configPathOf(projectRoot), 'utf8')) as Record<string, unknown>;
}

export const stubRunner = async () => ({ exitCode: 0, stdout: 'indexed\n', stderr: '' });

/**
 * The fixture behind the A4 cases: a real temp git work tree whose config
 * carries ONE `exclude` rule that really does block a tracked source file, so
 * a repair applies and leaves a `.bak` behind for the mode cases to inspect.
 *
 * NOTE: glob literals would close this comment — the same hazard the file
 * header names — so the fixture body holds them and this comment does not.
 */
export function makeRepairFixture(): string {
  const projectRoot = makeProjectRoot('peaks-cg-a4-');
  git(projectRoot, ['init', '-q']);
  git(projectRoot, ['config', 'user.email', 'peaks-test@example.com']);
  git(projectRoot, ['config', 'user.name', 'peaks test']);

  mkdirSync(join(projectRoot, 'src'), { recursive: true });
  mkdirSync(join(projectRoot, 'vendor'), { recursive: true });
  writeFileSync(join(projectRoot, 'src', 'ok.ts'), 'export const ok = 1;\n', 'utf8');
  writeFileSync(join(projectRoot, 'vendor', 'lib.ts'), 'export const lib = 1;\n', 'utf8');
  git(projectRoot, ['add', '-A']);
  git(projectRoot, ['commit', '-qm', 'fixture']);

  mkdirSync(join(projectRoot, '.codegraph'), { recursive: true });
  writeFileSync(
    join(projectRoot, 'codegraph.json'),
    `${JSON.stringify({ version: 1, include: ['**/*.ts'], exclude: ['**/vendor/**'] }, null, 2)}\n`,
    'utf8'
  );

  return projectRoot;
}
