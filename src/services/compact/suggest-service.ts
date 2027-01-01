/**
 * `peaks compact suggest` — strategic-compact service layer.
 *
 * Mirrors the ECC `suggest-compact.js` PreToolUse hook's two-signal
 * suggestion logic but as a deterministic, machine-enforced CLI
 * primitive. Two signals:
 *
 *   1. Context size (primary) — read latest usage row from
 *      `.peaks/_runtime/<sid>/usage.jsonl`. Suggest at
 *      COMPACT_CONTEXT_THRESHOLD (default 160k on 200k window, 250k
 *      on 1M window) and re-remind every COMPACT_CONTEXT_INTERVAL
 *      tokens (default 60k). A 1M window is detected when observed
 *      tokens exceed 200k AND the `modelKind: '1m'` marker is on
 *      the latest usage row, or when PEAKS_MODEL_KIND=1m is set.
 *
 *   2. Tool-call count (secondary) — read latest tool-call counter
 *      from the same usage.jsonl. Suggest at COMPACT_THRESHOLD
 *      (default 50) and re-remind every 25 calls.
 *
 * If usage.jsonl is absent (no peaks-loop session yet), fall back to
 * PEAKS_CONTEXT_TOKENS / PEAKS_TOOL_CALLS env vars. If neither signal
 * is available, the primitive returns `shouldSuggest: false` and a
 * `dataUnavailable: true` flag — never throws.
 */
import {
  lookupPhaseTransition,
  buildSuggestedCompactMessage,
  SURVIVAL_TABLE,
  type Phase,
  type Severity
} from './decision-tables.js';
import {
  DEFAULT_TOOL_CALL_THRESHOLD,
  DEFAULT_CONTEXT_THRESHOLD_200K,
  DEFAULT_CONTEXT_THRESHOLD_1M,
  DEFAULT_CONTEXT_INTERVAL,
  type SuggestOptions,
  type SuggestResult,
  type DryRunOptions,
  type DryRunResult
} from './suggest-types.js';
import {
  detectWindowKind,
  evaluateSuggestion,
  parseIntEnv,
  readSignals
} from './suggest-service-signals.js';

/** Snapshot of the survival table for the dry-run envelope. */
const SURVIVAL_TABLE_PERSISTS = SURVIVAL_TABLE.persists;
const SURVIVAL_TABLE_LOST = SURVIVAL_TABLE.lost;
const ONE_M_WINDOW_TOKENS = 1_000_000;
const DEFAULT_WINDOW_TOKENS = 200_000;

export function suggestCompact(options: SuggestOptions): SuggestResult {
  const env = options.env ?? process.env;
  const contextThreshold = parseIntEnv(env, 'COMPACT_CONTEXT_THRESHOLD', 0);
  const contextInterval = parseIntEnv(env, 'COMPACT_CONTEXT_INTERVAL', DEFAULT_CONTEXT_INTERVAL);
  const toolCallThreshold = parseIntEnv(env, 'COMPACT_THRESHOLD', DEFAULT_TOOL_CALL_THRESHOLD);

  const { tokensUsed, toolCalls, modelKind, source } = readSignals(options, env);

  const windowKind = detectWindowKind(env, tokensUsed, modelKind);
  const windowCapacity = windowKind === '1m' ? ONE_M_WINDOW_TOKENS : DEFAULT_WINDOW_TOKENS;
  const effectiveContextThreshold =
    contextThreshold > 0
      ? contextThreshold
      : windowKind === '1m'
        ? DEFAULT_CONTEXT_THRESHOLD_1M
        : DEFAULT_CONTEXT_THRESHOLD_200K;
  const ratio = windowCapacity > 0 ? tokensUsed / windowCapacity : 0;

  const dataUnavailable = tokensUsed === 0 && toolCalls === 0;

  const { shouldSuggest, reason } = evaluateSuggestion({
    dataUnavailable,
    contextThreshold,
    tokensUsed,
    effectiveContextThreshold,
    windowKind,
    toolCalls,
    toolCallThreshold
  });

  return {
    shouldSuggest,
    reason,
    ratio,
    windowKind,
    tokensUsed,
    toolCalls,
    thresholds: {
      contextTokens: effectiveContextThreshold,
      contextInterval,
      toolCalls: toolCallThreshold
    },
    dataUnavailable,
    source
  };
}

export function dryRunCompact(options: DryRunOptions): DryRunResult {
  const suggest = suggestCompact({
    projectRoot: options.projectRoot,
    sessionId: options.sessionId,
    ...(options.env !== undefined ? { env: options.env } : {})
  });
  const hasPhase = options.from !== undefined && options.to !== undefined;
  const recommend = hasPhase
    ? buildRecommendEnvelope(options.from, options.to)
    : {
        from: null,
        to: null,
        shouldCompact: false,
        severity: null,
        rationale: null,
        suggestedMessage: null
      };
  // Action threshold: either suggest-signal OR recommend=yes. The LLM
  // is the final arbiter; the primitive just surfaces the composite
  // signal.
  const action: 'compact' | 'skip' =
    suggest.shouldSuggest || recommend.shouldCompact ? 'compact' : 'skip';
  return {
    action,
    suggest,
    recommend,
    survival: { persists: SURVIVAL_TABLE_PERSISTS, lost: SURVIVAL_TABLE_LOST }
  };
}

function buildRecommendEnvelope(
  from: Phase,
  to: Phase
): {
  from: Phase;
  to: Phase;
  shouldCompact: boolean;
  severity: Severity;
  rationale: string;
  suggestedMessage: string;
} {
  const lookup = lookupPhaseTransition(from, to);
  const shouldCompact = lookup.severity === 'yes' || lookup.severity === 'maybe';
  return {
    from,
    to,
    shouldCompact,
    severity: lookup.severity,
    rationale: lookup.rationale,
    suggestedMessage: buildSuggestedCompactMessage(from, to, lookup.severity)
  };
}

export function buildRecommendEnvelopePure(
  from: Phase,
  to: Phase
): {
  from: Phase;
  to: Phase;
  shouldCompact: boolean;
  severity: Severity;
  rationale: string;
  suggestedMessage: string;
} {
  return buildRecommendEnvelope(from, to);
}

// Re-export phase primitives for callers that don't want to traverse
// decision-tables. The CLI command file imports `isPhase` from here
// to keep the validation path co-located with the recommend envelope
// builder.
export {
  PHASE_TRANSITIONS,
  lookupPhaseTransition,
  buildSuggestedCompactMessage,
  PHASES,
  isPhase,
  SURVIVAL_TABLE
} from './decision-tables.js';
export type { Phase, Severity } from './decision-tables.js';

// The public types and default thresholds live in suggest-types.ts; they are
// re-exported here so importers keep using this same path.
export {
  DEFAULT_TOOL_CALL_THRESHOLD,
  TOOL_CALL_REMIND_STEP,
  DEFAULT_CONTEXT_THRESHOLD_200K,
  DEFAULT_CONTEXT_THRESHOLD_1M,
  DEFAULT_CONTEXT_INTERVAL
} from './suggest-types.js';
export type {
  WindowKind,
  SuggestOptions,
  SuggestResult,
  DryRunOptions,
  DryRunResult
} from './suggest-types.js';
