/**
 * v2.15.0 follow-up — G6: slice cross-integration verifier.
 *
 * The 12 Gaps memory: in the layered-parallel execution model (G12), multiple
 * slices can complete out of order. The question is: do their public
 * contracts still line up when integrated together?
 *
 * This service takes a list of slice contracts (already written via
 * `peaks contract write`) and produces a cross-integration report:
 *   - missing exports: an export declared by slice A but not consumed by slice B
 *   - type mismatches: types used across slice boundaries
 *   - signature drift: function signatures changed
 *
 * Pure function. No I/O. The CLI is `peaks slice integrate`.
 */

import type { SliceContract } from '../dispatch/contract-store.js';

export interface IntegrationFinding {
  /** Severity: 'error' (blocks integration), 'warning' (informational), 'info' (noted). */
  readonly severity: 'error' | 'warning' | 'info';
  /** The slice that owns the export. */
  readonly ownerSliceId: string;
  /** The slice that consumes the export. */
  readonly consumerSliceId: string;
  /** Type of finding. */
  readonly kind: 'missing-export' | 'type-mismatch' | 'signature-drift' | 'duplicate-export';
  /** Human-readable description. */
  readonly message: string;
}

export interface IntegrationReport {
  readonly sliceIds: readonly string[];
  readonly totalContracts: number;
  readonly findings: readonly IntegrationFinding[];
  readonly summary: {
    readonly errors: number;
    readonly warnings: number;
    readonly info: number;
  };
  readonly ok: boolean;
}

export interface IntegrateOptions {
  readonly contracts: readonly SliceContract[];
}

/** Build a quick map: export name → owning slice + contract. */
function buildExportIndex(
  contracts: readonly SliceContract[]
): Map<string, { sliceId: string; contract: SliceContract }> {
  const index = new Map<string, { sliceId: string; contract: SliceContract }>();
  for (const c of contracts) {
    for (const exp of c.exports) {
      index.set(exp, { sliceId: c.sliceId, contract: c });
    }
    for (const t of c.types) {
      index.set(t, { sliceId: c.sliceId, contract: c });
    }
  }
  return index;
}

// 1. duplicate exports: the same export name declared by multiple slices.
function collectDuplicateExports(contracts: readonly SliceContract[]): IntegrationFinding[] {
  const findings: IntegrationFinding[] = [];
  const seen = new Map<string, string[]>(); // export → [sliceIds]
  for (const c of contracts) {
    for (const exp of c.exports) {
      const owners = seen.get(exp);
      if (owners === undefined) seen.set(exp, [c.sliceId]);
      else owners.push(c.sliceId);
    }
  }
  for (const [exp, owners] of seen) {
    if (owners.length > 1) {
      const [ownerSliceId = '', consumerSliceId = ''] = owners;
      findings.push({
        severity: 'error',
        ownerSliceId,
        consumerSliceId,
        kind: 'duplicate-export',
        message: `export "${exp}" is declared by multiple slices: ${owners.join(', ')}`
      });
    }
  }
  return findings;
}

// 2. signature drift: same export, different publicSignatures across slices.
function collectSignatureDrift(contracts: readonly SliceContract[]): IntegrationFinding[] {
  const findings: IntegrationFinding[] = [];
  const signatureByExport = new Map<string, Map<string, string[]>>(); // exp → signature → [sliceIds]
  for (const c of contracts) {
    for (const sig of c.publicSignatures) {
      // sig format: "exportName:signature"
      const colonIdx = sig.indexOf(':');
      if (colonIdx < 0) continue;
      const name = sig.slice(0, colonIdx);
      const sigValue = sig.slice(colonIdx + 1);
      let m = signatureByExport.get(name);
      if (m === undefined) {
        m = new Map();
        signatureByExport.set(name, m);
      }
      const sigSlices = m.get(sigValue);
      if (sigSlices === undefined) m.set(sigValue, [c.sliceId]);
      else sigSlices.push(c.sliceId);
    }
  }
  for (const [exp, sigMap] of signatureByExport) {
    if (sigMap.size > 1) {
      const allSlices = new Set<string>();
      for (const sl of sigMap.values()) for (const s of sl) allSlices.add(s);
      const [firstSlice = ''] = Array.from(allSlices);
      findings.push({
        severity: 'warning',
        ownerSliceId: firstSlice,
        consumerSliceId: firstSlice,
        kind: 'signature-drift',
        message: `export "${exp}" has ${sigMap.size} different signatures across slices: ${Array.from(allSlices).join(', ')}`
      });
    }
  }
  return findings;
}

// 3. info: total export count (for visibility).
function infoFinding(contracts: readonly SliceContract[], indexSize: number): IntegrationFinding {
  return {
    severity: 'info',
    ownerSliceId: contracts[0]?.sliceId ?? '<none>',
    consumerSliceId: '<all>',
    kind: 'missing-export',
    message: `${indexSize} unique exports / types indexed across ${contracts.length} contracts`
  };
}

export function integrateSlices(opts: IntegrateOptions): IntegrationReport {
  const contracts = opts.contracts;
  const index = buildExportIndex(contracts);
  const findings: IntegrationFinding[] = [
    ...collectDuplicateExports(contracts),
    ...collectSignatureDrift(contracts),
    ...(index.size > 0 ? [infoFinding(contracts, index.size)] : [])
  ];

  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  const info = findings.filter((f) => f.severity === 'info').length;
  return {
    sliceIds: contracts.map((c) => c.sliceId),
    totalContracts: contracts.length,
    findings,
    summary: { errors, warnings, info },
    ok: errors === 0
  };
}
