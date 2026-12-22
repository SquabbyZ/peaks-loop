// tests/unit/services/standards/migrate-claude-rules-service.test.ts
//
// `.claude/rules/` 1.x → 2.0 migration: backup, thin-to-pointer, canonical
// scaffold, constitution scaffold, idempotence and failure warnings.
//
// Dimensions covered:
//   - behavior:    dry-run vs apply outcomes, next actions and idempotence
//   - integration: real temp projects, file content, backup trees and warnings
//   - a11y:        human-readable next-action and warning messages
// Omitted:
//   - render: no formatted CLI output; results are structured data objects

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { migrateClaudeRules } from '../../../../src/services/standards/migrate-claude-rules-service.js';
import { CANONICAL_2_0_COMMON_FILES } from '../../../../src/services/standards/migrate-claude-rules-canonical.js';

declareDimensions(
  'tests/unit/services/standards/migrate-claude-rules-service.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'no formatted output surface; results are structured data objects' }]
);

const roots: string[] = [];
const POINTER_TEXT =
  '# Canonical peaks-loop 2.0 rules live at: .peaks/standards/\n' +
  '# This file is a 2-line pointer. Edit the canonical file instead.\n';

afterEach(() => {
  vi.useRealTimers();
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-migrate-rules-'));
  roots.push(root);
  return root;
}

function writeProjectFile(root: string, rel: string, content: string): string {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

function readProjectFile(root: string, rel: string): string {
  return readFileSync(join(root, rel), 'utf8');
}

function backupDirs(root: string): string[] {
  const rulesDir = join(root, '.claude', 'rules');
  if (!existsSync(rulesDir)) return [];
  return readdirSync(rulesDir).filter((name) => name.startsWith('.peaks-2.0-backup-'));
}

describe('Scenario: behavior — dry-run and empty project results', () => {
  it('when no .claude/rules tree exists, should report no changes and write nothing', () => {
    // given: an empty temp project with no .claude directory
    // when: migrateClaudeRules runs in dry-run and apply modes
    // then: both return no changes and neither creates files
    const root = makeProject();
    const dry = migrateClaudeRules({ projectRoot: root });
    expect(dry).toEqual({
      ok: true,
      warnings: [],
      data: {
        backupPath: null,
        thinnedFiles: [],
        scaffoldedFiles: [],
        scaffoldedConstitutionFiles: [],
        preservedFiles: [],
        wouldChange: false,
        applied: false,
        nextActions: []
      }
    });

    const applied = migrateClaudeRules({ projectRoot: root, apply: true });
    expect(applied.ok).toBe(true);
    expect(applied.data.applied).toBe(false);
    expect(applied.data.backupPath).toBeNull();
    expect(applied.data.scaffoldedConstitutionFiles).toEqual([]);
    expect(existsSync(join(root, '.claude'))).toBe(false);
    expect(existsSync(join(root, 'AGENTS.md'))).toBe(false);
  });

  it('when thick claude rules exist in dry-run, should preview the migration without writing', () => {
    // given: a thick rules tree with nested markdown and a non-markdown file
    // when: migrateClaudeRules runs without apply
    // then: wouldChange is true, nothing is written and the re-run action is emitted
    const root = makeProject();
    const commonFile = writeProjectFile(
      root,
      '.claude/rules/common/coding-style.md',
      'thick common rules'
    );
    const nestedFile = writeProjectFile(
      root,
      '.claude/rules/typescript/coding-style.md',
      'thick ts rules'
    );
    const notesFile = writeProjectFile(root, '.claude/rules/notes.txt', 'ignored notes');

    const result = migrateClaudeRules({ projectRoot: root });

    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(result.data).toEqual({
      backupPath: null,
      thinnedFiles: [],
      scaffoldedFiles: [],
      scaffoldedConstitutionFiles: [],
      preservedFiles: [],
      wouldChange: true,
      applied: false,
      nextActions: ['Re-run with --apply to perform the migration.']
    });
    expect(readFileSync(commonFile, 'utf8')).toBe('thick common rules');
    expect(readFileSync(nestedFile, 'utf8')).toBe('thick ts rules');
    expect(readFileSync(notesFile, 'utf8')).toBe('ignored notes');
    expect(backupDirs(root)).toEqual([]);
    expect(existsSync(join(root, '.peaks'))).toBe(false);
  });
});

describe('Scenario: integration — apply, backup, scaffold and idempotence', () => {
  it('when apply runs with thick rules, should backup, thin, scaffold rules and constitution', () => {
    // given: a TypeScript project with pnpm scripts and nested thick rules
    // when: migrateClaudeRules runs with apply true
    // then: files are backed up, thinned to pointers, canonical rules and AGENTS/CLAUDE created
    const root = makeProject();
    writeProjectFile(root, 'tsconfig.json', '{}');
    writeProjectFile(
      root,
      'package.json',
      JSON.stringify({
        scripts: { build: 'tsc', test: 'vitest', lint: 'eslint' },
        dependencies: {}
      })
    );
    writeProjectFile(root, 'pnpm-lock.yaml', 'lockfileVersion: 9\n');
    const commonFile = writeProjectFile(
      root,
      '.claude/rules/common/coding-style.md',
      'thick common'
    );
    const tsFile = writeProjectFile(root, '.claude/rules/typescript/coding-style.md', 'thick ts');
    const notesFile = writeProjectFile(root, '.claude/rules/notes.txt', 'ignored notes');

    const result = migrateClaudeRules({ projectRoot: root, apply: true });

    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(result.data.wouldChange).toBe(true);
    expect(result.data.applied).toBe(true);
    expect(result.data.backupPath).not.toBeNull();
    expect(result.data.backupPath).toMatch(/\.peaks-2\.0-backup-/);
    expect(result.data.thinnedFiles.length).toBe(2);
    expect(result.data.thinnedFiles).toEqual(expect.arrayContaining([commonFile, tsFile]));
    expect(readFileSync(commonFile, 'utf8')).toBe(POINTER_TEXT);
    expect(readFileSync(tsFile, 'utf8')).toBe(POINTER_TEXT);
    expect(readFileSync(notesFile, 'utf8')).toBe('ignored notes');

    const backupPath = result.data.backupPath as string;
    expect(readFileSync(join(backupPath, 'common', 'coding-style.md'), 'utf8')).toBe(
      'thick common'
    );
    expect(readFileSync(join(backupPath, 'typescript', 'coding-style.md'), 'utf8')).toBe(
      'thick ts'
    );
    expect(existsSync(join(backupPath, 'notes.txt'))).toBe(false);

    const expectedScaffolded = CANONICAL_2_0_COMMON_FILES.map((file) =>
      join(root, '.peaks', 'standards', file.relPath)
    );
    expect(result.data.scaffoldedFiles).toEqual(expectedScaffolded);
    for (const file of CANONICAL_2_0_COMMON_FILES) {
      expect(readProjectFile(root, join('.peaks', 'standards', file.relPath))).toBe(file.content);
    }
    expect(result.data.preservedFiles).toEqual([]);
    expect(result.data.scaffoldedConstitutionFiles).toEqual(['AGENTS.md', 'CLAUDE.md']);

    const agents = readProjectFile(root, 'AGENTS.md');
    expect(agents).toContain('# Project Instructions');
    expect(agents).toContain('- Build: `pnpm build` — builds the project.');
    expect(agents).toContain('- Test: `pnpm test` — runs the test suite.');
    expect(agents).toContain('- Lint: `pnpm lint` — runs the linter.');
    expect(agents).toContain('`.peaks/standards/typescript/coding-style.md`');
    const claude = readProjectFile(root, 'CLAUDE.md');
    expect(claude.split('\n')).toContain('@AGENTS.md');

    expect(result.data.nextActions).toEqual([
      'Thinned 2 .md file(s) under .claude/rules (recursive) → 2-line pointer.',
      'Scaffolded 5 2.0 canonical rule(s) at .peaks/standards/.',
      'Scaffolded constitution file(s): AGENTS.md, CLAUDE.md (AGENTS.md carries the body; CLAUDE.md imports it).',
      `Backup at ${backupPath} (git-ignored).`
    ]);
  });

  it('when apply runs a second time, should treat pointers and backup as non-thick', () => {
    // given: a project migrated once with apply
    // when: migrateClaudeRules runs again with apply true
    // then: no files change, no second backup is created and no actions are emitted
    const root = makeProject();
    const rulesFile = writeProjectFile(root, '.claude/rules/common/coding-style.md', 'thick');
    const first = migrateClaudeRules({ projectRoot: root, apply: true });
    const firstBackup = first.data.backupPath as string;

    const second = migrateClaudeRules({ projectRoot: root, apply: true });

    expect(second).toEqual({
      ok: true,
      warnings: [],
      data: {
        backupPath: null,
        thinnedFiles: [],
        scaffoldedFiles: [],
        scaffoldedConstitutionFiles: [],
        preservedFiles: [],
        wouldChange: false,
        applied: false,
        nextActions: []
      }
    });
    expect(readFileSync(rulesFile, 'utf8')).toBe(POINTER_TEXT);
    expect(backupDirs(root).length).toBe(1);
    expect(readFileSync(join(firstBackup, 'common', 'coding-style.md'), 'utf8')).toBe('thick');
  });

  it('when one rules file is already a pointer, should thin only the thick file', () => {
    // given: a pointer file beside a thick file in the rules tree
    // when: migrateClaudeRules applies
    // then: only the thick file is thinned and backed up; the pointer is untouched
    const root = makeProject();
    const pointerText = '# Canonical peaks-loop 2.0 rules live at: .peaks/standards/\nkeep-me\n';
    const pointerFile = writeProjectFile(root, '.claude/rules/common/coding-style.md', pointerText);
    const thickFile = writeProjectFile(root, '.claude/rules/common/new.md', 'thick new');

    const result = migrateClaudeRules({ projectRoot: root, apply: true });

    expect(result.data.thinnedFiles).toEqual([thickFile]);
    expect(readFileSync(pointerFile, 'utf8')).toBe(pointerText);
    expect(readFileSync(thickFile, 'utf8')).toBe(POINTER_TEXT);
    const backupPath = result.data.backupPath as string;
    expect(readdirSync(join(backupPath, 'common'))).toEqual(['new.md']);
    expect(result.data.nextActions[0]).toBe(
      'Thinned 1 .md file(s) under .claude/rules (recursive) → 2-line pointer.'
    );
  });

  it('when canonical and constitution files already exist, should preserve them', () => {
    // given: an existing canonical coding-style and an existing AGENTS.md
    // when: migrateClaudeRules applies on a thick rules tree
    // then: existing files are preserved and only missing ones are scaffolded
    const root = makeProject();
    const existingCanonical = writeProjectFile(
      root,
      '.peaks/standards/common/coding-style.md',
      'custom canonical'
    );
    const existingAgents = writeProjectFile(root, 'AGENTS.md', 'my agents body');
    writeProjectFile(root, '.claude/rules/common/coding-style.md', 'thick');

    const result = migrateClaudeRules({ projectRoot: root, apply: true });

    expect(result.data.preservedFiles).toEqual([existingCanonical]);
    expect(readFileSync(existingCanonical, 'utf8')).toBe('custom canonical');
    expect(result.data.scaffoldedFiles.length).toBe(4);
    expect(result.data.scaffoldedFiles).not.toContain(existingCanonical);
    expect(result.data.scaffoldedConstitutionFiles).toEqual(['CLAUDE.md']);
    expect(readFileSync(existingAgents, 'utf8')).toBe('my agents body');
    expect(readProjectFile(root, 'CLAUDE.md').split('\n')).toContain('@AGENTS.md');
    expect(result.data.nextActions).toContain(
      'Preserved 1 existing .peaks/standards/ file(s) (no overwrite).'
    );
    expect(result.data.nextActions).toContain(
      'Scaffolded constitution file(s): CLAUDE.md (AGENTS.md carries the body; CLAUDE.md imports it).'
    );
  });
});

describe('Scenario: a11y — failure warnings stay actionable', () => {
  it('when the backup directory cannot be created, should warn and still thin', () => {
    // given: a fixed clock and a pre-existing file at the derived backup path
    // when: migrateClaudeRules applies
    // then: a backup-step warning is emitted while thinning still completes
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const root = makeProject();
    const rulesFile = writeProjectFile(root, '.claude/rules/common/a.md', 'thick');
    const expectedBackup = join(
      root,
      '.claude',
      'rules',
      '.peaks-2.0-backup-2026-01-01T00-00-00-000Z'
    );
    writeFileSync(expectedBackup, 'blocking file', 'utf8');

    const result = migrateClaudeRules({ projectRoot: root, apply: true });

    expect(result.data.backupPath).toBe(expectedBackup);
    expect(result.warnings.length).toBe(1);
    expect(result.warnings[0]).toMatch(/^Backup step failed: /);
    expect(result.data.thinnedFiles).toEqual([rulesFile]);
    expect(readFileSync(rulesFile, 'utf8')).toBe(POINTER_TEXT);
  });

  it('when a canonical scaffold path is blocked, should warn per failed file and continue', () => {
    // given: a file where the common standards directory should be
    // when: migrateClaudeRules applies
    // then: each common canonical file fails with a warning and typescript still scaffolds
    const root = makeProject();
    writeProjectFile(root, 'tsconfig.json', '{}');
    writeProjectFile(root, '.claude/rules/common/a.md', 'thick');
    writeProjectFile(root, '.peaks/standards/common', 'blocking file');

    const result = migrateClaudeRules({ projectRoot: root, apply: true });

    expect(result.warnings.length).toBe(4);
    expect(result.warnings[0]).toMatch(/^Scaffold step failed for common\/dev-preference\.md: /);
    expect(result.warnings[1]).toMatch(/^Scaffold step failed for common\/coding-style\.md: /);
    expect(result.warnings[2]).toMatch(/^Scaffold step failed for common\/code-review\.md: /);
    expect(result.warnings[3]).toMatch(/^Scaffold step failed for common\/security\.md: /);
    expect(result.data.scaffoldedFiles).toEqual([
      join(root, '.peaks', 'standards', 'typescript', 'coding-style.md')
    ]);
    expect(result.data.nextActions).toContain(
      'Scaffolded 1 2.0 canonical rule(s) at .peaks/standards/.'
    );
  });

  it('when a rules file cannot be written, should warn for that file and keep going', () => {
    // given: a read-only thick rules file
    // when: migrateClaudeRules applies
    // then: the thin step warns with the file path and thinnedFiles stays empty
    const root = makeProject();
    const lockedFile = writeProjectFile(root, '.claude/rules/common/a.md', 'thick');
    chmodSync(lockedFile, 0o444);
    try {
      const result = migrateClaudeRules({ projectRoot: root, apply: true });

      expect(
        result.warnings.some((w) => w.startsWith(`Thin step failed for ${lockedFile}: `))
      ).toBe(true);
      expect(result.data.thinnedFiles).toEqual([]);
      expect(result.data.applied).toBe(true);
      expect(result.data.nextActions.some((a) => a.startsWith('Thinned '))).toBe(false);
    } finally {
      chmodSync(lockedFile, 0o666);
    }
  });
});
