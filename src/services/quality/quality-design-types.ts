/**
 * Design-fidelity config and report summary types. Kept apart from the shared
 * quality types so the central module stays under the source line cap.
 */

export type DesignGrid = { readonly columns: number; readonly rows: number };

export type QualityDesignConfig = {
  /** The maximum allowed diff percentage; null means the check is not configured. */
  readonly maxDiffPct: number | null;
  /** pixelmatch sensitivity, 0..1. */
  readonly pixelThreshold: number;
  readonly grid: DesignGrid;
  readonly fit: 'none' | 'expected' | 'actual';
  readonly viewport: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly device: string;
  /** A diff within this band above the threshold may be font/antialias noise. */
  readonly noiseTolerancePct: number;
  readonly noiseDecision: 'not-run' | 'fail';
};

export type DesignRegion = {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly diffPixels: number;
  readonly share: number;
};

export type DesignNextSteps = {
  readonly developer: string;
  readonly nonDeveloper: string;
};

export type DesignSummary = {
  readonly mismatchPct: number;
  readonly thresholdPct: number;
  readonly pixelThreshold: number;
  readonly diffPixels: number;
  readonly totalPixels: number;
  readonly grid: DesignGrid;
  readonly regions: readonly DesignRegion[];
  readonly topRegions: readonly DesignRegion[];
  readonly expectedPath: string;
  readonly actualPath: string;
  readonly diffImagePath: string;
  readonly url: string | null;
  readonly httpStatus: number | null;
  readonly attempts: number;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly device: string;
  readonly environmentHash: string;
  readonly verdict: 'within' | 'over' | 'noise';
  readonly nextSteps: DesignNextSteps;
};
