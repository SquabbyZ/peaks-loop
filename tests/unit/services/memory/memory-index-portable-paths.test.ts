// tests/unit/services/memory/memory-index-portable-paths.test.ts
//
// Portable memory index sourcePath: emission + resolution for doctor and
// reindex consumers, display/search consumers with relative entries, and
// legacy absolute POSIX/Windows indexes.
//
// Run with:
//   pnpm vitest run tests/unit/services/memory/memory-index-portable-paths.test.ts

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { fetchContextLayer } from '~/src/cli/commands/context-layer-fetchers';
import { MemoryPreflightService } from '~/src/services/context/memory-preflight-service';
import { check } from '~/src/services/doctor/doctor-service/checks/l3-memory-health';
import type { DoctorCheck, DoctorContext } from '~/src/services/doctor/doctor-service/types';
import { loadMemoryIndex, searchMemory } from '~/src/services/memory/memory-search-service';
import {
  emptyIndex,
  executeMemoryReindex,
  renderMemoryMarkdown,
  resolveMemorySourcePath
} from '~/src/services/memory/project-memory-service/index';
import { isArray } from '~/src/shared/array-guards';
import { normalizePath } from '~/src/shared/path-utils';

let root: string;
let memoryDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-portable-path-'));
  memoryDir = join(root, '.peaks', 'memory');
  mkdirSync(memoryDir, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writeMemory(fileName: string, name = fileName.replace(/\.md$/, '')): void {
  const content = [
    '---',
    `name: ${name}`,
    'kind: lesson',
    '---',
    '',
    'Body text long enough to be summarized.',
    ''
  ].join('\n');
  writeFileSync(join(memoryDir, fileName), content, 'utf8');
}

function writeIndex(entries: Array<{ name: string; sourcePath: string }>): void {
  writeFileSync(
    join(memoryDir, 'index.json'),
    JSON.stringify(
      {
        version: 1,
        updatedAt: '2026-01-01T00:00:00.000Z',
        hot: {
          lesson: entries.map((entry) => ({
            ...entry,
            kind: 'lesson',
            description: 'd',
            sourceArtifact: null,
            updatedAt: '2026-01-01'
          }))
        },
        warm: {}
      },
      null,
      2
    ),
    'utf8'
  );
}

function makeContext(resolvedL3Root: string): DoctorContext {
  return {
    options: {},
    registry: { skills: [], failures: [] },
    skills: [],
    schemaRoot: '',
    presence: null,
    workspaceInitialized: false,
    statusLineInstalled: false,
    platform: process.platform,
    resolvedL3Root,
    projectRootResolver: () => null,
    isValidSessionId: () => true,
    accumulatedChecks: []
  };
}

function runDoctor(): readonly DoctorCheck[] {
  const result = check.run(makeContext(root));
  if (result instanceof Promise || !isArray(result)) return [];
  return result;
}

function doctorCheck(id: string): DoctorCheck {
  const found = runDoctor().find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`missing check ${id}`);
  return found;
}

describe('memory index portable sourcePath', () => {
  it('when the index is rebuilt, should emit a project-root-relative POSIX sourcePath', () => {
    // given: a memory file under the current project root
    // when: the index is rebuilt through reindex --apply
    // then: the generated entry carries the portable relative path
    writeMemory('alpha.md');
    executeMemoryReindex({ projectRoot: root, apply: true });

    const index = JSON.parse(readFileSync(join(memoryDir, 'index.json'), 'utf8')) as {
      hot: Record<string, Array<{ sourcePath: string }>>;
    };
    const sourcePath = index.hot.lesson![0]!.sourcePath;
    expect(sourcePath).toBe('.peaks/memory/alpha.md');
    expect(sourcePath).not.toMatch(/^[A-Za-z]:/);
    expect(sourcePath.startsWith('/')).toBe(false);
  });

  it('when a legacy absolute POSIX path points at another root, should re-anchor it', () => {
    // given: the memory file exists only under the current project root
    // when: a foreign-root absolute POSIX path is resolved
    // then: it re-anchors to the current project root and exists there
    writeMemory('posix.md');
    const resolved = resolveMemorySourcePath(
      root,
      '/Users/other/peaks-loop/.peaks/memory/posix.md'
    );
    expect(resolved).toBe(join(memoryDir, 'posix.md'));
    expect(resolved !== null && existsSync(resolved)).toBe(true);
  });

  it('when a legacy absolute Windows path points at another drive, should re-anchor it', () => {
    // given: the memory file exists only under the current project root
    // when: a foreign-drive Windows path is resolved on this OS
    // then: it re-anchors to the current project root and exists there
    writeMemory('windows.md');
    const resolved = resolveMemorySourcePath(
      root,
      'D:\\projects\\peaks-loop\\.peaks\\memory\\windows.md'
    );
    expect(resolved).toBe(join(memoryDir, 'windows.md'));
    expect(resolved !== null && existsSync(resolved)).toBe(true);
  });

  it('when an absolute sourcePath exists as-is, should use it unchanged', () => {
    // given: a memory file and its own absolute path
    // when: the stored absolute path is resolved
    // then: the existing absolute path is returned as-is
    writeMemory('local.md');
    const absolute = join(memoryDir, 'local.md');
    const resolved = resolveMemorySourcePath(root, absolute);
    expect(resolved).toBe(normalizePath(absolute));
  });

  it('when a relative sourcePath points at a missing file, should report it as an orphan', () => {
    // given: an index entry whose relative source is absent on disk
    // when: doctor orphan check and reindex orphan report run
    // then: both report the missing relative entry
    writeMemory('alpha.md');
    writeIndex([{ name: 'ghost', sourcePath: '.peaks/memory/ghost.md' }]);
    const orphans = doctorCheck('L3:l3-memory-orphans');
    const report = executeMemoryReindex({ projectRoot: root, apply: false });
    expect(orphans.ok).toBe(false);
    expect(orphans.message).toContain('ghost');
    expect(report.orphanIndex).toHaveLength(1);
    expect(report.orphanIndex[0]!.sourcePath).toBe('.peaks/memory/ghost.md');
  });

  it('when relative entries all exist, should let doctor orphan check pass', () => {
    // given: index entries stored as project-root-relative POSIX paths
    // when: the doctor orphan check runs
    // then: no missing source is reported
    writeMemory('alpha.md');
    writeIndex([{ name: 'alpha', sourcePath: '.peaks/memory/alpha.md' }]);
    const orphans = doctorCheck('L3:l3-memory-orphans');
    expect(orphans.ok).toBe(true);
  });

  it('when legacy foreign POSIX and Windows entries are indexed, should pass doctor orphans', () => {
    // given: two memories indexed by legacy absolute paths from another machine
    // when: the doctor orphan check runs on the current root
    // then: both legacy entries resolve and the check passes
    writeMemory('posix.md');
    writeMemory('windows.md');
    writeIndex([
      { name: 'posix', sourcePath: '/Users/other/peaks-loop/.peaks/memory/posix.md' },
      { name: 'windows', sourcePath: 'D:\\projects\\peaks-loop\\.peaks\\memory\\windows.md' }
    ]);
    const orphans = doctorCheck('L3:l3-memory-orphans');
    expect(orphans.ok).toBe(true);
  });

  it('when a legacy absolute entry is truly missing under the current root, should still report it', () => {
    // given: legacy POSIX and Windows entries whose files exist nowhere
    // when: doctor orphan check and reindex orphan report run
    // then: both missing legacy entries are still reported
    writeMemory('alpha.md');
    writeIndex([
      {
        name: 'missing-posix',
        sourcePath: '/Users/other/peaks-loop/.peaks/memory/missing-posix.md'
      },
      {
        name: 'missing-windows',
        sourcePath: 'D:\\projects\\peaks-loop\\.peaks\\memory\\missing-windows.md'
      }
    ]);
    const orphans = doctorCheck('L3:l3-memory-orphans');
    const report = executeMemoryReindex({ projectRoot: root, apply: false });
    expect(orphans.ok).toBe(false);
    expect(orphans.message).toContain('missing-posix');
    expect(orphans.message).toContain('missing-windows');
    expect(report.orphanIndex.map((entry) => entry.name).sort()).toEqual([
      'missing-posix',
      'missing-windows'
    ]);
  });

  it('when MEMORY.md is rendered, should derive relative links from relative and legacy entries', () => {
    // given: an index mixing relative, nested relative and legacy Windows paths
    // when: MEMORY.md markdown is rendered for this memory directory
    // then: links are memory-dir-relative and contain no backslashes
    const index = emptyIndex();
    index.hot.lesson.push(
      {
        name: 'alpha',
        kind: 'lesson',
        description: 'a',
        sourcePath: '.peaks/memory/alpha.md',
        sourceArtifact: null,
        updatedAt: '2026-01-01'
      },
      {
        name: 'old',
        kind: 'lesson',
        description: 'o',
        sourcePath: '.peaks/memory/archived/old.md',
        sourceArtifact: null,
        updatedAt: '2026-01-01'
      },
      {
        name: 'win',
        kind: 'lesson',
        description: 'w',
        sourcePath: 'D:\\projects\\peaks-loop\\.peaks\\memory\\win.md',
        sourceArtifact: null,
        updatedAt: '2026-01-01'
      }
    );
    const markdown = renderMemoryMarkdown(index, memoryDir);
    expect(markdown).toContain('- [alpha](alpha.md) — a');
    expect(markdown).toContain('- [old](archived/old.md) — o');
    expect(markdown).toContain('- [win](win.md) — w');
    expect(markdown).not.toContain('\\');
  });

  it('when memory search reads a relative index entry, should keep and return the relative sourcePath', () => {
    // given: a relative index entry for an existing memory file
    // when: loadMemoryIndex and searchMemory read the index
    // then: the returned sourcePath stays project-root-relative
    writeMemory('search-target.md');
    writeIndex([{ name: 'search-target', sourcePath: '.peaks/memory/search-target.md' }]);
    const snapshot = loadMemoryIndex(root);
    const hits = searchMemory({ projectRoot: root, query: 'search-target' });
    expect(snapshot.entries[0]!.sourcePath).toBe('.peaks/memory/search-target.md');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.sourcePath).toBe('.peaks/memory/search-target.md');
  });

  it('when memory preflight renders a relative index entry, should show the relative path', () => {
    // given: an index with a relative entry whose description matches the task
    // when: MemoryPreflightService composes the block for that task
    // then: the rendered entry carries the relative sourcePath
    writeMemory('preflight-target.md');
    writeIndex([{ name: 'preflight-target', sourcePath: '.peaks/memory/preflight-target.md' }]);
    const service = new MemoryPreflightService(root, {
      memoryPreflight: { selectionTimeBudgetMs: 1000 }
    });
    return service.fetchBlock('preflight-target').then((result) => {
      expect(result.available).toBe(true);
      expect(result.block).toContain('Path: .peaks/memory/preflight-target.md');
    });
  });

  it('when context layer L3 reads a relative index entry, should list the relative sourcePath', () => {
    // given: an index with a relative entry matching the L3 query
    // when: fetchContextLayer runs for L3 with that query
    // then: the hit path is listed as the relative sourcePath
    writeMemory('l3-target.md');
    writeIndex([{ name: 'l3-target', sourcePath: '.peaks/memory/l3-target.md' }]);
    return fetchContextLayer('L3', root, 'l3-target').then((payload) => {
      expect(payload.warnings).toEqual([]);
      expect(payload.files).toEqual([{ path: '.peaks/memory/l3-target.md', bytes: 1 }]);
      expect(payload.content).toContain('.peaks/memory/l3-target.md');
    });
  });

  it('when a relative sourcePath escapes the project root, should refuse to resolve it', () => {
    // given: a hostile relative path with parent traversal
    // when: it is resolved against the project root
    // then: the resolver rejects it
    const sourcePath = '../../outside.md';
    const resolved = resolveMemorySourcePath(root, sourcePath);
    expect(resolved).toBeNull();
  });

  it('when a legacy absolute path has a traversal suffix, should not re-anchor it', () => {
    // given: a foreign absolute path whose suffix escapes `.peaks/memory/`
    // when: it is resolved against the current root
    // then: it is returned unchanged instead of re-anchored
    const sourcePath = '/other/root/.peaks/memory/../secret.md';
    const resolved = resolveMemorySourcePath(root, sourcePath);
    expect(resolved).toBe('/other/root/.peaks/memory/../secret.md');
  });
});
