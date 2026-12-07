// src/services/hooks/worktree-authorization-classify.ts
//
// Maps a tool call to the operation the gate should look up. Deliberately
// conservative: anything ambiguous returns `null` (allow).

import type { OperationType, WorktreeAuthCheckInput } from './worktree-authorization-types.js';

/** The narrow set of worktree-mutating `git` commands the gate actually blocks. */
const GIT_WORKTREE_REGEX = /^\s*git\s+worktree(?:\s+(add|remove|prune|lock|unlock|move|repair))?\b/;
const GIT_STASH_MUTATING_REGEX =
  /^\s*git\s+stash(?:\s+(push|pop|save|create|drop|store|clear|apply))(?:\s+|$)/;

/**
 * Map the actual tool call to an `OperationType` the gate should look up.
 * Returns `null` for tool calls the gate does not care about (e.g. `Read`,
 * `Glob`, or `Bash` running `ls`).
 */
export function classifyToolCall(input: WorktreeAuthCheckInput): OperationType | null {
  if (input.toolName === 'Agent') {
    return input.isolation === 'worktree' ? 'agent-isolation-worktree' : null;
  }
  if (input.toolName === 'EnterWorktree') {
    // Claude Code's explicit EnterWorktree tool — same authorization as the Agent isolation worktree path.
    return 'agent-isolation-worktree';
  }
  if (input.toolName === 'Workflow') {
    // Defensive default: if an IDE ever exposes a worktree-creating Workflow
    // tool, route it through the same gate.
    return null;
  }
  if (input.toolName === 'Bash') {
    if (typeof input.command !== 'string' || input.command.length === 0) return null;
    if (GIT_STASH_MUTATING_REGEX.test(input.command)) return 'git-stash-mutating';
    if (GIT_WORKTREE_REGEX.test(input.command)) return 'git-worktree';
    return null;
  }
  return null;
}
