// Gate walking over canonical + legacy evidence candidates.

import type { RequestType } from '../artifacts/artifact-prerequisites.js';
import { rdEvidenceProbe } from './pipeline-verify-rd-phase.js';
import type { tryGetSessionDir } from '../session/getSessionDir.js';
import type { PipelineGate } from './pipeline-verify-types.js';
import type { CanonicalPathTracker } from './pipeline-verify-contract.js';
import {
  applyEvidenceHit,
  lookupGateEvidence,
  reportMissingRdEvidence,
  type EvidenceHitContext,
  type EvidenceScan
} from './pipeline-verify-evidence-candidates.js';

export function scanRdGates(input: {
  gates: PipelineGate[];
  projectRoot: string;
  rdEvidenceDir: string;
  resolvedScope: ReturnType<typeof tryGetSessionDir>;
  requestType: RequestType;
  rid: string;
  ctx: EvidenceHitContext;
  tracker: CanonicalPathTracker;
}): EvidenceScan {
  const { gates, projectRoot, rdEvidenceDir, resolvedScope, requestType, rid, ctx, tracker } =
    input;
  let anyEvidenceResolved = tracker.anyEvidenceResolved;
  let allResolvedPathsCanonical = tracker.allResolvedPathsCanonical;
  for (const gate of gates.slice(1)) {
    const probeName = rdEvidenceProbe(gate.name);
    const lookup = lookupGateEvidence({
      projectRoot,
      rdEvidenceDir,
      resolvedScope,
      role: 'rd',
      state: 'qa-handoff',
      requestType,
      probeName,
      rid
    });
    const { hit, primaryRelativePath } = lookup;
    if (hit !== undefined) {
      anyEvidenceResolved = true;
      if (hit.legacyRoot) allResolvedPathsCanonical = false;
      applyEvidenceHit({ gate, hit, probeName, primaryRelativePath, ctx });
    } else {
      reportMissingRdEvidence({
        gate,
        requestType,
        probeName,
        primaryRelativePath,
        canonicalPath: lookup.canonicalPath,
        rdEvidenceDir,
        violations: ctx.violations,
        nextActions: ctx.nextActions
      });
    }
  }
  return { anyEvidenceResolved, allResolvedPathsCanonical };
}

export function scanQaGates(input: {
  gates: PipelineGate[];
  projectRoot: string;
  rdEvidenceDir: string;
  resolvedScope: ReturnType<typeof tryGetSessionDir>;
  requestType: RequestType;
  rid: string;
  probes: Record<string, string>;
  ctx: EvidenceHitContext;
  tracker: CanonicalPathTracker;
}): EvidenceScan {
  const {
    gates,
    projectRoot,
    rdEvidenceDir,
    resolvedScope,
    requestType,
    rid,
    probes,
    ctx,
    tracker
  } = input;
  let anyEvidenceResolved = tracker.anyEvidenceResolved;
  let allResolvedPathsCanonical = tracker.allResolvedPathsCanonical;
  for (const gate of gates.slice(1)) {
    const probeName = probes[gate.name] ?? gate.name;
    const lookup = lookupGateEvidence({
      projectRoot,
      rdEvidenceDir,
      resolvedScope,
      role: 'qa',
      state: 'verdict-issued',
      requestType,
      probeName,
      rid
    });
    const { hit, primaryRelativePath } = lookup;
    if (hit !== undefined) {
      anyEvidenceResolved = true;
      if (hit.legacyRoot) allResolvedPathsCanonical = false;
      applyEvidenceHit({ gate, hit, probeName, primaryRelativePath, ctx });
    } else {
      gate.detail = `missing: ${lookup.canonicalPath}`;
      ctx.violations.push(`QA evidence missing: ${gate.description} (${primaryRelativePath})`);
      ctx.nextActions.push(`Create .peaks/_runtime/${rdEvidenceDir}/${primaryRelativePath}`);
    }
  }
  return { anyEvidenceResolved, allResolvedPathsCanonical };
}
