/** The result envelope of one headed login. */
export interface WebLoginOutcome {
  readonly ok: boolean;
  /**
   * `''` when `ok` AND the capture verified; a code when the outcome is a
   * failure, and also when a write landed but could not be read back.
   */
  readonly code: string;
  readonly message: string;
  readonly profile: string;
  readonly storageStatePath: string;
  /** Size of the persisted file. 0 whenever nothing was written. */
  readonly bytes: number;
  /** Cookie/origin COUNTS only — never the values. */
  readonly cookies: number;
  readonly origins: number;
  /** Never silent: a teardown or read-back problem lands here. */
  readonly warnings: readonly string[];
}

/** The inputs of one headed login. */
export interface WebLoginOptions {
  /** A name that already passed `resolveProfileName`; re-validated here. */
  readonly profile: string;
  /**
   * Called once, with the headed browser already open and before the wait
   * begins. IO belongs to the CLI layer, so the human instruction is composed
   * there.
   */
  readonly announce: () => void;
  /** Defaults to `LOGIN_TIMEOUT_MS`. A test shortens it; nothing else does. */
  readonly timeoutMs?: number;
}
