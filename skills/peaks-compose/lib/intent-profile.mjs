/**
 * The IntentProfile: what the person wants, recorded as rows, not as a guess.
 *
 * Contract 1. The profile is session- and request-scoped, lives under
 * `.peaks/_runtime/<sessionId>/sc/intent-<rid>.json`, and is append-only: a
 * change writes a new `version`, never an edited field.
 *
 * `validateIntentProfile` checks the shape and the source-pointer rule;
 * `deriveIntentState` is a PURE function of the recorded rows; `appendVersion`
 * is the one place a new version and its history row are born. A field entry
 * may be one row or an array; the effective value is always the
 * highest-precedence row, so a lower source never overwrites a higher one.
 * Dependency-free: this file imports nothing and performs no I/O.
 */

/** The three allowed source kinds, and their precedence (higher wins). */
export const SOURCE_KINDS = Object.freeze(['conversation', 'material', 'runtime-artifact']);
export const PRECEDENCE = Object.freeze({ conversation: 3, material: 2, 'runtime-artifact': 1 });

/** The five profile states. `projected` is a plan state, not a profile state. */
export const INTENT_STATES = Object.freeze(['collecting', 'ambiguous', 'settled', 'stale', 'revoked']);

/** Every field a profile may record. */
export const FIELD_NAMES = Object.freeze([
  'goal',
  'audience',
  'constraints',
  'scopeIn',
  'scopeOut',
  'nonGoals',
  'acceptance',
  'openQuestions'
]);

/** The four fields a `settled` profile must carry; the rest may be empty. */
export const REQUIRED_FIELDS = Object.freeze(['goal', 'scopeIn', 'acceptance']);

export const CONFIDENCE_LEVELS = Object.freeze(['low', 'medium', 'high']);

/** Path shapes a source pointer may never name (Contract 7's forbidden set). */
export const FORBIDDEN_POINTER_PREFIXES = Object.freeze([
  '.peaks/memory/',
  '.peaks/standards/',
  'src/',
  'tests/'
]);

/** The only runtime subdirectories this request's artifacts may come from. */
export const ALLOWED_RUNTIME_SUBDIRS = Object.freeze(['idea', 'prd', 'rd', 'qa']);

/**
 * Why a source pointer is outside the allowlist, or `null` when it is allowed.
 *
 * The allowlist is the conversation, a person-named material, and THIS request's
 * runtime artifacts. Another session's runtime, project memory, the standards
 * tree, source, tests, a URL, an absolute path and a `..` traversal are refused.
 *
 * A `runtime-artifact` pointer is stricter still: it must name
 * `.peaks/_runtime/<this sessionId>/<idea|prd|rd|qa>/...` and its path must carry
 * this request's rid. A same-session artifact from a different rid, a different
 * subdirectory, or a pointer too vague to verify is refused.
 */
export function sourcePointerProblem(pointer, { sessionId = '', rid = '', sourceKind = '' } = {}) {
  if (typeof pointer !== 'string' || pointer.trim().length === 0) return 'empty';
  if (/^https?:\/\//i.test(pointer) || pointer.startsWith('url:')) return 'url';
  const forbidden = FORBIDDEN_POINTER_PREFIXES.find((prefix) => pointer.startsWith(prefix));
  if (forbidden !== undefined) return `forbidden:${forbidden}`;
  if (pointer.startsWith('/') || pointer.startsWith('\\') || /^[a-zA-Z]:/.test(pointer)) {
    return 'absolute';
  }
  if (pointer.split(/[\\/]/).some((segment) => segment === '..')) return 'traversal';
  if (sourceKind !== 'runtime-artifact') return null;
  if (rid.length === 0) return 'missing-request-id';
  const marker = '.peaks/_runtime/';
  const at = pointer.indexOf(marker);
  if (at === -1) return 'unverifiable-runtime-pointer';
  const [owner = '', roleDir = '', ...rest] = pointer.slice(at + marker.length).split('/');
  if (owner !== sessionId) return 'cross-session';
  if (!ALLOWED_RUNTIME_SUBDIRS.includes(roleDir)) return `disallowed-subdir:${roleDir}`;
  if (!rest.some((segment) => segment.includes(rid))) return 'other-request';
  return null;
}

/** A field entry as a list of rows. A missing entry is an empty list. */
export function rowsOf(fields, name) {
  const entry = fields === undefined || fields === null ? undefined : fields[name];
  if (entry === undefined || entry === null) return [];
  return Array.isArray(entry) ? entry.filter((row) => row !== null && typeof row === 'object') : [entry];
}

/** Higher precedence first, then later `recordedAt`, then later in the list. */
function rankRows(rows) {
  return rows
    .map((row, index) => ({ row, index }))
    .sort(
      (left, right) =>
        (PRECEDENCE[right.row.sourceKind] ?? 0) - (PRECEDENCE[left.row.sourceKind] ?? 0) ||
        String(right.row.recordedAt ?? '').localeCompare(String(left.row.recordedAt ?? '')) ||
        right.index - left.index
    )
    .map((entry) => entry.row);
}

/** The row that wins for a field, or `null` when the field has none. */
export function winningRow(rows) {
  return rankRows(rows)[0] ?? null;
}

/** The effective value of a field, or `null`. */
export function effectiveValue(fields, name) {
  const row = winningRow(rowsOf(fields, name));
  return row === null ? null : row.value;
}

/** Is a field's effective value present (a non-empty string or a non-empty list)? */
export function hasValue(fields, name) {
  const value = effectiveValue(fields, name);
  if (Array.isArray(value)) return value.length > 0;
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * The one path the profile is written to. Session- and request-scoped, under
 * the gitignored `sc/` runtime directory.
 */
export function intentProfilePath(sessionId, rid) {
  return `.peaks/_runtime/${sessionId}/sc/intent-${rid}.json`;
}

/**
 * The profile state, as a pure function of the recorded rows.
 *
 * Order is deliberate:
 *   1. a recorded transition — the latest history row says `stale` or `revoked`;
 *   2. collecting — a required field has no row;
 *   3. ambiguous  — the two highest-precedence rows of a required field disagree;
 *   4. settled.
 * A contradiction is a recorded row, not an inference: the writer appends a
 * history row (`toState: 'stale'` or `'revoked'`) in the same version it records
 * the contradicting value, so the state is still a pure function of the rows.
 * A plan is never built from anything but `settled`.
 */
export function deriveIntentState(profile, laneIds = []) {
  const fields = profile.fields ?? {};
  const laneHints = Array.isArray(profile.laneHints) ? profile.laneHints : [];
  const history = Array.isArray(profile.history) ? profile.history : [];
  const latest = history[history.length - 1];

  if (latest !== undefined && (latest.toState === 'stale' || latest.toState === 'revoked')) {
    return latest.toState;
  }

  if (REQUIRED_FIELDS.some((name) => !hasValue(fields, name))) return 'collecting';
  if (laneHints.length === 0) return 'collecting';
  if (laneIds.length > 0 && laneHints.some((lane) => !laneIds.includes(lane))) return 'collecting';

  for (const name of REQUIRED_FIELDS) {
    const [first, second] = rankRows(rowsOf(fields, name));
    if (first !== undefined && second !== undefined) {
      const sameKind = first.sourceKind === second.sourceKind;
      if (!sameKind && JSON.stringify(first.value) !== JSON.stringify(second.value)) {
        return 'ambiguous';
      }
    }
  }

  return 'settled';
}

/**
 * The two readings a question must name, or `[]`.
 *
 * `ambiguous` is never resolved by choosing; the question names both readings
 * and neither is adopted.
 */
export function ambiguousReadings(profile) {
  const fields = profile.fields ?? {};
  for (const name of REQUIRED_FIELDS) {
    const [first, second] = rankRows(rowsOf(fields, name));
    if (
      first !== undefined &&
      second !== undefined &&
      first.sourceKind !== second.sourceKind &&
      JSON.stringify(first.value) !== JSON.stringify(second.value)
    ) {
      return [
        { field: name, value: first.value, sourceKind: first.sourceKind },
        { field: name, value: second.value, sourceKind: second.sourceKind }
      ];
    }
  }
  return [];
}

/** Append-only versioning: one new version, one new history row, no edited field. */
export function appendVersion(profile, change) {
  const next = (typeof profile.version === 'number' ? profile.version : 0) + 1;
  const toState = change.state ?? profile.state;
  const history = Array.isArray(profile.history) ? profile.history : [];
  return {
    ...profile,
    version: next,
    state: toState,
    updatedAt: change.changedAt,
    fields: change.fields ?? profile.fields,
    history: [
      ...history,
      {
        version: next,
        changedAt: change.changedAt,
        reason: change.reason,
        fromState: profile.state,
        toState
      }
    ]
  };
}

/**
 * The shape checks a written profile must pass.
 *
 * The load-bearing rule: every field row carries a source pointer. A value with
 * no pointer is not traceable, so it is not a recorded fact.
 */
export function validateIntentProfile(profile, laneIds = []) {
  const errors = [];
  const fail = (code, message) => errors.push({ code, message });
  if (profile === null || typeof profile !== 'object') {
    return { ok: false, errors: [{ code: 'NOT_AN_OBJECT', message: 'profile must be an object' }] };
  }
  if (profile.schemaVersion !== 1) fail('BAD_SCHEMA_VERSION', 'schemaVersion must be 1');
  for (const key of ['rid', 'sessionId']) {
    if (typeof profile[key] !== 'string' || profile[key].length === 0) {
      fail('MISSING_ID', `${key} must be a non-empty string`);
    }
  }
  if (!Number.isInteger(profile.version) || profile.version < 1) {
    fail('BAD_VERSION', 'version must be an integer of at least 1');
  }
  if (!INTENT_STATES.includes(profile.state)) {
    fail('BAD_STATE', `state must be one of ${INTENT_STATES.join(', ')}`);
  }
  if (!CONFIDENCE_LEVELS.includes(profile.confidence)) {
    fail('BAD_CONFIDENCE', `confidence must be one of ${CONFIDENCE_LEVELS.join(', ')}`);
  }
  const sources = Array.isArray(profile.sources) ? profile.sources : [];
  for (const source of sources) {
    if (!SOURCE_KINDS.includes(source.kind)) {
      fail('BAD_SOURCE_KIND', `source kind ${String(source.kind)} is not allowed`);
    }
    if (typeof source.pointer !== 'string' || source.pointer.length === 0) {
      fail('BAD_SOURCE_POINTER', 'every source must carry a pointer');
    } else {
      const problem = sourcePointerProblem(source.pointer, {
        sessionId: String(profile.sessionId ?? ''),
        rid: String(profile.rid ?? ''),
        sourceKind: source.kind
      });
      if (problem !== null) {
        fail('FORBIDDEN_SOURCE_POINTER', `source pointer ${source.pointer} is refused (${problem})`);
      }
    }
    if (typeof source.digest !== 'string' || source.digest.length === 0) {
      fail('BAD_SOURCE_DIGEST', 'every source must carry a digest');
    }
  }
  for (const name of FIELD_NAMES) {
    for (const row of rowsOf(profile.fields, name)) {
      if (!SOURCE_KINDS.includes(row.sourceKind)) {
        fail('BAD_ROW_SOURCE_KIND', `field ${name} has a row with an unknown source kind`);
      }
      if (typeof row.sourcePointer !== 'string' || row.sourcePointer.length === 0) {
        fail('MISSING_POINTER', `field ${name} has a value with no source pointer`);
      } else {
        const problem = sourcePointerProblem(row.sourcePointer, {
          sessionId: String(profile.sessionId ?? ''),
          rid: String(profile.rid ?? ''),
          sourceKind: row.sourceKind
        });
        if (problem !== null) {
          fail('FORBIDDEN_SOURCE_POINTER', `field ${name} reads from a refused source (${problem})`);
        }
      }
      if (typeof row.recordedAt !== 'string' || row.recordedAt.length === 0) {
        fail('MISSING_RECORDED_AT', `field ${name} has a row with no recordedAt`);
      }
      const precedence = PRECEDENCE[row.sourceKind] ?? 0;
      const winner = winningRow(rowsOf(profile.fields, name));
      if (winner !== null && (PRECEDENCE[winner.sourceKind] ?? 0) < precedence) {
        fail('PRECEDENCE_OVERWRITTEN', `field ${name} lets a lower source overwrite a higher one`);
      }
    }
  }
  const laneHints = Array.isArray(profile.laneHints) ? profile.laneHints : [];
  for (const lane of laneHints) {
    if (laneIds.length > 0 && !laneIds.includes(lane)) {
      fail('UNKNOWN_LANE_HINT', `lane hint ${lane} is not a row of the lane table`);
    }
  }
  if (profile.state === 'settled') {
    for (const name of REQUIRED_FIELDS) {
      if (!hasValue(profile.fields, name)) {
        fail('SETTLED_INCOMPLETE', `a settled profile needs ${name}`);
      }
    }
    if (laneHints.length === 0) fail('SETTLED_INCOMPLETE', 'a settled profile needs at least one lane hint');
  }
  const history = Array.isArray(profile.history) ? profile.history : [];
  for (const row of history) {
    if (!Number.isInteger(row.version) || typeof row.reason !== 'string' || !INTENT_STATES.includes(row.toState)) {
      fail('BAD_HISTORY_ROW', 'every history row needs version, reason and a valid toState');
    }
  }
  return { ok: errors.length === 0, errors };
}
