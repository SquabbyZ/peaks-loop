import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  DEFAULT_PREFERENCES,
  FANOUT_MODES,
  isFanoutMode,
  isValidSubtaskMaxCostUsd,
  isValidSubtaskMaxSteps,
  PREFERENCES_SCHEMA_VERSION,
  type ProjectPreferences
} from './preferences-types.js';
import {
  DEFAULT_SUBTASK_MAX_COST_USD,
  DEFAULT_SUBTASK_MAX_STEPS
} from '../dispatch/borders-types.js';
import { warnInvalidBorderBudgets } from './preferences-border-warning.js';

const PREFS_REL_PATH = '.peaks/preferences.json';

export { DEFAULT_PREFERENCES, PREFERENCES_SCHEMA_VERSION };
export type { ProjectPreferences } from './preferences-types.js';

export function preferencesPath(projectRoot: string): string {
  return join(projectRoot, PREFS_REL_PATH);
}

function validateFanoutBlock(rawObj: Record<string, unknown>, filePath: string): void {
  if (
    typeof rawObj.fanout === 'object' &&
    rawObj.fanout !== null &&
    !Array.isArray(rawObj.fanout)
  ) {
    const fanoutObj = rawObj.fanout as Record<string, unknown>;
    if ('defaultMode' in fanoutObj && !isFanoutMode(fanoutObj.defaultMode)) {
      const known = FANOUT_MODES.join(' | ');
      throw new Error(
        `PREFERENCES_FANOUT_INVALID: fanout.defaultMode must be one of ${known} (got ${JSON.stringify(fanoutObj.defaultMode)}) in ${filePath}. The 'serial' opt-out was removed in 2.8.4 — remove the fanout block to use the fan-out default.`
      );
    }
  }
}

export function loadPreferences(projectRoot: string): ProjectPreferences {
  const filePath = preferencesPath(projectRoot);
  if (!existsSync(filePath)) {
    // .peaks/preferences.json is missing, this returns a clone of
    // DEFAULT_PREFERENCES, which now carries the `memoryPreflight`
    // block (see preferences-types.ts). Partial overlays fall through
    // to mergePreferences below, where the new `memoryPreflight` block
    // shallow-replaces the default block — `mergePreferences` does not
    // deep-merge `memoryPreflight` (only `fanout` is deep-merged), so a
    // partial overlay will replace the whole block. Resolution still
    // works because `resolveMemoryPreflightConfig` applies field-level
    // defaults over the partial input (see memory-preflight-config.ts).
    return structuredClone(DEFAULT_PREFERENCES);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new Error(
      `PREFERENCES_JSON_INVALID: failed to parse ${filePath}: ${(err as Error).message}`
    );
  }
  if (
    typeof raw !== 'object' ||
    raw === null ||
    (raw as Record<string, unknown>).schema_version !== PREFERENCES_SCHEMA_VERSION
  ) {
    throw new Error(
      `PREFERENCES_SCHEMA_MISMATCH: expected schema_version=${PREFERENCES_SCHEMA_VERSION} in ${filePath}, got ${String((raw as Record<string, unknown> | null)?.schema_version)}`
    );
  }
  // outside the closed set `['fan-out']`. The previous 'serial' opt-out
  // was removed by user direction — a saved `defaultMode = 'serial'`
  // (or a hand-edited unknown value) now throws at load rather than
  // being silently coerced, so callers see the break loudly and can
  // remove the block from preferences.json. Migration of legacy v2
  // preferences.json files with `fanout = {defaultMode: 'serial'}` is
  // handled by `migratePreferences` further down — that path rewrites
  // to `defaultMode: 'fan-out'` before `loadPreferences` re-reads.
  const rawObj = raw as Record<string, unknown>;
  validateFanoutBlock(rawObj, filePath);
  warnInvalidBorderBudgets(rawObj, filePath);
  return mergePreferences(DEFAULT_PREFERENCES, raw);
}

export function savePreferences(
  projectRoot: string,
  overrides: Partial<ProjectPreferences>
): ProjectPreferences {
  if (overrides.postEditHook !== undefined && typeof overrides.postEditHook !== 'boolean') {
    throw new Error(
      `PREFERENCES_VALUE_INVALID: postEditHook must be a boolean (default true) (got ${JSON.stringify(overrides.postEditHook)}).`
    );
  }
  rejectInvalidBorderOverride(
    overrides,
    'subtaskMaxSteps',
    isValidSubtaskMaxSteps,
    'a positive integer'
  );
  rejectInvalidBorderOverride(
    overrides,
    'subtaskMaxCostUsd',
    isValidSubtaskMaxCostUsd,
    'a finite number >= 0'
  );
  const filePath = preferencesPath(projectRoot);
  const current = loadPreferences(projectRoot);
  const merged = mergePreferences(current, overrides);
  // mid-write cannot leave a zero-byte or half-written preferences
  // file. Before the fix, a power-cut or OOM-kill between
  // writeFileSync's open and the final byte would leave
  // .peaks/preferences.json unreadable, and the next loadPreferences
  // would throw PREFERENCES_JSON_INVALID with no recovery path.
  // The tmp+rename pattern matches dispatch-record-writer.ts:409-420
  // and shared-channel.ts:336-349.
  writeAtomic(filePath, merged);
  return merged;
}

/**
 * Atomic write helper for preferences.json. Writes to `<path>.tmp-<pid>-<ts>`
 * and renames over the target. On Windows, `rename` is atomic for files
 * on the same volume; on POSIX, `rename(2)` is atomic by spec.
 */
export function writeAtomic(filePath: string, prefs: ProjectPreferences): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(prefs, null, 2) + '\n', 'utf8');
  renameSync(tmp, filePath);
}

/** Reject an invalid border-budget override before it reaches disk. */
function rejectInvalidBorderOverride(
  overrides: Partial<ProjectPreferences>,
  key: 'subtaskMaxSteps' | 'subtaskMaxCostUsd',
  valid: (value: unknown) => boolean,
  rule: string
): void {
  const value = (overrides as Record<string, unknown>)[key];
  if (value === undefined) return;
  if (valid(value)) return;
  const shown = typeof value === 'number' ? String(value) : JSON.stringify(value);
  throw new Error(`PREFERENCES_VALUE_INVALID: ${key} must be ${rule} (got ${shown}).`);
}

function mergePreferences(
  base: ProjectPreferences,
  overrides: Partial<ProjectPreferences>
): ProjectPreferences {
  const definedEntries = Object.entries(overrides).filter(([, value]) => value !== undefined);
  // Shallow merge at the top level, BUT merge the `fanout` object
  // deeply so a partial override like `{"fanout": {"perTouchpoint": {...}}}`
  // does not silently drop `defaultMode`. Slice
  // deep, so shallow merge happens to be safe — but the field is
  // likely to grow (perTouchpoint / perRole are obvious next additions),
  // and a future bug fix should not silently regress opt-out callers
  // that already specified `defaultMode` in their preferences.json.
  const shallow = {
    ...base,
    ...Object.fromEntries(definedEntries)
  };
  const overrideFanout = (overrides as { fanout?: unknown }).fanout;
  if (
    overrideFanout !== undefined &&
    typeof overrideFanout === 'object' &&
    overrideFanout !== null &&
    !Array.isArray(overrideFanout)
  ) {
    shallow.fanout = {
      ...base.fanout,
      ...(overrideFanout as Partial<typeof base.fanout>)
    };
  }
  // Sanitize the border budgets: an invalid on-disk value falls back to the
  // finite code default and never silently becomes unbounded / cleared.
  return {
    ...shallow,
    postEditHook: typeof shallow.postEditHook === 'boolean' ? shallow.postEditHook : true,
    subtaskMaxSteps: isValidSubtaskMaxSteps(shallow.subtaskMaxSteps)
      ? shallow.subtaskMaxSteps
      : DEFAULT_SUBTASK_MAX_STEPS,
    subtaskMaxCostUsd: isValidSubtaskMaxCostUsd(shallow.subtaskMaxCostUsd)
      ? shallow.subtaskMaxCostUsd
      : DEFAULT_SUBTASK_MAX_COST_USD,
    schema_version: PREFERENCES_SCHEMA_VERSION
  };
}

/**
 * (any `schema_version` older than PREFERENCES_SCHEMA_VERSION) to the
 * current shape. Returns the migrated object + a list of changes
 * applied (for surfacing in the CLI envelope and the migration log).
 *
 * v1's `agentShieldPrompt` and `loopAutonomousEnabled` were already
 * present, so they carry through unchanged. The `fanout` field is new
 * in v2 — it defaults to `{ defaultMode: 'fan-out' }` so the pre-v2
 * behavior (peak-code SKILL instructed fan-out when ≥ 2 leaves) is
 * preserved.
 */
export type MigrateResult = {
  readonly fromVersion: string;
  readonly toVersion: typeof PREFERENCES_SCHEMA_VERSION;
  readonly migrated: ProjectPreferences;
  readonly changes: readonly string[];
  readonly written: boolean;
};

export function migratePreferences(
  projectRoot: string,
  opts: { write?: boolean; now?: () => Date } = {}
): MigrateResult | null {
  const filePath = preferencesPath(projectRoot);
  if (!existsSync(filePath)) {
    return null;
  }
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
  } catch (err) {
    throw new Error(
      `PREFERENCES_JSON_INVALID: failed to parse ${filePath}: ${(err as Error).message}`
    );
  }
  const fromVersion = typeof raw.schema_version === 'string' ? raw.schema_version : 'unknown';
  if (fromVersion === PREFERENCES_SCHEMA_VERSION) {
    return {
      fromVersion,
      toVersion: PREFERENCES_SCHEMA_VERSION,
      migrated: mergePreferences(DEFAULT_PREFERENCES, raw),
      changes: [],
      written: false
    };
  }

  const changes = describeMigrationChanges(raw);

  // Apply the migration through mergePreferences so the result is a
  // fully-valid v2 ProjectPreferences.
  const migrated = buildMigratedPreferences(raw);

  let written = false;
  if (opts.write === true) {
    writeAtomic(filePath, migrated);
    written = true;
  }
  return {
    fromVersion,
    toVersion: PREFERENCES_SCHEMA_VERSION,
    migrated,
    changes,
    written
  };
}

function describeMigrationChanges(raw: Record<string, unknown>): string[] {
  const changes: string[] = [];
  // v1 → v2: fanout block was absent; v2 needs it. Default to the
  // pre-v2 behavior (fan-out when ≥ 2 leaves).
  if (raw.fanout === undefined) {
    changes.push(`fanout.defaultMode set to 'fan-out' (matches pre-v2 default behavior)`);
  } else if (
    typeof raw.fanout === 'object' &&
    raw.fanout !== null &&
    !Array.isArray(raw.fanout) &&
    (raw.fanout as { defaultMode?: unknown }).defaultMode === 'serial'
  ) {
    // that opted into serial dispatch must be migrated to fan-out on
    // load. The user's directive ("禁止单 sub-agent") makes the serial
    // opt-out a breaking change for any project that used it.
    changes.push(
      `fanout.defaultMode rewrote 'serial' → 'fan-out' (the 'serial' opt-out was removed in 2.8.4; single-sub-agent dispatch is no longer permitted when DAG has >= 2 leaves)`
    );
  } else {
    changes.push(`fanout block preserved from v1`);
  }
  return changes;
}

function buildMigratedPreferences(raw: Record<string, unknown>): ProjectPreferences {
  return mergePreferences(DEFAULT_PREFERENCES, {
    ...(raw as Partial<ProjectPreferences>),
    fanout:
      typeof raw.fanout === 'object' && raw.fanout !== null && !Array.isArray(raw.fanout)
        ? (raw.fanout as { defaultMode?: unknown }).defaultMode === 'serial'
          ? { defaultMode: 'fan-out' as const }
          : (raw.fanout as ProjectPreferences['fanout'])
        : { defaultMode: 'fan-out' }
  });
}
