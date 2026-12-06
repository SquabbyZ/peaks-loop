// tests/unit/standards/repo-citation-integrity.test.ts
//
// Reference-integrity guard: every repo-relative path written in backticks in
// the normative documents must resolve on disk.
//
// WHY. When a cited file is deleted, the citation that points at it does not
// change: it keeps reading exactly like a live one. Three such citations
// survived in this repo for weeks —
//   - `CLAUDE.md` + `.peaks/PROJECT.md` cited a vitest guard deleted in
//     `457b9a87` as a live enforcement layer ("will fail the suite");
//   - `.peaks/standards/loop-engineering-guidelines.md` cited its own deleted
//     test as "exercised by";
//   - the same file cited a design spec retired in `e6e35842` as "Inherits
//     from".
// Nothing in the suite could notice any of them. This guard is the notice.
//
// SCOPE (deliberately bounded). Corpus: `AGENTS.md`, `CLAUDE.md`, `.peaks/PROJECT.md`,
// `README.md`, every `*.md` under `.peaks/standards/`, and every `*.md` under `skills/`.
// Not in scope: memory files and `CHANGELOG.md`-style prose — those describe historical state,
// so a repo-root resolution would report false positives and the guard would be trained away.
//
// `skills/**` joined the corpus after `de0872b7` moved nine skills into
// `skills/bee/` without updating the paths that pointed at them: the citations
// kept reading like live ones and nothing noticed. A skill document cites paths
// two ways — repo-root-relative, and relative to its own directory
// (`references/x.md`, `../peaks-rd/references/x.md`) — so a candidate resolves
// if EITHER the repo root or the citing file's own directory contains it. That
// is a resolution rule, not an allowlist: it is the same "resolve it and see"
// test the root-relative case always used, applied from the second natural
// origin.
//
// A candidate is a backtick span that (a) looks like a path — slash-separated
// segments, no spaces, no `<placeholder>`, no glob — and (b) either carries a
// file extension or sits under a repo-root anchor directory. That pair of rules
// is what separates a path citation from `TODO/FIXME/XXX` (a category label) and
// `pnpm/action-setup@v4` (a GitHub Action ref, excluded by the `@`).
//
// BARE CITATIONS. A backtick is a deliberate act: it is how a document says
// "this is a path". The three citations this guard was built for were all
// backticked, and so the backtick-only reading saw them. The citation that rots
// silently is the one written WITHOUT backticks, because nothing in the text
// marks it as a path at all — which is exactly the shape disclosed as scope gap
// #1 in 4.0.51. Two bare shapes are read, and no others:
//   - `tests/**/*.test.ts` anywhere in prose (`BARE_TEST_CITATION`), the same
//     pattern the comment corpus already used, now applied to the main path;
//   - a bare `*.test.ts` FILENAME that reads as a citation — it must carry a
//     `-`, sit on whitespace or a line boundary at both ends, and name no
//     directory (`BARE_TEST_FILENAME`). The `-` requirement is what keeps the
//     everyday bare filename (`README.md`, `CHANGELOG.md`, `SKILL.md`) out, and
//     it is deliberately the narrowest reading that covers the shape the gap
//     named: `zig.test.ts` without a dash is NOT read (see the case that pins
//     that boundary). This is the B1 shape, not "bare filenames in general".
// Both scans run through the same exclusions, the same resolution and the same
// dedup as every other citation. One thing does differ, and it is forced rather
// than chosen: `isCandidate` opens with `PATH_SHAPED`, which requires a slash,
// and a filename has no `parent` segment for the document-relative walk either.
// So the filename shape is checked against `BARE_FILENAME_SHAPED` and admitted
// directly — the one place where a second shape test exists, and the honest
// reason it had to.
//
// A bare match is skipped when it falls INSIDE a backtick span, which is the
// existing `(?<!`)` lookbehind generalized from "immediately after a backtick"
// to "anywhere within one". That is not a carve-out: the span was already read
// by the backtick scan, and a path that is a fragment of a larger inline-code
// span (`summary: "… covered by config-service.api.test.ts …"`) is part of a
// quoted sample, not a claim about this tree. Measured, this is what the whole
// of the widening costs: over the real corpus the two bare rules match three
// tokens and all three are inside such a span — i.e. the corpus is unchanged,
// and the finding the guards below were told to expect stays at zero.
//
// RESIDUAL GAP, measured while landing this. A BACKTICKED bare filename (e.g.
// `` `skills-skill-md-naming.test.ts` ``) is still invisible: the span reading
// fails `PATH_SHAPED` for want of a slash, and the bare readings skip anything
// inside a span. It is not closed here because closing it is not free: the
// markdown corpus holds two backticked filenames of this shape
// (`.peaks/standards/catalog-governance/v2-14-classifications.md`, naming
// `pre-rd-scan.test.ts` and `design-draft-confirm.test.ts`), and a span rule
// that admitted the shape would report both — and a bare filename has no
// directory, so no resolution origin exists to clear them with. That is a
// change to the resolution contract, not a widening of the candidate rule, so
// the case pinning the gap is disclosed rather than closed.
//
// Those two are DEAD citations, and the first version of this paragraph said so
// wrongly: it called them "tests that no commit ever added", which no `git log`
// supports. `d3a45d45` added both, at
// `tests/unit/services/audit/enforcers/pre-rd-scan.test.ts` and
// `tests/unit/services/audit/enforcers/design-draft-confirm.test.ts`, and
// `f17aa377` ("delete 559 legacy unit tests") took them away. The history is
// there; what the citation lacks is the resolution origin a bare filename never
// had.
//
// Counted honestly: the SCRIPT corpus holds two more of the same shape
// (`scripts/sync-version.mjs`, `scripts/peaks-ide-audit-log.mjs`), both naming
// tests `f17aa377` deleted and both written as basenames precisely so this
// guard cannot resolve them. They are four in the repository, two in the
// markdown corpus; neither pair is fixed here.
//
// Those two are DISCLOSED, not evaded, and the difference is the whole point.
// Each comment says in words that the test it names is gone and that nothing
// pins the behaviour since: `sync-version.mjs` names the lockstep tests that do
// cover its two outputs today and then records the unlink as "NOT COVERED";
// `peaks-ide-audit-log.mjs` heads its contract "NOT PINNED BY ANY TEST" and
// calls it documented rather than verified. A reader of either file learns the
// citation is dead, which is the outcome this guard exists to force. So the
// disposition is 4.0.51's — name it, say nothing pins it — and it was already
// taken when A3 verified it (rid `rid-a3-citation-fenced`), which is why A3
// added no rule and edited no script. The basenames stay: each one is how its
// comment says which test `f17aa377` took, and for `audit-log-helper` that bare
// name is the only surviving record of the deleted test anywhere in the repo.
// The same is NOT claimed for `sync-version-invalidation`: this very file
// spells its full path out in the `commentText` note above and again in the E2
// fixture below, so that basename is one record among four. And nothing is
// exempted for either basename — an allowlist entry for "basename-only
// citations" would be this guard loosened so that it passes, which is precisely
// what 4.0.51 forbids.
//
// FENCES ARE NOT A BLIND SPOT. Measured in A3 (rid `rid-a3-citation-fenced`),
// not assumed: the scan below is line-based and never asks whether a line sits
// inside a ``` or ~~~ or indented block, so a fenced citation is read exactly
// as an unfenced one is. The same six citations came back from inside a
// ```bash block and from plain prose, and a bare `tests/**/*.test.ts` was
// reported from inside the fence too — while a bare NON-test path stayed
// invisible inside it and outside it alike (the backtick, not the fence, is
// what makes a path visible). Four anchored citations live inside fenced blocks
// in today's corpus; a shape-only count reaches ten, the other six being the
// two `OPTIONAL_RUNTIME_PATHS` entries, two spans the `e.g.` cue excludes, and
// two more the `<…>` fill-in rule excludes (all four of those sit inside a `<…>`
// as well) — the candidate rule already excludes them. Teaching this scan to
// skip fences would therefore close no gap and would silently stop checking
// those four. Do not.
//
// Three classes are exempt by construction, not by an allowlist:
//   - runtime state under `.peaks/` — gitignored session state, plus the cron
//     and arbitration-cache subtrees the CLI writes (`RUNTIME_STATE_PREFIXES`);
//   - the workspace-relative abbreviation of the same thing — `rd/tech-doc.md`
//     for `.peaks/_runtime/<sessionId>/rd/tech-doc.md` (see
//     `SESSION_WORKSPACE_DIRS`);
//   - anything the root `.gitignore` matches is by definition a path git is
//     told never to track, so the tree is not required to contain it
//     (e.g. `.peaks/preferences.json`).
// The one literal exemption is `OPTIONAL_RUNTIME_PATHS`, each entry carrying
// its reason.
//
// PRECISION. Teaching `skills/**` to this guard (N2) reported 178 dangling
// citations for 64 files; 85 survived the first pass, and most of those were
// not citations at all. A guard that reports shapes and foreign paths as
// missing files trains its reader to ignore it, so the candidate rule now
// excludes five non-citation classes by construction — each in `isCandidate`
// with its reason:
//   - a path *family* (`src/...`, `openspec/changes/...`) names no file;
//   - a `./`-prefixed path belongs to the *consuming* project's root;
//   - a path inside a `<…>` fill-in is template text;
//   - a path introduced by an illustration cue (`e.g.`, `reference shape`) is
//     a shape for the consumer to reproduce, not a claim about this tree;
//   - a path with no repo-root anchor is document-relative and must hang off
//     the citing document's own neighbourhood — the repo root is NOT an origin
//     for it, because writing a repo-root path is what the anchors are for
//     (`isDocumentRelative`).
// None of these can hide a real regression: a citation of a deleted file in
// any of those five shapes was never resolvable from this repo's root to begin
// with. What they must not do is hide an *anchored* citation, and none does.
//
// Dimensions covered:
//   - behavior:    the pure checker flags a dangling citation and clears a
//                  resolvable one (both controls live in this file, so the
//                  guard cannot pass by being unable to fail)
//   - integration: the real corpus is read off the real working tree
//   - render:      OMITTED — the checker returns data, it renders nothing
//   - a11y:        OMITTED — no human-facing surface; findings are reported
//                  through the assertion message

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { findDanglingCitations } from './_repo-citation-checker.js';

declareDimensions(
  'tests/unit/standards/repo-citation-integrity.test.ts',
  ['behavior'],
  [
    { dim: 'render', reason: 'the checker returns findings; it renders nothing' },
    { dim: 'integration', reason: 'the real-corpus cases live in the corpus file' },
    { dim: 'a11y', reason: 'findings surface in the assertion message' }
  ]
);

describe('Scenario: behavior — the checker can fail, and can clear', () => {
  const noPathsExist = (): boolean => false;

  it('when a corpus text cites a path that does not exist, should report it', () => {
    // given: a document citing two repo paths, only one of which exists
    const texts = [
      { id: 'FAKE.md', body: 'See `tests/unit/does-not-exist.test.ts` and `src/cli/index.ts`.' }
    ];
    const exists = (rel: string): boolean => rel === 'src/cli/index.ts';

    // when: the corpus is checked
    const findings = findDanglingCitations(texts, exists);

    // then: exactly the dangling citation is reported
    expect(findings).toEqual(['FAKE.md:1 cites `tests/unit/does-not-exist.test.ts`']);
  });

  it('when every cited path exists, should report nothing', () => {
    // given: a document whose citations all resolve (the clean-tree control)
    const texts = [
      {
        id: 'FAKE.md',
        body: 'See `src/cli/index.ts` and `tests/unit/standards/repo-citation-integrity.test.ts`.'
      }
    ];

    // when: the corpus is checked
    const findings = findDanglingCitations(
      texts,
      (rel) => rel.startsWith('src/') || rel.startsWith('tests/')
    );

    // then: the guard stays green
    expect(findings).toEqual([]);
  });

  it('when a span is not a path citation, should not treat it as one', () => {
    // given: prose carrying a category label, an action ref, a glob and a
    //        per-session path — plus one real dangling citation as the control
    const texts = [
      {
        id: 'FAKE.md',
        body: [
          'Categories `TODO/FIXME/XXX`, action `pnpm/action-setup@v4`,',
          'glob `src/**/*.ts`, session `.peaks/_runtime/<sid>/rd/x.md`,',
          'and `docs/gone.md`.'
        ].join('\n')
      }
    ];

    // when: the corpus is checked with nothing on disk
    const findings = findDanglingCitations(texts, noPathsExist);

    // then: only the real path citation is reported, with its line number
    expect(findings).toEqual(['FAKE.md:3 cites `docs/gone.md`']);
  });
});
