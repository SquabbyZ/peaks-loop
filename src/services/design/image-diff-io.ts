/**
 * The file half of the pixel diff: resolve a PNG inside the project, name a
 * non-PNG format, decode it, and resize/encode it when a fit mode asks for one.
 *
 * Every refusal is one of the named `DESIGN_DIFF_*` codes — a raw filesystem or
 * decoder error never escapes. The resize is pure (no sharp/jimp): a source
 * pixel is repeated for each destination pixel that maps onto it.
 */
import { readFileSync } from 'node:fs';

import { PNG } from 'pngjs';

import { IMAGE_DIFF_CODES, imageDiffFailure, type ImageDiffFailure } from './image-diff-model.js';
import { resolveInsideProject } from './screenshot-inventory.js';

/* eslint-disable no-magic-numbers -- RGBA channel widths and file signatures are format facts. */
const PIXEL_BYTES = 4;
const GIF_OFFSET_END = 4;
const WEBP_CHUNK_START = 8;
const WEBP_CHUNK_END = 12;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff] as const;
const GIF_SIGNATURE = 'GIF8';
const RIFF_SIGNATURE = 'RIFF';
const WEBP_SIGNATURE = 'WEBP';
/* eslint-enable no-magic-numbers */

export type DecodedImage = {
  path: string;
  width: number;
  height: number;
  data: Buffer;
  bytes: Buffer;
};

export type DecodedRead = { ok: true; image: DecodedImage } | ImageDiffFailure;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function detectFormat(bytes: Buffer): string | null {
  if (
    bytes.length >= PNG_SIGNATURE.length &&
    bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    return 'png';
  }
  if (JPEG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return 'jpeg';
  if (
    bytes.length >= GIF_SIGNATURE.length &&
    bytes.toString('ascii', 0, GIF_OFFSET_END) === GIF_SIGNATURE
  ) {
    return 'gif';
  }
  if (
    bytes.length >= RIFF_SIGNATURE.length + WEBP_SIGNATURE.length &&
    bytes.toString('ascii', 0, GIF_OFFSET_END) === RIFF_SIGNATURE &&
    bytes.toString('ascii', WEBP_CHUNK_START, WEBP_CHUNK_END) === WEBP_SIGNATURE
  ) {
    return 'webp';
  }
  return null;
}

const FORMAT_NAMES: Record<string, string> = {
  jpeg: 'JPEG',
  gif: 'GIF',
  webp: 'WebP'
};

function notPngMessage(label: string, format: string | null): string {
  if (format === null) {
    return `The ${label} image is not a PNG (unrecognised format); this diff compares PNG files.`;
  }
  return `The ${label} image is ${FORMAT_NAMES[format] ?? format.toUpperCase()}, not a PNG; this diff compares PNG files.`;
}

function decode(bytes: Buffer, path: string, label: string): DecodedRead {
  try {
    const png = PNG.sync.read(bytes);
    return {
      ok: true,
      image: { path, width: png.width, height: png.height, data: png.data, bytes }
    };
  } catch (error) {
    return imageDiffFailure(
      IMAGE_DIFF_CODES.decode,
      `The ${label} PNG could not be decoded (${errorText(error)}).`
    );
  }
}

/** Decode one PNG file resolved inside the project; every failure is a value. */
export function readPng(projectRoot: string, raw: string, label: string): DecodedRead {
  const absolute = resolveInsideProject(projectRoot, raw);
  if (absolute === null) {
    return imageDiffFailure(
      IMAGE_DIFF_CODES.unreadable,
      `The ${label} image path escapes the project root or is not a file path: ${raw}`
    );
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(absolute);
  } catch {
    return imageDiffFailure(
      IMAGE_DIFF_CODES.unreadable,
      `The ${label} image could not be read: ${raw}`
    );
  }
  const format = detectFormat(bytes);
  if (format !== 'png') {
    return imageDiffFailure(IMAGE_DIFF_CODES.format, notPngMessage(label, format));
  }
  return decode(bytes, raw, label);
}

/** The exact dimensions of a design PNG, for sizing a render before a diff. */
export function inspectPngImage(
  projectRoot: string,
  raw: string
): { ok: true; width: number; height: number } | ImageDiffFailure {
  const read = readPng(projectRoot, raw, 'design');
  if (!read.ok) return read;
  return { ok: true, width: read.image.width, height: read.image.height };
}

function encode(data: Buffer, width: number, height: number): Buffer {
  const png = new PNG({ width, height });
  png.data = data;
  return PNG.sync.write(png);
}

export type Encoded = { ok: true; bytes: Buffer } | ImageDiffFailure;

/** Encode RGBA bytes as a PNG; an encoder throw stays a named refusal. */
export function safeEncode(data: Buffer, width: number, height: number): Encoded {
  try {
    return { ok: true, bytes: encode(data, width, height) };
  } catch (error) {
    return imageDiffFailure(
      IMAGE_DIFF_CODES.decode,
      `The comparison image could not be encoded as a PNG (${errorText(error)}).`
    );
  }
}

export type Resized = { ok: true; image: DecodedImage } | ImageDiffFailure;

/** Nearest-neighbour resize: the pure, dependency-free fallback. */
export function resizeNearest(image: DecodedImage, width: number, height: number): Resized {
  try {
    return doResize(image, width, height);
  } catch (error) {
    return imageDiffFailure(
      IMAGE_DIFF_CODES.decode,
      `The image could not be resized to ${width}x${height} (${errorText(error)}).`
    );
  }
}

function doResize(image: DecodedImage, width: number, height: number): Resized {
  const data = Buffer.alloc(width * height * PIXEL_BYTES);
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(image.height - 1, Math.floor((y * image.height) / height));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(image.width - 1, Math.floor((x * image.width) / width));
      const from = (sourceY * image.width + sourceX) * PIXEL_BYTES;
      const to = (y * width + x) * PIXEL_BYTES;
      image.data.copy(data, to, from, from + PIXEL_BYTES);
    }
  }
  const encoded = safeEncode(data, width, height);
  if (!encoded.ok) return encoded;
  return { ok: true, image: { ...image, width, height, data, bytes: encoded.bytes } };
}
