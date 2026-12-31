// src/cli/exec-fast-root.ts
//
// Minimal manifest-path resolution for the thin exec fast path. Project-root
// resolution (including the outer-session cache rule) is shared with the CLI
// action in `src/services/exec/exec-project-root.ts`, so the fast path and the
// in-process command cannot disagree about which project/session a run targets.

import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

/** Same relative-manifest lookup the exec service performs. */
export function resolveManifestPathLight(
  projectRoot: string,
  manifest: string,
  cwd: string
): string {
  if (isAbsolute(manifest)) return manifest;
  const fromRoot = resolve(projectRoot, manifest);
  if (existsSync(fromRoot)) return fromRoot;
  const fromCwd = resolve(cwd, manifest);
  return existsSync(fromCwd) ? fromCwd : fromRoot;
}
