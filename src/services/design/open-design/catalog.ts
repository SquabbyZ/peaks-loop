/**
 * The OpenDesign catalog orchestrator: scan a local `design-systems/` (or
 * `design-templates/`) tree first, and reach the fixed official GitHub directory only
 * when the local tree is absent or empty. Read-only outside the session
 * runtime cache.
 */
import { scanGithub } from './catalog-github.js';
import { scanLocal } from './catalog-local.js';
import {
  catalogFailure,
  type CatalogEntry,
  type CatalogInput,
  type CatalogResult,
  type CatalogSkip
} from './catalog-model.js';
import { defaultOpenDesignFetch } from './remote.js';

export type {
  CatalogEntry,
  CatalogInput,
  CatalogResult,
  CatalogScan,
  CatalogSkip,
  CatalogSource
} from './catalog-model.js';

const LOCAL_EMPTY_ACTIONS = ['Provide a local OpenDesign clone or folder and retry.'];

/** Local first; GitHub only when the local tree is absent or empty. */
export async function catalogOpenDesign(input: CatalogInput): Promise<CatalogResult> {
  const kind = input.kind;
  const source = input.source ?? 'auto';
  const local =
    input.dir === undefined
      ? { entries: [] as CatalogEntry[], skipped: [] as CatalogSkip[] }
      : scanLocal(kind, input.dir);
  if (source !== 'github' && local.entries.length > 0) {
    return { ok: true, kind, source: 'local', entries: local.entries, skipped: local.skipped };
  }
  if (source === 'local') {
    const message =
      input.dir === undefined
        ? 'no local OpenDesign folder was provided'
        : 'the local OpenDesign folder has no usable package';
    return catalogFailure('DESIGN_CATALOG_LOCAL_EMPTY', message, LOCAL_EMPTY_ACTIONS);
  }
  return scanGithub(kind, input, input.fetch ?? defaultOpenDesignFetch);
}
