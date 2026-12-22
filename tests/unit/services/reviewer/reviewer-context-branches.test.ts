// tests/unit/services/reviewer/reviewer-context-branches.test.ts
//
// Branch coverage for reviewer context assembly: UTF-8 truncation boundaries,
// Karpathy family parsing variants, runtime session scanning, unreadable and
// missing sources, unsafe ids, empty changed-file lists and window overflow.
//
// Dimensions covered: behavior, render, integration, a11y (absent-source
// metadata labels the user-facing header carries).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  assembleReviewerContext,
  parseKarpathyFamily,
  REVIEWER_CONTEXT_LIMIT_BYTES,
  truncateUtf8
} from '../../../../src/services/reviewer/reviewer-context.js';
import type { GitSlice } from '../../../../src/services/reviewer/reviewer-context-git.js';

declareDimensions('tests/unit/services/reviewer/reviewer-context-branches.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'reviewer-context-branch-'));
  roots.push(root);
  return root;
}

function writeAt(projectRoot: string, relative: string, body: string): void {
  const path = join(projectRoot, relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

function mkdirAt(projectRoot: string, relative: string): void {
  mkdirSync(join(projectRoot, relative), { recursive: true });
}

function sessionPath(sessionId: string, relative: string): string {
  return join('.peaks', '_runtime', sessionId, relative);
}

function gitSlice(overrides: Partial<GitSlice> = {}): GitSlice {
  return {
    changedFiles: 'M src/services/reviewer/reviewer-context.ts\n',
    changedFilesReason: null,
    diff: 'diff --git a/src/a.ts b/src/a.ts\n+const real = true;',
    diffReason: null,
    ...overrides
  };
}

describe('(behavior) truncateUtf8 branches', () => {
  it('when the byte budget is smaller than the note reserve, should emit only a zero-included note', () => {
    // given: a 200-byte string and a 40-byte budget below the 80-byte reserve
    // when: truncateUtf8 cuts it
    // then: no body bytes are included and the note reports zero of the total
    const cut = truncateUtf8('a'.repeat(200), 40);
    expect(cut.truncated).toBe(true);
    expect(cut.includedBytes).toBe(0);
    expect(cut.totalBytes).toBe(200);
    expect(cut.text).toBe('\n[truncated: showed 0 of 200 bytes]');
  });

  it('when the text fits the budget, should return it unchanged and untruncated', () => {
    // given: a short text and a generous budget
    // when: truncateUtf8 is called
    // then: the text is returned verbatim with included equal to total
    const cut = truncateUtf8('short', 100);
    expect(cut).toEqual({
      text: 'short',
      totalBytes: 5,
      includedBytes: 5,
      truncated: false
    });
  });

  it('when the cut lands inside a multibyte character, should decode the longest valid prefix', () => {
    // given: a string of three-byte characters cut mid-character
    // when: truncateUtf8 cuts it
    // then: the prefix is valid text and strictly smaller than the total
    const cut = truncateUtf8('你'.repeat(200), 100);
    expect(cut.truncated).toBe(true);
    expect(cut.text).not.toContain('�');
    expect(cut.includedBytes).toBeGreaterThan(0);
    expect(cut.includedBytes).toBeLessThan(cut.totalBytes);
  });
});

describe('(behavior) parseKarpathyFamily branches', () => {
  it('when the declared token is empty or unrecognized, should report not comparable', () => {
    // given: a parenthesized note and an unknown model token
    // when: the family is parsed from each
    // then: both return null rather than a distinct family
    expect(parseKarpathyFamily('- modelFamily: (same family as RD)')).toBeNull();
    expect(parseKarpathyFamily('- modelFamily: totally-unknown-model')).toBeNull();
  });

  it('when the family uses an equals sign with a quoted model, should derive the vendor family', () => {
    // given: a quoted model id declared with an equals sign
    // when: the family is parsed
    // then: the vendor bucket is returned
    expect(parseKarpathyFamily('modelFamily="claude-haiku-4-5"')).toBe('claude');
  });
});

describe('(integration) session scanning and source reads', () => {
  it('when the session id is omitted, should scan runtime directories and resolve the generic review name', async () => {
    // given: one runtime session holding a request, a handoff and a generic karpathy review
    // when: the context is assembled without a session id
    // then: every source is present and the header says unresolved
    const root = makeProject();
    writeAt(root, sessionPath('s1', 'rd/requests/r1.md'), '# RD request\nREQ-BODY\n');
    writeAt(root, sessionPath('s1', 'prd/handoff-r1.md'), '# Handoff\nHANDOFF-BODY\n');
    writeAt(root, sessionPath('s1', 'rd/karpathy-review.md'), '- modelFamily: deepseek-chat\n');

    const assembled = await assembleReviewerContext(
      { projectRoot: root, rid: 'r1' },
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
    expect(assembled.text).toContain('sessionId: unresolved');
    expect(assembled.text).toContain('REQ-BODY');
    expect(assembled.text).toContain('HANDOFF-BODY');
  });

  it('when the runtime root is missing and no session id is given, should report both absent sources', async () => {
    // given: a project with no runtime directory and no session id
    // when: the context is assembled
    // then: request and handoff are absent while the git sources are present
    const assembled = await assembleReviewerContext(
      { projectRoot: makeProject(), rid: 'r1' },
      { gitReader: () => gitSlice() }
    );

    expect(assembled.meta.absent).toEqual(['rd-request (not found)', 'prd-handoff (not found)']);
    expect(assembled.meta.present).toEqual(['changed-files', 'git-diff']);
    expect(assembled.meta.karpathyFamily).toBeNull();
    expect(assembled.text).toContain('sessionId: unresolved');
  });

  it('when the session id is unsafe, should record unreadable request and absent handoff/review', async () => {
    // given: an explicitly supplied session id containing a traversal
    // when: the context is assembled
    // then: the request read fails safely and the handoff and review lookups are skipped
    const assembled = await assembleReviewerContext(
      { projectRoot: makeProject(), rid: 'r1', sessionId: '../bad' },
      { gitReader: () => gitSlice() }
    );

    expect(assembled.meta.absent.join(' ')).toContain(
      'rd-request (not readable (Invalid session id:'
    );
    expect(assembled.meta.absent).toContain('prd-handoff (not found)');
    expect(assembled.meta.present).toEqual(['changed-files', 'git-diff']);
    expect(assembled.text).toContain('sessionId: ../bad');
    expect(assembled.meta.karpathyFamily).toBeNull();
  });

  it('when the request id is unsafe, should record the request and handoff as unreadable', async () => {
    // given: a slash-containing rid passed with a safe session id
    // when: the context is assembled
    // then: request validation and handoff validation both refuse and no review is found
    const assembled = await assembleReviewerContext(
      { projectRoot: makeProject(), rid: 'bad/rid', sessionId: 's1' },
      { gitReader: () => gitSlice() }
    );

    expect(assembled.meta.absent.join(' ')).toContain(
      'rd-request (not readable (Invalid request id:'
    );
    expect(assembled.meta.absent).toContain('prd-handoff (not found)');
    expect(assembled.meta.karpathyFamily).toBeNull();
    expect(assembled.text).toContain('karpathyFamily: unknown');
  });

  it('when a candidate path exists as a directory, should treat it as unreadable and continue', async () => {
    // given: a handoff path and a JSON review path that are directories, plus a markdown review
    // when: the context is assembled
    // then: the handoff stays absent and the review continues to the next filename
    const root = makeProject();
    mkdirAt(root, sessionPath('s1', 'prd/handoff-r1.md'));
    mkdirAt(root, sessionPath('s1', 'rd/karpathy-review-r1.json'));
    writeAt(root, sessionPath('s1', 'rd/karpathy-review-r1.md'), '- modelFamily: claude-sonnet\n');

    const assembled = await assembleReviewerContext(
      { projectRoot: root, rid: 'r1', sessionId: 's1' },
      { gitReader: () => gitSlice() }
    );

    expect(assembled.meta.absent).toContain('prd-handoff (not found)');
    expect(assembled.meta.karpathyFamily).toBe('claude');
    expect(assembled.meta.present).toContain('changed-files');
  });

  it('when no git reader is injected, should fall back to the real git slice reader', async () => {
    // given: a temp project that is not a git repository
    // when: the context is assembled with no injected git reader
    // then: the real reader reports the git sources absent instead of throwing
    const assembled = await assembleReviewerContext({
      projectRoot: makeProject(),
      rid: 'r1',
      sessionId: 's1'
    });
    expect(assembled.meta.absent.some((label) => label.startsWith('changed-files ('))).toBe(true);
    expect(assembled.meta.present).toEqual([]);
    expect(assembled.text).toContain('absent sources:');
  });

  it('when the runtime root is a file, should treat the scan as empty without throwing', () => {
    // given: a regular file where .peaks/_runtime belongs
    // when: the context is assembled without a session id
    // then: the scan falls back to an empty session list
    const root = makeProject();
    writeAt(root, '.peaks/_runtime', 'not a directory');

    return assembleReviewerContext(
      { projectRoot: root, rid: 'r1' },
      { gitReader: () => gitSlice() }
    ).then((assembled) => {
      expect(assembled.meta.absent).toContain('rd-request (not found)');
      expect(assembled.meta.present).toEqual(['changed-files', 'git-diff']);
      expect(assembled.text).toContain('sessionId: unresolved');
    });
  });
});

describe('(render) git source rendering branches', () => {
  it('when changed files are whitespace and diff is null, should render the empty marker and not-found absence', async () => {
    // given: a git slice with a whitespace-only status and no diff
    // when: the context is assembled
    // then: changed-files is present with the no-changes body and git-diff is absent with its reason
    const assembled = await assembleReviewerContext(
      { projectRoot: makeProject(), rid: 'r1', sessionId: 's1' },
      {
        gitReader: () =>
          gitSlice({
            changedFiles: '   \n',
            changedFilesReason: null,
            diff: null,
            diffReason: null
          })
      }
    );

    expect(assembled.meta.present).toContain('changed-files');
    expect(assembled.meta.absent).toContain('git-diff (not found)');
    expect(assembled.text).toContain('(no changed files)');
    expect('diff' in assembled.meta).toBe(false);
  });

  it('when the header alone overflows the window, should bound the text and mark every source omitted', async () => {
    // given: a session id long enough to consume the whole context window
    // when: the context is assembled with two large git sources
    // then: the text stays within the limit and both sources report zero included bytes
    const longSession = 's'.repeat(9000);
    const assembled = await assembleReviewerContext(
      { projectRoot: makeProject(), rid: 'r1', sessionId: longSession },
      {
        gitReader: () => gitSlice({ changedFiles: `M ${'x'.repeat(3000)}`, diff: 'D'.repeat(3000) })
      }
    );

    expect(Buffer.byteLength(assembled.text, 'utf8')).toBeLessThanOrEqual(
      REVIEWER_CONTEXT_LIMIT_BYTES
    );
    expect(assembled.text.startsWith('# Slice context')).toBe(true);
    expect(assembled.text).toContain('[truncated:');
    expect(assembled.meta.truncated.map((entry) => entry.source)).toEqual([
      'changed-files',
      'git-diff'
    ]);
    for (const entry of assembled.meta.truncated) {
      expect(entry.includedBytes).toBe(0);
      expect(entry.totalBytes).toBeGreaterThan(0);
    }
  });
});

describe('(a11y) absent-source labels in the header', () => {
  it('when a git source is absent without a reason, should label it not found', () => {
    // given: a git reader returning null files with null reasons
    // when: the context is assembled
    // then: each absent source is labelled not found in the header
    return assembleReviewerContext(
      { projectRoot: makeProject(), rid: 'r1', sessionId: 's1' },
      {
        gitReader: () =>
          gitSlice({
            changedFiles: null,
            changedFilesReason: null,
            diff: null,
            diffReason: null
          })
      }
    ).then((assembled) => {
      expect(assembled.meta.absent).toEqual([
        'rd-request (not found)',
        'prd-handoff (not found)',
        'changed-files (not found)',
        'git-diff (not found)'
      ]);
      expect(assembled.text).toContain('changed-files (not found)');
    });
  });
});
