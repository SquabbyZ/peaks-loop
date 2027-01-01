import type { Dirent } from 'node:fs';
import { relative } from 'node:path';
import { isDirectory } from 'peaks-loop-shared/fs';

import { normalizePath } from '../../shared/path-utils.js';
import type { CoverageSummary } from './coverage-evidence-types.js';

/** Every `spec.md` recursively under `specsRoot`, as absolute paths. */
async function collectSpecFiles(specsRoot: string): Promise<string[]> {
  const { readdir } = await import('node:fs/promises');
  const found: string[] = [];
  const stack = [specsRoot];
  while (stack.length > 0) {
    const dir = stack.pop() as string;
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && entry.name === 'spec.md') {
        found.push(full);
      }
    }
  }
  return found;
}

/**
 * Compare the mtime of every spec/proposal/tasks file under the change against
 * the mtime of the summary. If any change file is newer than the summary,
 * the captured V8 counters no longer match the source on disk and the summary
 * is stale.
 *
 * Returns the list of stale files (project-root-relative POSIX paths). An empty
 * array means the summary is fresh.
 */
export async function findStaleChangeFiles(input: {
  projectRoot: string;
  openspecRoot: string;
  changeId: string;
  summary: CoverageSummary;
}): Promise<ReadonlyArray<string>> {
  const { stat: statFn } = await import('node:fs/promises');
  const summaryMtime = (await statFn(input.summary.path)).mtimeMs;
  const changeRoot = `${normalizePath(input.openspecRoot).replace(/\/$/, '')}/changes/${input.changeId}`;
  const candidates = [
    `${changeRoot}/proposal.md`,
    `${changeRoot}/tasks.md`,
    `${changeRoot}/design.md`
  ];
  // spec files
  const specsRoot = `${changeRoot}/specs`;
  if (await isDirectory(specsRoot)) {
    candidates.push(...(await collectSpecFiles(specsRoot)));
  }

  const stale: string[] = [];
  for (const candidate of candidates) {
    try {
      const m = (await statFn(candidate)).mtimeMs;
      if (m > summaryMtime) {
        stale.push(normalizePath(relative(input.projectRoot, candidate)));
      }
    } catch (error: unknown) {
      void error; // file does not exist — not stale, just absent
    }
  }
  return stale;
}
