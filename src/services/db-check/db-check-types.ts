/**
 * Shared types and the fixed rule-ID contract for `peaks db check`.
 *
 * DB001–DB023 are the published set. DB024 is additive: the storage-hygiene
 * check ("a database file inside the repository") has no ID in that table, and
 * a violation must still name its rule.
 */

export const DB_CHECK_RULE_IDS = [
  'DB001',
  'DB002',
  'DB003',
  'DB004',
  'DB005',
  'DB006',
  'DB007',
  'DB008',
  'DB009',
  'DB010',
  'DB011',
  'DB012',
  'DB013',
  'DB014',
  'DB015',
  'DB016',
  'DB017',
  'DB018',
  'DB019',
  'DB020',
  'DB021',
  'DB022',
  'DB023'
] as const;

/** Rules added after the fixed set. New IDs only ever join this list. */
export const DB_CHECK_ADDITIVE_RULE_IDS = ['DB024'] as const;

export const DB_CHECK_ALL_RULE_IDS = [...DB_CHECK_RULE_IDS, ...DB_CHECK_ADDITIVE_RULE_IDS] as const;

export type DbCheckRuleId = (typeof DB_CHECK_ALL_RULE_IDS)[number];

/** One rule breach. `file` is the migration file, or the directory for a tree-wide rule. */
export type DbCheckViolation = {
  ruleId: DbCheckRuleId;
  file: string;
  message: string;
  suggestion: string;
};

export type DbCheckLiveChecks = {
  idempotency: boolean;
  downRollback: boolean;
  emptyApply: boolean;
};

export type DbCheckReport = {
  migrations: {
    dir: string;
    fileCount: number;
    pairCount: number;
  };
  dialect: 'sqlite';
  violations: DbCheckViolation[];
  rulesEvaluated: DbCheckRuleId[];
  liveChecks: DbCheckLiveChecks;
};

/**
 * The ONLY failure this command may report when it cannot evaluate a tree.
 *
 * A missing directory, an empty directory, an unparsable statement, and an
 * unsupported dialect all land here. None of them is a clean report.
 */
export class DbCheckInputError extends Error {
  readonly code = 'DB_CHECK_UNEVALUABLE';
  readonly reason: string;
  readonly candidates: readonly string[];

  constructor(reason: string, message: string, candidates: readonly string[] = []) {
    super(message);
    this.name = 'DbCheckInputError';
    this.reason = reason;
    this.candidates = candidates;
  }
}

export function violation(
  ruleId: DbCheckRuleId,
  file: string,
  message: string,
  suggestion: string
): DbCheckViolation {
  return { ruleId, file, message, suggestion };
}
