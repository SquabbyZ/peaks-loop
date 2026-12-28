/**
 * Concise role contracts for the single-handoff workflow.
 *
 * A contract is structured data (reads / writes / steps / completion), not
 * prose history. `buildRolePrompt` turns one plus a sliced handoff into the
 * prompt a sub-agent cold-starts from.
 */

/** Roles this slice defines a contract for. */
export type RoleId = 'rd' | 'qa';

/** One role's structured contract. */
export interface RoleContract {
  readonly id: string;
  readonly title: string;
  readonly reads: readonly string[];
  readonly writes: readonly string[];
  /** Handoff sections that must exist, be non-empty and verified before dispatch. */
  readonly requires: readonly string[];
  readonly steps: readonly string[];
  readonly completion: readonly string[];
}

const RD_CONTRACT: RoleContract = {
  id: 'rd',
  title: 'RD — implementation',
  reads: ['goal', 'plan'],
  writes: ['plan', 'changes'],
  requires: ['goal'],
  steps: [
    'Read the goal section and every acceptance criterion (AC).',
    'Inspect the affected code; use `peaks codegraph affected` when the graph exists.',
    'Make the minimal change that satisfies each AC; avoid unrelated edits.',
    'Add or update tests for the changed behavior.',
    'Run tests + typecheck + lint and record the exact commands and results.',
    'Record changed files and verification evidence in `changes`; write `plan` when it is absent.'
  ],
  completion: [
    'Every AC has an implementing change or a stated reason it is not needed.',
    'Tests + typecheck + lint have fresh recorded evidence.',
    '`changes` lists changed files and only what the request requires.'
  ]
};

const QA_CONTRACT: RoleContract = {
  id: 'qa',
  title: 'QA — independent verification',
  reads: ['goal', 'changes'],
  writes: ['qa'],
  requires: ['goal', 'changes'],
  steps: [
    'Re-run every verification command yourself; do not trust the RD report.',
    'Verify each AC independently and record pass/fail with evidence.',
    'Check the diff boundary: only files the request requires changed.',
    'Record per-AC pass/fail plus exact evidence in `qa`.',
    'Set the verdict to pass, return-to-rd, or blocked.'
  ],
  completion: [
    'Each AC has an explicit pass/fail and evidence.',
    'The diff boundary check is recorded.',
    'The verdict is one of pass / return-to-rd / blocked.'
  ]
};

/** Return the contract for a supported role id. */
export function getRoleContract(id: RoleId): RoleContract {
  if (id === 'rd') return RD_CONTRACT;
  if (id === 'qa') return QA_CONTRACT;
  throw new Error(`unknown role contract: ${String(id)}`);
}
