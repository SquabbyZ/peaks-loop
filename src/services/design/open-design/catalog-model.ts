/**
 * The catalog shapes shared by the local scan, the GitHub scan and the
 * orchestrator. No I/O lives here.
 */
import type { FetchLike, OpenDesignKind, RemoteFailure } from './remote.js';

export type CatalogSource = 'local' | 'github';
export type CatalogEntry = {
  id: string;
  name: string;
  category: string;
  description: string;
  path: string;
  source: CatalogSource;
};
export type CatalogSkip = { id: string; reason: string };
export type CatalogScan = { entries: CatalogEntry[]; skipped: CatalogSkip[] };
export type CatalogResult =
  | {
      ok: true;
      kind: OpenDesignKind;
      source: CatalogSource;
      entries: CatalogEntry[];
      skipped: CatalogSkip[];
    }
  | RemoteFailure;

export type CatalogInput = {
  kind: OpenDesignKind;
  dir?: string | undefined;
  source?: 'local' | 'github' | 'auto' | undefined;
  fetch?: FetchLike | undefined;
  /** The session runtime `design/open-design` directory; enables the cache. */
  runtimeDir?: string | undefined;
};

export function catalogFailure(code: string, message: string, actions: string[]): CatalogResult {
  return { ok: false, code, message, actions };
}
