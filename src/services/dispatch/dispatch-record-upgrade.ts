import type { DispatchRecord } from './dispatch-record-types.js';
import { buildUpgradedRecord } from './dispatch-record-upgrade-fields.js';
import { isObject } from './dispatch-record-upgrade-guards.js';
import {
  parseBorderViolationsField,
  parseBordersField,
  parseObservedStepsField
} from './borders-parse.js';

export { isDispatchStatus, isOutcome } from './dispatch-record-upgrade-guards.js';

const LEGACY_NUMERIC_VERSION_3 = 3;

export function upgradeRecord(parsed: unknown): DispatchRecord {
  if (!isObject(parsed)) {
    throw new Error('Dispatch record root must be an object');
  }
  const obj = parsed;
  // Slice 4.0.8: 3.2 → 4.0.0 schema bump. Phase A Task 8: 4.0.0 → 4.1.0
  // (additive). The literal type narrows to '4.1.0' but legacy v4.0.0 /
  // v3.2 / v3.1 / 3 / 2 / 1 records are accepted transparently and
  // upgraded on read.
  const rawVersion = obj.version;
  if (
    rawVersion !== '4.1.0' &&
    rawVersion !== '4.0.0' &&
    rawVersion !== '3.2' &&
    rawVersion !== '3.1' &&
    rawVersion !== LEGACY_NUMERIC_VERSION_3 &&
    rawVersion !== 2 &&
    rawVersion !== 1
  ) {
    throw new Error(
      `Dispatch record version mismatch: expected '4.1.0', '4.0.0', '3.2', '3.1', 3, 2, or 1, got ${JSON.stringify(rawVersion)}. ` +
        'The v1 → v4.1.0 migration is in-file; records from much older or newer builds must be regenerated.'
    );
  }

  const decisionRecord = withDecisionChainFields(
    buildUpgradedRecord(obj, readUpgradeRecordVendorField(obj)),
    obj
  );
  return withBorderFields(decisionRecord, obj);
}

/**
 * Copy the additive border fields back only when they parse; a legacy record
 * or a malformed value reads back with the keys absent.
 */
function withBorderFields(record: DispatchRecord, obj: Record<string, unknown>): DispatchRecord {
  const borders = parseBordersField(obj.borders);
  const observedSteps = parseObservedStepsField(obj.observedSteps);
  const borderViolations = parseBorderViolationsField(obj.borderViolations);
  return {
    ...record,
    ...(borders !== null ? { borders } : {}),
    ...(observedSteps !== null ? { observedSteps } : {}),
    ...(borderViolations !== null ? { borderViolations } : {})
  };
}

/**
 * S2: the decision-chain fields are optional and additive, so
 * `buildUpgradedRecord`'s 4.1.0 literal does not carry them. Copy each one
 * back when the on-disk record has it, and leave it absent when it does not —
 * a legacy record then reads back with every one `undefined`, exactly as it
 * did before the slice. This is the only read-side change the fields need:
 * every reader (this writer's `readRecord`, the ledger reader, the audit-plan
 * gate) goes through `upgradeRecord`.
 */
function withDecisionChainFields(
  record: DispatchRecord,
  obj: Record<string, unknown>
): DispatchRecord {
  const contextSnapshot = parseContextSnapshotField(obj.contextSnapshot);
  const appliedCriteria = parseAppliedCriteriaField(obj.appliedCriteria);
  return {
    ...record,
    ...(typeof obj.sliceRid === 'string' ? { sliceRid: obj.sliceRid } : {}),
    ...(typeof obj.criteriaSetHash === 'string' ? { criteriaSetHash: obj.criteriaSetHash } : {}),
    ...(typeof obj.decisionReason === 'string' ? { decisionReason: obj.decisionReason } : {}),
    ...(contextSnapshot !== null ? { contextSnapshot } : {}),
    ...(appliedCriteria !== null ? { appliedCriteria } : {}),
    ...(typeof obj.rdPolicyVersion === 'string' ? { rdPolicyVersion: obj.rdPolicyVersion } : {}),
    ...(typeof obj.rdPolicyBlockHash === 'string'
      ? { rdPolicyBlockHash: obj.rdPolicyBlockHash }
      : {})
  };
}

/** S5: the applied criterion ids read back as a string array only; a malformed
 *  value reads as absent rather than reaching a caller half-built. */
function parseAppliedCriteriaField(value: unknown): readonly string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((id): id is string => typeof id === 'string');
}

/** The snapshot is a pointer + hash, not the context body (R2-4). A malformed
 *  value reads as absent rather than reaching a caller half-built. */
function parseContextSnapshotField(
  value: unknown
): { readonly ref: string; readonly hash: string } | null {
  if (typeof value !== 'object' || value === null) return null;
  const snapshot = value as Record<string, unknown>;
  return typeof snapshot.ref === 'string' && typeof snapshot.hash === 'string'
    ? { ref: snapshot.ref, hash: snapshot.hash }
    : null;
}

/**
 * Parse the 4.1.0 `vendor` migration field. It stays in this module —
 * NOT in `dispatch-record-upgrade-fields.ts` — because the vendor-neutral
 * identity guard (`tests/unit/runtime/vendor-neutral-identity-guard.test.ts`)
 * pins the `vendor === 'codex'` comparison here by file path; moving the
 * comparison would move a pinned census entry. Pure read; the original
 * block defaulted anything else to `null`, exactly as here.
 */
function readUpgradeRecordVendorField(obj: Record<string, unknown>): DispatchRecord['vendor'] {
  return obj.vendor === 'claude' || obj.vendor === 'codex' || obj.vendor === 'copilot'
    ? obj.vendor
    : null;
}
