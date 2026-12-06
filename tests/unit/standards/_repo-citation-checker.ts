// tests/unit/standards/_repo-citation-checker.ts
//
// The pure checker and corpus readers behind repo-citation-integrity.test.ts.
// Split out of that file (5.0.7); behaviour is unchanged.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import {
  BACKTICK_SPAN,
  CORPUS_DIRS,
  CORPUS_ENTRIES,
  ELLIPSIS_SEGMENT,
  HYPOTHETICAL_CUE,
  ILLUSTRATION_CUE,
  LINE_SUFFIX,
  OPTIONAL_RUNTIME_PATHS,
  PATH_SHAPED,
  REPO_ANCHORS,
  REPO_ROOT,
  RUNTIME_STATE_PREFIXES,
  RUNTIME_STATE_ROOT_FILE,
  SESSION_WORKSPACE_DIRS,
  SYNTHETIC_STEMS
} from './_repo-citation-rules.js';

/** Every markdown file in the corpus, absolute paths, repo-relative order. */
export function corpusFiles(repoRoot: string): string[] {
  const files: string[] = CORPUS_ENTRIES.map((rel) => join(repoRoot, rel)).filter((abs) =>
    existsSync(abs)
  );
  const walk = (relDir: string): void => {
    const absDir = join(repoRoot, relDir);
    if (!existsSync(absDir)) return;
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const rel = `${relDir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (entry.name.endsWith('.md')) files.push(join(repoRoot, rel));
    }
  };
  for (const dir of CORPUS_DIRS) walk(dir);
  return files;
}

/**
 * A bare `tests/**\[.test.ts]` path in prose or in a comment — a citation the
 * backtick rule cannot see.
 *
 * MEASURED, not assumed. Over the comment text of every file under `scripts/`,
 * this pattern names 3 paths and all 3 dangle (`sync-version.mjs:80`,
 * `clean-dist.mjs:14`, `peaks-ide-audit-log.mjs:10`), each of them a comment
 * asserting coverage by a test that is gone. Widening the same measurement to
 * EVERY bare path-shaped token in those comments (29 tokens) reported 5
 * findings, of which only those 3 are citations: the other two are
 * `src/index.ts` inside a sentence describing what a *consumed* package's
 * export map must contain, and `tests/fixtures/…md` inside an example command
 * line. A rule that reads shapes and examples as missing files is how a guard
 * trains its reader to ignore it, so the bare-token rule is drawn at test-file
 * citations — the exact class E2 reported — rather than at paths in general.
 *
 * The corpus-wide measurement behind that boundary, taken in A3 (rid
 * `rid-a3-citation-fenced`) over all 165 corpus files: widening the bare
 * reading to anchored non-test paths — `src/…`, `docs/…`, `scripts/…` —
 * reports 22 distinct tokens across 50 occurrences, and not one of them names a
 * file this tree owes. They are prose literals (`docs/chore`), synthetic stems
 * `SYNTHETIC_STEMS` already names (`src/x.ts`, `src/foo/bar.ts`), illustration
 * shapes (`src/mappers/user.mapper.ts` under an `e.g.`), truncated strings from
 * sample envelopes (`packages/peaks-loop-shared/dist/version.`), and — the two
 * that matter most — `tests/unit/skills/loop-hygiene-block.test.ts.` (22 of the
 * 50, one per SKILL.md carrying the loop-hygiene block) and
 * `src/services/audit/audit-goal-service.js`, which stand one period and one
 * `.js` spelling away from files the tree HAS. So the widened reading's output
 * is fifty findings, zero citations, and two false alarms on live files: that is
 * a guard teaching its reader to ignore it, so the boundary holds where A2 drew
 * it. A bare non-test path is not a gap to close.
 *
 * The comment corpus reaches this pattern through `commentText`, which
 * backticks each match so the single candidate rule then applies to it. The
 * markdown corpus has no such shim, so `findDanglingCitations` runs this
 * pattern directly as well — the same regex at a second call site, not a second
 * regex.
 */
const BARE_TEST_CITATION =
  /(?<!`)(tests\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.test\.ts)(?![\w./-])/g;

/**
 * A bare `*.test.ts` FILENAME carrying no directory — the second bare shape,
 * and the one AC-8 named (`skills-skill-md-naming.test.ts`, cited by
 * `skills/bee/peaks-qa/SKILL.md` until 4.0.51 rewrote it, the test having been
 * deleted in `457b9a87`).
 *
 * `BARE_TEST_CITATION` cannot reach this shape: its pattern begins `tests\/`, so
 * a filename with no prefix never matches it. That is the whole reason this
 * rule exists.
 *
 * DELIBERATELY NARROWER than the rule above, and narrower than "bare filenames"
 * — three conditions, each excluding a measured non-citation:
 *   - `.test.ts` — a bare `README.md` / `CHANGELOG.md` / `SKILL.md` is a name,
 *     not a citation, and these documents are full of them;
 *   - a `-` in the name — the shape the gap named, and it keeps
 *     `config.ts`-style prose out of the way;
 *   - whitespace or a line boundary at BOTH ends — an unquoted filename
 *     adjacent to punctuation (`v1-fallback.test.ts"`, `x.test.ts;`) is
 *     sample-record content, which is where the corpus's bare filenames live.
 * The `/`-free character class is what guarantees this rule and the one above
 * never overlap: this one cannot match inside a path.
 *
 * OVER THE REAL CORPUS this pattern matches exactly one token
 * (`4-dimensions.md:45`), and it is inside a backtick span, so it is skipped.
 * That is the measured basis for the corpus staying green — not a hope.
 *
 * A bare filename has no directory, so it names no origin a path could be
 * resolved from: like every other candidate it is handed to the caller's
 * `exists`, which resolves it at the repository root or beside the citing
 * document, and nowhere else.
 */
/**
 * The filename shape itself, written once. The scan below anchors it with the
 * boundaries that turn a filename into a citation; `isCandidate` re-checks the
 * name alone, because `PATH_SHAPED` — which every other candidate must satisfy
 * — requires a slash and a filename has none. Two hand-written copies of these
 * character classes would be two rules free to drift apart.
 */
const BARE_FILENAME_NAME = String.raw`[A-Za-z0-9_][A-Za-z0-9_.-]*-[A-Za-z0-9_.-]*\.test\.ts`;
const BARE_TEST_FILENAME = new RegExp(
  String.raw`(?:^|(?<=\s))(${BARE_FILENAME_NAME})(?=\s|$)`,
  'g'
);
const BARE_FILENAME_SHAPED = new RegExp(`^${BARE_FILENAME_NAME}$`);

/**
 * The bare shapes, in the order they are read over a line, each paired with
 * whether it names a directory. The flag is per-shape because it is the shape
 * that decides which test in `isCandidate` applies — never the caller's mood.
 */
const BARE_SCANS: ReadonlyArray<readonly [RegExp, boolean]> = [
  [BARE_TEST_CITATION, false],
  [BARE_TEST_FILENAME, true]
];

/**
 * The comment text of a source file, line for line.
 *
 * A code comment cites paths the same way a document does, and it rots the
 * same way when the cited file is deleted — E2 (rid
 * 2026-09-17-cli-output-and-stale-refs) is exactly that: `sync-version.mjs`
 * pointed at tests/unit/scripts/sync-version-invalidation.test.ts, deleted in
 * `f17aa377`, and the markdown-only corpus could not see it.
 *
 * Line count and line ORDER are preserved exactly, so a finding's line number
 * is the line the reader will open. Only comment content survives:
 *   - a line whose trimmed form starts `//`, `/*` or `*` is a comment line
 *     and is passed through whole;
 *   - otherwise the text from the first `//` is kept as a trailing comment;
 *   - every other line becomes empty.
 *
 * A surviving line then has its bare test-file citations backticked (see
 * `BARE_TEST_CITATION`), so the one candidate rule the checker already knows
 * applies to them too. This is why E2's instance is visible here: it was
 * written without backticks, and a backtick-only reading cannot fail on it.
 *
 * Truncation can only REMOVE text, so a span cut in half yields no candidate
 * rather than a wrong one — a false negative on a template literal, never a
 * false finding. A `//` inside a string literal (`'https://…'`) is the one
 * shape this misreads as comment start, and the guard's candidate rule
 * already excludes it: a URL carries `:` and `@`-prefixed refs are skipped.
 *
 * `src/**` is deliberately NOT in this corpus. The class certainly lives
 * there too, but the blast radius of teaching the guard to read ~1300 source
 * files is unmeasured, and this repository's rule is to measure a widening
 * before landing it rather than to turn the suite red on a guess.
 */
export function commentText(body: string): string {
  return body
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      const comment =
        trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')
          ? line
          : (() => {
              const at = line.indexOf('//');
              return at === -1 ? '' : line.slice(at);
            })();
      BARE_TEST_CITATION.lastIndex = 0;
      return comment.replace(BARE_TEST_CITATION, '`$1`');
    })
    .join('\n');
}

/** Every `.mjs` / `.ts` file under `scripts/`, repo-relative, sorted. */
export function scriptFiles(repoRoot: string): string[] {
  const absDir = join(repoRoot, 'scripts');
  if (!existsSync(absDir)) return [];
  const files: string[] = [];
  const walk = (relDir: string): void => {
    for (const entry of readdirSync(join(repoRoot, relDir), { withFileTypes: true })) {
      const rel = `${relDir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (entry.name.endsWith('.mjs') || entry.name.endsWith('.ts')) files.push(rel);
    }
  };
  walk('scripts');
  return files.sort();
}

/** What the candidate rule needs beyond the span itself. */
interface CitationContext {
  /** Repo-relative id of the citing document. */
  readonly id: string;
  /** True when a repo-relative path is a directory in the working tree. */
  readonly dirExists: (relDir: string) => boolean;
}

/**
 * The second resolution origin, made explicit: a span with no repo-root anchor
 * is read from the citing document's own directory and nowhere else — the
 * `references/x.md` a SKILL.md sibling writes. Every ancestor below the repo
 * root is tried, so a file inside `references/` can cite `references/v3.md`
 * meaning its skill's `references/v3.md`.
 *
 * The repo root is deliberately NOT an origin for a non-anchored span: writing
 * a repo-root path is exactly what the anchors are for, and a bare
 * `mappers/…`, `agent/…`, `hooks/hooks.json` or `raw/page-2.json` in these
 * documents names a file in the *consumer's* project or in a third-party
 * package. Those paths dangle from here by construction, and reporting them
 * was 13 of the 85 findings the first pass produced.
 */
function isDocumentRelative(span: string, ctx: CitationContext): boolean {
  const parent = span.slice(0, span.lastIndexOf('/'));
  const cut = ctx.id.lastIndexOf('/');
  if (cut === -1) return false; // a top-level document has no neighbourhood
  let dir = ctx.id.slice(0, cut);
  for (;;) {
    if (ctx.dirExists(`${dir}/${parent}`)) return true;
    const up = dir.lastIndexOf('/');
    if (up === -1) return false;
    dir = dir.slice(0, up);
  }
}

/**
 * `from` and `to` bound the citation in `line`, INCLUSIVE of its backticks where
 * it has them — the span's opening backtick to just past its closing one. A bare
 * match has no backticks, so its own bounds are passed instead. Two rules below
 * read the text outside that range, which is why the bounds are offsets rather
 * than a length: the caller must not have to know that a span carries two extra
 * characters.
 */
function isCandidate(
  span: string,
  line: string,
  from: number,
  to: number,
  ctx: CitationContext,
  /**
   * Set only by the bare-filename rule, whose own pattern has already
   * established the filename shape. A filename names no directory, so it
   * cannot satisfy `PATH_SHAPED`, which requires a slash. Every other rule here
   * applies to it unchanged, so this second shape opens no door the first one
   * did not.
   *
   * The document-relative walk is skipped for it too, and that skip is
   * DEFENSIVE rather than load-bearing: at the one call site that exists, the
   * shape test above already rejects any span carrying a slash, so the walk is
   * unreachable for a `namesNoDirectory` span today. What it guards against is
   * a future call site reaching the walk with a slashless span, where
   * `slice(0, lastIndexOf('/'))` finds no slash (`-1`) and silently drops the
   * span's last character. A hardening, not a repair — nothing is broken now.
   */
  namesNoDirectory = false
): boolean {
  // excludes `<sid>` placeholders, globs and bare non-paths
  if (!(namesNoDirectory ? BARE_FILENAME_SHAPED.test(span) : PATH_SHAPED.test(span))) return false;
  if (span.includes('@')) return false; // npm / GitHub-Action refs
  if (RUNTIME_STATE_PREFIXES.some((prefix) => span.startsWith(prefix))) return false;
  // Flat `.peaks/<file>` is runtime state in the CONSUMING project; see
  // `RUNTIME_STATE_ROOT_FILE`.
  if (RUNTIME_STATE_ROOT_FILE.test(span)) return false;
  if (OPTIONAL_RUNTIME_PATHS.has(span)) return false;
  if (ELLIPSIS_SEGMENT.test(span)) return false;
  // `./feishu-doc-snapshot.md` is where the *consuming* project must not drop a
  // Feishu export (peaks-prd says so in the same breath, "project root"). A
  // repo path in this corpus is written from the repo root, never `./`-prefixed.
  if (span.startsWith('./')) return false;
  // Inside a `<…>` fill-in the span is template text: the scan checklists ask
  // the reader to *replace* it, so it is not a claim about this tree.
  const before = line.slice(0, from);
  const after = line.slice(to);
  if (before.lastIndexOf('<') > before.lastIndexOf('>') && after.includes('>')) return false;
  if (ILLUSTRATION_CUE.test(before)) return false;
  // A line that reasons about what a path WOULD do is not claiming one is on disk.
  // Read from the whole line, not `before`, because the cue can sit on either side
  // of the span (`… should match \`x/y\`` puts it after the first operand).
  if (HYPOTHETICAL_CUE.test(line)) return false;
  const basename = span.slice(span.lastIndexOf('/') + 1);
  const dot = basename.indexOf('.');
  if (SYNTHETIC_STEMS.has(dot === -1 ? basename : basename.slice(0, dot))) return false;
  if (REPO_ANCHORS.test(span)) return true; // an anchored citation claims this repo
  // A filename has no `parent` to walk with, and its shape is the whole claim:
  // whether the tree holds it is the caller's `exists` to answer. This also
  // keeps the walk above off a slashless span, where it would cut the last
  // character — unreachable while the shape test above rejects a slash, but the
  // guard should not depend on that test staying where it is.
  if (namesNoDirectory) return true;
  return isDocumentRelative(span, ctx);
}

/**
 * Pure checker: every path-shaped backtick span in `texts` must satisfy
 * `exists`. Returns `"<text-id>:<line> cites <path>"` for each dangling one.
 * `exists` is handed the citing text's id as well, so a caller can resolve a
 * citation from the citing document's own directory.
 */
export function findDanglingCitations(
  texts: ReadonlyArray<{ id: string; body: string }>,
  exists: (relPath: string, fromId: string) => boolean,
  /**
   * True when a repo-relative path is a directory that exists. Only the
   * document-relative branch of `isCandidate` consults it, so the pure
   * behavior controls — whose spans are all repo-anchored — may omit it.
   */
  dirExists: (relDir: string) => boolean = () => false
): string[] {
  const findings: string[] = [];
  for (const { id, body } of texts) {
    const ctx: CitationContext = { id, dirExists };
    body.split(/\r?\n/).forEach((line, index) => {
      /** Paths already reported on this line, so a second reading cannot repeat one. */
      const reported = new Set<string>();

      /**
       * The one disposition every reading shares: the candidate rule, then
       * resolution. `from`/`to` are the citation's bounds in `line`, backticks
       * included where it has them.
       */
      const judge = (span: string, from: number, to: number, namesNoDirectory = false): void => {
        const cited = span.trim();
        // A line-numbered citation (`path.md:127`) claims a file AND a line in
        // it. The file is the part this tree can answer for, so the suffix is
        // stripped before the shape test and the existence check alike; for
        // every other span `replace` is a no-op and nothing below moves (see
        // `LINE_SUFFIX` for why `:` is not in `PATH_SHAPED` instead).
        const candidate = cited.replace(LINE_SUFFIX, '');
        if (!isCandidate(candidate, line, from, to, ctx, namesNoDirectory)) return;
        if (exists(candidate, id)) return; // a resolvable citation is never exempted
        if (SESSION_WORKSPACE_DIRS.has(candidate.split('/')[0] ?? '')) return;
        if (reported.has(candidate)) return;
        reported.add(candidate);
        // Reported as WRITTEN — save for surrounding whitespace, which the
        // `trim` above already drops — rather than as stripped: the reader has
        // to find the exact line of prose, and the file alone would not do
        // that. Dedup keys on the file, so one dangling file cited twice on a
        // line — with and without a line number — is still one thing to fix.
        findings.push(`${id}:${index + 1} cites \`${cited}\``);
      };

      /** Every backtick span on the line, as `[from, to)` offsets. */
      const spans: Array<readonly [number, number]> = [];
      BACKTICK_SPAN.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = BACKTICK_SPAN.exec(line)) !== null) {
        const to = match.index + match[0].length;
        spans.push([match.index, to]);
        judge(match[1] ?? '', match.index, to);
      }

      // The bare shapes, which the scan above cannot see. A match inside a span
      // is skipped: the span was just judged, and a path that is a fragment of a
      // longer inline-code literal is part of that literal, not a citation of
      // its own. Outside the spans, a bare citation is judged exactly as a
      // backticked one is — same candidate rule, same resolution, same dedup.
      for (const [scan, namesNoDirectory] of BARE_SCANS) {
        scan.lastIndex = 0;
        let bare: RegExpExecArray | null;
        while ((bare = scan.exec(line)) !== null) {
          const hit = bare; // a const, so the closure below keeps the narrowing
          const to = hit.index + hit[0].length;
          if (spans.some(([from, spanTo]) => hit.index >= from && to <= spanTo)) continue;
          judge(hit[1] ?? '', hit.index, to, namesNoDirectory);
        }
      }
    });
  }
  return findings;
}

/**
 * Is `absPath` a directory? Used only as the document-relative origin probe
 * (`isDocumentRelative`), where a path that cannot be stat'ed is simply not an
 * origin — the same answer as an absent one.
 */
export function isDirectory(absPath: string): boolean {
  try {
    return statSync(absPath).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The root `.gitignore` is the arbiter of "git is told never to track this".
 * Resolved by reading the file rather than spawning `git`, so the check stays
 * synchronous with the rest of the corpus walk.
 */
export function isGitIgnored(relPath: string): boolean {
  const gitignorePath = join(REPO_ROOT, '.gitignore');
  if (!existsSync(gitignorePath)) return false;
  const patterns = readFileSync(gitignorePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
  return patterns.some((pattern) => {
    const normalized = pattern.replace(/^\/+/, '');
    if (normalized.endsWith('/')) return relPath.startsWith(normalized);
    return relPath === normalized || relPath.startsWith(`${normalized}/`);
  });
}
