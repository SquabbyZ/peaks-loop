// Type declarations for lint-ratchet.mjs (companion .d.mts per the scripts/
// convention; see verify-version-parity.d.mts). The test that drives the
// decision imports the .mjs directly, so the shape must be declared here.

export interface LintRatchetResult {
  readonly exitCode: number;
  readonly failures: readonly string[];
  readonly lines: readonly string[];
  readonly totals: { readonly findings: number; readonly errors: number };
}

/** Judge a measured file map against the gate's per-file baseline rows. */
export function evaluateRatchet(input: {
  readonly measured: ReadonlyMap<string, unknown>;
  readonly table: Readonly<Record<string, unknown>>;
}): LintRatchetResult;
