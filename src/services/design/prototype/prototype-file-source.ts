/**
 * The file half of the prototype source policy: a local `.html`/`.htm` bounded
 * to 5 MiB, or a PNG/JPEG/WebP read through the shared screenshot inventory
 * (2 MiB, header-checked dimensions). Every path stays inside the project.
 */
import { readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';

import { sha256Hex } from '../fidelity-evidence.js';
import { inspectScreenshot, resolveInsideProject } from '../screenshot-inventory.js';
import {
  PROTOTYPE_SOURCE_CODES,
  prototypeFailure,
  type PrototypeSource
} from './prototype-source-model.js';

/* eslint-disable no-magic-numbers -- a standalone prototype document is capped by size. */
const HTML_SIZE_CAP_BYTES = 5 * 1024 * 1024;
/* eslint-enable no-magic-numbers */
const HTML_EXTENSIONS: ReadonlySet<string> = new Set(['.html', '.htm']);
const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set(['.png', '.jpg', '.jpeg', '.webp']);

type FileSizeResult = { ok: true; size: number } | { ok: false; reason: 'unreadable' | 'not-file' };

function fileSize(absolutePath: string): FileSizeResult {
  try {
    const stats = statSync(absolutePath);
    return stats.isFile() ? { ok: true, size: stats.size } : { ok: false, reason: 'not-file' };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}

function readHtml(value: string, absolutePath: string): PrototypeSource {
  const measured = fileSize(absolutePath);
  if (!measured.ok) {
    return prototypeFailure(
      PROTOTYPE_SOURCE_CODES.pathUnsafe,
      measured.reason === 'not-file'
        ? `the prototype is not a file: ${value}`
        : `the prototype file could not be read: ${value}`
    );
  }
  if (measured.size > HTML_SIZE_CAP_BYTES) {
    return prototypeFailure(
      PROTOTYPE_SOURCE_CODES.tooLarge,
      `${value} is ${String(measured.size)} bytes; the HTML cap is ${String(HTML_SIZE_CAP_BYTES)}.`
    );
  }
  try {
    const bytes = readFileSync(absolutePath);
    return {
      ok: true,
      kind: 'html',
      ref: value,
      absolutePath,
      bytes,
      sha256: sha256Hex(bytes)
    };
  } catch {
    return prototypeFailure(
      PROTOTYPE_SOURCE_CODES.pathUnsafe,
      `the prototype file could not be read: ${value}`
    );
  }
}

function mapScreenshotCode(code: string): string {
  if (code.endsWith('PATH_UNSAFE')) return PROTOTYPE_SOURCE_CODES.pathUnsafe;
  if (code.endsWith('UNSUPPORTED')) return PROTOTYPE_SOURCE_CODES.unsupported;
  if (code.endsWith('TOO_LARGE')) return PROTOTYPE_SOURCE_CODES.tooLarge;
  return PROTOTYPE_SOURCE_CODES.invalidImage;
}

function readImage(projectRoot: string, value: string): PrototypeSource {
  const inspected = inspectScreenshot(projectRoot, value);
  if (!inspected.ok) {
    return prototypeFailure(mapScreenshotCode(inspected.failure.code), inspected.failure.message);
  }
  const absolutePath = resolveInsideProject(projectRoot, value);
  if (absolutePath === null) {
    return prototypeFailure(
      PROTOTYPE_SOURCE_CODES.pathUnsafe,
      `the image path escapes the project: ${value}`
    );
  }
  let bytes: Buffer;
  try {
    bytes = readFileSync(absolutePath);
  } catch {
    return prototypeFailure(
      PROTOTYPE_SOURCE_CODES.invalidImage,
      `the prototype image could not be read: ${value}`
    );
  }
  return {
    ok: true,
    kind: 'image',
    ref: value,
    absolutePath,
    bytes,
    sha256: inspected.entry.sha256,
    width: inspected.entry.width,
    height: inspected.entry.height,
    format: inspected.entry.format
  };
}

export function classifyFile(projectRoot: string, value: string): PrototypeSource {
  const absolutePath = resolveInsideProject(projectRoot, value);
  if (absolutePath === null) {
    return prototypeFailure(
      PROTOTYPE_SOURCE_CODES.pathUnsafe,
      `the prototype path escapes the project root: ${value}`
    );
  }
  const extension = extname(value).toLowerCase();
  if (HTML_EXTENSIONS.has(extension)) return readHtml(value, absolutePath);
  if (IMAGE_EXTENSIONS.has(extension)) return readImage(projectRoot, value);
  return prototypeFailure(
    PROTOTYPE_SOURCE_CODES.unsupported,
    `unsupported prototype extension ${extension || '(none)'}; use .html, .htm, .png, .jpg, .jpeg or .webp`
  );
}
