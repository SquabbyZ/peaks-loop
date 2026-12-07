/**
 * `pre-post-diff` producer — the missing evidence source for the
 * `existing-functionality-intact` dimension of `peaks prepare-final-review`.
 *
 * THE GAP THIS CLOSES. The dimension's own contract
 * (`skills/peaks-final-review/references/4-dimensions.md`) asks for "a pre/post
 * baseline diff [showing] no unintended drift in the test surface, public API,
 * or key behavior" — an `EvidenceItem` of kind `pre-post-diff`. Nothing in
 * peaks-loop produced one: the sources mapped to that dimension were
 * `rd/tech-doc.md` (design intent) and `prd/handoff.md` (approved scope), and
 * the reviewer LLM itself reported the mismatch ("the only FOUND source is a
 * design-intent document, not a regression assessment"). `allPass === true`
 * was therefore unreachable by construction, on every workflow.
 *
 * WHAT IT DOES. Compares a base ref against the working tree with git (no new
 * dependency; `git` is already the repo's baseline tool) and records two
 * structural surfaces:
 *   1. test surface  — the test FILE lists, and `it(` / `test(` case counts,
 *      before/after;
 *   2. public API surface — the `.ts` / `.tsx` SOURCE FILE lists, the top-level
 *      `export` statement count, and the ADDED/REMOVED export NAMES over the
 *      changed files.
 *
 * WHAT IT DELIBERATELY DOES NOT DO. It never invents a baseline. When no base
 * ref resolves — or the project is not a git work tree at all, or the base
 * resolves to HEAD itself so the compared range is empty — it returns
 * `unavailable` with a reason and writes NO artifact, so the dimension has no
 * `pre-post-diff` evidence and cannot be reported `pass` on the strength of a
 * fabricated (or empty) diff.
 *
 * HONESTY BOUNDARY (also written into the artifact itself). Export detection is
 * a line-anchored REGEX, not a type checker. It detects a structural loss — an
 * export that was removed or renamed — and it CANNOT detect a signature change,
 * a narrowed type, or a behaviour change inside a function body. It is a drift
 * detector, not proof that the API is unchanged. File-level deletion IS visible,
 * because it is read from the file lists rather than inferred from the counts.
 *
 * THE VERDICT COMES FIRST. The artifact opens with its `VERDICT:` line, above
 * the metadata and the counts. The consumer may legitimately receive only the
 * head of this file (it is an evidence source under a per-file byte cap), and
 * with the conclusion at the end every such truncation dropped exactly the part
 * the dimension has to judge — so a partially delivered artifact was
 * indistinguishable from a clean comparison. Conclusion-first makes "the
 * reviewer got the answer" a property of the bytes received.
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  API_DIFF_ARTIFACT_SEGMENTS,
  type PrePostDiffResult,
  type ProducePrePostDiffOptions
} from './final-review-contract.js';
import { buildPrePostDiffArtifact, type ArtifactSurface } from './pre-post-diff-artifact.js';
import { resolveBaseRef, runGit } from './pre-post-diff-git.js';
import {
  collectUntrackedExports,
  countExportStatements,
  countTestCases,
  readFileSets,
  type ExportEntry
} from './pre-post-diff-scan.js';
import {
  API_SOURCE_GLOBS,
  EXPORT_LIST_OPEN_RE,
  extractExportedNames
} from './pre-post-diff-surface.js';

// The test/export surface helpers now live in pre-post-diff-surface.ts;
// re-exported so every name that was importable from this module still is.
export {
  API_SOURCE_GLOBS,
  TEST_FILE_GLOBS,
  extractExportedNames
} from './pre-post-diff-surface.js';

/** Produce the diff or say why it could not be produced. Total: never throws, so a final review cannot die on a missing git binary. */
export function producePrePostDiff(opts: ProducePrePostDiffOptions): PrePostDiffResult {
  const absolutePath = join(
    opts.projectRoot,
    '.peaks',
    '_runtime',
    opts.sessionId,
    ...API_DIFF_ARTIFACT_SEGMENTS
  );
  const relativePath = ['.peaks', '_runtime', opts.sessionId, ...API_DIFF_ARTIFACT_SEGMENTS].join(
    '/'
  );

  // A stale artifact from an earlier run must never be read as this run's
  // evidence, so it is dropped before anything else can go wrong.
  try {
    rmSync(absolutePath, { force: true });
  } catch {
    // An undeletable stale file would be read as evidence, so refuse instead.
    return {
      status: 'unavailable',
      reason: `a stale artifact at ${relativePath} could not be removed`,
      inGitWorkTree: false
    };
  }

  const insideWorkTree = runGit(opts.projectRoot, ['rev-parse', '--is-inside-work-tree']);
  if (insideWorkTree.stdout.trim() !== 'true') {
    return {
      status: 'unavailable',
      reason: `${opts.projectRoot} is not inside a git work tree, so no pre/post baseline can be computed`,
      inGitWorkTree: false
    };
  }

  const topLevel = runGit(opts.projectRoot, ['rev-parse', '--show-toplevel']);
  const repoRoot = topLevel.stdout.trim() === '' ? opts.projectRoot : topLevel.stdout.trim();

  const base = resolveBaseRef(repoRoot, opts.baseRef);
  if (!base.ok) {
    return { status: 'unavailable', reason: base.reason, inGitWorkTree: true };
  }

  const headSha = runGit(repoRoot, ['rev-parse', 'HEAD']).stdout.trim();

  // F8 — "nothing was compared" must never be written up as "nothing drifted".
  //
  // Every count below is delta-shaped, so an EMPTY range makes them all
  // trivially equal and the report proves nothing. That happens when the base
  // ref resolves to HEAD itself and nothing on the compared surfaces moved: the
  // comparison then covers only the uncommitted changes, and there are none. A
  // shallow clone whose `merge-base` IS `HEAD` lands exactly here on its
  // DEFAULT path, which is how a whole repository could get a clean bill of
  // health for a slice nobody had compared yet.
  //
  // The check is on the SURFACES, not on the working tree at large: a project
  // mid-slice is full of untracked artifacts that have nothing to do with the
  // comparison, and a `git mv` of a test file is a surface change even though
  // its net deltas are all zero.
  const baseIsHead = headSha !== '' && base.ref === headSha;
  const surfaceTouched =
    runGit(repoRoot, ['status', '--porcelain', '--', ...API_SOURCE_GLOBS]).stdout.trim() !== '';
  if (baseIsHead && !surfaceTouched) {
    return {
      status: 'unavailable',
      reason:
        `the resolved base ref "${base.label}" IS HEAD and nothing on the compared surfaces ` +
        'changed, so there is no comparable range — nothing was compared, and an empty range ' +
        'is not evidence that nothing drifted. Pass an explicit base with --base <ref> to ' +
        'compare against the point this work started from',
      inGitWorkTree: true
    };
  }

  // ---- file sets and counted surfaces --------------------------------------
  const fileSets = readFileSets(repoRoot, base.ref);
  const testCases = countTestCases(repoRoot, base.ref, fileSets);
  const exportCounts = countExportStatements(repoRoot, base.ref, fileSets.afterFiles);

  const addedExports: ExportEntry[] = [];
  const removedExports: ExportEntry[] = [];
  let currentPath = '';
  const diffText = runGit(repoRoot, [
    'diff',
    '--no-color',
    '-U0',
    base.ref,
    '--',
    ...API_SOURCE_GLOBS
  ]).stdout;
  const namesAddedByPath = new Map<string, Set<string>>();
  const namesRemovedByPath = new Map<string, Set<string>>();

  /** Record the names one diff line — its `-` / `+` sign already stripped — binds. */
  const recordNames = (sign: '-' | '+', text: string): void => {
    const names = extractExportedNames(text);
    if (names.length === 0) return;
    const byPath = sign === '-' ? namesRemovedByPath : namesAddedByPath;
    const bucket = byPath.get(currentPath) ?? new Set<string>();
    for (const name of names) bucket.add(name);
    byPath.set(currentPath, bucket);
  };

  // An `export { … }` list written across several lines is ONE statement; see
  // `EXPORT_LIST_OPEN_RE`. It is accumulated here, per SIDE, because a unified
  // diff emits every `-` line of a hunk before its `+` lines and the two sides
  // must never be folded into one statement. A side still open when the other
  // side begins — or when the diff ends — is parsed as it stands: with no
  // closing brace it binds no name, which is the UNDER-reporting this module
  // prefers over a manufactured removal.
  let openSign: '-' | '+' | null = null;
  let openStatement = '';
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('+++ ')) {
      currentPath = line.slice(4).replace(/^b\//, '');
      continue;
    }
    if (line.startsWith('--- ') || line.length === 0) continue;
    if (!line.startsWith('-') && !line.startsWith('+')) continue;
    const sign: '-' | '+' = line.startsWith('-') ? '-' : '+';
    const text = line.slice(1);
    if (openSign !== null && sign === openSign) {
      openStatement += ` ${text.trim()}`;
      if (text.includes('}')) {
        recordNames(sign, openStatement);
        openSign = null;
        openStatement = '';
      }
      continue;
    }
    if (openSign !== null) {
      recordNames(openSign, openStatement);
      openSign = null;
      openStatement = '';
    }
    if (EXPORT_LIST_OPEN_RE.test(text)) {
      openSign = sign;
      openStatement = text.trim();
      continue;
    }
    recordNames(sign, text);
  }
  if (openSign !== null) recordNames(openSign, openStatement);
  // F6 — a name that appears on BOTH sides of the same file was REWRITTEN or
  // re-listed, not removed: `export { a }` -> `export { a, b }` diffs as
  // `-export { a }` / `+export { a, b }`, and reading the minus side alone
  // reported a removal of `a` that never happened. A false removal is the same
  // class of defect as a false pass — it turns the gate red for a change that
  // is not one — so the per-file set difference is what decides, and an
  // unresolved name is simply not reported.
  for (const [path, names] of namesRemovedByPath) {
    const rewritten = namesAddedByPath.get(path) ?? new Set<string>();
    for (const name of names) if (!rewritten.has(name)) removedExports.push({ name, path });
  }
  for (const [path, names] of namesAddedByPath) {
    const preexisting = namesRemovedByPath.get(path) ?? new Set<string>();
    for (const name of names) if (!preexisting.has(name)) addedExports.push({ name, path });
  }
  addedExports.push(...collectUntrackedExports(repoRoot, fileSets.untrackedFiles));

  // ---- artifact ------------------------------------------------------------
  const surface: ArtifactSurface = {
    baseLabel: base.label,
    baseRef: base.ref,
    headSha,
    testFilesBefore: fileSets.testFilesBefore,
    testFilesAfter: fileSets.testFilesAfter,
    addedTestFiles: fileSets.addedTestFiles,
    removedTestFiles: fileSets.removedTestFiles,
    testCasesBefore: testCases.before,
    testCasesAfter: testCases.after,
    sourceFilesBefore: fileSets.sourceFilesBefore,
    sourceFilesAfter: fileSets.sourceFilesAfter,
    addedSourceFiles: fileSets.addedSourceFiles,
    removedSourceFiles: fileSets.removedSourceFiles,
    exportsBefore: exportCounts.before,
    exportsAfter: exportCounts.after,
    addedExports,
    removedExports
  };
  const artifact = buildPrePostDiffArtifact(surface);

  try {
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, artifact.content, 'utf8');
  } catch (error) {
    return {
      status: 'unavailable',
      reason: `the baseline diff was computed but could not be written to ${relativePath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      inGitWorkTree: true
    };
  }

  return {
    status: 'computed',
    summary: artifact.summary,
    relativePath,
    absolutePath,
    content: artifact.content
  };
}

// The artifact's contract now lives in final-review-contract.ts; re-exported so
// every name that was importable from this module still is.
export {
  API_DIFF_ARTIFACT_SEGMENTS,
  PRE_POST_DIFF_VERDICT_MARKER,
  PRE_POST_DIFF_NO_DRIFT,
  PRE_POST_DIFF_ADDITIONS_ONLY,
  PRE_POST_DIFF_DRIFT_DETECTED,
  classifyPrePostDiffVerdict,
  type PrePostDiffConclusion,
  type PrePostDiffComputed,
  type PrePostDiffUnavailable,
  type PrePostDiffResult,
  type ProducePrePostDiffOptions
} from './final-review-contract.js';
