/**
 * Deterministic validator for the P1 experience-evaluation artifact.
 *
 * Advisory evidence only: the LLM writes the judged JSON and this module
 * checks the contract; `peaks design check --gate` remains the gate.
 */
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';
import {
  ExperienceCheckInputError,
  type ExperienceCheckOutcome
} from './experience-check-schema.js';
import { evaluateExperienceDocument } from './experience-check-verdict.js';

export { ExperienceCheckInputError };
export type { ExperienceCheckOutcome };

function readInputDocument(projectRoot: string, inputPath: string): unknown {
  const absolute = resolve(projectRoot, inputPath);
  const rel = normalizePath(relative(resolve(projectRoot), absolute));
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new ExperienceCheckInputError(
      'DESIGN_EXPERIENCE_INPUT_OUTSIDE',
      '--input must stay under the project root'
    );
  }
  if (!existsSync(absolute)) {
    throw new ExperienceCheckInputError(
      'DESIGN_EXPERIENCE_INPUT_MISSING',
      `experience evaluation not found: ${rel}`
    );
  }
  try {
    return JSON.parse(readFileSync(absolute, 'utf8')) as unknown;
  } catch (error) {
    throw new ExperienceCheckInputError(
      'DESIGN_EXPERIENCE_INPUT_INVALID',
      `experience evaluation is not valid JSON: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/** Validate the judged experience-evaluation JSON in `inputPath`. */
export function runExperienceCheck(input: {
  readonly projectRoot: string;
  readonly inputPath: string;
}): ExperienceCheckOutcome {
  const projectRoot = resolve(input.projectRoot);
  const document = readInputDocument(projectRoot, input.inputPath);
  const evaluated = evaluateExperienceDocument(document, projectRoot);
  return {
    ok: evaluated.errors.length === 0,
    errors: evaluated.errors,
    warnings: evaluated.warnings,
    data: evaluated.data
  };
}
