/**
 * Hash frozen evaluator assets for the stage-B skill failure-repair loop.
 */

import { readFileSync } from 'node:fs';

import {
  resolveExisting,
  resolveProjectRoot,
  sha256Buffer,
  SkillEvolutionPathError,
  type ProjectRoot
} from './skill-evolution-paths.js';
import type {
  SkillEvolutionHashOptions,
  SkillEvolutionHashResult
} from './skill-evolution-types.js';

export function hashSkillEvolutionAssets(
  options: SkillEvolutionHashOptions
): SkillEvolutionHashResult {
  let project: ProjectRoot;
  try {
    project = resolveProjectRoot(options.projectRoot);
  } catch (error) {
    if (error instanceof SkillEvolutionPathError) {
      return { ok: false, project: options.projectRoot, hashes: {}, errors: [error.message] };
    }
    throw error;
  }
  const hashes: Record<string, string> = {};
  const errors: string[] = [];
  for (const input of options.paths) {
    try {
      const existing = resolveExisting(project, input, 'path', 'file');
      hashes[existing.rel] = sha256Buffer(readFileSync(existing.abs));
    } catch (error) {
      if (error instanceof SkillEvolutionPathError) errors.push(error.message);
      else throw error;
    }
  }
  return { ok: errors.length === 0, project: project.abs, hashes, errors };
}
