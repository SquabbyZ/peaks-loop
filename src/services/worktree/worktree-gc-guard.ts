import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export type SkillJunctionReference = {
  readonly junctionPath: string;
  readonly target: string;
};

type JunctionResolution =
  | { readonly kind: 'skip' }
  | { readonly kind: 'link'; readonly target: string }
  | { readonly kind: 'marker-fallback' };

function resolveJunctionTarget(junctionPath: string): JunctionResolution {
  try {
    if (!lstatSync(junctionPath).isSymbolicLink()) return { kind: 'skip' };
    const link = readlinkSync(junctionPath);
    return { kind: 'link', target: resolve(dirname(junctionPath), link) };
  } catch {
    return { kind: 'marker-fallback' };
  }
}

function markerTarget(markerPath: string): string | null {
  const managedTarget = readFileSync(markerPath, 'utf8').trim();
  return managedTarget.length > 0 ? managedTarget : null;
}

function collectJunctionReference(
  junctionPath: string,
  markerPath: string,
  targetRoot: string,
  refs: SkillJunctionReference[]
): void {
  const resolution = resolveJunctionTarget(junctionPath);
  if (resolution.kind === 'skip') return;
  if (resolution.kind === 'link') {
    if (isInside(targetRoot, resolution.target)) {
      refs.push({ junctionPath, target: resolution.target });
    }
    return;
  }
  const managedTarget = markerTarget(markerPath);
  if (managedTarget !== null && isInside(targetRoot, managedTarget)) {
    refs.push({ junctionPath, target: managedTarget });
  }
}

export function findManagedSkillJunctionReferences(input: {
  readonly worktreePath: string;
  readonly skillRoots: ReadonlyArray<string>;
}): ReadonlyArray<SkillJunctionReference> {
  const targetRoot = resolve(input.worktreePath);
  const refs: SkillJunctionReference[] = [];
  for (const skillRoot of input.skillRoots) {
    if (!existsSync(skillRoot)) continue;
    for (const name of readdirSync(skillRoot)) {
      if (!name.startsWith('peaks-') || name.endsWith('.peaks-managed')) continue;
      const junctionPath = resolve(skillRoot, name);
      const markerPath = `${junctionPath}.peaks-managed`;
      if (!existsSync(markerPath)) continue;
      collectJunctionReference(junctionPath, markerPath, targetRoot, refs);
    }
  }
  return refs;
}

function isInside(parent: string, candidate: string): boolean {
  const normalizedParent = resolve(parent).toLowerCase();
  const normalizedCandidate = resolve(candidate).toLowerCase();
  return (
    normalizedCandidate === normalizedParent ||
    normalizedCandidate.startsWith(`${normalizedParent}\\`) ||
    normalizedCandidate.startsWith(`${normalizedParent}/`)
  );
}
