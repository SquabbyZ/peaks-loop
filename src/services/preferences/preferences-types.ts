/**
 * peaks-loop 2.0 project-local preferences schema.
 * Per spec §8.4 — per-project state lives in `.peaks/preferences.json`,
 * NOT in `~/.peaks/config.json` (which is slim global).
 *
 * Bounded-subtask border keys (additive optional keys, schema stays 2.0.0):
 *   - `subtaskMaxSteps`   — positive integer, default 24.
 *   - `subtaskMaxCostUsd` — finite number >= 0 (USD), default 5.
 * Override with `peaks preferences set --key <key> --value <json>`. Invalid
 * on-disk values fall back to the default with a warning; invalid writes are
 * rejected with `PREFERENCES_VALUE_INVALID`.
 */

import {
  DEFAULT_SUBTASK_MAX_COST_USD,
  DEFAULT_SUBTASK_MAX_STEPS
} from '../dispatch/borders-types.js';

export const PREFERENCES_SCHEMA_VERSION = '2.0.0';

/**
 * Per-task-level UA install UX prompt decision.
 * Values:
 *   - 'unset'              — ask every session (default)
 *   - 'skip-this-session'  — skip prompt for current session only
 *   - 'skip-forever'       — never ask, never install
 */
export type UaPromptDecision = 'unset' | 'skip-this-session' | 'skip-forever';

/**
 * L1a task classification conservatism.
 * Values:
 *   - 'default'  — use default signal thresholds
 *   - 'strict'   — always upgrade to next level (slower, safer)
 *   - 'lax'      — always downgrade to previous level (faster, riskier)
 */
export type ClassifyConservatism = 'default' | 'strict' | 'lax';

/**
 * The auto-compact profile a project can pin.
 *
 * PUBLIC: any project, in any mode, can choose the compaction cadence. The
 * profile is a THRESHOLD choice — `eager` fires earlier than `standard` —
 * and it is set with
 * `peaks preferences set --key autoCompactProfile --value eager`.
 *
 * The value set is closed on purpose: an unknown value is rejected at write
 * time with the legal ones named, rather than stored and read back as
 * something else.
 */
export type AutoCompactProfilePreference = 'standard' | 'eager';

/** The legal `autoCompactProfile` values, in the order the error message lists them. */
export const AUTO_COMPACT_PROFILE_VALUES: readonly AutoCompactProfilePreference[] = [
  'standard',
  'eager'
];

/**
 * The `isFanoutMode` paradigm for the auto-compact profile: one guard, one
 * closed set, so a caller never has to re-spell the legal values.
 */
export function isAutoCompactProfile(value: unknown): value is AutoCompactProfilePreference {
  return (
    typeof value === 'string' && (AUTO_COMPACT_PROFILE_VALUES as readonly string[]).includes(value)
  );
}

/** `subtaskMaxSteps` must be a positive integer; never zero, negative or non-finite. */
export function isValidSubtaskMaxSteps(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** `subtaskMaxCostUsd` must be a finite USD amount >= 0. */
export function isValidSubtaskMaxCostUsd(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export interface ClassifyRuleOverrides {
  // All fields are optional: a partial override is merged over DEFAULT_PREFERENCES.classifyRules
  // by preferences-service.ts::mergePreferences (load + save). Missing fields fall back to the
  // default; present fields replace. Never pass an object missing the `schema_version` guard
  // upstream — that lives on ProjectPreferences, not on the rule overrides.
  /** File count threshold above which a task is promoted to 'feature' */
  readonly feature_threshold_files?: number;
  /** Line count threshold above which a task is promoted to 'feature' */
  readonly feature_threshold_lines?: number;
  /** Whether to require a 24h grace before cleaning recently-active sessions */
  readonly runtime_clean_grace_hours?: number;
}

export interface SwarmSpeculativePreferences {
  /** Whether speculative dispatch is enabled. Default: true */
  readonly enabled: boolean;
  readonly maxConcurrent: number;
  /** Min hit rate below which speculative auto-disables. Default: 0.5 */
  readonly minHitRate: number;
}

export interface ProjectPreferences {
  /**
   * On-disk schema version. The JSON key is `schema_version` (snake_case) — this matches the
   * raw on-disk key in `.peaks/preferences.json`, NOT the camelCase used by the rest of this
   * interface. preferences-service.ts validates this value against PREFERENCES_SCHEMA_VERSION
   * on load and writes the current value on save. Any mismatch throws PREFERENCES_SCHEMA_MISMATCH.
   */
  readonly schema_version: typeof PREFERENCES_SCHEMA_VERSION;
  /**
   * **MODEL-SELECTION** knob only — it chooses between the cheap
   * configured provider (`getConfiguredExecutionModelId`) and the
   * strongest planner/reviewer model (`getStrongestModelId(...)`). It does
   * NOT throttle concurrency, fan-out, or worker count. Per user
   * direction 2026-06-28: "效率比省钱更重要，是在效率达到最大值的时
   * 候，再去考虑经济问题" (efficiency first; economy is only considered
   * after efficiency is maxed out).
   *
   * Concurrency is governed by:
   *   - `swarmMode` (project-policy opt-out for the swarm subgraph),
   *   - `fanout.defaultMode` (HARD constraint: `'fan-out'` per slice
   *     2026-06-24-audit-5th-p2),
   *   - the slice DAG leaf count (≥ 2 leaves at one topological level
   *     forces parallel dispatch via `peaks sub-agent dispatch --from-dag`).
   *
   * Even with `economyMode: true` AND `swarmMode: false`, a 2-leaf DAG
   * MUST dispatch in parallel — the `fanout-mandatory` rule is
   * unconditional. Economy ≠ concurrency.
   */
  readonly economyMode: boolean;
  /**
   * (peaks-rd/qa worker graph) is generated at all. It does NOT
   * control fan-out. Fan-out is governed by the slice DAG + the
   * `fanout.defaultMode` preference; swarmMode only decides the
   * dispatch *shape* (worker graph vs flat dispatch).
   */
  readonly swarmMode: boolean;
  /**
   * Legacy UA opt-in prompt decision. The UA knowledge-graph surface was
   * removed in 2026-09-09 (project analysis is codegraph-first); the field
   * is retained only so legacy `.peaks/preferences.json` files keep parsing.
   */
  readonly uaPrompt: UaPromptDecision;
  /**
   * Legacy AgentShield opt-in prompt decision. The ECC AgentShield
   * subprocess was removed in 4.0.0-beta.11; retained for legacy parse.
   */
  readonly agentShieldPrompt: UaPromptDecision;
  readonly classifyConservatism: ClassifyConservatism;
  readonly classifyRules: ClassifyRuleOverrides;
  readonly swarmSpeculative: SwarmSpeculativePreferences;
  /**
   * The auto-compact profile this project pins: `standard` (the v2.13.0
   * zero-pause contract thresholds) or `eager` (fires earlier).
   *
   * OPTIONAL on purpose. The field is additive, so an existing
   * `.peaks/preferences.json` that does not carry it keeps loading — the
   * schema version is unchanged, and a file without the key resolves to the
   * default profile rather than to a load error.
   */
  readonly autoCompactProfile?: AutoCompactProfilePreference;
  /**
   * Edit-time format + lint report hook (PostToolUse). Optional and additive:
   * absent resolves to the default `true`. Set to `false` to opt this project
   * out — the hook then exits 0 without spawning any tool.
   */
  readonly postEditHook?: boolean;
  /**
   * Bounded-subtask step budget (positive integer, default 24). Optional and
   * additive: an older preferences file without it keeps loading and resolves
   * to the default rather than to an unbounded cap.
   */
  readonly subtaskMaxSteps?: number;
  /**
   * Bounded-subtask cost budget in USD (finite number >= 0, default 5).
   * Optional and additive like `subtaskMaxSteps`.
   */
  readonly subtaskMaxCostUsd?: number;
  /** Loop Autonomous (L4 14.5) toggle. Default: false — never auto-enable. */
  readonly loopAutonomousEnabled: boolean;
  /**
   * L2.3 P2-a: ECC AgentShield subprocess toggle — **frozen, no-op**.
   *
   * Slice 3 of 4.0.0-beta.11 removed the ECC AgentShield subprocess
   * entirely (upstream ships no `ecc-agentshield` binary). The field is
   * retained only so legacy `.peaks/preferences.json` files still parse
   * (`static-service.ts` calls `loadPreferences` for back-compat and
   * ignores the value). Setting it to `true` has no effect.
   *
   * Default: false.
   */
  readonly agentShieldEnabled: boolean;
  /**
   * The previous opt-out (`defaultMode = 'serial'`) is removed by user
   * direction. Single-sub-agent dispatch is no longer permitted when
   * the slice DAG has ≥ 2 leaves at the same topological level; the
   * LLM-side runner MUST use `peaks sub-agent dispatch --from-dag`
   * (N parallel `buildToolCall` per dispatch).
   *
   * The field is kept on `ProjectPreferences` for backward-compatible
   * load (legacy preferences.json files still parse) but the runtime
   * shape is fixed: `defaultMode === 'fan-out'`. Any other value in a
   * saved file is rejected at load time.
   */
  readonly fanout: FanoutPreference;
  /**
   * preflight knobs. Optional — `resolveMemoryPreflightConfig` (see
   * src/services/context/memory-preflight-config.ts) merges over a hard-coded
   * default block when this key is absent, so legacy preferences.json files
   * keep working unchanged.
   */
  readonly memoryPreflight?: {
    readonly enabled?: boolean;
    /** Back-compat token cap; converted to bytes as `maxTokens * 4`. */
    readonly maxTokens?: number;
    /** Back-compat hot item cap; `hotItemCap` overrides it when set. */
    readonly listCap?: number;
    readonly contentCacheBytes?: number;
    readonly maxBytes?: number;
    readonly hotItemCap?: number;
    readonly warmItemCap?: number;
    readonly warmMinTokenHits?: number;
    readonly selectionTimeBudgetMs?: number;
    readonly includeBodies?: boolean;
  };
}

export type FanoutMode = 'fan-out';

export const FANOUT_MODES: readonly FanoutMode[] = ['fan-out'];

/**
 * narrowed the closed set from `['fan-out','serial']` to `['fan-out']`
 * — stale preferences.json files with `"serial"` must now fail-fast at
 * load (see `preferences-service.ts`) instead of being silently coerced.
 */
export function isFanoutMode(value: unknown): value is FanoutMode {
  return typeof value === 'string' && (FANOUT_MODES as readonly string[]).includes(value);
}

export interface FanoutPreference {
  readonly defaultMode: FanoutMode;
}

export const DEFAULT_PREFERENCES: ProjectPreferences = {
  schema_version: PREFERENCES_SCHEMA_VERSION,
  economyMode: true,
  swarmMode: true,
  uaPrompt: 'unset',
  agentShieldPrompt: 'unset',
  classifyConservatism: 'default',
  classifyRules: {
    feature_threshold_files: 10,
    feature_threshold_lines: 100,
    runtime_clean_grace_hours: 24
  },
  autoCompactProfile: 'standard',
  postEditHook: true,
  subtaskMaxSteps: DEFAULT_SUBTASK_MAX_STEPS,
  subtaskMaxCostUsd: DEFAULT_SUBTASK_MAX_COST_USD,
  swarmSpeculative: {
    enabled: true,
    maxConcurrent: 3,
    minHitRate: 0.5
  },
  loopAutonomousEnabled: false,
  agentShieldEnabled: false,
  fanout: {
    defaultMode: 'fan-out'
  },
  // memory-preflight-config.ts::DEFAULTS. Kept in sync manually because
  // loadPreferences() returns DEFAULT_PREFERENCES verbatim when the on-disk
  // file is absent, and partial overlays rely on memoryPreflight being
  // defined here.
  memoryPreflight: {
    enabled: true,
    maxTokens: 1200,
    listCap: 12,
    contentCacheBytes: 6000,
    // memory-preflight-config.ts::DEFAULTS).
    maxBytes: 4800,
    hotItemCap: 10,
    warmItemCap: 4,
    warmMinTokenHits: 1,
    selectionTimeBudgetMs: 200,
    includeBodies: false
  }
};
