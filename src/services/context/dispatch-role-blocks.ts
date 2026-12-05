/**
 * F6 — which static dispatch blocks a role actually acts on.
 *
 * A document-only role writes only inside `.peaks/**` (exempt from the
 * fact-forcing gate) and runs no code tests or worktree operations, so those
 * three blocks are pure overhead in its dispatch. Every other role, and any
 * caller that passes no role, keeps the full set: the filter removes blocks,
 * never a block that role needs.
 *
 * Split out of `build-dispatch-system-prompt.ts` (file-size cap).
 */

export type DispatchRoleBlockPolicy = {
  readonly testTool: boolean;
  readonly worktreeL1: boolean;
  readonly factForceGate: boolean;
};

const FULL_ROLE_BLOCK_POLICY: DispatchRoleBlockPolicy = {
  testTool: true,
  worktreeL1: true,
  factForceGate: true
};

/** Roles whose whole output is prose under `.peaks/**`. */
const DOCUMENT_ONLY_ROLES: ReadonlySet<string> = new Set(['prd', 'idea', 'txt']);

const DOCUMENT_ROLE_BLOCK_POLICY: DispatchRoleBlockPolicy = {
  testTool: false,
  worktreeL1: false,
  factForceGate: false
};

export function dispatchRoleBlockPolicy(role: string | undefined): DispatchRoleBlockPolicy {
  if (role === undefined) return FULL_ROLE_BLOCK_POLICY;
  return DOCUMENT_ONLY_ROLES.has(role) ? DOCUMENT_ROLE_BLOCK_POLICY : FULL_ROLE_BLOCK_POLICY;
}

/** Headings every role keeps, filtered or not — the quality guard for F6. */
export const UNIVERSAL_BLOCK_HEADINGS: readonly string[] = [
  '## Sub-agent lifecycle rules',
  '## Final report cap (mandatory)',
  '## Context window'
] as const;
