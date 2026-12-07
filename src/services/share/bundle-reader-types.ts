/** Shared shapes for the bundle reader and its kind-specific importers. */

import type { SqliteDatabase } from '../sqlite/sqlite-driver.js';
import type { BundleManifest, PeaksBundleKind } from './bundle-types.js';

export type ReadBundleArgs = {
  db: SqliteDatabase;
  /** Blobs root for content-addressed file write-back. */
  blobsDir: string;
  /** Input `.tar.gz` bundle path. */
  inPath: string;
  /**
   * Optional rename for the anchor asset on import. For `loop` bundles this is
   * the loop id to overwrite the source id; for `bee` bundles this is the
   * `--as` bee name.
   */
  asName?: string;
};

/** Successful read result. The reader lands the bundle as a `candidate`. */
export type ReadBundleResult = {
  /** Anchor asset id actually written. */
  assetId: string | number;
  kind: PeaksBundleKind;
  /** Always `candidate` — the reader does not honor any other status. */
  importedAs: 'candidate';
  /** Non-fatal warnings (e.g. minor-version mismatch). */
  warnings: string[];
  /** Count of crystallization_event rows imported. */
  evidenceBriefCount: number;
};

export type KindImporter = (
  db: SqliteDatabase,
  manifest: BundleManifest,
  blobsDir: string,
  asName: string | undefined
) => string | number;

/** One `related_bee_releases` entry as the bundle carries it. */
export type BeeBundleEntry = {
  bee_release: Record<string, unknown>;
  manifest: Record<string, unknown> | undefined;
  segments: Array<Record<string, unknown>>;
  files: Array<Record<string, unknown>>;
  changes: Array<Record<string, unknown>>;
};
