/**
 * Everything-Claude-Code (ECC) code-review bridge — adapter that
 * takes the ECC `code-review` agent's structured envelope
 * (`{ passed, violations[], gateAction }`) and renders it into the
 * `rd/code-review.md` markdown format that `peaks request transition`
 * Gate B3 already reads (`mustContain: ['## Findings', 'CRITICAL']`).
 *
 * ECC is the in-skill agent option and the production Gate B3 path.
 *
 * === Why a bridge (not a direct swap) ===
 *
 * `peaks-rd/references/parallel-review-fanout.md` sub-agent 1 has a
 * hard contract: write `rd/code-review.md` with sections
 * `Summary / Findings / Required Fixes / Recommended / Verdict`.
 * The CLI gate at `rd:qa-handoff` enforces `mustContain: ['## Findings',
 * 'CRITICAL']` and refuses the transition otherwise. ECC's structured
 * envelope does not match that shape — it returns `{ passed, violations,
 * gateAction }`. Hence the bridge: render the envelope into the
 * canonical markdown shape, so ECC and the legacy inline reviewer
 * share the same downstream contract.
 *
 * === Why no `peaksConfig.ecc.*` block ===
 *
 * ECC ships as the `ecc-universal` npm package — the same repository as
 * github.com/affaan-m/ECC — and peaks-loop depends on it, so the agents are read
 * from that dependency, not downloaded. ECC may ALSO be present as the
 * `everything-claude-code` Claude Code plugin, the native path `detectEcc`
 * prefers. Either way peaks-loop writes and reads no LLM endpoint config for ECC;
 * add a `peaksConfig.ecc.*` block only when a release actually needs one.
 *
 * === Source: peaks-rd/references/parallel-review-fanout.md ===
 *
 * Sub-agent 1 contract (Tier 7 v2.11.0): the parent RD loop calls
 * `Agent({ subagent_type: 'ecc:code-reviewer', ... })`
 * with the diff + handoff in scope, receives the structured envelope,
 * then runs `adaptEccEnvelopeToRdCodeReview(env, { rid, generatedAt })`
 * and writes the resulting body to
 * `.peaks/_runtime/<sessionId>/rd/code-review.md`.
 *
 * The types, renderer and cache-backed prompt live in the sibling
 * `ecc-bridge-{types,render,prompt}.ts` modules; this file keeps the detector
 * and the single-call orchestrator and re-exports the rest unchanged.
 */
import {
  DEFAULT_CACHE_ECC_AGENT_NAME,
  DEFAULT_NATIVE_ECC_AGENT_ID,
  type EccDetectResult,
  type EccEnvelope,
  type RdCodeReviewDoc
} from './ecc-bridge-types.js';
import { adaptEccEnvelopeToRdCodeReview, isEccEnvelope } from './ecc-bridge-render.js';

export type {
  EccViolationKind,
  EccViolation,
  EccGateAction,
  EccEnvelope,
  EccDetectState,
  EccDetectResult,
  RdCodeReviewVerdict,
  RdCodeReviewDoc
} from './ecc-bridge-types.js';
export { DEFAULT_CACHE_ECC_AGENT_NAME, DEFAULT_NATIVE_ECC_AGENT_ID } from './ecc-bridge-types.js';
export { isEccEnvelope, adaptEccEnvelopeToRdCodeReview } from './ecc-bridge-render.js';
export { ECC_OUTPUT_CONTRACT, buildCacheBackedEccPrompt } from './ecc-bridge-prompt.js';

/** Materialized path hint for the cache-backed agent, e.g. `~/.peaks/agents/ecc/code-reviewer.md`. */
function materializedAgentPath(name: string | undefined): string {
  const resolved = name !== undefined && name.length > 0 ? name : DEFAULT_CACHE_ECC_AGENT_NAME;
  return `~/.peaks/agents/ecc/${resolved}.md`;
}

/**
 * 6-state detector — mirrors `detectOcr`'s shape (state enum + warnings
 * + nextActions). The caller passes in the result of its own probe:
 *
 * - `pluginInstalled`: did the skill list scan find `everything-claude-code`?
 * - `agentAvailable`: did the Agent tool say `code-review` is registered?
 * - `cacheAgentAvailable`: does the resolved materialized agent exist
 *   (`~/.peaks/agents/ecc/<cacheAgentName>.md`, default `code-reviewer`)?
 * - `dispatchError`: optional — the Agent tool threw before returning.
 * - `envelope`: optional — what came back (if anything).
 *
 * The detector never blocks: when the state is not dispatchable
 * (`ready` / `ready-via-cache`), the parent RD loop records a
 * `code-review-ecc-degraded-to-inline` note and falls back to inline
 * review. This matches `detectOcr`'s soft-fail policy.
 *
 * Backward compat: the native id is `DEFAULT_NATIVE_ECC_AGENT_ID`
 * (`ecc:code-reviewer` — plugin `ecc`, agent `code-reviewer`). A registry
 * that still exposes the OLD `everything-claude-code` plugin id will not
 * match it, so the operator should pin the id explicitly. peaks-loop
 * cannot enumerate the user's plugin registry: detection stays
 * caller-supplied (`pluginInstalled` / `agentAvailable`), never probed here.
 */
export function detectEcc(input: {
  readonly pluginInstalled: boolean;
  readonly agentAvailable: boolean;
  /**
   * Did the caller find the materialized review agent (written by
   * `peaks ecc install` / `materializeEccAgents`) under `~/.peaks/agents/ecc/`?
   * When true and the native plugin path is unavailable, `state` becomes
   * `ready-via-cache` so the RD loop can dispatch a generic sub-agent with
   * the materialized body.
   */
  readonly cacheAgentAvailable?: boolean;
  /**
   * Resolved materialized agent name — pass
   * `resolveMaterializedAgentName(['code-reviewer', 'code-review'])` from
   * `peaks-loop-mut`. Defaults to `code-reviewer` (the real upstream name);
   * upstream has no `code-review.md`.
   */
  readonly cacheAgentName?: string;
  readonly dispatchError?: unknown;
  readonly envelope?: unknown;
}): EccDetectResult {
  const cacheAgentAvailable = input.cacheAgentAvailable === true;
  const cacheAgentPath = materializedAgentPath(input.cacheAgentName);

  if (!input.pluginInstalled) {
    return cacheAgentAvailable ? pluginMissingWithCache(cacheAgentPath) : pluginMissing();
  }

  if (!input.agentAvailable) {
    return cacheAgentAvailable ? agentMissingWithCache(cacheAgentPath) : agentMissing();
  }

  if (input.dispatchError !== undefined) {
    return dispatchFailed(input.dispatchError);
  }

  if (input.envelope !== undefined && !isEccEnvelope(input.envelope)) {
    return envelopeMalformed();
  }

  return {
    state: 'ready',
    pluginInstalled: true,
    agentAvailable: true,
    warnings: [],
    nextActions: []
  };
}

/** `plugin-missing` with a materialized cache agent available. */
function pluginMissingWithCache(cacheAgentPath: string): EccDetectResult {
  return {
    state: 'ready-via-cache',
    pluginInstalled: false,
    agentAvailable: false,
    warnings: [
      'ECC Claude Code plugin is not installed; using the cache-backed generic agent instead.'
    ],
    nextActions: [
      `Dispatch a generic sub-agent with the body of \`${cacheAgentPath}\` (see \`buildCacheBackedEccPrompt\`).`,
      'Refresh the materialized copy with `peaks ecc install`.',
      'Install the `ecc` plugin for the native path (optional; native plugin → cache-backed → inline).'
    ]
  };
}

/** `plugin-missing` with no cache agent. */
function pluginMissing(): EccDetectResult {
  return {
    state: 'plugin-missing',
    pluginInstalled: false,
    agentAvailable: false,
    warnings: [],
    nextActions: [
      'Install the `ecc` plugin (Claude Code marketplace).',
      'Or run `peaks ecc install` to populate the cache-backed generic agent path.',
      'Until one of the two is available, peaks-rd falls back to inline code review (degradation note: code-review-ecc-degraded-to-inline).'
    ]
  };
}

/** `agent-missing` with a materialized cache agent available. */
function agentMissingWithCache(cacheAgentPath: string): EccDetectResult {
  return {
    state: 'ready-via-cache',
    pluginInstalled: true,
    agentAvailable: false,
    warnings: [
      '`ecc` is installed but its `code-reviewer` agent is not registered; using the cache-backed generic agent instead.'
    ],
    nextActions: [
      `Dispatch a generic sub-agent with the body of \`${cacheAgentPath}\` (see \`buildCacheBackedEccPrompt\`).`,
      'Verify the plugin is enabled in your Claude Code settings (MCP servers / agent registry) to restore the native path.'
    ]
  };
}

/** `agent-missing` with no cache agent. */
function agentMissing(): EccDetectResult {
  return {
    state: 'agent-missing',
    pluginInstalled: true,
    agentAvailable: false,
    warnings: ['`ecc` is installed but its `code-reviewer` agent is not registered.'],
    nextActions: [
      'Verify the plugin is enabled in your Claude Code settings (MCP servers / agent registry).',
      `If your registry still exposes the old \`everything-claude-code\` plugin id, pin the native agent id explicitly (\`${DEFAULT_NATIVE_ECC_AGENT_ID}\`) instead of relying on detection.`,
      'Or run `peaks ecc install` to populate the cache-backed generic agent path.',
      'Until resolved, peaks-rd falls back to inline code review.'
    ]
  };
}

/** Render a dispatch failure without letting an object become `[object Object]`. */
function formatDispatchError(value: unknown): string {
  if (value instanceof Error) return value.message;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  try {
    const json: string | undefined = JSON.stringify(value);
    return json ?? 'unknown error';
  } catch {
    // Circular or otherwise unserializable — fall through to the placeholder.
    return 'unknown error';
  }
}

/** `dispatch-failed`. */
function dispatchFailed(dispatchError: unknown): EccDetectResult {
  return {
    state: 'dispatch-failed',
    pluginInstalled: true,
    agentAvailable: true,
    warnings: [`Agent dispatch failed: ${formatDispatchError(dispatchError)}`],
    nextActions: [
      'Inspect the agent registry logs for the failure cause.',
      'peaks-rd falls back to inline code review (degradation note: code-review-ecc-degraded-to-inline).'
    ]
  };
}

/** `envelope-malformed`. */
function envelopeMalformed(): EccDetectResult {
  return {
    state: 'envelope-malformed',
    pluginInstalled: true,
    agentAvailable: true,
    warnings: [
      'ECC `code-review` agent returned a value that failed envelope validation (expected { passed, violations, gateAction }).'
    ],
    nextActions: [
      'Verify the ECC plugin version is compatible with peaks-loop 2.11.0+ (this bridge).',
      'If the envelope shape is intentionally different, file a bug at the peaks-loop repo.'
    ]
  };
}

/**
 * Convenience: run `detectEcc` and `adaptEccEnvelopeToRdCodeReview`
 * in one call. The parent RD loop calls this after the Agent tool
 * returns. When `detectEcc` returns a non-dispatchable state
 * (`plugin-missing` / `agent-missing` / `dispatch-failed` /
 * `envelope-malformed`), the caller should NOT call
 * `adaptEccEnvelopeToRdCodeReview` — fall back to inline review instead.
 *
 * Both `ready` (native plugin) and `ready-via-cache` (materialized generic
 * agent) adapt the envelope through the SAME bridge.
 */
export function runEccCodeReview(input: {
  readonly rid: string;
  readonly generatedAt: string;
  readonly pluginInstalled: boolean;
  readonly agentAvailable: boolean;
  readonly cacheAgentAvailable?: boolean;
  /** Resolved materialized agent name (see `detectEcc`); defaults to `code-reviewer`. */
  readonly cacheAgentName?: string;
  readonly dispatchError?: unknown;
  readonly envelope?: unknown;
}): { detect: EccDetectResult; doc: RdCodeReviewDoc | null } {
  const detect = detectEcc(input);
  const dispatchable = detect.state === 'ready' || detect.state === 'ready-via-cache';
  if (!dispatchable || input.envelope === undefined) {
    return { detect, doc: null };
  }
  // A dispatchable state implies input.envelope passed isEccEnvelope; the runtime
  // type is therefore EccEnvelope, not `unknown`. Cast is justified by detect's contract.
  const env = input.envelope as EccEnvelope;
  return {
    detect,
    doc: adaptEccEnvelopeToRdCodeReview(env, { rid: input.rid, generatedAt: input.generatedAt })
  };
}
