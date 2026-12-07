import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lines, runGit, sumGrepCounts } from './pre-post-diff-git.js';
import {
  API_SOURCE_GLOBS,
  EXPORT_LINE_ERE,
  EXPORT_LINE_RE,
  TEST_CASE_ERE,
  TEST_CASE_LINE_RE,
  TEST_FILE_GLOBS,
  countFilesMatching,
  extractExportedNames,
  isSourcePath,
  isTestPath,
  isTypeScriptPath
} from './pre-post-diff-surface.js';

export interface ExportEntry {
  name: string;
  path: string;
}

export interface FileSets {
  readonly afterFiles: readonly string[];
  readonly untrackedFiles: readonly string[];
  readonly testFilesBefore: readonly string[];
  readonly testFilesAfter: readonly string[];
  readonly addedTestFiles: readonly string[];
  readonly removedTestFiles: readonly string[];
  readonly sourceFilesBefore: readonly string[];
  readonly sourceFilesAfter: readonly string[];
  readonly addedSourceFiles: readonly string[];
  readonly removedSourceFiles: readonly string[];
}

/** The base tree, the working tree, and the per-surface file lists. */
export function readFileSets(repoRoot: string, baseRef: string): FileSets {
  const baseFiles = lines(
    runGit(repoRoot, ['ls-tree', '-r', '--name-only', '--full-tree', baseRef]).stdout
  );
  const trackedFiles = lines(runGit(repoRoot, ['ls-files', '-co', '--exclude-standard']).stdout);
  const untrackedFiles = lines(
    runGit(repoRoot, ['ls-files', '--others', '--exclude-standard']).stdout
  );
  // `ls-files` lists INDEX entries, and an entry can outlive its file on disk.
  const afterFiles = trackedFiles.filter((path) => existsSync(join(repoRoot, path)));

  const testFilesBefore = baseFiles.filter(isTestPath);
  const testFilesAfter = afterFiles.filter(isTestPath);
  const addedTestFiles = testFilesAfter.filter((path) => !baseFiles.includes(path));
  const removedTestFiles = testFilesBefore.filter((path) => !afterFiles.includes(path));

  // The SOURCE FILE lists make a deleted module visible even when the counts it
  // would have moved do not move at all. Test files are excluded here because
  // they have their own list above — the two surfaces stay disjoint, so one
  // deleted file is never counted twice.
  const sourceFilesBefore = baseFiles.filter(isSourcePath);
  const sourceFilesAfter = afterFiles.filter(isSourcePath);
  const addedSourceFiles = sourceFilesAfter.filter((path) => !baseFiles.includes(path));
  const removedSourceFiles = sourceFilesBefore.filter((path) => !afterFiles.includes(path));

  return {
    afterFiles,
    untrackedFiles,
    testFilesBefore,
    testFilesAfter,
    addedTestFiles,
    removedTestFiles,
    sourceFilesBefore,
    sourceFilesAfter,
    addedSourceFiles,
    removedSourceFiles
  };
}

/** Test-case declaration counts: the base TREE vs the working tree. */
export function countTestCases(
  repoRoot: string,
  baseRef: string,
  fileSets: FileSets
): { before: number; after: number } {
  const before = sumGrepCounts(
    runGit(repoRoot, ['grep', '-c', '-E', TEST_CASE_ERE, baseRef, '--', ...TEST_FILE_GLOBS]).stdout
  );
  const after = countFilesMatching(repoRoot, fileSets.testFilesAfter, TEST_CASE_LINE_RE);
  return { before, after };
}

/**
 * Top-level export-statement counts. The COUNT keeps the `*.ts` / `*.tsx` glob
 * semantics on BOTH sides — the base side is a `git grep` over the same globs,
 * so it cannot exclude test files and the working-tree side must not either, or
 * the two sides would count different file sets.
 */
export function countExportStatements(
  repoRoot: string,
  baseRef: string,
  afterFiles: readonly string[]
): { before: number; after: number } {
  const countedSourceAfter = afterFiles.filter((path) => isTypeScriptPath(path));
  const before = sumGrepCounts(
    runGit(repoRoot, ['grep', '-c', '-E', EXPORT_LINE_ERE, baseRef, '--', ...API_SOURCE_GLOBS])
      .stdout
  );
  const after = countFilesMatching(repoRoot, countedSourceAfter, EXPORT_LINE_RE);
  return { before, after };
}

/**
 * Exports declared by untracked files. Untracked files are invisible to
 * `git diff`, and in this repo's workflow the slice's new files are exactly the
 * ones still untracked.
 */
export function collectUntrackedExports(
  repoRoot: string,
  untrackedFiles: readonly string[]
): ExportEntry[] {
  const added: ExportEntry[] = [];
  for (const path of untrackedFiles.filter((candidate) => isTypeScriptPath(candidate))) {
    let content: string | null = null;
    try {
      content = readFileSync(join(repoRoot, path), 'utf8');
    } catch {
      // An unreadable new file: its exports simply do not appear in the list.
      content = null;
    }
    if (content === null) continue;
    for (const name of content.split(/\r?\n/).flatMap((line) => extractExportedNames(line))) {
      added.push({ name, path });
    }
  }
  return added;
}
