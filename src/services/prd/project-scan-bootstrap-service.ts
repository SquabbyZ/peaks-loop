/**
 * (PRD G1 + G2 + G4b / AC1-AC10 / R1-R4).
 *
 * Owns the "first time a project enters Peaks-Loop" bootstrap flow:
 *   - 0-1 detection (no package.json OR no source files)
 *   - writes `.peaks/project-scan/project-scan.md` with empty placeholders
 *     for 0-1 projects, or with archetype + libraryVersions for existing
 *     projects (calling `scanArchetype` + `scanLibraries` directly, not
 *     forking a CLI process)
 *   - boots the 4 audit/business templates (bundled in repo at
 *     `src/services/workspace/templates/project-scan/`) into
 *     `.peaks/project-scan/` (AC9)
 *   - idempotent: skips re-writes when the existing file is at
 *     schemaVersion:1 (AC3); `refreshMachineFields` rewrites only the
 *     machine-derivable fields of such a file (see
 *     `project-scan-field-refresh.ts`), and `forceTemplates` overrides the
 *     4 bundled templates' skip
 *
 * Called by:
 *   - `peaks project context` (via `generateProjectContext`)
 *   - `peaks workspace init` (main path)
 *
 * The "5 templates" count: 4 bundled audit/business files + the
 * dynamically-generated `project-scan.md` produced by this service.
 * `templatesBooted` reflects the count of files actually written;
 * `templatesSkipped` reflects files already present (sediment-protected).
 *
 * Detection lives in `project-scan-bootstrap-detect.ts` and the write decision
 * in `project-scan-bootstrap-write.ts`.
 */

import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { isZeroToOneProject } from './project-scan-bootstrap-detect.js';
import {
  bootTemplates,
  decideProjectScanWrite,
  readExistingSchemaVersion
} from './project-scan-bootstrap-write.js';
import { PROJECT_SCAN_DIR, PROJECT_SCAN_PATH } from './project-scan-bootstrap-paths.js';

export type BootstrapProjectScanOptions = {
  readonly projectRoot: string;
  /**
   * Rewrite the machine-derivable frontmatter fields (`capturedAt`,
   * `techStack`, `libraryVersions`) of an existing `schemaVersion: 1`
   * project-scan.md, preserving every other byte. A file that was never
   * populated (empty `architecture` AND empty `techStack`) is refreshed even
   * without this option — it is a shell, not sediment.
   */
  readonly refreshMachineFields?: boolean;
  /** Override the bundled-template skip and overwrite audit/business files. */
  readonly forceTemplates?: boolean;
};

export type BootstrapProjectScanEnvelope = {
  /** True iff project-scan.md was written by this call. */
  readonly created: boolean;
  /** True iff project-scan.md existed and was skipped (idempotent). */
  readonly skipped: boolean;
  /** True iff only the machine-derivable frontmatter fields were rewritten. */
  readonly refreshed: boolean;
  /** Count of files written to .peaks/project-scan/ (1 project-scan.md + N templates). */
  readonly templatesBooted: number;
  /** Count of files already present and skipped (sediment-preserved). */
  readonly templatesSkipped: number;
  /** Absolute path to the project-scan.md file (whether written or pre-existing). */
  readonly projectScanPath: string;
  /** Resolved archetype (when existing-project path was taken). */
  readonly archetype?: string;
  /** Why an existing project-scan.md could not be machine-refreshed. */
  readonly refreshWarning?: string;
  /** Total wall-time of the bootstrap call. */
  readonly durationMs: number;
};

/**
 * Ensure `.peaks/project-scan/` exists. Idempotent.
 */
function ensureProjectScanDir(projectRoot: string): void {
  const dir = join(projectRoot, PROJECT_SCAN_DIR);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

/**
 * Public entry point. See the file header for the full contract.
 */
export async function bootstrapProjectScan(
  options: BootstrapProjectScanOptions
): Promise<BootstrapProjectScanEnvelope> {
  const startedAt = Date.now();
  ensureProjectScanDir(options.projectRoot);
  const projectScanAbsPath = join(options.projectRoot, PROJECT_SCAN_PATH);

  const decision = await decideProjectScanWrite({
    absPath: projectScanAbsPath,
    projectRoot: options.projectRoot,
    existingVersion: readExistingSchemaVersion(projectScanAbsPath),
    zeroToOne: isZeroToOneProject(options.projectRoot),
    refreshMachineFields: options.refreshMachineFields === true
  });

  const templates = await bootTemplates({
    projectRoot: options.projectRoot,
    force: options.forceTemplates === true
  });

  // The project-scan.md this call wrote (or preserved) counts as 1 template.
  return {
    created: decision.created,
    skipped: decision.skipped,
    refreshed: decision.refreshed,
    templatesBooted: templates.booted + (decision.created ? 1 : 0),
    templatesSkipped: templates.skipped + (decision.created ? 0 : 1),
    projectScanPath: projectScanAbsPath,
    ...(decision.archetype !== undefined ? { archetype: decision.archetype } : {}),
    ...(decision.warning !== undefined ? { refreshWarning: decision.warning } : {}),
    durationMs: Date.now() - startedAt
  };
}
