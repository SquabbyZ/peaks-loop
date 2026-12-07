// src/services/scan/orphan-diff.ts
//
// The git side of the scan: which files are added, removed or modified
// relative to HEAD (or a caller-supplied base ref), and the changed-file set
// the working-tree scope filters on.

import { spawnSync } from 'node:child_process';
import type { OrphanScope } from './orphan-types.js';

const GIT_DIFF_TIMEOUT_MS = 5000;

type DiffBuckets = { added: string[]; removed: string[]; modified: string[] };

/** Git name-status codes, mapped to the bucket the report cares about. */
const STATUS_BUCKETS: Readonly<Record<string, keyof DiffBuckets>> = {
  A: 'added',
  D: 'removed',
  M: 'modified',
  R: 'modified',
  C: 'modified'
};

type NameStatusEntry = { readonly status: string; readonly path: string };

function parseNameStatusLine(line: string): NameStatusEntry | null {
  if (!line) return null;
  const tab = line.indexOf('\t');
  if (tab < 0) return null;
  const status = line.slice(0, tab);
  const path =
    line
      .slice(tab + 1)
      .split('\t')[0]
      ?.split(' ')[0] ?? '';
  if (!path) return null;
  return { status, path };
}

export function diffVsHead(projectRoot: string, baseRef?: string): DiffBuckets {
  // When a base ref is supplied, diff against that ref instead of HEAD.
  // Default behaviour (no baseRef) preserves backward compatibility.
  const args = baseRef ? ['diff', '--name-status', baseRef] : ['diff', '--name-status', 'HEAD'];
  const res = spawnSync('git', args, {
    cwd: projectRoot,
    encoding: 'utf8',
    timeout: GIT_DIFF_TIMEOUT_MS,
    windowsHide: true
  });
  const buckets: DiffBuckets = { added: [], removed: [], modified: [] };
  if (res.status !== 0 || !res.stdout) return buckets;
  for (const line of res.stdout.split('\n')) {
    const entry = parseNameStatusLine(line);
    if (entry === null) continue;
    const bucket = STATUS_BUCKETS[entry.status.charAt(0)];
    if (bucket === undefined) continue;
    buckets[bucket].push(entry.path);
  }
  return buckets;
}

/** The files a working-tree-scoped scan may report: added plus modified. */
export function changedFileSet(input: {
  readonly files: string[];
  readonly scope: OrphanScope;
  readonly baseRef: string | undefined;
  readonly projectRoot: string;
}): Set<string> {
  const diff =
    input.scope === 'all'
      ? { added: input.files, removed: [], modified: input.files }
      : diffVsHead(input.projectRoot, input.baseRef);
  return new Set([...diff.added, ...diff.modified]);
}
