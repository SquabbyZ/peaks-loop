/**
 * peaks-workflow — internal support helpers for pipeline verification.
 *
 * Private helpers used by the slimmed `pipeline-verify-service.ts`
 * orchestrator. NOT publicly re-exported; not part of the public API
 * surface. Kept in a sibling file so the orchestrator can stay under
 *
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStateRoot } from 'peaks-loop-workspace-runtime';
import { type RequestType } from '../artifacts/artifact-prerequisites.js';
import { rdEvidenceProbe, rdGatesForType } from './pipeline-verify-rd-phase.js';
import { QA_EVIDENCE_GATES } from './pipeline-verify-qa-phase.js';
import {
  missingPrerequisiteWarning,
  prerequisiteBodyViolations
} from '../artifacts/prerequisite-checks.js';
import {
  type RequestArtifactRole,
  type RequestArtifactState
} from '../artifacts/request-artifact-service.js';
import { tryGetSessionDir } from '../session/getSessionDir.js';
import type { PipelineGate } from './pipeline-verify-types.js';
import {
  contractEvidencePaths,
  contractPrerequisite,
  type CanonicalPathTracker
} from './pipeline-verify-contract.js';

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

/**
 * The contract's BODY checks for the prerequisite named by `probeName`, applied
 * to the file that resolved. Empty when the name matches nothing in the table or
 * the table pins no body markers for it.
 *
 * `existsSync` alone made this checker laxer than the contract it claims to
 * derive from: it reported `prd-handoff passed = true` for a handoff carrying
 * `schemaVersion: 1` and no `sha256:` line — the exact file
 * `AUDIT_REQUIRES_HANDOFF` refuses at `rd:qa-handoff`. Deriving the *path* from
 * the table while dropping the table's *body* contract is the drift this module
 * exists to remove, so the check goes through the table's own implementation
 * (`prerequisiteBodyViolations`) rather than a second copy of the markers.
 */
function contractBodyViolations(
  role: RequestArtifactRole,
  state: RequestArtifactState,
  requestType: RequestType,
  probeName: string,
  absolutePath: string
): string[] {
  const prerequisite = contractPrerequisite(role, state, requestType, probeName);
  if (prerequisite === null) return [];
  return prerequisiteBodyViolations(prerequisite, readFileSync(absolutePath, 'utf8'));
}

/** Re-exported so existing importers keep one import path; the builder and the
 *  table it filters live in `pipeline-verify-rd-phase.ts`. */
export { rdGatesForType };

/** Resolve RD evidence files (prd-handoff / bug-analysis / code-review / security-review / perf-baseline)
 *  by probing canonical + legacy paths for each gate. Mutates the gate.passed /
 *  gate.detail fields in place and pushes violations / nextActions. Returns the
 *  updated tracker. Verbatim-move from `pipeline-verify-service.ts`. */
export function resolveRdEvidencePaths(
  gates: PipelineGate[],
  rdEvidenceDir: string,
  projectRoot: string,
  rid: string,
  requestType: RequestType,
  violations: string[],
  nextActions: string[],
  tracker: CanonicalPathTracker
): CanonicalPathTracker {
  // The path each gate is about, read off the table that declared the gate —
  // not a second path table. The contract is consulted first — see
  // `contractEvidencePaths`. A scope that is not one path segment names no
  // session directory, so no canonical candidate can exist for it.
  const resolvedScope = tryGetSessionDir(projectRoot, rdEvidenceDir);
  let anyEvidenceResolved = tracker.anyEvidenceResolved;
  let allResolvedPathsCanonical = tracker.allResolvedPathsCanonical;
  for (const gate of gates.slice(1)) {
    const probeName = rdEvidenceProbe(gate.name);
    const relativePaths = (
      contractEvidencePaths('rd', 'qa-handoff', requestType, probeName) ?? [probeName]
    ).map((relative) => relative.replace('<rid>', rid));
    const primaryRelativePath = relativePaths[0]!;
    // A display path for the "missing" detail; identical to what the old
    // hand-rolled join produced, without re-composing the runtime root.
    const canonicalPath = join(defaultStateRoot(projectRoot), rdEvidenceDir, primaryRelativePath);
    // Two independent axes, kept apart because they mean different things:
    //   - `legacyRoot` — the file sits under a pre-F3 session home
    //     (`.peaks/<sid>/…` or `.peaks/_runtime/change/<sid>/…`). That is a
    //     misplaced write, and it is the DEPRECATION violation's subject.
    //   - `legacyForm` — the file sits under one of the contract's declared
    //     `legacyRelativePaths`. The contract accepts those on purpose ("a
    //     legacy hit must keep the gate open, or existing sessions would fail
    //     the transition on upgrade"), so this is reported through
    //     `acceptedForm` and is *not* a violation.
    const candidates: Array<{ path: string; legacyRoot: boolean; legacyForm: boolean }> = [];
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
    const hit = candidates.find((candidate) => existsSync(candidate.path));
    if (hit !== undefined) {
      anyEvidenceResolved = true;
      if (hit.legacyRoot) allResolvedPathsCanonical = false;
      // Existing is not the contract — the file must also satisfy the body
      // markers the table pins for this prereq (see `contractBodyViolations`).
      const bodyViolations = contractBodyViolations(
        'rd',
        'qa-handoff',
        requestType,
        probeName,
        hit.path
      );
      if (bodyViolations.length > 0) {
        gate.passed = false;
        gate.detail = `${hit.path} — ${bodyViolations.join('; ')}`;
        violations.push(
          `RD evidence does not satisfy the contract: ${gate.description} (${primaryRelativePath}) — ${bodyViolations.join('; ')}`
        );
        nextActions.push(
          `Fix .peaks/_runtime/${rdEvidenceDir}/${primaryRelativePath} to satisfy the contract: ${bodyViolations.join('; ')}`
        );
      } else {
        gate.passed = true;
        gate.detail =
          hit.path +
          (hit.legacyRoot ? ' [DEPRECATION_LEGACY_PATH_USED]' : '') +
          (hit.legacyForm ? ' [LEGACY_EVIDENCE_PATH]' : '');
      }
      if (hit.legacyRoot) {
        violations.push(
          `DEPRECATION_LEGACY_PATH_USED: ${hit.path} — move the file into .peaks/_runtime/${rdEvidenceDir}/${primaryRelativePath} (the canonical location) so subsequent runs resolve on the canonical path. The legacy \`peaks workspace migrate-change-scope\` helper was removed in v2.19.0; use \`peaks workspace migrate\` to relocate misplaced content.`
        );
      }
    } else {
      const prerequisite = contractPrerequisite('rd', 'qa-handoff', requestType, probeName);
      const soft =
        prerequisite === null
          ? null
          : missingPrerequisiteWarning(prerequisite, primaryRelativePath);
      if (soft !== null && soft.expiredWindow === undefined) {
        gate.passed = true;
        gate.detail = `missing (back-compat until ${prerequisite?.backCompatUntil ?? 'a-future-release'})`;
        nextActions.push(
          `${soft.code}: .peaks/_runtime/${rdEvidenceDir}/${primaryRelativePath} is still owed — ${soft.message}`
        );
      } else {
        gate.detail = `missing: ${canonicalPath}`;
        violations.push(`RD evidence missing: ${gate.description} (${primaryRelativePath})`);
        nextActions.push(`Create .peaks/_runtime/${rdEvidenceDir}/${primaryRelativePath}`);
      }
    }
  }
  return { anyEvidenceResolved, allResolvedPathsCanonical };
}

/** Resolve QA evidence files (test-cases / test-report) by probing canonical
 *  + legacy paths for each gate. Mutates the gate.passed / gate.detail fields
 *  in place and pushes violations / nextActions. Returns the updated tracker.
 *  Verbatim-move from `pipeline-verify-service.ts`.
 *
 *  The `security-findings` / `performance-findings` branches that used to live
 *  here are gone: those artifacts are not in any `qa:verdict-issued` table
 *  (v2.11.0 D1/D4), and the evidence they stood for is resolved on the RD side
 *  at the contract's own paths (`audit/security-<rid>.md`,
 *  `audit/perf-<rid>.md`). */
export function resolveQaEvidencePaths(
  gates: PipelineGate[],
  projectRoot: string,
  rdEvidenceDir: string,
  requestType: RequestType,
  rid: string,
  violations: string[],
  nextActions: string[],
  tracker: CanonicalPathTracker
): CanonicalPathTracker {
  // Derived from the declared gates — a restatement could resolve a renamed path.
  const QA_EVIDENCE_PROBE: Record<string, string> = Object.fromEntries(
    QA_EVIDENCE_GATES.map((gate) => [gate.name, gate.relativePath] as const)
  );
  // Same scope rule as the RD side; the legacy probes still run.
  const resolvedScope = tryGetSessionDir(projectRoot, rdEvidenceDir);
  let anyEvidenceResolved = tracker.anyEvidenceResolved;
  let allResolvedPathsCanonical = tracker.allResolvedPathsCanonical;
  for (const gate of gates.slice(1)) {
    const probeName = QA_EVIDENCE_PROBE[gate.name]!;
    const relativePaths = (
      contractEvidencePaths('qa', 'verdict-issued', requestType, probeName) ?? [probeName]
    ).map((relative) => relative.replace('<rid>', rid));
    const primaryRelativePath = relativePaths[0]!;
    const canonicalQaPath = join(defaultStateRoot(projectRoot), rdEvidenceDir, primaryRelativePath);
    const candidates: Array<{ path: string; legacyRoot: boolean }> = [];
    for (const relative of relativePaths) {
      const roots: Array<[string, boolean]> = [
        [join(projectRoot, '.peaks', rdEvidenceDir), true],
        [join(defaultStateRoot(projectRoot), 'change', rdEvidenceDir), true]
      ];
      if (resolvedScope.ok) roots.unshift([resolvedScope.dir, false]);
      for (const [root, legacyRoot] of roots) {
        candidates.push({ path: join(root, relative), legacyRoot });
      }
    }
    const hit = candidates.find((candidate) => existsSync(candidate.path));
    if (hit !== undefined) {
      anyEvidenceResolved = true;
      if (hit.legacyRoot) allResolvedPathsCanonical = false;
      // Same contract check as the RD side: the `test-report` / `test-cases`
      // prereqs pin `## Test execution` / `## Test cases` / `test(`, and a
      // checker that only probed existence reported green on files the
      // `qa:verdict-issued` gate rejects.
      const bodyViolations = contractBodyViolations(
        'qa',
        'verdict-issued',
        requestType,
        probeName,
        hit.path
      );
      if (bodyViolations.length > 0) {
        gate.passed = false;
        gate.detail = `${hit.path} — ${bodyViolations.join('; ')}`;
        violations.push(
          `QA evidence does not satisfy the contract: ${gate.description} (${primaryRelativePath}) — ${bodyViolations.join('; ')}`
        );
        nextActions.push(
          `Fix .peaks/_runtime/${rdEvidenceDir}/${primaryRelativePath} to satisfy the contract: ${bodyViolations.join('; ')}`
        );
      } else {
        gate.passed = true;
        gate.detail = hit.path + (hit.legacyRoot ? ' [DEPRECATION_LEGACY_PATH_USED]' : '');
      }
      if (hit.legacyRoot) {
        violations.push(
          `DEPRECATION_LEGACY_PATH_USED: ${hit.path} — move the file into .peaks/_runtime/${rdEvidenceDir}/${primaryRelativePath} (the canonical location) so subsequent runs resolve on the canonical path. The legacy \`peaks workspace migrate-change-scope\` helper was removed in v2.19.0; use \`peaks workspace migrate\` to relocate misplaced content.`
        );
      }
    } else {
      gate.detail = `missing: ${canonicalQaPath}`;
      violations.push(`QA evidence missing: ${gate.description} (${primaryRelativePath})`);
      nextActions.push(`Create .peaks/_runtime/${rdEvidenceDir}/${primaryRelativePath}`);
    }
  }
  return { anyEvidenceResolved, allResolvedPathsCanonical };
}
