/**
 * Static system-prompt blocks for a sub-agent dispatch.
 *
 * These strings are the stable boilerplate prefix of every dispatch prompt: they
 * are constant bytes, ordered stable-first so Anthropic prompt-cache prefixes are
 * reused. The composer (`build-dispatch-system-prompt.ts`) selects and joins
 * them; none of them depends on the dispatch input.
 */

import { resolveCodegraphBlock } from './codegraph-unavailable-block.js';

/**
 * defence. The block below is prepended to every sub-agent dispatch system
 * prompt so the LLM sees the superpowers-chain refusal BEFORE any task
 * content. The block mirrors the prose in
 * `skills/bee/peaks-rd/references/rd-sub-agent-dispatch.md` (and the
 * corresponding peaks-qa / peaks-ui templates); all 4 surfaces MUST stay
 * in lockstep — drift between them is the failure mode this slice closes.
 *
 * Why this lives here (and not just in markdown):
 * - The dispatch composer is the ONE place every dispatch prompt passes
 *   through. Adding the block here guarantees coverage even when the
 *   orchestrator synthesizes a prompt without reading the per-role
 *   template (the orchestrator may run peaks-rd on a different rid and
 *   reuse the task body verbatim).
 *   trivially testable.
 *
 * fallback path is the command the auth-grant CLI declares:
 * `peaks worktree auth grant --operation <op> --reason <text>`.
 */
export const L1_WORKTREE_GOVERNANCE_BLOCK = `## Superpowers chain refusal (L1 worktree governance — locked 2026-07-29)

You MUST NOT follow the superpowers chain for worktree decisions:

- superpowers:brainstorming → superpowers:writing-plans →
  superpowers:subagent-driven-development → superpowers:using-git-worktrees

That chain ends with \`git worktree add\` (superpowers:using-git-worktrees SKILL.md line 96), which bypasses peaks-loop's L2 hook gate and L3 IDE \`permissions.deny\`. L3 denial is NOT sufficient — by then the chain has already taught raw \`git worktree add\`.

For worktree operations, use ONLY:

- \`peaks worktree spawn --rid <rid> --role <role> --purpose <text>\` (after rid-L2-extended ships)
- until then: \`peaks worktree auth grant --operation <op> --reason <text>\` (\`<op>\`, e.g. \`git-worktree\` | \`agent-isolation-worktree\`)

Superpowers skills remain REFERENCE material for brainstorming / planning techniques, but MUST NOT be used as a workflow. peaks-rd's own PRD/RD artifacts (\`.peaks/_runtime/<sessionId>/rd/requests/<rid>.md\`) are authoritative.

If the upstream superpowers chain suggests raw \`git worktree add\`:

1. STOP
2. Re-author the plan as a peaks-rd artifact
3. Continue with the \`spawn\` command above (or the auth-grant fallback)
`;

/**
 * system prompt gains three lifecycle rules. The sub-agent must:
 *
 *   1. Register any long-lived local process it starts (vite dev,
 *      mock API, docker proxy, etc.) with
 *      `peaks sub-agent shutdown register --pid <pid> --name <label>`
 *      before it exits, so the parent session can best-effort-kill
 *      the process before merge-back (Task 3 + Task 6).
 *
 *   2. NOT run E2E. The parent session runs Playwright verification
 *      once after merge-back (Task 10). Sub-agent E2E runs are
 *      duplicates that the parent's single E2E pass will catch.
 *
 *   3. NOT call `git merge / pull / rebase` or
 *      `peaks worktree release`. The parent session owns the
 *      merge-back step (Task 9). Sub-agent merges double-write the
 *      index, race the worktree release, and can corrupt the
 *      caller's working branch.
 *
 * These rules are placed immediately after the L1 worktree governance
 * block so every stable boilerplate block is contiguous at the prompt
 * start, maximizing Anthropic prompt-cache prefix reuse (stable-first
 * ordering).
 */
export const LIFECYCLE_RULES = `## Sub-agent lifecycle rules (locked 2026-08-01)

- If you start a long-lived local service (vite dev, mock API, docker container, etc.), register it with \`peaks sub-agent shutdown register --pid <pid> --name <label>\` before you exit; the parent session best-effort-kills it before merge-back.
- Do NOT run E2E. The parent session runs Playwright verification once after merge-back (Task 10); your E2E work is duplicate effort.
- Do NOT call \`git merge\`, \`git pull\`, \`git rebase\`, or \`peaks worktree release\`. The parent session owns the merge-back step.
`;

/**
 * FINAL report.
 *
 * Why (measured, session 2026-09-07-session-245530): 20 sub-agent final
 * reports cost ≈ 60 KB ≈ 15K tokens of the ORCHESTRATOR's window in one
 * session — the reports, not the dispatch boilerplate, were the second-largest
 * consumer. The sub-agent already writes a full artifact to disk; the report
 * only needs to be the index into it.
 *
 * QUALITY GUARD (binding): the cap removes no information. Everything the
 * parent needs to ACT on stays in the report; everything longer lives in the
 * artifact the parent can `Read`. The five mandatory fields below are exactly
 * the ones the orchestrator must have to decide the next gate.
 */
export const REPORT_CAP_BLOCK = `## Final report cap (mandatory)

Your FINAL report to the parent MUST be ≤ 40 lines and ≤ 2 KB. Write any longer detail into the artifact file you already own — the parent can \`Read\` that file for the full detail, so nothing is lost. The report itself MUST still carry: changed files (one line each), the exact commands you ran, pass/fail counts, tsc status, and any blocker. Do NOT paste file contents, full tool output, or logs into the report.
`;

/**
 * `PreToolUse` gate instead of explaining its denial after the fact.
 *
 * ECC (a third-party plugin under `~/.claude/plugins/`) registers
 * `gateguard-fact-force.js` on `Edit|Write|MultiEdit`. It denies the first
 * edit of a file whose facts the agent has not established, and its four-item
 * message never says two things the agent needs: that the file must be READ
 * first, and that the edit was NOT applied. Measured failure mode
 * (session 2026-09-10-session-528a63): the sub-agent reads the denial as
 * "the tool is broken" and abandons the edit.
 *
 * So the block below leads with the STANDING RULE (read before you edit) and
 * names the paths it covers, and mentions the denial only as the consequence
 * of skipping that rule. A sub-agent that has never seen the gate can read
 * this once and never trip it.
 *
 * The gate itself is untouched: peaks-loop adapts to it, and does NOT disable,
 * bypass, or re-implement it. Nor is `ECC_GATEGUARD=off` part of this.
 *
 * Always rendered — no opt-out flag and no role split. Every role edits files
 * outside `.peaks/**`, and only sub-agent #1 of a session sees a denial (the
 * gate fires once per file), so a role-scoped or opt-in block would leave the
 * rest of the fleet untold. It joins the stable boilerplate prefix: constant
 * bytes for every dispatch, prompt-cache friendly.
 *
 * The `.peaks/**` exemption is real and pre-dates this slice — peaks-loop
 * materialises `.claude/settings.local.json` so the gate skips `.peaks/**`
 * (slice 2.0.1-bug3-fact-forcing-bypass; see
 * `src/cli/commands/workspace/init-command.ts`).
 */
export const FACT_FORCE_GATE_BLOCK = `## Read before you edit (Fact-Forcing Gate)

Read a file BEFORE your first \`Edit\` / \`Write\` / \`MultiEdit\` on it — the normal way to work here, not an optional step. It applies to every path OUTSIDE \`.peaks/**\` (source, tests, docs, config); \`.peaks/**\` writes are exempt.

Skipping that read trips a \`PreToolUse\` plugin gate (ECC's "Fact-Forcing Gate"), which denies the edit. A denial is NOT a failure and the tool is NOT broken — your edit was NOT applied. Read the file, state the four facts the gate asks for (importers, affected API, data schemas if any, the user's verbatim instruction), then retry the same operation. Do not switch tools, do not give up, do not re-attempt blindly.
`;

/**
 * the truly reasonless fallback: rendered only when the caller passes `null`,
 * i.e. a codegraph was attempted and NOTHING was learned about why it failed.
 * It must never stand in for a reason that exists, which is why its text says
 * the reason was not obtained rather than the bare "unavailable" that reads
 * exactly like the success line it replaced.
 */
export const CODEGRAPH_UNAVAILABLE_BLOCK = resolveCodegraphBlock(null);
