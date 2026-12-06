/**
 * Presentation helpers shared by the Markdown and HTML critique renderers, so the
 * two views cannot disagree about the target score, the direction letters or
 * which observation belongs to a dimension.
 */
import type { CritiqueMatchedImage } from './screenshot-critique.js';

export const TARGET_SCORE = 4;
export const DIRECTION_LETTERS = ['A', 'B', 'C'] as const;
export const NO_OBSERVATION = '—';
/** `yyyy-mm-dd` is the first ten characters of an ISO timestamp. */
export const DATE_STAMP_LENGTH = 10;

/** Collapse a multi-line value so it is safe in one table cell or one paragraph. */
export function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

/** The first recorded observation for a dimension, or a dash when none was given. */
export function observationFor(dimension: string, images: readonly CritiqueMatchedImage[]): string {
  for (const image of images) {
    const finding = image.findings.find((candidate) => candidate.dimension === dimension);
    if (finding !== undefined) return oneLine(finding.observation);
  }
  return NO_OBSERVATION;
}

/** The limitations to report: per-image entries, plus the floor rule when several views exist. */
export function limitationTexts(images: readonly CritiqueMatchedImage[]): string[] {
  const recorded: string[] = [];
  for (const image of images) {
    for (const limitation of image.limitations) {
      recorded.push(
        images.length > 1 ? `${image.path}: ${oneLine(limitation)}` : oneLine(limitation)
      );
    }
  }
  if (images.length > 1) {
    recorded.push(`Score is the floor across ${images.length} screenshots.`);
  }
  return recorded;
}
