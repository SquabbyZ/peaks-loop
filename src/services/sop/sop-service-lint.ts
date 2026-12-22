import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { projectSopManifestPath, sopManifestPath } from './sop-paths.js';
import { lintGate, pushError, type GateLintContext } from './sop-service-lint-gate.js';
import { reservedIdReason } from './sop-service-scaffold.js';
import type { SopLintFinding, SopLintOptions, SopLintResult } from './sop-service-types.js';
import { SOP_ID_PATTERN, type SopGate, type SopManifest, type SopPhaseGuard } from './sop-types.js';

function lintGuard(
  guard: SopPhaseGuard,
  index: number,
  phases: Set<string>,
  findings: SopLintFinding[]
): void {
  const label = `#${index}`;
  if (typeof guard?.phase !== 'string' || !phases.has(guard.phase)) {
    pushError(
      findings,
      'GUARD_PHASE_UNKNOWN',
      `Guard ${label} binds to unknown phase "${String(guard?.phase)}"`
    );
  }
  if (typeof guard?.bash !== 'string' || guard.bash.length === 0) {
    pushError(
      findings,
      'GUARD_MISSING_PATTERN',
      `Guard ${label} requires a non-empty "bash" pattern`
    );
    return;
  }
  try {
    // eslint-disable-next-line no-new
    new RegExp(guard.bash);
  } catch {
    pushError(
      findings,
      'GUARD_INVALID_PATTERN',
      `Guard ${label} has an invalid bash regex "${guard.bash}"`
    );
  }
}

function lintManifestIdentity(
  manifest: SopManifest,
  requestedId: string,
  findings: SopLintFinding[]
): void {
  if (typeof manifest.id !== 'string' || !SOP_ID_PATTERN.test(manifest.id)) {
    pushError(
      findings,
      'INVALID_ID',
      `Manifest id "${String(manifest.id)}" is invalid (expected lowercase kebab)`
    );
    return;
  }
  const reserved = reservedIdReason(manifest.id);
  if (reserved !== null) {
    pushError(findings, 'RESERVED_ID', reserved);
  }
  if (manifest.id !== requestedId) {
    pushError(
      findings,
      'ID_MISMATCH',
      `Manifest id "${manifest.id}" does not match its directory "${requestedId}"`
    );
  }
}

/** Validate the declared phases and return the set the gate/guard checks use. */
function lintPhases(manifest: SopManifest, findings: SopLintFinding[]): Set<string> {
  const phases = Array.isArray(manifest.phases) ? manifest.phases : [];
  if (phases.length === 0) {
    pushError(findings, 'EMPTY_PHASES', 'Manifest must declare at least one phase');
  }
  const phaseSet = new Set<string>();
  for (const phase of phases) {
    if (phaseSet.has(phase)) {
      pushError(findings, 'DUPLICATE_PHASE', `Duplicate phase "${phase}"`);
    }
    phaseSet.add(phase);
  }
  return phaseSet;
}

/**
 * Non-blocking hints: surface `stripMeta: true` opt-ins so the author can
 * confirm the meta-strip behavior. Distinct from `findings` (which block lint).
 * Per PRD 006 AC6, only gates that declared `stripMeta` warn.
 */
function collectStripMetaWarnings(gates: SopGate[]): string[] {
  const warnings: string[] = [];
  for (const gate of gates) {
    if (gate?.check?.type === 'grep' && gate.check.stripMeta === true) {
      const label = typeof gate.id === 'string' && gate.id.length > 0 ? gate.id : '?';
      warnings.push(
        `Gate "${label}" declares stripMeta: true — meta content (HTML comments / fenced code / block comments) is excluded from grep evaluation`
      );
    }
  }
  return warnings;
}

type LintState = {
  readonly manifestPath: string;
  readonly gates: SopGate[];
  readonly seenGateIds: Set<string>;
  readonly findings: SopLintFinding[];
  readonly warnings: string[];
};

function buildLintResult(options: SopLintOptions, state: LintState): SopLintResult {
  return {
    ok: state.findings.every((finding) => finding.severity !== 'error'),
    id: options.id,
    manifestPath: state.manifestPath,
    gateCount: state.gates.length,
    gateIds: [...state.seenGateIds],
    findings: state.findings,
    warnings: state.warnings
  };
}

export async function lintSop(options: SopLintOptions): Promise<SopLintResult | null> {
  // lint validates the EXACT layer the caller targets (project when projectRoot
  // is set, else global) — not the precedence resolution used for execution.
  const manifestPath =
    options.projectRoot !== undefined
      ? projectSopManifestPath(options.projectRoot, options.id)
      : sopManifestPath(options.id);
  if (!existsSync(manifestPath)) {
    return null;
  }

  const findings: SopLintFinding[] = [];
  const warnings: string[] = [];
  let manifest: SopManifest | null = null;
  try {
    const parsed: unknown = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest = (parsed ?? {}) as SopManifest;
  } catch (error) {
    pushError(
      findings,
      'INVALID_JSON',
      `Manifest is not valid JSON: ${error instanceof Error ? error.message : 'parse error'}`
    );
    return {
      ok: false,
      id: options.id,
      manifestPath,
      gateCount: 0,
      gateIds: [],
      findings,
      warnings
    };
  }

  lintManifestIdentity(manifest, options.id, findings);
  const phaseSet = lintPhases(manifest, findings);

  const gates = Array.isArray(manifest.gates) ? manifest.gates : [];
  const seenGateIds = new Set<string>();
  const gateContext: GateLintContext = {
    phases: phaseSet,
    seenGateIds,
    allowCommands: options.allowCommands === true,
    findings
  };
  gates.forEach((gate, index) => lintGate(gate, index, gateContext));

  const guards = Array.isArray(manifest.guards) ? manifest.guards : [];
  guards.forEach((guard, index) => lintGuard(guard, index, phaseSet, findings));

  warnings.push(...collectStripMetaWarnings(gates));

  return buildLintResult(options, { manifestPath, gates, seenGateIds, findings, warnings });
}
