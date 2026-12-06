// tests/unit/standards/_repo-citation-rules.ts
//
// Constants and exclusion rules behind the repo-citation-integrity guard.
// Split out of repo-citation-integrity.test.ts (5.0.7) so each test file
// stays under the 500-raw-line cap for tests/. Behaviour is unchanged.

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const REPO_ROOT = resolve(__dirname, '..', '..', '..');

/**
 * The normative documents that cite repo paths.
 *
 * `docs/` IS NOT ONE OF THEM, AND THE OMISSION IS DELIBERATE — but it is only
 * HALF the story, and the other half is what the next reader trips on, so both
 * are stated here rather than left to be rediscovered.
 *
 *   - NOT A CORPUS ORIGIN. `docs/superpowers/{plans,specs}/**` is planning and
 *     design prose — a different genre from the documents below. It records
 *     what someone INTENDED, not what this repository REQUIRES, so scanning it
 *     would report intent as obligation. `docs/` is absent from `CORPUS_DIRS`
 *     on purpose, not by oversight.
 *   - BUT STILL AN ANCHOR. `docs` IS a member of `REPO_ANCHORS`, so a citation
 *     written BY a corpus file that points AT `docs/…` is resolved and checked
 *     exactly like any other anchored citation. The two constants answer two
 *     different questions — "which files get scanned" (corpus) versus "which
 *     first segments make a citation repo-anchored" (anchors) — and `docs/`
 *     answers YES to the second while answering NO to the first. That
 *     asymmetry is the part to hold on to; it is not a contradiction, and it
 *     is not a gap either, because an anchor that resolves nothing is still
 *     resolved and still reported.
 *
 * The four documents that left the top-level `docs/` are judged one file at a
 * time, by the same genre test — and the tree now shows that split directly:
 * the live one sits in `contracts/`, the archive three in `.peaks/docs/`.
 *   - `contracts/test-style-contract.md` IS in the corpus. It is a LIVE
 *     contract: shipped in `package.json#files`, read opt-in by downstream
 *     projects. A citation in it that outlived its referent is precisely the
 *     defect this guard exists to catch. It joins `CORPUS_ENTRIES` as a single
 *     FILE rather than a `CORPUS_DIRS` directory on purpose — a directory would
 *     silently opt in whatever is moved into it next, which is the failure mode
 *     being avoided, not a convenience being skipped. Its address is part of
 *     that decision: a document downstream projects are told to read belongs in
 *     a PUBLIC directory, not under `.peaks/`, whose meaning is "this tool's
 *     internal workspace". The entry named `.peaks/docs/test-style-contract.md`
 *     until slice F1 moved the file; the two addresses are never both live.
 *   - The other three — all that remain in `.peaks/docs/` — stay OUT, for the
 *     reason the memory files and `CHANGELOG.md` stay out: they describe
 *     historical state. This is not
 *     hypothetical. `diagnosis-2026-09-15-peaks-loop-state.md` carries a
 *     section (§3.10) whose entire content is three citations recorded as NOT
 *     resolving — `docs/superpowers/specs/2026-07-07-…`,
 *     `docs/superpowers/plans/2026-07-07-loop-engineering/index.md`,
 *     `docs/adr/0007-peaks-workflow-primitive.md` — the audit's evidence that
 *     the design documents the red-line files claim to inherit from do not
 *     exist. Those are citations of ABSENCE, and they are correct. A guard that
 *     read them as dangling references would report three findings against the
 *     one document that was right about them, which is exactly how a guard
 *     trains its reader to ignore it. The corpus is a whitelist of genre, not
 *     of convenience.
 */
export const CORPUS_ENTRIES = [
  'AGENTS.md',
  'CLAUDE.md',
  '.peaks/PROJECT.md',
  'README.md',
  'contracts/test-style-contract.md'
] as const;
export const CORPUS_DIRS = ['.peaks/standards', 'skills'] as const;

/**
 * First segments of a citation that names a file in the per-session workspace
 * rather than in the repository. The normative form of such a path is
 * `.peaks/_runtime/<sessionId>/rd/tech-doc.md`, which the two rules above
 * already exempt (the `<placeholder>` shape test, and the `.peaks/_runtime/`
 * prefix test); the skill documents routinely abbreviate it to the
 * workspace-relative suffix, `rd/tech-doc.md`. Exempting the abbreviation is
 * the same exemption, not a new one — and it cannot mask a repository path,
 * because a citation that resolves against the tree is cleared before this
 * rule is ever consulted for it (see `findDanglingCitations`).
 */
export const SESSION_WORKSPACE_DIRS = new Set([
  'prd',
  'rd',
  'qa',
  'sc',
  'txt',
  'audit',
  'ui',
  'session',
  'system'
]);

/** A backtick span must look like this to be treated as a path citation. */
export const PATH_SHAPED = /^[A-Za-z0-9_.@-]+(?:\/[A-Za-z0-9_.@-]+)+$/;
// `contracts` is in this list because `contracts/test-style-contract.md` is a
// repository path cited from source comments, and a citation to a deleted file is
// a finding wherever it is written. The shipped classifier
// (`src/services/comments/comment-citations.ts`) carries the same anchor set, and
// `tests/unit/comments/citation-parity.test.ts` pins that the two agree.
export const REPO_ANCHORS =
  /^(\.peaks|\.claude|\.github|src|tests|docs|scripts|skills|packages|bin|openspec|contracts)\//;

/**
 * `path.md:127` — a citation that names a LINE of the file rather than the file
 * itself. Scope gap #3, raised by the D1 audit (`rid-d1-station-inventory`) and
 * measured here rather than taken on report: `PATH_SHAPED`'s character class has
 * no `:`, so this shape was invisible to every reading the guard makes — and
 * `skills/peaks-final-review/SKILL.md:233` was citing, in exactly that shape, a
 * plan `e6e35842` retired. That is the guard's founding defect class (a citation
 * that outlived its referent) surviving inside the one shape the guard could not
 * read.
 *
 * `:` is NOT added to `PATH_SHAPED`, and the reason is measured, not assumed:
 * over corpus + `docs/` (183 files, 11 004 backtick spans), **864 spans carry a
 * `:`** — 613 in the corpus, 251 in `docs/` — and not one of them is a citation.
 * They are `key: value` records (`schemaVersion: 1`, `proseOnly: 0`), URL
 * schemes (`https:`, `file:`, `data:`, `javascript:`), Windows paths
 * (`C:/Users/…`), ports (`:9222`), and `path:symbol` / `path:14-17` references.
 *
 * The decisive number is not the size of that set but the SIGN of its output.
 * Putting `:` in the class does NOT report 864 findings: most such spans never
 * reach `exists` at all (no anchor, `@`, `<…>`, prose). It reports **11** — 4 in
 * the markdown corpus, 1 in the script corpus, 6 in `docs/` — and **all 11 name
 * a file that EXISTS**: `src/shared/path-safety.ts:14-17`,
 * `scripts/install-skills.mjs:detect1xProjectState` (since removed with the
 * 1.x → 2.0 upgrade path),
 * `src/services/final-review/final-review-service.ts:23-31`,
 * `src/services/ide/ide-detector.ts:detectInstalledIde`,
 * `src/services/skills/hooks-settings-service.ts:82-311`, and one more of that
 * shape. Measured by APPLYING the mutation, not by reasoning about it. So the
 * widened rule is not merely noisy — it is **directionally wrong**: it reports
 * live files as missing, which is the one failure this guard exists to prevent.
 * Hence the suffix is stripped before the path is JUDGED and the shape rule is
 * left exactly as it was; what must exist is the file the citation names.
 *
 * `:<digits>` and nothing else. Four boundaries are deliberate, and each is
 * pinned by a case in the behavior block below rather than left to chance:
 *   - `path.md:notanumber` stays invisible — a `:` followed by anything but
 *     digits is not a line number, and reading it as one is the door
 *     `key: value` walks through;
 *   - a port (`:9222`) strips to the empty string and fails `PATH_SHAPED`,
 *     which is why `localhost:9222` is prose and not a missing file;
 *   - a line RANGE (`path.ts:14-17`) stays invisible, because `14-17` is not
 *     `\d+`. The one instance in the corpus
 *     (`.peaks/standards/common/coding-style.md:39`) names `src/shared/path-safety.ts`,
 *     which DOES exist — a live citation behind the same blind spot, so the
 *     narrower reading costs nothing today. Widening to ranges is not free and
 *     is not done here.
 *   - `path:line:col` (`path.md:42:43`) stays invisible too, and unlike the
 *     three above this one is a genuine RESIDUAL rather than a chosen limit:
 *     `LINE_SUFFIX` does not cover a column, so stripping `:43` leaves
 *     `…md:42`, which still carries a `:` and fails `PATH_SHAPED` — the whole
 *     span goes unread. MEASURED: no citation of this shape exists in the
 *     corpus today, so nothing is lost by leaving it; it is written down here
 *     so the gap is DISCLOSED rather than found later. Closing it means
 *     teaching the rule a second suffix, which is a widening to measure before
 *     landing, not to assume.
 */
export const LINE_SUFFIX = /:\d+$/;
export const BACKTICK_SPAN = /`([^`\n]+)`/g;

/**
 * `.peaks/` state the CLI writes into a project, as opposed to files the
 * repository tracks. All of it is absent from a clean checkout by design, so a
 * document naming a file inside one is not claiming the tree holds it:
 *   - `_runtime/` — per-session artifacts, gitignored;
 *   - `cron/`     — the scheduler's `schedule.json` / `scheduler.pid`
 *                   (`src/cli/commands/cron-commands.ts`);
 *   - `cache/`    — the arbitration cache; `cross-pass-edge-merger.ts` defaults
 *                   `opts.cacheDir` to `.peaks/cache/arbitrator`.
 */
export const RUNTIME_STATE_PREFIXES = [
  '.peaks/_runtime/',
  '.peaks/cron/',
  '.peaks/cache/',
  // Both are gitignored at the repository root and written per run: `_dogfood/` by
  // the dogfood harness, `_sub_agents/` by `peaks sub-agent dispatch`.
  '.peaks/_dogfood/',
  '.peaks/_sub_agents/'
] as const;

/**
 * A file sitting flat in a project's `.peaks/` root is state the CLI writes there
 * at run time (`.peaks/fork-state.json`, `.peaks/polyrepo.json`,
 * `.peaks/role-registry.json`), not a file this checkout owes. What this
 * repository commits under `.peaks/` is directories plus four flat files, every one
 * present, so a citation of a tracked flat path resolves before this rule matters.
 * The shipped classifier carries the same rule
 * (`src/services/comments/comment-citations.ts`), pinned by
 * `tests/unit/comments/citation-parity.test.ts`.
 */
export const RUNTIME_STATE_ROOT_FILE = /^\.peaks\/[^/]+$/;

/**
 * A segment that is exactly an ellipsis names a path *family*
 * (`src/...`, `openspec/changes/...`), not a file: there is nothing on disk
 * for it to resolve to, so "it does not exist" is not a finding.
 */
export const ELLIPSIS_SEGMENT = /(?:^|\/)\.\.\.(?:$|\/)/;

/**
 * Stems that name a shape rather than a file. `src/services/foo.ts` in a table
 * of hard-blocked path *families* is illustrating `src/`; no repository owes
 * anyone a file called `x.ts`.
 */
export const SYNTHETIC_STEMS = new Set([
  'x',
  'y',
  'z',
  'foo',
  'bar',
  'baz',
  'qux',
  'example',
  'sample',
  'dummy',
  'placeholder'
]);

/**
 * Text that introduces a path as a shape to copy into the consumer's own
 * repository, e.g. "exactly one mapper file (e.g. `mappers/user.mapper.ts`)".
 * Such a path is not a claim that this tree contains it.
 */
export const ILLUSTRATION_CUE =
  /(?:e\.g\.|i\.e\.|for example|such as|reference shape|Example:)\s*\(?\s*$/i;

/**
 * A line that reasons about what a path *would* do, rather than reporting that a
 * file exists: `the pattern should match \`src/services/login/handler.ts\``,
 * `written there they resolved to \`X\` — matching nothing`. The named path is a
 * counterexample or a made-up operand, and requiring it on disk asks the reader to
 * fix a bug the text is describing.
 *
 * Read from the WHOLE line, not the text before the span, because the cue sits on
 * either side of it. COST, MEASURED BEFORE LANDING: over the 175 corpus `.md`
 * files, 11 lines carry this cue and none of them holds a path-shaped backtick
 * span; over `scripts/` (41 files), 18 lines carry it and again zero hold a span.
 * So the rule hides no citation that exists today — what it gives up is a future
 * citation written on a hypothetical line, which is the same trade the
 * `ILLUSTRATION_CUE` already makes and the classifier documents at
 * `src/services/comments/citation-rules.ts`.
 */
export const HYPOTHETICAL_CUE =
  /\b(?:should match|would (?:match|resolve|be|land|fail)|matching nothing|matched nothing|resolved to|do(?:es)? not match|never matched|hypothetical|counterexample|in that case)\b/i;

/**
 * Paths that are documented by design and legitimately absent from a checkout.
 * Each entry needs a reason; an allowlist without one is how a guard dies.
 */
export const OPTIONAL_RUNTIME_PATHS = new Set([
  // Legacy fallback location of the active-skill marker. The canonical lookup
  // is the session-scoped presence lease (`AGENTS.md` documents it), so this
  // flat fallback is absent in a clean clone by design.
  '.peaks/.active-skill.json',
  // Legacy fallback location of the session binding file — the same shape as
  // the entry above. `peaks session` reads the canonical
  // `.peaks/_runtime/session.json` and falls back to this dotfile;
  // `src/cli/commands/core/session-command.ts` calls it "the legacy back-compat
  // path". It is in neither `.gitignore` nor most working trees, so without
  // this entry the guard would require the tree to hold a file the runtime no
  // longer writes.
  '.peaks/.session.json'
]);
