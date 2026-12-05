/**
 * The machine-checkable definition of a "binding rule" in a dispatch prompt.
 *
 * Compression and role-scoping may shorten prose; they may NOT drop a rule.
 * Each token is a phrase that carries an obligation (MUST / MUST NOT / refused
 * / a command the sub-agent is told to use or avoid). The guard test asserts
 * that every applicable role's composed prompt contains every token, so a
 * future compression that deletes a rule fails CI instead of silently
 * weakening the contract.
 *
 * Split out of `build-dispatch-system-prompt.ts` (file-size cap).
 */

/** Binding phrases every dispatch prompt must contain, for every role. */
export const BINDING_RULE_TOKENS: readonly string[] = [
  // L1 worktree governance
  'MUST NOT follow the superpowers chain',
  'superpowers:using-git-worktrees',
  '`git worktree add`',
  '`peaks worktree spawn --rid <rid> --role <role> --purpose <text>`',
  '`peaks worktree auth grant --operation <op> --reason <text>`',
  'MUST NOT be used as a workflow',
  'STOP',
  'Re-author the plan as a peaks-rd artifact',
  // lifecycle rules
  '`peaks sub-agent shutdown register --pid <pid> --name <label>`',
  'Do NOT run E2E',
  'Do NOT call `git merge`, `git pull`, `git rebase`',
  '`peaks worktree release`',
  // context window
  'do NOT estimate yourself',
  '`peaks code context-now`',
  '`verdict: red-line`',
  '## Final report cap (mandatory)',
  '≤ 40 lines and ≤ 2 KB',
  'the parent can `Read` that file for the full detail',
  'changed files (one line each)',
  'pass/fail counts',
  'tsc status',
  '## Read before you edit (Fact-Forcing Gate)',
  'Read a file BEFORE your first `Edit` / `Write` / `MultiEdit` on it',
  'every path OUTSIDE `.peaks/**`',
  '`PreToolUse` plugin gate',
  'A denial is NOT a failure and the tool is NOT broken',
  'your edit was NOT applied',
  'retry the same operation',
  'do not re-attempt blindly',
  // test scope — ONE unified block, byte-identical for EVERY role
  '## Test Tool Detection (mandatory)',
  '`package.json#scripts.test`',
  'do NOT invoke `npx <runner>`',
  '## Test Scope (mandatory)',
  'PEAKS_FULL_TEST=1',
  'not permitted'
] as const;

/**
 * Return the subset of `tokens` that `text` does NOT contain. Pure; used by
 * the rule-presence guard and usable by any future prompt self-check.
 */
export function missingRuleTokens(text: string, tokens: readonly string[]): readonly string[] {
  return tokens.filter((t) => !text.includes(t));
}
