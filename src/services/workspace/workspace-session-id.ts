/**
 * Workspace service — session-id validation and typed init errors.
 *
 * The session-id rules `peaks workspace init` enforces, plus the three typed
 * errors the CLI maps to exit codes. Extracted verbatim from
 * `workspace-service.ts` so that module stays under the raw-line cap; every
 * export is re-exported from the parent module.
 */

/** Canonical manual session-id shape: `YYYY-MM-DD-<kebab-slug>`. */
const SESSION_ID_PATTERN = /^\d{4}-\d{2}-\d{2}-[a-z][a-z0-9-]*[a-z0-9]$/;

const PROHIBITED_SUFFIXES: ReadonlyArray<string> = [
  'session',
  'work',
  'task',
  'test',
  'temp',
  'tmp'
];

// Auto-generated session ID pattern: YYYY-MM-DD-session-<6位hex>
const AUTO_SESSION_PATTERN = /^\d{4}-\d{2}-\d{2}-session-[a-f0-9]{6}$/;

/** Length of the `YYYY-MM-DD-` prefix stripped before the suffix check. */
const DATE_PREFIX_LENGTH = 11;

export class InvalidSessionIdError extends Error {
  readonly code = 'INVALID_SESSION_ID';
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSessionIdError';
  }
}

export class ConflictingSessionError extends Error {
  readonly code = 'CONFLICTING_SESSION';
  constructor(
    message: string,
    readonly existingSessionId: string,
    readonly requestedSessionId: string
  ) {
    super(message);
    this.name = 'ConflictingSessionError';
  }
}

/**
 * Thrown when `peaks workspace init --change-id <id>` is invoked but a
 * 2.8.0-era legacy sibling directory `.peaks/_runtime/<sessionId>/` already exists
 * at top level. Under the 2.8.0+ two-axis convention, change-id is a
 * logical identifier in the SESSION axis — NOT a top-level sibling dir.
 *
 * The caller is expected to:
 *   1. Inspect `.peaks/_runtime/<sessionId>/` to see if it contains user-authored
 *      content worth preserving.
 *   2. Migrate or delete the sibling dir.
 *   3. Re-run `peaks workspace init --change-id <id>`.
 */
export class LegacyChangeIdSiblingError extends Error {
  readonly code = 'LEGACY_CHANGE_ID_SIBLING';
  constructor(
    readonly sessionId: string,
    readonly legacyPath: string
  ) {
    super(
      `peaks-loop 2.8.3+ forbids the legacy sibling dir ${legacyPath}. ` +
        `Under the two-axis convention, change-id "${sessionId}" must live in the SESSION axis ` +
        `(.peaks/_runtime/<sessionId>/), not as a top-level sibling of .peaks/_runtime/. ` +
        `Migration: (1) inspect ${legacyPath} for user-authored content; ` +
        `(2) move any desired files into .peaks/_runtime/<sessionId>/<role>/; ` +
        `(3) delete ${legacyPath}; (4) re-run 'peaks workspace init --change-id ${sessionId}'.`
    );
    this.name = 'LegacyChangeIdSiblingError';
  }
}

export function validateSessionId(sessionId: string): void {
  // Auto-generated session IDs (YYYY-MM-DD-session-<hex>) bypass manual validation
  if (AUTO_SESSION_PATTERN.test(sessionId)) {
    return;
  }

  if (/^\d+$/.test(sessionId)) {
    throw new InvalidSessionIdError(
      `Session id "${sessionId}" is numeric-only. Use the format YYYY-MM-DD-<kebab-slug> with a 2-5 word topic description.`
    );
  }
  if (/^\d{8}T\d{6}$/.test(sessionId) || /^\d{8}$/.test(sessionId)) {
    throw new InvalidSessionIdError(
      `Session id "${sessionId}" looks like a bare timestamp. Use YYYY-MM-DD-<kebab-slug>.`
    );
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(sessionId)) {
    throw new InvalidSessionIdError(
      `Session id "${sessionId}" is a bare date. Append a 2-5 word topic slug (e.g. "${sessionId}-add-user-auth").`
    );
  }
  if (!SESSION_ID_PATTERN.test(sessionId)) {
    throw new InvalidSessionIdError(
      `Session id "${sessionId}" must match YYYY-MM-DD-<kebab-slug>, all lowercase, dashes only.`
    );
  }
  const suffix = sessionId.slice(DATE_PREFIX_LENGTH); // strip "YYYY-MM-DD-"
  if (PROHIBITED_SUFFIXES.includes(suffix)) {
    throw new InvalidSessionIdError(
      `Session id suffix "${suffix}" is a generic placeholder. Use a real topic slug (e.g. "add-user-auth", "v3-indicator-model").`
    );
  }
}
