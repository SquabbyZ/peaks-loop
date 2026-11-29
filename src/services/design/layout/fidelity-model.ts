/**
 * The fidelity oracle's vocabulary and result shape. The pairing and scoring
 * live in `fidelity-pair.ts` / `fidelity-score.ts`; this module holds the
 * constants, the artifact schema and the two verdicts a caller constructs
 * before any capture runs.
 *
 * The verdict inputs are exactly the brief's: zero missing and zero extra
 * objects, anchor match at least `FIDELITY_ANCHOR_THRESHOLD`, token match at
 * least `FIDELITY_TOKEN_THRESHOLD`. Both thresholds are code constants and no
 * flag can move them. The role assertion is reported (and named) but is not a
 * verdict input, because the formula enumerates the inputs it grades.
 */
import type { LayoutGeometry, Viewport } from './layout-geometry.js';

/** The artifact schema this result is written under. */
export const FIDELITY_SCHEMA_VERSION = 1;
/** A viewport needs this share of paired elements to agree on their anchors. */
export const FIDELITY_ANCHOR_THRESHOLD = 0.95;
/** A viewport needs this share of paired elements to agree on their token names. */
export const FIDELITY_TOKEN_THRESHOLD = 0.95;
/** Two boxes share an edge when the edge coordinates differ by at most this. */
export const FIDELITY_ANCHOR_TOLERANCE_PX = 1;

export type FidelityMode = 'prod' | 'dev';
export type FidelityVerdict = 'pass' | 'fail' | 'blocked' | 'not-applicable';

export type FidelityFailureClass =
  | 'missing-object'
  | 'extra-object'
  | 'duplicate-object'
  | 'anchor-mismatch'
  | 'token-mismatch'
  | 'role-mismatch';

/** One named failure: the element, the property, and expected versus measured. */
export type FidelityFailure = {
  viewport: string;
  failureClass: FidelityFailureClass;
  objectId: string;
  property: string;
  expected: string;
  actual: string;
};

/**
 * How much of the implementation's visible surface the comparison actually
 * covered. A perfect score over one paired node says nothing about the objects
 * that never carried a marker; this record says so without judging. It is
 * reported evidence only: no score, threshold or verdict reads it.
 */
export type FidelitySampling = {
  /** Objects carrying `data-peaks-object` on both sides and paired successfully. */
  paired: number;
  /**
   * Pairs whose implementation element is one of the visible objects, so it can
   * never exceed `visible`. `paired` counts marked elements, some of which are
   * not objects at all; this is the like-for-like coverage number.
   */
  pairedVisible: number;
  /** Implementation-side elements carrying `data-peaks-object`. */
  marked: number;
  /** Implementation-side visual objects, by the layout graph's own cut. */
  visible: number;
  /** Present only when `pairedVisible < visible`; never a verdict input. */
  note?: string;
};

export type ViewportScore = {
  viewport: string;
  verdict: 'pass' | 'fail';
  paired: number;
  /** Pairs whose implementation element is one of the visible objects. */
  pairedVisible: number;
  /** Implementation-side elements carrying `data-peaks-object`. */
  marked: number;
  /** Implementation-side visual objects, by the layout graph's own cut. */
  visible: number;
  missing: number;
  extra: number;
  duplicate: number;
  anchorMatches: number;
  tokenMatches: number;
  roleMatches: number;
  anchorScore: number;
  tokenScore: number;
  roleScore: number;
  /** Headline share: anchor and token for the same pairs, equally weighted. */
  score: number;
  /** Gating failures only; role mismatches live in `roleMismatches`. */
  failures: FidelityFailure[];
  roleMismatches: FidelityFailure[];
};

export type FidelityPrototype = {
  kind: 'file' | 'url';
  /** The path or URL the caller named, verbatim enough to re-open. */
  ref: string;
  sha256: string;
  /** Present only when this run's loopback static server served a local file. */
  served: { url: string; loopback: true } | null;
};

export type FidelityResult = {
  schemaVersion: number;
  route: string;
  mode: FidelityMode;
  verdict: FidelityVerdict;
  /**
   * Why a blocked or not-applicable verdict was reached, or why an earlier
   * run's recorded binding could not be used; null when there is nothing to say.
   */
  reason: string | null;
  prototype: FidelityPrototype | null;
  implementation: { url: string } | null;
  viewports: ViewportScore[];
  /**
   * Coverage from the viewport with the least covered-to-visible share, so a
   * fully covered viewport cannot dilute an under-covered one. It is the same
   * page-level statement the caveat needs; per-viewport counts stay on each
   * `ViewportScore`. Never a verdict input.
   */
  sampling: FidelitySampling;
  failures: FidelityFailure[];
  roleMismatches: FidelityFailure[];
};

/**
 * The plain-language caveat carried by the artifact and the envelope: a
 * complete score over one node invites reading it as the whole page. It is
 * null when the comparison covered every visible object. Both counts are in
 * visible objects: `paired` alone counts marked elements that need not be
 * objects, so a marked inline node could otherwise hide partial coverage.
 */
export function samplingNote(
  pairedVisible: number,
  marked: number,
  visible: number
): string | null {
  if (pairedVisible >= visible) return null;
  return (
    `only ${String(pairedVisible)} of ${String(visible)} visible objects were compared; ` +
    `${String(marked)} carried a data-peaks-object marker`
  );
}

/** Fold per-viewport scores into the one coverage record the result carries. */
export function summarizeSampling(viewports: readonly ViewportScore[]): FidelitySampling {
  const first = viewports[0];
  if (first === undefined) return emptySampling();
  let worst = first;
  let worstCoverage = coverageOf(first);
  for (const viewport of viewports.slice(1)) {
    const coverage = coverageOf(viewport);
    if (coverage < worstCoverage) {
      worst = viewport;
      worstCoverage = coverage;
    }
  }
  const note = samplingNote(worst.pairedVisible, worst.marked, worst.visible);
  const record = {
    paired: worst.paired,
    pairedVisible: worst.pairedVisible,
    marked: worst.marked,
    visible: worst.visible
  };
  return note === null ? record : { ...record, note };
}

/** Covered share of the visible objects; a page with none to cover is complete. */
function coverageOf(score: ViewportScore): number {
  return score.visible === 0 ? 1 : score.pairedVisible / score.visible;
}

/** The coverage record for a run that captured nothing to compare. */
export function emptySampling(): FidelitySampling {
  return { paired: 0, pairedVisible: 0, marked: 0, visible: 0 };
}

export function viewportText(viewport: Viewport): string {
  return `${String(viewport.width)}x${String(viewport.height)}`;
}

/** The number of elements that declare a stable object identity. */
export function objectMarkers(geometry: LayoutGeometry): number {
  return geometry.elements.filter((element) => element.peaks?.object !== undefined).length;
}

export function notApplicableFidelity(route: string, mode: FidelityMode): FidelityResult {
  return {
    schemaVersion: FIDELITY_SCHEMA_VERSION,
    route,
    mode,
    verdict: 'not-applicable',
    reason: 'no --prototype was supplied, so the route has no prototype to compare',
    prototype: null,
    implementation: null,
    viewports: [],
    sampling: emptySampling(),
    failures: [],
    roleMismatches: []
  };
}

export function blockedFidelity(route: string, mode: FidelityMode, reason: string): FidelityResult {
  return {
    schemaVersion: FIDELITY_SCHEMA_VERSION,
    route,
    mode,
    verdict: 'blocked',
    reason,
    prototype: null,
    implementation: null,
    viewports: [],
    sampling: emptySampling(),
    failures: [],
    roleMismatches: []
  };
}
