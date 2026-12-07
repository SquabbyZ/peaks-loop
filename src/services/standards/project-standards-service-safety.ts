/**
 * project-standards-service-safety — path containment guards, the write
 * plan builder and the apply step for the project standards initializer.
 */
import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir as osHomedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  assertSafeConstitutionPath,
  isConstitutionPath,
  isInsidePath,
  type ConstitutionFileUpdate,
  type ConstitutionUpdate
} from './standards-constitution.js';
import { applyConstitutionFile, writeNewFile } from './standards-files.js';
import type { StandardsTemplate } from './standards-templates.js';
import {
  ProjectStandardsWriteTargetError,
  type ProjectStandardsInitPlan,
  type ProjectStandardsUpdatePlan,
  type StandardsWrite,
  type StandardsWriteStatus
} from './project-standards-service-types.js';

export function normalizeRoot(path: string): string {
  return realpathSync(resolve(path));
}

function assertDirectoryNotSymlink(path: string): void {
  if (existsSync(path) && lstatSync(path).isSymbolicLink()) {
    throw new Error('Project standards directory must stay inside the project root');
  }
}

function assertRealPathInsideProject(path: string, projectRoot: string): void {
  if (!isInsidePath(realpathSync(path), projectRoot)) {
    throw new Error('Project standards write target must stay inside the project root');
  }
}

function assertWritablePathInsideProject(path: string, projectRoot: string): void {
  let currentPath = path;
  while (!existsSync(currentPath)) {
    currentPath = dirname(currentPath);
  }
  assertRealPathInsideProject(currentPath, projectRoot);
}

export function assertSafeStandardsRoot(projectRoot: string): string {
  const resolvedRoot = normalizeRoot(projectRoot);
  const claudeDir = join(resolvedRoot, '.claude');
  const rulesDir = join(claudeDir, 'rules');
  const peaksDir = join(resolvedRoot, '.peaks');
  const peaksStandardsDir = join(peaksDir, 'standards');
  assertDirectoryNotSymlink(claudeDir);
  assertDirectoryNotSymlink(rulesDir);
  // 2.0 canonical layout — same symlink/junction protection as
  // the legacy `.claude/rules/` tree. A symlinked `.peaks/standards/`
  // is a write-target escape attempt and must be rejected.
  assertDirectoryNotSymlink(peaksDir);
  assertDirectoryNotSymlink(peaksStandardsDir);

  if (existsSync(rulesDir)) {
    assertRealPathInsideProject(rulesDir, resolvedRoot);
    return realpathSync(rulesDir);
  }

  return rulesDir;
}

export function getPendingStandardsRuleWrites(plan: ProjectStandardsInitPlan): StandardsWrite[] {
  return plan.plannedWrites.filter(
    (write) => !isConstitutionPath(write.relativePath) && write.status !== 'existing'
  );
}

export function prevalidateWrites(
  projectRoot: string,
  writes: StandardsWrite[],
  resolveHomedir: () => string = osHomedir
): void {
  const homeRoot = resolveHomedir();
  for (const write of writes) {
    const targetPath = resolve(write.filePath);
    const targetDir = dirname(targetPath);
    assertWritablePathInsideProject(targetDir, projectRoot);
    if (isConstitutionPath(write.relativePath)) {
      assertSafeConstitutionPath(targetPath, projectRoot);
    }
    assertNotHomedirBaseline(targetPath, projectRoot, homeRoot);
  }
}

function assertNotHomedirBaseline(targetPath: string, projectRoot: string, homeRoot: string): void {
  if (homeRoot === '' || projectRoot === '') return;
  const realProjectRoot = normalizeRoot(projectRoot);
  const realHomeRoot = normalizeRoot(homeRoot);
  // Canonical "rules wrote to global instead of project" bug: when the
  // resolved projectRoot IS the user-level homedir, the planned write
  // would land at `~/.claude/**`, polluting the baseline installed by
  // `scripts/install-skills.mjs`. Defense in depth: never silently
  // write to the user-level baseline.
  //
  // Note: we deliberately do NOT reject projects that are merely
  // subdirectories of homedir (e.g. `~/Desktop/test/platform-rag-web`).
  // Those are normal consumer projects; the writes go to
  // `<projectRoot>/.claude/**`, NOT to `<homedir>/.claude/**`. The
  // second check below is the real protection: it inspects whether the
  // resolved write target itself lands inside `<homedir>/.claude/`,
  // which only fires for the canonical bug case (or any accidental
  // `~/` reference in the call chain that lands in `.claude/`).
  if (realProjectRoot === realHomeRoot) {
    throw new ProjectStandardsWriteTargetError({
      filePath: targetPath,
      projectRoot: realProjectRoot,
      reason: 'resolves-to-homedir-claude'
    });
  }
  // Reject if the resolved write target itself lands inside the
  // homedir's `.claude/` tree. This catches accidental `~/` usage anywhere
  // in the call chain even when projectRoot is sane. Walk up to the first
  // existing ancestor so realpathSync does not ENOENT on a planned file.
  const homeClaudeDir = join(realHomeRoot, '.claude');
  const realHomeClaudeDir = existsSync(homeClaudeDir) ? realpathSync(homeClaudeDir) : homeClaudeDir;
  let cursor = targetPath;
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  if (!existsSync(cursor)) return; // Nothing on disk to inspect; the project-root check above already covered the case.
  const realTargetAncestor = realpathSync(cursor);
  if (isInsidePath(realTargetAncestor, realHomeClaudeDir)) {
    throw new ProjectStandardsWriteTargetError({
      filePath: realTargetAncestor,
      projectRoot: realProjectRoot,
      reason: 'resolves-to-homedir-claude'
    });
  }
}

export function writeMissingStandardsRules(
  plan: ProjectStandardsInitPlan,
  writes = getPendingStandardsRuleWrites(plan)
): string[] {
  const writtenFiles: string[] = [];

  for (const write of writes) {
    const targetPath = resolve(write.filePath);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeNewFile(targetPath, write.content);
    writtenFiles.push(write.relativePath);
  }

  return writtenFiles;
}

/**
 * The write plan for ONE template.
 * A constitution file's plan comes from the four-state planner, so `init` and
 * `update` decide the same thing about the same file; a rules file's plan
 * stays the simpler one: an existing file is left alone.
 */
export function buildWrite(
  projectRoot: string,
  template: StandardsTemplate,
  constitutionUpdate: ConstitutionUpdate
): StandardsWrite {
  const plans = [constitutionUpdate.body, constitutionUpdate.pointer].filter(
    (plan): plan is ConstitutionFileUpdate => plan !== null
  );
  const constitutionPlan = plans.find((plan) => plan.relativePath === template.relativePath);
  if (constitutionPlan !== undefined) {
    return {
      relativePath: constitutionPlan.relativePath,
      filePath: constitutionPlan.filePath,
      content: constitutionPlan.content,
      status: constitutionPlan.status
    };
  }
  const filePath = resolve(projectRoot, template.relativePath);
  return { ...template, filePath, status: existsSync(filePath) ? 'existing' : 'planned' };
}

/**
 * Write the rules files and the constitution files of one update run.
 *
 * Returns the status each constitution file ended at.
 */
export function applyUpdateWrites(input: {
  readonly plan: ProjectStandardsUpdatePlan;
  readonly writtenFiles: string[];
  readonly appendedFiles: string[];
  readonly resolveHomedir: () => string;
}): {
  readonly bodyStatus: StandardsWriteStatus;
  readonly pointerStatus: StandardsWriteStatus | null;
} {
  const pointerPlan = input.plan.constitutionUpdate.pointer;
  assertSafeStandardsRoot(input.plan.projectRoot);
  const pendingRuleWrites = getPendingStandardsRuleWrites(input.plan);
  prevalidateWrites(input.plan.projectRoot, pendingRuleWrites, input.resolveHomedir);
  input.writtenFiles.push(...writeMissingStandardsRules(input.plan, pendingRuleWrites));
  const prevalidate = (file: ConstitutionFileUpdate): void =>
    prevalidateWrites(input.plan.projectRoot, [file], input.resolveHomedir);
  const bodyStatus = applyConstitutionFile({
    file: input.plan.constitutionUpdate.body,
    writtenFiles: input.writtenFiles,
    appendedFiles: input.appendedFiles,
    prevalidate
  });
  if (pointerPlan === null) return { bodyStatus, pointerStatus: null };
  const pointerStatus = applyConstitutionFile({
    file: pointerPlan,
    writtenFiles: input.writtenFiles,
    appendedFiles: input.appendedFiles,
    prevalidate
  });
  return { bodyStatus, pointerStatus };
}
