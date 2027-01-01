/**
 * Signal collection for `peaks compact suggest` — reads the latest usage row
 * (or env-var fallbacks) and evaluates the two-signal suggestion rule.
 *
 * Extracted from `suggest-service.ts` to keep that module under the
 * 300-line cap; the suggestion envelope itself is unchanged.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tryGetSessionDir } from '../session/getSessionDir.js';
import {
  DEFAULT_CONTEXT_THRESHOLD_200K,
  type SuggestOptions,
  type UsageRow,
  type WindowKind
} from './suggest-types.js';

export type UsageSignals = {
  tokensUsed: number;
  toolCalls: number;
  modelKind: string | undefined;
  source: 'usage-jsonl' | 'env-vars' | 'none';
};

export function readLatestUsageRow(projectRoot: string, sessionId: string): UsageRow | null {
  // Total by contract — "never throws" is this module's documented surface —
  // so an id that cannot name a session dir reads as "no usage row", which is
  // the same answer an absent file gets.
  const sessionDir = tryGetSessionDir(projectRoot, sessionId);
  if (!sessionDir.ok) return null;
  const path = join(sessionDir.dir, 'usage.jsonl');
  if (!existsSync(path)) return null;
  try {
    const raw = readFileSync(path, 'utf8');
    const lines = raw.split(/\r?\n/).filter((l) => l.length > 0);
    if (lines.length === 0) return null;
    const last = lines[lines.length - 1];
    if (last === undefined) return null;
    return JSON.parse(last) as UsageRow;
  } catch (error: unknown) {
    // Missing or malformed usage row: treat as absent.
    void error;
    return null;
  }
}

export function parseIntEnv(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key];
  if (typeof raw !== 'string' || raw.length === 0) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function detectWindowKind(
  env: NodeJS.ProcessEnv,
  observedTokens: number,
  rowModelKind: string | undefined
): WindowKind {
  if (rowModelKind === '1m') return '1m';
  if (env['PEAKS_MODEL_KIND'] === '1m') return '1m';
  // Heuristic from SKILL.md: a `[1m]` model marker OR observed tokens
  // already exceed the 200k window. We use observed as the second
  // signal only.
  if (observedTokens > DEFAULT_CONTEXT_THRESHOLD_200K) return '1m';
  return '200k';
}

function finiteOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function readEnvCount(env: NodeJS.ProcessEnv, key: string): number | null {
  const raw = env[key];
  if (typeof raw !== 'string' || raw.length === 0) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function readSignals(options: SuggestOptions, env: NodeJS.ProcessEnv): UsageSignals {
  if (options.sessionId !== null) {
    const row = readLatestUsageRow(options.projectRoot, options.sessionId);
    if (row !== null) {
      return {
        tokensUsed: finiteOrZero(row.tokens),
        toolCalls: finiteOrZero(row.toolCalls),
        modelKind: typeof row.modelKind === 'string' ? row.modelKind : undefined,
        source: 'usage-jsonl'
      };
    }
  }

  let tokensUsed = 0;
  let toolCalls = 0;
  let source: UsageSignals['source'] = 'none';
  const parsedTokens = readEnvCount(env, 'PEAKS_CONTEXT_TOKENS');
  if (parsedTokens !== null) {
    tokensUsed = parsedTokens;
    source = 'env-vars';
  }
  const parsedCalls = readEnvCount(env, 'PEAKS_TOOL_CALLS');
  if (parsedCalls !== null) {
    toolCalls = parsedCalls;
    source = 'env-vars';
  }

  return { tokensUsed, toolCalls, modelKind: undefined, source };
}

// Two-signal suggestion. The context signal is primary: the LLM gets a real
// "/compact" recommendation only when context-size OR tool-count crosses the
// threshold AND we have non-zero data.
export function evaluateSuggestion(input: {
  dataUnavailable: boolean;
  contextThreshold: number;
  tokensUsed: number;
  effectiveContextThreshold: number;
  windowKind: WindowKind;
  toolCalls: number;
  toolCallThreshold: number;
}): { shouldSuggest: boolean; reason: string } {
  if (input.dataUnavailable) return { shouldSuggest: false, reason: 'below-threshold' };
  if (input.contextThreshold !== 0 && input.tokensUsed >= input.effectiveContextThreshold) {
    const overBy = input.tokensUsed - input.effectiveContextThreshold;
    return {
      shouldSuggest: true,
      reason: `context >= ${input.effectiveContextThreshold} on ${input.windowKind} window (over by ${overBy} tokens)`
    };
  }
  if (input.toolCalls >= input.toolCallThreshold) {
    return {
      shouldSuggest: true,
      reason: `tool-calls >= ${input.toolCallThreshold} (count=${input.toolCalls})`
    };
  }
  return { shouldSuggest: false, reason: 'below-threshold' };
}
