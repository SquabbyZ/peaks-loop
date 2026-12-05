/**
 * `peaks api check` — shared types and the fixed rule-ID contract.
 *
 * The rule IDs below are the published contract (AC-P2-3). They are only ever
 * ADDED to: a shipped project's waiver list, docs, and QA evidence all name
 * them, so renaming one is a breaking change to the checker's public surface.
 */

export const API_CHECK_RULE_IDS = [
  'API001',
  'API002',
  'API003',
  'API004',
  'API005',
  'API006',
  'API007',
  'API008',
  'API009',
  'API010',
  'API011',
  'API012',
  'API013'
] as const;

export type ApiCheckRuleId = (typeof API_CHECK_RULE_IDS)[number];

/** One rule breach. `location` is `"METHOD path"` (plus a status or schema pointer when the rule needs one). */
export type ApiCheckViolation = {
  ruleId: ApiCheckRuleId;
  location: string;
  message: string;
  suggestion: string;
};

export type ApiCheckDocumentInfo = {
  file: string;
  openapi: string;
  title: string | null;
  operationCount: number;
};

export type ApiCheckReport = {
  document: ApiCheckDocumentInfo;
  violations: ApiCheckViolation[];
  rulesEvaluated: ApiCheckRuleId[];
};

/**
 * The ONLY failure this command may report for an unevaluable document.
 *
 * A missing file, an unparsable document, a non-OpenAPI-3.x shape, an empty
 * `paths`, and several undisambiguated documents all land here — never in a
 * clean, zero-violation report.
 */
export class ApiCheckInputError extends Error {
  readonly code = 'API_CHECK_UNEVALUABLE';
  readonly reason: string;
  readonly candidates: readonly string[];

  constructor(reason: string, message: string, candidates: readonly string[] = []) {
    super(message);
    this.name = 'ApiCheckInputError';
    this.reason = reason;
    this.candidates = candidates;
  }
}

export function violation(
  ruleId: ApiCheckRuleId,
  location: string,
  message: string,
  suggestion: string
): ApiCheckViolation {
  return { ruleId, location, message, suggestion };
}

/**
 * The `--diff` reason codes. Published the same way as the API001–API013 set:
 * a shipped waiver list, doc claim or QA evidence names them, so a code is only
 * ever ADDED.
 *
 *   DIFF001 endpoint removed                 DIFF006 status code removed
 *   DIFF002 response field removed           DIFF007 cursor format changed
 *   DIFF003 field type changed               DIFF008 request field removed
 *   DIFF004 request field became required    DIFF009 enum value removed
 *   DIFF005 response field became non-nullable
 */
export const API_DIFF_RULE_IDS = [
  'DIFF001',
  'DIFF002',
  'DIFF003',
  'DIFF004',
  'DIFF005',
  'DIFF006',
  'DIFF007',
  'DIFF008',
  'DIFF009'
] as const;

export type ApiDiffRuleId = (typeof API_DIFF_RULE_IDS)[number];

export type ApiDiffBreaking = {
  code: ApiDiffRuleId;
  /** `METHOD path`, the same shape the API001–API013 violations use. */
  location: string;
  /** The field within that operation, or null for an operation/status change. */
  field: string | null;
  message: string;
  suggestion: string;
};

export type ApiDiffCompatible = {
  kind:
    | 'new-endpoint'
    | 'new-optional-response-field'
    | 'new-response-field'
    | 'new-optional-request-field'
    | 'new-error-code'
    | 'new-enum-value';
  location: string;
  message: string;
};

export type ApiDiffReport = {
  base: ApiCheckDocumentInfo;
  head: ApiCheckDocumentInfo;
  breaking: ApiDiffBreaking[];
  compatible: ApiDiffCompatible[];
  rulesEvaluated: ApiDiffRuleId[];
};
