/**
 * Resolve and validate one `design prototype capture` invocation before any
 * browser opens: classify the source, resolve the snapshot directory, parse the
 * viewport list, shape-check the storage state and trust the implementation URL.
 */
import { readFileSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';

import { viewportList } from '../../../cli/commands/design-layout-shared.js';
import { activeSessionId } from '../acceptance.js';
import { checkedUrl } from '../fidelity-input.js';
import type { Viewport } from '../layout/layout-geometry.js';
import { resolveInsideProject } from '../screenshot-inventory.js';
import {
  DEFAULT_VIEWPORTS,
  RUN_CODES,
  runFailure,
  type DesignPrototypeCaptureOptions,
  type Prepared,
  type PrototypeRunDeps,
  type RunFailure
} from './prototype-run-model.js';
import { PROTOTYPE_SOURCE_CODES, type PrototypeSourceOk } from './prototype-source.js';
import { prepareSnapshotDir, type SnapshotPaths } from './prototype-snapshot.js';

/* eslint-disable no-magic-numbers -- a session secret is capped by size, not by arithmetic. */
const STORAGE_STATE_CAP_BYTES = 2 * 1024 * 1024;
/* eslint-enable no-magic-numbers */

export type PrepareResult = { ok: true; prepared: Prepared } | RunFailure;

type StorageStateResult = { ok: true; path: string | undefined } | RunFailure;

type FileSizeResult = { ok: true; size: number } | { ok: false; reason: 'unreadable' | 'not-file' };

function fileSize(absolutePath: string): FileSizeResult {
  try {
    const stats = statSync(absolutePath);
    return stats.isFile() ? { ok: true, size: stats.size } : { ok: false, reason: 'not-file' };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Read and shape-check the storage state; its contents never leave this frame. */
function resolveStorageState(projectRoot: string, raw: string | undefined): StorageStateResult {
  if (raw === undefined) return { ok: true, path: undefined };
  const absolute = resolveInsideProject(projectRoot, raw);
  if (absolute === null) {
    return runFailure(
      PROTOTYPE_SOURCE_CODES.pathUnsafe,
      '--storage-state must name a file inside the project'
    );
  }
  const measured = fileSize(absolute);
  if (!measured.ok || measured.size > STORAGE_STATE_CAP_BYTES) {
    return runFailure(
      RUN_CODES.storageStateInvalid,
      'the storage state must be a readable file under the 2 MiB cap'
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(absolute, 'utf8'));
  } catch {
    return runFailure(RUN_CODES.storageStateInvalid, 'the storage state is not valid JSON');
  }
  const shaped =
    isRecord(parsed) && (Array.isArray(parsed['cookies']) || Array.isArray(parsed['origins']));
  return shaped
    ? { ok: true, path: absolute }
    : runFailure(
        RUN_CODES.storageStateInvalid,
        'the storage state must carry a cookies or origins array'
      );
}

type ViewportsResult = { ok: true; viewports: Viewport[] } | RunFailure;

function viewportsFor(source: PrototypeSourceOk, raw: string | undefined): ViewportsResult {
  if (source.kind === 'image') {
    return { ok: true, viewports: [{ width: source.width, height: source.height }] };
  }
  const viewports = viewportList(raw ?? DEFAULT_VIEWPORTS);
  return viewports === null
    ? runFailure(PROTOTYPE_SOURCE_CODES.usage, '--viewport must be a comma-separated WxH list')
    : { ok: true, viewports };
}

type ImplementationResult = { ok: true; url: string | null } | RunFailure;

function resolveImplementation(raw: string | undefined, projectRoot: string): ImplementationResult {
  if (raw === undefined || raw.trim() === '') return { ok: true, url: null };
  const checked = checkedUrl(raw, projectRoot, null);
  return checked.ok
    ? { ok: true, url: checked.url }
    : runFailure(PROTOTYPE_SOURCE_CODES.urlUnsafe, checked.reason);
}

function slugSourceFor(source: PrototypeSourceOk, slug: string | undefined): string {
  if (slug !== undefined && slug.trim() !== '') return slug;
  if (source.kind === 'url') return `${source.host}${new URL(source.url).pathname}`;
  return basename(source.ref, extname(source.ref));
}

type PathsResult = { ok: true; paths: SnapshotPaths } | RunFailure;

function resolvePaths(
  options: DesignPrototypeCaptureOptions,
  projectRoot: string,
  sessionId: string | null,
  source: PrototypeSourceOk
): PathsResult {
  if (sessionId === null && options.out === undefined) {
    return runFailure(
      RUN_CODES.requiresSession,
      'the snapshot needs a session; run inside an active session or pass --out'
    );
  }
  const paths = prepareSnapshotDir({
    projectRoot,
    sessionId: sessionId ?? '',
    slugSource: slugSourceFor(source, options.slug),
    ...(options.out === undefined ? {} : { out: options.out })
  });
  return paths === null
    ? runFailure(
        PROTOTYPE_SOURCE_CODES.pathUnsafe,
        'the snapshot directory could not be resolved inside the project'
      )
    : { ok: true, paths };
}

/** Classify and validate one invocation before any browser opens. */
export function prepare(
  options: DesignPrototypeCaptureOptions,
  deps: PrototypeRunDeps
): PrepareResult {
  const projectRoot = resolve(options.project);
  const allowPrivateHosts = options.allowPrivateHost ?? [];
  const source = deps.classify({ projectRoot, value: options.prototype, allowPrivateHosts });
  if (!source.ok) return runFailure(source.code, source.message, source.actions);
  const paths = resolvePaths(options, projectRoot, activeSessionId(projectRoot), source);
  if (!paths.ok) return paths;
  const viewports = viewportsFor(source, options.viewport);
  if (!viewports.ok) return viewports;
  const storage = resolveStorageState(projectRoot, options.storageState);
  if (!storage.ok) return storage;
  const implementation = resolveImplementation(options.implementation, projectRoot);
  if (!implementation.ok) return implementation;
  return {
    ok: true,
    prepared: {
      projectRoot,
      source,
      viewports: viewports.viewports,
      paths: paths.paths,
      allowPrivateHosts,
      storageStatePath: storage.path,
      implementation: implementation.url
    }
  };
}
