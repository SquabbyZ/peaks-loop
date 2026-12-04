// The reviewer prompt is only a second opinion if the model can see the slice.
// These arms pin the assembler that replaces `context: "rid=<rid>"`: the RD
// request, PRD handoff, changed files and bounded diff reach the prompt, and a
// source that is missing is reported as an absence rather than failed.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  assembleReviewerContext,
  parseKarpathyFamily,
  REVIEWER_CONTEXT_LIMIT_BYTES,
  truncateUtf8
} from '../../../../src/services/reviewer/reviewer-context.js';
import type { GitSlice } from '../../../../src/services/reviewer/reviewer-context-git.js';

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'reviewer-context-'));
  roots.push(root);
  return root;
}

function writeAt(projectRoot: string, relative: string, body: string): void {
  const path = join(projectRoot, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

function sessionPath(relative: string): string {
  return join('.peaks', '_runtime', 's1', relative);
}

function gitSlice(overrides: Partial<GitSlice> = {}): GitSlice {
  return {
    changedFiles: 'M src/services/reviewer/reviewer-context.ts',
    changedFilesReason: null,
    diff: 'diff --git a/src/a.ts b/src/a.ts\n+const real = true;',
    diffReason: null,
    diffState: 'ok',
    diffExcluded: { files: [], bytes: 0 },
    diffOmitted: { files: [], bytes: 0 },
    ...overrides
  };
}

describe('assembleReviewerContext — the slice reaches the prompt', () => {
  it('when the session holds every source, should include each body and the karpathy family', async () => {
    // Given: a request artifact, a handoff, a karpathy review and a git slice
    // When:  the context is assembled for the rid
    // Then:  every body reaches the text and the family is normalized
    const projectRoot = makeProject();
    writeAt(
      projectRoot,
      sessionPath('rd/requests/001-r1.md'),
      '# RD request\nHollow-verdict-fix\n'
    );
    writeAt(projectRoot, sessionPath('prd/handoff-r1.md'), '# Handoff\nAcceptance: real context\n');
    writeAt(
      projectRoot,
      sessionPath('rd/karpathy-review-r1.md'),
      '## Karpathy-Gate\n- modelFamily: deepseek-flash (RD session model)\n'
    );
    const assembled = await assembleReviewerContext(
      { projectRoot, rid: 'r1', sessionId: 's1' },
      { gitReader: () => gitSlice() }
    );

    expect(assembled.meta.absent).toEqual([]);
    expect(assembled.meta.present).toEqual([
      'rd-request',
      'prd-handoff',
      'changed-files',
      'git-diff'
    ]);
    expect(assembled.meta.karpathyFamily).toBe('deepseek');
    expect(assembled.text).toContain('Hollow-verdict-fix');
    expect(assembled.text).toContain('Acceptance: real context');
    expect(assembled.text).toContain('reviewer-context.ts');
    expect(assembled.text).toContain('+const real = true;');
  });

  it('when a source is absent, should name it and still return the context', async () => {
    // Given: a project root with no runtime artifacts and an unavailable git
    // When:  the context is assembled
    // Then:  every absence is listed and no read is treated as a failure
    const projectRoot = makeProject();
    const assembled = await assembleReviewerContext(
      { projectRoot, rid: 'missing', sessionId: 's1' },
      {
        gitReader: () => ({
          changedFiles: null,
          changedFilesReason: 'fatal: not a git repository',
          diff: null,
          diffReason: 'fatal: not a git repository'
        })
      }
    );

    expect(assembled.meta.present).toEqual([]);
    expect(assembled.meta.absent).toHaveLength(4);
    expect(assembled.meta.absent.join(' ')).toContain('rd-request');
    expect(assembled.meta.absent.join(' ')).toContain('git-diff');
    expect(assembled.text).toContain('absent sources:');
    expect(assembled.meta.karpathyFamily).toBeNull();
  });

  it('when the git scope excludes paths, should report them in the metadata', async () => {
    // Given: a git slice whose scope dropped a paperwork file and a generated tree
    // When:  the context is assembled
    // Then:  each excluded path and its bytes are named, not silently dropped
    const assembled = await assembleReviewerContext(
      { projectRoot: makeProject(), rid: 'r1', sessionId: 's1' },
      {
        gitReader: () =>
          gitSlice({
            diffExcluded: { files: ['.peaks/PROJECT.md', 'dist/bundle.js'], bytes: 4_123 },
            diffOmitted: { files: ['src/big.ts'], bytes: 2_048 }
          })
      }
    );

    expect(assembled.meta.diff?.excluded).toEqual(['.peaks/PROJECT.md', 'dist/bundle.js']);
    expect(assembled.meta.diff?.excludedBytes).toBe(4_123);
    expect(assembled.meta.diff?.omitted).toEqual(['src/big.ts']);
    expect(assembled.meta.diff?.omittedBytes).toBe(2_048);
  });

  it('when the scoped diff is empty on a dirty tree, should name scoped-empty', async () => {
    // Given: a dirty working tree whose only change is outside the review scope
    // When:  the context is assembled
    // Then:  the metadata and the prompt body both say scoped-empty
    const assembled = await assembleReviewerContext(
      { projectRoot: makeProject(), rid: 'r1', sessionId: 's1' },
      {
        gitReader: () =>
          gitSlice({
            diff: '',
            diffState: 'scoped-empty',
            diffExcluded: { files: ['.peaks/PROJECT.md'], bytes: 900 }
          })
      }
    );

    expect(assembled.meta.diff?.state).toBe('scoped-empty');
    expect(assembled.meta.present).toContain('git-diff');
    expect(assembled.text).toContain('scoped diff is empty');
  });

  it('when the inputs overflow, should bound the text and report the omitted bytes', async () => {
    // Given: an oversized request body and an oversized diff
    // When:  the context is assembled twice
    // Then:  both runs are identical, stay under the limit, and say what was cut
    const projectRoot = makeProject();
    writeAt(projectRoot, sessionPath('rd/requests/001-big.md'), 'R'.repeat(12_000));
    const deps = {
      gitReader: (): GitSlice => gitSlice({ diff: `DIFF-HEAD\n${'D'.repeat(20_000)}` })
    };
    const first = await assembleReviewerContext({ projectRoot, rid: 'big', sessionId: 's1' }, deps);
    const second = await assembleReviewerContext(
      { projectRoot, rid: 'big', sessionId: 's1' },
      deps
    );

    expect(first.text).toBe(second.text);
    expect(Buffer.byteLength(first.text, 'utf8')).toBeLessThanOrEqual(REVIEWER_CONTEXT_LIMIT_BYTES);
    expect(first.text).toContain('[truncated:');
    const sources = first.meta.truncated.map((entry) => entry.source);
    expect(sources).toContain('rd-request');
    expect(sources).toContain('git-diff');
    for (const entry of first.meta.truncated) {
      expect(entry.includedBytes).toBeLessThan(entry.totalBytes);
    }
  });
});

describe('parseKarpathyFamily — the declared family, or not comparable', () => {
  it('when the JSON sibling declares a model, should derive its family bucket', () => {
    // Given: the JSON sibling shape carrying a concrete model id
    // When:  the family is parsed
    // Then:  the version-tolerant bucket is returned
    expect(parseKarpathyFamily('{"modelFamily":"claude-haiku-4-5"}')).toBe('claude');
  });

  it('when the markdown declares no real family, should report not comparable', () => {
    // Given: a review whose family line is prose rather than a model
    // When:  the family is parsed
    // Then:  an unknown token is null, never a family that could look distinct
    expect(parseKarpathyFamily('- modelFamily: same family as the RD author')).toBeNull();
    expect(parseKarpathyFamily('no family here')).toBeNull();
  });
});

describe('truncateUtf8 — a deterministic UTF-8 boundary', () => {
  it('when the cut lands inside a multi-byte character, should not emit a replacement char', () => {
    // Given: a string of three-byte characters
    // When:  it is cut to a length that splits one
    // Then:  the result is valid text and records the dropped bytes
    const cut = truncateUtf8('你'.repeat(200), 100);
    expect(cut.truncated).toBe(true);
    expect(cut.text).not.toContain('�');
    expect(cut.includedBytes).toBeLessThan(cut.totalBytes);
  });
});
