/**
 * Validation for one skill-evolution case record.
 */

import { isNonEmptyString, isObject, type ProjectRoot } from './skill-evolution-paths.js';
import { checkEvidenceList } from './skill-evolution-attachments.js';
import {
  SKILL_EVOLUTION_CASE_SOURCES,
  SKILL_EVOLUTION_SCHEMA_VERSION
} from './skill-evolution-types.js';

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const FAILURE_TYPE_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;

function isValidDate(value: unknown): boolean {
  return isNonEmptyString(value) && !Number.isNaN(Date.parse(value));
}

function checkTrigger(record: Record<string, unknown>, fileLabel: string, errors: string[]): void {
  const trigger = record.trigger;
  if (!isObject(trigger)) {
    errors.push(`${fileLabel}: trigger must be an object`);
    return;
  }
  for (const field of ['input', 'expected', 'actual']) {
    if (!isNonEmptyString(trigger[field])) {
      errors.push(`${fileLabel}: trigger.${field} must be a non-empty string`);
    }
  }
}

function checkRegression(
  record: Record<string, unknown>,
  fileLabel: string,
  errors: string[]
): void {
  const regression = record.regression;
  if (!isObject(regression)) {
    errors.push(`${fileLabel}: regression must be an object`);
    return;
  }
  for (const field of ['prompt', 'expectation']) {
    if (!isNonEmptyString(regression[field])) {
      errors.push(`${fileLabel}: regression.${field} must be a non-empty string`);
    }
  }
}

export interface CaseValidationArgs {
  readonly record: unknown;
  readonly fileLabel: string;
  readonly stem: string;
  readonly project: ProjectRoot;
  readonly skill: string;
  readonly errors: string[];
}

interface CaseIdentityArgs {
  readonly record: Record<string, unknown>;
  readonly fileLabel: string;
  readonly stem: string;
  readonly skill: string;
  readonly errors: string[];
}

function checkCaseIdentity(args: CaseIdentityArgs): void {
  const { record, fileLabel, stem, skill, errors } = args;
  if (record.schemaVersion !== SKILL_EVOLUTION_SCHEMA_VERSION) {
    errors.push(`${fileLabel}: schemaVersion must be ${SKILL_EVOLUTION_SCHEMA_VERSION}`);
  }
  if (record.caseId !== stem || !ID_PATTERN.test(String(record.caseId))) {
    errors.push(`${fileLabel}: caseId must match the filename stem "${stem}"`);
  }
  if (record.skill !== skill) {
    errors.push(`${fileLabel}: skill must equal "${skill}"`);
  }
}

function isValidSource(value: unknown): boolean {
  return (
    isNonEmptyString(value) && (SKILL_EVOLUTION_CASE_SOURCES as readonly string[]).includes(value)
  );
}

function checkCaseBasics(
  record: Record<string, unknown>,
  fileLabel: string,
  errors: string[]
): void {
  if (!isValidSource(record.source)) {
    errors.push(
      `${fileLabel}: source must be one of ${SKILL_EVOLUTION_CASE_SOURCES.map((s) => `"${s}"`).join(', ')}`
    );
  }
  if (!isValidDate(record.createdAt)) {
    errors.push(`${fileLabel}: createdAt must be a valid ISO date or date-time`);
  }
  if (!isNonEmptyString(record.symptom)) {
    errors.push(`${fileLabel}: symptom must be a non-empty string`);
  }
  if (
    record.failureType !== undefined &&
    !(typeof record.failureType === 'string' && FAILURE_TYPE_PATTERN.test(record.failureType))
  ) {
    errors.push(`${fileLabel}: failureType must be a lowercase slug when present`);
  }
  if (record.signature !== undefined && !isNonEmptyString(record.signature)) {
    errors.push(`${fileLabel}: signature must be a non-empty string when present`);
  }
}

export function validateCaseRecord(args: CaseValidationArgs): string | null {
  const { record, fileLabel, stem, project, skill, errors } = args;
  if (!isObject(record)) {
    errors.push(`${fileLabel}: case must be a JSON object`);
    return null;
  }
  checkCaseIdentity({ record, fileLabel, stem, skill, errors });
  checkCaseBasics(record, fileLabel, errors);
  checkTrigger(record, fileLabel, errors);
  checkRegression(record, fileLabel, errors);
  checkEvidenceList(project, record.evidence, `${fileLabel}: evidence`, errors);
  return typeof record.caseId === 'string' ? record.caseId : null;
}
