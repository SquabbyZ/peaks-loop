/**
 * The pure `--request-id` selection contract for `peaks sub-agent finalize`, plus
 * the option shape the command registers. Extracted from `share-commands.ts` so
 * that file stays under the line cap; these are the pieces the finalize tests
 * import directly, and none of them touches the filesystem.
 */

/**
 * A `dispatch-*.json` candidate for `finalize --request-id`, as read off disk.
 * The record's own `createdAt` is carried as the recency key — NOT the file's
 * mtime, which any heartbeat or finalize rewrites, so a `done` record can look
 * newer than the `queued` one that superseded it. Keeping the key on the
 * candidate makes the selection rule a pure function of the records and
 * testable without a filesystem.
 */
export interface FinalizeCandidate {
  readonly recordPath: string;
  readonly requestId: string;
  readonly status: string;
  readonly createdAt: string;
}

/**
 * What `--request-id` actually did, reported in the envelope. N3: the branch
 * used to resolve silently and could not say WHY a record was or was not the
 * one finalized.
 */
export interface FinalizeSelection {
  readonly requestId: string;
  readonly rule: string;
  readonly matched: number;
  readonly chosen: string | null;
  readonly rejected: readonly {
    readonly recordPath: string;
    readonly status: string;
    readonly reason: string;
  }[];
}

/** The one selection rule `--request-id` and `--batch` now share. */
export const FINALIZE_SELECTION_RULE =
  'prefer status=queued; among those, newest by record createdAt (then filename); ' +
  'no queued match means nothing is finalized';

/** The options `peaks sub-agent finalize` accepts. */
export interface FinalizeOptions {
  batch?: string;
  requestId?: string;
  outcome?: string;
  error?: string;
  allStale?: boolean;
  /**
   * Explicit sweep of records that look dead: a `running`/`finalizing` record
   * whose liveness verdict is `quiet`, or a `queued` record past its startup
   * budget (`never-started`). It is never run automatically from a read path.
   */
  allQuiet?: boolean;
  project?: string;
  sessionId?: string;
  json?: boolean;
  promptTokens?: string;
  completionTokens?: string;
}

/** Observed token counts accepted by `finalize --prompt-tokens/--completion-tokens`. */
export interface FinalizeTokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
}

function parseTokenCount(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Resolve the optional token-usage pair: both flags absent → ok/null, either
 * flag missing or any non-negative-integer value → refusal.
 */
export function parseFinalizeTokenUsage(
  options: FinalizeOptions
):
  | { readonly ok: true; readonly tokenUsage: FinalizeTokenUsage | null }
  | { readonly ok: false; readonly message: string } {
  const hasPrompt = options.promptTokens !== undefined;
  const hasCompletion = options.completionTokens !== undefined;
  if (!hasPrompt && !hasCompletion) return { ok: true, tokenUsage: null };
  if (hasPrompt !== hasCompletion) {
    return {
      ok: false,
      message: '--prompt-tokens and --completion-tokens must be passed together.'
    };
  }
  const promptTokens = parseTokenCount(options.promptTokens as string);
  const completionTokens = parseTokenCount(options.completionTokens as string);
  if (promptTokens === null || completionTokens === null) {
    return {
      ok: false,
      message: '--prompt-tokens and --completion-tokens must be non-negative integers.'
    };
  }
  return { ok: true, tokenUsage: { promptTokens, completionTokens } };
}

/**
 * N3 — pick the record `finalize --request-id` should act on.
 *
 * The branch this replaces `break`ed on the FIRST file whose record carried
 * the requestId and never looked at `status`. With a re-dispatched request
 * always resolved to the OLDEST one — the already-`done` RD record — so
 * finalizing reported success while the newer `queued` QA record stayed
 * queued forever. `--batch` never had that bug: it filters on `queued`.
 *
 * Both branches are now the same rule. Return `null` when nothing is queued:
 * a record that already left `queued` is precisely the one that must NOT be
 * re-finalized, so the caller reports the survivors instead of touching one.
 */
export function selectFinalizeTarget(
  candidates: readonly FinalizeCandidate[]
): FinalizeCandidate | null {
  const queued = candidates.filter((candidate) => candidate.status === 'queued');
  const [newest] = [...queued].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.recordPath.localeCompare(a.recordPath)
  );
  if (newest === undefined) return null;
  return newest;
}

/** Why a candidate was not the chosen one — reported, never guessed at. */
export function describeFinalizeRejection(
  candidate: FinalizeCandidate,
  chosen: FinalizeCandidate | null
): string {
  if (candidate.status !== 'queued' || chosen === null) {
    return 'status is ' + candidate.status;
  }
  return 'superseded by the newer queued record ' + chosen.recordPath;
}
