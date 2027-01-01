import { readFile } from 'node:fs/promises';

import { designFidelityViolations } from './design-fidelity-prerequisite.js';
import { emitPrereqTransitionEvent } from './prerequisite-transition-event.js';
import { isUnsafePathInput } from '../../shared/path-safety.js';
import { bodyViolationsIfDeclared, missingPrerequisiteWarning } from './prerequisite-checks.js';
import { PREREQUISITES_BY_TYPE } from './prerequisite-tables.js';
import {
  resolvePrerequisiteAbsolutePathWithFallback,
  resolvePrerequisitePath,
  sessionRootsFor
} from './prerequisite-path-resolver.js';
import type { RequestArtifactRole, RequestArtifactState } from './request-artifact-service.js';

// The commit-leg expiry gate lives in its own module to keep this file under
// the file-size cap; re-exported here so every caller keeps one import site.
export {
  checkExpiredBackCompatCommitGate,
  type ExpiredBackCompatCommitGateOptions
} from './backcompat-acceptance.js';

// The request-type tables moved to `prerequisite-tables.ts` for the same
// file-size reason; re-exported so every existing importer keeps its site.
export { PREREQUISITES_BY_TYPE };

export type RequestType = 'feature' | 'bugfix' | 'refactor' | 'docs' | 'config' | 'chore';

export const VALID_REQUEST_TYPES: ReadonlyArray<RequestType> = [
  'feature',
  'bugfix',
  'refactor',
  'docs',
  'config',
  'chore'
];

export const DEFAULT_REQUEST_TYPE: RequestType = 'feature';

export function isRequestType(value: string): value is RequestType {
  return (VALID_REQUEST_TYPES as ReadonlyArray<string>).includes(value);
}

export type ArtifactPrerequisite = {
  /** Relative path under `.peaks/_runtime/<session-id>/`. May contain `<rid>` placeholder. */
  relativePath: string;
  /** Human-readable description of what this artifact represents. */
  description: string;
  /** Optional content markers — when set, the file must contain ALL of these (case-insensitive substring). */
  mustContain?: ReadonlyArray<string>;
  /**
   * Optional content markers — when set, the file must contain AT LEAST ONE of
   * these (case-insensitive substring). Use this for escape-hatch patterns
   * (e.g. perf-baseline's "Results table" OR "N/A — no perf surface" stub).
   * `mustContain` and `mustContainAny` are independent: when both are set,
   * `mustContain` markers must all be present AND at least one `mustContainAny`
   * marker must be present.
   */
  mustContainAny?: ReadonlyArray<string>;
  /**
   * Slice 2.6.1.F: structural heading markers — when set, the file must
   * contain ALL of these as markdown headings (line beginning with `#`–`###`
   * followed by the marker, case-insensitive). This prevents a file from
   * passing the gate by simply mentioning the marker as prose. Use this for
   * section-anchored gates like the karpathy 4-guideline review.
   * Independent of `mustContain` / `mustContainAny`.
   */
  headingMustContain?: ReadonlyArray<string>;
  /**
   * The immediately previous location of this artifact. When
   * `relativePath` does not resolve on disk, the resolver tries this
   * path before reporting the prereq as missing.
   *
   * This field is a published surface, not just a private hint:
   * `verify-pipeline`'s `contractEvidencePaths()`
   * (`src/services/workflow/pipeline-verify-gate-support.ts`) reads it
   * to build its probe list, so it must keep meaning "the one path a
   * previous release wrote". Do not repurpose it as a general list —
   * add older tiers to `legacyRelativePaths` instead.
   *
   * Body checks (`mustContain` / `mustContainAny` /
   * `headingMustContain`) apply to whichever path resolved — the
   * gate does not distinguish which path served the file. That is
   * deliberate: a legacy hit must keep the gate open, or existing
   * sessions would fail the transition on upgrade.
   */
  legacyRelativePath?: string;
  /**
   * Further, older locations, tried **in declared order** after
   * `legacyRelativePath`. The two audit artifacts have a two-release
   * history, and the oldest tier still has to resolve on disk.
   */
  legacyRelativePaths?: ReadonlyArray<string>;
  /** Back-compat window — a missing file warns instead of failing; see `prerequisite-checks.ts`. */
  backCompat?: boolean;
  /** The release that CLOSES that window (e.g. `v2.14.0`); the warning code's suffix. */
  backCompatUntil?: string;
  /** When set, a missing file HARD-FAILS at the transition gate once that window closes. */
  hardFailAfterWindow?: boolean;
  /**
   * A check the file resolver cannot express: whether this prerequisite is
   * unmet depends on the project's own state, not on a file at `relativePath`.
   * `design-fidelity` is answered by the read-only checker in
   * `design-fidelity-prerequisite.ts`; `relativePath` then names the artifact
   * class for the contract block and the path census, never a file the
   * resolver probes.
   */
  dynamicGate?: 'design-fidelity';
};

// The result/option shapes moved to `prerequisite-check-types.ts` for the
// file-size cap; re-exported so every importer keeps its site.
export type {
  CheckPrerequisitesOptions,
  PrerequisiteCheckResult
} from './prerequisite-check-types.js';
import type {
  CheckPrerequisitesOptions,
  PrerequisiteCheckResult
} from './prerequisite-check-types.js';

export function getPrerequisitesFor(
  role: RequestArtifactRole,
  newState: RequestArtifactState,
  requestType: RequestType
): ReadonlyArray<ArtifactPrerequisite> {
  const table = PREREQUISITES_BY_TYPE[requestType];
  return table[`${role}:${newState}`] ?? [];
}

type MissingEntries = PrerequisiteCheckResult['missing'];
type WarningEntries = PrerequisiteCheckResult['warnings'];

/** Probe the type's table rows against disk, appending unmet prerequisites. */
async function collectRequirementViolations(
  requirements: ReadonlyArray<ArtifactPrerequisite>,
  options: CheckPrerequisitesOptions,
  roots: ReturnType<typeof sessionRootsFor>,
  { missing, warnings }: { missing: MissingEntries; warnings: WarningEntries }
): Promise<void> {
  for (const prerequisite of requirements) {
    // The conditional rows decide from the project's own state and read their
    // evidence themselves; the file resolver would report a directory-shaped
    // path as absent and lock every project without a design contract.
    if (prerequisite.dynamicGate === 'design-fidelity') {
      missing.push(
        ...(await designFidelityViolations({
          projectRoot: options.projectRoot,
          sessionId: options.sessionId
        }))
      );
      continue;
    }
    const relative = resolvePrerequisitePath(prerequisite, options.requestId);
    const absolute = await resolvePrerequisiteAbsolutePathWithFallback(
      roots.canonical,
      roots.legacy,
      prerequisite,
      options.requestId
    );
    if (absolute === null) {
      // A `backCompat` prerequisite downgrades a missing file to a warning, NOT
      // a hard failure; v2.14.0/v2.15.0 re-elevate it. The decision and the
      // code that names the artifact live in `prerequisite-checks.ts`.
      const softWarning = missingPrerequisiteWarning(
        prerequisite,
        relative,
        options.installedVersion
      );
      if (softWarning !== null) {
        warnings.push(softWarning);
        continue;
      }
      missing.push({ kind: 'absent', path: relative, description: prerequisite.description });
      continue;
    }
    // Read handed over as a thunk: the no-body-contract guard lives with the check.
    const bodyViolations = await bodyViolationsIfDeclared(prerequisite, () =>
      readFile(absolute, 'utf8')
    );
    for (const description of bodyViolations) {
      missing.push({ kind: 'body', path: relative, description });
    }
  }
}

/**
 * The handoff's own `gateEvidence` DECLARATION must be true — every path it
 * names must exist. Guarded on `rd:qa-handoff` because that IS Gate C, and
 * placed after the table loop so it inherits the same `missing` / `warnings`
 * arithmetic. The import is dynamic because `gate-evidence-derivation.ts`
 * reaches `handoff-service.ts`, which imports `request-artifact-service.ts`,
 * which imports this module: a static edge would close a runtime import cycle.
 */
async function collectHandoffDeclaredEvidence(
  options: CheckPrerequisitesOptions,
  missing: MissingEntries,
  warnings: WarningEntries
): Promise<void> {
  const { checkDeclaredGateEvidence } = await import('../prd/gate-evidence-derivation.js');
  const declaredEvidence = await checkDeclaredGateEvidence({
    projectRoot: options.projectRoot,
    sessionId: options.sessionId,
    requestId: options.requestId
  });
  missing.push(...declaredEvidence.missing);
  warnings.push(...declaredEvidence.warnings);

  // S2.2: a dispatch record that carries an `auditPlan` must have every
  // dimension its stack profile added named in the matching audit artifact.
  // No plan (every pre-S2.2 dispatch) leaves the request exactly as it was.
  const { auditPlanCoverageViolations } = await import('../rd/audit-plan-gate.js');
  const auditPlan = await auditPlanCoverageViolations(options);
  missing.push(...auditPlan.missing);
  warnings.push(...auditPlan.warnings);

  // The security audit artifact declares the paths it judged; the check
  // re-hashes them, so a repair after the audit is refused by name. An
  // artifact with no declaration is refused here, not waved through.
  const { describeJudgedRefusal, verifyJudgedDeclaration } =
    await import('../audit-independent/judged-declaration-check.js');
  for (const gap of verifyJudgedDeclaration({
    projectRoot: options.projectRoot,
    sessionId: options.sessionId,
    requestId: options.requestId
  }).refusals) {
    missing.push({ kind: 'body', path: gap.artifact, description: describeJudgedRefusal(gap) });
  }
}

/**
 * F12 (G25): the PRD `handed-off` transition is the Step 2.5 best-practice /
 * co-design moment. A scan artifact OR a recorded skip satisfies it; neither
 * present is a NAMED warning (never a silent pass, never a hard gate).
 */
async function collectBestPracticeStep25Warning(
  options: CheckPrerequisitesOptions,
  warnings: WarningEntries
): Promise<void> {
  const { findBestPracticeStep25Evidence, BEST_PRACTICE_STEP25_MISSING_CODE } =
    await import('../prd/best-practice-step25.js');
  if (findBestPracticeStep25Evidence(options.projectRoot).kind === 'absent') {
    warnings.push({
      path: 'best-practice/<date>-<intent>.md',
      code: BEST_PRACTICE_STEP25_MISSING_CODE,
      message:
        'Step 2.5 best-practice / co-design check has no recorded scan artifact and no ' +
        'recorded skip. Run `peaks best-practice-scan --intent <goal>` (a synthetic run ' +
        'records an explicit SKIPPED refusal) before relying on this handoff.'
    });
  }
}

export async function checkPrerequisites(
  options: CheckPrerequisitesOptions
): Promise<PrerequisiteCheckResult> {
  const requirements = getPrerequisitesFor(options.role, options.newState, options.requestType);
  if (requirements.length === 0) {
    return { ok: true, missing: [], warnings: [] };
  }
  // Repair R5. The session id is joined into BOTH roots below and then probed
  // on disk. With `../../../PWNED-R34` the joins resolved outside the project
  // root and the prerequisite probes ran there. Guarded at the sink, not at
  // the caller, for the same reason `requestArtifactRequestsDir` is.
  if (options.sessionId !== undefined && isUnsafePathInput(options.sessionId)) {
    throw new Error(`Invalid session id: ${options.sessionId} (must be a single path segment)`);
  }
  // The resolver probes 2 tiers (canonical post-F3, then legacy pre-F3); both
  // tiers live in the resolver, so the commit gate and this transition probe
  // the same directories.
  const roots = sessionRootsFor(options.projectRoot, options.sessionId);
  const missing: MissingEntries = [];
  const warnings: WarningEntries = [];
  await collectRequirementViolations(requirements, options, roots, { missing, warnings });

  if (options.role === 'rd' && options.newState === 'qa-handoff') {
    await collectHandoffDeclaredEvidence(options, missing, warnings);
  }

  if (options.role === 'prd' && options.newState === 'handed-off') {
    await collectBestPracticeStep25Warning(options, warnings);
  }

  const result: PrerequisiteCheckResult = { ok: missing.length === 0, missing, warnings };
  if (options.emitEvents === false) return result;
  emitPrereqTransitionEvent({
    projectRoot: options.projectRoot,
    sessionId: options.sessionId ?? '',
    role: options.role,
    newState: options.newState,
    requestId: options.requestId,
    result
  });
  return result;
}
