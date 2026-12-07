import {
  PRE_POST_DIFF_ADDITIONS_ONLY,
  PRE_POST_DIFF_DRIFT_DETECTED,
  PRE_POST_DIFF_NO_DRIFT,
  PRE_POST_DIFF_VERDICT_MARKER
} from './final-review-contract.js';
import { delta, renderFileList, renderNameList } from './pre-post-diff-render.js';
import { TEST_FILE_GLOBS } from './pre-post-diff-surface.js';
import type { ExportEntry } from './pre-post-diff-scan.js';

/** The measured surfaces the artifact renders. */
export interface ArtifactSurface {
  readonly baseLabel: string;
  readonly baseRef: string;
  readonly headSha: string;
  readonly testFilesBefore: readonly string[];
  readonly testFilesAfter: readonly string[];
  readonly addedTestFiles: readonly string[];
  readonly removedTestFiles: readonly string[];
  readonly testCasesBefore: number;
  readonly testCasesAfter: number;
  readonly sourceFilesBefore: readonly string[];
  readonly sourceFilesAfter: readonly string[];
  readonly addedSourceFiles: readonly string[];
  readonly removedSourceFiles: readonly string[];
  readonly exportsBefore: number;
  readonly exportsAfter: number;
  readonly addedExports: readonly ExportEntry[];
  readonly removedExports: readonly ExportEntry[];
}

interface Deltas {
  readonly testCases: number;
  readonly testFiles: number;
  readonly sourceFiles: number;
  readonly exportStatements: number;
}

const SHORT_SHA_LEN = 8;

function deltas(surface: ArtifactSurface): Deltas {
  return {
    testCases: surface.testCasesAfter - surface.testCasesBefore,
    testFiles: surface.testFilesAfter.length - surface.testFilesBefore.length,
    sourceFiles: surface.sourceFilesAfter.length - surface.sourceFilesBefore.length,
    exportStatements: surface.exportsAfter - surface.exportsBefore
  };
}

/**
 * Every entry here is a NET LOSS, and the list is exhaustive over the counted
 * quantities: a negative delta that has no entry would let the verdict say
 * "nothing was removed" directly above a count that says otherwise. Both rules
 * favour UNDER-reporting: an offsetting add/remove pair is a MOVE, not a
 * deletion, so the net delta decides; and an unresolved name is still a loss
 * (`export {}` binds nothing to name), so it is reported as a count.
 */
function buildRemovals(surface: ArtifactSurface): string[] {
  const d = deltas(surface);
  const removals: string[] = [];
  if (surface.removedExports.length > 0) {
    removals.push(`${String(surface.removedExports.length)} export name(s)`);
  } else if (d.exportStatements < 0) {
    removals.push(
      `${String(-d.exportStatements)} export statement(s) (the removed names could not be resolved — an \`export {}\` list or a deleted module)`
    );
  }
  if (d.sourceFiles < 0) removals.push(`${String(-d.sourceFiles)} source file(s)`);
  if (d.testFiles < 0) removals.push(`${String(-d.testFiles)} test file(s)`);
  if (d.testCases < 0) {
    removals.push(
      `${String(-d.testCases)} test case declaration line(s) (\`it(\` / \`test(\` — a data-driven rewrite such as \`it.each(\` lowers this line count without losing a case, so confirm it is a loss before treating it as one)`
    );
  }
  return removals;
}

function computeChanged(surface: ArtifactSurface): number {
  const d = deltas(surface);
  return (
    surface.addedExports.length +
    surface.removedExports.length +
    Math.abs(d.sourceFiles) +
    Math.abs(d.testFiles) +
    Math.abs(d.testCases) +
    Math.abs(d.exportStatements)
  );
}

function renderVerdict(
  surface: ArtifactSurface,
  removals: readonly string[],
  changed: number
): string {
  if (changed === 0) {
    return `${PRE_POST_DIFF_VERDICT_MARKER}${PRE_POST_DIFF_NO_DRIFT} — the test file count, the test case count, the source file count, the top-level export statement count and the export name set are all IDENTICAL before and after.`;
  }
  if (removals.length === 0) {
    return `${PRE_POST_DIFF_VERDICT_MARKER}${PRE_POST_DIFF_ADDITIONS_ONLY} — the structural surface grew and nothing was removed; the deltas above are the whole change.`;
  }
  return `${PRE_POST_DIFF_VERDICT_MARKER}${PRE_POST_DIFF_DRIFT_DETECTED} — the following structural removals were detected: ${removals.join('; ')}. A removal is not automatically wrong, but it is exactly the "unintended drift" this dimension exists to catch: judge whether each removal was authorized by the approved scope.`;
}

function renderHeader(surface: ArtifactSurface): string[] {
  return [
    "# The verdict above is repeated nowhere: it is the file's conclusion. The method",
    '# and the raw counts it rests on follow, for a human who wants to check it.',
    '#',
    `# Base ref : ${surface.baseLabel} (${surface.baseRef})`,
    `# After    : working tree${surface.headSha === '' ? ' (unborn HEAD)' : ` at HEAD ${surface.headSha}`} — uncommitted changes included`,
    `# Generated: ${new Date().toISOString()}`,
    '#'
  ];
}

function renderMethod(): string[] {
  return [
    '# METHOD — test surface',
    `#   Test files : the file lists from \`git ls-tree --full-tree <base>\` and`,
    '#                `git ls-files -co --exclude-standard` (working tree, untracked',
    `#                files included), matched against ${TEST_FILE_GLOBS.join(', ')}.`,
    '#   Test cases : declaration lines matching `it(` / `test(`, MODIFIERS INCLUDED',
    '#                (`it.skip(`, `test.each(`, `test.concurrent(`...) — counted',
    '#                with `git grep -c` against the base tree, and by reading the',
    '#                working-tree files with the same expression.',
    '#',
    '# METHOD — public API surface (changed .ts / .tsx files only)',
    '#   Top-level `export` statements (lines anchored at column 0) are counted with',
    '#   `git grep -c` on both sides. The added/removed NAMES come from the changed',
    "#   lines of `git diff -U0 <base> -- '*.ts' '*.tsx'`, plus any untracked file",
    '#   read from disk. The FILE lists below cover non-test `.ts` / `.tsx` files.',
    '#',
    '# HONEST BOUNDARY',
    '#   Export detection is APPROXIMATE — a line-anchored regex, NOT a type checker.',
    '#   It detects a structural loss (an export that was removed or renamed). It',
    '#   CANNOT detect a changed signature, a narrowed type, or a behaviour change',
    '#   inside a function body. `export { a, b }` counts as ONE export statement.',
    '#   Type-only exports ARE counted, both spellings: `export type { T }` and',
    '#   `export { type T }` both bind `T`. Read this as a drift DETECTOR, not as',
    '#   proof that the API is unchanged.',
    '#   File DELETIONS are visible: a removed test file or a removed non-test',
    '#   `.ts` / `.tsx` module is reported from the file LISTS, independently of the',
    '#   counts — which a deleted module can leave unchanged (a module with no',
    '#   top-level `export ` line has no exports to lose, and no `it(` to lose',
    '#   either, so all four counts would have stayed identical). A path that was',
    '#   removed while an equal number of files was added is reported as the NET',
    '#   change only, so a `git mv` is not read as a deletion.',
    '#   Test-case counting is a LINE count of `it(` / `test(` declaration lines.',
    '#   The same expression is evaluated on both sides, so an occurrence inside a',
    '#   comment or a string literal is counted on BOTH sides and cancels out of the',
    '#   delta instead of skewing it. A data-driven `*.each(...)` line stands for',
    '#   many cases: folding several `it(` lines into one `.each(` line lowers the',
    '#   count without losing a case, so a case-count drop is a signal to inspect,',
    '#   not proof of a lost test.',
    '#   IDEMPOTENCE: two runs over the same base differ on exactly one line — the',
    '#   `Generated:` timestamp above. A wall-clock timestamp is not drift.'
  ];
}

function renderTestSurface(surface: ArtifactSurface): string[] {
  const d = deltas(surface);
  return [
    '## Test surface',
    `Test files: before ${String(surface.testFilesBefore.length)}, after ${String(surface.testFilesAfter.length)}, delta ${d.testFiles >= 0 ? '+' : ''}${String(d.testFiles)}`,
    `Test cases: before ${String(surface.testCasesBefore)}, after ${String(surface.testCasesAfter)}, delta ${d.testCases >= 0 ? '+' : ''}${String(d.testCases)}`,
    ...renderFileList('test files', surface.addedTestFiles, surface.removedTestFiles, d.testFiles)
  ];
}

function renderApiSurface(surface: ArtifactSurface): string[] {
  const d = deltas(surface);
  return [
    '## Public API surface (changed .ts / .tsx files only)',
    `Source files (non-test): before ${String(surface.sourceFilesBefore.length)}, after ${String(surface.sourceFilesAfter.length)}, delta ${d.sourceFiles >= 0 ? '+' : ''}${String(d.sourceFiles)}`,
    ...renderFileList(
      'source files',
      surface.addedSourceFiles,
      surface.removedSourceFiles,
      d.sourceFiles
    ),
    `Top-level export statements: before ${String(surface.exportsBefore)}, after ${String(surface.exportsAfter)}, delta ${d.exportStatements >= 0 ? '+' : ''}${String(d.exportStatements)}`,
    ...(surface.addedExports.length === 0
      ? ['Added exports: none']
      : [
          `Added exports (${String(surface.addedExports.length)}):`,
          renderNameList(surface.addedExports, '+')
        ]),
    ...(surface.removedExports.length === 0
      ? ['Removed exports: none']
      : [
          `Removed exports (${String(surface.removedExports.length)}):`,
          renderNameList(surface.removedExports, '-')
        ])
  ];
}

function buildSummary(surface: ArtifactSurface, removals: readonly string[]): string {
  return (
    `Pre/post baseline diff ${surface.baseLabel} (${surface.baseRef.slice(0, SHORT_SHA_LEN)}) -> working tree: ` +
    `test files ${delta(surface.testFilesBefore.length, surface.testFilesAfter.length)}, ` +
    `test cases ${delta(surface.testCasesBefore, surface.testCasesAfter)}, ` +
    `non-test source files ${delta(surface.sourceFilesBefore.length, surface.sourceFilesAfter.length)}, ` +
    `top-level export statements ${delta(surface.exportsBefore, surface.exportsAfter)}, ` +
    `+${String(surface.addedExports.length)} / -${String(surface.removedExports.length)} export names. ` +
    (removals.length === 0
      ? 'No structural removal detected.'
      : `Structural removals: ${removals.join('; ')}.`)
  );
}

/**
 * Render the artifact. The verdict is the FIRST thing in the file — above the
 * metadata, the method notes and the counts — because a consumer may
 * legitimately receive only the head of it (the per-file evidence cap), and
 * every such truncation used to drop the conclusion.
 */
export function buildPrePostDiffArtifact(surface: ArtifactSurface): {
  content: string;
  summary: string;
} {
  const removals = buildRemovals(surface);
  const changed = computeChanged(surface);
  const verdict = renderVerdict(surface, removals, changed);
  const content = [
    '# Pre/post baseline diff — existing-functionality-intact',
    '#',
    '## Verdict',
    verdict,
    '',
    ...renderHeader(surface),
    ...renderMethod(),
    '',
    '## Test surface',
    ...renderTestSurface(surface),
    '',
    '## Public API surface (changed .ts / .tsx files only)',
    ...renderApiSurface(surface),
    ''
  ].join('\n');
  return { content, summary: buildSummary(surface, removals) };
}
