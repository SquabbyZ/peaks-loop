// Evidence candidate resolution for pipeline verification gates.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import type { RequestType } from '../artifacts/artifact-prerequisites.js';
import {
  missingPrerequisiteWarning,
  prerequisiteBodyViolations
} from '../artifacts/prerequisite-checks.js';
import type {
  RequestArtifactRole,
  RequestArtifactState
} from '../artifacts/request-artifact-service.js';
import type { tryGetSessionDir } from '../session/getSessionDir.js';
import type { PipelineGate } from './pipeline-verify-types.js';
import { contractEvidencePaths, contractPrerequisite } from './pipeline-verify-contract.js';

function contractBodyViolations(
  contract: {
    role: RequestArtifactRole;
    state: RequestArtifactState;
    requestType: RequestType;
  },
  probeName: string,
  absolutePath: string
): string[] {
  const prerequisite = contractPrerequisite(
    contract.role,
    contract.state,
    contract.requestType,
    probeName
  );
  if (prerequisite === null) return [];
  return prerequisiteBodyViolations(prerequisite, readFileSync(absolutePath, 'utf8'));
}

export interface EvidenceCandidate {
  readonly path: string;
  readonly legacyRoot: boolean;
  readonly legacyForm: boolean;
}

function buildEvidenceCandidates(input: {
  projectRoot: string;
  rdEvidenceDir: string;
  resolvedScope: ReturnType<typeof tryGetSessionDir>;
  relativePaths: readonly string[];
  primaryRelativePath: string;
}): EvidenceCandidate[] {
  const { projectRoot, rdEvidenceDir, resolvedScope, relativePaths, primaryRelativePath } = input;
  const candidates: EvidenceCandidate[] = [];
  for (const relative of relativePaths) {
    const legacyForm = relative !== primaryRelativePath;
    const roots: Array<[string, boolean]> = [
      [join(projectRoot, '.peaks', rdEvidenceDir), true],
      [join(defaultStateRoot(projectRoot), 'change', rdEvidenceDir), true]
    ];
    if (resolvedScope.ok) roots.unshift([resolvedScope.dir, false]);
    for (const [root, legacyRoot] of roots) {
      candidates.push({ path: join(root, relative), legacyRoot, legacyForm });
    }
  }
  return candidates;
}

export interface EvidenceHitContext {
  readonly role: RequestArtifactRole;
  readonly state: RequestArtifactState;
  readonly requestType: RequestType;
  readonly rdEvidenceDir: string;
  readonly label: 'RD' | 'QA';
  readonly showLegacyForm: boolean;
  readonly violations: string[];
  readonly nextActions: string[];
}

export interface GateLookup {
  readonly primaryRelativePath: string;
  readonly canonicalPath: string;
  readonly hit: EvidenceCandidate | undefined;
}

export function lookupGateEvidence(input: {
  projectRoot: string;
  rdEvidenceDir: string;
  resolvedScope: ReturnType<typeof tryGetSessionDir>;
  role: RequestArtifactRole;
  state: RequestArtifactState;
  requestType: RequestType;
  probeName: string;
  rid: string;
}): GateLookup {
  const { projectRoot, rdEvidenceDir, resolvedScope, role, state, requestType, probeName, rid } =
    input;
  const relativePaths = (
    contractEvidencePaths(role, state, requestType, probeName) ?? [probeName]
  ).map((relative) => relative.replace('<rid>', rid));
  const primaryRelativePath = relativePaths[0] ?? probeName;
  const canonicalPath = join(defaultStateRoot(projectRoot), rdEvidenceDir, primaryRelativePath);
  const candidates = buildEvidenceCandidates({
    projectRoot,
    rdEvidenceDir,
    resolvedScope,
    relativePaths,
    primaryRelativePath
  });
  return {
    primaryRelativePath,
    canonicalPath,
    hit: candidates.find((candidate) => existsSync(candidate.path))
  };
}

export function applyEvidenceHit(input: {
  gate: PipelineGate;
  hit: EvidenceCandidate;
  probeName: string;
  primaryRelativePath: string;
  ctx: EvidenceHitContext;
}): void {
  const { gate, hit, probeName, primaryRelativePath, ctx } = input;
  const bodyViolations = contractBodyViolations(
    { role: ctx.role, state: ctx.state, requestType: ctx.requestType },
    probeName,
    hit.path
  );
  if (bodyViolations.length > 0) {
    gate.passed = false;
    gate.detail = `${hit.path} — ${bodyViolations.join('; ')}`;
    ctx.violations.push(
      `${ctx.label} evidence does not satisfy the contract: ${gate.description} (${primaryRelativePath}) — ${bodyViolations.join('; ')}`
    );
    ctx.nextActions.push(
      `Fix .peaks/_runtime/${ctx.rdEvidenceDir}/${primaryRelativePath} to satisfy the contract: ${bodyViolations.join('; ')}`
    );
  } else {
    gate.passed = true;
    gate.detail =
      hit.path +
      (hit.legacyRoot ? ' [DEPRECATION_LEGACY_PATH_USED]' : '') +
      (ctx.showLegacyForm && hit.legacyForm ? ' [LEGACY_EVIDENCE_PATH]' : '');
  }
  if (hit.legacyRoot) {
    ctx.violations.push(
      `DEPRECATION_LEGACY_PATH_USED: ${hit.path} — move the file into .peaks/_runtime/${ctx.rdEvidenceDir}/${primaryRelativePath} (the canonical location) so subsequent runs resolve on the canonical path. The legacy \`peaks workspace migrate-change-scope\` helper was removed in v2.19.0; use \`peaks workspace migrate\` to relocate misplaced content.`
    );
  }
}

export function reportMissingRdEvidence(input: {
  gate: PipelineGate;
  requestType: RequestType;
  probeName: string;
  primaryRelativePath: string;
  canonicalPath: string;
  rdEvidenceDir: string;
  violations: string[];
  nextActions: string[];
}): void {
  const { gate, requestType, probeName, primaryRelativePath, canonicalPath } = input;
  const { rdEvidenceDir, violations, nextActions } = input;
  const prerequisite = contractPrerequisite('rd', 'qa-handoff', requestType, probeName);
  const soft =
    prerequisite === null ? null : missingPrerequisiteWarning(prerequisite, primaryRelativePath);
  if (soft !== null && soft.expiredWindow === undefined) {
    gate.passed = true;
    gate.detail = `missing (back-compat until ${prerequisite?.backCompatUntil ?? 'a-future-release'})`;
    nextActions.push(
      `${soft.code}: .peaks/_runtime/${rdEvidenceDir}/${primaryRelativePath} is still owed — ${soft.message}`
    );
    return;
  }
  gate.detail = `missing: ${canonicalPath}`;
  violations.push(`RD evidence missing: ${gate.description} (${primaryRelativePath})`);
  nextActions.push(`Create .peaks/_runtime/${rdEvidenceDir}/${primaryRelativePath}`);
}

export interface EvidenceScan {
  readonly anyEvidenceResolved: boolean;
  readonly allResolvedPathsCanonical: boolean;
}
