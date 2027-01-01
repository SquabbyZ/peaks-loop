/**
 *
 * The RD → QA and QA → final-review slice-boundary transitions go
 * through `peaks request transition`. When the active session is in
 * the 0.85–0.95 pre-compact zone (per auto-compact-types.ts), this
 * hook:
 *
 *   1. Detects the zone via the latest `.peaks/_runtime/<sid>/usage.jsonl`
 *      row, OR falls back to `peaks compact suggest --json`.
 *   2. Writes a `context-fill` checkpoint BEFORE the transition so
 *      the post-compact LLM has a deterministic resume surface.
 *   3. Attaches `preCompactCheckpoint: true` to the transition
 *      envelope so the LLM can audit the side-effect.
 *
 * The hook is INVOKED from `src/cli/commands/request-commands.ts`
 * (RD→QA boundary) and from any future QA→final-review boundary. The
 * 0.95 red line is unchanged in THRESHOLD but not in behaviour: the
 * auto-compact orchestrator asks the harness to compact and reports that
 * it is waiting. It does not refuse sub-agent dispatch — peaks-loop has no
 * executor for a running session, so a refusal gated nothing and deadlocked
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tryGetSessionDir } from '../session/getSessionDir.js';
import { writeCheckpoint } from '../session/session-checkpoint-service.js';
import {
  AUTO_COMPACT_PRE_COMPACT_RATIO,
  AUTO_COMPACT_RED_LINE_RATIO
} from '../context/auto-compact-types.js';

export interface PreCompactHookInput {
  readonly projectRoot: string;
  readonly sessionId: string;
  readonly transitionKey: string;
}

export interface PreCompactHookResult {
  readonly triggered: boolean;
  readonly checkpointPath: string | null;
  readonly ratio: number;
  readonly zone: 'none' | 'soft-warn' | 'pre-compact' | 'red-line';
  readonly note: string;
}

interface UsageRow {
  ts?: string;
  tokens?: number;
  toolCalls?: number;
  capacityTokens?: number;
}

const PRE_COMPACT_ZONE: { readonly preCompact: number; readonly redLine: number } = {
  preCompact: AUTO_COMPACT_PRE_COMPACT_RATIO,
  redLine: AUTO_COMPACT_RED_LINE_RATIO
};
const DEFAULT_CAPACITY_TOKENS = 200_000;
const SOFT_WARN_RATIO = 0.5;

function readLatestUsageRow(projectRoot: string, sessionId: string): UsageRow | null {
  // An unresolvable id has no usage row — the same answer as a missing file.
  const resolved = tryGetSessionDir(projectRoot, sessionId);
  if (!resolved.ok) return null;
  const path = join(resolved.dir, 'usage.jsonl');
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

/**
 * Compute the context-fill ratio from a usage row. Defaults to a
 * 200k window when the row is missing capacity. The auto-compact
 * types use a 256KB byte-based estimate; this hook uses a 200k
 * token-based window to match the strategic-compact SKILL.md.
 */
function computeRatio(row: UsageRow | null): {
  ratio: number;
  zone: 'none' | 'soft-warn' | 'pre-compact' | 'red-line';
} {
  if (row === null) return { ratio: 0, zone: 'none' };
  const tokens = typeof row.tokens === 'number' && Number.isFinite(row.tokens) ? row.tokens : 0;
  const capacity =
    typeof row.capacityTokens === 'number' && row.capacityTokens > 0
      ? row.capacityTokens
      : DEFAULT_CAPACITY_TOKENS;
  const ratio = capacity > 0 ? tokens / capacity : 0;
  if (ratio >= PRE_COMPACT_ZONE.redLine) return { ratio, zone: 'red-line' };
  if (ratio >= PRE_COMPACT_ZONE.preCompact) return { ratio, zone: 'pre-compact' };
  if (ratio >= SOFT_WARN_RATIO) return { ratio, zone: 'soft-warn' };
  return { ratio, zone: 'none' };
}

/**
 * Check the pre-compact zone and, if active, write a checkpoint.
 * Returns a result envelope the caller can stitch into the
 * transition response. NEVER throws; returns a `triggered: false`
 * result on any error so the transition itself stays the contract
 * surface.
 */
export function maybePreCompactCheckpoint(input: PreCompactHookInput): PreCompactHookResult {
  try {
    const row = readLatestUsageRow(input.projectRoot, input.sessionId);
    const { ratio, zone } = computeRatio(row);
    if (zone !== 'pre-compact') {
      return {
        triggered: false,
        checkpointPath: null,
        ratio,
        zone,
        note: `ratio=${(ratio * 100).toFixed(1)}% (zone=${zone}); pre-compact hook is in 0.85–0.95 zone only`
      };
    }
    const result = writeCheckpoint(input.projectRoot, {
      sessionId: input.sessionId,
      reason: 'context-fill',
      gitStatus: `preCompactCheckpoint: ${input.transitionKey}`,
      currentPlan: `Slice boundary transition: ${input.transitionKey}`
    });
    return {
      triggered: true,
      checkpointPath: result.path,
      ratio,
      zone,
      note: `Pre-compact checkpoint written at ratio=${(ratio * 100).toFixed(1)}% (zone=pre-compact). The LLM is still the decision-maker; the transition will proceed.`
    };
  } catch (error) {
    return {
      triggered: false,
      checkpointPath: null,
      ratio: 0,
      zone: 'none',
      note: `pre-compact hook failed: ${(error as Error).message ?? String(error)}`
    };
  }
}
