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

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import type { PrePostDiffResult, ProducePrePostDiffOptions } from './final-review-contract.js';
import { buildPrePostDiffArtifact, type ArtifactSurface } from './pre-post-diff-artifact.js';
import type { BaseResolution } from './pre-post-diff-git.js';
import {
  collectUntrackedExports,
  countExportStatements,
  countTestCases,
  readFileSets,
  type ExportEntry
} from './pre-post-diff-scan.js';
import {
  prepareDiffContext,
  resolveDiffPaths,
  unavailableResult
} from './pre-post-diff-prepare.js';
import { collectChangedExports } from './pre-post-diff-parse.js';

// The test/export surface helpers now live in pre-post-diff-surface.ts;
// re-exported so every name that was importable from this module still is.
export {
  API_SOURCE_GLOBS,
  TEST_FILE_GLOBS,
  extractExportedNames
} from './pre-post-diff-surface.js';

function buildArtifactSurface(input: {
  base: BaseResolution;
  headSha: string;
  fileSets: ReturnType<typeof readFileSets>;
  testCases: ReturnType<typeof countTestCases>;
  exportCounts: ReturnType<typeof countExportStatements>;
  addedExports: ExportEntry[];
  removedExports: ExportEntry[];
}): ArtifactSurface {
  const { base, headSha, fileSets, testCases, exportCounts, addedExports, removedExports } = input;
  return {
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
}

/** Produce the diff or say why it could not be produced. Total: never throws, so a final review cannot die on a missing git binary. */
export function producePrePostDiff(opts: ProducePrePostDiffOptions): PrePostDiffResult {
  const paths = resolveDiffPaths(opts);

  const prepared = prepareDiffContext(opts, paths);
  if (!prepared.ok) {
    return prepared.result;
  }
  const { repoRoot, base, headSha } = prepared.context;

  // ---- file sets and counted surfaces --------------------------------------
  const fileSets = readFileSets(repoRoot, base.ref);
  const testCases = countTestCases(repoRoot, base.ref, fileSets);
  const exportCounts = countExportStatements(repoRoot, base.ref, fileSets.afterFiles);

  const { addedExports, removedExports } = collectChangedExports(repoRoot, base.ref);
  addedExports.push(...collectUntrackedExports(repoRoot, fileSets.untrackedFiles));

  // ---- artifact ------------------------------------------------------------
  const surface = buildArtifactSurface({
    base,
    headSha,
    fileSets,
    testCases,
    exportCounts,
    addedExports,
    removedExports
  });
  const artifact = buildPrePostDiffArtifact(surface);

  try {
    mkdirSync(dirname(paths.absolutePath), { recursive: true });
    writeFileSync(paths.absolutePath, artifact.content, 'utf8');
  } catch (error) {
    return unavailableResult(
      `the baseline diff was computed but could not be written to ${paths.relativePath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      true
    );
  }

  return {
    status: 'computed',
    summary: artifact.summary,
    relativePath: paths.relativePath,
    absolutePath: paths.absolutePath,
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
