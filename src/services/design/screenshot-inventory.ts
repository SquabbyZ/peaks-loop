/**
 * Measured screenshot inventory for the advisory `screenshot-review` verdict.
 *
 * No image library: PNG/JPEG/WebP header parsers give the dimensions and
 * `node:crypto` gives the digest. A path that escapes the project root, an
 * unsupported extension, an oversized file or a broken header is a `blocked`
 * failure with a stable code — the caller never guesses a size.
 */
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve } from 'node:path';

import { normalizePath } from '../../shared/path-utils.js';

/* eslint-disable no-magic-numbers -- binary image headers are byte offsets, signatures and bit masks; naming each offset would hide the format, not clarify it. */
/** 2 MiB: a review screenshot is a hand-off artifact, not a photo library. */
export const SCREENSHOT_SIZE_CAP_BYTES = 2 * 1024 * 1024;

export type ScreenshotFormat = 'png' | 'jpeg' | 'webp';

export type ScreenshotInventoryEntry = {
  /** Repository-relative, POSIX separators. */
  path: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
  format: ScreenshotFormat;
};

export type ScreenshotFailure = { code: string; message: string };

export type FailedInspection = { ok: false; failure: ScreenshotFailure };

export type ScreenshotInspection = { ok: true; entry: ScreenshotInventoryEntry } | FailedInspection;

export const SCREENSHOT_INVENTORY_CODES = {
  pathUnsafe: 'DESIGN_SCREENSHOT_PATH_UNSAFE',
  unsupported: 'DESIGN_SCREENSHOT_UNSUPPORTED',
  tooLarge: 'DESIGN_SCREENSHOT_TOO_LARGE',
  unreadable: 'DESIGN_SCREENSHOT_UNREADABLE',
  invalid: 'DESIGN_SCREENSHOT_INVALID'
} as const;

const SUPPORTED_EXTENSIONS: ReadonlyMap<string, ScreenshotFormat> = new Map([
  ['.png', 'png'],
  ['.jpg', 'jpeg'],
  ['.jpeg', 'jpeg'],
  ['.webp', 'webp']
]);

type Dimensions = { width: number; height: number };

function dims(width: number, height: number): Dimensions | null {
  return width > 0 && height > 0 ? { width, height } : null;
}

function pngDimensions(bytes: Buffer): Dimensions | null {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(signature)) return null;
  if (bytes.toString('ascii', 12, 16) !== 'IHDR') return null;
  return dims(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
}

const JPEG_PREFIX = 0xff;
const JPEG_SOI = 0xd8;
const JPEG_EOI = 0xd9;
const JPEG_RST_FIRST = 0xd0;
const JPEG_RST_LAST = 0xd7;
const JPEG_SOF_FIRST = 0xc0;
const JPEG_SOF_LAST = 0xcf;
const JPEG_NON_SOF = new Set([0xc4, 0xc8, 0xcc]);

function isJpeg(bytes: Buffer): boolean {
  return bytes.length >= 4 && bytes[0] === JPEG_PREFIX && bytes[1] === JPEG_SOI;
}

/** Read a marker code at `start` (which must be an 0xFF), skipping fill bytes. */
function readMarker(bytes: Buffer, start: number): { marker: number; next: number } | null {
  let offset = start;
  let marker = bytes[offset + 1];
  while (marker === JPEG_PREFIX) {
    offset += 1;
    marker = bytes[offset + 1];
  }
  return marker === undefined ? null : { marker, next: offset + 2 };
}

function isStandaloneMarker(marker: number): boolean {
  return (
    marker === JPEG_SOI ||
    marker === JPEG_EOI ||
    (marker >= JPEG_RST_FIRST && marker <= JPEG_RST_LAST)
  );
}

function isSofMarker(marker: number): boolean {
  return marker >= JPEG_SOF_FIRST && marker <= JPEG_SOF_LAST && !JPEG_NON_SOF.has(marker);
}

/** A segment's declared length, refused when it runs past the buffer. */
function segmentLength(bytes: Buffer, offset: number): number | null {
  if (offset + 2 > bytes.length) return null;
  const length = bytes.readUInt16BE(offset);
  return length < 2 || offset + length > bytes.length ? null : length;
}

function sofDimensions(bytes: Buffer, offset: number): Dimensions | null {
  if (offset + 7 > bytes.length) return null;
  return dims(bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3));
}

function jpegDimensions(bytes: Buffer): Dimensions | null {
  if (!isJpeg(bytes)) return null;
  let offset = 2;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== JPEG_PREFIX) {
      offset += 1;
      continue;
    }
    const parsed = readMarker(bytes, offset);
    if (parsed === null) return null;
    offset = parsed.next;
    if (isStandaloneMarker(parsed.marker)) continue;
    const length = segmentLength(bytes, offset);
    if (length === null) return null;
    if (isSofMarker(parsed.marker)) return sofDimensions(bytes, offset);
    offset += length;
  }
  return null;
}

function webpVp8x(bytes: Buffer): Dimensions | null {
  return dims(bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1);
}

function webpVp8l(bytes: Buffer): Dimensions | null {
  if (bytes[20] !== 0x2f) return null;
  const bits = bytes.readUInt32LE(21);
  return dims((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
}

function webpVp8(bytes: Buffer): Dimensions | null {
  return dims(bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff);
}

function webpDimensions(bytes: Buffer): Dimensions | null {
  if (bytes.length < 30) return null;
  const riff = bytes.toString('ascii', 0, 4) === 'RIFF';
  if (!riff || bytes.toString('ascii', 8, 12) !== 'WEBP') return null;
  const chunk = bytes.toString('ascii', 12, 16);
  if (chunk === 'VP8X') return webpVp8x(bytes);
  if (chunk === 'VP8L') return webpVp8l(bytes);
  if (chunk === 'VP8 ') return webpVp8(bytes);
  return null;
}

function dimensionsOf(format: ScreenshotFormat, bytes: Buffer): Dimensions | null {
  if (format === 'png') return pngDimensions(bytes);
  if (format === 'jpeg') return jpegDimensions(bytes);
  return webpDimensions(bytes);
}
/* eslint-enable no-magic-numbers */

function inside(root: string, candidate: string): boolean {
  const rel = normalizePath(relative(root, candidate));
  return rel !== '' && rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel);
}

/**
 * Resolve a caller path inside the project root, or null when it escapes.
 *
 * The lexical check is not enough on a tree with links, so an EXISTING path is
 * also resolved through `realpath` and re-checked. An absent path is left to
 * the bounded read, which reports it as unreadable.
 */
export function resolveInsideProject(projectRoot: string, raw: string): string | null {
  if (raw.length === 0 || raw.includes('\0')) return null;
  const root = resolve(projectRoot);
  const absolute = resolve(root, raw);
  if (!inside(root, absolute)) return null;
  try {
    if (!inside(realpathSync(root), realpathSync(absolute))) return null;
  } catch {
    // An absent or dangling path has no realpath; the lexical containment above
    // stands and the bounded read reports it as unreadable.
    return absolute;
  }
  return absolute;
}

function failure(code: string, message: string): FailedInspection {
  return { ok: false, failure: { code, message } };
}

type BoundedRead = { ok: true; bytes: Buffer } | FailedInspection;

/** Stat then read under the size cap, so an oversized file is refused unread. */
function readBounded(absolute: string, raw: string): BoundedRead {
  try {
    const stats = statSync(absolute);
    if (!stats.isFile())
      return failure(SCREENSHOT_INVENTORY_CODES.unreadable, `Not a file: ${raw}`);
    if (stats.size > SCREENSHOT_SIZE_CAP_BYTES) {
      return failure(
        SCREENSHOT_INVENTORY_CODES.tooLarge,
        `${raw} is ${stats.size} bytes; the screenshot cap is ${SCREENSHOT_SIZE_CAP_BYTES}.`
      );
    }
    const bytes = readFileSync(absolute);
    if (bytes.length === 0 || bytes.length > SCREENSHOT_SIZE_CAP_BYTES) {
      return failure(
        SCREENSHOT_INVENTORY_CODES.invalid,
        `Screenshot is empty or too large: ${raw}`
      );
    }
    return { ok: true, bytes };
  } catch {
    return failure(SCREENSHOT_INVENTORY_CODES.unreadable, `Screenshot could not be read: ${raw}`);
  }
}

/** Inspect one screenshot: path safety, extension, bytes and header dimensions. */
export function inspectScreenshot(projectRoot: string, raw: string): ScreenshotInspection {
  const absolute = resolveInsideProject(projectRoot, raw);
  if (absolute === null) {
    return failure(
      SCREENSHOT_INVENTORY_CODES.pathUnsafe,
      `Screenshot path escapes the project root or is not a file path: ${raw}`
    );
  }
  const format = SUPPORTED_EXTENSIONS.get(extname(raw).toLowerCase());
  if (format === undefined) {
    return failure(
      SCREENSHOT_INVENTORY_CODES.unsupported,
      `Unsupported screenshot extension for ${raw}; use .png, .jpg, .jpeg or .webp.`
    );
  }
  const read = readBounded(absolute, raw);
  if (!read.ok) return read;
  const dimensions = dimensionsOf(format, read.bytes);
  if (dimensions === null) {
    return failure(
      SCREENSHOT_INVENTORY_CODES.invalid,
      `Could not read ${format.toUpperCase()} dimensions from ${raw}.`
    );
  }
  return {
    ok: true,
    entry: {
      path: normalizePath(relative(resolve(projectRoot), absolute)),
      sha256: createHash('sha256').update(read.bytes).digest('hex'),
      bytes: read.bytes.length,
      width: dimensions.width,
      height: dimensions.height,
      format
    }
  };
}
