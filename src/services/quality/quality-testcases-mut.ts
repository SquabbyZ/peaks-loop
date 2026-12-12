/**
 * peaks-mut evidence loading for the test-case score.
 *
 * A report that exists must be readable shape, or the score refuses; a report
 * the config requires but that is missing is a not-run, never full marks.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { QualityInputError, type QualityConfig } from './quality-types.js';
import type { TestCaseMutEvidence } from './quality-testcase-types.js';

export function loadMutEvidence(
  projectRoot: string,
  config: QualityConfig
): TestCaseMutEvidence | null {
  const path = config.testCases.mutReportPath;
  const absolute = join(projectRoot, path);
  if (!existsSync(absolute)) {
    if (config.testCases.requireMutEvidence) {
      throw new QualityInputError(
        'QUALITY_TESTCASES_MUT_MISSING',
        `config.testCases requires peaks-mut evidence but ${path} is missing`
      );
    }
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(absolute, 'utf8'));
  } catch (error) {
    throw new QualityInputError(
      'QUALITY_TESTCASES_MUT_INVALID',
      `${path} is not valid JSON: ${(error as Error).message}`
    );
  }
  const root = (parsed ?? {}) as Record<string, unknown>;
  const mutation = (root['mutation'] ?? {}) as Record<string, unknown>;
  const assertions = (root['assertions'] ?? {}) as Record<string, unknown>;
  const killRate = mutation['killRate'];
  const weakRate = assertions['weakRate'];
  if (typeof killRate !== 'number' || typeof weakRate !== 'number') {
    throw new QualityInputError(
      'QUALITY_TESTCASES_MUT_INVALID',
      `${path} must carry mutation.killRate and assertions.weakRate`
    );
  }
  return {
    mutationScore: Math.round(killRate * 100),
    weakAssertionRate: weakRate,
    path
  };
}
