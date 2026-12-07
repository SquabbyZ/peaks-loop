/**
 * `.husky/coverage-ratchet/report.mjs` — the coverage REPORT: the command that produces it, and the
 * reader that decides whether it may be believed. PURE apart from `readSummary` taking text
 * rather than a path, so a unit test can hand it a fixture without a file or a measurement.
 *
 * ONE SUBJECT, TWO HALVES. The argv below and the reader are the same fact — "what this
 * report is" — kept in one module so the population cannot be spelled twice and drift. The
 * glob is `POPULATION_GLOB`; the floor artifact's own `population` field is VALIDATED against
 * it on every run rather than trusted, and the measuring expression is the same glob spelled
 * RELATIVE TO THE REPOSITORY ROOT (`measureArgs`), so the expression and the reader agree by
 * construction rather than by coincidence.
 *
 * WHY THIS MODULE OWNS ITS OWN MEASUREMENT RATHER THAN REUSING THE REMOVED ONE. The
 * repository's strict 100% instrument, `scripts/coverage-c8.mjs`, was removed on 2026-10-17
 * (backlog §13.4 rule 2) and this paragraph is kept, past-tensed, because it is the record of
 * a choice that still governs: this gate was never a weakened copy of that one, and the
 * numbers below are the reason. While it existed, its exit was always non-zero, so a caller
 * could not tell "the bar was not met" from "instrumentation never fired"; and its `--src=`
 * sweep was the whole project, so it dragged `dist/**` and `.peaks/**` into a denominator that
 * was then thrown away. This ratchet owns its own measurement instead, scoped to `src/**` by
 * the expression below.
 *
 * THE TWO METHODS PRODUCE DIFFERENT QUANTITIES, AND THE NUMBERS ARE NOT INTERCHANGEABLE. This is
 * what the removal leaves behind: anyone who remembers a coverage number from the removed path
 * must not read it as this floor's. Measured 2026-10-16: the removed path's `src`-only
 * denominator was 185,914 lines (≈88 % of `src`'s physical lines, because V8 line ranges span the
 * blank and comment lines inside a function); this path's is 42,397 executable line ENTRIES over
 * the same 1,243 files (a multi-line statement is one entry). So a percentage from one is not
 * comparable to a percentage from the other, and this module is the only place that defines which
 * one the floor's number is on.
 *
 * VITEST'S ENTRY IS SPAWNED AS ITS `.mjs`, NOT THROUGH `node_modules/.bin`. The `.bin` shim
 * is a `.cmd` on Windows, which Node >= 20 will not spawn without `shell: true`, and
 * `shell: true` concatenates argv unescaped — the landmine the removed instrument's
 * `--temp-directory=` / `--reports-dir=` / `--src=` arguments documented at length. The JS
 * entry needs no shim and no shell.
 *
 * FAIL CLOSED ON EVERY DEGENERATE REPORT: absent, empty, unparseable, no `total` row, no numeric
 * `total.lines.pct`, a percentage outside [0, 100], no file rows, or ANY file row outside the
 * population. A report that is missing or partial is not a report of zero coverage, and "nothing was
 * measured" may never share an output with "coverage held".
 */

import { relative, resolve } from 'node:path';
import picomatch from 'picomatch';

/**
 * The population, as a NAME: the `population` field the floor artifact records, and the directory
 * the reader below tests each row against.
 *
 * IT IS STILL NOT THE WHOLE MEASURING EXPRESSION — see `measureArgs`, which prefixes it with `./`
 * so vitest resolves it against the config root. It stays the bare glob because the tracked
 * artifact and the reader's directory derivation are both built from this spelling, so there is
 * still exactly one place the population is written down and no second name to drift away from it.
 */
export const POPULATION_GLOB = 'src/**';

/** Where the measuring command writes, and the reader reads. One fact, one spelling. */
const REPORTS_DIR = 'coverage';

/** The report this ratchet reads, repo-relative. */
export const SUMMARY_PATH = `${REPORTS_DIR}/coverage-summary.json`;

/** A path as `/`-separated, so a Windows-native row and a POSIX one compare the same. */
const posix = (path) => path.split('\\').join('/');

/** The placeholder both halves of the probe below are built from. Named once. */
const PROBE = '__ratchet_probe__';

/**
 * Whether `pattern` tells the population apart from the leak: it must match a ROOT-RELATIVE
 * `src/<file>` candidate and must NOT match a root-relative `packages/<pkg>/src/<file>` one.
 *
 * THE MATCHER IS VITEST'S OWN, AND THAT IS WHY THE PROBES ARE ROOT-RELATIVE. Vitest 5 compiles
 * `coverage.include` with `picomatch(include, { dot: true, ignore: exclude })` — ANCHORED at the
 * start of the candidate, with no `contains` — and calls it on `relative(root, filename)`, so the
 * candidate is `src/a.ts`, never `<root>/src/a.ts` (`@vitest/coverage-v8` `isIncluded`). An
 * absolute pattern therefore matches no candidate at all, which is the empty population this
 * module was repaired for; the probe below reproduces both facts.
 *
 * WHAT ACTUALLY KEEPS THE POPULATION HONEST IS THE READER, not this function: `underPopulation`
 * refuses any row outside `src/` and `unaccountedProblem` refuses a report accounting for fewer
 * rows than the floor records. This is the redundant composition-time backstop that refuses a
 * pattern which would empty or widen the population.
 *
 * `PURE`: two `picomatch` calls, no filesystem, no spawn.
 */
export function discriminates(pattern) {
  const isMatch = picomatch(pattern, { dot: true });
  return (
    isMatch(`src/${PROBE}.ts`) === true && isMatch(`packages/${PROBE}/src/${PROBE}.ts`) === false
  );
}

/** The include the measurement passes to vitest, relative to its working directory. */
const INCLUDE = `./${POPULATION_GLOB}`;

/** The measuring command, composed once. The include is fixed, so the array is too. */
const MEASURE_ARGS = Object.freeze([
  'run',
  '--coverage',
  `--coverage.include=${INCLUDE}`,
  '--coverage.reporter=json-summary',
  '--coverage.reporter=text-summary',
  `--coverage.reportsDirectory=${REPORTS_DIR}`
]);

/**
 * The measuring command's arguments, after the vitest entry. They carry no root: the include is
 * RELATIVE TO THE WORKING DIRECTORY, so the caller must run vitest with that directory set to the
 * repository root. `.husky/coverage-ratchet.mjs` does — it spawns vitest with `cwd: ROOT`.
 *
 * `--coverage.include` IS THE WHOLE POPULATION EXPRESSION, and it is what puts an UNTESTED file
 * under `src/` in the denominator: vitest 5's v8 provider merges a zero-coverage entry for every
 * file matching `include` that no test touched (provider.js: "Include untested files when all
 * tests were run" — guarded by `options.include != null`). That is the property that makes a new,
 * untested module a MEASURABLE drop. It is the successor to vitest 3's `coverage.all`, which no
 * longer exists — asserting `coverage.all` here would assert an option the runner ignores.
 *
 * THE EXPRESSION IS ROOT-RELATIVE, AND THAT IS THE WHOLE OF THE POPULATION FIX. Vitest 5 resolves
 * `coverage.include` in two places, and both are relative to the config root: the untested-file
 * glob runs with `cwd: root` (`getUntestedFilesByRoot`), and the per-file test compiles the
 * pattern WITHOUT `contains` and hands it `relative(root, filename)` (`isIncluded`). An ABSOLUTE
 * include therefore matches NO file at all — measured on vitest 5.1.2: `D:/…/src/**` produced a
 * `coverage-summary.json` with zero file rows and `Unknown%`, while `./src/**` produced 1855 rows,
 * every one under `<root>/src`. Because the matcher is anchored, `./src/**` also does not admit a
 * `packages/<pkg>/src` candidate.
 *
 * THE ROOT-ANCHORING THIS MODULE USED TO PERFORM IS OBSOLETE, and the paragraph is kept so nobody
 * reintroduces it. An absolute expression was once required to defeat vitest 4's `contains: true`
 * matcher; vitest 5 abandoned that matcher, and with it the reason to compose an absolute pattern.
 * That is exactly why the old expression measured nothing. What still keeps the population honest
 * is the READER: `underPopulation` refuses a row outside `src/` and `unaccountedProblem` refuses a
 * subset, on every run, for every report. `discriminates` above is the redundant composition-time
 * backstop, and it runs here on the one fixed include.
 *
 * THERE IS NO `--coverage.exclude`. The population is a property of the expression rather than a
 * maintained list; an exclude naming `packages/**` would be a second place it is written down.
 */
export function measureArgs() {
  if (!discriminates(INCLUDE)) {
    throw new TypeError(
      `the coverage include ${JSON.stringify(INCLUDE)} does not discriminate: it must match ` +
        'src/<file> and must NOT match packages/<pkg>/src/<file> when vitest matches it against a ' +
        'root-relative candidate. An expression that fails either half measures a population other ' +
        'than src/** — the defect this module was repaired for — so it is refused rather than used.'
    );
  }
  return MEASURE_ARGS;
}

/**
 * Whether one report row is inside the population.
 *
 * `path.relative` rather than a string prefix, so the answer does not depend on how the
 * report spells the root: a forward-slash key, a backslash key, a trailing separator and an
 * already-relative key all normalise to the same relative path. A row whose relative path
 * starts with `..` is outside, and is refused with both paths named so a root mismatch is
 * unmistakable rather than mysterious.
 *
 * The population's directory is derived from the glob here rather than restated: `src/**` -> `src`.
 */
function underPopulation(key, root) {
  const rel = posix(relative(root, resolve(root, key)));
  const dir = POPULATION_GLOB.replace(/\/\*\*$/, '');
  return rel === dir || rel.startsWith(`${dir}/`);
}

/**
 * Read the report. Returns `{ problem, files, linesPct, foreign }`.
 *
 * `files` is ALWAYS a NUMBER — the count of file rows — so a caller can interpolate it into a
 * sentence. It was an array on one early return path, which made the population line print
 * `packages/x.ts file(s)` on exactly the refusal an operator most needs to read; every return path
 * now agrees.
 *
 * `problem` is `null` only when the report is complete, parseable and entirely inside the
 * population; every other shape names what was wrong. `foreign` carries the offending rows so
 * a caller can print them instead of saying "something was wrong somewhere".
 */
export function readSummary(text, { root }) {
  const empty = { problem: null, files: 0, linesPct: null, foreign: [] };
  if (typeof text !== 'string' || text.trim() === '') {
    return { ...empty, problem: 'is empty or unreadable' };
  }
  let document;
  try {
    document = JSON.parse(text);
  } catch (err) {
    const first = String(err.message).split('\n')[0];
    return { ...empty, problem: `is not parseable JSON (${first})` };
  }
  if (document === null || typeof document !== 'object' || Array.isArray(document)) {
    const what =
      document === null ? 'null' : Array.isArray(document) ? 'an array' : typeof document;
    return { ...empty, problem: `is ${what}, not a JSON object` };
  }
  const rows = Object.keys(document).filter((key) => key !== 'total');
  // Every refusal below carries the ROW COUNT THE REPORT ACTUALLY HAD. Reporting 0 while rows are
  // present would say "nothing was measured" about a report that did measure something, which is the
  // one sentence this file may never print wrongly.
  const withRows = (problem, extra = {}) => ({ ...empty, problem, files: rows.length, ...extra });
  const total = document.total;
  if (total === null || typeof total !== 'object') {
    return withRows('has no `total` row');
  }
  const linesPct = total.lines === undefined || total.lines === null ? null : total.lines.pct;
  if (typeof linesPct !== 'number' || !Number.isFinite(linesPct)) {
    return withRows('has no numeric `total.lines.pct`');
  }
  // Bounded like the floor's own percentage. An unbounded one is asymmetric with `floorProblems`
  // and lets a nonsense report (`pct: 1000`) read HELD against any floor.
  if (linesPct < 0 || linesPct > 100) {
    return withRows(`reports a percentage of ${linesPct}, outside [0, 100]`, { linesPct });
  }
  if (rows.length === 0) {
    return withRows('lists no file rows, so nothing was measured', { linesPct });
  }
  const foreign = rows.filter((key) => !underPopulation(key, root));
  if (foreign.length > 0) {
    return {
      problem:
        `measures ${foreign.length} file(s) OUTSIDE ${POPULATION_GLOB} (of ${rows.length} rows), ` +
        'so its total is not the population this floor is recorded over',
      files: rows.length,
      linesPct,
      foreign
    };
  }
  return { problem: null, files: rows.length, linesPct, foreign: [] };
}
