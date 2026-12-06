/**
 * The judged evaluation review (schemaVersion 1): its types, its parsers and the
 * loader. Nothing here scores or writes; every parser returns a stable failure
 * code instead of guessing, and a malformed review never yields a score.
 */
import { readFileSync } from 'node:fs';

import {
  type DIRECTION_IDS,
  isRecord,
  nonEmptyString,
  parseDirections,
  parseTextList,
  type CritiqueDirection
} from '../design/screenshot-critique-schema.js';
import { resolveInsideProject } from '../design/screenshot-inventory.js';
import {
  isEvaluationPreset,
  presetDimensions,
  type EvaluationDimensionSpec,
  type EvaluationPresetId
} from './presets.js';

export const EVALUATION_CODES = {
  reviewUnreadable: 'EVALUATE_REVIEW_UNREADABLE',
  reviewInvalid: 'EVALUATE_REVIEW_INVALID',
  schemaUnsupported: 'EVALUATE_SCHEMA_UNSUPPORTED',
  unknownPreset: 'EVALUATE_UNKNOWN_PRESET',
  presetMismatch: 'EVALUATE_PRESET_MISMATCH',
  dimensionsMismatch: 'EVALUATE_DIMENSIONS_MISMATCH',
  invalidScore: 'EVALUATE_INVALID_SCORE',
  directionsInvalid: 'EVALUATE_DIRECTIONS_INVALID',
  outPathUnsafe: 'EVALUATE_OUT_PATH_UNSAFE',
  writeFailed: 'EVALUATE_WRITE_FAILED'
} as const;

export const EVALUATION_SCHEMA_VERSION = 1;
export const MIN_SCORE = 1;
export const MAX_SCORE = 5;
export const NINETY_TOTAL = 90;
export const NINETY_MIN_DIMENSION = 3;
export const TOP_FINDINGS = 3;
/** `yyyy-mm-dd` is the first ten characters of an ISO timestamp. */
export const DATE_STAMP_LENGTH = 10;

export type EvaluationDirectionId = (typeof DIRECTION_IDS)[number];

export type EvaluationDimensionResult = {
  id: string;
  score: number;
  evidence: string;
  findings: string[];
};

export type EvaluationDirection = CritiqueDirection;

export type EvaluationReview = {
  schemaVersion: 1;
  reviewedBy: string;
  advisory: boolean;
  preset: EvaluationPresetId;
  subject: string;
  dimensions: EvaluationDimensionResult[];
  directions: EvaluationDirection[];
  limitations: string[];
};

export type EvaluationFailure = { code: string; message: string };

export type ParseResult =
  { ok: true; review: EvaluationReview } | { ok: false; failure: EvaluationFailure };

function fail(code: string, message: string): { ok: false; failure: EvaluationFailure } {
  return { ok: false, failure: { code, message } };
}

function parseAdvisory(value: unknown): boolean | null {
  if (value === undefined) return true;
  return typeof value === 'boolean' ? value : null;
}

function parseDimensionEntry(
  raw: Record<string, unknown>,
  spec: EvaluationDimensionSpec
): { ok: true; result: EvaluationDimensionResult } | { ok: false; failure: EvaluationFailure } {
  const score = raw.score;
  if (
    typeof score !== 'number' ||
    !Number.isInteger(score) ||
    score < MIN_SCORE ||
    score > MAX_SCORE
  ) {
    return fail(
      EVALUATION_CODES.invalidScore,
      `Dimension ${spec.id} score must be an integer ${MIN_SCORE}..${MAX_SCORE}.`
    );
  }
  const evidence = nonEmptyString(raw.evidence);
  if (evidence === null) {
    return fail(
      EVALUATION_CODES.reviewInvalid,
      `Dimension ${spec.id} must carry non-empty evidence.`
    );
  }
  const findings = raw.findings === undefined ? [] : parseTextList(raw.findings, true);
  if (findings === null) {
    return fail(EVALUATION_CODES.reviewInvalid, `Dimension ${spec.id} findings must be text.`);
  }
  return { ok: true, result: { id: spec.id, score, evidence, findings } };
}

type DimensionsResult =
  { ok: true; dimensions: EvaluationDimensionResult[] } | { ok: false; failure: EvaluationFailure };

type DimensionIdentity =
  | { ok: true; id: string; raw: Record<string, unknown> }
  | { ok: false; failure: EvaluationFailure };

function dimensionIdentity(value: unknown, expected: ReadonlySet<string>): DimensionIdentity {
  if (!isRecord(value)) {
    return fail(EVALUATION_CODES.dimensionsMismatch, 'Each dimension must be a JSON object.');
  }
  const id = nonEmptyString(value.id);
  if (id === null || !expected.has(id)) {
    return fail(EVALUATION_CODES.dimensionsMismatch, `Unknown dimension: ${id ?? '(missing id)'}.`);
  }
  return { ok: true, id, raw: value };
}

function parseDimensions(
  value: unknown,
  specs: readonly EvaluationDimensionSpec[]
): DimensionsResult {
  if (!Array.isArray(value)) {
    return fail(EVALUATION_CODES.dimensionsMismatch, 'dimensions must be an array.');
  }
  const expected = new Set(specs.map((spec) => spec.id));
  const byId = new Map<string, EvaluationDimensionResult>();
  for (const candidate of value) {
    const identity = dimensionIdentity(candidate, expected);
    if (!identity.ok) return identity;
    if (byId.has(identity.id)) {
      return fail(EVALUATION_CODES.dimensionsMismatch, `Duplicate dimension: ${identity.id}.`);
    }
    const spec = specs.find((entry) => entry.id === identity.id);
    if (spec === undefined) {
      return fail(EVALUATION_CODES.dimensionsMismatch, `Unknown dimension: ${identity.id}.`);
    }
    const parsed = parseDimensionEntry(identity.raw, spec);
    if (!parsed.ok) return parsed;
    byId.set(identity.id, parsed.result);
  }
  const dimensions: EvaluationDimensionResult[] = [];
  for (const spec of specs) {
    const result = byId.get(spec.id);
    if (result === undefined) {
      return fail(EVALUATION_CODES.dimensionsMismatch, `Missing dimension: ${spec.id}.`);
    }
    dimensions.push(result);
  }
  return { ok: true, dimensions };
}

function parsePresetPair(
  value: unknown,
  flagPreset: string | undefined
): { ok: true; preset: EvaluationPresetId } | { ok: false; failure: EvaluationFailure } {
  if (!isEvaluationPreset(value)) {
    return fail(
      EVALUATION_CODES.unknownPreset,
      'preset must be one of product, design, engineering, data, ops or business.'
    );
  }
  if (flagPreset === undefined || !isEvaluationPreset(flagPreset)) {
    return fail(
      EVALUATION_CODES.unknownPreset,
      'The --preset flag must name one of the six evaluation presets.'
    );
  }
  if (flagPreset !== value) {
    return fail(
      EVALUATION_CODES.presetMismatch,
      `The --preset flag (${flagPreset}) disagrees with the review preset (${value}).`
    );
  }
  return { ok: true, preset: value };
}

type IdentityResult =
  | { ok: true; reviewedBy: string; subject: string; advisory: boolean }
  | { ok: false; failure: EvaluationFailure };

function parseIdentity(value: Record<string, unknown>): IdentityResult {
  const reviewedBy = nonEmptyString(value.reviewedBy);
  const subject = nonEmptyString(value.subject);
  if (reviewedBy === null || subject === null) {
    return fail(
      EVALUATION_CODES.reviewInvalid,
      'reviewedBy and subject must both be non-empty strings.'
    );
  }
  const advisory = parseAdvisory(value.advisory);
  if (advisory === null) {
    return fail(EVALUATION_CODES.reviewInvalid, 'advisory must be a boolean.');
  }
  return { ok: true, reviewedBy, subject, advisory };
}

/** Parse a decoded review document; `flagPreset` is the `--preset` value. */
export function parseEvaluationDocument(value: unknown, flagPreset?: string): ParseResult {
  if (!isRecord(value)) {
    return fail(EVALUATION_CODES.reviewInvalid, 'The evaluation review must be a JSON object.');
  }
  if (value.schemaVersion !== EVALUATION_SCHEMA_VERSION) {
    return fail(
      EVALUATION_CODES.schemaUnsupported,
      `The evaluation review schemaVersion must be ${EVALUATION_SCHEMA_VERSION}.`
    );
  }
  const preset = parsePresetPair(value.preset, flagPreset);
  if (!preset.ok) return preset;
  const identity = parseIdentity(value);
  if (!identity.ok) return identity;
  const dimensions = parseDimensions(value.dimensions, presetDimensions(preset.preset));
  if (!dimensions.ok) return dimensions;
  const directions = parseDirections(value.directions);
  if (directions === null) {
    return fail(
      EVALUATION_CODES.directionsInvalid,
      'directions must be exactly conservative, balanced and bold, each with changes and tradeoffs.'
    );
  }
  const limitations = value.limitations === undefined ? [] : parseTextList(value.limitations, true);
  if (limitations === null) {
    return fail(EVALUATION_CODES.reviewInvalid, 'limitations must be a list of non-empty strings.');
  }
  return {
    ok: true,
    review: {
      schemaVersion: EVALUATION_SCHEMA_VERSION,
      reviewedBy: identity.reviewedBy,
      advisory: identity.advisory,
      preset: preset.preset,
      subject: identity.subject,
      dimensions: dimensions.dimensions,
      directions,
      limitations
    }
  };
}

/** Read the review from disk and parse it; a path outside the project is unreadable. */
export function loadEvaluationReview(
  projectRoot: string,
  inputPath: string,
  flagPreset: string | undefined
): ParseResult {
  const absolute = resolveInsideProject(projectRoot, inputPath);
  if (absolute === null) {
    return fail(
      EVALUATION_CODES.reviewUnreadable,
      `The evaluation review path escapes the project root: ${inputPath}`
    );
  }
  let raw: string;
  try {
    raw = readFileSync(absolute, 'utf8');
  } catch {
    return fail(
      EVALUATION_CODES.reviewUnreadable,
      `The evaluation review could not be read: ${inputPath}`
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fail(EVALUATION_CODES.reviewInvalid, 'The evaluation review is not valid JSON.');
  }
  return parseEvaluationDocument(parsed, flagPreset);
}
