/**
 * Path containment and hashing helpers for skill-evolution records.
 *
 * Every read resolves inside the supplied project root; evidence and frozen
 * assets must exist there, and a symlink that escapes the root is refused.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export class SkillEvolutionPathError extends Error {}

export interface ProjectRoot {
  readonly abs: string;
  readonly real: string;
}

export interface ProjectPath {
  readonly abs: string;
  readonly rel: string;
}

export function toPosix(value: string): string {
  return value.split('\\').join('/');
}

export function pathKey(value: string): string {
  const posix = toPosix(value);
  return process.platform === 'win32' ? posix.toLowerCase() : posix;
}

export function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  if (rel === '') return true;
  if (isAbsolute(rel)) return false;
  return !(rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith('../'));
}

export function pathsOverlap(left: string, right: string): boolean {
  const a = pathKey(left);
  const b = pathKey(right);
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

export function isStrictlyInside(child: string, parentDir: string): boolean {
  return pathKey(child).startsWith(`${pathKey(parentDir)}/`);
}

export function resolveProjectRoot(input: string): ProjectRoot {
  const abs = resolve(input);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) {
    throw new SkillEvolutionPathError(`project root is not a directory: ${input}`);
  }
  return { abs, real: realpathSync(abs) };
}

export function normalizeProjectPath(
  project: ProjectRoot,
  input: string,
  label: string
): ProjectPath {
  if (input.trim().length === 0) {
    throw new SkillEvolutionPathError(`${label} must be a non-empty path string`);
  }
  if (input.includes('\0')) {
    throw new SkillEvolutionPathError(`${label} contains a null byte`);
  }
  if (isAbsolute(input)) {
    throw new SkillEvolutionPathError(`${label} must be relative to the project root: ${input}`);
  }
  const abs = resolve(project.abs, input);
  if (!isInside(project.abs, abs)) {
    throw new SkillEvolutionPathError(`${label} escapes the project root: ${input}`);
  }
  const rel = toPosix(relative(project.abs, abs));
  if (rel === '') {
    throw new SkillEvolutionPathError(`${label} must name a path inside the project root`);
  }
  return { abs, rel };
}

export type ExistingKind = 'file' | 'dir' | 'any';

export function resolveExisting(
  project: ProjectRoot,
  input: string,
  label: string,
  kind: ExistingKind
): ProjectPath {
  const { abs, rel } = normalizeProjectPath(project, input, label);
  if (!existsSync(abs)) {
    throw new SkillEvolutionPathError(`${label} does not exist: ${input}`);
  }
  const real = realpathSync(abs);
  if (!isInside(project.real, real)) {
    throw new SkillEvolutionPathError(`${label} resolves outside the project root: ${input}`);
  }
  const stat = statSync(real);
  if (kind === 'file' && !stat.isFile()) {
    throw new SkillEvolutionPathError(`${label} must be a file: ${input}`);
  }
  if (kind === 'dir' && !stat.isDirectory()) {
    throw new SkillEvolutionPathError(`${label} must be a directory: ${input}`);
  }
  return { abs: real, rel };
}

export function sha256Buffer(buffer: Buffer | string): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export function sha256File(absPath: string): string {
  return sha256Buffer(readFileSync(absPath));
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
