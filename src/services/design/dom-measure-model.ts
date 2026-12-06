/**
 * Measured DOM facts for the advisory design critique: the declared constants
 * and the plain-data types the pure modules and the adapter share.
 *
 * Nothing here launches a browser, reads a file or judges design. Every fact is
 * either measured or absent; an unreadable colour or an empty sample becomes an
 * `unmeasured` note, never a zero and never a pass.
 */
/* eslint-disable no-magic-numbers -- the viewport and the spacing ladder are declared standards, not arithmetic. */

export const DOM_MEASURE_VIEWPORT = { width: 1280, height: 800 } as const;
export const SPACING_LADDER_PX = 4;
export const SPACING_LADDER_NAME = 'default-4px';

/** A CSS colour as the measurement reads it; alpha is kept but not composited. */
export type Rgb = { r: number; g: number; b: number; a: number };

export type RawTextPair = {
  selector: string;
  text: string;
  color: string;
  background: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: number | null;
};

export type RawSpacingCount = { value: number; count: number };

/** The one `page.evaluate` result: text pairs, spacing counts and section edges. */
export type RawDomMeasure = {
  text: RawTextPair[];
  spacing: RawSpacingCount[];
  leftEdges: number[] | null;
  elements: number;
};

export type DomMeasureMeta = {
  /** Sanitised for messages; never a credential-bearing URL. */
  url: string;
  viewport: { width: number; height: number };
};

export type ContrastPair = {
  selector: string;
  text: string;
  color: string;
  background: string;
  fontSize: number;
  fontWeight: number;
  ratio: number;
  required: number;
  passes: boolean;
};

export type ContrastFacts = {
  pairs: number;
  failures: number;
  normalPairs: number;
  largePairs: number;
  unmeasurable: number;
  samples: ContrastPair[];
};

export type TypeFacts = {
  sizes: number[];
  weights: number[];
  lineHeights: number[];
  bodySize: number | null;
  minSize: number | null;
  sampled: number;
};

export type SpacingFacts = {
  ladderName: string;
  ladderPx: number;
  values: number[];
  offScale: number[];
  offScaleSites: number;
};

export type AlignmentFacts = {
  measured: boolean;
  distinctLeftEdges: number;
  leftEdges: number[];
};

export type DomMeasurement = {
  url: string;
  viewport: { width: number; height: number };
  elements: number;
  contrast: ContrastFacts;
  type: TypeFacts;
  spacing: SpacingFacts;
  alignment: AlignmentFacts;
  unmeasured: string[];
};
