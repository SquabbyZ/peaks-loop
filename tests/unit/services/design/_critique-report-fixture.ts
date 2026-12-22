// Shared builders for the critique-report branch tests. Not a test file: the
// unit config collects only `*.test.ts`, so nothing here is a suite.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { CritiqueReportInput } from '../../../../src/services/design/screenshot-critique-report.js';
import {
  PRESET_WEIGHTS,
  type CritiqueDirection,
  type CritiqueFinding,
  type DesignCritique,
  type DimensionScores
} from '../../../../src/services/design/screenshot-critique-schema.js';
import type {
  CritiqueMatchedImage,
  CritiqueScore,
  CritiqueTopFinding
} from '../../../../src/services/design/screenshot-critique.js';
import type { DomMeasurement } from '../../../../src/services/design/dom-measure.js';
import type {
  VisualComparison,
  VisualImage
} from '../../../../src/services/design/critique-visual.js';
import type {
  FidelitySection,
  ImageDiffResult
} from '../../../../src/services/design/image-diff-model.js';

export const FIXED_NOW = (): Date => new Date('2026-12-06T00:00:00Z');

const roots: string[] = [];

export function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-critique-report-'));
  roots.push(root);
  return root;
}

export function cleanupRoots(): void {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
}

const BASE_DIMENSIONS: DimensionScores = {
  hierarchy: 2,
  spacing: 2,
  type: 3,
  color: 2,
  alignment: 2,
  density: 2,
  states: 2,
  accessibility: 3
};

const BASE_DIRECTIONS: CritiqueDirection[] = [
  {
    id: 'conservative',
    name: 'Fix hierarchy',
    thesis: 'Keep the layout.',
    changes: ['One hero KPI'],
    tradeoffs: ['Low risk'],
    expectedScore: '43 -> 62'
  },
  {
    id: 'balanced',
    name: 'Rework architecture',
    thesis: 'Group by signal.',
    changes: ['Group sections'],
    tradeoffs: ['One slice'],
    expectedScore: '43 -> 78'
  },
  {
    id: 'bold',
    name: 'Change direction',
    thesis: 'New density model.',
    changes: ['New grid'],
    tradeoffs: ['Highest cost'],
    expectedScore: '43 -> 86'
  }
];

function finding(dimension: CritiqueFinding['dimension'], observation: string): CritiqueFinding {
  return { dimension, observation, why: 'why reason', evidence: 'screenshot evidence' };
}

export function matchedImage(
  options: { path?: string; findings?: CritiqueFinding[]; limitations?: string[] } = {}
): CritiqueMatchedImage {
  return {
    path: options.path ?? 'screens/desktop.png',
    sha256: 'a'.repeat(64),
    width: 4,
    height: 3,
    format: 'png',
    rubric: { ...BASE_DIMENSIONS },
    findings: options.findings ?? [
      finding('hierarchy', 'Every KPI card\nhas the same size | width.')
    ],
    limitations: options.limitations ?? ['Single desktop screenshot; no phone view.']
  };
}

function topFinding(
  dimension: CritiqueTopFinding['dimension'],
  observation: string
): CritiqueTopFinding {
  return { dimension, observation, why: 'why reason', evidence: 'evidence text', priority: 60 };
}

export function score(
  options: {
    dimensions?: DimensionScores;
    ninety?: boolean;
    topFindings?: CritiqueTopFinding[];
  } = {}
): CritiqueScore {
  const ninety = options.ninety ?? false;
  return {
    preset: 'b2b-workbench',
    dimensions: options.dimensions ?? { ...BASE_DIMENSIONS },
    weights: { ...PRESET_WEIGHTS['b2b-workbench'] },
    total: ninety ? 92 : 43,
    ninety,
    topFindings: options.topFindings ?? [
      topFinding('hierarchy', 'Top one'),
      topFinding('spacing', 'Top two')
    ]
  };
}

export function critique(overrides: Partial<DesignCritique> = {}): DesignCritique {
  return {
    schemaVersion: 2,
    reviewedBy: 'peaks-design',
    preset: 'b2b-workbench',
    images: [],
    directions: BASE_DIRECTIONS,
    ...overrides
  };
}

export function reportContent(overrides: Partial<CritiqueReportInput> = {}): CritiqueReportInput {
  return {
    critique: critique(),
    images: [matchedImage()],
    score: score(),
    ...overrides
  };
}

export function baseDirections(): CritiqueDirection[] {
  return [...BASE_DIRECTIONS];
}

function visualImage(path: string): VisualImage {
  return {
    path,
    sha256: 'b'.repeat(64),
    bytes: 128,
    width: 4,
    height: 3,
    format: 'png',
    dataUri: null
  };
}

export function visual(overrides: Partial<VisualComparison> = {}): VisualComparison {
  return {
    before: visualImage('screens/before.png'),
    after: visualImage('screens/after.png'),
    embedded: false,
    note: null,
    ...overrides
  };
}

export function measuredWithSamples(): DomMeasurement {
  return {
    url: 'http://localhost:3000',
    viewport: { width: 1280, height: 800 },
    elements: 42,
    contrast: {
      pairs: 2,
      failures: 1,
      normalPairs: 1,
      largePairs: 1,
      unmeasurable: 0,
      samples: [
        {
          selector: 'button\n.primary|wide',
          text: 'Low | contrast',
          color: '#777777',
          background: '#888888',
          fontSize: 14,
          fontWeight: 400,
          ratio: 2.1,
          required: 4.5,
          passes: false
        }
      ]
    },
    type: {
      sizes: [12, 16],
      weights: [400, 700],
      lineHeights: [20],
      bodySize: null,
      minSize: null,
      sampled: 3
    },
    spacing: {
      ladderName: 'default-4px',
      ladderPx: 4,
      values: [4, 8],
      offScale: [],
      offScaleSites: 0
    },
    alignment: { measured: true, distinctLeftEdges: 2, leftEdges: [0, 16] },
    unmeasured: []
  };
}

export function measuredWithoutSamples(): DomMeasurement {
  return {
    url: 'http://localhost:3000',
    viewport: { width: 390, height: 844 },
    elements: 9,
    contrast: {
      pairs: 0,
      failures: 0,
      normalPairs: 0,
      largePairs: 0,
      unmeasurable: 1,
      samples: []
    },
    type: {
      sizes: [16],
      weights: [400],
      lineHeights: [24],
      bodySize: 16,
      minSize: 12,
      sampled: 1
    },
    spacing: {
      ladderName: 'default-4px',
      ladderPx: 4,
      values: [16],
      offScale: [6, 14],
      offScaleSites: 2
    },
    alignment: { measured: false, distinctLeftEdges: 0, leftEdges: [] },
    unmeasured: ['Contrast could not be measured.']
  };
}

function identityResult(): ImageDiffResult {
  return {
    width: 10,
    height: 5,
    diffPixels: 0,
    totalPixels: 50,
    mismatchPct: 0,
    threshold: 0.1,
    fit: 'none',
    regions: [],
    topRegions: [],
    verdict: 'identical'
  };
}

export function measuredFidelity(): FidelitySection {
  return {
    status: 'measured',
    expected: 'expected.png',
    actual: 'actual.png',
    diffImage: 'diff.png',
    embedded: false,
    note: null,
    images: [],
    result: identityResult()
  };
}
