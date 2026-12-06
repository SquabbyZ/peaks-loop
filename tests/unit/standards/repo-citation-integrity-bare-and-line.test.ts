// tests/unit/standards/repo-citation-integrity-bare-and-line.test.ts
//
// Bare-citation and line-numbered-citation behaviour of the repo-citation
// integrity guard, split out of repo-citation-integrity.test.ts (5.0.7).
// Every case is moved verbatim; the pure checker is unchanged.
//
// Dimensions covered:
//   - behavior: the pure checker admits (or refuses) each citation shape
//   - render:   OMITTED — the checker returns findings, it renders nothing
//   - integration: OMITTED — moved to the corpus file
//   - a11y:     OMITTED — findings surface in the assertion message

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { findDanglingCitations } from './_repo-citation-checker.js';

declareDimensions(
  'tests/unit/standards/repo-citation-integrity-bare-and-line.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the checker returns findings; it renders nothing' },
    { dim: 'integration', reason: 'the real-corpus cases live in the corpus file' },
    { dim: 'a11y', reason: 'findings surface in the assertion message' }
  ]
);

describe('Scenario: behavior — the bare scans see citations the backticks hide', () => {
  const noPathsExist = (): boolean => false;

  it('when prose names a bare tests/ path that is gone, should report it', () => {
    // given: gap #1's first shape — the path written without backticks, which a
    //        backtick-only reading cannot fail on
    const texts = [
      { id: 'FAKE.md', body: 'Coverage is asserted by tests/some-thing.test.ts today.' }
    ];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: it is reported like any other dangling citation
    expect(findings).toEqual(['FAKE.md:1 cites `tests/some-thing.test.ts`']);
  });

  it('when prose names a bare tests/ path that exists, should report nothing', () => {
    // given: the clean control for the case above — same shape, resolvable
    const texts = [
      {
        id: 'FAKE.md',
        body: 'Coverage is asserted by tests/unit/standards/repo-citation-integrity.test.ts today.'
      }
    ];

    // when: the checker runs against a tree that holds it
    const findings = findDanglingCitations(
      texts,
      (rel) => rel === 'tests/unit/standards/repo-citation-integrity.test.ts'
    );

    // then: the guard stays green
    expect(findings).toEqual([]);
  });

  it('when the same dangling path is backticked, should still report it', () => {
    // given: the pre-existing shape, unchanged — the widening must not have
    //        moved the backtick path's behavior
    const texts = [
      { id: 'FAKE.md', body: 'Coverage is asserted by `tests/nonexistent.test.ts` today.' }
    ];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: it is reported once
    expect(findings).toEqual(['FAKE.md:1 cites `tests/nonexistent.test.ts`']);
  });

  it('when prose names a bare path that is not a test, should not report it', () => {
    // given: the precision control — the bare rule is drawn at `.test.ts`, not
    //        at paths in general
    const texts = [
      {
        id: 'FAKE.md',
        body: 'The entry point is src/some-file.ts and the config is config/settings.json.'
      }
    ];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: neither is claimed as a citation
    expect(findings).toEqual([]);
  });

  it('when a dangling path is both backticked and bare on one line, should report it once', () => {
    // given: one line reading the same missing path twice — once marked as a
    //        path, once in plain prose
    const texts = [
      { id: 'FAKE.md', body: 'See `tests/gone.test.ts`; tests/gone.test.ts is the guard.' }
    ];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: the second reading does not repeat a finding the first already made
    //       — one dangling path is one thing for the reader to fix
    expect(findings).toEqual(['FAKE.md:1 cites `tests/gone.test.ts`']);
  });

  it('when prose names a bare test FILENAME with no directory, should report it', () => {
    // given: AC-8's exact shape — the citation 4.0.51 found in
    //        `skills/bee/peaks-qa/SKILL.md`, whose test was deleted in
    //        `457b9a87`. `BARE_TEST_CITATION` opens with `tests\/` and cannot
    //        match it; without this rule the shape stays invisible
    const texts = [
      {
        id: 'FAKE.md',
        body: 'The guard is pinned by skills-skill-md-naming.test.ts in this suite.'
      }
    ];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: it is reported like any other dangling citation
    expect(findings).toEqual(['FAKE.md:1 cites `skills-skill-md-naming.test.ts`']);
  });

  it('when prose names a bare filename that is not a test, should not report it', () => {
    // given: the precision control for the rule above — a bare filename is a
    //        name, not a citation, and these documents are full of them
    const texts = [
      { id: 'FAKE.md', body: 'Read README.md and CHANGELOG.md, then see .peaks/PROJECT.md.' }
    ];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: none is claimed as a citation
    expect(findings).toEqual([]);
  });

  it('when a bare test filename carries no dash, should not report it', () => {
    // given: the boundary this rule is drawn at, and it is deliberate: the
    //        filename shape is read only when it carries a `-`. A wider reading
    //        would take in the sample-record filenames that this corpus writes
    //        on purpose (`config-service.modules.test.ts` inside a quoted
    //        `summary:` value), which are illustrations, not citations.
    //
    //        THE PROBE MUST BE A STEM NO OTHER RULE EXCLUDES, or this case pins
    //        nothing. The first draft used `foo.test.ts` and was worthless:
    //        `foo` is in `SYNTHETIC_STEMS`, so deleting the `-` condition
    //        outright left this case green (mutation m8, measured — see the QA
    //        section of the tech doc). `zig` appears in no exclusion list, so
    //        the same mutation now reports this probe and turns this case red,
    //        which is what makes it a boundary rather than a coincidence
    const texts = [{ id: 'FAKE.md', body: 'Coverage moved to zig.test.ts last week.' }];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: the narrow reading holds — this is a known, chosen limit
    expect(findings).toEqual([]);
  });

  it('when a bare filename is backticked, should stay unreported — a residual gap, pinned', () => {
    // given: the same filename, marked as a path. MEASURED, and not what the
    //        brief for this slice assumed: the span reading does NOT cover it
    //        either. `BACKTICK_SPAN` scans spans, but `isCandidate` opens with
    //        `PATH_SHAPED`, which requires a slash — so a backticked filename
    //        fails the shape test exactly as a bare one does, and this slice's
    //        widening (which reads only OUTSIDE spans) does not reach it
    const texts = [
      {
        id: 'FAKE.md',
        body: 'The guard is pinned by `skills-skill-md-naming.test.ts` in this suite.'
      }
    ];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: nothing is reported. This case is a scope disclosure, not a
    //       satisfied goal: a backticked filename is still invisible, and it is
    //       pinned here so the gap cannot close or widen unnoticed. Closing it
    //       means teaching the SPAN rule the filename shape, which would change
    //       what the pre-existing backtick path admits for every document.
    expect(findings).toEqual([]);
  });

  it('when a bare citation sits inside a longer inline-code span, should not report it', () => {
    // given: the shape the real corpus actually contains — a path that is a
    //        fragment of a quoted sample record wrapped in backticks. Nothing
    //        here claims this tree holds the file
    const texts = [
      {
        id: 'FAKE.md',
        body: '> `summary: "AC-1 covered by config-service.api.test.ts (public API unchanged)"`'
      }
    ];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: the span was judged as a whole and found to be prose, so its
    //       fragments are not re-litigated as citations
    expect(findings).toEqual([]);
  });
});

describe('Scenario: behavior — a line-numbered citation is judged on its file', () => {
  const noPathsExist = (): boolean => false;

  it('when a citation names a line of a missing file, should report it', () => {
    // given: scope gap #3's shape — a citation carrying `:<digits>`, which
    //        `PATH_SHAPED` cannot match because its class carries no `:`
    const texts = [{ id: 'FAKE.md', body: 'See `docs/nonexistent.md:42`.' }];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: the FILE is what is judged, and it is reported as it was written
    expect(findings).toEqual(['FAKE.md:1 cites `docs/nonexistent.md:42`']);
  });

  it('when the file a line-numbered citation names exists, should report nothing', () => {
    // given: the clean control — the same shape, resolvable
    const texts = [{ id: 'FAKE.md', body: 'See `docs/exists.md:42`.' }];

    // when: the checker runs against a tree that holds the file
    const findings = findDanglingCitations(texts, (rel) => rel === 'docs/exists.md');

    // then: the line number is not part of what must exist
    expect(findings).toEqual([]);
  });

  it('when a span carries a colon but no line number, should not report it', () => {
    // given: THE CONTROL THAT MATTERS — every `:`-bearing shape the corpus
    //        actually holds (measured: 804 spans over corpus + `docs/`, and
    //        not one of them a citation). Had the fix been "add `:` to
    //        `PATH_SHAPED`" rather than "strip a `:<digits>` suffix", each of
    //        these would be reported as a file this tree owes
    const texts = [
      {
        id: 'FAKE.md',
        body: [
          'A record `schemaVersion: 1`, a URL `https://example.com/x.md`,',
          'a host `localhost:9222`, a bare port `:9222`, and a range `docs/gone.md:14-17`.'
        ].join('\n')
      }
    ];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: none is claimed as a citation — prose is not a path
    expect(findings).toEqual([]);
  });

  it('when the same missing file is cited without a line number, should still report it', () => {
    // given: the pre-existing shape, unchanged — the new reading must ADD
    //        admissions, never move the ones already there
    const texts = [{ id: 'FAKE.md', body: 'See `docs/nonexistent.md`.' }];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: it is reported exactly as before
    expect(findings).toEqual(['FAKE.md:1 cites `docs/nonexistent.md`']);
  });

  it('when the suffix after the colon is not a number, should not report it', () => {
    // given: the boundary `LINE_SUFFIX` is drawn at, pinned so it cannot move
    //        unnoticed. `:notanumber` is not a line number, and admitting any
    //        `:`-suffix would be the door `key: value` walks through
    const texts = [{ id: 'FAKE.md', body: 'See `docs/nonexistent.md:notanumber`.' }];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: the narrower reading holds — a known, chosen limit
    expect(findings).toEqual([]);
  });

  it('when a citation carries a column as well as a line, should not report it', () => {
    // given: the RESIDUAL this rule does not close — `path:line:col`. Stripping
    //        `:43` leaves `docs/nonexistent.md:42`, which still carries a `:`
    //        and so fails `PATH_SHAPED`; the whole span goes unread. Measured:
    //        no citation of this shape exists in the corpus today, so nothing is
    //        lost by leaving it — but it is pinned here so it cannot move
    //        silently. THIS CASE IS FALSIFIABLE: it reports the span (and so
    //        goes red) the moment `LINE_SUFFIX` grows a column group, e.g.
    //        `/:\d+(?::\d+)?$/`, which is exactly the widening it guards against
    const texts = [{ id: 'FAKE.md', body: 'See `docs/nonexistent.md:42:43`.' }];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: a disclosed residual, not a silent one
    expect(findings).toEqual([]);
  });

  it('when one line cites a missing file with and without a line number, should report it once', () => {
    // given: the dedup contract, across the two spellings of one file
    const texts = [{ id: 'FAKE.md', body: 'See `docs/gone.md:42`; `docs/gone.md` is the plan.' }];

    // when: the checker runs with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: one dangling file is one thing for the reader to fix
    expect(findings).toEqual(['FAKE.md:1 cites `docs/gone.md:42`']);
  });
});
