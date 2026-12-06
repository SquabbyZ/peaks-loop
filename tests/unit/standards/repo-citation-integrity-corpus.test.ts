// tests/unit/standards/repo-citation-integrity-corpus.test.ts
//
// Real-tree and real-comment-corpus behaviour of the repo-citation integrity
// guard, split out of repo-citation-integrity.test.ts (5.0.7).
// Every case is moved verbatim; the pure checker is unchanged.
//
// Dimensions covered:
//   - behavior:    the comment corpus can fail and cannot read code as prose
//   - integration: the real markdown/script corpora are read off the tree
//   - render:      OMITTED — the checker returns findings, it renders nothing
//   - a11y:        OMITTED — findings surface in the assertion message

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  commentText,
  corpusFiles,
  findDanglingCitations,
  isDirectory,
  isGitIgnored,
  scriptFiles
} from './_repo-citation-checker.js';
import { REPO_ROOT } from './_repo-citation-rules.js';

declareDimensions(
  'tests/unit/standards/repo-citation-integrity-corpus.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the checker returns findings; it renders nothing' },
    { dim: 'a11y', reason: 'findings surface in the assertion message' }
  ]
);

describe('Scenario: integration — the real corpus resolves on the real tree', () => {
  /** The corpus, read off the working tree, keyed by its repo-relative id. */
  const corpusTexts = (): Array<{ id: string; body: string }> =>
    corpusFiles(REPO_ROOT).map((abs) => ({
      id: abs
        .slice(REPO_ROOT.length + 1)
        .split('\\')
        .join('/'),
      body: readFileSync(abs, 'utf8')
    }));

  /**
   * How a citation resolves here: from the repo root, then from the citing
   * document's own directory (how a document inside `skills/` cites its
   * siblings), then anything the root `.gitignore` tells git never to track.
   */
  const resolveOnTree = (rel: string, fromId: string): boolean => {
    if (existsSync(join(REPO_ROOT, rel))) return true;
    if (existsSync(join(REPO_ROOT, fromId, '..', rel))) return true;
    return isGitIgnored(rel);
  };

  it('when the normative documents are read, should cite only paths that exist', () => {
    // given: the real corpus, read off the working tree
    const texts = corpusTexts();

    // when: every path-shaped citation is resolved against the tree, first from
    //       the repo root and then from the citing document's own directory
    const findings = findDanglingCitations(texts, resolveOnTree, (rel) =>
      isDirectory(join(REPO_ROOT, rel))
    );

    // then: nothing dangles — and this is the case that would fail if the bare
    //       scans below reported a sample-record filename as a missing file
    expect(findings, `dangling citations:\n${findings.join('\n')}`).toEqual([]);
  });

  it('when a bare citation is spliced into the real corpus, should report it', () => {
    // given: the real corpus, plus the two shapes the bare scans exist for —
    //        one written with a directory, one as a bare filename
    const texts = corpusTexts();
    texts.push({
      id: 'skills/peaks-audit/SKILL.md',
      body: 'The behaviour is pinned by tests/unit/skills/a-gone-bare.test.ts and by a-gone-filename.test.ts today.'
    });

    // when: the widened checker runs over exactly that corpus
    const findings = findDanglingCitations(texts, resolveOnTree, (rel) =>
      isDirectory(join(REPO_ROOT, rel))
    );

    // then: both are reported, and nothing else is. The corpus above is the
    //       baseline; this is the injection that proves the scan reading it is
    //       live — a rule that could not return a finding would pass the case
    //       above while guarding nothing
    expect(findings).toEqual([
      'skills/peaks-audit/SKILL.md:1 cites `tests/unit/skills/a-gone-bare.test.ts`',
      'skills/peaks-audit/SKILL.md:1 cites `a-gone-filename.test.ts`'
    ]);
  });

  it('when a line-numbered citation of a missing file is spliced into the real corpus, should report it', () => {
    // given: the real corpus plus scope gap #3's shape — the same injection the
    //        bare scans get above, for the line-numbered reading, so the corpus
    //        test's zero is a live zero and not one the rule cannot move
    const texts = corpusTexts();
    texts.push({
      id: 'skills/peaks-final-review/SKILL.md',
      body: 'The gate was described in `docs/nonexistent.md:42`.'
    });

    // when: the checker runs over exactly that corpus
    const findings = findDanglingCitations(texts, resolveOnTree, (rel) =>
      isDirectory(join(REPO_ROOT, rel))
    );

    // then: it is reported, and nothing else is
    expect(findings).toEqual([
      'skills/peaks-final-review/SKILL.md:1 cites `docs/nonexistent.md:42`'
    ]);
  });

  it('when the live contract document is scanned, should report a citation in it that cannot resolve', () => {
    // given: the real corpus with the LIVE CONTRACT's body replaced by one
    //        citation that cannot resolve. Replaced rather than appended so the
    //        expected line number stays line 1 and this case cannot pass by
    //        accident of formatting; what it proves is that the id below is
    //        really carried by `CORPUS_ENTRIES`, which is the only reason the
    //        map finds anything to rewrite
    const texts = corpusTexts().map((t) =>
      t.id === 'contracts/test-style-contract.md'
        ? { ...t, body: 'The retired guide was `.peaks/docs/gone-contract.md`.' }
        : t
    );

    // when: the checker runs over exactly that corpus
    const findings = findDanglingCitations(texts, resolveOnTree, (rel) =>
      isDirectory(join(REPO_ROOT, rel))
    );

    // then: it is reported. Drop `contracts/test-style-contract.md` from
    //       `CORPUS_ENTRIES` and this goes RED — no id matches, nothing is
    //       rewritten, and the finding never appears. The contract document is
    //       the one file moved out of `docs/` that this guard takes: it is live
    //       and published, while its three neighbours are archive, and this
    //       case is the line between them made executable
    expect(findings).toEqual([
      'contracts/test-style-contract.md:1 cites `.peaks/docs/gone-contract.md`'
    ]);
  });

  it('when the corpus is enumerated, should include the normative documents', () => {
    // given: the corpus definition
    // when: it is enumerated
    const ids = corpusFiles(REPO_ROOT).map((abs) =>
      abs
        .slice(REPO_ROOT.length + 1)
        .split('\\')
        .join('/')
    );

    // then: the documents the brief names as normative are all present
    expect(ids).toContain('AGENTS.md');
    expect(ids).toContain('CLAUDE.md');
    expect(ids).toContain('.peaks/PROJECT.md');
    expect(ids).toContain('README.md');
    // the live contract, taken from `contracts/` one file at a time — see the
    // genre test on `CORPUS_ENTRIES`
    expect(ids).toContain('contracts/test-style-contract.md');
    expect(ids.filter((id) => id.startsWith('.peaks/standards/')).length).toBeGreaterThan(0);
    expect(ids.filter((id) => id.startsWith('skills/')).length).toBeGreaterThan(0);
  });

  it('when the corpus directory is missing, should report an empty corpus rather than throw', () => {
    // given: a root with no `.peaks/standards/` and no top-level documents
    const emptyRoot = join(REPO_ROOT, 'tests', 'unit', '_samples', 'no-such-corpus-root');

    // when: the corpus is enumerated
    const ids = corpusFiles(emptyRoot);

    // then: it comes back empty instead of raising
    expect(ids).toEqual([]);
  });
});

describe('Scenario: integration — script comments cite only paths that exist', () => {
  it('when the script corpus is enumerated, should cover every .mjs and .ts under scripts/', () => {
    // given: the corpus definition
    // when: it is enumerated
    const ids = scriptFiles(REPO_ROOT);

    // then: it is non-empty and names the file E2 was reported against — the
    //       corpus must contain its subject, or it cannot see the defect
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).toContain('scripts/sync-version.mjs');
    expect(ids).toContain('scripts/clean-dist.mjs');
  });

  it('when the script comments are read, should cite only paths that exist', () => {
    // given: the comment text of every script, read off the working tree
    const texts = scriptFiles(REPO_ROOT).map((id) => ({
      id,
      body: commentText(readFileSync(join(REPO_ROOT, id), 'utf8'))
    }));

    // when: every path-shaped backtick citation in a comment is resolved
    const findings = findDanglingCitations(
      texts,
      (rel) => existsSync(join(REPO_ROOT, rel)) || isGitIgnored(rel)
    );

    // then: nothing dangles
    expect(findings, `dangling script-comment citations:\n${findings.join('\n')}`).toEqual([]);
  });
});

describe('Scenario: behavior — the comment corpus can fail, and cannot read code as prose', () => {
  it('when a comment cites a deleted test, should report it with the real line number', () => {
    // given: a script whose comment cites a test that is not on the tree
    const body = [
      '#!/usr/bin/env node',
      'import { x } from "y";',
      '// pinned by `tests/unit/scripts/gone.test.ts`',
      'x();'
    ].join('\n');

    // when: its comment text is checked
    const findings = findDanglingCitations(
      [{ id: 'scripts/fake.mjs', body: commentText(body) }],
      () => false
    );

    // then: the citation is reported at the line the reader will open
    expect(findings).toEqual(['scripts/fake.mjs:3 cites `tests/unit/scripts/gone.test.ts`']);
  });

  it('when a comment cites a file that exists, should report nothing', () => {
    // given: the clean control for the case above
    const body = [
      '#!/usr/bin/env node',
      '// pinned by `tests/unit/standards/repo-citation-integrity.test.ts`'
    ].join('\n');

    // when: its comment text is checked
    const findings = findDanglingCitations(
      [{ id: 'scripts/fake.mjs', body: commentText(body) }],
      (rel) => rel === 'tests/unit/standards/repo-citation-integrity.test.ts'
    );

    // then: the guard stays green
    expect(findings).toEqual([]);
  });

  it('when a path appears in CODE and not in a comment, should not treat it as a citation', () => {
    // given: a script whose only path-shaped string is a runtime argument —
    //        the shape the corpus must not read as prose, or every import and
    //        every fs call would become a citation
    const body = [
      '#!/usr/bin/env node',
      'const manifest = "release/artifacts/index.json";',
      'run("scripts/does-not-exist.mjs");'
    ].join('\n');

    // when: its comment text is checked
    const findings = findDanglingCitations(
      [{ id: 'scripts/fake.mjs', body: commentText(body) }],
      () => false
    );

    // then: no citation is claimed — code is not prose
    expect(findings).toEqual([]);
  });

  it('when a comment names a deleted test WITHOUT backticks, should still report it', () => {
    // given: E2's exact shape — a comment asserting coverage, the test path
    //        written in bare prose, the file gone. A backtick-only reading
    //        passes over this, which is why the defect survived
    const body = [
      '#!/usr/bin/env node',
      '// This narrow unlink stays because it is unit-tested by',
      '// tests/unit/scripts/sync-version-invalidation.test.ts and',
      '// catching the Bug-04 lineage on its own is cheap insurance.'
    ].join('\n');

    // when: its comment text is checked
    const findings = findDanglingCitations(
      [{ id: 'scripts/fake.mjs', body: commentText(body) }],
      () => false
    );

    // then: the citation is reported at the line the reader will open — the
    //       citing line is 3, and the shim line above it is not miscounted
    expect(findings).toEqual([
      'scripts/fake.mjs:3 cites `tests/unit/scripts/sync-version-invalidation.test.ts`'
    ]);
  });

  it('when a comment names a bare path that is NOT a test, should not report it', () => {
    // given: the precision control for the rule above — the two shapes the
    //        measurement rejected as non-citations (a path describing what a
    //        CONSUMED package must contain, and a path inside an example
    //        command line)
    const body = [
      '#!/usr/bin/env node',
      '// For "." the source is src/index.ts.',
      '//   --variant-from tests/fixtures/replay/2026-06-27-gone-audit-security.md \\'
    ].join('\n');

    // when: its comment text is checked
    const findings = findDanglingCitations(
      [{ id: 'scripts/fake.mjs', body: commentText(body) }],
      () => false
    );

    // then: neither is claimed as a citation — the bare-token rule is drawn
    //       at test-file citations, so a guard is not taught to cry wolf
    expect(findings).toEqual([]);
  });
});
