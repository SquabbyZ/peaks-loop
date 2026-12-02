/**
 * The optional decision-chain fields a dispatch record may carry.
 *
 * Each field is added only when the caller defined it, so an absent field never
 * lands in the serialised record and a record written without any of them keeps
 * its original shape. A pure projection of the input: no validation, no I/O.
 */
import type { DispatchRecord, WriteInitialDispatchInput } from './dispatch-record-types.js';

export function pickControlFields(
  input: WriteInitialDispatchInput
): Pick<
  DispatchRecord,
  | 'sliceRid'
  | 'criteriaSetHash'
  | 'decisionReason'
  | 'contextSnapshot'
  | 'appliedCriteria'
  | 'rdPolicyVersion'
  | 'rdPolicyBlockHash'
> {
  return {
    ...(input.sliceRid !== undefined ? { sliceRid: input.sliceRid } : {}),
    ...(input.criteriaSetHash !== undefined ? { criteriaSetHash: input.criteriaSetHash } : {}),
    ...(input.decisionReason !== undefined ? { decisionReason: input.decisionReason } : {}),
    ...(input.contextSnapshot !== undefined ? { contextSnapshot: input.contextSnapshot } : {}),
    ...(input.appliedCriteria !== undefined ? { appliedCriteria: input.appliedCriteria } : {}),
    ...(input.rdPolicy !== undefined && input.rdPolicy !== null
      ? {
          rdPolicyVersion: input.rdPolicy.policyVersion,
          rdPolicyBlockHash: input.rdPolicy.blockHash
        }
      : {})
  };
}
