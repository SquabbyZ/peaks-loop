// src/services/scan/hook-convention-aggregate.ts
//
// Summarizes one hook directory: the dominant naming pattern, return shape and
// key set, the files that import a mapper, and the deviations from those
// dominants in a sentence a reviewer can act on.

import type { HookDirectoryConvention, HookObservation, HookReturnShape } from './scan-types.js';
import { describeShape } from './hook-convention-return.js';
import { strictDominantOf } from './hook-convention-dominant.js';
import type { HookFileReport } from './hook-convention-files.js';

/** Keeps inconsistency strings short — the full list lives in `hooks[]`. */
const MAX_DEVIANTS_LISTED = 5;

export type DirectorySummary = {
  convention: HookDirectoryConvention;
  inconsistencies: string[];
};

type SummaryParts = {
  readonly dominantReturnShape: HookReturnShape | null;
  readonly dominantReturnSignature: string | null;
  readonly signatures: string[];
  readonly offShape: HookObservation[];
  readonly prefixed: number;
  readonly mapperFiles: string[];
};

function namingPatternOf(
  count: number,
  prefixed: number
): HookDirectoryConvention['namingPattern'] {
  if (count === 0) return 'unknown';
  if (prefixed === count) return 'use<X>';
  if (prefixed === 0) return 'no-use-prefix';
  return 'mixed';
}

function formatShapeCounts(hooks: HookObservation[]): string {
  const counts = new Map<HookReturnShape, number>();
  for (const hook of hooks) counts.set(hook.returnShape, (counts.get(hook.returnShape) ?? 0) + 1);
  return [...counts.entries()].map(([shape, count]) => `${shape} ×${count}`).join(', ');
}

function listedNames(names: string[]): string {
  const listed = names.slice(0, MAX_DEVIANTS_LISTED).join(', ');
  const extra = names.length - MAX_DEVIANTS_LISTED;
  return extra > 0 ? `${listed} (+${extra} more)` : listed;
}

/** The object-returning hooks' key signatures, or an empty list outside the object class. */
function collectObjectSignatures(
  hooks: HookObservation[],
  dominantReturnShape: HookReturnShape | null
): string[] {
  const signatures: string[] = [];
  if (dominantReturnShape !== 'object') return signatures;
  for (const hook of hooks) {
    if (hook.returnShape === 'object' && hook.returnSignature !== null) {
      signatures.push(hook.returnSignature);
    }
  }
  return signatures;
}

function summarizeHooks(hooks: HookObservation[], files: HookFileReport[]): SummaryParts {
  const dominantReturnShape = strictDominantOf(hooks.map((hook) => hook.returnShape));
  const signatures = collectObjectSignatures(hooks, dominantReturnShape);
  const offShape =
    dominantReturnShape === null
      ? []
      : hooks.filter((hook) => hook.returnShape !== dominantReturnShape);
  const prefixed = hooks.filter((hook) => hook.usePrefix).length;
  const mapperFiles = files.filter((entry) => entry.importsMapper).map((entry) => entry.file);
  return {
    dominantReturnShape,
    dominantReturnSignature: strictDominantOf(signatures),
    signatures,
    offShape,
    prefixed,
    mapperFiles
  };
}

function buildConvention(
  dir: string,
  hooks: HookObservation[],
  files: HookFileReport[],
  parts: SummaryParts
): HookDirectoryConvention {
  return {
    dir,
    hookCount: hooks.length,
    hookFileCount: files.length,
    namingPattern: namingPatternOf(hooks.length, parts.prefixed),
    dominantReturnShape: parts.dominantReturnShape,
    dominantReturnSignature: parts.dominantReturnSignature,
    offShapeCount: parts.offShape.length,
    offShapeHooks: parts.offShape.map((hook) => hook.name),
    mapperFiles: parts.mapperFiles,
    hooks
  };
}

function returnShapeInconsistency(
  dir: string,
  hooks: HookObservation[],
  parts: SummaryParts
): string[] {
  if (hooks.length > 0 && parts.dominantReturnShape === null) {
    return [
      `hook return shape: no dominant shape among the ${hooks.length} hooks in ${dir} ` +
        `(${formatShapeCounts(hooks)}); no deviant set is reported`
    ];
  }
  if (parts.dominantReturnShape === null || parts.offShape.length === 0) return [];
  const deviants = parts.offShape.map(
    (hook) => `${hook.name} (${describeShape(hook.returnShape, hook.returnSignature)})`
  );
  return [
    `hook return shape: ${hooks.length - parts.offShape.length} of ${hooks.length} hooks in ${dir} return ` +
      `${describeShape(parts.dominantReturnShape, parts.dominantReturnSignature)}; deviating: ${listedNames(deviants)}`
  ];
}

function returnKeysInconsistency(
  dir: string,
  hooks: HookObservation[],
  parts: SummaryParts
): string[] {
  if (parts.dominantReturnShape !== 'object') return [];
  const objectHooks = hooks.filter((hook) => hook.returnShape === 'object');
  if (new Set(parts.signatures).size < 2) return [];
  const differing = objectHooks.filter(
    (hook) => hook.returnSignature !== parts.dominantReturnSignature
  );
  const dominantKeys =
    parts.dominantReturnSignature === null
      ? 'no single dominant key set'
      : `an object ${parts.dominantReturnSignature}`;
  return [
    `hook return keys: ${objectHooks.length - differing.length} of ${objectHooks.length} object-returning hooks ` +
      `in ${dir} return ${dominantKeys}; differing keys: ` +
      listedNames(
        differing.map((hook) => `${hook.name} (${hook.returnSignature ?? 'keys not read'})`)
      )
  ];
}

function namingInconsistency(
  dir: string,
  hooks: HookObservation[],
  namingPattern: HookDirectoryConvention['namingPattern'],
  prefixed: number
): string[] {
  if (namingPattern !== 'mixed') return [];
  const unprefixed = hooks.filter((hook) => !hook.usePrefix).map((hook) => hook.name);
  return [
    `hook naming: ${prefixed} of ${hooks.length} exported functions in ${dir} use the "use" prefix; ` +
      `deviating: ${listedNames(unprefixed)}`
  ];
}

function mapperInconsistency(
  dir: string,
  files: HookFileReport[],
  mapperFiles: string[]
): string[] {
  if (mapperFiles.length === 0 || mapperFiles.length >= files.length) return [];
  return [
    `mapper delegation (observed from import paths only): ${mapperFiles.length} of ${files.length} hook files in ` +
      `${dir} import a module whose path matches /mapper/i; the remaining ${files.length - mapperFiles.length} ` +
      'import none — that is the absence of an observation, not evidence that they map inline'
  ];
}

export function summarizeDirectory(
  dir: string,
  hooks: HookObservation[],
  files: HookFileReport[]
): DirectorySummary {
  const parts = summarizeHooks(hooks, files);
  const convention = buildConvention(dir, hooks, files, parts);
  // Deviants are compared by shape CLASS. A different key set is key-level
  // detail, reported separately, never as "an object deviating from objects".
  const inconsistencies = [
    ...returnShapeInconsistency(dir, hooks, parts),
    ...returnKeysInconsistency(dir, hooks, parts),
    ...namingInconsistency(dir, hooks, convention.namingPattern, parts.prefixed),
    ...mapperInconsistency(dir, files, parts.mapperFiles)
  ];
  return { convention, inconsistencies };
}
