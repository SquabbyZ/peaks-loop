import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  loadPreferences,
  migratePreferences,
  preferencesPath,
  savePreferences
} from '../../services/preferences/preferences-service.js';
import {
  AUTO_COMPACT_PROFILE_VALUES,
  isAutoCompactProfile,
  isValidSubtaskMaxCostUsd,
  isValidSubtaskMaxSteps,
  type ProjectPreferences
} from '../../services/preferences/preferences-types.js';
import { normalizeAutoCompactMode } from '../../services/code/auto-compact-modes.js';
import {
  DEFAULT_SUBTASK_MAX_COST_USD,
  DEFAULT_SUBTASK_MAX_STEPS
} from '../../services/dispatch/borders-types.js';

const ALLOWED_KEYS: ReadonlySet<keyof ProjectPreferences> = new Set<keyof ProjectPreferences>([
  'economyMode',
  'swarmMode',
  'uaPrompt',
  'agentShieldPrompt',
  'classifyConservatism',
  'classifyRules',
  'swarmSpeculative',
  'loopAutonomousEnabled',
  'autoCompactProfile',
  'postEditHook',
  'subtaskMaxSteps',
  'subtaskMaxCostUsd'
]);

/**
 * Stable, sorted list of allowed preference keys. Used in error messages
 * so a PREFERENCES_KEY_UNKNOWN throw is self-documenting (the operator
 * sees exactly which keys are valid without reading the source).
 */
const ALLOWED_KEYS_LIST: ReadonlyArray<keyof ProjectPreferences> = Array.from(ALLOWED_KEYS).sort();

/**
 * Build a PREFERENCES_KEY_UNKNOWN error with the allowed-keys list baked
 * in. Throwing a plain Error here is the legacy path that the CLI
 * surfaces verbatim on stderr; the helper exists so all three sites
 * (`get` / `set` / `reset`) emit the same operator-facing message.
 */
function unknownKeyError(key: string): Error {
  return new Error(
    `PREFERENCES_KEY_UNKNOWN: ${key}. Allowed keys: ${ALLOWED_KEYS_LIST.join(', ')}.`
  );
}

/**
 * The value guard for `autoCompactProfile`.
 *
 * An illegal value is REJECTED with the legal ones named — it is never
 * silently coerced to the default, because a silently-coerced profile is a
 * cadence the operator did not ask for and cannot see.
 *
 * The legacy alias `partial` is accepted here too and stored in its
 * canonical form (`eager`), so the file on disk only ever carries a
 * canonical profile.
 */
function normalizeAutoCompactProfileValue(key: string, value: unknown): unknown {
  if (key !== 'autoCompactProfile') return value;
  if (isAutoCompactProfile(value)) return value;
  const alias = typeof value === 'string' ? normalizeAutoCompactMode(value) : null;
  if (alias === null) {
    throw new Error(
      `PREFERENCES_VALUE_INVALID: autoCompactProfile must be one of ${AUTO_COMPACT_PROFILE_VALUES.join(' | ')} (got ${JSON.stringify(value)}).`
    );
  }
  return alias;
}

/** Shared value guard for the two numeric border-budget keys. */
function normalizeBorderBudgetValue(
  key: string,
  value: unknown,
  spec: {
    readonly valid: (candidate: unknown) => boolean;
    readonly rule: string;
    readonly fallback: number;
  }
): number {
  if (spec.valid(value)) return value as number;
  const shown = typeof value === 'number' ? String(value) : JSON.stringify(value);
  throw new Error(
    `PREFERENCES_VALUE_INVALID: ${key} must be ${spec.rule} (default ${spec.fallback}) (got ${shown}).`
  );
}

/** Validate a preference value against the key-specific guard before saving. */
function normalizePreferenceValue(key: string, value: unknown): unknown {
  if (key === 'postEditHook') {
    if (typeof value === 'boolean') return value;
    const shown = typeof value === 'number' ? String(value) : JSON.stringify(value);
    throw new Error(
      `PREFERENCES_VALUE_INVALID: postEditHook must be a boolean (default true) (got ${shown}).`
    );
  }
  if (key === 'subtaskMaxSteps') {
    return normalizeBorderBudgetValue(key, value, {
      valid: isValidSubtaskMaxSteps,
      rule: 'a positive integer',
      fallback: DEFAULT_SUBTASK_MAX_STEPS
    });
  }
  if (key === 'subtaskMaxCostUsd') {
    return normalizeBorderBudgetValue(key, value, {
      valid: isValidSubtaskMaxCostUsd,
      rule: 'a finite number >= 0',
      fallback: DEFAULT_SUBTASK_MAX_COST_USD
    });
  }
  return normalizeAutoCompactProfileValue(key, value);
}

export interface GetOptions {
  key: string;
  project: string;
  json?: boolean;
}

export interface SetOptions {
  key: string;
  value: string;
  project: string;
  json?: boolean;
}

export interface ResetOptions {
  key: string;
  project: string;
  json?: boolean;
}

export interface MigrateOptions {
  project: string;
  apply?: boolean;
  json?: boolean;
}

export function runPreferencesGet(opts: GetOptions): void {
  try {
    if (!ALLOWED_KEYS.has(opts.key as keyof ProjectPreferences)) {
      throw unknownKeyError(opts.key);
    }
    const all = loadPreferences(opts.project);
    const value = (all as unknown as Record<string, unknown>)[opts.key];
    const filePath = preferencesPath(opts.project);
    // Use the top-level existsSync import (an `await import('node:fs')` would
    // not compile inside a non-async action). Source is 'override' only when
    // the key is explicitly present in the on-disk file (not merely when the
    // file exists, since reset() may leave the file with other keys still
    // overridden).
    let source: 'override' | 'default' = 'default';
    if (existsSync(filePath)) {
      try {
        const raw = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
        if (Object.prototype.hasOwnProperty.call(raw, opts.key)) {
          source = 'override';
        }
      } catch {
        // Corrupt file: report the merged value but fall back to 'default'
        // source to avoid claiming an override that cannot be parsed.
        source = 'default';
      }
    }
    // Stable ordering: source is computed, value reflects merged state.
    const envelope = {
      ok: true,
      data: { key: opts.key, value, source }
    };
    process.stdout.write(JSON.stringify(envelope, null, 2) + '\n');
  } catch (err) {
    process.stderr.write((err as Error).message + '\n');
    process.exit(1);
  }
}

export function runPreferencesSet(opts: SetOptions): void {
  try {
    if (!ALLOWED_KEYS.has(opts.key as keyof ProjectPreferences)) {
      throw unknownKeyError(opts.key);
    }
    let parsed: unknown = opts.value;
    try {
      parsed = JSON.parse(opts.value);
    } catch {
      // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
      // Not valid JSON — keep the raw string.
    }
    const merged = savePreferences(opts.project, {
      [opts.key]: normalizePreferenceValue(opts.key, parsed)
    });
    const envelope = {
      ok: true,
      data: {
        key: opts.key,
        value: (merged as unknown as Record<string, unknown>)[opts.key]
      }
    };
    process.stdout.write(JSON.stringify(envelope, null, 2) + '\n');
  } catch (err) {
    process.stderr.write((err as Error).message + '\n');
    process.exit(1);
  }
}

export function runPreferencesReset(opts: ResetOptions): void {
  try {
    if (!ALLOWED_KEYS.has(opts.key as keyof ProjectPreferences)) {
      throw unknownKeyError(opts.key);
    }
    const filePath = preferencesPath(opts.project);
    // Read raw on-disk state (not the merged view) so removing a key
    // truly removes the override, instead of savePreferences re-inserting
    // the default value. If no file exists, there is nothing to reset.
    if (!existsSync(filePath)) {
      const envelope = {
        ok: true,
        data: { key: opts.key, removed: false, reason: 'no-override-file' }
      };
      process.stdout.write(JSON.stringify(envelope) + '\n');
      return;
    }
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
    } catch (err) {
      throw new Error(
        `PREFERENCES_JSON_INVALID: failed to parse ${filePath}: ${(err as Error).message}`
      );
    }
    const hadKey = Object.prototype.hasOwnProperty.call(raw, opts.key);
    if (hadKey) {
      delete raw[opts.key];
      // Atomic write: temp + rename, so a crash mid-write cannot leave a
      // half-written file.
      mkdirSync(dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
      writeFileSync(tmp, JSON.stringify(raw, null, 2) + '\n', 'utf8');
      renameSync(tmp, filePath);
    }
    const envelope = {
      ok: true,
      data: { key: opts.key, removed: hadKey }
    };
    process.stdout.write(JSON.stringify(envelope) + '\n');
  } catch (err) {
    process.stderr.write((err as Error).message + '\n');
    process.exit(1);
  }
}

export function runPreferencesMigrate(opts: MigrateOptions): void {
  try {
    const result = migratePreferences(opts.project, { write: opts.apply === true });
    if (result === null) {
      const envelope = {
        ok: true,
        data: { migrated: false, reason: 'no-preferences-file' }
      };
      process.stdout.write(JSON.stringify(envelope, null, 2) + '\n');
      return;
    }
    const envelope = {
      ok: true,
      data: {
        fromVersion: result.fromVersion,
        toVersion: result.toVersion,
        changes: result.changes,
        written: result.written,
        migrated: result.migrated
      },
      warnings: result.written
        ? []
        : ['Dry-run only — re-run with --apply to write the migrated file.']
    };
    process.stdout.write(JSON.stringify(envelope, null, 2) + '\n');
  } catch (err) {
    process.stderr.write((err as Error).message + '\n');
    process.exit(1);
  }
}
