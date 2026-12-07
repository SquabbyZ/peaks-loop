/**
 * The create-or-refresh-or-skip decision and the bundled-template boot for the
 * project-scan bootstrap flow.
 *
 * A PRESENT but unclassifiable project-scan.md never reaches the CREATE
 * branch: regenerating a file whose prose nobody can classify is how a
 * hand-written architecture note, a pinned-version warning and a memory block
 * get destroyed.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scanArchetype } from '../scan/archetype-service.js';
import { scanLibraries } from '../scan/libraries-service.js';
import { TEMPLATE_FILES, readTemplateStrict } from '../workspace/templates/project-scan/index.js';
import { refreshProjectScanOnDisk } from './project-scan-field-refresh.js';
import { deriveTechStack } from './project-scan-techstack.js';
import { buildExistingProjectScan, buildZeroToOneProjectScan } from './project-scan-content.js';
import { PROJECT_SCAN_DIR } from './project-scan-bootstrap-paths.js';

/**
 * Parse the frontmatter `schemaVersion` from an existing project-scan.md.
 *
 * Three answers, and the difference between them is load-bearing:
 *   - `null`   — no file at all. The caller may create one.
 *   - `1`      — a file this code understands. Refresh it in place.
 *   - `0`      — a file IS present but its version could not be read. The caller
 *                must NOT regenerate it: `0` exists precisely so that "present,
 *                unclassifiable" is never mistaken for "absent", because
 *                regenerating destroys whatever prose the file holds.
 *
 * CRLF-TOLERANT. `core.autocrlf=true` is the default on Windows, so a checkout
 * hands this function `---\r\n`. A pattern anchored on `\n` alone read such a
 * file as version 0 — which used to fall through to the CREATE branch and
 * overwrite hand-written architecture notes, pinned-version warnings and memory
 * blocks. Hence the `\r?\n` below, which is what keeps a Windows checkout out
 * of that branch.
 */
export function readExistingSchemaVersion(absPath: string): number | null {
  if (!existsSync(absPath)) return null;
  let raw: string;
  try {
    raw = readFileSync(absPath, 'utf8');
  } catch {
    return 0;
  }
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!match) return 0;
  const frontmatter = match[1] ?? '';
  const versionMatch = /^\s*schemaVersion:\s*(\d+)/m.exec(frontmatter);
  if (!versionMatch) return 0;
  const parsed = Number(versionMatch[1]);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

/**
 * Copy one bundled template into the project. Returns `true` when
 * the file was written, `false` when it was skipped (already present
 * without `--force-templates`).
 */
async function bootTemplate(args: {
  projectRoot: string;
  name: string;
  force: boolean;
}): Promise<boolean> {
  const destPath = join(args.projectRoot, PROJECT_SCAN_DIR, args.name);
  if (existsSync(destPath) && !args.force) {
    return false;
  }
  const content = await readTemplateStrict(args.name);
  writeFileSync(destPath, content, 'utf8');
  return true;
}

/** What the create-or-refresh-or-skip decision reached, and why. */
export type ScanWriteDecision = {
  readonly created: boolean;
  readonly skipped: boolean;
  readonly refreshed: boolean;
  readonly archetype?: string;
  readonly warning?: string;
};

/**
 * Write, refresh, or leave alone the project-scan.md, and say which happened.
 *
 * The three outcomes are mutually exclusive and each has a reason the envelope
 * has to carry:
 *   - CREATE only when the file is ABSENT (`existingVersion === null`);
 *   - REFRESH when a file is present and editable — at schemaVersion 1, or at an
 *     unreadable version (`0`), where the refresh rewrites the machine fields
 *     it can find and leaves everything else alone;
 *   - SKIP otherwise — including a still-0-1 project, whose placeholder is
 *     TRUTHFUL rather than stale.
 */
export async function decideProjectScanWrite(args: {
  readonly absPath: string;
  readonly projectRoot: string;
  readonly existingVersion: number | null;
  readonly zeroToOne: boolean;
  readonly refreshMachineFields: boolean;
}): Promise<ScanWriteDecision> {
  if (args.existingVersion !== null) {
    const outcome = await refreshProjectScanOnDisk({
      absolutePath: args.absPath,
      projectRoot: args.projectRoot,
      zeroToOne: args.zeroToOne,
      requested: args.refreshMachineFields
    });
    return {
      created: false,
      skipped: outcome.skipped,
      refreshed: outcome.refreshed,
      ...(outcome.warning !== undefined ? { warning: outcome.warning } : {})
    };
  }
  if (args.zeroToOne) {
    writeFileSync(args.absPath, buildZeroToOneProjectScan(), 'utf8');
    return { created: true, skipped: false, refreshed: false, archetype: 'unknown' };
  }
  const archetypeReport = await scanArchetype({ projectRoot: args.projectRoot });
  const libraryReport = await scanLibraries({ projectRoot: args.projectRoot });
  const content = buildExistingProjectScan({
    archetypeReport,
    libraryReport,
    techStack: deriveTechStack(args.projectRoot)
  });
  writeFileSync(args.absPath, content, 'utf8');
  return { created: true, skipped: false, refreshed: false, archetype: archetypeReport.archetype };
}

/** Boot the 4 bundled templates and count what was written vs preserved. */
export async function bootTemplates(args: {
  readonly projectRoot: string;
  readonly force: boolean;
}): Promise<{ readonly booted: number; readonly skipped: number }> {
  let booted = 0;
  let skipped = 0;
  for (const name of TEMPLATE_FILES) {
    const wrote = await bootTemplate({
      projectRoot: args.projectRoot,
      name,
      force: args.force
    });
    if (wrote) booted += 1;
    else skipped += 1;
  }
  return { booted, skipped };
}
