// tests/unit/cli/commands/dispatch-prompt-blocks-coverage.test.ts
//
// Branch coverage for the two prompt blocks: the worktree isolation envelope
// and the must_ls_files anti-fake-green block, with the git runner mocked at
// the boundary.

import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { DispatchOptions } from '../../../../src/cli/commands/sub-agent-shared.js';

const control = vi.hoisted(() => ({
  files: [] as readonly string[],
  calls: [] as Array<{ root: string; glob: string }>
}));

vi.mock('../../../../src/services/dispatch/dispatch-sub-agent.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/dispatch/dispatch-sub-agent.js')
    >();
  return {
    ...actual,
    runGitLsFiles: (root: string, glob: string): readonly string[] => {
      control.calls.push({ root, glob });
      return control.files;
    }
  };
});

import {
  buildIsolationBlock,
  buildMustLsFilesBlock
} from '../../../../src/cli/commands/dispatch-prompt-blocks.js';

declareDimensions(
  'tests/unit/cli/commands/dispatch-prompt-blocks-coverage.test.ts',
  ['behavior', 'render', 'integration'],
  [
    {
      dim: 'a11y',
      reason: 'pure prompt-block builders return strings; they print nothing and set no exit code'
    }
  ]
);

describe('(render) isolation block', () => {
  it('when worktree isolation has both a lease and a mode, should render the envelope', () => {
    // given: worktree mode with a lease, path and branch
    // when: the isolation block is built
    // then: every lease field and the release instruction appear
    const block = buildIsolationBlock('worktree', 'lease-1', '/tmp/wt', 'feature/x');

    expect(block).toContain('## Worktree isolation (Part 2.C)');
    expect(block).toContain('leaseId: lease-1');
    expect(block).toContain('worktreePath: /tmp/wt');
    expect(block).toContain('branch: feature/x');
    expect(block).toContain('peaks worktree release --lease-id ${leaseId}');
  });

  it('when the isolation mode is null, should render no block even with a lease', () => {
    // given: no isolation mode but a lease id present
    // when: the isolation block is built
    // then: the block is empty
    const block = buildIsolationBlock(null, 'lease-1', '/tmp/wt', 'feature/x');

    expect(block).toBe('');
  });

  it('when the lease id is null, should render no block even with a mode', () => {
    // given: container mode without a lease id
    // when: the isolation block is built
    // then: the block is empty
    const block = buildIsolationBlock('container', null, null, null);

    expect(block).toBe('');
  });
});

describe('(behavior) must_ls_files block', () => {
  it('when mustLsFiles is absent, should return no verification and no block', () => {
    // given: dispatch options without the flag
    // when: the block is built
    // then: nothing is injected and the field stays null
    const result = buildMustLsFilesBlock({}, '/tmp/project');

    expect(result.mustLsFilesVerification).toBeNull();
    expect(result.mustLsFilesBlock).toBe('');
  });

  it('when mustLsFiles is empty, should return no verification and no block', () => {
    // given: dispatch options with an empty mustLsFiles string
    // when: the block is built
    // then: the empty glob is treated as absent
    const options: DispatchOptions = { mustLsFiles: '' };
    const result = buildMustLsFilesBlock(options, '/tmp/project');

    expect(result.mustLsFilesVerification).toBeNull();
    expect(result.mustLsFilesBlock).toBe('');
  });

  it('when the glob matches multiple files, should report EXISTS with the plural count and first match', () => {
    // given: the git runner returning two matches for the glob
    // when: the block is built against a project root
    // then: the verification records the files and the block uses plural wording
    control.files = ['src/a.ts', 'src/b.ts'];
    control.calls.length = 0;
    const options: DispatchOptions = { mustLsFiles: 'src/**' };

    const result = buildMustLsFilesBlock(options, '/proj/root');

    expect(control.calls).toEqual([{ root: '/proj/root', glob: 'src/**' }]);
    expect(result.mustLsFilesVerification).toEqual({
      path: 'src/**',
      exists: true,
      files: ['src/a.ts', 'src/b.ts']
    });
    expect(result.mustLsFilesBlock).toContain('## must_ls_files enforcement (F5 anti-fake-green)');
    expect(result.mustLsFilesBlock).toContain('glob: src/**');
    expect(result.mustLsFilesBlock).toContain('EXISTS (2 files found)');
    expect(result.mustLsFilesBlock).toContain('first match: src/a.ts');
    expect(result.mustLsFilesBlock).toContain('git ls-files src/**');
    expect(result.mustLsFilesBlock).toContain('must_ls_files_failed');
  });

  it('when the glob matches one file, should report EXISTS with singular wording', () => {
    // given: the git runner returning exactly one match
    // when: the block is built
    // then: the count is singular and the first match is named
    control.files = ['src/only.ts'];
    const options: DispatchOptions = { mustLsFiles: 'src/only.ts' };

    const result = buildMustLsFilesBlock(options, '/proj/root');

    expect(result.mustLsFilesVerification).toEqual({
      path: 'src/only.ts',
      exists: true,
      files: ['src/only.ts']
    });
    expect(result.mustLsFilesBlock).toContain('EXISTS (1 file found)');
    expect(result.mustLsFilesBlock).not.toContain('1 files found');
    expect(result.mustLsFilesBlock).toContain('first match: src/only.ts');
  });

  it('when the glob matches nothing, should report MISSING and omit the first match line', () => {
    // given: the git runner returning no matches
    // when: the block is built
    // then: verification marks the glob missing and the block forbids a PASS claim
    control.files = [];
    const options: DispatchOptions = { mustLsFiles: 'ghost/**' };

    const result = buildMustLsFilesBlock(options, '/proj/root');

    expect(result.mustLsFilesVerification).toEqual({
      path: 'ghost/**',
      exists: false,
      files: []
    });
    expect(result.mustLsFilesBlock).toContain('MISSING (no files matched the glob)');
    expect(result.mustLsFilesBlock).not.toContain('first match:');
    expect(result.mustLsFilesBlock).toContain('status: "blocked"');
  });
});
