/**
 * Shared option handling and envelope printing for the four OpenDesign
 * catalog/fetch leaves: the `--source` value, the session runtime directory,
 * the usage refusal, and the success/failure envelope. The mounts stay thin.
 */
import { resolve } from 'node:path';

import { fail, ok, type ResultEnvelope } from 'peaks-loop-shared/result';

import { activeSessionId } from '../../services/design/acceptance.js';
import type { CatalogResult } from '../../services/design/open-design/catalog.js';
import type { FetchResult } from '../../services/design/open-design/fetch.js';
import { openDesignRuntimeDir } from '../../services/design/open-design/cache.js';
import { isOpenDesignSlug } from '../../services/design/open-design/remote.js';
import { isSinglePathSegment } from '../../services/session/getSessionDir.js';
import { printResult, type ProgramIO } from '../cli-helpers.js';

export const CATALOG_EXIT_CODE = 2;

export type CatalogSourceOption = 'local' | 'github' | 'auto';

export type DesignCatalogCliOptions = {
  project: string;
  dir?: string;
  source?: string;
  sessionId?: string;
  json?: boolean;
};

export type ResolvedCatalog = {
  projectRoot: string;
  sessionId: string | null;
  runtimeDir: string | undefined;
};

export type CatalogRefusal = {
  command: string;
  code: string;
  message: string;
  actions?: string[];
};

export type FetchReady = {
  source: CatalogSourceOption;
  projectRoot: string;
  sessionId: string;
};

export function parseCatalogSource(raw: string | undefined): CatalogSourceOption | null {
  if (raw === undefined) return 'auto';
  return raw === 'local' || raw === 'github' || raw === 'auto' ? raw : null;
}

export function resolveCatalog(options: DesignCatalogCliOptions): ResolvedCatalog {
  const projectRoot = resolve(options.project);
  const candidate = options.sessionId ?? activeSessionId(projectRoot) ?? null;
  const sessionId = candidate !== null && isSinglePathSegment(candidate) ? candidate : null;
  return {
    projectRoot,
    sessionId,
    runtimeDir: sessionId === null ? undefined : openDesignRuntimeDir(projectRoot, sessionId)
  };
}

export function refuseCatalog(
  io: ProgramIO,
  options: DesignCatalogCliOptions,
  refusal: CatalogRefusal
): void {
  printResult(
    io,
    fail(
      refusal.command,
      refusal.code,
      refusal.message,
      { project: options.project },
      refusal.actions
    ),
    options.json === true
  );
  process.exitCode = CATALOG_EXIT_CODE;
}

/** The shared fetch preflight: source, slug and session; null after a refusal. */
export function prepareFetch(
  options: DesignCatalogCliOptions & { slug: string },
  io: ProgramIO,
  command: string
): FetchReady | null {
  const source = parseCatalogSource(options.source);
  if (source === null) {
    refuseCatalog(io, options, {
      command,
      code: 'DESIGN_CATALOG_SOURCE_INVALID',
      message: '--source must be local, github or auto'
    });
    return null;
  }
  if (!isOpenDesignSlug(options.slug)) {
    refuseCatalog(io, options, {
      command,
      code: 'DESIGN_FETCH_SLUG_INVALID',
      message: 'the slug must match /^[a-z0-9-]+$/'
    });
    return null;
  }
  const resolved = resolveCatalog(options);
  if (resolved.sessionId === null) {
    refuseCatalog(io, options, {
      command,
      code: 'DESIGN_FETCH_REQUIRES_SESSION',
      message: 'the fetched package is written under a session; no usable session resolved',
      actions: ['Run this work inside an active peaks session.']
    });
    return null;
  }
  return { source, projectRoot: resolved.projectRoot, sessionId: resolved.sessionId };
}

function printOutcome(
  io: ProgramIO,
  options: DesignCatalogCliOptions,
  envelope: ResultEnvelope<unknown>
): void {
  printResult(io, envelope, options.json === true);
  process.exitCode = envelope.ok ? 0 : CATALOG_EXIT_CODE;
}

export function finishCatalog(
  io: ProgramIO,
  options: DesignCatalogCliOptions,
  command: string,
  result: CatalogResult
): void {
  printOutcome(
    io,
    options,
    result.ok
      ? ok(command, result)
      : fail(command, result.code, result.message, { project: options.project }, result.actions)
  );
}

export function finishFetch(
  io: ProgramIO,
  options: DesignCatalogCliOptions & { slug: string },
  command: string,
  result: FetchResult
): void {
  printOutcome(
    io,
    options,
    result.ok
      ? ok(command, result)
      : fail(command, result.code, result.message, { slug: options.slug }, result.actions)
  );
}
