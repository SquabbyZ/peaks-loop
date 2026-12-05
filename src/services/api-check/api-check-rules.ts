/**
 * The rule registry for `peaks api check`.
 *
 * The evaluation order IS the published order (API001 … API013), so a human
 * reading the text output sees the same sequence the standard lists. Adding a
 * rule means adding one entry here and one ID to `API_CHECK_RULE_IDS`.
 */

import type { ApiCheckViolation } from './api-check-types.js';
import {
  ruleDeprecation,
  ruleEndpointCompleteness,
  ruleRetryAfter
} from './api-check-rules-completeness.js';
import { ruleEnvelope, ruleErrorCodes, ruleStatusCodes } from './api-check-rules-response.js';
import {
  ruleAdditionalProperties,
  ruleIdempotency,
  ruleMoney,
  ruleNoSecrets,
  rulePagination,
  ruleTimestamps,
  ruleVersionedPaths
} from './api-check-rules-contract.js';

export function runApiCheckRules(doc: Record<string, unknown>): ApiCheckViolation[] {
  return [
    ...ruleEnvelope(doc),
    ...ruleStatusCodes(doc),
    ...ruleErrorCodes(doc),
    ...ruleIdempotency(doc),
    ...rulePagination(doc),
    ...ruleVersionedPaths(doc),
    ...ruleAdditionalProperties(doc),
    ...ruleEndpointCompleteness(doc),
    ...ruleRetryAfter(doc),
    ...ruleDeprecation(doc),
    ...ruleNoSecrets(doc),
    ...ruleTimestamps(doc),
    ...ruleMoney(doc)
  ];
}
