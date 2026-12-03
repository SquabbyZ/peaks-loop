/**
 * Baseline read / check / update for the skill-quality ratchet.
 *
 * The shape: existing debt is snapshotted, new debt is refused. A skill may
 * improve freely; it may not lose score or gain a hard finding unless a person
 * deliberately rewrites the baseline with `--update`.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { RUBRIC_VERSION } from './dimensions.mjs';

export const BASELINE_VERSION = 1;

/** Score noise below this is not a regression. */
export const SCORE_TOLERANCE = 0.05;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `effect` / `composite` are optional (older baselines) but must be numbers or null. */
function isValidOptionalNumber(value) {
  return (
    value === undefined || value === null || (typeof value === 'number' && Number.isFinite(value))
  );
}

function isValidEntry(entry) {
  return (
    isObject(entry) &&
    typeof entry.score === 'number' &&
    Number.isFinite(entry.score) &&
    isValidOptionalNumber(entry.effect) &&
    isValidOptionalNumber(entry.composite) &&
    Array.isArray(entry.hardFindings) &&
    entry.hardFindings.every((finding) => typeof finding === 'string')
  );
}

function isEnoent(error) {
  return error !== null && typeof error === 'object' && error.code === 'ENOENT';
}

function parseBaselineJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`baseline is not valid JSON: ${error.message}`);
  }
}

function assertBaselineShape(parsed) {
  if (!isObject(parsed) || parsed.version !== BASELINE_VERSION || !isObject(parsed.skills)) {
    throw new Error(`baseline must be { version: ${BASELINE_VERSION}, skills: {...} }`);
  }
  for (const [key, entry] of Object.entries(parsed.skills)) {
    if (!isValidEntry(entry)) throw new Error(`baseline entry "${key}" is malformed`);
  }
}

/** Read and validate a baseline. Returns null when the file does not exist. */
export function readBaseline(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
  const parsed = parseBaselineJson(text);
  assertBaselineShape(parsed);
  return parsed;
}

/** Effect and composite are recorded evidence; the ratchet below never reads them. */
function baselineFor(skills) {
  const table = {};
  for (const skill of skills) {
    table[skill.key] = {
      score: skill.score,
      effect: typeof skill.effectScore === 'number' ? skill.effectScore : null,
      composite: typeof skill.composite === 'number' ? skill.composite : null,
      hardFindings: [...new Set(skill.hardFindings)].sort()
    };
  }
  return table;
}

/**
 * Compare the measured skills with the baseline; returns human-readable
 * failures. Only the L1 score and hard findings gate: `effect` / `composite`
 * are recorded evidence, so a measurement can never move the ratchet.
 */
export function checkAgainstBaseline(skills, baseline) {
  const failures = [];
  if (baseline.rubricVersion !== RUBRIC_VERSION) {
    failures.push(
      `baseline rubricVersion ${String(baseline.rubricVersion)} != ${RUBRIC_VERSION}; run --update`
    );
  }
  for (const skill of skills) {
    const entry = baseline.skills[skill.key];
    if (entry === undefined) {
      failures.push(`${skill.key}: no baseline entry (score ${skill.score}); run --update`);
      continue;
    }
    if (entry.score - skill.score > SCORE_TOLERANCE) {
      failures.push(
        `${skill.key}: score dropped ${entry.score} -> ${skill.score} (tolerance ${SCORE_TOLERANCE})`
      );
    }
    const blessed = new Set(entry.hardFindings);
    for (const finding of skill.hardFindings) {
      if (!blessed.has(finding)) failures.push(`${skill.key}: new hard finding: ${finding}`);
    }
  }
  return failures;
}

/** Reasons `--update` must refuse without `--force`. */
export function updateViolations(skills, baseline) {
  const violations = [];
  for (const skill of skills) {
    const entry = baseline.skills[skill.key];
    if (entry === undefined) continue;
    if (skill.score < entry.score - SCORE_TOLERANCE) {
      violations.push(`${skill.key}: would lower score ${entry.score} -> ${skill.score}`);
    }
    const current = new Set(skill.hardFindings);
    for (const finding of entry.hardFindings) {
      if (!current.has(finding))
        violations.push(`${skill.key}: would drop hard finding: ${finding}`);
    }
  }
  return violations;
}

/** Build the next baseline document. */
export function buildBaseline(skills) {
  return {
    version: BASELINE_VERSION,
    rubricVersion: RUBRIC_VERSION,
    generatedAt: new Date().toISOString(),
    skills: baselineFor(skills)
  };
}

/** Write the baseline, creating `.peaks/lint/` when needed. */
export function writeBaseline(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}
