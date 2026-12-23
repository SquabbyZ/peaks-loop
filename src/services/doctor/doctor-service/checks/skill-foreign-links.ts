/**
 * Check: a `peaks-*` skill entry under an IDE skill root must not be a symlink
 * to a copy outside the canonical skill store (`~/.peaks/skills`).
 *
 * An upgrade refreshes the canonical store, while the installer deliberately
 * leaves a non-managed link alone. A foreign link therefore keeps loading the
 * old copy after `npm i -g`, and the user sees stale skills until the link is
 * repaired. This read-only check warns with the target path and the repair
 * hint; it never rewrites the link.
 */

import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';

import type { DoctorCheck } from '../types.js';

export interface IdeSkillRoot {
  readonly ide: string;
  readonly skillsDir: string;
}

function toIdSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]/g, '-');
  return /^[A-Za-z0-9]/.test(cleaned) ? cleaned : `s-${cleaned}`;
}

function isInside(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function realOr(value: string): string {
  try {
    return realpathSync(value);
  } catch {
    return value;
  }
}

/** Warning rows for foreign `peaks-*` symlinks under the IDE skill roots. */
export function foreignLinkChecks(
  canonicalRoot: string,
  ideRoots: ReadonlyArray<IdeSkillRoot>
): DoctorCheck[] {
  if (!existsSync(canonicalRoot)) return [];
  const canonicalReal = realOr(canonicalRoot);
  const checks: DoctorCheck[] = [];
  for (const { ide, skillsDir } of ideRoots) {
    if (!existsSync(skillsDir)) continue;
    let names: string[] = [];
    try {
      names = readdirSync(skillsDir).sort();
    } catch {
      names = [];
    }
    for (const name of names) {
      if (!name.startsWith('peaks-')) continue;
      const linkPath = join(skillsDir, name);
      let target: string;
      try {
        if (!lstatSync(linkPath).isSymbolicLink()) continue;
        target = realpathSync(linkPath);
      } catch {
        continue;
      }
      if (isInside(target, canonicalReal)) continue;
      checks.push({
        id: `skills:foreign-link:${toIdSegment(ide)}:${toIdSegment(name)}`,
        ok: false,
        severity: 'warning',
        message:
          `Skill ${name} under IDE ${ide} is a symbolic link to ${target}, outside the canonical ` +
          `skill store at ${canonicalRoot}; peaks-loop leaves non-managed links alone, so upgrades ` +
          'may keep loading an old copy. Replace it with a link to the canonical store or remove ' +
          'it and ask the LLM to run `peaks skill sync`.'
      });
    }
  }
  return checks;
}
