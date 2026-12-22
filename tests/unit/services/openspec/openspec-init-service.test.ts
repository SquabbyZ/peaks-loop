// tests/unit/services/openspec/openspec-init-service.test.ts
//
// Branch coverage for the OpenSpec init planner and executor: fresh projects
// (apply false vs true), fully initialized projects, partially initialized
// projects with only the changes directory or only existing files, planned
// byte counts, filtered writes, and created-directory / written-file reports.
// All filesystem work happens under os.tmpdir().
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y (no CLI/terminal surface in the service; the CLI envelope is
// covered elsewhere).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  executeOpenSpecInit,
  planOpenSpecInit
} from '../../../../src/services/openspec/openspec-init-service.js';

declareDimensions(
  'tests/unit/services/openspec/openspec-init-service.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'no CLI or terminal surface in the service' }]
);

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-openspec-init-'));
  roots.push(root);
  return root;
}

function writeAt(root: string, relativePath: string, content: string): void {
  const full = join(root, relativePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

describe('(behavior) planning a fresh project', () => {
  it('when apply is omitted, should plan every write without applying it', async () => {
    // given: a fresh temp project
    // when: planOpenSpecInit runs without an apply flag
    // then: all five planned writes are present with rendered content and byte counts
    const root = tempRoot();
    const plan = await planOpenSpecInit({ projectRoot: root });
    expect(plan.apply).toBe(false);
    expect(plan.projectRoot).toBe(root);
    expect(plan.openspecRoot).toBe(join(root, 'openspec'));
    expect(plan.alreadyInitialized).toBe(false);
    expect(plan.existingFiles).toEqual([]);
    expect(plan.plannedWrites.map((write) => write.kind)).toEqual([
      'directory',
      'directory',
      'directory',
      'file',
      'file'
    ]);
    const files = plan.plannedWrites.filter((write) => write.kind === 'file');
    expect(files.map((write) => write.path)).toEqual([
      join(root, 'openspec', 'README.md'),
      join(root, 'openspec', 'CHANGES.md')
    ]);
    for (const file of files) {
      expect(file.bytes).toBe(Buffer.byteLength(file.content, 'utf8'));
      expect(file.bytes).toBeGreaterThan(0);
    }
    for (const dir of plan.plannedWrites.filter((write) => write.kind === 'directory')) {
      expect(dir.bytes).toBe(0);
      expect(dir.content).toBe('');
    }
    expect(files[0]?.content).toContain('# OpenSpec');
    expect(files[1]?.content).toContain('| Date | Change | Status |');
  });

  it('when apply is true, should echo the flag in the plan', async () => {
    // given: a fresh temp project
    // when: planOpenSpecInit runs with apply true
    // then: the plan records apply true and still writes nothing
    const root = tempRoot();
    const plan = await planOpenSpecInit({ projectRoot: root, apply: true });
    expect(plan.apply).toBe(true);
    expect(existsSync(plan.openspecRoot)).toBe(false);
  });
});

describe('(integration) executing init', () => {
  it('when execute runs on a fresh project with apply, should create directories and files', async () => {
    // given: a fresh temp project
    // when: executeOpenSpecInit runs with apply true
    // then: three directories are created, two files are written and reported
    const root = tempRoot();
    const result = await executeOpenSpecInit({ projectRoot: root, apply: true });
    const openspecRoot = join(root, 'openspec');
    expect(result.apply).toBe(true);
    expect(result.alreadyInitialized).toBe(false);
    expect(result.createdDirectories).toEqual([
      openspecRoot,
      join(openspecRoot, 'changes'),
      join(openspecRoot, 'changes', 'archive')
    ]);
    expect(result.writtenFiles).toEqual([
      join(openspecRoot, 'README.md'),
      join(openspecRoot, 'CHANGES.md')
    ]);
    expect(readFileSync(join(openspecRoot, 'README.md'), 'utf8')).toContain('# OpenSpec');
    expect(readFileSync(join(openspecRoot, 'CHANGES.md'), 'utf8')).toContain(
      '| Date | Change | Status |'
    );
  });

  it('when execute runs without apply, should write nothing', async () => {
    // given: a fresh temp project
    // when: executeOpenSpecInit runs without apply
    // then: no directories or files are created and the lists are empty
    const root = tempRoot();
    const result = await executeOpenSpecInit({ projectRoot: root });
    expect(result.apply).toBe(false);
    expect(result.createdDirectories).toEqual([]);
    expect(result.writtenFiles).toEqual([]);
    expect(existsSync(join(root, 'openspec'))).toBe(false);
  });

  it('when the project is fully initialized, should plan no writes and apply none', async () => {
    // given: an openspec tree with both files and both subdirectories
    // when: plan and execute run with apply true
    // then: every write is filtered out, existing files are reported and nothing changes
    const root = tempRoot();
    writeAt(root, join('openspec', 'README.md'), 'existing readme');
    writeAt(root, join('openspec', 'CHANGES.md'), 'existing changes');
    mkdirSync(join(root, 'openspec', 'changes', 'archive'), { recursive: true });
    const plan = await planOpenSpecInit({ projectRoot: root, apply: true });
    expect(plan.alreadyInitialized).toBe(true);
    expect(plan.existingFiles).toEqual([
      join(root, 'openspec', 'README.md'),
      join(root, 'openspec', 'CHANGES.md')
    ]);
    expect(plan.plannedWrites).toEqual([]);
    const result = await executeOpenSpecInit({ projectRoot: root, apply: true });
    expect(result.writtenFiles).toEqual([]);
    expect(result.createdDirectories).toEqual([]);
    expect(readFileSync(join(root, 'openspec', 'README.md'), 'utf8')).toBe('existing readme');
  });

  it('when only the changes directory exists, should keep only missing directories and files', async () => {
    // given: an openspec tree with changes/ but no files and no archive/
    // when: planOpenSpecInit runs
    // then: the archive directory and both files remain planned while alreadyInitialized is true
    const root = tempRoot();
    mkdirSync(join(root, 'openspec', 'changes'), { recursive: true });
    const plan = await planOpenSpecInit({ projectRoot: root, apply: true });
    expect(plan.alreadyInitialized).toBe(true);
    expect(plan.existingFiles).toEqual([]);
    expect(plan.plannedWrites.map((write) => write.path)).toEqual([
      join(root, 'openspec', 'changes', 'archive'),
      join(root, 'openspec', 'README.md'),
      join(root, 'openspec', 'CHANGES.md')
    ]);
    const result = await executeOpenSpecInit({ projectRoot: root, apply: true });
    expect(result.writtenFiles).toEqual([]);
    expect(result.createdDirectories).toEqual([]);
    expect(existsSync(join(root, 'openspec', 'README.md'))).toBe(false);
  });

  it('when only the README exists, should exclude it and keep the remaining planned writes', async () => {
    // given: an openspec tree with only README.md present
    // when: planOpenSpecInit runs
    // then: README is excluded, CHANGES and missing directories stay planned and the project is initialized
    const root = tempRoot();
    writeAt(root, join('openspec', 'README.md'), 'custom readme');
    const plan = await planOpenSpecInit({ projectRoot: root, apply: true });
    expect(plan.alreadyInitialized).toBe(true);
    expect(plan.existingFiles).toEqual([join(root, 'openspec', 'README.md')]);
    expect(plan.plannedWrites.map((write) => write.path)).toEqual([
      join(root, 'openspec', 'changes'),
      join(root, 'openspec', 'changes', 'archive'),
      join(root, 'openspec', 'CHANGES.md')
    ]);
    expect(plan.plannedWrites.map((write) => write.kind)).toEqual([
      'directory',
      'directory',
      'file'
    ]);
  });
});
