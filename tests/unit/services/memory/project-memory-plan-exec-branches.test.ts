// tests/unit/services/memory/project-memory-plan-exec-branches.test.ts
//
// Branch coverage for the project-memory extract and backup orchestrators:
// preview versus apply plans, sorting and dropped-block diagnostics, duplicate
// title refusal, idempotent write skips and index regeneration, write-target
// containment refusal, backup workspace containment, sensitive content
// refusal, nested backup copies, source containment refusal and the summary
// projectors.
//
// Dimensions covered: behavior, integration, render, a11y.
// Filesystem fixtures live under os.tmpdir(); isInsidePath is hooked only to
// force the containment-refusal branches.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

type InsidePredicate = (child: string, parent: string) => boolean;

const pathHooks = vi.hoisted(() => ({
  isInsidePath: null as ((child: string, parent: string, actual: InsidePredicate) => boolean) | null
}));

vi.mock('../../../../src/shared/path-utils.js', async () => {
  const actual = await vi.importActual<typeof import('../../../../src/shared/path-utils.js')>(
    '../../../../src/shared/path-utils.js'
  );
  return {
    ...actual,
    isInsidePath: (child: string, parent: string) =>
      pathHooks.isInsidePath
        ? pathHooks.isInsidePath(child, parent, actual.isInsidePath)
        : actual.isInsidePath(child, parent)
  };
});

import {
  START_MARKER,
  END_MARKER
} from '../../../../src/services/memory/project-memory-service/parsers/markdown-pure.js';
import {
  createProjectMemoryBackupPlan,
  createProjectMemoryExtractPlan,
  executeProjectMemoryBackup,
  executeProjectMemoryExtract,
  summarizeProjectMemoryBackupResult,
  summarizeProjectMemoryExtractResult
} from '../../../../src/services/memory/project-memory-service/index/project-memory-plan-exec.js';
import { normalizeRoot } from '../../../../src/services/memory/project-memory-service/store/paths.js';

declareDimensions('tests/unit/services/memory/project-memory-plan-exec-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];
const STORED_MEMORY = `---\nname: a\ndescription: A\nmetadata:\n  type: lesson\n---\n\nSafe body.\n`;

function tempRoot(prefix = 'peaks-plan-exec-'): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function block(title: string, body: string, kind = 'lesson'): string {
  return `${START_MARKER}\ntitle: ${title}\nkind: ${kind}\n---\n${body}\n${END_MARKER}`;
}

function writeArtifact(root: string, relativePath: string, content: string): string {
  const full = join(root, relativePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
  return full;
}

beforeEach(() => {
  pathHooks.isInsidePath = null;
});

afterEach(() => {
  pathHooks.isInsidePath = null;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — extract plan creation', () => {
  it('when artifacts hold valid and malformed blocks, should sort memories and report drops on a preview plan', () => {
    // given: two artifacts, one nested, with one valid block each plus a malformed block
    // when: createProjectMemoryExtractPlan runs without apply
    // then: memories sort by slug, paths are project-relative and the dropped block is reported
    const root = tempRoot();
    const first = writeArtifact(
      root,
      'artifacts/a.md',
      `${block('Zeta Lesson', 'Zeta body.')}\n\n${START_MARKER}\ntitle: Broken\n${END_MARKER}`
    );
    const second = writeArtifact(root, 'b.md', block('Alpha Lesson', 'Alpha body.', 'decision'));

    const plan = createProjectMemoryExtractPlan({
      projectRoot: root,
      artifactPaths: [first, second]
    });

    const memoryDir = join(normalizeRoot(root), '.peaks', 'memory');
    expect(plan.apply).toBe(false);
    expect(plan.projectRoot).toBe(normalizeRoot(root));
    expect(plan.primaryMemoryDir).toBe(memoryDir);
    expect(plan.backupPolicy).toBe('project-memory-primary-artifact-backup');
    expect(plan.extractedMemories.map((memory) => memory.title)).toEqual([
      'Alpha Lesson',
      'Zeta Lesson'
    ]);
    expect(plan.extractedMemories[0]).toMatchObject({
      kind: 'decision',
      sourceArtifact: 'b.md'
    });
    expect(plan.extractedMemories[1]?.sourceArtifact).toBe('artifacts/a.md');
    expect(plan.plannedWrites.map((write) => write.filePath)).toEqual([
      join(memoryDir, 'alpha-lesson.md'),
      join(memoryDir, 'zeta-lesson.md')
    ]);
    expect(plan.plannedWrites[0]?.content).toContain('name: alpha-lesson');
    expect(plan.droppedBlocks).toHaveLength(1);
    expect(plan.droppedBlocks[0]).toMatchObject({
      sourceArtifact: 'artifacts/a.md',
      reason: 'missing-separator'
    });
  });

  it('when two blocks resolve to the same slug, should refuse the whole plan with the duplicate slug', () => {
    // given: one artifact with two blocks whose titles differ only in case
    // when: createProjectMemoryExtractPlan runs
    // then: the duplicate-name error names the colliding slug
    const root = tempRoot();
    const artifact = writeArtifact(
      root,
      'dup.md',
      `${block('Dup Title', 'One body.')}\n\n${block('dup title', 'Two body.')}`
    );

    expect(() =>
      createProjectMemoryExtractPlan({ projectRoot: root, artifactPaths: [artifact] })
    ).toThrow('Duplicate memory titles are not allowed: dup-title');
  });

  it('when apply is true on the plan, should echo the flag and support an empty artifact list', () => {
    // given: an empty artifact list and an explicit apply flag
    // when: createProjectMemoryExtractPlan runs
    // then: the plan is empty and carries apply true
    const root = tempRoot();
    const plan = createProjectMemoryExtractPlan({
      projectRoot: root,
      artifactPaths: [],
      apply: true
    });
    expect(plan.apply).toBe(true);
    expect(plan.extractedMemories).toEqual([]);
    expect(plan.plannedWrites).toEqual([]);
    expect(plan.droppedBlocks).toEqual([]);
  });
});

describe('integration — extract execution', () => {
  it('when apply is false, should write nothing and return empty result arrays', () => {
    // given: a root with one valid artifact
    // when: executeProjectMemoryExtract runs without apply
    // then: no memory directory is created and written/skipped lists are empty
    const root = tempRoot();
    const artifact = writeArtifact(root, 'preview.md', block('Preview Memory', 'Body.'));

    const result = executeProjectMemoryExtract({
      projectRoot: root,
      artifactPaths: [artifact]
    });

    expect(result.apply).toBe(false);
    expect(result.writtenFiles).toEqual([]);
    expect(result.skippedWrites).toEqual([]);
    expect(existsSync(result.primaryMemoryDir)).toBe(false);
  });

  it('when apply is true, should write each memory, create the index and report all later runs as skipped', () => {
    // given: a root with an artifact holding two memories
    // when: executeProjectMemoryExtract applies twice
    // then: the first run writes both and the index while the second skips both and rebuilds the index
    const root = tempRoot();
    const artifact = writeArtifact(
      root,
      'apply.md',
      `${block('Beta Memory', 'Beta body.')}\n\n${block('Alpha Memory', 'Alpha body.')}`
    );

    const first = executeProjectMemoryExtract({
      projectRoot: root,
      artifactPaths: [artifact],
      apply: true
    });

    expect(first.apply).toBe(true);
    expect(first.writtenFiles).toHaveLength(2);
    expect(first.skippedWrites).toEqual([]);
    expect(first.writtenFiles.every((file) => existsSync(file))).toBe(true);
    expect(first.writtenFiles.some((file) => file.endsWith('alpha-memory.md'))).toBe(true);
    const index = JSON.parse(readFileSync(join(first.primaryMemoryDir, 'index.json'), 'utf8')) as {
      version: number;
    };
    expect(index.version).toBe(1);

    const second = executeProjectMemoryExtract({
      projectRoot: root,
      artifactPaths: [artifact],
      apply: true
    });

    expect(second.writtenFiles).toEqual([]);
    expect(second.skippedWrites).toHaveLength(2);
    expect(second.skippedWrites.map((skip) => skip.slug)).toEqual(['alpha-memory', 'beta-memory']);
    expect(second.skippedWrites[0]?.title).toBe('Alpha Memory');
    expect(second.skippedWrites[0]?.sourceArtifact).toBe('apply.md');
    expect(second.skippedWrites[0]?.filePath.endsWith('alpha-memory.md')).toBe(true);
    expect(existsSync(join(second.primaryMemoryDir, 'index.json'))).toBe(true);
  });

  it('when a write target is reported outside the memory directory, should refuse before writing', () => {
    // given: a memory whose target path is forced outside the containment check
    // when: executeProjectMemoryExtract applies it
    // then: the write refusal is thrown and no markdown file is created
    const root = tempRoot();
    const artifact = writeArtifact(root, 'escape.md', block('Escape Target', 'Body.'));
    pathHooks.isInsidePath = (child, _parent, actual) =>
      child.endsWith('.md') && child.includes('escape-target') ? false : actual(child, _parent);

    expect(() =>
      executeProjectMemoryExtract({ projectRoot: root, artifactPaths: [artifact], apply: true })
    ).toThrow('Project memory write target must stay inside the project memory directory');
    expect(existsSync(join(root, '.peaks', 'memory', 'escape-target.md'))).toBe(false);
  });
});

describe('integration — backup planning and execution', () => {
  it('when the artifact workspace is inside the project root, should refuse both the root and a child', () => {
    // given: an artifact workspace equal to and nested inside the project root
    // when: createProjectMemoryBackupPlan runs for each
    // then: both are refused with the outside-root message
    const root = tempRoot();
    for (const artifactWorkspacePath of [root, join(root, 'inside-backup')]) {
      expect(() =>
        createProjectMemoryBackupPlan({ projectRoot: root, artifactWorkspacePath })
      ).toThrow('Artifact workspace must be outside the project root');
    }
  });

  it('when memory files exist outside the project, should plan copies including nested files and honor apply', () => {
    // given: two memory files, one nested, and an outside artifact workspace
    // when: createProjectMemoryBackupPlan runs with and without apply
    // then: planned copies mirror relative paths under the backup directory
    const root = tempRoot();
    const outside = tempRoot('peaks-plan-exec-backup-');
    const memoryDir = join(root, '.peaks', 'memory');
    mkdirSync(join(memoryDir, 'nested'), { recursive: true });
    writeFileSync(join(memoryDir, 'a.md'), STORED_MEMORY, 'utf8');
    writeFileSync(join(memoryDir, 'nested', 'b.md'), STORED_MEMORY, 'utf8');
    const backupDir = join(outside, '.peaks', 'memory-backups', 'project-memory-primary');

    const preview = createProjectMemoryBackupPlan({
      projectRoot: root,
      artifactWorkspacePath: outside
    });
    const applyTrue = createProjectMemoryBackupPlan({
      projectRoot: root,
      artifactWorkspacePath: outside,
      apply: true
    });

    expect(preview.apply).toBe(false);
    expect(applyTrue.apply).toBe(true);
    expect(preview.backupMemoryDir).toBe(backupDir);
    expect(preview.plannedCopies).toEqual(
      expect.arrayContaining([
        { sourcePath: join(memoryDir, 'a.md'), targetPath: join(backupDir, 'a.md') },
        {
          sourcePath: join(memoryDir, 'nested', 'b.md'),
          targetPath: join(backupDir, 'nested', 'b.md')
        }
      ])
    );
    expect(preview.plannedCopies).toHaveLength(2);
  });

  it('when a memory file contains sensitive content, should refuse the backup plan', () => {
    // given: a memory file holding a GitHub-style token value
    // when: createProjectMemoryBackupPlan runs
    // then: the backup content scan refuses with the rule id
    const root = tempRoot();
    const outside = tempRoot('peaks-plan-exec-sensitive-');
    const memoryDir = join(root, '.peaks', 'memory');
    mkdirSync(memoryDir, { recursive: true });
    writeFileSync(join(memoryDir, 'secret.md'), `token ghp_${'a'.repeat(24)}\n`, 'utf8');

    expect(() =>
      createProjectMemoryBackupPlan({ projectRoot: root, artifactWorkspacePath: outside })
    ).toThrow(/Refusing to back up sensitive memory content/);
  });

  it('when backup apply is false, should report no copies and leave the backup directory absent', () => {
    // given: one memory file and an outside artifact workspace
    // when: executeProjectMemoryBackup runs without apply
    // then: copiedFiles is empty and no backup directory is created
    const root = tempRoot();
    const outside = tempRoot('peaks-plan-exec-backup-preview-');
    const memoryDir = join(root, '.peaks', 'memory');
    mkdirSync(memoryDir, { recursive: true });
    writeFileSync(join(memoryDir, 'a.md'), STORED_MEMORY, 'utf8');

    const result = executeProjectMemoryBackup({
      projectRoot: root,
      artifactWorkspacePath: outside
    });

    expect(result.apply).toBe(false);
    expect(result.copiedFiles).toEqual([]);
    expect(existsSync(result.backupMemoryDir)).toBe(false);
  });

  it('when backup apply is true, should copy nested memory files with matching bytes', () => {
    // given: a top-level and a nested memory file plus an outside workspace
    // when: executeProjectMemoryBackup applies
    // then: both backup copies exist with identical content and nested directories
    const root = tempRoot();
    const outside = tempRoot('peaks-plan-exec-backup-apply-');
    const memoryDir = join(root, '.peaks', 'memory');
    mkdirSync(join(memoryDir, 'nested'), { recursive: true });
    writeFileSync(join(memoryDir, 'a.md'), STORED_MEMORY, 'utf8');
    writeFileSync(join(memoryDir, 'nested', 'b.md'), STORED_MEMORY, 'utf8');

    const result = executeProjectMemoryBackup({
      projectRoot: root,
      artifactWorkspacePath: outside,
      apply: true
    });

    expect(result.copiedFiles).toHaveLength(2);
    const backupDir = join(outside, '.peaks', 'memory-backups', 'project-memory-primary');
    expect(readFileSync(join(backupDir, 'a.md'), 'utf8')).toBe(STORED_MEMORY);
    expect(readFileSync(join(backupDir, 'nested', 'b.md'), 'utf8')).toBe(STORED_MEMORY);
    expect(result.copiedFiles).toEqual(
      expect.arrayContaining([join(backupDir, 'a.md'), join(backupDir, 'nested', 'b.md')])
    );
  });

  it('when a backup source is reported outside the memory directory, should refuse before copying', () => {
    // given: a source file whose containment check is forced false during execute
    // when: executeProjectMemoryBackup applies
    // then: the source refusal is thrown and no backup file is created
    const root = tempRoot();
    const outside = tempRoot('peaks-plan-exec-backup-escape-');
    const memoryDir = join(root, '.peaks', 'memory');
    mkdirSync(memoryDir, { recursive: true });
    writeFileSync(join(memoryDir, 'escape-source.md'), STORED_MEMORY, 'utf8');
    pathHooks.isInsidePath = (child, parent, actual) =>
      child.endsWith('escape-source.md') ? false : actual(child, parent);

    expect(() =>
      executeProjectMemoryBackup({
        projectRoot: root,
        artifactWorkspacePath: outside,
        apply: true
      })
    ).toThrow('Project memory source must stay inside the project memory directory');
    expect(
      existsSync(
        join(outside, '.peaks', 'memory-backups', 'project-memory-primary', 'escape-source.md')
      )
    ).toBe(false);
  });
});

describe('render — summary projectors', () => {
  it('when extract and backup results are summarized, should project counts, paths and copy pairs', () => {
    // given: an extract preview result and a backup plan with one memory file
    // when: both summarize projectors run
    // then: they expose the documented trimmed shapes
    const root = tempRoot();
    const outside = tempRoot('peaks-plan-exec-summary-');
    const artifact = writeArtifact(root, 'summary.md', block('Summary Memory', 'Body.'));
    const memoryDir = join(root, '.peaks', 'memory');
    mkdirSync(memoryDir, { recursive: true });
    writeFileSync(join(memoryDir, 'a.md'), STORED_MEMORY, 'utf8');

    const extract = executeProjectMemoryExtract({
      projectRoot: root,
      artifactPaths: [artifact]
    });
    const extractSummary = summarizeProjectMemoryExtractResult(extract);

    expect(extractSummary).toEqual({
      apply: false,
      projectRoot: extract.projectRoot,
      primaryMemoryDir: extract.primaryMemoryDir,
      backupPolicy: 'project-memory-primary-artifact-backup',
      extractedCount: 1,
      plannedWrites: [
        {
          filePath: join(extract.primaryMemoryDir, 'summary-memory.md'),
          title: 'Summary Memory',
          kind: 'lesson',
          sourceArtifact: 'summary.md'
        }
      ],
      writtenFiles: []
    });

    const backup = executeProjectMemoryBackup({
      projectRoot: root,
      artifactWorkspacePath: outside
    });
    const backupSummary = summarizeProjectMemoryBackupResult(backup);

    expect(backupSummary).toEqual({
      apply: false,
      projectRoot: backup.projectRoot,
      artifactWorkspacePath: backup.artifactWorkspacePath,
      primaryMemoryDir: backup.primaryMemoryDir,
      backupMemoryDir: backup.backupMemoryDir,
      plannedCopies: backup.plannedCopies,
      copiedFiles: []
    });
    expect(backupSummary.plannedCopies).toHaveLength(1);
  });
});
