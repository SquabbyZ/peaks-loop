// Synthetic critique fixtures shared by the service and CLI tests. Not a test
// file: the unit config collects only `*.test.ts`, so nothing here is a suite.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { rgbPng } from './_png-bytes.js';

/** The reference rubric: hierarchy 2, spacing 2, type 3, color 2, alignment 2, density 2, states 2, accessibility 3 -> 43/100. */
export const RUBRIC = {
  hierarchy: 2,
  spacing: 2,
  type: 3,
  color: 2,
  alignment: 2,
  density: 2,
  states: 2,
  accessibility: 3
};

function finding(
  dimension: string,
  observation: string,
  why: string,
  evidence: string
): Record<string, string> {
  return { dimension, observation, why, evidence };
}

/** Deliberately out of dimension order, so the top-findings sort is exercised. */
export const FINDINGS = [
  finding(
    'accessibility',
    'Sidebar labels are grey-on-grey.',
    'Low contrast hides labels.',
    'Screenshot: grey text on a grey panel.'
  ),
  finding(
    'hierarchy',
    'Every KPI card has the same size.',
    'The eye has no entry point.',
    'Screenshot: eight equal cards in a 4x2 grid.'
  ),
  finding(
    'density',
    'Twelve charts fill one screen.',
    'No scanning rhythm.',
    'Screenshot: twelve charts.'
  ),
  finding(
    'spacing',
    'Margins are arbitrary.',
    'Groups do not read as groups.',
    'Screenshot: 6px and 14px gaps.'
  ),
  finding('type', 'Only default sizes.', 'No scale contrast.', 'Screenshot: one size.'),
  finding(
    'color',
    'Every card has its own accent.',
    'Status color has no meaning.',
    'Screenshot: eight accents.'
  ),
  finding(
    'alignment',
    'Cards are off by a few pixels.',
    'No column logic.',
    'Screenshot: ragged edges.'
  ),
  finding(
    'states',
    'Only the happy path exists.',
    'Empty/loading/error look broken.',
    'Screenshot: no empty state.'
  )
];

export const DIRECTIONS = [
  {
    id: 'conservative',
    name: 'Fix hierarchy',
    thesis: 'Keep the layout; make the primary metric unmistakable.',
    changes: ['One hero KPI per section'],
    tradeoffs: ['Fast and low risk'],
    expectedScore: '43 -> 62'
  },
  {
    id: 'balanced',
    name: 'Rework the architecture',
    thesis: 'Group by signal, keep the visual language.',
    changes: ['Global -> service -> instance'],
    tradeoffs: ['Needs one focused slice'],
    expectedScore: '43 -> 78'
  },
  {
    id: 'bold',
    name: 'Change the direction',
    thesis: 'Adopt an industrial dashboard direction.',
    changes: ['New density model'],
    tradeoffs: ['Highest cost'],
    expectedScore: '43 -> 86-90'
  }
];

export type ImageOptions = {
  path: string;
  sha256?: string;
  rubric?: Record<string, number>;
  findings?: unknown[];
  limitations?: string[];
};

export function reviewImage(options: ImageOptions): Record<string, unknown> {
  return {
    path: options.path,
    ...(options.sha256 === undefined ? {} : { sha256: options.sha256 }),
    rubric: options.rubric ?? RUBRIC,
    findings: options.findings ?? FINDINGS,
    limitations: options.limitations ?? ['Single desktop screenshot; no phone view.']
  };
}

export function reviewDocument(
  images: unknown[],
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    schemaVersion: 2,
    reviewedBy: 'peaks-design',
    advisory: true,
    preset: 'b2b-workbench',
    images,
    directions: DIRECTIONS,
    ...overrides
  };
}

export function writeReview(root: string, body: unknown): string {
  writeFileSync(join(root, 'review.json'), JSON.stringify(body, null, 2), 'utf8');
  return 'review.json';
}

export function screenshotDir(root: string): string {
  const dir = join(root, 'screens');
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** A repo with no frontend evidence: no package.json, a non-UI marker file. */
export function nonFrontendRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-critique-'));
  writeFileSync(join(root, 'go.mod'), 'module example.com/app\n', 'utf8');
  screenshotDir(root);
  return root;
}

/** A repo that does have a frontend app root, to prove the critique is independent of it. */
export function frontendRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-critique-ui-'));
  screenshotDir(root);
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ dependencies: { react: '19.0.0' } }),
    'utf8'
  );
  writeFileSync(join(root, 'src', 'main.tsx'), 'export {};\n', 'utf8');
  return root;
}

export function writeScreenshot(root: string, name: string, width = 4, height = 3): string {
  screenshotDir(root);
  const rel = `screens/${name}`;
  writeFileSync(join(root, rel), rgbPng({ width, height, pixel: () => [10, 20, 30] }));
  return rel;
}

export function sha256Of(root: string, rel: string): string {
  return createHash('sha256')
    .update(readFileSync(join(root, rel)))
    .digest('hex');
}
