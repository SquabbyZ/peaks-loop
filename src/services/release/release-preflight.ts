/**
 * `pnpm release:preflight` — the local, pre-build half of the release gate.
 *
 * It answers ONE question before `pnpm build` runs: has every manifest the
 * release packer publishes moved past the version the previous release tag
 * shipped? A root-only bump re-publishes the subpackages at an
 * already-published version, and CI's `publish.yml` only discovers that after
 * the tag exists. This runs the SAME layer the six-layer precheck runs
 * (`runPackageVersionBumped`), so there is no second semver comparator and no
 * second list of publishable manifests.
 *
 * A `warning` is NOT a pass here. The layer reports `warning` when it could not
 * prove anything — no visible release tag, or a git failure — and shipping an
 * unprovable check as green is the failure this preflight exists to prevent.
 * Only `ok` exits 0.
 */

import { runPackageVersionBumped, type BumpedObserved } from './version-precheck-layer-bumped.js';

export type ReleasePreflightVerdict = {
  /** True only when the layer proved every manifest bumped. */
  readonly ok: boolean;
  readonly exitCode: 0 | 1;
  readonly status: 'ok' | 'warning' | 'blocker';
  /** The tag compared against; `''` when none is visible. */
  readonly previousTag: string;
  readonly packages: readonly BumpedObserved[];
  /** Every package the layer judged `not-bumped` — ALL of them, not the first. */
  readonly notBumped: readonly BumpedObserved[];
  /** Packages the layer could not compare — never treated as safe. */
  readonly unknown: readonly BumpedObserved[];
  readonly message: string;
  readonly remediation: string;
};

function readPackages(
  observed: Readonly<Record<string, unknown>> | undefined
): readonly BumpedObserved[] {
  const value = observed?.['packages'];
  return Array.isArray(value) ? (value as BumpedObserved[]) : [];
}

function readPreviousTag(observed: Readonly<Record<string, unknown>> | undefined): string {
  const value = observed?.['previousTag'];
  return typeof value === 'string' ? value : '';
}

/**
 * Run the version-bump layer and turn it into an exit-code verdict. Pure with
 * respect to the tree: it reads manifests and git tags, writes nothing.
 */
export function runReleasePreflight(options: {
  readonly projectRoot: string;
}): ReleasePreflightVerdict {
  const layer = runPackageVersionBumped({ projectRoot: options.projectRoot });
  const packages = readPackages(layer.observed);
  return {
    ok: layer.status === 'ok',
    exitCode: layer.status === 'ok' ? 0 : 1,
    status: layer.status,
    previousTag: readPreviousTag(layer.observed),
    packages,
    notBumped: packages.filter((row) => row.status === 'not-bumped'),
    unknown: packages.filter((row) => row.status === 'unknown'),
    message: layer.message,
    remediation: layer.remediation
  };
}
