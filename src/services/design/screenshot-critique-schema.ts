/**
 * The critique review schema (v2) and its field parsers, split out of
 * `screenshot-critique.ts` to keep both modules under the file-size cap. Every
 * parser returns `null` on a malformed field; nothing here reads the filesystem.
 */
import { normalizePath } from '../../shared/path-utils.js';

export const SCREENSHOT_CRITIQUE_CODES = {
  reviewUnreadable: 'DESIGN_CRITIQUE_REVIEW_UNREADABLE',
  reviewInvalid: 'DESIGN_CRITIQUE_REVIEW_INVALID',
  schemaUnsupported: 'DESIGN_CRITIQUE_SCHEMA_UNSUPPORTED',
  imageMissing: 'DESIGN_CRITIQUE_IMAGE_MISSING',
  imageExtra: 'DESIGN_CRITIQUE_IMAGE_EXTRA',
  imageMismatch: 'DESIGN_CRITIQUE_IMAGE_MISMATCH',
  imagePair: 'DESIGN_CRITIQUE_IMAGE_PAIR',
  imageUnsafe: 'DESIGN_CRITIQUE_IMAGE_UNSAFE',
  imageUnsupported: 'DESIGN_CRITIQUE_IMAGE_UNSUPPORTED',
  imageTooLarge: 'DESIGN_CRITIQUE_IMAGE_TOO_LARGE',
  imageUnreadable: 'DESIGN_CRITIQUE_IMAGE_UNREADABLE',
  imageInvalid: 'DESIGN_CRITIQUE_IMAGE_INVALID',
  urlInvalid: 'DESIGN_CRITIQUE_URL_INVALID',
  urlLaunch: 'DESIGN_CRITIQUE_URL_LAUNCH',
  urlNavigate: 'DESIGN_CRITIQUE_URL_NAVIGATE',
  urlEvaluate: 'DESIGN_CRITIQUE_URL_EVALUATE',
  designRequiresUrl: 'DESIGN_CRITIQUE_DESIGN_REQUIRES_URL',
  outPathUnsafe: 'DESIGN_CRITIQUE_OUT_PATH_UNSAFE',
  writeFailed: 'DESIGN_CRITIQUE_WRITE_FAILED'
} as const;

/** The eight rubric dimensions, in report order (also the finding tie-break order). */
export const CRITIQUE_DIMENSIONS = [
  'hierarchy',
  'spacing',
  'type',
  'color',
  'alignment',
  'density',
  'states',
  'accessibility'
] as const;

export type CritiqueDimension = (typeof CRITIQUE_DIMENSIONS)[number];
export type DimensionScores = Record<CritiqueDimension, number>;
export type CritiquePreset = 'b2b-workbench' | 'marketing';
export type CritiqueDirectionId = 'conservative' | 'balanced' | 'bold';

export type CritiqueFinding = {
  dimension: CritiqueDimension;
  observation: string;
  why: string;
  evidence: string;
};

export type CritiqueReviewImage = {
  path: string;
  sha256: string;
  rubric: DimensionScores;
  findings: CritiqueFinding[];
  limitations: string[];
};

export type CritiqueDirection = {
  id: CritiqueDirectionId;
  name: string;
  thesis: string;
  changes: string[];
  tradeoffs: string[];
  expectedScore: string;
};

export type DesignCritique = {
  schemaVersion: 2;
  reviewedBy: string;
  preset: CritiquePreset;
  images: CritiqueReviewImage[];
  directions: CritiqueDirection[];
};

export type CritiqueFailure = { code: string; message: string };

/* eslint-disable no-magic-numbers -- the preset weights are a declared table, not arithmetic. */
export const PRESET_WEIGHTS: Record<CritiquePreset, DimensionScores> = {
  'b2b-workbench': {
    hierarchy: 20,
    density: 15,
    states: 15,
    spacing: 15,
    type: 10,
    color: 10,
    alignment: 10,
    accessibility: 5
  },
  marketing: {
    hierarchy: 20,
    type: 20,
    color: 15,
    spacing: 15,
    alignment: 10,
    accessibility: 10,
    density: 5,
    states: 5
  }
};
/* eslint-enable no-magic-numbers */

export const DIRECTION_IDS: readonly CritiqueDirectionId[] = ['conservative', 'balanced', 'bold'];
export const MIN_SCORE = 1;
export const MAX_SCORE = 5;
export const NINETY_TOTAL = 90;
export const NINETY_MIN_DIMENSION = 3;
export const TOP_FINDINGS = 3;

const SHA256_PATTERN = /^[0-9a-f]{64}$/i;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

export function parseScores(value: unknown): DimensionScores | null {
  if (!isRecord(value)) return null;
  const scores = {} as DimensionScores;
  for (const dimension of CRITIQUE_DIMENSIONS) {
    const score = value[dimension];
    if (
      typeof score !== 'number' ||
      !Number.isInteger(score) ||
      score < MIN_SCORE ||
      score > MAX_SCORE
    ) {
      return null;
    }
    scores[dimension] = score;
  }
  return scores;
}

export function parseTextList(value: unknown, allowEmpty: boolean): string[] | null {
  if (!Array.isArray(value)) return null;
  if (!allowEmpty && value.length === 0) return null;
  const items: string[] = [];
  for (const item of value) {
    const text = nonEmptyString(item);
    if (text === null) return null;
    items.push(text);
  }
  return items;
}

/** `undefined` = field absent, `null` = present but malformed. */
function parseSha256(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'string' && SHA256_PATTERN.test(value) ? value.toLowerCase() : null;
}

function parseFinding(value: unknown): CritiqueFinding | null {
  if (!isRecord(value)) return null;
  const dimension = CRITIQUE_DIMENSIONS.find((candidate) => candidate === value.dimension);
  const observation = nonEmptyString(value.observation);
  const why = nonEmptyString(value.why);
  const evidence = nonEmptyString(value.evidence);
  if (dimension === undefined || observation === null || why === null || evidence === null) {
    return null;
  }
  return { dimension, observation, why, evidence };
}

export function parseFindings(value: unknown): CritiqueFinding[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const findings: CritiqueFinding[] = [];
  for (const raw of value) {
    const finding = parseFinding(raw);
    if (finding === null) return null;
    findings.push(finding);
  }
  return findings;
}

function parseImagePath(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? normalizePath(value) : null;
}

export function parseReviewImage(value: unknown): CritiqueReviewImage | null {
  if (!isRecord(value)) return null;
  const path = parseImagePath(value.path);
  const sha256 = parseSha256(value.sha256);
  const rubric = parseScores(value.rubric);
  const findings = parseFindings(value.findings);
  const limitations = value.limitations === undefined ? [] : parseTextList(value.limitations, true);
  if (
    path === null ||
    sha256 === null ||
    rubric === null ||
    findings === null ||
    limitations === null
  ) {
    return null;
  }
  return { path, sha256: sha256 ?? '', rubric, findings, limitations };
}

function parseDirection(value: unknown): CritiqueDirection | null {
  if (!isRecord(value)) return null;
  const id = DIRECTION_IDS.find((candidate) => candidate === value.id);
  const name = nonEmptyString(value.name);
  const thesis = nonEmptyString(value.thesis);
  const changes = parseTextList(value.changes, false);
  const tradeoffs = parseTextList(value.tradeoffs, false);
  const expectedScore = nonEmptyString(value.expectedScore);
  if (
    id === undefined ||
    name === null ||
    thesis === null ||
    changes === null ||
    tradeoffs === null ||
    expectedScore === null
  ) {
    return null;
  }
  return { id, name, thesis, changes, tradeoffs, expectedScore };
}

/** Exactly the three ids, stored in canonical conservative/balanced/bold order. */
export function parseDirections(value: unknown): CritiqueDirection[] | null {
  if (!Array.isArray(value) || value.length !== DIRECTION_IDS.length) return null;
  const byId = new Map<CritiqueDirectionId, CritiqueDirection>();
  for (const raw of value) {
    const direction = parseDirection(raw);
    if (direction === null || byId.has(direction.id)) return null;
    byId.set(direction.id, direction);
  }
  const ordered: CritiqueDirection[] = [];
  for (const id of DIRECTION_IDS) {
    const direction = byId.get(id);
    if (direction === undefined) return null;
    ordered.push(direction);
  }
  return ordered;
}
