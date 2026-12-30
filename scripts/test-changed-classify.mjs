#!/usr/bin/env node
/**
 * scripts/test-changed-classify.mjs — the pure classifier behind `test-changed.mjs`.
 * Pure in / pure out (no fs/spawn/process/env) so a rule is an arm; the fs/git facts are the
 * OPTIONS `baselineContentMoved` / `skillQualityBaselineContentMoved`. The guard tier is an ADDITION to a mapping, never a substitute for the unmapped→full backstop; since slice v0.3 it is DIFF-TRIGGERED only (R1/R2/R3), and `subset()` unions it into no verdict. THE MODULE STAYS DEPENDENCY-FREE: seven test arms plant a COPY of this file in a temp dir and import it, so a relative import would break every one of them.
 */
/** Full-suite triggers: a path no `src/<area>` rule can reach. `/^\.peaks\//` stays broad because
 *  real `.peaks/` files ARE read off the working tree by tests, so a blanket exemption would skip them. */
export const FULL_FALLBACK_TRIGGERS = Object.freeze([
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^vitest\.config\.ts$/,
  /^tsconfig\.json$/,
  /^scripts\//,
  /^\.gitattributes$/,
  /^\.claude\//,
  /^\.peaks\//,
  /^\.github\//,
  /^\.husky\//
]);

/** The published baseline artifacts — the paths the broad `.peaks/` trigger must not catch. */
export const BASELINE_REL = '.peaks/lint/gate-baseline.json';
export const SKILL_QUALITY_BASELINE_REL = '.peaks/lint/skill-quality-baseline.json';

/** The file that DEFINES the censused population; R3 pins this path so a MOVE is a red arm. */
export const CENSUS_POLICY_REL = 'src/services/scan/file-size-policy.ts';

/** Paths the broad triggers catch but that do NOT mean "run the whole suite" — exact match only.
 *  Not a 0-test exemption: R1 reads each artifact's contents and falls to `baseline-inert`. */
export const FULL_FALLBACK_EXEMPT = Object.freeze([BASELINE_REL, SKILL_QUALITY_BASELINE_REL]);

/** Root config → the test that reads it; unioned into a subset only (`scripts/config-reader-map.mjs`). */
export const CONFIG_READER_MAP = Object.freeze({
  __proto__: null,
  '.gitignore': ['tests/unit/workspace/top-level-change-id-guard.test.ts'],
  'pnpm-workspace.yaml': ['tests/unit/scripts/packages-build-prerequisite.test.ts']
});
export const configReaderHits = (entries) =>
  entries.flatMap((entry) => CONFIG_READER_MAP[entry.path] ?? []);

/** The whole-tree population guards: R2/R3 reach them when the diff triggers that rule. */
export const STANDARDS_GUARD_PATH = 'tests/unit/standards/';

/** The gate-artifact guard suite beside it — R1's second member. */
export const LINT_GUARD_PATH = 'tests/unit/lint/';

/** `skills/**`, both READMEs, `docs/**` and `CHANGELOG.md` select the skills tier: area `skills`. */
export const DOC_SKILLS_AREA = /^(?:skills\/|docs\/|README(?:-en)?\.md$|CHANGELOG\.md$)/;

/**
 * R1's guard suites — the two DIRECTORIES that guard the gate artifact, selected only when the
 * artifact's content actually moved. A tree-subject guard suite living anywhere else belongs HERE. */
export const GATE_GUARD_SUITES = Object.freeze([STANDARDS_GUARD_PATH, LINT_GUARD_PATH]);

/** R1's guard suites for the skill-quality baseline — the three tests that read the repo artifact
 *  off disk (`evolution-skill-validation` writes only a temp fixture, so it is not here). */
export const SKILL_QUALITY_GUARD_SUITES = Object.freeze([
  'tests/unit/skills/peaks-maker-skill-quality-baseline.test.ts',
  'tests/unit/skills/peaks-canvas-skills.test.ts',
  'tests/unit/skills/peaks-front-door-census.test.ts'
]);

/** The ROOT of `tests/unit/` as a SELECTOR; `scripts/test-changed-root-tier.mjs` expands it by rule.
 *  Not unioned into every subset (v0.3): root files run when edited directly or on the full fallback. */
export const ROOT_TIER_SELECTOR = 'tests/unit/*.test.ts';

/** git statuses that change the file POPULATION, not one file's contents. `T`/`U`/`X`/`B` are
 *  deliberately NOT here: the census is a STRING-ONLY path/extension predicate with no `lstat`.
 *  A census that starts consulting `lstat`, or a letter that adds/removes paths, invalidates this set. */
export const FILE_SET_STATUSES = Object.freeze(['A', 'D', 'R', 'C']);

/** A `full` verdict, so the reasons that reach the whole suite share one shape. */
const full = (code, reasons) => ({ mode: 'full', paths: [], code, reasons });

/** A `subset` verdict — deduped only; the guard tier is diff-triggered, never unioned here. */
function subset(paths, code, reasons) {
  return { mode: 'subset', paths: [...new Set(paths)], code, reasons };
}

/** Does this status change the file POPULATION? An UNREADABLE status fails CLOSED as a population
 *  change: "nothing to check" is the false-green class this module closes. `T` is not in the set. */
export function isPopulationChange(status) {
  return status === '' || FILE_SET_STATUSES.includes(status);
}

/** One entry per path, statuses UNIONED — not first-wins. The runner feeds staged and unstaged
 *  entries, so one path can arrive as `M` in the index and `D` on disk; a path is a file-set
 *  change if ANY occurrence carries a file-set status. The letter is upper-cased; `''` when unreadable. */
export function mergeEntries(diffEntries) {
  const byPath = new Map();
  for (const entry of diffEntries ?? []) {
    const path = typeof entry?.path === 'string' ? entry.path.trim() : '';
    if (path === '') continue;
    const status = (String(entry?.status ?? '').trim()[0] ?? '').toUpperCase();
    const previous = byPath.get(path);
    if (previous === undefined) byPath.set(path, { status, path });
    else if (isPopulationChange(status)) previous.status = status;
  }
  return [...byPath.values()];
}

/** `git diff --name-status -z` stdout → `{ status, path }` entries. THE `-z` IS PART OF THE CONTRACT:
 *  without it git C-quotes non-ASCII/control bytes, the quoted string matches no anchored trigger, and
 *  the suite is silently dropped. A record is `STATUS\0path\0`, or `STATUS\0old\0new\0` for `R`/`C`.
 *  Text carrying no NUL yields no entry, so the diff reads unmapped and the whole suite runs. */
export function parseNameStatus(stdout) {
  const fields = String(stdout ?? '').split('\0');
  const entries = [];
  for (let cursor = 0; cursor < fields.length && fields[cursor] !== '';) {
    const status = fields[cursor].trim().charAt(0).toUpperCase();
    const count = status === 'R' || status === 'C' ? 2 : 1;
    if (cursor + count >= fields.length) break;
    for (let n = 1; n <= count; n += 1) entries.push({ status, path: fields[cursor + n] });
    cursor += count + 1;
  }
  return entries;
}

/** The artifact minus the `generatedAt` line; CRLF is normalized because autocrlf can differ by `\r` alone. */
export function withoutGeneratedAt(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .filter((line) => !/"generatedAt"\s*:/.test(line))
    .join('\n');
}

/**
 * Classify a diff into what the suite should run.
 *
 * @param {ReadonlyArray<{ status?: string, path?: string }>} diffEntries
 * @param {{ baselineContentMoved?: boolean, skillQualityBaselineContentMoved?: boolean }} [options]
 *   the fs/git facts the classifier cannot compute; omitted FAILS CLOSED as "moved", because a
 *   content change must not cost 0 tests.
 * @returns {{ mode: 'full' | 'none' | 'subset', paths: string[], code: string, reasons: string[] }}
 *   `code` is the machine-readable verdict; `mode` alone conflates the two fulls, so an arm proving
 *   either by asserting only `mode` is vacuous.
 */
export function classifyChanged(diffEntries = [], options = {}) {
  const baselineContentMoved = options.baselineContentMoved !== false;
  const skillQualityMoved = options.skillQualityBaselineContentMoved !== false;
  const entries = mergeEntries(diffEntries);

  if (entries.length === 0) {
    return full('empty-diff', [
      'no changed paths — an empty diff proves nothing, so the whole suite runs'
    ]);
  }

  const triggering = fullFallbackHits(entries);
  if (triggering.length > 0) {
    return full('trigger', [
      `config/infrastructure path (${triggering.map((entry) => entry.path).join(', ')}) — its blast radius is not inferable from a file list, so the whole suite runs`
    ]);
  }

  const mapped = new Set();
  const reasons = [];
  pickTestFiles(entries, mapped, reasons);
  pickSrcAreas(entries, mapped, reasons);
  const guards = populationGuards(entries, baselineContentMoved, skillQualityMoved, reasons);

  // THE NET IS DECIDED ON THE MAPPING ALONE. The population guards are unioned in below
  // (`[...mapped, ...guards]`), never here: while the guards fed the net, any A/D/R/C (or any diff
  // touching the baseline) made this branch unreachable and `A README.md` selected 13 guard files.
  if (mapped.size === 0) {
    if (!entries.every((entry) => FULL_FALLBACK_EXEMPT.includes(entry.path))) {
      return full('unmapped', [
        'nothing in the diff maps to a test path — so the whole suite runs'
      ]);
    }
    if (!exemptBaselineMoved(entries, baselineContentMoved, skillQualityMoved)) {
      return baselineInert(entries);
    }
    return subset(guards, 'r1-readers', reasons);
  }

  return subset([...mapped, ...guards, ...configReaderHits(entries)], 'subset', reasons);
}

/** Did any exempt baseline IN THIS DIFF move content? Untouched baselines do not vote: the runner
 *  answers `true` for an absent path, so a global OR of both options would read it as moved. */
const exemptBaselineMoved = (entries, baselineContentMoved, skillQualityMoved) =>
  (entries.some((e) => e.path === BASELINE_REL) && baselineContentMoved) ||
  (entries.some((e) => e.path === SKILL_QUALITY_BASELINE_REL) && skillQualityMoved);

/** The changed paths whose blast radius this mapping declines to infer. */
function fullFallbackHits(entries) {
  return entries.filter(
    (entry) =>
      !FULL_FALLBACK_EXEMPT.includes(entry.path) &&
      FULL_FALLBACK_TRIGGERS.some((re) => re.test(entry.path))
  );
}

/** A changed test file is its own selection: run the file the diff touched. `D` is SKIPPED — a
 *  deleted path can never be a runnable test, and `D tests/**` counted as `mapped` would keep the
 *  unmapped→full-suite backstop silent for the whole diff. */
function pickTestFiles(entries, picked, reasons) {
  for (const entry of entries) {
    if (!/^tests\/.+\.test\.ts$/.test(entry.path) || entry.status === 'D') continue;
    picked.add(entry.path);
    reasons.push(`${entry.status || 'M'} ${entry.path} — the test file itself changed`);
  }
}

/** `tests/unit/` directories no `src` area can reach, each with the reason it is a DECISION. The two triggers (`publish`, `scripts`) are per-path; the rest are reached only when nothing else maps. */
export const UNREACHABLE_UNIT_DIRS = Object.freeze([
  { dir: 'scripts', reason: 'subject is scripts/** — a FULL_FALLBACK_TRIGGER' },
  { dir: 'publish', reason: 'subject is package.json#files + .github/workflows — both triggers' },
  { dir: 'vendor', reason: 'packages/*/src/vendor/**; full only if nothing else maps' },
  { dir: '_samples', reason: 'unit collection excludes it; only CI `pnpm test:e2e` runs it' },
  { dir: '_setup', reason: 'the test harness itself; full only if nothing else maps' },
  { dir: 'benchmarks', reason: 'benchmarks/** has no src/ area; full only if nothing else maps' }
]);

/** `src/<dir>/…` → `tests/unit/<dir>` for EVERY directory segment: the top-level rule UNIONED with
 *  each deeper segment. Existence is the runner's fs fact. A `Set` carries membership and an array
 *  carries ORDER; an `includes` scan here would make the walk quadratic. */
function pickSrcAreas(entries, picked, reasons) {
  const seen = new Set();
  const areas = [];
  for (const entry of entries) {
    const segments = DOC_SKILLS_AREA.test(entry.path) ? ['src', 'skills'] : entry.path.split('/');
    if (segments[0] !== 'src' || segments.length < 2) continue;
    for (const area of [segments[1], ...segments.slice(2, -1)]) {
      if (seen.has(area)) continue;
      seen.add(area);
      areas.push(area);
    }
  }
  if (areas.length > 0) {
    for (const area of areas) {
      // vitest path filters: the directory itself, and its trailing-slash spelling.
      picked.add(`tests/unit/${area}`);
      picked.add(`tests/unit/${area}/`);
    }
    reasons.push(`${areas.join(', ')} → tests/unit/<area> (skills = docs/skills tier)`);
    return;
  }
  if (entries.some((entry) => entry.path.startsWith('src/'))) {
    picked.add('tests/unit');
    reasons.push('a src/ path with no area segment → tests/unit');
  }
}

/** R1 + R2 + R3 — the diffs that genuinely reach the guard tier (the tier is diff-triggered). */
function populationGuards(entries, baselineContentMoved, skillQualityMoved, reasons) {
  const guards = new Set();

  const baselineTouched = entries.some((entry) => entry.path === BASELINE_REL);
  if (baselineTouched && baselineContentMoved) {
    for (const suite of GATE_GUARD_SUITES) guards.add(suite);
    reasons.push(
      `${BASELINE_REL} changed — the suites that guard it are ${GATE_GUARD_SUITES.join(', ')}; a new guard suite must be named in GATE_GUARD_SUITES`
    );
  }

  const skillQualityTouched = entries.some((entry) => entry.path === SKILL_QUALITY_BASELINE_REL);
  if (skillQualityTouched && skillQualityMoved) {
    for (const suite of SKILL_QUALITY_GUARD_SUITES) guards.add(suite);
    reasons.push(
      `${SKILL_QUALITY_BASELINE_REL} changed — the suites that guard it are ${SKILL_QUALITY_GUARD_SUITES.join(', ')}; a new guard suite must be named in SKILL_QUALITY_GUARD_SUITES`
    );
  }

  if (entries.some((entry) => entry.path === CENSUS_POLICY_REL)) {
    guards.add(STANDARDS_GUARD_PATH);
    reasons.push(
      `${CENSUS_POLICY_REL} changed — it DEFINES the censused population (FILE_SIZE_SCOPE_DIRS / FILE_SIZE_SCOPE_EXTENSIONS), so the population guards must see it`
    );
  }

  const population = entries.filter((entry) => isPopulationChange(entry.status));
  if (population.length > 0) {
    guards.add(STANDARDS_GUARD_PATH);
    reasons.push(
      `file set changed (${population.map((entry) => `${entry.status || '?'} ${entry.path}`).join(', ')}) — the population guards in ${STANDARDS_GUARD_PATH} must see it`
    );
  }

  return [...guards];
}

/** The diff's only content is the baseline's `generatedAt` stamp, which no guard can observe.
 *  0 tests is the correct answer and is SAID OUT LOUD by the runner. The one path to `mode: 'none'`;
 *  every case the runner cannot read (missing blob/worktree, git failure) reads as content moved. */
function baselineInert(entries) {
  return {
    mode: 'none',
    paths: [],
    code: 'baseline-inert',
    reasons: [
      `every changed path is an exempt baseline (${entries.map((entry) => entry.path).join(', ')}) whose content did not move — only its generatedAt stamp did, which no test can observe; 0 test files, said out loud rather than run`
    ]
  };
}
