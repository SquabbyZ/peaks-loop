/**
 * tests/unit/scripts/_test-changed-classify-helpers.ts
 *
 * Shared scaffolding for the split classifier suite: the module loader, the verdict types the
 * `.mjs` carries no `.d.mts` for, and the case tables every split file keys its arms to.
 * Extracted so five files share ONE definition rather than five copies of a path or a fixture.
 * Not a suite: vitest collects only `*.test.ts`.
 *
 * The module is loaded through `pathToFileURL` because `scripts/*.mjs` carries no `.d.mts`, and
 * the point of the module is that it is importable at all (the idiom
 * `tests/unit/scripts/test-changed-git-env.test.ts` uses for its sibling scripts).
 */

import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const REPO_ROOT = resolve(__dirname, '..', '..', '..');
export const MODULE_REL = 'scripts/test-changed-classify.mjs';
export const MODULE_URL = pathToFileURL(join(REPO_ROOT, MODULE_REL)).href;

export type Entry = { status?: string; path?: string };

export type Plan = {
  mode: 'full' | 'none' | 'subset';
  paths: string[];
  code: string;
  reasons: string[];
};

export type ClassifyModule = {
  BASELINE_REL: string;
  CENSUS_POLICY_REL: string;
  FILE_SET_STATUSES: readonly string[];
  FULL_FALLBACK_EXEMPT: readonly string[];
  FULL_FALLBACK_TRIGGERS: readonly RegExp[];
  GATE_GUARD_SUITES: readonly string[];
  LINT_GUARD_PATH: string;
  ROOT_TIER_SELECTOR: string;
  SKILL_QUALITY_BASELINE_REL: string;
  SKILL_QUALITY_GUARD_SUITES: readonly string[];
  STANDARDS_GUARD_PATH: string;
  classifyChanged(
    entries: readonly Entry[],
    options?: { baselineContentMoved?: boolean; skillQualityBaselineContentMoved?: boolean }
  ): Plan;
  isPopulationChange(status: string): boolean;
  mergeEntries(entries: readonly Entry[]): Array<{ status: string; path: string }>;
  parseNameStatus(stdout: string): Array<{ status: string; path: string }>;
  withoutGeneratedAt(text: string): string;
};

export async function loadModule(): Promise<ClassifyModule> {
  return (await import(MODULE_URL)) as ClassifyModule;
}

/** The guard DIRECTORIES R1 selects when the baseline artifact's content moves. */
export const guardSuitesOf = (mod: ClassifyModule) => [...mod.GATE_GUARD_SUITES];

// ---------------------------------------------------------------------------
// the case tables. Paths are LITERALS on purpose — they are facts about the tree the gate
// classifies, not members of a constant this file could pin against itself. Everything the
// module OWNS (the guard paths, the status set, the trigger list) is read from the module
// instead, so a re-spelling of a rule cannot slip past an arm.
// ---------------------------------------------------------------------------

/**
 * §0's table: diffs reaching NO mapping — no `src/<area>`, no changed test file. Two rows MOVED to
 * `test-changed-config-path-triggers.test.ts`: `.github/**`/`.husky/**` are triggers now, and two
 * unmapped paths take their place. Each ran the FULL suite at HEAD and chose 13 guard files while
 * the guards fed the mapping; the `M` row is §0's control — not file-set, so it never moved.
 */
export const UNMAPPED_DIFFS: ReadonlyArray<readonly [string, string]> = [
  ['A', 'LICENSE'],
  ['A', '.changeset/config.json'],
  ['M', 'schemas/approval-record.schema.json'],
  ['A', '.editorconfig'],
  ['D', 'SECURITY.md'],
  ['D', 'tests/unit/x.test.ts'],
  ['M', 'README.zh-CN.md'],
  // The other paths §0 measured as outside the trigger list: neither a full-suite trigger nor
  // an area mapping, so each is exactly the shape the backstop exists for.
  ['A', '.npmrc'],
  ['M', 'eslint.config.js'],
  ['M', 'pnpm-workspace.yaml'],
  ['M', '.gitignore']
];

/** One representative path per trigger; this slice's two config paths are tabled in a sibling. */
export const TRIGGER_CASES: readonly string[] = [
  'package.json',
  'pnpm-lock.yaml',
  'vitest.config.ts',
  'tsconfig.json',
  'scripts/test-changed.mjs',
  '.claude/settings.json',
  '.peaks/standards/typescript/testing.md'
];

/** The statuses that change the file POPULATION — one arm each, as AC2 asks. */
export const FILE_SET_CASES: ReadonlyArray<readonly [string, string]> = [
  ['A', 'src/services/distribution/added-runner.ts'],
  ['D', 'src/services/distribution/deleted-runner.ts'],
  ['R', 'src/services/distribution/renamed-runner.ts'],
  ['C', 'src/services/distribution/copied-runner.ts']
];

/** A gated path in a mapped area — the control the guards are an ADDITION to. */
export const MAPPED_CONTENT_ONLY: Entry = {
  status: 'M',
  path: 'src/services/distribution/mcp-install-runner.ts'
};
