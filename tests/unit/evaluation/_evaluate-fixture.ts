// Shared synthetic evaluation fixtures for the service and CLI tests. Not a test
// file: the unit config collects only `*.test.ts`, so nothing here is a suite.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  PRESET_DIMENSIONS,
  type EvaluationPresetId
} from '../../../src/services/evaluation/presets.js';

export const DIRECTIONS = [
  {
    id: 'conservative',
    name: 'Fix the weakest dimension',
    thesis: 'Keep the current shape and close the largest gap first.',
    changes: ['Harden the weakest dimension'],
    tradeoffs: ['Low cost, partial score'],
    expectedScore: '60 -> 70'
  },
  {
    id: 'balanced',
    name: 'Rework the middle layer',
    thesis: 'Group the work by signal and lift two dimensions together.',
    changes: ['Rework the middle layer'],
    tradeoffs: ['One focused slice'],
    expectedScore: '60 -> 82'
  },
  {
    id: 'bold',
    name: 'Change the direction',
    thesis: 'Replace the approach instead of repairing it.',
    changes: ['Adopt a new direction'],
    tradeoffs: ['Highest cost'],
    expectedScore: '60 -> 90'
  }
];

function dimension(
  id: string,
  score: number,
  findings: string[] = [`${id} finding`]
): Record<string, unknown> {
  return { id, score, evidence: `${id} evidence`, findings };
}

/** A complete review body for a preset; `scores` overrides individual scores. */
export function reviewDocument(
  preset: EvaluationPresetId,
  scores: Record<string, number> = {},
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    schemaVersion: 1,
    reviewedBy: 'peaks-qa',
    advisory: true,
    preset,
    subject: 'Checkout reliability',
    dimensions: PRESET_DIMENSIONS[preset].map((spec) => dimension(spec.id, scores[spec.id] ?? 3)),
    directions: DIRECTIONS,
    limitations: ['Single reviewer.'],
    ...overrides
  };
}

export function makeProject(): string {
  return mkdtempSync(join(tmpdir(), 'peaks-evaluate-'));
}

export function writeReview(root: string, body: unknown, name = 'review.json'): string {
  writeFileSync(join(root, name), JSON.stringify(body, null, 2), 'utf8');
  return name;
}
