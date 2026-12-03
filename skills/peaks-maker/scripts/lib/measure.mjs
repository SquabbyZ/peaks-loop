/**
 * Measured-effect dimension (d8) for the skill-quality rubric.
 *
 * L1 (`dimensions.mjs`) is static; d8 requires measured runs, so it is excluded
 * from the L1 score and from the ratchet. This module reads a measurement
 * document, validates it strictly, and applies the published formula. It never
 * judges a prompt and never decides keep/revert: the measurement document is
 * evidence someone else produced (paired, same-judge, majority vote).
 *
 * A missing measurement is not an error for a skill walk — it means "not
 * measured", so `effectScore` and `composite` stay null. A malformed document
 * IS an error: a silent null would read as "not measured" and hide a typo.
 */

import { readFileSync } from 'node:fs';

import { WEIGHTS } from './dimensions.mjs';

export const EFFECT_WEIGHT = 23;
export const COMPOSITE_TOTAL_WEIGHT =
  EFFECT_WEIGHT + Object.values(WEIGHTS).reduce((sum, weight) => sum + weight, 0);
export const DRY_RUN_LIMIT = 0.3;

const VERDICTS = new Set(['win', 'loss', 'tie']);

/** A measurement document that cannot be trusted. Always names its source. */
export class MeasurementError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MeasurementError';
  }
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireText(value, field, source) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new MeasurementError(`${source}: "${field}" must be a non-empty string`);
  }
  return value;
}

function validatePrompt(prompt, index, source) {
  const at = `${source}: prompts[${index}]`;
  if (!isPlainObject(prompt)) throw new MeasurementError(`${at} must be an object`);
  const id = requireText(prompt.id, `prompts[${index}].id`, source);
  if (!VERDICTS.has(prompt.verdict)) {
    throw new MeasurementError(
      `${at} has verdict "${String(prompt.verdict)}"; expected win, loss, or tie`
    );
  }
  if (typeof prompt.dryRun !== 'boolean') {
    throw new MeasurementError(`${at} must carry a boolean "dryRun"`);
  }
  return { id, verdict: prompt.verdict, dryRun: prompt.dryRun };
}

function validatePrompts(prompts, source) {
  if (!Array.isArray(prompts)) {
    throw new MeasurementError(`${source}: "prompts" must be an array`);
  }
  const normalized = prompts.map((prompt, index) => validatePrompt(prompt, index, source));
  const seen = new Set();
  for (const prompt of normalized) {
    if (seen.has(prompt.id)) {
      throw new MeasurementError(`${source}: duplicate prompt id "${prompt.id}"`);
    }
    seen.add(prompt.id);
  }
  return normalized;
}

/**
 * Validate a parsed measurement document. `expectedSkill` ties the document to
 * the skill it was filed under, so a measurement cannot be applied to the wrong
 * skill by a misplaced filename.
 */
export function validateMeasurement(parsed, source, expectedSkill) {
  if (!isPlainObject(parsed)) {
    throw new MeasurementError(`${source}: measurement must be a JSON object`);
  }
  const skill = requireText(parsed.skill, 'skill', source);
  if (expectedSkill !== undefined && skill !== expectedSkill) {
    throw new MeasurementError(
      `${source}: measurement skill "${skill}" does not match skill key "${expectedSkill}"`
    );
  }
  requireText(parsed.rubricVersion, 'rubricVersion', source);
  requireText(parsed.measuredAt, 'measuredAt', source);
  if (Number.isNaN(Date.parse(parsed.measuredAt))) {
    throw new MeasurementError(`${source}: "measuredAt" is not an ISO date`);
  }
  return {
    skill,
    rubricVersion: parsed.rubricVersion,
    measuredAt: parsed.measuredAt,
    prompts: validatePrompts(parsed.prompts, source)
  };
}

/** Read and validate one measurement file. A missing file is a caller decision. */
export function readMeasurementFile(file, { expectedSkill } = {}) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') throw new MeasurementError(`measurement not found: ${file}`);
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new MeasurementError(`${file}: not valid JSON (${error.message})`);
  }
  return validateMeasurement(parsed, file, expectedSkill);
}

/**
 * The d8 value. Only non-dry prompts are scored; the dry-run share is reported
 * separately and gates whether the value counts as measured.
 */
export function measureEffect(prompts) {
  const total = prompts.length;
  const scored = prompts.filter((prompt) => !prompt.dryRun);
  const dryRuns = total - scored.length;
  const wins = scored.filter((prompt) => prompt.verdict === 'win').length;
  const ties = scored.filter((prompt) => prompt.verdict === 'tie').length;
  const n = scored.length;
  const dryRunShare = total === 0 ? 0 : dryRuns / total;
  return {
    n,
    wins,
    ties,
    dryRuns,
    dryRunShare,
    effectScore: n > 0 ? (10 * (wins + 0.5 * ties)) / n : null,
    effectMeasured: n > 0 && dryRunShare <= DRY_RUN_LIMIT
  };
}

/** The composite over the 77 L1 points plus d8's 23, or null when unmeasured. */
export function compositeScore(dimensions, effectScore) {
  if (typeof effectScore !== 'number' || !Number.isFinite(effectScore)) return null;
  let weighted = 0;
  for (const [key, weight] of Object.entries(WEIGHTS)) {
    weighted += ((dimensions[key] ?? 0) / 10) * weight;
  }
  weighted += (effectScore / 10) * EFFECT_WEIGHT;
  return Math.round((weighted / COMPOSITE_TOTAL_WEIGHT) * 1000) / 10;
}

/** Attach d8 to a scored skill. The L1 `score` is never touched. */
export function applyMeasurement(skill, measurement) {
  const effect = measureEffect(measurement.prompts);
  return {
    ...skill,
    effectScore: effect.effectScore,
    effectMeasured: effect.effectMeasured,
    composite: effect.effectMeasured ? compositeScore(skill.dimensions, effect.effectScore) : null,
    effectStats: {
      n: effect.n,
      dryRuns: effect.dryRuns,
      total: measurement.prompts.length,
      dryRunShare: effect.dryRunShare
    }
  };
}
