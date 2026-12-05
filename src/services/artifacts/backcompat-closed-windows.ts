/**
 * Which back-compat windows are closed, and which of them a session has
 * declared N/A.
 *
 * Split out of `backcompat-acceptance.ts` (which is at the file-size cap): the
 * tracked-list decision and the session-scoped N/A decision are two different
 * questions, and keeping the window enumeration here lets the new N/A reader
 * share the repository's ONE artifact resolver instead of re-deriving it.
 *
 * The N/A record covers ONLY a closed window whose artifact is absent. A
 * present artifact is not a "closed window" here at all, so an N/A record can
 * never suppress an existence or body check — those stay in `judgeClosedWindow`
 * and the transition table.
 */
import { missingPrerequisiteWarning } from './prerequisite-checks.js';
import {
  resolvePrerequisiteAbsolutePathWithFallback,
  sessionRootsFor,
  type SessionRoots
} from './prerequisite-path-resolver.js';
import type { ArtifactPrerequisite } from './artifact-prerequisites.js';
import { readPrereqNaSafe, type PrereqNaEntry } from './prereq-na-store.js';

/** One closed window whose artifact is absent. `path` is the DECLARED path
 *  (one key per artifact class); `aliases` are pre-rid keys an upgraded project
 *  may already track. */
export type ClosedBackCompatWindow = {
  path: string;
  until: string;
  aliases: (string | undefined)[];
};

async function closedWindows(
  requirements: ReadonlyArray<ArtifactPrerequisite>,
  installedVersion: string,
  requestId: string,
  roots: SessionRoots
): Promise<ClosedBackCompatWindow[]> {
  const closed: ClosedBackCompatWindow[] = [];
  for (const prerequisite of requirements) {
    const until = prerequisite.backCompatUntil;
    const relative = prerequisite.relativePath;
    const aliases = [prerequisite.legacyRelativePath, ...(prerequisite.legacyRelativePaths ?? [])];
    const softWarning = missingPrerequisiteWarning(prerequisite, relative, installedVersion);
    if (until === undefined || softWarning?.expiredWindow === undefined) continue;
    const absolute = await resolvePrerequisiteAbsolutePathWithFallback(
      roots.canonical,
      roots.legacy,
      prerequisite,
      requestId
    );
    if (absolute === null) closed.push({ path: relative, until, aliases });
  }
  return closed;
}

/** The N/A entry covering `window`, matched against the declared path, any
 *  tracked alias, and the `<rid>`-substituted form of either. */
function matchingNaEntry(
  window: ClosedBackCompatWindow,
  entries: readonly PrereqNaEntry[],
  requestId: string
): PrereqNaEntry | undefined {
  const candidates = [window.path, ...window.aliases]
    .filter(
      (candidate): candidate is string => typeof candidate === 'string' && candidate.length > 0
    )
    .flatMap((candidate) => [candidate, candidate.replace('<rid>', requestId)]);
  return entries.find((entry) => candidates.includes(entry.prereq));
}

/**
 * Every closed, artifact-absent window plus the warnings for the ones this
 * session declared N/A. `windows` is what still needs a tracked acceptance (or
 * a produced artifact); `warnings` are the accepted N/A records.
 */
export async function closedWindowsWithPrereqNa(args: {
  readonly requirements: ReadonlyArray<ArtifactPrerequisite>;
  readonly installedVersion: string;
  readonly requestId: string;
  readonly projectRoot: string;
  readonly sessionId?: string | undefined;
}): Promise<{ readonly windows: ClosedBackCompatWindow[]; readonly warnings: string[] }> {
  const roots = sessionRootsFor(args.projectRoot, args.sessionId);
  const closed = await closedWindows(
    args.requirements,
    args.installedVersion,
    args.requestId,
    roots
  );
  if (closed.length === 0) return { windows: [], warnings: [] };
  const entries =
    args.sessionId === undefined
      ? []
      : readPrereqNaSafe(args.projectRoot, args.sessionId, args.requestId);
  const windows: ClosedBackCompatWindow[] = [];
  const warnings: string[] = [];
  for (const window of closed) {
    const entry = matchingNaEntry(window, entries, args.requestId);
    if (entry === undefined) {
      windows.push(window);
      continue;
    }
    warnings.push(
      `prereq-na accepted expired back-compat window: ${window.path} until ${window.until} — ${entry.reason}`
    );
  }
  return { windows, warnings };
}
