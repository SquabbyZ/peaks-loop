// ---------------------------------------------------------------------------
// Safety gate + write helpers for the project memory store.
//
//   - `assertSafeMemory` — full safety gate applied during extraction.
//     Combines the metadata key scan + the content pattern scan + the title
//     scan. Each failure names the check that fired, and the title one names
//     the term it matched.
//   - `assertSafeMemoryFileContent` — lighter version for backup: just
//     the content pattern scan, since the file already lives in
//     `.peaks/memory/` and was authored through the normal pipeline.
//   - `writeNewFile` — `O_EXCL` create-and-write via `openSync`. Atomic
//     with respect to other writers (no overwrite), used both for fresh
//     memory writes and (with the O_TRUNC variant inside `ranking.ts`)
//     for index.json regeneration.
//
// The two scans live beside this module: `sensitive-content-scan.ts` answers
// "is this a credential VALUE?" and `sensitive-title-scan.ts` answers "is this
// title a credential NAME?". Both are re-exported here so every existing
// importer keeps working.
// ---------------------------------------------------------------------------

import { closeSync, constants, openSync, writeFileSync } from 'node:fs';

import { containsSensitiveConfigValue } from '../../../config/config-service.js';
import type { ExtractedProjectMemory } from '../types.js';
import { findSensitiveMemoryContentRule } from './sensitive-content-scan.js';
import { findSensitiveMemoryTitleTerm } from './sensitive-title-scan.js';

export {
  findSensitiveMemoryContentRule,
  hasSensitiveMemoryContent
} from './sensitive-content-scan.js';
export { findSensitiveMemoryTitleTerm } from './sensitive-title-scan.js';

/**
 * The names of the three checks `assertSafeMemory` can fail on, written once.
 *
 * The name of the check that fired rides the refusal message, so the reader is
 * told WHICH rule stopped the write instead of only that something was
 * refused. Callers route their remedy on these same constants (see
 * `memoryExtractNextActions` in `src/cli/commands/core/memory-command.ts`) —
 * two strings kept equal by hand is how a message and its advice drift apart.
 */
export const SENSITIVE_MEMORY_CHECKS = {
  metadataKey: 'metadata key scan',
  content: 'content scan',
  title: 'title scan'
} as const;

/** The stable prefix of every refusal this module raises on the extract path. */
const SENSITIVE_MEMORY_REFUSAL = 'Refusing to store sensitive memory content';

/**
 * The refusal `assertSafeMemory` raises: the check that fired and the term it
 * matched travel as DATA, not only as prose.
 *
 * WHY A TYPE RATHER THAN A MESSAGE. The envelope redactor behind every
 * `fail()` (`packages/peaks-loop-shared/src/result.ts`) strips the words
 * secret / token / password / api-key out of every failure MESSAGE — a blanket
 * rule, applied to messages this module does not own. So a message that names
 * the matched term reaches the CLI reading `… the credential term
 * "[redacted]" …`: the term is named, and then removed, on the way out.
 *
 * The term is a word from the title-scan vocabulary — a fixed vocabulary, never
 * a value — so there is nothing about it to redact, and it rides a field
 * instead: `fail()` redacts `message` only. The CLI routes its remedy on
 * `check` for the same reason — a substring test against a message whose words
 * can be rewritten is not a routing rule, it is a guess.
 *
 * NOTHING HERE WEAKENS THE REDACTOR. Both scans put a NAME in this field, never
 * a match: the title term comes from the prose-term list and the content value
 * from the closed id list in the content-scan rules, so no credential can reach
 * an envelope through it. The redactor's guarantee over `message` is intact
 * and is pinned by the cases in
 * `tests/unit/services/memory/memory-title-sensitive-scan.test.ts`.
 */
export class UnsafeMemoryError extends Error {
  /** One of `SENSITIVE_MEMORY_CHECKS` — which rule refused the write. */
  readonly check: string;
  /**
   * WHAT matched, as a name rather than a value: the credential term for the
   * title scan, the rule id for the content scan, `null` only for the metadata
   * key scan (whose predicate answers by a config-key vocabulary the memory
   * metadata never contains — see the note on `assertSafeMemory`).
   *
   * It is never the match itself: for most content patterns the match IS the
   * credential (`ghp_…`, the PEM header, the JWT), which is why their messages
   * describe the pattern family and never echo the text.
   */
  readonly matchedTerm: string | null;

  constructor(check: string, detail: string, matchedTerm: string | null = null) {
    super(`${SENSITIVE_MEMORY_REFUSAL}: ${check} ${detail}.`);
    this.name = 'UnsafeMemoryError';
    this.check = check;
    this.matchedTerm = matchedTerm;
  }
}

export function assertSafeMemory(memory: ExtractedProjectMemory): void {
  const content = `${memory.title}\n${memory.kind}\n${memory.body}`;
  const metadata = { title: memory.title, kind: memory.kind, body: memory.body };
  if (containsSensitiveConfigValue(metadata)) {
    throw new UnsafeMemoryError(
      SENSITIVE_MEMORY_CHECKS.metadataKey,
      'matched a credential key in the memory metadata'
    );
  }
  const contentRule = findSensitiveMemoryContentRule(content);
  if (contentRule !== null) {
    // The matched TEXT is deliberately NOT echoed, in the message or in the
    // error's fields: for most of these patterns the match IS the credential, so
    // copying it would write the value this scan exists to keep out.
    //
    // The RULE ID is echoed, and it is echoed in `matchedTerm` rather than only
    // in prose. This used to be the one refusal that could not say what fired:
    // the predicate returned a boolean, so the caller had no match to report and
    // `matchedTerm` was `null` by construction while the title scan named its
    // term. A reader then had to guess across documents which of ten shapes had
    // refused them. An id from a closed vocabulary leaks nothing and answers the
    // question, so the two paths are diagnosable the same way.
    //
    // The DETAIL is worded around the envelope redactor's vocabulary on
    // purpose. Its catch-all (`/\b(?:secret|token|password|api[-_ ]?key)\b/gi`)
    // rewrites those four words wherever they appear as whole words in a failure
    // message, so naming the pattern families in their own words arrives on the
    // CLI as "an [redacted] / [redacted] / [redacted] assignment" — a remedy
    // sentence redacted into uselessness by the very policy it agrees with. The
    // rule ids above are spelled to survive that pass.
    throw new UnsafeMemoryError(
      SENSITIVE_MEMORY_CHECKS.content,
      `matched the credential pattern "${contentRule}" in the memory content`,
      contentRule
    );
  }
  const titleTerm = findSensitiveMemoryTitleTerm(memory.title);
  if (titleTerm !== null) {
    throw new UnsafeMemoryError(
      SENSITIVE_MEMORY_CHECKS.title,
      `matched the credential term "${titleTerm}" in memory.title`,
      titleTerm
    );
  }
}

export function assertSafeMemoryFileContent(content: string): void {
  const rule = findSensitiveMemoryContentRule(content);
  if (rule !== null) {
    // The id travels here too. This path has no `UnsafeMemoryError` (it is not
    // the extract gate, and its callers do not route on `check`), but a backup
    // refusal that cannot say which shape fired is the same dead end as the one
    // the extract path used to be.
    throw new Error(`Refusing to back up sensitive memory content (rule: ${rule})`);
  }
}

/** Create-and-write mode: owner read/write only. */
const PRIVATE_FILE_MODE = 0o600;

export function writeNewFile(path: string, content: string): void {
  const fd = openSync(
    path,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
    PRIVATE_FILE_MODE
  );
  try {
    writeFileSync(fd, content, 'utf8');
  } finally {
    closeSync(fd);
  }
}
