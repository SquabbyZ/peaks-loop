/**
 * peaks-workflow — internal support helpers for pipeline verification.
 *
 * Private helpers used by the slimmed `pipeline-verify-service.ts`
 * orchestrator. NOT publicly re-exported; not part of the public API
 * surface. Kept in a sibling file so the orchestrator can stay under
 *
 */

import type { RequestType } from '../artifacts/artifact-prerequisites.js';
import { QA_EVIDENCE_GATES } from './pipeline-verify-qa-phase.js';
import { tryGetSessionDir } from '../session/getSessionDir.js';
import type { PipelineGate } from './pipeline-verify-types.js';
import type { CanonicalPathTracker } from './pipeline-verify-contract.js';
import type { EvidenceHitContext } from './pipeline-verify-evidence-candidates.js';
import { scanQaGates, scanRdGates } from './pipeline-verify-evidence-paths.js';

export {
  contractEvidencePaths,
  contractPrerequisite,
  extractState,
  findRequestFile,
  qaGatesForType,
  RD_QA_HANDOFF_STATES,
  QA_COMPLETE_STATES,
  type CanonicalPathTracker
} from './pipeline-verify-contract.js';

export { rdGatesForType } from './pipeline-verify-rd-phase.js';

interface EvidencePathsContext {
  readonly rid: string;
  readonly requestType: RequestType;
  readonly violations: string[];
  readonly nextActions: string[];
  readonly tracker: CanonicalPathTracker;
}

export function resolveRdEvidencePaths(
  gates: PipelineGate[],
  rdEvidenceDir: string,
  projectRoot: string,
  { rid, requestType, violations, nextActions, tracker }: EvidencePathsContext
): CanonicalPathTracker {
  const resolvedScope = tryGetSessionDir(projectRoot, rdEvidenceDir);
  const ctx: EvidenceHitContext = {
    role: 'rd',
    state: 'qa-handoff',
    requestType,
    rdEvidenceDir,
    label: 'RD',
    showLegacyForm: true,
    violations,
    nextActions
  };
  return scanRdGates({
    gates,
    projectRoot,
    rdEvidenceDir,
    resolvedScope,
    requestType,
    rid,
    ctx,
    tracker
  });
}

export function resolveQaEvidencePaths(
  gates: PipelineGate[],
  projectRoot: string,
  rdEvidenceDir: string,
  { requestType, rid, violations, nextActions, tracker }: EvidencePathsContext
): CanonicalPathTracker {
  const qaEvidenceProbe: Record<string, string> = Object.fromEntries(
    QA_EVIDENCE_GATES.map((gate) => [gate.name, gate.relativePath] as const)
  );
  const resolvedScope = tryGetSessionDir(projectRoot, rdEvidenceDir);
  const ctx: EvidenceHitContext = {
    role: 'qa',
    state: 'verdict-issued',
    requestType,
    rdEvidenceDir,
    label: 'QA',
    showLegacyForm: false,
    violations,
    nextActions
  };
  return scanQaGates({
    gates,
    projectRoot,
    rdEvidenceDir,
    resolvedScope,
    requestType,
    rid,
    probes: qaEvidenceProbe,
    ctx,
    tracker
  });
}
