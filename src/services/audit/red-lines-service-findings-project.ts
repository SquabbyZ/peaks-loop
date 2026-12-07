/**
 * red-lines-service-findings-project — enforcer findings derived from the
 * project tree itself (pre-RD scan, design draft, prototype fidelity,
 * OpenSpec proposals, session log). Each collector preserves the ordering
 * and messages the orchestrator used inline.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { EnforcerFinding } from './types.js';
import { checkPreRdScan } from './enforcers/pre-rd-scan.js';
import { checkDesignDraftConfirmation } from './enforcers/design-draft-confirm.js';
import { findStubMarkers } from './enforcers/prototype-fidelity.js';
import {
  lintOpenSpecAcceptanceBullets,
  lintOpenSpecSpecReference
} from './enforcers/lint-workflow-shape.js';
import { lintStatusHeader } from './enforcers/lint-output-style.js';

/** Most-recently-listed src files sampled for stub markers. */
const PROTOTYPE_SAMPLE_LIMIT = 50;

/** Maximum stub-marker findings reported for the sample. */
const STUB_FINDINGS_LIMIT = 10;

/** Characters of a stub-marker line quoted in the finding detail. */
const STUB_SNIPPET_PREVIEW_LENGTH = 50;

/** Extensions the prototype-fidelity walker inspects. */
const PROTOTYPE_SOURCE_EXTENSIONS = /\.(ts|tsx|js|mjs)$/;

export function collectPreRdScanFindings(
  projectRoot: string,
  sessionJsonPath: string
): EnforcerFinding[] {
  const enforcerFindings: EnforcerFinding[] = [];
  if (!existsSync(sessionJsonPath)) return enforcerFindings;
  try {
    const sessionData = JSON.parse(readFileSync(sessionJsonPath, 'utf8')) as {
      peakSessionId?: string;
    };
    if (typeof sessionData.peakSessionId === 'string' && sessionData.peakSessionId.length > 0) {
      const preRd = checkPreRdScan({
        projectRoot,
        sessionId: sessionData.peakSessionId
      });
      if (!preRd.archetypeScanned) {
        enforcerFindings.push({
          enforcerId: 'rl-pre-rd-scan-001',
          rule: 'Pre-RD Scan: Archetype Detected',
          severity: 'warn',
          file: preRd.archetypeReportPath,
          detail: 'project-scan.md not produced; rd work has no archetype context'
        });
      }
      if (!preRd.standardsPreflightDone) {
        enforcerFindings.push({
          enforcerId: 'rl-pre-rd-scan-002',
          rule: 'Pre-RD Scan: Standards Preflight',
          severity: 'warn',
          file: preRd.standardsReportPath,
          detail: 'standards-preflight.json not produced; rd work has no project standards context'
        });
      }
    }
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    // skip
  }
  return enforcerFindings;
}

export function collectDesignDraftFindings(projectRoot: string): EnforcerFinding[] {
  const enforcerFindings: EnforcerFinding[] = [];
  // 4. design-draft-confirm — check the current change-id's design-draft.md.
  //    The change-id is the .peaks/_runtime/<sessionId>/ui/design-draft.md path.
  //    For the audit, we look for any .peaks/*/ui/design-draft.md.
  const peaksDir = `${projectRoot}/.peaks`;
  if (!existsSync(peaksDir)) return enforcerFindings;
  try {
    const entries = readdirSync(peaksDir);
    for (const entry of entries) {
      if (entry === '_runtime' || entry === '_sub_agents' || entry.startsWith('.')) continue;
      const designCheck = checkDesignDraftConfirmation({
        projectRoot,
        sessionId: entry
      });
      if (designCheck.draftExists && !designCheck.confirmed) {
        enforcerFindings.push({
          enforcerId: 'rl-design-draft-confirm-002',
          rule: 'Design-Draft Confirm: Confirmed State',
          severity: 'warn',
          file: designCheck.draftPath,
          detail: 'design-draft.md exists but is not confirmed (no "confirmed" marker)'
        });
      }
    }
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    // skip
  }
  return enforcerFindings;
}

function collectSourceFilePaths(projectRoot: string): string[] {
  const srcDir = `${projectRoot}/src`;
  if (!existsSync(srcDir)) return [];
  const allFiles: string[] = [];
  const walk = (dir: string): void => {
    const ents = readdirSync(dir, { withFileTypes: true });
    for (const e of ents) {
      const full = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name === 'node_modules' || e.name === 'dist') continue;
        walk(full);
      } else if (e.isFile() && PROTOTYPE_SOURCE_EXTENSIONS.test(e.name)) {
        const rel = full
          .slice(projectRoot.length + 1)
          .split('\\')
          .join('/');
        allFiles.push(rel);
      }
    }
  };
  walk(srcDir);
  return allFiles;
}

export function collectPrototypeFidelityFindings(projectRoot: string): EnforcerFinding[] {
  const enforcerFindings: EnforcerFinding[] = [];
  // 5. prototype-fidelity — scan recent src/ files for stub markers
  //    (TODO/FIXME/XXX). Limit to the first sample to keep scan fast.
  try {
    const sample = collectSourceFilePaths(projectRoot).slice(0, PROTOTYPE_SAMPLE_LIMIT);
    if (sample.length === 0) return enforcerFindings;
    const stubHits = findStubMarkers({ projectRoot, filePaths: sample });
    for (const hit of stubHits.stubMarkers.slice(0, STUB_FINDINGS_LIMIT)) {
      enforcerFindings.push({
        enforcerId: 'rl-prototype-fidelity-001',
        rule: 'Prototype Fidelity: No Stub Markers',
        severity: 'warn',
        file: hit.filePath,
        detail: `stub marker "${hit.pattern}" at line containing: ${hit.snippet.slice(0, STUB_SNIPPET_PREVIEW_LENGTH)}`
      });
    }
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    // skip
  }
  return enforcerFindings;
}

export function collectOpenSpecFindings(projectRoot: string): EnforcerFinding[] {
  const enforcerFindings: EnforcerFinding[] = [];
  // P2-a Theme F (project-level): openspec proposals.
  try {
    const openspecHits = [
      ...lintOpenSpecAcceptanceBullets(projectRoot),
      ...lintOpenSpecSpecReference(projectRoot)
    ];
    for (const hit of openspecHits) {
      enforcerFindings.push({
        enforcerId: hit.catalogId,
        rule: hit.rule,
        severity: 'warn',
        file: hit.file,
        detail: `line ${hit.line}: ${hit.matchedText}`
      });
    }
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    // skip
  }
  return enforcerFindings;
}

export function collectStatusHeaderFindings(
  projectRoot: string,
  sessionJsonPath: string
): EnforcerFinding[] {
  const enforcerFindings: EnforcerFinding[] = [];
  // P2-a Theme C (session log): status header presence. Reads
  // .peaks/_runtime/<sid>/session.log. Soft check: if no session
  // log is present (e.g. dogfood on a fresh project), the enforcer
  // returns an empty array.
  try {
    let peakSessionId = '';
    if (existsSync(sessionJsonPath)) {
      const sessionData = JSON.parse(readFileSync(sessionJsonPath, 'utf8')) as {
        peakSessionId?: string;
      };
      if (typeof sessionData.peakSessionId === 'string') {
        peakSessionId = sessionData.peakSessionId;
      }
    }
    if (peakSessionId.length > 0) {
      const statusHits = lintStatusHeader(projectRoot, peakSessionId);
      for (const hit of statusHits) {
        enforcerFindings.push({
          enforcerId: hit.catalogId,
          rule: hit.rule,
          severity: 'warn',
          file: hit.file,
          detail: `line ${hit.line}: ${hit.matchedText}`
        });
      }
    }
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    // skip
  }
  return enforcerFindings;
}
