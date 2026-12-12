/**
 * Config parsing for the design-fidelity check. A missing diff threshold stays
 * null (the check is then not-run), never silently defaulted to a pass.
 */

import { QualityInputError } from './quality-types.js';
import type { DesignGrid, QualityDesignConfig } from './quality-design-types.js';

export const DEFAULT_DESIGN: QualityDesignConfig = {
  maxDiffPct: null,
  pixelThreshold: 0.1,
  grid: { columns: 8, rows: 4 },
  fit: 'none',
  viewport: { width: 1440, height: 900 },
  dpr: 1,
  device: 'desktop',
  noiseTolerancePct: 0.5,
  noiseDecision: 'not-run'
};

function positive(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be a positive number`);
  }
  return value;
}

function nonNegative(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', `${name} must be a non-negative number`);
  }
  return value;
}

function parseGrid(value: unknown): DesignGrid {
  if (value === undefined) return DEFAULT_DESIGN.grid;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'design.grid must be an object');
  }
  const root = value as Record<string, unknown>;
  return {
    columns: positive(root['columns'], 'design.grid.columns'),
    rows: positive(root['rows'], 'design.grid.rows')
  };
}

function parseViewport(value: unknown): { width: number; height: number } {
  if (value === undefined) return DEFAULT_DESIGN.viewport;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'design.viewport must be an object');
  }
  const root = value as Record<string, unknown>;
  return {
    width: positive(root['width'], 'design.viewport.width'),
    height: positive(root['height'], 'design.viewport.height')
  };
}

function parseMaxDiff(root: Record<string, unknown>): number | null {
  return root['maxDiffPct'] === undefined || root['maxDiffPct'] === null
    ? null
    : nonNegative(root['maxDiffPct'], 'design.maxDiffPct');
}

function parsePixelThreshold(root: Record<string, unknown>): number {
  const value =
    root['pixelThreshold'] === undefined
      ? DEFAULT_DESIGN.pixelThreshold
      : nonNegative(root['pixelThreshold'], 'design.pixelThreshold');
  if (value > 1) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'design.pixelThreshold must be 0..1');
  }
  return value;
}

function parseFit(root: Record<string, unknown>): QualityDesignConfig['fit'] {
  const fit = root['fit'] === undefined ? DEFAULT_DESIGN.fit : root['fit'];
  if (fit !== 'none' && fit !== 'expected' && fit !== 'actual') {
    throw new QualityInputError(
      'QUALITY_CONFIG_CORRUPT',
      'design.fit must be none, expected or actual'
    );
  }
  return fit;
}

function parseNoise(root: Record<string, unknown>): {
  readonly noiseTolerancePct: number;
  readonly noiseDecision: QualityDesignConfig['noiseDecision'];
} {
  const noiseDecision = root['noiseDecision'] ?? DEFAULT_DESIGN.noiseDecision;
  if (noiseDecision !== 'not-run' && noiseDecision !== 'fail') {
    throw new QualityInputError(
      'QUALITY_CONFIG_CORRUPT',
      'design.noiseDecision must be not-run or fail'
    );
  }
  return {
    noiseTolerancePct:
      root['noiseTolerancePct'] === undefined
        ? DEFAULT_DESIGN.noiseTolerancePct
        : nonNegative(root['noiseTolerancePct'], 'design.noiseTolerancePct'),
    noiseDecision
  };
}

function parseDevice(root: Record<string, unknown>): {
  readonly dpr: number;
  readonly device: string;
} {
  return {
    dpr: root['dpr'] === undefined ? DEFAULT_DESIGN.dpr : positive(root['dpr'], 'design.dpr'),
    device:
      typeof root['device'] === 'string' && root['device'].trim().length > 0
        ? root['device'].trim()
        : DEFAULT_DESIGN.device
  };
}

export function parseDesign(value: unknown): QualityDesignConfig {
  if (value === undefined) return DEFAULT_DESIGN;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new QualityInputError('QUALITY_CONFIG_CORRUPT', 'config.design must be an object');
  }
  const root = value as Record<string, unknown>;
  return {
    maxDiffPct: parseMaxDiff(root),
    pixelThreshold: parsePixelThreshold(root),
    grid: parseGrid(root['grid']),
    fit: parseFit(root),
    viewport: parseViewport(root['viewport']),
    ...parseDevice(root),
    ...parseNoise(root)
  };
}
