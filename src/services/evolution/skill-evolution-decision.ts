/**
 * Validation for one skill-evolution decision record: candidates, evidence,
 * isolation, before/after pair and kept/reverted outcome.
 */

import {
  checkEvidenceList,
  checkEvidencePath,
  validateChangedPaths,
  validateFrozenAssets
} from './skill-evolution-attachments.js';
import {
  isNonEmptyString,
  isObject,
  resolveExisting,
  SkillEvolutionPathError,
  type ProjectRoot
} from './skill-evolution-paths.js';
import {
  SKILL_EVOLUTION_CANDIDATE_STATUSES,
  SKILL_EVOLUTION_OUTCOMES,
  SKILL_EVOLUTION_SCHEMA_VERSION
} from './skill-evolution-types.js';

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

function validateCandidateItem(
  item: unknown,
  label: string,
  ids: Set<string>,
  errors: string[]
): boolean {
  if (!isObject(item)) {
    errors.push(`${label} must be an object`);
    return false;
  }
  if (!isNonEmptyString(item.id) || !ID_PATTERN.test(item.id)) {
    errors.push(`${label}.id must be a non-empty identifier`);
  } else if (ids.has(item.id)) {
    errors.push(`${label}.id is duplicated: ${item.id}`);
  } else {
    ids.add(item.id);
  }
  for (const field of ['summary', 'reason']) {
    if (!isNonEmptyString(item[field])) {
      errors.push(`${label}.${field} must be a non-empty string`);
    }
  }
  if (
    !isNonEmptyString(item.status) ||
    !(SKILL_EVOLUTION_CANDIDATE_STATUSES as readonly string[]).includes(item.status)
  ) {
    errors.push(`${label}.status must be "selected" or "rejected"`);
    return false;
  }
  return item.status === 'selected';
}

function validateCandidates(value: unknown, fileLabel: string, errors: string[]): void {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${fileLabel}: candidates must be a non-empty array`);
    return;
  }
  const ids = new Set<string>();
  let selected = 0;
  value.forEach((item, index) => {
    if (validateCandidateItem(item, `${fileLabel}: candidates[${index}]`, ids, errors)) {
      selected += 1;
    }
  });
  if (selected === 0) {
    errors.push(`${fileLabel}: candidates must include at least one selected candidate`);
  }
}

function validateBaseline(
  baseline: unknown,
  project: ProjectRoot,
  fileLabel: string,
  errors: string[]
): void {
  if (!isObject(baseline)) {
    errors.push(`${fileLabel}: baseline must be an object`);
    return;
  }
  if (typeof baseline.score !== 'number' || !Number.isFinite(baseline.score)) {
    errors.push(`${fileLabel}: baseline.score must be a finite number`);
  }
  if (baseline.verdict !== 'fail') {
    errors.push(`${fileLabel}: baseline.verdict must be "fail"`);
  }
  checkEvidencePath(project, baseline.evidence, `${fileLabel}: baseline.evidence`, errors);
}

function validateCandidate(
  candidate: unknown,
  project: ProjectRoot,
  fileLabel: string,
  errors: string[]
): void {
  if (!isObject(candidate)) {
    errors.push(`${fileLabel}: candidate must be an object`);
    return;
  }
  if (typeof candidate.score !== 'number' || !Number.isFinite(candidate.score)) {
    errors.push(`${fileLabel}: candidate.score must be a finite number`);
  }
  if (candidate.verdict !== 'pass') {
    errors.push(`${fileLabel}: candidate.verdict must be "pass"`);
  }
  checkEvidencePath(project, candidate.evidence, `${fileLabel}: candidate.evidence`, errors);
  const hardFindings = candidate.hardFindings;
  if (hardFindings !== undefined) {
    const isStringArray =
      Array.isArray(hardFindings) &&
      hardFindings.every((finding): finding is string => typeof finding === 'string');
    if (!isStringArray) {
      errors.push(`${fileLabel}: candidate.hardFindings must be an array of strings`);
    }
  }
}

interface OutcomePairArgs {
  readonly record: Record<string, unknown>;
  readonly project: ProjectRoot;
  readonly fileLabel: string;
  readonly minScore: number;
  readonly errors: string[];
}

function validateOutcomePair(args: OutcomePairArgs): void {
  const { record, project, fileLabel, minScore, errors } = args;
  const candidate = record.candidate;
  const outcome = record.outcome;
  validateBaseline(record.baseline, project, fileLabel, errors);
  validateCandidate(candidate, project, fileLabel, errors);
  const validOutcome =
    isNonEmptyString(outcome) && (SKILL_EVOLUTION_OUTCOMES as readonly string[]).includes(outcome);
  if (!validOutcome) {
    errors.push(`${fileLabel}: outcome must be "kept" or "reverted"`);
  }
  if (outcome === 'kept' && isObject(candidate)) {
    const hardFindings = candidate.hardFindings;
    if (Array.isArray(hardFindings) && hardFindings.length > 0) {
      errors.push(`${fileLabel}: candidate.hardFindings must be empty for a kept decision`);
    }
    if (
      typeof candidate.score === 'number' &&
      Number.isFinite(candidate.score) &&
      !(candidate.score > minScore)
    ) {
      errors.push(`${fileLabel}: candidate.score must be strictly greater than ${minScore}`);
    }
  }
}

export interface DecisionValidationArgs {
  readonly record: unknown;
  readonly fileLabel: string;
  readonly stem: string;
  readonly project: ProjectRoot;
  readonly skill: string;
  readonly caseIds: ReadonlySet<string>;
  readonly minScore: number;
  readonly errors: string[];
}

interface DecisionHeaderArgs {
  readonly record: Record<string, unknown>;
  readonly fileLabel: string;
  readonly stem: string;
  readonly skill: string;
  readonly errors: string[];
}

function validateDecisionHeader(args: DecisionHeaderArgs): void {
  const { record, fileLabel, stem, skill, errors } = args;
  if (record.schemaVersion !== SKILL_EVOLUTION_SCHEMA_VERSION) {
    errors.push(`${fileLabel}: schemaVersion must be ${SKILL_EVOLUTION_SCHEMA_VERSION}`);
  }
  if (record.decisionId !== stem || !ID_PATTERN.test(String(record.decisionId))) {
    errors.push(`${fileLabel}: decisionId must match the filename stem "${stem}"`);
  }
  if (record.skill !== skill) {
    errors.push(`${fileLabel}: skill must equal "${skill}"`);
  }
  if (!isNonEmptyString(record.createdAt) || Number.isNaN(Date.parse(record.createdAt))) {
    errors.push(`${fileLabel}: createdAt must be a valid ISO date or date-time`);
  }
}

interface DecisionLinkArgs {
  readonly record: Record<string, unknown>;
  readonly fileLabel: string;
  readonly caseIds: ReadonlySet<string>;
  readonly errors: string[];
}

function validateDecisionLink(args: DecisionLinkArgs): void {
  const { record, fileLabel, caseIds, errors } = args;
  if (!isNonEmptyString(record.caseId)) {
    errors.push(`${fileLabel}: caseId must be a non-empty string`);
  } else if (!caseIds.has(record.caseId)) {
    errors.push(`${fileLabel}: caseId "${record.caseId}" has no matching case record`);
  }
  if (!isNonEmptyString(record.diagnosis)) {
    errors.push(`${fileLabel}: diagnosis must be a non-empty string`);
  }
}

interface TargetDirArgs {
  readonly record: Record<string, unknown>;
  readonly project: ProjectRoot;
  readonly fileLabel: string;
  readonly errors: string[];
}

function resolveTargetSkillDir(args: TargetDirArgs): string | null {
  const { record, project, fileLabel, errors } = args;
  if (!isNonEmptyString(record.targetSkillDir)) {
    errors.push(`${fileLabel}: targetSkillDir must be a non-empty path string`);
    return null;
  }
  try {
    return resolveExisting(project, record.targetSkillDir, `${fileLabel}: targetSkillDir`, 'dir')
      .rel;
  } catch (error) {
    if (error instanceof SkillEvolutionPathError) {
      errors.push(error.message);
      return null;
    }
    throw error;
  }
}

export function validateDecisionRecord(args: DecisionValidationArgs): string | null {
  const { record, fileLabel, stem, project, skill, caseIds, minScore, errors } = args;
  if (!isObject(record)) {
    errors.push(`${fileLabel}: decision must be a JSON object`);
    return null;
  }
  validateDecisionHeader({ record, fileLabel, stem, skill, errors });
  validateDecisionLink({ record, fileLabel, caseIds, errors });
  validateCandidates(record.candidates, fileLabel, errors);
  checkEvidenceList(project, record.evidence, `${fileLabel}: evidence`, errors);
  const targetSkillDir = resolveTargetSkillDir({ record, project, fileLabel, errors });
  const frozen = validateFrozenAssets({
    project,
    value: record.frozenAssets,
    fileLabel,
    errors
  });
  validateChangedPaths({
    project,
    value: record.changedPaths,
    targetSkillDir,
    frozen,
    fileLabel,
    errors
  });
  validateOutcomePair({ record, project, fileLabel, minScore, errors });
  return typeof record.caseId === 'string' ? record.caseId : null;
}
