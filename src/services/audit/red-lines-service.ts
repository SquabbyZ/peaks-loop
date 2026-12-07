/**
 * red-lines-service — main entry. Orchestrates the three tree scanners,
 * the classifier, and the backing detector, then assembles the final
 * RedLineAudit envelope.
 *
 * Pipeline (per openspec/changes/2026-06-11-l2-1-redlines-audit/design.md):
 *   1. Run all 3 scanners in parallel (skills, rules, openspec)
 *   2. Classifier turns MarkdownLine[] into RedLineEntry[]
 *   3. Backing detector re-classifies each entry (cli-backed vs partial vs prose-only)
 *   4. Tally + return RedLineAudit
 *
 * Sub-agent-sid enforcer (Task 2) is also invoked here: it dogfoods Slice 0.5
 * sid-naming-guard and adds any invalid sids as warnings.
 */

import { classifyFiles } from './classifier.js';
import { classifyBackingBatch } from './backing-detector.js';
import { computeLiveEnforcers } from './enforcer-liveness.js';
import { RED_LINE_CATALOG } from './red-line-catalog.js';
import { scanSkillsTree } from './scanners/skills-tree-scanner.js';
import { scanRulesTree } from './scanners/rules-tree-scanner.js';
import { scanOpenSpecTree } from './scanners/openspec-scanner.js';
import { findInvalidSubAgentSids, findInvalidRuntimeSids } from './enforcers/sub-agent-sid.js';
import type { EnforcerFinding, RedLineAudit, ScanWarning } from './types.js';
import { buildFileInputs, tally } from './red-lines-service-helpers.js';
import {
  collectDesignDraftFindings,
  collectOpenSpecFindings,
  collectPreRdScanFindings,
  collectPrototypeFidelityFindings,
  collectStatusHeaderFindings
} from './red-lines-service-findings-project.js';
import {
  collectAuditRegressionFindings,
  collectCatalogGovernanceFindings,
  collectSkillLintFindings
} from './red-lines-service-findings-skills.js';

export interface RedLinesServiceInput {
  readonly projectRoot: string;
}

export interface RedLinesServiceResult {
  readonly audit: RedLineAudit;
  readonly warnings: readonly ScanWarning[];
}

type SidScan = ReturnType<typeof findInvalidSubAgentSids>;

function collectSidWarnings(subAgentSids: SidScan, runtimeSids: SidScan): ScanWarning[] {
  const warnings: ScanWarning[] = [];
  if (subAgentSids.scanned && subAgentSids.invalid.length > 0) {
    for (const sid of subAgentSids.invalid) {
      warnings.push({
        file: '.peaks/_sub_agents/' + sid,
        message: `invalid sub-agent sid: "${sid}" (does not match isValidSessionId)`
      });
    }
  }
  if (runtimeSids.scanned && runtimeSids.invalid.length > 0) {
    for (const sid of runtimeSids.invalid) {
      warnings.push({
        file: '.peaks/_runtime/' + sid,
        message: `invalid runtime sid: "${sid}" (does not match isValidSessionId)`
      });
    }
  }
  return warnings;
}

function collectSidFindings(subAgentSids: SidScan, runtimeSids: SidScan): EnforcerFinding[] {
  const enforcerFindings: EnforcerFinding[] = [];
  if (subAgentSids.scanned && subAgentSids.invalid.length > 0) {
    for (const sid of subAgentSids.invalid) {
      enforcerFindings.push({
        enforcerId: 'rl-sub-agent-sid-001',
        rule: 'Sub-Agent SID Isolation',
        severity: 'fail',
        file: `.peaks/_sub_agents/${sid}`,
        detail: `invalid sub-agent sid: "${sid}" (does not match isValidSessionId)`
      });
    }
  }
  if (runtimeSids.scanned && runtimeSids.invalid.length > 0) {
    for (const sid of runtimeSids.invalid) {
      enforcerFindings.push({
        enforcerId: 'rl-sub-agent-sid-001',
        rule: 'Sub-Agent SID Isolation',
        severity: 'fail',
        file: `.peaks/_runtime/${sid}`,
        detail: `invalid runtime sid: "${sid}" (does not match isValidSessionId)`
      });
    }
  }
  return enforcerFindings;
}

interface RemainingFindingsInput {
  readonly projectRoot: string;
  readonly sessionJsonPath: string;
  readonly backedSize: number;
  readonly proseOnly: number;
  readonly observedMs: number;
  readonly warnings: ScanWarning[];
}

function collectRemainingFindings(input: RemainingFindingsInput): EnforcerFinding[] {
  const enforcerFindings: EnforcerFinding[] = [];
  // 3. pre-rd-scan — check whether project-scan.md and standards-preflight.json exist
  //    for the current session.
  enforcerFindings.push(...collectPreRdScanFindings(input.projectRoot, input.sessionJsonPath));
  // 4. design-draft-confirm — check the current change-id's design-draft.md.
  enforcerFindings.push(...collectDesignDraftFindings(input.projectRoot));
  // 5. prototype-fidelity — scan recent src/ files for stub markers.
  enforcerFindings.push(...collectPrototypeFidelityFindings(input.projectRoot));
  // 6+7. P2-a/P2-b lint-style and reference-shape enforcers.
  enforcerFindings.push(...collectSkillLintFindings(input.projectRoot, input.warnings));
  // 8. P2-b Theme L — audit regression enforcers.
  enforcerFindings.push(
    ...collectAuditRegressionFindings(input.projectRoot, input.backedSize, input.observedMs)
  );
  // P2-a Theme F (project-level): openspec proposals.
  enforcerFindings.push(...collectOpenSpecFindings(input.projectRoot));
  // P2-a Theme C (session log): status header presence.
  enforcerFindings.push(...collectStatusHeaderFindings(input.projectRoot, input.sessionJsonPath));
  // P2-a Theme G: catalog governance.
  enforcerFindings.push(...collectCatalogGovernanceFindings(input.backedSize, input.proseOnly));
  return enforcerFindings;
}

interface AllWarningsInput {
  readonly skills: ReturnType<typeof scanSkillsTree>;
  readonly rules: ReturnType<typeof scanRulesTree>;
  readonly openspec: ReturnType<typeof scanOpenSpecTree>;
  readonly classified: ReturnType<typeof classifyFiles>;
  readonly backed: ReturnType<typeof classifyBackingBatch>;
  readonly liveness: ReturnType<typeof computeLiveEnforcers>;
  readonly subAgentSids: SidScan;
  readonly runtimeSids: SidScan;
}

function collectAllWarnings(input: AllWarningsInput): ScanWarning[] {
  const warnings: ScanWarning[] = [
    ...input.skills.warnings,
    ...input.rules.warnings,
    ...input.openspec.warnings,
    ...input.classified.warnings.map((message) => ({ file: '(classifier)', message })),
    ...input.backed.warnings.map((message) => ({ file: '(backing-detector)', message })),
    ...input.liveness.warnings.map((message) => ({ file: '(enforcer-liveness)', message }))
  ];

  // A9: name every enforcer that was downgraded, so the drop in
  // `cliBacked` is attributable rather than mysterious.
  if (input.liveness.unknown) {
    warnings.push({
      file: '(enforcer-liveness)',
      message:
        'no src/ tree under the project root; enforcer liveness is undecidable, so `cli-backed` falls back to the pre-A9 "the enforcer file exists" rule'
    });
  }
  for (const ref of input.backed.deadEnforcers) {
    warnings.push({
      file: ref,
      message:
        'enforcer file exists but nothing outside src/services/audit/enforcers/ imports it; red lines backed by it are counted as prose-only'
    });
  }
  warnings.push(...collectSidWarnings(input.subAgentSids, input.runtimeSids));
  return warnings;
}

export function runRedLinesAudit(input: RedLinesServiceInput): RedLinesServiceResult {
  // Capture the audit start time. The P2-b runtime-budget enforcer
  // uses this to assert that peaks audit red-lines completes in
  // < 2 seconds on a 100-reference project.
  const auditStartMs = Date.now();

  const skills = scanSkillsTree({ projectRoot: input.projectRoot });
  const rules = scanRulesTree({ projectRoot: input.projectRoot });
  const openspec = scanOpenSpecTree({ projectRoot: input.projectRoot });

  const fileInputs = buildFileInputs(skills, rules, openspec);
  const classified = classifyFiles(fileInputs);

  // A9: `cli-backed` requires a call site, not just a file on disk. The
  // live set is computed once for the whole catalog; `null` means the
  // project has no `src/` tree and liveness is undecidable, in which case
  // the detector falls back to the pre-A9 "file exists" rule.
  const liveness = computeLiveEnforcers(
    input.projectRoot,
    RED_LINE_CATALOG.map((entry) => entry.enforcerRef).filter((ref): ref is string => ref !== null)
  );
  const backed = classifyBackingBatch(classified.entries, input.projectRoot, liveness.live);

  // Sub-agent-sid enforcer (Task 2): dogfoods Slice 0.5 sid-naming-guard.
  const subAgentSids = findInvalidSubAgentSids(input.projectRoot);
  const runtimeSids = findInvalidRuntimeSids(input.projectRoot);

  const warnings = collectAllWarnings({
    skills,
    rules,
    openspec,
    classified,
    backed,
    liveness,
    subAgentSids,
    runtimeSids
  });

  const counts = tally(backed.entries);

  // L2.4 P2-b: invoke the 5 P0/P1 file-system enforcers during the scan.
  // Each enforcer function returns a structured result; we convert to
  // EnforcerFinding[] and add to the audit output. The audit scanner
  // actually CALLS the enforcers, not just catalogs them.
  const sessionJsonPath = `${input.projectRoot}/.peaks/_runtime/session.json`;
  const enforcerFindings: EnforcerFinding[] = [
    ...collectSidFindings(subAgentSids, runtimeSids),
    ...collectRemainingFindings({
      projectRoot: input.projectRoot,
      sessionJsonPath,
      backedSize: backed.entries.length,
      proseOnly: counts.proseOnly,
      observedMs: Date.now() - auditStartMs,
      warnings
    })
  ];

  const audit: RedLineAudit = {
    totalRedLines: counts.totalRedLines,
    cliBacked: counts.cliBacked,
    partial: counts.partial,
    proseOnly: counts.proseOnly,
    audit: backed.entries,
    enforcerFindings
  };

  return { audit, warnings };
}
