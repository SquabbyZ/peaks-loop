/**
 * The before/after visual comparison for the advisory critique: validate both
 * images through the shared screenshot inventory, then embed each as a base64
 * data URI when the pair fits the embed cap.
 *
 * A pair that does not fit keeps its repo-relative paths and a named note; it is
 * never a failure. A path that escapes the project, an unsupported extension, a
 * file over 2 MiB or a broken header is blocked with a stable
 * `DESIGN_CRITIQUE_IMAGE_*` code, the same safety `design check` uses.
 */
import { readFileSync } from 'node:fs';

import type { CritiqueFailure } from './screenshot-critique-schema.js';
import {
  inspectScreenshot,
  resolveInsideProject,
  SCREENSHOT_INVENTORY_CODES,
  SCREENSHOT_SIZE_CAP_BYTES,
  type ScreenshotFormat,
  type ScreenshotInventoryEntry
} from './screenshot-inventory.js';

/**
 * Combined raw bytes above this keep the images as paths. The shared inventory
 * caps one screenshot at 2 MiB; three times that leaves room for two large
 * captures and their base64 expansion.
 */
export const VISUAL_EMBED_CAP_BYTES =
  SCREENSHOT_SIZE_CAP_BYTES + SCREENSHOT_SIZE_CAP_BYTES + SCREENSHOT_SIZE_CAP_BYTES;

export type VisualImage = {
  path: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
  format: ScreenshotFormat;
  dataUri: string | null;
};

export type VisualComparison = {
  before: VisualImage;
  after: VisualImage;
  embedded: boolean;
  note: string | null;
};

export type VisualInput = {
  before?: string | undefined;
  after?: string | undefined;
  /** Test seam; production uses `VISUAL_EMBED_CAP_BYTES`. */
  capBytes?: number | undefined;
};

export type VisualPair =
  { ok: true; visual: VisualComparison | null } | { ok: false; failure: CritiqueFailure };

const MIME_TYPES: Record<ScreenshotFormat, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp'
};

const IMAGE_CODE_BY_INVENTORY: Record<string, string> = {
  [SCREENSHOT_INVENTORY_CODES.pathUnsafe]: 'DESIGN_CRITIQUE_IMAGE_UNSAFE',
  [SCREENSHOT_INVENTORY_CODES.unsupported]: 'DESIGN_CRITIQUE_IMAGE_UNSUPPORTED',
  [SCREENSHOT_INVENTORY_CODES.tooLarge]: 'DESIGN_CRITIQUE_IMAGE_TOO_LARGE',
  [SCREENSHOT_INVENTORY_CODES.unreadable]: 'DESIGN_CRITIQUE_IMAGE_UNREADABLE',
  [SCREENSHOT_INVENTORY_CODES.invalid]: 'DESIGN_CRITIQUE_IMAGE_INVALID'
};

function failed(code: string, message: string): { ok: false; failure: CritiqueFailure } {
  return { ok: false, failure: { code, message } };
}

type ReadImage = { ok: true; image: VisualImage } | { ok: false; failure: CritiqueFailure };

function readImage(
  projectRoot: string,
  entry: ScreenshotInventoryEntry,
  embed: boolean
): ReadImage {
  let dataUri: string | null = null;
  if (embed) {
    const absolute = resolveInsideProject(projectRoot, entry.path);
    if (absolute === null) {
      return failed(
        'DESIGN_CRITIQUE_IMAGE_UNSAFE',
        `The visual image escaped the project: ${entry.path}`
      );
    }
    try {
      const encoded = readFileSync(absolute).toString('base64');
      dataUri = `data:${MIME_TYPES[entry.format]};base64,${encoded}`;
    } catch {
      return failed(
        'DESIGN_CRITIQUE_IMAGE_UNREADABLE',
        `The visual image could not be read: ${entry.path}`
      );
    }
  }
  return { ok: true, image: { ...entry, dataUri } };
}

function inspectOrFail(
  projectRoot: string,
  raw: string,
  label: string
): { ok: true; entry: ScreenshotInventoryEntry } | { ok: false; failure: CritiqueFailure } {
  const inspected = inspectScreenshot(projectRoot, raw);
  if (inspected.ok) return inspected;
  const code = IMAGE_CODE_BY_INVENTORY[inspected.failure.code] ?? 'DESIGN_CRITIQUE_IMAGE_INVALID';
  return failed(code, `${label} image: ${inspected.failure.message}`);
}

type InspectedPair =
  | { ok: true; before: ScreenshotInventoryEntry; after: ScreenshotInventoryEntry }
  | { ok: false; failure: CritiqueFailure };

function inspectPair(projectRoot: string, input: VisualInput): InspectedPair {
  if (input.before === undefined || input.after === undefined) {
    return failed('DESIGN_CRITIQUE_IMAGE_PAIR', 'Pass both --before and --after, or neither.');
  }
  const before = inspectOrFail(projectRoot, input.before, 'before');
  if (!before.ok) return before;
  const after = inspectOrFail(projectRoot, input.after, 'after');
  if (!after.ok) return after;
  return { ok: true, before: before.entry, after: after.entry };
}

function composeVisual(
  projectRoot: string,
  before: ScreenshotInventoryEntry,
  after: ScreenshotInventoryEntry,
  cap: number
): VisualPair {
  const embed = before.bytes + after.bytes <= cap;
  const beforeImage = readImage(projectRoot, before, embed);
  if (!beforeImage.ok) return beforeImage;
  const afterImage = readImage(projectRoot, after, embed);
  if (!afterImage.ok) return afterImage;
  const note = embed
    ? null
    : `Before/after images kept as local paths: the pair exceeds the ${String(cap)}-byte embed cap.`;
  return {
    ok: true,
    visual: { before: beforeImage.image, after: afterImage.image, embedded: embed, note }
  };
}

/**
 * Validate the pair (both or neither) and embed it when it fits the cap. An
 * absent pair is `{ ok: true, visual: null }`, so the critique without a visual
 * is unchanged.
 */
export function resolveVisualPair(projectRoot: string, input: VisualInput): VisualPair {
  if (input.before === undefined && input.after === undefined) {
    return { ok: true, visual: null };
  }
  const pair = inspectPair(projectRoot, input);
  if (!pair.ok) return pair;
  return composeVisual(
    projectRoot,
    pair.before,
    pair.after,
    input.capBytes ?? VISUAL_EMBED_CAP_BYTES
  );
}
