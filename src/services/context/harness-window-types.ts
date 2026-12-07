/**
 * Harness auto-compact window — types.
 *
 * The reader/writer pair in `harness-window-config.ts` shares these shapes. They
 * are extracted here so the config module stays under the raw-line cap; every
 * declaration is re-exported from the config module so importers are unchanged.
 */

/** Where the harness key lives + which key it is. Both caller-supplied. */
export interface HarnessWindowLocation {
  /** Absolute path of the machine-local settings file. */
  readonly settingsPath: string;
  /** Env var / settings key the harness reads its auto-compact window from. */
  readonly envVar: string;
  /**
   * The project root `settingsPath` was derived from, when the caller knows it.
   *
   * Why the writer wants it: `--project .` with the shell sitting in the user's
   * home directory resolves the "project root" to `$HOME` itself, which puts
   * this file at `$HOME/.claude/settings.local.json` — the user's PERSONAL
   * harness settings, shared by every project they own and outside any repo
   * peaks-loop has business editing. A new terminal starts in `$HOME`, so that
   * combination is the ordinary one, not an exotic one. The writer refuses it
   * (reason `unsafe-project-root`) and says so instead of writing.
   *
   * Optional: callers that legitimately operate on a temp directory or on a
   * path they built themselves simply omit it, and no check is made. The
   * comparison lives in `isUserHomeProjectRoot` (`config-safety.ts`) and is
   * never string equality — a `--project` argument may arrive as `C:/Users/x`
   * where `homedir()` yields `C:\Users\x`.
   */
  readonly projectRoot?: string;
}

/** Which artifact a value was read from. */
export type HarnessWindowValueSource = 'process-env' | 'settings-file';

export interface HarnessWindowReadResult {
  /** Parsed window in tokens, or null when absent / not a positive integer. */
  readonly tokens: number | null;
  /** Where the value came from; null when neither side carries it. */
  readonly source: HarnessWindowValueSource | null;
  /**
   * The SETTINGS FILE's window, parsed — the value the harness will carry
   * tomorrow, independent of the frozen process env. `null` when the file is
   * silent or its value is unparseable.
   *
   * This is the T1 number, and it is deliberately separate from `tokens`:
   * `tokens` answers "what is in force in the running session?" (env-first,
   * for the status read), while `fileTokens` answers "what is configured for
   * the harness?" — the one artifact peaks-loop can keep consistent with its
   * own ratio. See `resolveHarnessRatioWindow` in `auto-compact-reader.ts`.
   */
  readonly fileTokens: number | null;
  /**
   * A BOUNDED note about the source's value, present only when that source
   * carried the key — never the raw string (MED-2).
   *
   * Needed because "the file says 150000" and "the file says something
   * unparseable" must both be distinguishable from "the file is silent": the
   * first two are values peaks-loop must not overwrite, the third is an empty
   * slot it may fill. `tokens` cannot express that (a typo parses to null,
   * exactly like an absent key), so the note's PRESENCE is the missing bit.
   */
  readonly rawNote?: string;
  /** The SAME bounded note for the settings file's value. */
  readonly fileRawNote?: string;
  /** True when `settings.local.json` opts out of peaks-loop managing it. */
  readonly optedOut: boolean;
  /**
   * True when peaks-loop is the current writer of this key — the file's window
   * value still matches the `HARNESS_WINDOW_WRITTEN_KEY` marker peaks-loop
   * wrote with it. False when the key is unset, or when its value differs from
   * the marker, i.e. a human has taken the key over.
   *
   * Deliberately decided from the FILE's value, not from whichever copy
   * (`process-env` / `settings-file`) supplied `tokens` this time. A running
   * session freezes its env at start-up, so after peaks-loop raises the file
   * the env still hands back the superseded number; judging by that copy would
   * report "a human set this" about peaks-loop's own value and switch the late
   * 1M rescue off on the next probe.
   *
   * The caller uses this to decide whether the late 1M rescue may overrule the
   * harness layer: peaks-loop's own output may be corrected, a human's pin may
   * not. See `resolveContextWindowTokens`.
   */
  readonly peakWritten: boolean;
}

export type HarnessWindowSyncAction = 'written' | 'unchanged' | 'skipped';

export interface HarnessWindowSyncResult {
  readonly settingsPath: string;
  /** The key written / read (the adapter-declared `autoCompactWindowEnvVar`). */
  readonly key: string;
  readonly action: HarnessWindowSyncAction;
  /**
   * Why the sync did nothing. Present only when `action === 'skipped'`:
   *   - `no-window-resolved`  — the caller had no token window to write
   *                             (percent-only probe sources carry none)
   *   - `opted-out`           — the user ran the rollback
   *   - `unreadable-settings` — the file exists but is not a JSON object we
   *                             can safely edit
   *   - `not-peaks-owned`     — the file already carries a value that
   *                             peaks-loop did not write (a human's pin, or
   *                             another tool's). peaks-loop never rewrites it
   *                             and never re-arms its provenance marker for
   *                             it; the value wins over peaks-loop's own
   *                             resolution instead. This is the B1 guard —
   *                             without it a stale process env (or any
   *                             re-resolution) silently reverts a human's
   *                             hand-edited window and re-claims ownership.
   *   - `file-configures-window` — a PROBE-driven call (`onlyFillEmptySlot`)
   *                             found the file already carrying a value it may
   *                             not replace. The file is the project's
   *                             configuration; a probe is an observation and
   *                             may only FILL an empty slot. Nothing was
   *                             written; `requestedTokens` vs `previousTokens`
   *                             names the disagreement the caller must report.
   *   - `symlinked-settings`  — the file, or the `.claude` directory holding it,
   *                             is a symlink or junction, so a write would
   *                             follow it into whatever it points at.
   *   - `unsafe-project-root` — the resolved project root IS the user's home
   *                             directory, so this write would land in their
   *                             personal `~/.claude/settings.local.json`
   *                             (`--project .` from a fresh terminal). The H1
   *                             guard; `--reset` is deliberately still allowed
   *                             there, because removing a key an earlier
   *                             release put in `$HOME` is the user's explicit
   *                             recovery path.
   */
  readonly reason?: string;
  /** The value in force after the call. */
  readonly tokens: number | null;
  /**
   * The value the SETTINGS FILE held before the call (null when absent — or
   * when the file is unreadable). Deliberately the file's value, not the
   * process env's: the file is what the next session reads, so it is what the
   * caller must quote back to the user ("was 200000") and what decides whether
   * a write is needed at all.
   */
  readonly previousTokens: number | null;
  /**
   * The window the caller ASKED to materialize — the denominator it computed
   * that probe's ratio against (`probe.capacityTokens`). `null` when the
   * caller carried no token window at all.
   *
   * Why it is reported rather than left at the call site: the interesting
   * outcome is a DISAGREEMENT, and a disagreement takes two numbers. A result
   * that carried only "what is in force" left every consumer unable to name
   * what it disagrees WITH — the notice for a refused write could say that
   * nothing was written and never which two numbers were apart. See
   * `describeHarnessWindowSync`.
   */
  readonly requestedTokens: number | null;
  /**
   * A BOUNDED description of the file's value before the call (MED-2), present
   * only when the file carried the key — never the raw string, not a prefix.
   *
   * The one case `previousTokens` cannot express: a hand-typed `500k` parses to
   * `null`, exactly like an absent key, yet the two need opposite notices — an
   * absent key is a slot peaks-loop may fill, a typo is a value it must not
   * touch. The note's PRESENCE tells them apart; its text is what the notices
   * print.
   */
  readonly previousRawNote?: string;
  /**
   * True when the window in the file after the call is peaks-loop's own write
   * (its value matches the provenance marker).
   *
   * Reported because "the file already holds the number we wanted" has two very
   * different meanings and only this flag tells them apart: peaks-loop's own
   * earlier output, which the ratio rescue may use to raise the DENOMINATOR,
   * versus a value a human pinned, which it never will. Without it, `unchanged`
   * reads as "all good" for a key peaks-loop has permanently stopped managing —
   * the state a user upgrading from a pre-marker release is silently in.
   *
   * Always `true` for `action: 'written'`: the write that produced the result
   * is what sets the marker.
   */
  readonly peakWritten: boolean;
}

export type HarnessWindowResetResult = {
  readonly settingsPath: string;
  readonly action: 'removed' | 'absent';
  readonly previousTokens: number | null;
};

export interface SettingsFileShape {
  readonly env?: Record<string, unknown>;
}
