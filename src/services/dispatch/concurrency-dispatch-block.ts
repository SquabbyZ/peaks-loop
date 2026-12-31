/**
 * The concurrency rule block, machine-injected into every sub-agent dispatch
 * prompt by both dispatch chokepoints:
 *
 * - single dispatch: `src/cli/commands/dispatch-effective-prompt.ts`
 * - DAG dispatch: `src/services/code/dag-orchestrator-prompt.ts` (all prompt
 *   branches) and `src/cli/commands/dispatch-dag-runners.ts` (handoff prompts)
 *
 * Why this module exists: the concurrency rule travels inside the peaks-*
 * SKILL.md files, so a sub-agent dispatched without an active skill never sees
 * it and defaults to one serial Bash tool call per check. Machine injection
 * mirrors the Karpathy and Test Tool Detection block precedent: a static
 * constant, a pure byte-idempotent `ensure` helper, and a pinned presence
 * check.
 *
 * Why a static constant (not a per-call read of `config/skill-blocks/
 * concurrency.md`): dispatch is a hot path, and the installed bundle may lack
 * the skill tree. The wording and the measured numbers match bullet 2 of that
 * file, and `tests/unit/services/dispatch/concurrency-dispatch-block.test.ts`
 * pins both.
 */

/**
 * The canonical block, verbatim, including its trailing newline. Written in
 * English and kept short: two rules and the measurement that justifies them.
 */
export const CONCURRENCY_DISPATCH_BLOCK = `## Concurrency — sub-agent rule

- Run every command through ONE \`peaks exec\` manifest — a single command or several: write the manifest and call \`peaks exec --manifest <file> --json\` instead of a Bash tool call; independent tasks run in parallel (bounded OS concurrency, per-task logs, timeouts, process-tree cleanup); never one Bash tool call per command and no \`&\`/\`wait\`/\`xargs -P\` hand-aggregation. Read a task's output from the returned stdoutPath/stderrPath.
- Harness Bash only for interactive/streaming commands, shell state shared across calls, or shell syntax you cannot express as argv; order dependent commands with \`serialGroup\` inside the manifest.
- Measured: 10 serial Bash tool calls took ~89 s wall for <1 s of command time (~9–10 s per serial call); one manifest ran the same 10 tasks in 2–5 s; the session-scoped exec daemon makes a warm call ~0.16 s (first call per session ~0.4 s), so a single command costs about as little as Bash.
`;

/**
 * The block as the presence test compares it: line endings normalized to `\n`
 * and trailing whitespace trimmed.
 *
 * As with `hasKarpathyBlock`, the trailing boundary is not part of the block's
 * identity — a caller that passes its prompt through a shell round-trip loses
 * the final newline, and a Windows checkout may carry CRLF — while the BODY is
 * deliberately not normalized: a copy with one word wrong is treated as absent
 * so the canonical text is delivered.
 */
const CONCURRENCY_DISPATCH_BLOCK_FOR_PRESENCE = CONCURRENCY_DISPATCH_BLOCK.replace(
  /\r\n/g,
  '\n'
).trimEnd();

/** True when `text` already carries the canonical block. */
export function hasConcurrencyDispatchBlock(text: string): boolean {
  return text.replace(/\r\n/g, '\n').includes(CONCURRENCY_DISPATCH_BLOCK_FOR_PRESENCE);
}

/**
 * Ensure `text` carries the canonical block. Pure and idempotent.
 *
 * - already present (per {@link hasConcurrencyDispatchBlock}) → returned
 *   unchanged, byte for byte;
 * - otherwise → `text` with the block appended, `text` itself untouched.
 *
 * A near-miss copy (same heading, wrong body) is left in place and the
 * canonical block is appended anyway, matching `ensureKarpathyBlock`: the one
 * the child must obey is the canonical text.
 */
export function ensureConcurrencyDispatchBlock(text: string): string {
  if (hasConcurrencyDispatchBlock(text)) return text;
  return `${text}\n\n${CONCURRENCY_DISPATCH_BLOCK}`;
}
