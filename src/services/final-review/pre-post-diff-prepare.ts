// Path and git-range preparation for the pre/post baseline diff.

import { rmSync } from 'node:fs';
import { join } from 'node:path';

import {
  API_DIFF_ARTIFACT_SEGMENTS,
  type PrePostDiffResult,
  type ProducePrePostDiffOptions
} from './final-review-contract.js';
import { resolveBaseRef, runGit, type BaseResolution } from './pre-post-diff-git.js';
import { API_SOURCE_GLOBS } from './pre-post-diff-surface.js';

export type DiffPaths = { absolutePath: string; relativePath: string };

export function resolveDiffPaths(opts: ProducePrePostDiffOptions): DiffPaths {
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
  return { absolutePath, relativePath };
}

export interface PreparedDiffContext {
  repoRoot: string;
  base: BaseResolution;
  headSha: string;
}

export function unavailableResult(reason: string, inGitWorkTree: boolean): PrePostDiffResult {
  return { status: 'unavailable', reason, inGitWorkTree };
}

export function prepareDiffContext(
  opts: ProducePrePostDiffOptions,
  paths: DiffPaths
): { ok: true; context: PreparedDiffContext } | { ok: false; result: PrePostDiffResult } {
  try {
    rmSync(paths.absolutePath, { force: true });
  } catch {
    return {
      ok: false,
      result: unavailableResult(
        `a stale artifact at ${paths.relativePath} could not be removed`,
        false
      )
    };
  }

  const insideWorkTree = runGit(opts.projectRoot, ['rev-parse', '--is-inside-work-tree']);
  if (insideWorkTree.stdout.trim() !== 'true') {
    return {
      ok: false,
      result: unavailableResult(
        `${opts.projectRoot} is not inside a git work tree, so no pre/post baseline can be computed`,
        false
      )
    };
  }

  const topLevel = runGit(opts.projectRoot, ['rev-parse', '--show-toplevel']);
  const repoRoot = topLevel.stdout.trim() === '' ? opts.projectRoot : topLevel.stdout.trim();

  const base = resolveBaseRef(repoRoot, opts.baseRef);
  if (!base.ok) {
    return { ok: false, result: unavailableResult(base.reason, true) };
  }

  const headSha = runGit(repoRoot, ['rev-parse', 'HEAD']).stdout.trim();

  const baseIsHead = headSha !== '' && base.ref === headSha;
  const surfaceTouched =
    runGit(repoRoot, ['status', '--porcelain', '--', ...API_SOURCE_GLOBS]).stdout.trim() !== '';
  if (baseIsHead && !surfaceTouched) {
    return {
      ok: false,
      result: unavailableResult(
        `the resolved base ref "${base.label}" IS HEAD and nothing on the compared surfaces ` +
          'changed, so there is no comparable range — nothing was compared, and an empty range ' +
          'is not evidence that nothing drifted. Pass an explicit base with --base <ref> to ' +
          'compare against the point this work started from',
        true
      )
    };
  }

  return { ok: true, context: { repoRoot, base, headSha } };
}
