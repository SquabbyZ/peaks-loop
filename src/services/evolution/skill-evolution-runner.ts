/**
 * Stage-B validator for the skill failure-repair loop.
 *
 * `validateSkillEvolution` checks every case and decision under
 * `.peaks/skills/evolution/<skill>/` and returns a result object instead of
 * mutating process state, so the CLI shim and unit tests share one behavior.
 */

import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { validateCaseRecord } from './skill-evolution-case.js';
import { validateDecisionRecord } from './skill-evolution-decision.js';
import {
  isInside,
  resolveProjectRoot,
  SkillEvolutionPathError,
  type ProjectRoot
} from './skill-evolution-paths.js';
import type {
  SkillEvolutionValidateOptions,
  SkillEvolutionValidationResult
} from './skill-evolution-types.js';

const SKILL_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/;

interface JsonRecord {
  readonly fileLabel: string;
  readonly stem: string;
  readonly record: unknown;
}

function readJsonRecords(args: {
  project: ProjectRoot;
  dirAbs: string;
  dirRel: string;
  label: string;
  errors: string[];
}): JsonRecord[] {
  const { project, dirAbs, dirRel, label, errors } = args;
  if (!existsSync(dirAbs) || !statSync(dirAbs).isDirectory()) {
    errors.push(`${label} directory is missing: ${dirRel}`);
    return [];
  }
  const realDir = realpathSync(dirAbs);
  if (!isInside(project.real, realDir)) {
    errors.push(`${label} directory resolves outside the project root: ${dirRel}`);
    return [];
  }
  const names = readdirSync(realDir)
    .filter((name) => name.endsWith('.json'))
    .sort();
  if (names.length === 0) {
    errors.push(`no ${label} records found under ${dirRel}`);
    return [];
  }
  const records: JsonRecord[] = [];
  for (const name of names) {
    const fileLabel = `${dirRel}/${name}`;
    const stem = name.slice(0, -'.json'.length);
    try {
      const record: unknown = JSON.parse(readFileSync(join(realDir, name), 'utf8'));
      records.push({ fileLabel, stem, record });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${fileLabel}: not valid JSON (${message})`);
    }
  }
  return records;
}

function missingResult(args: {
  project: string;
  skill: string;
  minScore: number;
  error: string;
}): SkillEvolutionValidationResult {
  return {
    ok: false,
    project: args.project,
    skill: args.skill,
    minScore: args.minScore,
    caseCount: 0,
    decisionCount: 0,
    errors: [args.error],
    warnings: []
  };
}

function resolveValidationProjectRoot(
  options: SkillEvolutionValidateOptions
): ProjectRoot | SkillEvolutionValidationResult {
  try {
    return resolveProjectRoot(options.projectRoot);
  } catch (error) {
    if (error instanceof SkillEvolutionPathError) {
      return missingResult({
        project: options.projectRoot,
        skill: options.skill,
        minScore: options.minScore,
        error: error.message
      });
    }
    throw error;
  }
}

interface EvolutionBase {
  readonly realBase: string;
  readonly rel: string;
}

function resolveEvolutionBase(
  project: ProjectRoot,
  options: SkillEvolutionValidateOptions
): EvolutionBase | SkillEvolutionValidationResult {
  const rel = `.peaks/skills/evolution/${options.skill}`;
  const abs = join(project.abs, '.peaks', 'skills', 'evolution', options.skill);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) {
    return missingResult({
      project: project.abs,
      skill: options.skill,
      minScore: options.minScore,
      error: `evolution directory is missing: ${rel}`
    });
  }
  const realBase = realpathSync(abs);
  if (!isInside(project.real, realBase)) {
    return missingResult({
      project: project.abs,
      skill: options.skill,
      minScore: options.minScore,
      error: `evolution directory resolves outside the project root: ${rel}`
    });
  }
  return { realBase, rel };
}

interface RecordSet {
  readonly cases: JsonRecord[];
  readonly decisions: JsonRecord[];
}

function loadEvolutionRecords(
  project: ProjectRoot,
  base: EvolutionBase,
  errors: string[]
): RecordSet {
  return {
    cases: readJsonRecords({
      project,
      dirAbs: join(base.realBase, 'cases'),
      dirRel: `${base.rel}/cases`,
      label: 'case',
      errors
    }),
    decisions: readJsonRecords({
      project,
      dirAbs: join(base.realBase, 'decisions'),
      dirRel: `${base.rel}/decisions`,
      label: 'decision',
      errors
    })
  };
}

interface CaseValidationBatchArgs {
  readonly project: ProjectRoot;
  readonly skill: string;
  readonly caseRecords: readonly JsonRecord[];
  readonly errors: string[];
}

function validateCases(args: CaseValidationBatchArgs): Set<string> {
  const { project, skill, caseRecords, errors } = args;
  const caseIds = new Set<string>();
  for (const item of caseRecords) {
    const id = validateCaseRecord({
      record: item.record,
      fileLabel: item.fileLabel,
      stem: item.stem,
      project,
      skill,
      errors
    });
    if (id !== null) caseIds.add(id);
  }
  return caseIds;
}

interface DecisionValidationBatchArgs {
  readonly project: ProjectRoot;
  readonly skill: string;
  readonly decisionRecords: readonly JsonRecord[];
  readonly caseIds: ReadonlySet<string>;
  readonly minScore: number;
  readonly errors: string[];
}

function validateDecisions(args: DecisionValidationBatchArgs): Set<string> {
  const { project, skill, decisionRecords, caseIds, minScore, errors } = args;
  const decisionCaseIds = new Set<string>();
  for (const item of decisionRecords) {
    const caseId = validateDecisionRecord({
      record: item.record,
      fileLabel: item.fileLabel,
      stem: item.stem,
      project,
      skill,
      caseIds,
      minScore,
      errors
    });
    if (caseId !== null) decisionCaseIds.add(caseId);
  }
  return decisionCaseIds;
}

function checkMissingDecisions(args: {
  readonly caseIds: ReadonlySet<string>;
  readonly decisionCaseIds: ReadonlySet<string>;
  readonly baseRel: string;
  readonly errors: string[];
}): void {
  const { caseIds, decisionCaseIds, baseRel, errors } = args;
  for (const caseId of caseIds) {
    if (!decisionCaseIds.has(caseId)) {
      errors.push(`case "${caseId}" has no decision record under ${baseRel}/decisions`);
    }
  }
}

export function validateSkillEvolution(
  options: SkillEvolutionValidateOptions
): SkillEvolutionValidationResult {
  if (!SKILL_PATTERN.test(options.skill)) {
    return missingResult({
      project: options.projectRoot,
      skill: options.skill,
      minScore: options.minScore,
      error: `--skill must match ${SKILL_PATTERN}`
    });
  }
  const project = resolveValidationProjectRoot(options);
  if (!('abs' in project)) return project;
  const base = resolveEvolutionBase(project, options);
  if (!('realBase' in base)) return base;

  const errors: string[] = [];
  const records = loadEvolutionRecords(project, base, errors);
  const caseIds = validateCases({
    project,
    skill: options.skill,
    caseRecords: records.cases,
    errors
  });
  const decisionCaseIds = validateDecisions({
    project,
    skill: options.skill,
    decisionRecords: records.decisions,
    caseIds,
    minScore: options.minScore,
    errors
  });
  checkMissingDecisions({ caseIds, decisionCaseIds, baseRel: base.rel, errors });

  return {
    ok: errors.length === 0,
    project: project.abs,
    skill: options.skill,
    minScore: options.minScore,
    caseCount: records.cases.length,
    decisionCount: records.decisions.length,
    errors,
    warnings: []
  };
}
