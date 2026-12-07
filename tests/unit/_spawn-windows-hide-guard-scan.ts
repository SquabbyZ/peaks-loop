// tests/unit/spawn-windows-hide-guard-scan.ts
//
// The tree walk and the one scan the windowsHide drift guard ratchets, split
// out of spawn-windows-hide-guard.test.ts (5.0.8). The detection semantics are
// unchanged.

import { readFileSync, readdirSync, type Dirent } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import {
  PRUNED_DIRECTORY_NAMES,
  PROJECT_ROOT,
  SCAN_ROOTS,
  SCANNED_EXTENSIONS,
  type SpawnSite,
  importsChildProcess,
  parseSource,
  toPosix
} from './_spawn-windows-hide-guard-ast.js';
import { mocksChildProcess, sitesOfSourceFile } from './_spawn-windows-hide-guard-bindings.js';

// ---------------------------------------------------------------------------
// Discovery — part 1: the walk. Reads nothing, prunes by name only.
// ---------------------------------------------------------------------------

function collectCandidateFiles(): readonly string[] {
  const found: string[] = [];
  const pending: string[] = SCAN_ROOTS.map((root) => resolve(PROJECT_ROOT, root));

  while (pending.length > 0) {
    const dir = pending.pop();
    if (dir === undefined) break;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      // A root that does not exist in a given checkout is not an error.
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        // `continue`, never `return` — the rest of this directory and every
        // queued sibling directory still get visited.
        if (PRUNED_DIRECTORY_NAMES.has(entry.name)) continue;
        pending.push(join(dir, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;
      if (!SCANNED_EXTENSIONS.has(extname(entry.name))) continue;
      found.push(toPosix(relative(PROJECT_ROOT, join(dir, entry.name))));
    }
  }

  return found.sort();
}
// ---------------------------------------------------------------------------
// The one scan. Everything below reads from this; nothing below re-parses.
// ---------------------------------------------------------------------------

type Scan = {
  readonly candidates: readonly string[];
  /** Files that introduce `child_process` via any supported shape. */
  readonly protectedFiles: readonly string[];
  readonly siteCounts: ReadonlyMap<string, number>;
  readonly violations: readonly { readonly file: string; readonly site: SpawnSite }[];
  /** Discovered — not typed. See `mocked-module exemptions …` below. */
  readonly mockedFiles: readonly string[];
};

export const SCAN: Scan = (() => {
  const candidates = collectCandidateFiles();
  const protectedFiles: string[] = [];
  const siteCounts = new Map<string, number>();
  const violations: { file: string; site: SpawnSite }[] = [];
  const mockedFiles: string[] = [];

  for (const file of candidates) {
    const source = readFileSync(resolve(PROJECT_ROOT, file), 'utf8');
    if (!source.includes('child_process')) continue; // per-file prefilter; walk already done
    const sourceFile = parseSource(source, file);
    if (!importsChildProcess(sourceFile)) continue;
    if (mocksChildProcess(sourceFile)) mockedFiles.push(file);
    const sites = sitesOfSourceFile(sourceFile);
    protectedFiles.push(file);
    siteCounts.set(file, sites.length);
    for (const site of sites) {
      if (!site.ok) violations.push({ file, site });
    }
  }

  return {
    candidates,
    protectedFiles: [...protectedFiles].sort(),
    siteCounts,
    violations,
    mockedFiles: [...mockedFiles].sort()
  };
})();

export const formatViolation = (entry: {
  readonly file: string;
  readonly site: SpawnSite;
}): string => `${entry.file}:${entry.site.line} ${entry.site.callee}(…) — ${entry.site.why}`;

/**
 * A file that imports `child_process` but where the scanner resolves ZERO call
 * sites is the dangerous case: it looks guarded, it passes, and it is invisible.
 * Such files are listed here EXPLICITLY, with the reason, so that silence is an
 * act rather than an accident. Adding an entry is deliberate, and
 * `keeps NO_RESOLVED_CALL_SITES exact` fails if a listed file starts spawning
 * again, stops importing, or gets mocked. Mocked files are the other source of
 * zero sites and are handled by the `SCAN.mockedFiles` rule instead.
 *
 * This is the anti-silence assertion from the first slice, widened. It used to
 * be `GUARDED_FILES.filter(collectSites(f).length === 0)` over a hand-typed
 * list, which could only ever fail for a path someone had already added.
 */
export const NO_RESOLVED_CALL_SITES: readonly { readonly file: string; readonly why: string }[] = [
  // Empty by intent, not by omission. The one entry this list ever held —
  // `src/services/dispatch/post-merge.ts`, "imports `execFileSync` and never
  // calls it — a dead import left by the merge-back refactor" — was paid off by
  // slice S7, which removed the dead import. Per the doctrine above ("stops
  // importing ... fails here"), paying the debt deletes the entry: the file no
  // longer imports `child_process`, so it cannot be a silent zero-site file.
];

/**
 * Files this slice did NOT fix, with the EXACT number of un-hidden call sites
 * each still has. A ratchet, not an allowlist:
 *   - growth fails (`count` is an equality, not a ceiling), so a new un-hidden
 *     spawn added to a debt file is caught;
 *   - shrinkage ALSO fails, so the table cannot go stale — fix a site and you
 *     must lower the number here; fix the last one and the entry must be
 *     deleted. That is what keeps this table from drifting into a place where
 *     nobody looks.
 * Files that are fully clean today are not listed at all: a clean file is
 * covered by `no file has an un-hidden child_process call site …` for free,
 * because scope is discovered rather than declared.
 */
export const KNOWN_DEBT: readonly { readonly file: string; readonly count: number }[] = [];

export const debtFor = (file: string): number =>
  KNOWN_DEBT.find((debt) => debt.file === file)?.count ?? 0;

/** Violations that can actually pop a window: mock-only files excluded. */
export const LIVE_VIOLATIONS = SCAN.violations.filter(
  (entry) => !SCAN.mockedFiles.includes(entry.file)
);

export const liveCountsByFile = (): readonly { file: string; count: number }[] => {
  const counts = new Map<string, number>();
  for (const entry of LIVE_VIOLATIONS) counts.set(entry.file, (counts.get(entry.file) ?? 0) + 1);
  return [...counts.entries()]
    .map(([file, count]) => ({ file, count }))
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
};
