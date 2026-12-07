/**
 * peaks standards migrate — .claude/rules/ tree thinning.
 *
 * The 1.x peaks-loop install copied a thick .claude/rules
 * tree (skill-first / CLI-auxiliary / dogfood / commit-trailer
 * rules) into consumer projects. In 2.0, the canonical rules
 * live at .peaks/standards/ and every markdown file under
 * .claude/rules becomes a 2-line pointer to the canonical path.
 *
 * The service:
 *   1. Backs up the existing `.claude/rules/` tree to
 *      `.claude/rules/.peaks-2.0-backup-<ts>/` (timestamped;
 *      safe to run multiple times).
 *   2. Replaces each .md file under .claude/rules (recursive)
 *      with a 2-line pointer.
 *   3. Scaffolds the 2.0 canonical rules at
 *      `.peaks/standards/{common,typescript}/`, but
 *      never overwrites existing files in `.peaks/standards/`.
 *
 * All operations are gated by `apply: true`. Dry-run mode
 * returns the would-change diff without writing.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { detectLanguage } from './project-standards-service.js';
import { detectProjectScripts } from './project-scripts.js';
import { DEFAULT_CONSTITUTION, scaffoldConstitutionFiles } from './standards-constitution.js';
import { CANONICAL_2_0_COMMON_FILES } from './migrate-claude-rules-canonical.js';

export interface MigrateClaudeRulesInput {
  readonly projectRoot: string;
  readonly apply?: boolean;
}

export interface MigrateClaudeRulesData {
  readonly backupPath: string | null;
  readonly thinnedFiles: readonly string[];
  readonly scaffoldedFiles: readonly string[];
  /**
   * The constitution files this migration created — `AGENTS.md` (the shared
   * cross-tool body) and the `CLAUDE.md` pointer that imports it. A file
   * that already existed is never overwritten.
   */
  readonly scaffoldedConstitutionFiles: readonly string[];
  readonly preservedFiles: readonly string[];
  readonly wouldChange: boolean;
  readonly applied: boolean;
  readonly nextActions: readonly string[];
}

export interface MigrateClaudeRulesResult {
  readonly ok: true;
  readonly data: MigrateClaudeRulesData;
  readonly warnings: readonly string[];
}

const POINTER_TEXT = (canonicalPath: string): string =>
  `# Canonical peaks-loop 2.0 rules live at: ${canonicalPath}\n# This file is a 2-line pointer. Edit the canonical file instead.\n`;

function timestampSlug(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function readMarkdownFilesRecursive(root: string): readonly string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  const stat = statSync(root);
  if (stat.isFile()) {
    return root.endsWith('.md') ? [root] : [];
  }
  if (!stat.isDirectory()) return [];
  for (const entry of readdirSync(root)) {
    out.push(...readMarkdownFilesRecursive(join(root, entry)));
  }
  return out;
}

function isAlreadyPointer(filePath: string): boolean {
  if (!existsSync(filePath)) return false;
  try {
    const body = readFileSync(filePath, 'utf8');
    return body.includes('Canonical peaks-loop 2.0 rules live at:');
  } catch {
    return false;
  }
}

const BACKUP_DIR_PREFIX = '.peaks-2.0-backup-';

/**
 * Exclude prior `.peaks-2.0-backup-*` directories created by an earlier run:
 * the backup is real content (not a pointer), so without this filter a second
 * run would treat it as a fresh thick tree and re-thin / re-scaffold over it.
 */
function collectThickFiles(
  existingRulesFiles: readonly string[],
  claudeRulesDir: string
): string[] {
  return existingRulesFiles.filter((f) => {
    if (isAlreadyPointer(f)) return false;
    const relFromRules = f.slice(claudeRulesDir.length + 1);
    const topSegment = relFromRules.split(/[\\/]/, 1)[0] ?? '';
    return !topSegment.startsWith(BACKUP_DIR_PREFIX);
  });
}

function resolveBackupPath(hasThickFiles: boolean, claudeRulesDir: string): string | null {
  // Computed eagerly so dry-run can preview the would-create location, but
  // only created on disk in apply mode.
  return hasThickFiles ? join(claudeRulesDir, `.peaks-2.0-backup-${timestampSlug()}`) : null;
}

function backupThickFiles(
  claudeRulesDir: string,
  backupPath: string | null,
  thickFiles: readonly string[],
  warnings: string[]
): void {
  if (backupPath === null) return;
  try {
    mkdirSync(backupPath, { recursive: true });
    for (const file of thickFiles) {
      const body = readFileSync(file, 'utf8');
      const rel = file.slice(claudeRulesDir.length + 1);
      const destPath = join(backupPath, rel);
      // Each nested language pack subdir needs materialising before writing.
      mkdirSync(dirname(destPath), { recursive: true });
      writeFileSync(destPath, body, 'utf8');
    }
  } catch (err) {
    warnings.push(`Backup step failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function thinThickFiles(
  thickFiles: readonly string[],
  canonicalRelPath: string,
  thinnedFiles: string[],
  warnings: string[]
): void {
  for (const file of thickFiles) {
    try {
      writeFileSync(file, POINTER_TEXT(canonicalRelPath), 'utf8');
      thinnedFiles.push(file);
    } catch (err) {
      warnings.push(
        `Thin step failed for ${file}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
}

function scaffoldCanonicalFiles(
  peaksStandardsDir: string,
  scaffoldedFiles: string[],
  preservedFiles: string[],
  warnings: string[]
): void {
  for (const file of CANONICAL_2_0_COMMON_FILES) {
    const dest = join(peaksStandardsDir, file.relPath);
    if (existsSync(dest)) {
      preservedFiles.push(dest);
      continue;
    }
    try {
      mkdirSync(join(dest, '..'), { recursive: true });
      writeFileSync(dest, file.content, 'utf8');
      scaffoldedFiles.push(dest);
    } catch (err) {
      warnings.push(
        `Scaffold step failed for ${file.relPath}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
}

function buildNextActions(params: {
  thinnedCount: number;
  scaffoldedCount: number;
  scaffoldedConstitutionFiles: readonly string[];
  preservedCount: number;
  backupPath: string | null;
  apply: boolean;
  wouldChange: boolean;
}): string[] {
  const nextActions: string[] = [];
  if (params.thinnedCount > 0) {
    nextActions.push(
      `Thinned ${params.thinnedCount} .md file(s) under .claude/rules (recursive) → 2-line pointer.`
    );
  }
  if (params.scaffoldedCount > 0) {
    nextActions.push(
      `Scaffolded ${params.scaffoldedCount} 2.0 canonical rule(s) at .peaks/standards/.`
    );
  }
  if (params.scaffoldedConstitutionFiles.length > 0) {
    nextActions.push(
      `Scaffolded constitution file(s): ${params.scaffoldedConstitutionFiles.join(', ')} (AGENTS.md carries the body; CLAUDE.md imports it).`
    );
  }
  if (params.preservedCount > 0) {
    nextActions.push(
      `Preserved ${params.preservedCount} existing .peaks/standards/ file(s) (no overwrite).`
    );
  }
  if (params.backupPath !== null) {
    nextActions.push(`Backup at ${params.backupPath} (git-ignored).`);
  }
  if (!params.apply && params.wouldChange) {
    nextActions.push('Re-run with --apply to perform the migration.');
  }
  return nextActions;
}

function scaffoldConstitution(projectRoot: string, canonicalRelPath: string): readonly string[] {
  return scaffoldConstitutionFiles({
    projectRoot,
    constitution: DEFAULT_CONSTITUTION,
    language: detectLanguage(projectRoot),
    scripts: detectProjectScripts(projectRoot),
    rulesRoot: canonicalRelPath.replace(/\/$/, '')
  });
}

export function migrateClaudeRules(input: MigrateClaudeRulesInput): MigrateClaudeRulesResult {
  const projectRoot = input.projectRoot;
  const apply = input.apply === true;
  const warnings: string[] = [];

  const claudeRulesDir = join(projectRoot, '.claude', 'rules');
  const peaksStandardsDir = join(projectRoot, '.peaks', 'standards');
  const canonicalRelPath = '.peaks/standards/';

  const existingRulesFiles = readMarkdownFilesRecursive(claudeRulesDir);
  const thickFiles = collectThickFiles(existingRulesFiles, claudeRulesDir);
  const hasThickFiles = thickFiles.length > 0;
  const computedBackupPath = resolveBackupPath(hasThickFiles, claudeRulesDir);
  const backupPath: string | null = apply ? computedBackupPath : null;

  const thinnedFiles: string[] = [];
  const scaffoldedFiles: string[] = [];
  const preservedFiles: string[] = [];
  const scaffoldedConstitutionFiles: string[] = [];
  // wouldChange is true iff there is at least one thick file to thin.
  const wouldChange = hasThickFiles;

  if (apply && hasThickFiles) {
    backupThickFiles(claudeRulesDir, backupPath, thickFiles, warnings);
    thinThickFiles(thickFiles, canonicalRelPath, thinnedFiles, warnings);
    scaffoldCanonicalFiles(peaksStandardsDir, scaffoldedFiles, preservedFiles, warnings);
    // Step 4: scaffold `AGENTS.md` (shared body) + the `CLAUDE.md` pointer;
    // existing files are never overwritten.
    scaffoldedConstitutionFiles.push(...scaffoldConstitution(projectRoot, canonicalRelPath));
  }

  const nextActions = buildNextActions({
    thinnedCount: thinnedFiles.length,
    scaffoldedCount: scaffoldedFiles.length,
    scaffoldedConstitutionFiles,
    preservedCount: preservedFiles.length,
    backupPath,
    apply,
    wouldChange
  });

  return {
    ok: true,
    data: {
      backupPath,
      thinnedFiles,
      scaffoldedFiles,
      scaffoldedConstitutionFiles,
      preservedFiles,
      wouldChange,
      applied: apply && hasThickFiles,
      nextActions
    },
    warnings
  };
}
