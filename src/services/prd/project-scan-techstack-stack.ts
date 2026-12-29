/**
 * Multi-language tech-stack fields derived from the shared project stack
 * discovery. Split out of `project-scan-techstack.ts` to stay under the
 * `src/**` 300-line cap.
 */
import type { ProjectArea, ProjectStack } from 'peaks-loop-mut';

/** Cap for the `areas` and `microFrontend` snapshot values. */
const STACK_FIELD_MAX = 240;

function hasRootNodeArea(stack: ProjectStack): boolean {
  return stack.areas.some((area) => area.ecosystem === 'node' && area.path === '');
}

function onlyNodeAreas(stack: ProjectStack): boolean {
  return stack.areas.length > 0 && stack.areas.every((area) => area.ecosystem === 'node');
}

/** True when the existing root-node package-manager derivation is authoritative. */
export function useRootPackageManager(stack: ProjectStack): boolean {
  return onlyNodeAreas(stack) && hasRootNodeArea(stack);
}

/** Ordered unique languages, dropping javascript when typescript is present. */
export function stackLanguage(stack: ProjectStack): string | null {
  const languages = stack.languages.includes('typescript')
    ? stack.languages.filter((language) => language !== 'javascript')
    : [...stack.languages];
  return languages.length > 0 ? languages.join(' + ') : null;
}

export function stackHasNodeArea(stack: ProjectStack): boolean {
  return stack.areas.some((area) => area.ecosystem === 'node');
}

/** Ordered unique per-ecosystem managers joined with ` + `. */
export function stackPackageManager(stack: ProjectStack, rootPackageManager: string): string {
  const managers: string[] = [];
  const seenEcosystems = new Set<string>();
  for (const area of stack.areas) {
    if (seenEcosystems.has(area.ecosystem)) continue;
    seenEcosystems.add(area.ecosystem);
    const manager =
      area.ecosystem === 'node' && area.path === '' ? rootPackageManager : area.packageManager;
    if (manager === null || manager === 'unknown' || managers.includes(manager)) continue;
    managers.push(manager);
  }
  return managers.length > 0 ? managers.join(' + ') : 'unknown';
}

function capField(value: string): string {
  return value.length <= STACK_FIELD_MAX ? value : `${value.slice(0, STACK_FIELD_MAX - 1)}…`;
}

function areaToken(area: ProjectArea): string {
  const path = area.path === '' ? '.' : area.path;
  const frameworks = area.frameworks.length > 0 ? ` (${area.frameworks.join(', ')})` : '';
  return `${path} : ${area.language}${frameworks}`;
}

export function stackFrameworks(stack: ProjectStack): string | null {
  return stack.frameworks.length > 0 ? stack.frameworks.join(', ') : null;
}

export function stackAreas(stack: ProjectStack): string | null {
  if (stack.areas.length === 0) return null;
  if (stack.areas.length <= 1 && hasRootNodeArea(stack)) return null;
  return capField(stack.areas.map(areaToken).join('; '));
}

export function stackMicroFrontend(stack: ProjectStack): string | null {
  if (stack.microFrontend === null) return null;
  const main = stack.microFrontend.mainApp ?? 'unknown';
  return capField(`main=${main}; apps=${stack.microFrontend.apps.join(', ')}`);
}
