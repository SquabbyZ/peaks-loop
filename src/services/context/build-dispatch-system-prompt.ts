/**
 * buildDispatchSystemPrompt — pure-function prompt composer for sub-agent dispatch.
 *
 * dispatch flow (`src/cli/commands/dispatch-commands.ts`) calls
 * `MemoryPreflightService.fetchBlock` and feeds the result into this builder
 * so the memory block, when available, is prepended BEFORE the task brief.
 *
 * Keeping the builder a pure function (no IO) makes the three acceptance
 * cases easy to test in isolation:
 *   1. returns the original prompt (sans memory block) when unavailable
 *   2. prepends the memory block when available
 *   3. never pushes the memory block below the task brief
 */
import type { MemoryPreflightResult } from './memory-preflight-service.js';
import type { ContextPercentProbe } from './auto-compact-types.js';
import { formatTestToolDetection } from '../dispatch/test-tool-detection.js';
import { dispatchRoleBlockPolicy } from './dispatch-role-blocks.js';
import {
  L1_WORKTREE_GOVERNANCE_BLOCK,
  LIFECYCLE_RULES,
  REPORT_CAP_BLOCK
} from './dispatch-prompt-blocks.js';
import {
  renderCapsulePointer,
  renderCodegraphBlock,
  renderEccCodingBlock,
  renderFactForceGateBlock,
  renderFreshContextBlock,
  renderProjectStackBlock
} from './dispatch-prompt-renderers.js';

const RED_LINE_RATIO = 0.95;
const PRE_COMPACT_RATIO = 0.85;
const SOFT_WARN_RATIO = 0.5;

export interface DispatchPromptInput {
  taskTitle: string;
  taskBody: string;
  memoryBlock: MemoryPreflightResult;
  /**
   * F6: the role this prompt is dispatched for. When provided, static blocks
   * that role never acts on are omitted (a document-only role carries no test
   * scope and no worktree section). When omitted — the batch builders and every
   * legacy caller — the full boilerplate is emitted byte-identically.
   */
  role?: string;
  /**
   * context-fill probe. When provided, the composer prepends
   * a `## Context window` block with the authoritative ratio so
   * the dispatched sub-agent does NOT estimate context from
   * message length. The ratio comes from the IDE adapter's
   * `compact` env-var / statusline (token-counted), NOT from
   * a byte-counted estimate.
   */
  contextProbe?: ContextPercentProbe | null;
  /**
   * `## Codegraph structure` markdown block, read from the codegraph
   * index BEFORE the RD sub-agent's task body is composed so the RD
   * plans against real module/file topology, not LLM memory.
   *
   * - `undefined` → no codegraph block (legacy callers unchanged).
   * - `null` → codegraph was attempted and no reason was obtained; the
   *   composer renders the fallback that SAYS the reason is missing.
   * - `string` → the structure block, or the preflight's failure NOTE when the
   *   index could not be read — the composer turns the note into an unavailable
   *   block that QUOTES it, so the reason cannot be dropped on its own.
   */
  codegraphBlock?: string | null;
  /**
   * `## Project stack` markdown block, rendered from the detected
   * project context (component library + CSS framework + build tool) by
   * the dispatch site BEFORE the sub-agent's task body is composed so
   * the RD/UI sub-agent sees the library-first directive in-context.
   *
   * - `undefined` → no project-stack block (legacy callers unchanged).
   * - `null` → the project has no detected component library; the
   *   composer renders nothing (byte-identical degradation).
   * - `string` → the block, rendered verbatim between the codegraph
   *   block and the memory/task content.
   */
  projectStackBlock?: string | null;
  /**
   * `## ECC coding capabilities (auto-selected)` markdown block, rendered from
   * the detected language/framework capabilities of the project by the dispatch
   * site for rd/ui. `undefined` / `null` / empty → no block (legacy prompt
   * stays byte-identical); a non-empty string renders verbatim between the
   * project-stack block and the fresh-context block.
   */
  eccCodingBlock?: string | null;
  /**
   * `## Fresh context` block (≤5 binding directives from a Context7 →
   * WebSearch preflight), read from `.peaks/_runtime/<sessionId>/fresh-context.md`.
   *
   * - `undefined` → no fresh-context block (legacy callers unchanged).
   * - `null` → the block is unavailable (missing file / no `## Fresh context`
   *   heading); the composer renders nothing (byte-identical degradation).
   * - `string` → the block, rendered verbatim after the project-stack block
   *   and before the memory/task content.
   */
  freshContextBlock?: string | null;
  /**
   * published by the orchestrator through `peaks sub-agent share`.
   *
   * - `undefined` / `null` → no capsule pointer, no precedence line
   *   (byte-identical legacy prompt).
   * - `{ batchId, key, bytes }` → a `shared-read` pointer plus the
   *   mandatory precedence line: the capsule is ADVISORY BACKGROUND only
   *   and the task spec wins on conflict. Nothing the sub-agent must act
   *   on may live only in the capsule.
   */
  capsule?: { readonly batchId: string; readonly key: string; readonly bytes: number } | null;
}

/**
 * Compose the system-prompt body for a sub-agent dispatch.
 *
 * Detection injection — ONE unified block for every role, prepended first.
 * Callers MUST NOT prepend `formatTestToolDetection()` themselves or the
 * block is injected twice.
 *
 * controller brief): when the memory block is unavailable, the composed body is
 * exactly `formatTestToolDetection() + "\n\n" + L1 + "\n" + LIFECYCLE +
 * "\n" + REPORT_CAP + "\n" + FACT_FORCE_GATE + "\n" + contextBlock + taskBody`, so the unavailable
 * branch MUST return `taskBody` unwrapped (NOT a `# title\n\n` wrap).
 * (REPORT_CAP joined the stable prefix in slice
 * The contract holds for callers that do not pass `codegraphBlock` (all
 * codegraph structure block (or its fail-soft unavailable note) for RD
 * dispatches between the context window and the memory/task content.
 *
 * Available branch prepends the memory block before the `## Task` heading so
 * `## Project memory …` always sits above the task brief (never pushed below
 * it).
 *
 * governance block BEFORE the memory block / task body. The block is the
 * first thing the dispatched sub-agent sees, so the superpowers-chain
 * refusal is in scope before any task-specific prose arrives.
 */
export function buildDispatchSystemPrompt(input: DispatchPromptInput): string {
  const {
    taskBody,
    memoryBlock,
    role,
    contextProbe,
    codegraphBlock,
    projectStackBlock,
    eccCodingBlock,
    freshContextBlock,
    capsule
  } = input;
  const policy = dispatchRoleBlockPolicy(role);
  // The composer owns the injection so callers MUST NOT prepend
  // `formatTestToolDetection()` themselves (double injection). F6: a
  // document-only role omits the blocks it never acts on.
  const testToolText = policy.testTool ? `${formatTestToolDetection()}\n\n` : '';
  const worktreeText = policy.worktreeL1 ? `${L1_WORKTREE_GOVERNANCE_BLOCK}\n` : '';
  const factForceGateText = policy.factForceGate ? renderFactForceGateBlock() : '';
  const contextBlock = renderContextBlock(contextProbe ?? null);
  const codegraphText = renderCodegraphBlock(codegraphBlock);
  const projectStackText = renderProjectStackBlock(projectStackBlock);
  const eccCodingText = renderEccCodingBlock(eccCodingBlock);
  const freshContextText = renderFreshContextBlock(freshContextBlock);
  const capsuleText = renderCapsulePointer(capsule);
  if (memoryBlock.available === true && typeof memoryBlock.block === 'string') {
    return `${testToolText}${worktreeText}${LIFECYCLE_RULES}\n${REPORT_CAP_BLOCK}\n${factForceGateText}${contextBlock}${codegraphText}${projectStackText}${eccCodingText}${freshContextText}${capsuleText}${memoryBlock.block}\n## Task\n${taskBody}`;
  }
  return `${testToolText}${worktreeText}${LIFECYCLE_RULES}\n${REPORT_CAP_BLOCK}\n${factForceGateText}${contextBlock}${codegraphText}${projectStackText}${eccCodingText}${freshContextText}${capsuleText}${taskBody}`;
}

/**
 * `## Context window` block with the authoritative ratio so the
 * dispatched sub-agent does not estimate from message length.
 *
 * The probe is a token-counted value (from the IDE adapter's
 * `compact` env-var or statusline). The block also includes a
 * hard rule: "do not estimate context yourself; trust this
 * number" — the LLM's char/4 estimate diverges from peaks'
 * token-counted value by 2-4x, and trusting the LLM's
 * self-estimate causes false-positive "context too low" reports
 * at 60%+ free.
 *
 * When the probe is null (e.g. the orchestrator did not run
 * the context probe before dispatch), the block instructs
 * the sub-agent to call `peaks code context-now` itself
 * before declaring context pressure.
 */
function renderContextBlock(probe: ContextPercentProbe | null): string {
  if (probe !== null && probe !== undefined) {
    const usedPct = (probe.ratio * 100).toFixed(1);
    const freePct = ((1 - probe.ratio) * 100).toFixed(1);
    const action =
      probe.ratio >= RED_LINE_RATIO
        ? 'RED-LINE — call `peaks code auto-compact` immediately.'
        : probe.ratio >= PRE_COMPACT_RATIO
          ? 'pre-compact zone — consider running `peaks code auto-compact` proactively.'
          : probe.ratio >= SOFT_WARN_RATIO
            ? 'soft-warn zone — continue working; the next dispatch will re-check.'
            : 'plenty of room — continue without compacting.';
    return `## Context window (authoritative — do NOT estimate yourself)

Context **${usedPct}% used** (${freePct}% free), token-counted by the IDE adapter's statusline (source: \`${probe.source}\`, IDE: \`${probe.ide}\`). This is the SAME value \`peaks code context-now\` returns — trust it; never derive a percentage from message length (char/4 diverges 2-4x and has caused false "context too low" reports at ${freePct}%+ free).

**Action:** ${action}

Before telling the parent "context pressure" or "context too low", re-run \`peaks code context-now\` and compare its \`ratio\` to the number above. Report pressure ONLY if it returns \`verdict: red-line\` or \`action: auto-compact-now\`.

`;
  }
  return `## Context window (no probe available)

No context-fill probe was captured before this dispatch. To evaluate context pressure, run \`peaks code context-now --project <root>\` and trust its \`ratio\` field. Do not estimate from message length.

`;
}

export {
  dispatchRoleBlockPolicy,
  UNIVERSAL_BLOCK_HEADINGS,
  type DispatchRoleBlockPolicy
} from './dispatch-role-blocks.js';

export { BINDING_RULE_TOKENS, missingRuleTokens } from './dispatch-binding-tokens.js';

/**
 * The runner-direct-path tokens: the scope requirement; the whole-tree tier by ALL THREE of its
 * members (both guard directories and the root selector); the PRINCIPLE they are the mechanism
 * for; the two direct paths the block names (`peaks test --json` to introspect, PB-5 = the
 * repo-defined `test` / `test:*` scripts that are NOT gated); and the quality guidance that must
 * survive compression — never assume a runner without asking; prefer `peaks test <file>`.
 */
export const TEST_RUNNER_RULE_TOKENS: readonly string[] = [
  '`./node_modules/.bin/vitest run`',
  'PB-5',
  '`peaks test --json`',
  'ask the user before assuming a runner',
  '(Windows-aware)',
  'subject is the tree, not one file, is in scope for every slice',
  '`tests/unit/standards`',
  '`tests/unit/lint`',
  '`tests/unit/*.test.ts`'
] as const;

export {
  CODEGRAPH_UNAVAILABLE_BLOCK,
  FACT_FORCE_GATE_BLOCK,
  L1_WORKTREE_GOVERNANCE_BLOCK,
  LIFECYCLE_RULES,
  REPORT_CAP_BLOCK
} from './dispatch-prompt-blocks.js';

export { renderFactForceGateBlock } from './dispatch-prompt-renderers.js';
