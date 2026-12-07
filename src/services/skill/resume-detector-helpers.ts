/**
 * `src/services/skill/resume-detector-helpers.ts`
 *
 * Session-directory resolution and request-artifact reading for the resume
 * detector. Split out of `resume-detector.ts` in the size-debt batch: the
 * legacy-path fallback, sorting and rid derivation are unchanged.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { requestIdFromFileName } from '../../shared/incrementing-number.js';
import { readArtifactState } from '../artifacts/request-artifact-state-helpers.js';
import type { RequestState } from './resume-detector-types.js';

/**
 * Resolve the session directory. Prefers the canonical
 * `.peaks/_runtime/<sid>/`; falls back to the legacy
 * `.peaks/_runtime/<sid>/` (one level up from the runtime root) for one
 * minor release. Returns `null` when neither path exists.
 */
export function resolveSessionDir(
  sid: string,
  peaksRoot: string
): { sessionDir: string; usedLegacyPath: boolean } | null {
  const canonical = join(peaksRoot, sid);
  if (existsSync(canonical)) {
    return { sessionDir: canonical, usedLegacyPath: false };
  }
  const legacy = join(peaksRoot, '..', sid);
  if (existsSync(legacy)) {
    return { sessionDir: legacy, usedLegacyPath: true };
  }
  return null;
}

/** Empty string (not 'unknown') when the artifact has no state line — `primaryPrd.state.length > 0` below depends on that. */
function extractState(content: string): string {
  return readArtifactState(content) ?? '';
}

function hasAbandonedTransitionNote(content: string): boolean {
  return /user-requested-abandon/.test(content);
}

export function readRequestStates(sessionDir: string, role: 'prd' | 'rd' | 'qa'): RequestState[] {
  const dir = join(sessionDir, role, 'requests');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f): f is string => typeof f === 'string' && f.endsWith('.md'))
    .sort()
    .map((filename) => {
      const full = join(dir, filename);
      const content = readFileSync(full, 'utf8');
      return {
        filename,
        state: extractState(content),
        abandoned: hasAbandonedTransitionNote(content)
      };
    });
}

/**
 * The `<rid>` a request filename carries: the `.md` suffix and the `<NNN>-` prefix
 * `request init` writes, both dropped by the reader that owns them — so this
 * module cannot be left behind by a writer that moves the family. It used to spell
 * its own `^0\d{2}-` here, which agreed with that reader only until the family was
 * widened, and then reported a different id for the same file. A looser `^\d+-`
 * would instead eat the leading year of every real rid, which is date-shaped.
 */
export function ridOf(filename: string): string {
  return requestIdFromFileName(filename) ?? filename.replace(/\.md$/, '');
}

export function pickPrimary(states: RequestState[]): RequestState | null {
  if (states.length === 0) return null;
  return states[0] ?? null;
}
