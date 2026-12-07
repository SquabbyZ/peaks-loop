// src/services/codegraph/codegraph-exclude-glob.ts
//
// Glob matching for the codegraph exclude reconciler, delegated to
// `picomatch` — the same engine upstream uses. Split out of
// `codegraph-exclude-reconciler.ts`, which re-exports this module's public
// surface.

import picomatch, { type Matcher } from 'picomatch';

import { normalizePath } from '../../shared/path-utils.js';

// ─────────────────────────────────────────────────────────────────────
// Glob matching — delegated to `picomatch`, the same engine upstream uses
//
// Upstream `@colbymchenry/codegraph` matches its `exclude` / `include`
// globs with `picomatch.isMatch(path, pattern, { dot: true })`.
//
// This module used to re-implement that matcher by hand, covering only
// `**`, `*` and `?`. That was a silent-failure generator: the hand-rolled
// version returned `false` for every *extended* glob (`{a,b}`, `[abc]`,
// `!(...)`), so a config carrying `**/{release,artifacts}/**` was
// reconciled as clean while the gap was still there — `init` and
// `repair-exclude` reported success over an incomplete index, which is
// the exact failure this mechanism exists to prevent. The generated
// regexes were also superlinear in the number of `**/` segments.
//
// So the matcher IS picomatch now: promoted from a transitive dependency
// of `@colbymchenry/codegraph` to a direct one, pinned to the version
// already in the tree (4.0.4). No new install weight, no fork of the
// semantics, and no way to drift from upstream again.
//
// `dot: true` keeps upstream's semantics: `*` and `?` also match a
// leading `.`.
//
// NOTE: this delegation was differential-tested against the previous
// implementation over every git-tracked file in this repo x every rule
// of both the upstream 99-rule default template and this repo's config,
// with zero disagreements on the vocabulary the old matcher supported —
// the only differences being the extended globs it used to get wrong.
//
// One side effect of the delegation had to be repaired right after it
// shipped: `picomatch('')` throws, so a config carrying `"exclude": [""]`
// made the whole reconciliation throw, and `peaks codegraph status`
// turned that into `[WARN] … not evaluated` with exit 0 — a silent false
// pass over a real index gap, which is precisely what this module exists
// to prevent. Empty / whitespace-only rules are now skipped before
// compilation (`isUnmatchableRule`), so no single junk entry can mask the
// verdict of the other rules.
// ─────────────────────────────────────────────────────────────────────

const PICOMATCH_OPTIONS = { dot: true } as const;

type CompiledGlob = {
  readonly pattern: string;
  readonly match: Matcher;
};

// `picomatch(glob, options)` parses the glob once and returns a reusable
// matcher. Compiling per rule (not per file x rule) is what keeps a
// reconciliation over N files x M rules linear in N.
function compileGlob(pattern: string): CompiledGlob {
  return { pattern, match: picomatch(pattern, PICOMATCH_OPTIONS) };
}

// A rule that carries no glob at all — empty or whitespace-only — cannot
// name a project-relative source path, so it is skipped instead of
// compiled.
//
// Why this guard exists (regression introduced by the very commit that
// delegated matching to picomatch): `picomatch('')` THROWS
// ("Expected pattern to be a non-empty string"). A config carrying
// `"exclude": [""]` therefore aborted the whole reconciliation, and the
// consumers degraded that throw into a silent false pass — `status`
// printed `[WARN] codegraph exclude integrity not evaluated` and left
// the exit code at 0 while tracked source files were still excluded.
// Skipping the rule is semantically exact (it matches nothing) and keeps
// every OTHER rule's verdict, so one junk entry can never mask a real
// gap. `picomatch('   ')` does not throw; it simply matches no real path,
// so dropping it is a no-op with the same outcome.
function isUnmatchableRule(pattern: string): boolean {
  return pattern.trim().length === 0;
}

// Compile a rule list, dropping the rules that cannot match anything.
function compileRules(patterns: readonly string[]): readonly CompiledGlob[] {
  return patterns.filter((pattern) => !isUnmatchableRule(pattern)).map(compileGlob);
}

// Does `filePath` match `pattern` under the same rules upstream uses?
// Exported so the test suite can pin the glob semantics directly,
// including the negative case: the artifacts rule must NOT match
// `src/artifactsman/foo.ts`.
//
// Total by construction: an unmatchable rule answers `false` rather than
// throwing, so no caller can be turned into a false pass by one junk
// entry in the config. For every non-empty pattern the answer is the
// picomatch answer, unchanged.
export function matchesCodegraphGlob(filePath: string, pattern: string): boolean {
  if (isUnmatchableRule(pattern)) {
    return false;
  }

  return compileGlob(pattern).match(normalizePath(filePath));
}

// A rule list compiled ONCE, ready to be tested against many paths.
//
// Why this exists (perf audit S10, measured): `matchesCodegraphGlob`
// compiles its pattern on EVERY call, so a caller that tests one candidate
// against M rules pays M `picomatch` parses per candidate — and, where the
// candidate loop re-tests the whole list (as the include normalizer does),
// the cost is quadratic in the rule count: 0.25 ms at 32 rules, 234 ms at
// 32,000. The exclude reconciler has always compiled per rule rather than
// per (file x rule); this is that same pattern, exposed as a value so a
// caller holding a rule list can reuse it instead of re-parsing.
//
// Semantics are EXACTLY `matchesCodegraphGlob`'s, rule for rule: an
// unmatchable (empty/whitespace) rule is dropped before compiling and
// therefore matches nothing, and the path is normalized the same way.
export type CompiledCodegraphGlobs = {
  readonly matchesAny: (filePath: string) => boolean;
};

export function compileCodegraphGlobs(patterns: readonly string[]): CompiledCodegraphGlobs {
  const rules = compileRules(patterns);

  return {
    matchesAny: (filePath: string): boolean => {
      const normalizedPath = normalizePath(filePath);
      return rules.some((rule) => rule.match(normalizedPath));
    }
  };
}

// The reconciler's own pure filtering uses the same compiled rule list.
// Exported for that module only; it is not part of the public surface the
// reconciler re-exports.
export { compileRules };
