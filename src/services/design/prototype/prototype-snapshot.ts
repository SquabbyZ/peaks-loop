/**
 * Where a prototype snapshot lives and what `meta.json` records.
 *
 * The default directory is runtime-only: `.peaks/_runtime/<sessionId>/design/
 * prototypes/<slug>/`. A slug is lower-case `[a-z0-9-]`, capped so one long page
 * title cannot build a deep path, and a collision gains `-2`, `-3`, … so an
 * earlier snapshot is never overwritten. `--out` must stay inside the project.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { isInsidePath } from '../../../shared/path-utils.js';
import { getSessionDir, isSinglePathSegment } from '../../session/getSessionDir.js';
import { resolveInsideProject } from '../screenshot-inventory.js';

export type SnapshotPaths = {
  dir: string;
  indexPath: string;
  metaPath: string;
  screenshotsDir: string;
  implementationDir: string;
  diffDir: string;
};

export type SnapshotMeta = {
  schemaVersion: 1;
  source: { kind: 'html' | 'image' | 'url'; ref: string; sha256: string };
  finalUrl: string | null;
  title: string | null;
  capturedAt: string;
  viewports: {
    width: number;
    height: number;
    file: string;
    implementationFile: string | null;
  }[];
  implementation: { url: string; auth: 'none' | 'storage-state' } | null;
  allowPrivateHosts: string[];
};

/* eslint-disable no-magic-numbers -- the slug cap is a display width, not arithmetic. */
const SLUG_MAX_LENGTH = 40;
/* eslint-enable no-magic-numbers */

const DEFAULT_SLUG = 'prototype';

/** Lower-case `[a-z0-9-]`, trimmed, capped; `fallback` when nothing survives. */
export function slugify(value: string, fallback: string): string {
  const base = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const capped = base.slice(0, SLUG_MAX_LENGTH).replace(/-+$/g, '');
  return capped === '' ? fallback : capped;
}

export function defaultSnapshotDir(projectRoot: string, sessionId: string, slug: string): string {
  return join(getSessionDir(projectRoot, sessionId), 'design', 'prototypes', slug);
}

/** The base directory, or its `-2`, `-3`, … sibling when it already exists. */
function availableDir(base: string): string {
  if (!existsSync(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!existsSync(candidate)) return candidate;
  }
}

function snapshotPaths(dir: string): SnapshotPaths {
  return {
    dir,
    indexPath: join(dir, 'index.html'),
    metaPath: join(dir, 'meta.json'),
    screenshotsDir: join(dir, 'screenshots'),
    implementationDir: join(dir, 'implementation'),
    diffDir: join(dir, 'diff')
  };
}

/**
 * Prepare the snapshot directories. `null` when the session id is not one path
 * segment (and no `--out` was given) or the output path escapes the project.
 */
export function prepareSnapshotDir(input: {
  projectRoot: string;
  sessionId: string;
  slugSource: string;
  out?: string;
}): SnapshotPaths | null {
  const projectRoot = resolve(input.projectRoot);
  const base =
    input.out === undefined
      ? defaultBase(projectRoot, input.sessionId, input.slugSource)
      : outBase(projectRoot, input.out);
  if (base === null) return null;
  const dir = availableDir(base);
  if (!isInsidePath(dir, projectRoot)) return null;
  const paths = snapshotPaths(dir);
  mkdirSync(paths.screenshotsDir, { recursive: true });
  mkdirSync(paths.implementationDir, { recursive: true });
  mkdirSync(paths.diffDir, { recursive: true });
  return paths;
}

function defaultBase(projectRoot: string, sessionId: string, slugSource: string): string | null {
  if (!isSinglePathSegment(sessionId)) return null;
  return defaultSnapshotDir(projectRoot, sessionId, slugify(slugSource, DEFAULT_SLUG));
}

function outBase(projectRoot: string, out: string): string | null {
  const resolved = resolveInsideProject(projectRoot, out);
  return resolved === null || !isInsidePath(resolved, projectRoot) ? null : resolved;
}

export function writeSnapshotMeta(paths: SnapshotPaths, meta: SnapshotMeta): void {
  writeFileSync(paths.metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
}
