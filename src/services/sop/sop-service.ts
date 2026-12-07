import { readFile } from 'node:fs/promises';

import { resolveSopManifestPath } from './sop-paths.js';
import type { SopManifest } from './sop-types.js';

/**
 * SOP authoring substrate — Feature A, Slice 1.
 *
 * `initSop` scaffolds a user-authored SOP (manifest + registrable SKILL.md);
 * `lintSop` validates the manifest. No registry, no enforcement here — Slice 1
 * only lets users create and validate a SOP. The SOP id grammar
 * (SOP_ID_PATTERN: lowercase kebab, no dots/slashes) doubles as the path
 * traversal guard, matching how request artifacts guard their ids.
 *
 * SOP definitions are GLOBAL (`~/.peaks/sops/<id>/`, see ./sop-paths) so one
 * authored SOP is reusable across projects; only run-state is per-project. The
 * authoring ops here therefore take no projectRoot.
 *
 * The scaffold and lint implementations live in `./sop-service-scaffold` and
 * `./sop-service-lint`; both are re-exported here so this module remains the
 * single import site.
 */

export type {
  SopInitOptions,
  SopInitResult,
  SopLintFinding,
  SopLintOptions,
  SopLintResult,
  SopLintSeverity
} from './sop-service-types.js';

export { initSop } from './sop-service-scaffold.js';
export { lintSop } from './sop-service-lint.js';

/**
 * Read and JSON-parse a SOP manifest for EXECUTION, resolving project-first then
 * global (the project layer wins). Returns null when neither layer has it;
 * throws on malformed JSON. Callers that need validation should run lintSop.
 */
export async function readSopManifest(
  id: string,
  projectRoot?: string
): Promise<SopManifest | null> {
  const resolved = resolveSopManifestPath(id, projectRoot);
  if (resolved === null) {
    return null;
  }
  return JSON.parse(await readFile(resolved.path, 'utf8')) as SopManifest;
}
