// packages/peaks-loop-mut/tests/stryker-result.test.ts
//
// Unit tests for normalizeMutants (src/services/mut/stryker-result.ts).
//
// The report's per-file buckets must carry PROJECT-RELATIVE file names with
// "/" separators. On macOS `tmpdir()` yields a symlinked `/var/folders/...`
// path while Stryker reports the realpath `/private/var/folders/...`, so the
// prefix check alone leaves the absolute path in `perFile[].file`. These tests
// pin the symlink fix and the unchanged behaviour for relative and
// outside-project inputs.
//
// Run with: pnpm --filter peaks-loop-mut test

import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { normalizeMutants, type StrykerMutant } from '../src/services/mut/stryker-result.js';

function killedMutant(fileName: string): StrykerMutant {
  return {
    fileName,
    status: 'Killed',
    replacement: 'a - b',
    location: { start: { line: 0 } }
  };
}

describe('normalizeMutants', () => {
  it('when the project root is a symlink, should report the file relative to the real path', () => {
    // given: a fixture project reachable through a symlink alias, and a mutant
    //        whose fileName uses the real path Stryker reports
    // when: the mutants are normalized against the alias
    // then: the file is reported project-relative with "/" separators
    const root = mkdtempSync(join(tmpdir(), 'peaks-mut-symlink-'));
    try {
      const realProject = join(root, 'real');
      const aliasProject = join(root, 'alias');
      mkdirSync(join(realProject, 'src'), { recursive: true });
      const realFile = join(realProject, 'src', 'add.ts');
      writeFileSync(realFile, 'export const add = (a: number, b: number) => a + b;\n');
      symlinkSync(realProject, aliasProject, 'dir');

      const result = normalizeMutants([killedMutant(realFile)], aliasProject);

      expect(result.perFile.map((f) => f.file)).toEqual(['src/add.ts']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('when a mutant file name is already relative, should keep it unchanged', () => {
    // given: a project root and a mutant that already carries a relative name
    // when: the mutants are normalized
    // then: the relative name is preserved verbatim
    const project = mkdtempSync(join(tmpdir(), 'peaks-mut-relative-'));
    try {
      const result = normalizeMutants([killedMutant('src/add.ts')], project);

      expect(result.perFile.map((f) => f.file)).toEqual(['src/add.ts']);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  it('when a mutant file is outside the project, should keep the absolute name', () => {
    // given: a project root and a mutant reported outside it
    // when: the mutants are normalized
    // then: the absolute file name is reported unchanged
    const project = mkdtempSync(join(tmpdir(), 'peaks-mut-outside-'));
    try {
      const outside = join(tmpdir(), 'peaks-mut-not-here', 'other.ts');
      const result = normalizeMutants([killedMutant(outside)], project);

      expect(result.perFile.map((f) => f.file)).toEqual([outside]);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
});
