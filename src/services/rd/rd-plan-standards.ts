/**
 * Standards gate overlay for the RD planner envelope.
 *
 * Split out of `rd-service.ts` so the startup-standards diagnostic is
 * resolved in one place and merged into every `gateStatus` shape the
 * planner produces.
 */
import {
  type RdStandardGate,
  type EPEAKS_NO_STANDARDS,
  resolveRdStartupStandardsCheck
} from './standards-diagnostic.js';
import type { RdSwarmPlanRequest } from './rd-plan-types.js';

/**
 * every `gateStatus` shape produced by the planner. Built once per
 * `createRdSwarmPlan` call and merged into the result so the JSON envelope
 * always carries the gate list + diagnostic (or null when standards present).
 */
export type StandardsOverlay = {
  readonly standardsGates?: ReadonlyArray<RdStandardGate>;
  readonly standardsDiagnostic?: string;
  readonly standardsErrorCode?: typeof EPEAKS_NO_STANDARDS;
};

export function withStandardsOverlay(
  gateStatus: { techApprovalRequired: boolean; techStatus: string; skipReason?: string },
  overlay: StandardsOverlay
): { techApprovalRequired: boolean; techStatus: string; skipReason?: string } & StandardsOverlay {
  return { ...gateStatus, ...overlay };
}

export function buildStandardsOverlay(request: RdSwarmPlanRequest): StandardsOverlay {
  if (!request.projectRoot) {
    return {};
  }
  const check = resolveRdStartupStandardsCheck({
    projectRoot: request.projectRoot,
    strict: request.strictStandards === true
  });
  // thread BOTH diagnostic and errorCode so strict-mode callers still
  // surface `EPEAKS_NO_STANDARDS`. The pre-fix version early-returned
  // on `diagnostic !== null` and dropped `errorCode` (QA#4 AC3 violation).
  const overlay: StandardsOverlay = { standardsGates: check.gates };
  const withDiagnostic =
    check.diagnostic !== null ? { ...overlay, standardsDiagnostic: check.diagnostic } : overlay;
  return check.errorCode !== null
    ? { ...withDiagnostic, standardsErrorCode: check.errorCode }
    : withDiagnostic;
}
