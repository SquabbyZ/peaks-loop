/**
 * Package-local copy of `npmExecCacheRoots` from the main repo's
 * `src/shared/npm-cache.ts`. The OCR probe asks the same "is the pinned
 * package already in the npm exec cache?" question.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';

/** `<npm cache>/_npx` candidates: the per-user defaults, and nothing else. */
export function npmExecCacheRoots(): string[] {
  // Resolved per call, never at module load: callers that relocate the home
  // (tests, and any future sandboxed run) must see the relocation.
  const roots: string[] = [join(homedir(), '.npm', '_npx')];
  if (process.platform === 'win32') {
    for (const key of ['LOCALAPPDATA', 'APPDATA']) {
      const base = process.env[key];
      if (base !== undefined && base.length > 0) {
        roots.push(join(base, 'npm-cache', '_npx'));
      }
    }
  }
  return roots;
}
