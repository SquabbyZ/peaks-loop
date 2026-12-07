/**
 * `src/services/code-review/ecc-bridge-types.ts`
 *
 * The envelope, detector and render types the ECC code-review bridge shares
 * across its sibling modules. Split out of `ecc-bridge.ts` in the size-debt
 * batch: no type, state string or constant changed.
 */

export type EccViolationKind =
  | 'correctness'
  | 'type-safety'
  | 'error-handling'
  | 'mutation'
  | 'file-size'
  | 'naming'
  | 'dead-code'
  | 'regression'
  | 'contract-drift'
  | 'other';

export interface EccViolation {
  readonly kind: string;
  readonly line: number;
  readonly snippet: string;
  readonly hint: string;
}

export type EccGateAction = 'pass' | 'warn' | 'block';

export interface EccEnvelope {
  readonly passed: boolean;
  readonly violations: ReadonlyArray<EccViolation>;
  readonly gateAction: EccGateAction;
}

/**
 * The real upstream ECC agent name for the code-review role:
 * `~/.peaks/agents/ecc/code-reviewer.md`. Upstream ships `<lang>-reviewer`
 * agents and has NO `code-review.md`, so this is the default the
 * `ready-via-cache` nextActions name when the caller does not pass the
 * output of `resolveMaterializedAgentName(['code-reviewer', 'code-review'])`.
 */
export const DEFAULT_CACHE_ECC_AGENT_NAME = 'code-reviewer';

/**
 * The native (plugin) ECC agent id dispatched through the Agent tool.
 * Verified upstream: the plugin is named `ecc` (`.claude-plugin/plugin.json`,
 * `marketplace.json`) and the agent's frontmatter `name` is `code-reviewer`
 * (`~/.peaks/agents/ecc/code-reviewer.md`), so the composed id is
 * `ecc:code-reviewer`. The previous id composed the OLD repo name
 * (`everything-claude-code`) with a non-existent `code-review` agent, so it
 * matched no registry entry and the native path silently fell through to
 * inline review.
 */
export const DEFAULT_NATIVE_ECC_AGENT_ID = 'ecc:code-reviewer';

/**
 * 6-state ECC detection result:
 *   - `ready`               — ECC plugin is installed and reachable
 *   - `ready-via-cache`     — plugin/agent absent, but the materialized ECC
 *                             review agent (real name `code-reviewer`, NOT
 *                             `code-review`) exists under `~/.peaks/agents/ecc/`;
 *                             dispatch a GENERIC sub-agent with that body
 *   - `plugin-missing`      — `everything-claude-code` not in skill list and no materialized cache
 *   - `agent-missing`       — plugin present but `code-review` agent absent and no materialized cache
 *   - `dispatch-failed`     — Agent tool call threw before returning envelope
 *   - `envelope-malformed`  — returned value failed `isEccEnvelope` validation
 *
 * cache-backed generic agent → inline. The caller (peaks-rd's sub-agent 1
 * contract) inspects `state` and either proceeds with the envelope or records
 * a degradation note in the request artifact body
 * (`code-review-ecc-degraded-to-inline`).
 */
export type EccDetectState =
  | 'ready'
  | 'ready-via-cache'
  | 'plugin-missing'
  | 'agent-missing'
  | 'dispatch-failed'
  | 'envelope-malformed';

export interface EccDetectResult {
  readonly state: EccDetectState;
  readonly pluginInstalled: boolean;
  readonly agentAvailable: boolean;
  readonly warnings: readonly string[];
  readonly nextActions: readonly string[];
}

export type RdCodeReviewVerdict = 'pass' | 'warn' | 'block';

export interface RdCodeReviewDoc {
  /** Full markdown body, ready to write to `rd/code-review.md`. */
  readonly body: string;
  /** Mirror of `gateAction` for the parent RD loop to log/aggregate. */
  readonly verdict: RdCodeReviewVerdict;
  /** Counts per severity bucket — populated only when violations exist. */
  readonly counts: {
    readonly total: number;
    readonly byKind: Readonly<Record<string, number>>;
  };
}
