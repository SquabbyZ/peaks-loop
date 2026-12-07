import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Test-file globs — the single definition both the file count and the case
 *  count use, so the two can never disagree about what a "test file" is. */
export const TEST_FILE_GLOBS = ['*.test.ts', '*.test.tsx', '*.spec.ts', '*.spec.tsx'] as const;

/** Source globs for the public-API surface. */
export const API_SOURCE_GLOBS = ['*.ts', '*.tsx'] as const;

const TEST_FILE_RE = /\.(test|spec)\.(ts|tsx)$/;
const SOURCE_FILE_RE = /\.(ts|tsx)$/;

/** A `.ts` / `.tsx` file of any kind (test or non-test). */
export function isTypeScriptPath(path: string): boolean {
  return SOURCE_FILE_RE.test(path);
}

/** A `.ts` / `.tsx` file that is not a test file — the file-level source surface. */
export function isSourcePath(path: string): boolean {
  return isTypeScriptPath(path) && !TEST_FILE_RE.test(path);
}

export function isTestPath(path: string): boolean {
  return TEST_FILE_RE.test(path);
}

/**
 * One `it(` / `test(` declaration per matching LINE — the same unit `git grep -c`
 * counts on the base side. Counting raw matches instead would double-count a
 * line holding two of them, and the two sides of the delta would then disagree
 * about a file neither of them changed.
 *
 * Modifiers count (`it.skip(`, `it.only(`, `test.each(`, `test.concurrent(`…),
 * and they count on BOTH sides — the JS regex and the POSIX ERE below are the
 * same expression. Missing them made a plain rewrite (`it(` -> `test.each(`)
 * read as two deleted cases.
 *
 * Word-boundary simulation, not `\b`: the POSIX ERE side of the count has to
 * run on macOS too, where BSD grep's POSIX ERE has no `\b` (it is a literal
 * `b`). Both expressions therefore spell the boundary as
 * `(^|[^A-Za-z0-9_])`: start of line OR a non-word character.
 */
export const TEST_CASE_LINE_RE = /(?:^|[^A-Za-z0-9_])(it|test)(\.[A-Za-z]+)*\(/;
export const TEST_CASE_ERE = '(^|[^A-Za-z0-9_])(it|test)(\\.[A-Za-z]+)*\\(';

/**
 * Column-0 `export` — an export STATEMENT, not a type-checked symbol.
 *
 * Deliberately a literal space rather than a character class: `[ \t]` is a tab
 * in JS and "backslash or t" in POSIX ERE, so a pattern that spells the two
 * differently would make the two sides of the count silently disagree.
 */
export const EXPORT_LINE_RE = /^export /;
export const EXPORT_LINE_ERE = '^export ';

const EXPORT_DECL_RE =
  /^export\s+(?:declare\s+)?(?:async\s+)?(?:abstract\s+)?(?:function|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][\w$]*)/;
/**
 * `export type { T }` — a TYPE-ONLY re-export list.
 *
 * It has to be parsed on its own because `EXPORT_LIST_RE` below anchors `{`
 * immediately after `export`, so `export type { T }` matched neither rule and
 * bound NO name — while the inline spelling `export { type T }` was parsed and
 * DID bind `T`. Both spellings now bind `T`: a type-only export IS an export.
 */
const EXPORT_TYPE_LIST_RE = /^export\s+type\s*\{([^}]*)\}/;
const EXPORT_LIST_RE = /^export\s*\{([^}]*)\}/;
const EXPORT_DEFAULT_RE = /^export\s+default\b/;
/**
 * An `export { … }` list OPENED on this line and closed on a LATER one.
 *
 * `EXPORT_LIST_RE` above requires the closing `}` on the same line, so a block
 * written across several lines matched nothing at all. The miss is ASYMMETRIC:
 * reformatting a one-line `export { A, B, C };` into a five-line block left the
 * before side binding three names and the after side binding NONE, so `A`, `B`
 * and `C` were reported REMOVED while all three were still exported.
 */
export const EXPORT_LIST_OPEN_RE = /^export\s*(?:type\s*)?\{[^}]*$/;

/**
 * The names bound by one `{ ... }` re-export list. The `type` marker is
 * stripped, so `export { type T }` and `export type { T }` agree — see
 * `EXPORT_TYPE_LIST_RE`.
 */
function namesInExportList(body: string): readonly string[] {
  return body
    .split(',')
    .map((part) => part.replace(/^\s*type\s+/, '').trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      const alias = /\s+as\s+([A-Za-z_$][\w$]*)$/.exec(part);
      return alias === null ? part : (alias[1] as string);
    })
    .filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));
}

/**
 * The exported NAMES bound by one source line. Approximate by design: the
 * column-0 anchor is what keeps it to top-level declarations, and
 * `export { a as b }` binds `b` (the name importers get).
 */
export function extractExportedNames(line: string): readonly string[] {
  if (EXPORT_DEFAULT_RE.test(line)) return ['default'];
  const typedList = EXPORT_TYPE_LIST_RE.exec(line);
  if (typedList !== null) return namesInExportList(typedList[1] ?? '');
  const list = EXPORT_LIST_RE.exec(line);
  if (list !== null) return namesInExportList(list[1] ?? '');
  const declaration = EXPORT_DECL_RE.exec(line);
  return declaration === null ? [] : [declaration[1] as string];
}

/** Lines of `source` matching `re` — never raw occurrences; see the regexes. */
export function countMatchingLines(source: string, re: RegExp): number {
  let total = 0;
  for (const line of source.split(/\r?\n/)) if (re.test(line)) total += 1;
  return total;
}

/**
 * Count on the WORKING TREE by reading the files `afterFiles` already lists.
 *
 * This cannot be delegated to `git grep --untracked`: with that flag git greps
 * through its directory walker, and a TRACKED file that also matches
 * `.gitignore` is dropped from the walk without a word. Measured on this repo —
 * `.gitignore` carries `best-practice/`, and `src/services/best-practice/*.ts`
 * is tracked, so `git grep --untracked -- '*.ts'` silently omitted all three of
 * its files while `git grep -- '*.ts'` (index-based) found them. A count that
 * quietly loses files makes a delta that looks like drift.
 */
export function countFilesMatching(repoRoot: string, paths: readonly string[], re: RegExp): number {
  let total = 0;
  for (const path of paths) {
    let source: string | null = null;
    try {
      source = readFileSync(join(repoRoot, path), 'utf8');
    } catch {
      // Unreadable working-tree file: it is already excluded from the file
      // count by the existence filter, so counting it as 0 is consistent.
      source = null;
    }
    if (source !== null) total += countMatchingLines(source, re);
  }
  return total;
}
