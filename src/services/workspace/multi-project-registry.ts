/**
 * Multi-project sid semantics (F3 / G29).
 *
 * A peaks session id is PROJECT-SCOPED: `peaks workspace init` in a second
 * project mints a second id, and neither id replaces the other. Before this
 * module the second init said nothing, so an LLM (or a human) reading the new
 * sid could mistake the first project's session for the active one, or the
 * second id for a corruption of the first.
 *
 * The record lives in the caller's own home store
 * (`<PEAKS_HOME or ~/.peaks>/multi-project/<callerId>.json`), keyed by the IDE
 * caller id, because "the same caller in another project" is the only fact
 * that can prove this is a SECOND project. The write is best-effort: a home
 * store that cannot be written never blocks `workspace init`. Entries whose
 * project directory is gone are pruned, so a deleted temp project
 * cannot keep announcing itself.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { peaksHome } from '../sop/sop-paths.js';
import { projectRootsMatch } from '../../shared/path-utils.js';
import { CALLER_ID_REGEX } from '../session/caller-id-types.js';
import { resolveCallerProjection } from '../session/resolve-caller-id.js';

/** The stable name the init envelope carries for this notice. */
export const MULTI_PROJECT_SESSION_CODE = 'MULTI_PROJECT_SESSION';

export type ProjectSessionEntry = {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly updatedAt: string;
};

export type MultiProjectNotice = {
  readonly code: typeof MULTI_PROJECT_SESSION_CODE;
  /** The other projects this caller was already bound in. */
  readonly otherProjects: readonly ProjectSessionEntry[];
  readonly message: string;
};

type RegistryShape = {
  readonly version: '1.0';
  readonly callerId: string;
  readonly projects: readonly ProjectSessionEntry[];
};

function registryPath(callerId: string, home: string): string {
  return join(home, 'multi-project', `${callerId}.json`);
}

type CallerResolution = { readonly callerId: string | null };

/** The caller id, or `{ callerId: null }` when no IDE/env signal resolved. */
function resolveCallerId(projectRoot: string): CallerResolution {
  try {
    const callerId = resolveCallerProjection({ projectRoot }).callerId;
    return { callerId: CALLER_ID_REGEX.test(callerId) ? callerId : null };
  } catch {
    // No IDE / env signal: there is no caller-keyed record to read or write.
    return { callerId: null };
  }
}

function isProjectSessionEntry(value: unknown): value is ProjectSessionEntry {
  if (value === null || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record['projectRoot'] === 'string' && typeof record['sessionId'] === 'string';
}

function readRegistry(path: string): ProjectSessionEntry[] {
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<RegistryShape>;
    const projects: unknown = parsed.projects;
    if (!Array.isArray(projects)) return [];
    return projects.filter(isProjectSessionEntry);
  } catch {
    // A corrupt registry cannot prove anything; rebuild it from this init.
    return [];
  }
}

function writeRegistry(path: string, callerId: string, projects: ProjectSessionEntry[]): void {
  const next: RegistryShape = { version: '1.0', callerId, projects };
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  } catch (error) {
    // Best-effort: the notice is an aid, never a gate on init — but a failed
    // write is still reported, so it cannot read as a successful record.
    process.stderr.write(`[multi-project-registry] write ${path} failed: ${String(error)}\n`);
  }
}

function describe(notice: readonly ProjectSessionEntry[], sessionId: string): string {
  const others = notice
    .map((entry) => `${entry.projectRoot} (session ${entry.sessionId})`)
    .join('; ');
  return (
    `${MULTI_PROJECT_SESSION_CODE}: this caller is already bound in ${notice.length} other ` +
    `project(s): ${others}. Session ids are project-scoped — this project now has its own ` +
    `session ${sessionId}, and the other projects keep theirs. Nothing was replaced.`
  );
}

/**
 * Record this project/session for `callerId` and return the named notice when
 * the caller was already bound in a DIFFERENT existing project.
 *
 * `home` and `callerId` are injectable for tests; production omits both and the
 * active IDE adapter plus `PEAKS_HOME` decide.
 */
export function recordProjectSession(input: {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly callerId?: string | null;
  readonly home?: string;
  readonly now?: string;
}): MultiProjectNotice | null {
  const callerId =
    input.callerId === undefined ? resolveCallerId(input.projectRoot).callerId : input.callerId;
  if (callerId === null || callerId === undefined || !CALLER_ID_REGEX.test(callerId)) return null;
  const home = input.home ?? peaksHome();
  const path = registryPath(callerId, home);
  const now = input.now ?? new Date().toISOString();

  const existing = readRegistry(path);
  const others = existing.filter(
    (entry) =>
      !projectRootsMatch(entry.projectRoot, input.projectRoot) && existsSync(entry.projectRoot)
  );

  // Prune entries for vanishing projects and replace this project's own row.
  const kept = existing.filter(
    (entry) =>
      existsSync(entry.projectRoot) && !projectRootsMatch(entry.projectRoot, input.projectRoot)
  );
  writeRegistry(path, callerId, [
    ...kept,
    { projectRoot: input.projectRoot, sessionId: input.sessionId, updatedAt: now }
  ]);

  if (others.length === 0) return null;
  return {
    code: MULTI_PROJECT_SESSION_CODE,
    otherProjects: [...others].sort((a, b) => a.projectRoot.localeCompare(b.projectRoot)),
    message: describe(others, input.sessionId)
  };
}
