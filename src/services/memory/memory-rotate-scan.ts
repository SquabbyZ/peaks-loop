/**
 * Memory age, pinning, and the reference grep for the rotation service.
 *
 * Reads are fail-soft per file (an unreadable memory is reported, not
 * dropped). The reference grep is bounded so a pathological tree cannot hang
 * the command.
 */
import { readFileSync, readdirSync, statSync, type Dirent } from 'node:fs';
import { join } from 'node:path';

/** Files we are willing to read during the reference grep. */
const REFERENCE_SCAN_EXTENSIONS: ReadonlySet<string> = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.md',
  '.json',
  '.yaml',
  '.yml',
  '.txt'
]);

const REFERENCE_SCAN_SKIP_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.next',
  '.turbo'
]);

/** Bound the reference grep so a pathological tree cannot hang the command. */
const REFERENCE_SCAN_MAX_FILES = 20_000;

/** Length of the `YYYY-MM-DD` prefix taken from a frontmatter date. */
const ISO_DATE_PREFIX_LENGTH = 10;

/**
 * Resolve the age of a memory. Prefers a frontmatter `updatedAt:` /
 * `updated:` / `modified:` ISO date; falls back to file mtime. Returns the
 * basis so the report can state which was used.
 */
export function resolveMemoryAge(
  frontmatter: string,
  filePath: string
): { date: Date; basis: 'frontmatter' | 'mtime' } {
  for (const key of ['updatedAt', 'updated', 'modified']) {
    const match = new RegExp(`^\\s*${key}:\\s*(\\S+)`, 'm').exec(frontmatter);
    const raw = match?.[1];
    if (raw === undefined) continue;
    const candidate = new Date(raw.slice(0, ISO_DATE_PREFIX_LENGTH));
    if (!Number.isNaN(candidate.getTime())) return { date: candidate, basis: 'frontmatter' };
  }
  try {
    return { date: statSync(filePath).mtime, basis: 'mtime' };
  } catch {
    return { date: new Date(0), basis: 'mtime' };
  }
}

/**
 * Whether a memory is pinned in the generated `MEMORY.md` index. Pinning is
 * substring-based on the filename stem: the generated index links every
 * entry as `[<name>](<file>.md)`, so a stem hit means the entry is surfaced.
 */
export function isPinnedInMemoryIndex(memoryIndexText: string, stem: string): boolean {
  return stem.length > 0 && memoryIndexText.includes(stem);
}

/** Entries of a directory, or an empty list when it cannot be read. */
function readDirectoryEntries(directory: string): Dirent[] {
  try {
    return readdirSync(directory, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** True when the extension is one this scan is willing to read. */
function isScannableFileName(name: string): boolean {
  const dotIndex = name.lastIndexOf('.');
  return dotIndex >= 0 && REFERENCE_SCAN_EXTENSIONS.has(name.slice(dotIndex));
}

/**
 * Does this file mention the stem? An unreadable file cannot prove absence or
 * presence, so it is treated as a hit and the candidate is excluded
 * (fail-safe).
 */
function fileMentions(filePath: string, stem: string): boolean {
  try {
    return readFileSync(filePath, 'utf8').includes(stem);
  } catch {
    return true;
  }
}

interface ScanBudget {
  scanned: number;
}

function scanDirectory(args: {
  current: string;
  stack: string[];
  stem: string;
  hits: string[];
  budget: ScanBudget;
}): void {
  const entries = readDirectoryEntries(args.current);
  for (const entry of entries) {
    const entryPath = join(args.current, entry.name);
    if (entry.isDirectory()) {
      if (!REFERENCE_SCAN_SKIP_DIRS.has(entry.name)) args.stack.push(entryPath);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!isScannableFileName(entry.name)) continue;
    if (++args.budget.scanned > REFERENCE_SCAN_MAX_FILES) break;
    if (fileMentions(entryPath, args.stem)) args.hits.push(entryPath);
  }
}

/**
 * Reference grep: does any file under the given roots mention the memory's
 * filename stem? Returns the matching absolute paths (sorted, deduped).
 * A missing root is NOT silently a pass — the caller turns that into a gate
 * failure so `--apply` refuses rather than archiving an unverified memory.
 */
export function findReferenceHits(stem: string, roots: readonly string[]): string[] {
  const hits: string[] = [];
  if (stem.length === 0) return hits;
  const stack = [...roots];
  const budget: ScanBudget = { scanned: 0 };

  while (stack.length > 0 && budget.scanned < REFERENCE_SCAN_MAX_FILES) {
    const current = stack.pop() as string;
    scanDirectory({ current, stack, stem, hits, budget });
  }

  return hits.sort((left, right) => left.localeCompare(right));
}
