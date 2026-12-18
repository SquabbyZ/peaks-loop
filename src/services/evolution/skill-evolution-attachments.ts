/**
 * Evidence, frozen-asset and changed-path checks for skill-evolution records.
 *
 * Each helper appends human-readable errors instead of throwing so one run can
 * report every broken field at once.
 */

import { readFileSync } from 'node:fs';

import {
  isNonEmptyString,
  isObject,
  isStrictlyInside,
  normalizeProjectPath,
  pathsOverlap,
  pathKey,
  SkillEvolutionPathError,
  resolveExisting,
  sha256Buffer,
  type ProjectRoot
} from './skill-evolution-paths.js';
import type { FrozenAsset } from './skill-evolution-types.js';

const SHA256_PATTERN = /^[a-f0-9]{64}$/i;

export function checkEvidencePath(
  project: ProjectRoot,
  value: unknown,
  label: string,
  errors: string[]
): void {
  if (!isNonEmptyString(value)) {
    errors.push(`${label} must be a non-empty path string`);
    return;
  }
  try {
    resolveExisting(project, value, label, 'any');
  } catch (error) {
    if (error instanceof SkillEvolutionPathError) errors.push(error.message);
    else throw error;
  }
}

export function checkEvidenceList(
  project: ProjectRoot,
  value: unknown,
  label: string,
  errors: string[]
): void {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${label} must be a non-empty array of evidence paths`);
    return;
  }
  value.forEach((item, index) => {
    checkEvidencePath(project, item, `${label}[${index}]`, errors);
  });
}

interface FrozenHashArgs {
  readonly declared: unknown;
  readonly actual: string;
  readonly rel: string;
  readonly label: string;
  readonly errors: string[];
}

function checkFrozenHash(args: FrozenHashArgs): void {
  const { declared, actual, rel, label, errors } = args;
  const declaredText = String(declared).toLowerCase();
  if (!SHA256_PATTERN.test(declaredText)) {
    errors.push(`${label}.sha256 must be a 64-character hex digest`);
  }
  if (actual !== declaredText) {
    errors.push(`frozen asset hash mismatch for ${rel}: expected ${declaredText}, found ${actual}`);
  }
}

interface FrozenItemArgs {
  readonly project: ProjectRoot;
  readonly item: unknown;
  readonly label: string;
  readonly seen: Set<string>;
  readonly errors: string[];
}

function validateFrozenItem(args: FrozenItemArgs): FrozenAsset | null {
  const { project, item, label, seen, errors } = args;
  if (!isObject(item)) {
    errors.push(`${label} must be an object`);
    return null;
  }
  if (!isNonEmptyString(item.path)) {
    errors.push(`${label}.path must be a non-empty path string`);
    return null;
  }
  let existing;
  try {
    existing = resolveExisting(project, item.path, `${label}.path`, 'file');
  } catch (error) {
    if (error instanceof SkillEvolutionPathError) {
      errors.push(error.message);
      return null;
    }
    throw error;
  }
  const key = pathKey(existing.rel);
  if (seen.has(key)) errors.push(`${label}.path is duplicated: ${existing.rel}`);
  seen.add(key);
  const actual = sha256Buffer(readFileSync(existing.abs));
  checkFrozenHash({ declared: item.sha256, actual, rel: existing.rel, label, errors });
  return { rel: existing.rel, sha256: String(item.sha256).toLowerCase() };
}

export function validateFrozenAssets(args: {
  project: ProjectRoot;
  value: unknown;
  fileLabel: string;
  errors: string[];
}): FrozenAsset[] {
  const { project, value, fileLabel, errors } = args;
  const frozen: FrozenAsset[] = [];
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${fileLabel}: frozenAssets must be a non-empty array`);
    return frozen;
  }
  const seen = new Set<string>();
  value.forEach((item, index) => {
    const label = `${fileLabel}: frozenAssets[${index}]`;
    const asset = validateFrozenItem({ project, item, label, seen, errors });
    if (asset !== null) frozen.push(asset);
  });
  return frozen;
}

export function validateChangedPaths(args: {
  project: ProjectRoot;
  value: unknown;
  targetSkillDir: string | null;
  frozen: readonly FrozenAsset[];
  fileLabel: string;
  errors: string[];
}): void {
  const { project, value, targetSkillDir, frozen, fileLabel, errors } = args;
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${fileLabel}: changedPaths must be a non-empty array`);
    return;
  }
  value.forEach((item, index) => {
    const label = `${fileLabel}: changedPaths[${index}]`;
    if (!isNonEmptyString(item)) {
      errors.push(`${label} must be a non-empty path string`);
      return;
    }
    let changed;
    try {
      changed = normalizeProjectPath(project, item, label);
    } catch (error) {
      if (error instanceof SkillEvolutionPathError) {
        errors.push(error.message);
        return;
      }
      throw error;
    }
    if (targetSkillDir !== null && !isStrictlyInside(changed.rel, targetSkillDir)) {
      errors.push(`${label} must stay inside targetSkillDir (${targetSkillDir}): ${changed.rel}`);
    }
    for (const asset of frozen) {
      if (pathsOverlap(changed.rel, asset.rel)) {
        errors.push(`${label} overlaps a frozen evaluator asset: ${changed.rel} vs ${asset.rel}`);
      }
    }
  });
}
