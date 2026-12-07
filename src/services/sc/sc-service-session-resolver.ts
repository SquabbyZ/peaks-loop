import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import { listPresenceLeases } from '../skills/presence-lease-service.js';
import type { ResolvedArtifactSession } from './sc-service-types.js';

/**
 * Resolve the canonical sid-scoped lease session id (replaces the removed
 * `active-skill.json` single-slot marker reader). Reads the workspace session
 * binding and returns its `sessionId` when at least one in-flight canonical
 * lease exists under `.peaks/_runtime/<sid>/leases/`; a stale binding with no
 * live presence must not produce a false `active-skill` tier hit.
 */
function readActiveSkillSessionId(projectRoot: string): string | null {
  const sessionId = readSessionJsonBinding(projectRoot);
  if (sessionId === null) return null;
  const leases = listPresenceLeases(projectRoot, sessionId);
  const hasInFlight = leases.some((l) => l.status === 'running' || l.status === 'preparing');
  return hasInFlight ? sessionId : null;
}

/**
 * Read the workspace session binding and return its `sessionId`, or null when
 * the file is missing / malformed.
 *
 * `<projectRoot>/.peaks/_runtime/session.json`; the legacy
 * `<projectRoot>/.peaks/.session.json` is a one-minor-release back-compat
 * fallback: if the new path is absent but the legacy path is present and valid,
 * the legacy value is used. The new path always wins when both exist.
 */
function readSessionJsonBinding(projectRoot: string): string | null {
  const newPath = join(defaultStateRoot(projectRoot), 'session.json');
  const legacyPath = join(projectRoot, '.peaks', '.session.json');
  const pathToRead = existsSync(newPath) ? newPath : legacyPath;
  if (!existsSync(pathToRead)) return null;
  let parsed: { sessionId?: unknown } | null = null;
  try {
    const raw = readFileSync(pathToRead, 'utf8');
    parsed = JSON.parse(raw) as { sessionId?: unknown };
  } catch {
    // A malformed binding is treated as absent rather than fatal.
    parsed = null;
  }
  if (parsed !== null && typeof parsed.sessionId === 'string' && parsed.sessionId.length > 0) {
    return parsed.sessionId;
  }
  return null;
}

/**
 * The "marker" artifact whose existence under a session dir is the signal that
 * the session owns the slice. We look for `qa/test-cases/<sliceId>.md` first (a
 * present test plan is the most decisive signal of session ownership for a
 * slice id). If the test plan is absent we also accept
 * `qa/test-reports/<sliceId>.md` (a finished QA report is also decisive). When
 * neither exists for a candidate session, that session does not own the slice.
 */
function sessionOwnsSlice(projectRoot: string, sessionId: string, sliceId: string): boolean {
  // A session id can live at multiple umbrella locations:
  //   - `.peaks/_runtime/<sessionId>/` (legacy or top-level active)
  //   - `.peaks/retrospective/<sessionId>/` (shipped slice)
  //   - `.peaks/_dogfood/<sessionId>/` (dogfood evidence)
  const candidateDirs = [
    join(projectRoot, '.peaks', sessionId),
    join(projectRoot, '.peaks', 'retrospective', sessionId),
    join(projectRoot, '.peaks', '_dogfood', sessionId)
  ];
  for (const sessionDir of candidateDirs) {
    if (!existsSync(sessionDir)) continue;
    for (const marker of [`qa/test-cases/${sliceId}.md`, `qa/test-reports/${sliceId}.md`]) {
      if (existsSync(join(sessionDir, marker))) return true;
    }
  }
  return false;
}

/**
 * Expand the top-level `.peaks/` entries into the candidate scope-dir names:
 * shipped slices live one level deeper under `retrospective/`, and dogfood
 * evidence under `_dogfood/`.
 */
function collectCandidateSessionIds(peaksRoot: string, topLevel: readonly string[]): string[] {
  const candidateSessionIds: string[] = [];
  for (const entry of topLevel) {
    if (entry === 'retrospective' || entry === '_dogfood') {
      candidateSessionIds.push(...readdirSyncSafe(join(peaksRoot, entry)));
    } else {
      candidateSessionIds.push(entry);
    }
  }
  candidateSessionIds.sort();
  return candidateSessionIds;
}

/**
 * Find a session dir under `<projectRoot>/.peaks/` that owns the slice (see
 * `sessionOwnsSlice`). Returns the first match in lexicographic order, or null
 * when no session owns the slice.
 */
function findSessionOwningSlice(projectRoot: string, sliceId: string): string | null {
  const peaksRoot = join(projectRoot, '.peaks');
  if (!existsSync(peaksRoot)) return null;
  let topLevel: string[] | null = null;
  try {
    topLevel = readdirSync(peaksRoot);
  } catch {
    // An unreadable `.peaks/` has no session dirs to search.
    topLevel = null;
  }
  if (topLevel === null) return null;
  topLevel.sort();
  // Both the legacy session-id format (`YYYY-MM-DD-session-<6hex>`) and the
  // new change-id format (`YYYY-MM-DD-<slug>`) are valid scope dir names.
  for (const id of collectCandidateSessionIds(peaksRoot, topLevel)) {
    // Reject files and other non-scope entries (e.g.
    // .peaks-init-hooks-decision.json, PROJECT.md, _runtime, memory, sops,
    // perf-baseline, etc.)
    if (!isScopeDirName(id)) continue;
    if (sessionOwnsSlice(projectRoot, id, sliceId)) {
      return id;
    }
  }
  return null;
}

/** Is this a valid legacy session-id OR new change-id dir name? */
function isScopeDirName(name: string): boolean {
  // Legacy: 2026-MM-DD-session-<6hex>
  if (/^\d{4}-\d{2}-\d{2}-session-[a-f0-9]+$/.test(name)) return true;
  // New: 2026-MM-DD-<slug> where slug is letters / digits / hyphens / dots.
  if (/^\d{4}-\d{2}-\d{2}-[\w.-]+$/.test(name)) return true;
  return false;
}

function readdirSyncSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * Resolve the session id that owns the slice's artifacts using a 3-tier
 * precedence:
 *
 *   1. The canonical sid-scoped lease projection under the bound session id.
 *   2. The workspace session binding's `sessionId`, if it points to a real
 *      session that owns the slice.
 *   3. The first session dir under `.peaks/` that owns the slice.
 *   4. Else `{ resolvedSessionId: null, candidateSources: [] }`.
 *
 * `candidateSources` reports which sources were checked before the resolver
 * found (or did not find) a winner; the list is in the order the resolver
 * consulted them, so the precedence is observable in the JSON envelope.
 */
export function resolveArtifactSession(
  projectRoot: string,
  sliceId: string
): ResolvedArtifactSession {
  const activeSkill = readActiveSkillSessionId(projectRoot);
  if (activeSkill !== null && sessionOwnsSlice(projectRoot, activeSkill, sliceId)) {
    return { resolvedSessionId: activeSkill, candidateSources: ['active-skill'] };
  }

  const sessionJson = readSessionJsonBinding(projectRoot);
  if (sessionJson !== null && sessionOwnsSlice(projectRoot, sessionJson, sliceId)) {
    return { resolvedSessionId: sessionJson, candidateSources: ['active-skill', 'session-json'] };
  }

  const findHit = findSessionOwningSlice(projectRoot, sliceId);
  if (findHit !== null) {
    return {
      resolvedSessionId: findHit,
      candidateSources: ['active-skill', 'session-json', 'find-fallback']
    };
  }

  return { resolvedSessionId: null, candidateSources: [] };
}
