// Pure renderer for the codegraph preflight `## Codegraph structure` block.

import {
  CODEGRAPH_STRUCTURE_MAX_DIRS,
  CODEGRAPH_STRUCTURE_MAX_ROOT_FILES,
  normalizeCodegraphPath,
  type CodegraphStructureFileEntry,
  type CodegraphStructureRenderOptions,
  type CodegraphStructureSummary
} from './codegraph-preflight-structure.js';

/** Aggregate paths into an immediate-parent directory histogram + root buckets. */
function countStructurePaths(files: readonly CodegraphStructureFileEntry[]): {
  dirCounts: Map<string, number>;
  rootFiles: string[];
  total: number;
} {
  const dirCounts = new Map<string, number>();
  const rootFiles: string[] = [];
  let total = 0;

  for (const file of files) {
    const raw = normalizeCodegraphPath(file.path).replace(/\\/g, '/');
    if (raw.length === 0) continue;
    total += 1;
    const slash = raw.lastIndexOf('/');
    if (slash === -1) {
      rootFiles.push(raw);
      continue;
    }
    const dir = raw.slice(0, slash);
    dirCounts.set(dir, (dirCounts.get(dir) ?? 0) + 1);
  }
  return { dirCounts, rootFiles, total };
}

function summaryLine(total: number): string {
  if (total === 0) {
    return 'No files are indexed yet. Run `peaks codegraph index` before dispatching planning work for symbol-accurate structure.';
  }
  return `${total} file${total === 1 ? '' : 's'} indexed in the codegraph index:`;
}

function directoryLines(sortedDirs: ReadonlyArray<[string, number]>, maxDirs: number): string[] {
  const lines = sortedDirs
    .slice(0, maxDirs)
    .map(([dir, count]) => `- \`${dir}/\` — ${count} file${count === 1 ? '' : 's'}`);
  if (sortedDirs.length > maxDirs) {
    lines.push(
      `- … and ${sortedDirs.length - maxDirs} more director${sortedDirs.length - maxDirs === 1 ? 'y' : 'ies'}`
    );
  }
  return lines;
}

function rootLines(sortedRoot: readonly string[], maxRootFiles: number): string[] {
  if (sortedRoot.length === 0) return [];
  const shownRoot = sortedRoot.slice(0, maxRootFiles);
  const truncatedRoot = sortedRoot.length > maxRootFiles;
  return [`- (root) — ${shownRoot.map((f) => `\`${f}\``).join(', ')}${truncatedRoot ? ' …' : ''}`];
}

export function renderCodegraphStructureBlock(
  files: readonly CodegraphStructureFileEntry[],
  options: CodegraphStructureRenderOptions = {}
): CodegraphStructureSummary {
  const maxDirs = options.maxDirs ?? CODEGRAPH_STRUCTURE_MAX_DIRS;
  const maxRootFiles = options.maxRootFiles ?? CODEGRAPH_STRUCTURE_MAX_ROOT_FILES;
  const { dirCounts, rootFiles, total } = countStructurePaths(files);

  const sortedDirs = [...dirCounts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  );
  const truncatedDirs = sortedDirs.length > maxDirs;

  const sortedRoot = [...rootFiles].sort((a, b) => a.localeCompare(b));
  const truncatedRoot = sortedRoot.length > maxRootFiles;

  const lines = [
    '## Codegraph structure',
    '',
    summaryLine(total),
    ...directoryLines(sortedDirs, maxDirs),
    ...rootLines(sortedRoot, maxRootFiles)
  ];

  const block = lines.join('\n').replace(/\s+$/, '') + '\n\n';
  return { block, total, truncated: truncatedDirs || truncatedRoot };
}
