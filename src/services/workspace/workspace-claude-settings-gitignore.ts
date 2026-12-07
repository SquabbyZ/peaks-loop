/**
 * Workspace Service -- `.peaks/.gitignore` snippet convergence.
 *
 * The managed snippet and the two functions that keep it in sync moved here
 * verbatim from `workspace-claude-settings-materializer.ts` when that file
 * crossed the raw-line cap. The materializer still calls
 * `upsertPeaksGitignoreSnippet`, and re-exports the two delimiter constants so
 * every existing specifier keeps resolving.
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The peaks-managed snippet appended to the consumer project's
 * `.peaks/.gitignore` so the local-only settings file never lands
 * in a commit. Marked with a managed-by header so we can detect (and
 * not double-append) on subsequent inits.
 */
// Exported (S6, 2026-09-15) so the convergence tests can build a block with
// the REAL delimiters. A test that retypes them gets a prefix and silently
// exercises the append path instead of the converge path — which is exactly
// what happened on the first run of
// `tests/unit/services/workspace/gitignore-snippet-convergence.test.ts`.
export const PEAKS_GITIGNORE_HEADER =
  '# >>> peaks-loop managed snippet (slice 2.0.1-bug3) — do not edit by hand';
export const PEAKS_GITIGNORE_FOOTER = '# <<< peaks-loop managed snippet';

const PEAKS_GITIGNORE_SNIPPET = [
  PEAKS_GITIGNORE_HEADER,
  '# Consumer-project .claude/settings.local.json: written by `peaks workspace init`',
  '# to bypass Claude Code [Fact-Forcing Gate] for .peaks/** writes. Local-only.',
  '.claude/settings.local.json',
  '# Offline template copy (.peaks/.claude-settings-template.json): written by',
  '# `peaks workspace init` as a manual-recovery anchor. The source-of-truth is',
  "# peaks-loop's own `buildClaudeSettingsLocalJson()` — NOT this committed copy.",
  "# Gitignored so the init flow's drift-driven refresh does not show up as",
  '# "modified" in `git status` on every release bump. Recovery path: re-run',
  '# `peaks workspace init` to regenerate; or copy from peaks-loop source.',
  '# Both patterns below are PROJECT-ROOT-relative, so this snippet must land',
  '# in the root .gitignore — see `upsertPeaksGitignoreSnippet`.',
  '.peaks/.claude-settings-template.json',
  '# Codegraph rollback copy (A3, 2026-09-17). Every `peaks codegraph init` /',
  '# `repair-exclude` / `repair-index` / pre-dispatch preflight / post-slice',
  '# auto-refresh copies `.codegraph/config.json` here before rewriting it, so',
  '# this file is LOCAL CHURN: a committed one is silently replaced by the next',
  "# repair. Upstream's own `.codegraph/.gitignore` does not cover it (it names",
  '# *.db / *.db-wal / *.db-shm, cache/, *.log and .dirty only) and `.codegraph/`',
  '# is NOT ignored wholesale downstream, so without this line a consumer project',
  '# commits a file peaks-loop rewrites under it.',
  '#',
  '# ONLY the backup, never `config.json` itself: upstream deliberately keeps',
  "# that config committable (it is a project's include/exclude policy, and",
  '# committing it is how a team shares it), so ignoring it would hide a file',
  '# people mean to commit. A rollback copy is the opposite kind of file.',
  '.codegraph/config.json.bak',
  PEAKS_GITIGNORE_FOOTER,
  ''
].join('\n');

/**
 * The snippet's former home. Projects initialized before the move carry a
 * managed block there that now matches nothing and is maintained by nobody —
 * yet still announces itself as "do not edit by hand", which is worse than
 * absent: a reader takes it for live configuration.
 */
const LEGACY_PEAKS_GITIGNORE_PATH = ['.peaks', '.gitignore'] as const;

/**
 * Strip the managed block from its legacy home, preserving every line the
 * user wrote. Idempotent; a no-op on projects that never had one.
 *
 * The file is deleted only when nothing remains. An empty `.peaks/.gitignore`
 * left behind reads as "peaks put something here and stopped", which invites
 * the next reader to guess.
 *
 * A malformed block (header without footer) is left untouched rather than
 * guessed at — deleting a user's file to tidy our own mess is not a trade
 * worth making.
 */
async function stripLegacyPeaksGitignoreSnippet(projectRoot: string): Promise<void> {
  const legacyPath = join(projectRoot, ...LEGACY_PEAKS_GITIGNORE_PATH);
  if (!existsSync(legacyPath)) return;

  let existing: string;
  try {
    existing = await readFile(legacyPath, 'utf8');
  } catch {
    return;
  }

  const start = existing.indexOf(PEAKS_GITIGNORE_HEADER);
  if (start === -1) return;
  const footerAt = existing.indexOf(PEAKS_GITIGNORE_FOOTER, start);
  if (footerAt === -1) return;

  const remainder = (
    existing.slice(0, start) + existing.slice(footerAt + PEAKS_GITIGNORE_FOOTER.length)
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (remainder.length === 0) {
    await rm(legacyPath, { force: true });
    return;
  }
  await writeFile(legacyPath, `${remainder}\n`, 'utf8');
}

/**
 * Append or converge the peaks-managed snippet in the consumer project's ROOT
 * `.gitignore`. Preserves any user-managed entries outside the block.
 * Idempotent: re-running on a project that already has the snippet is a no-op.
 *
 * Root, not `.peaks/.gitignore`. A gitignore pattern containing a slash is
 * anchored to the directory of the .gitignore that holds it, and both
 * patterns here are project-root-relative. Written into `.peaks/.gitignore`
 * they resolved to `.peaks/.claude/settings.local.json` and
 * `.peaks/.peaks/.claude-settings-template.json` — matching nothing, in
 * every project. The root-level `settings.local.json` entry could not be
 * expressed from inside `.peaks/` at all, since gitignore has no `..`.
 */
export async function upsertPeaksGitignoreSnippet(projectRoot: string): Promise<void> {
  // Migration first: the snippet used to live in `.peaks/.gitignore`, where
  // its patterns silently matched nothing. Strip that copy before writing the
  // one that works.
  await stripLegacyPeaksGitignoreSnippet(projectRoot);

  const gitignorePath = join(projectRoot, '.gitignore');
  await mkdir(join(projectRoot, '.peaks'), { recursive: true });

  let existing = '';
  if (existsSync(gitignorePath)) {
    try {
      const { readFile } = await import('node:fs/promises');
      existing = await readFile(gitignorePath, 'utf8');
    } catch {
      existing = '';
    }
  }

  // D2 fix (2026-09-15): the block is now converged, not merely appended.
  //
  // Before this, a project that already had the header returned here forever:
  // the snippet was written once by whichever release first initialized the
  // project and NEVER updated, so a pattern added to the snippet by a later
  // release (`slice 2.0.1-bug3` moved the block from `.peaks/.gitignore` to
  // the root for exactly this class of reason) reached only projects that had
  // not been initialized yet — i.e. new users got the fix and existing users
  // did not, which is backwards.
  //
  // Scope of the rewrite is the managed block, and only the block. Every line
  // outside `HEADER..FOOTER` is spliced through byte-for-byte, which is the
  // "never overwrite the user's edits" semantic this function always had. The
  // header itself says "do not edit by hand"; a user who did is the case
  // `stripLegacyPeaksGitignoreSnippet` already refuses to guess at, and this
  // does the same — a header with no footer is left alone rather than opened
  // up and repaired at the risk of eating the rest of the file.
  const start = existing.indexOf(PEAKS_GITIGNORE_HEADER);
  if (start !== -1) {
    const footerAt = existing.indexOf(
      PEAKS_GITIGNORE_FOOTER,
      start + PEAKS_GITIGNORE_HEADER.length
    );
    if (footerAt === -1) return;
    const end = footerAt + PEAKS_GITIGNORE_FOOTER.length;
    const currentBlock = existing.slice(start, end);
    const nextBlock = PEAKS_GITIGNORE_SNIPPET.trimEnd();
    if (currentBlock === nextBlock) return;
    await writeFile(
      gitignorePath,
      existing.slice(0, start) + nextBlock + existing.slice(end),
      'utf8'
    );
    return;
  }

  const separator = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
  const next = existing + separator + (existing.length > 0 ? '\n' : '') + PEAKS_GITIGNORE_SNIPPET;
  await writeFile(gitignorePath, next, 'utf8');
}
