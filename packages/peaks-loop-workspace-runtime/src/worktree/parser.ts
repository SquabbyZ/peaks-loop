import { relative, resolve, sep } from 'node:path';

export type GitWorktreeRecord = {
  readonly path: string;
  readonly head: string | null;
  readonly branch: string | null;
  readonly prunable: boolean;
};

type MutableRecord = {
  path: string;
  head: string | null;
  branch: string | null;
  prunable: boolean;
};

export function parseGitWorktreePorcelain(raw: string): ReadonlyArray<GitWorktreeRecord> {
  const records: GitWorktreeRecord[] = [];
  let current: MutableRecord | null = null;
  const flush = (): void => {
    if (current !== null) {
      records.push({
        path: current.path,
        head: current.head,
        branch: current.branch,
        prunable: current.prunable
      });
    }
    current = null;
  };
  for (const line of raw.split(/\r?\n/)) {
    if (line.length === 0) {
      flush();
      continue;
    }
    const space = line.indexOf(' ');
    const key = space === -1 ? line : line.slice(0, space);
    const value = space === -1 ? '' : line.slice(space + 1);
    if (key === 'worktree') {
      flush();
      current = { path: value, head: null, branch: null, prunable: false };
      continue;
    }
    current = applyPorcelainField(current, key, value);
  }
  flush();
  return records;
}

function applyPorcelainField(
  current: MutableRecord | null,
  key: string,
  value: string
): MutableRecord | null {
  if (current === null) return null;
  if (key === 'HEAD') return { ...current, head: value };
  if (key === 'branch') return { ...current, branch: value.replace(/^refs\/heads\//, '') };
  if (key === 'prunable') return { ...current, prunable: true };
  return current;
}

export function isPathInside(parent: string, candidate: string): boolean {
  const rel = relative(resolve(parent), resolve(candidate));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith(sep));
}
