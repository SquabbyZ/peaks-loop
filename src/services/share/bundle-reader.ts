/**
 * Read a `peaks.bundle/1` tar.gz and land the contained release on the local
 * SkillHub. Symmetrical counterpart of `bundle-writer.ts` — same layout, same
 * content-addressed `blobs/` — with three hard guards:
 *
 *   1. `format_version_major !== 1` is a HARD block, thrown before any SQL
 *      side-effect.
 *   2. `format_version_minor` mismatch is a non-fatal warning on the envelope.
 *   3. The imported release ALWAYS lands as `candidate`.
 *
 * The error classes, shared types, coercion helpers, manifest parser and
 * kind-specific importers live in sibling modules; this file keeps the public
 * entry point and the stage orchestration.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { runTar } from '../skillhub/tar-runtime.js';
import type { BundleManifest, PeaksBundleKind } from './bundle-types.js';
import { importBeeBundle } from './bundle-reader-bee-import.js';
import { readDirEntries, readJsonOrThrow, SHA256_RE } from './bundle-reader-coerce.js';
import { BundleMalformedError } from './bundle-reader-errors.js';
import { importLoopBundle } from './bundle-reader-loop-import.js';
import { parseManifest } from './bundle-reader-manifest.js';
import type { KindImporter, ReadBundleArgs, ReadBundleResult } from './bundle-reader-types.js';

export {
  BundleImportToStableForbiddenError,
  BundleMajorVersionMismatchError,
  BundleMalformedError,
  BundleSchemaVersionsMismatchError
} from './bundle-reader-errors.js';
export type { ReadBundleArgs, ReadBundleResult } from './bundle-reader-types.js';

type KindImporterTable = Record<PeaksBundleKind, KindImporter>;

const KIND_IMPORTERS: KindImporterTable = {
  loop: (db, manifest, _blobsDir, asName) => importLoopBundle(db, manifest, asName),
  bee: (db, manifest, blobsDir, asName) => importBeeBundle(db, manifest, blobsDir, asName)
};

export function readBundle(args: ReadBundleArgs): ReadBundleResult {
  const { db, blobsDir, inPath } = args;
  if (!existsSync(inPath)) {
    throw new BundleMalformedError(`bundle file not found at '${inPath}'`);
  }

  const stageDir = inPath + '.extract';
  resetStageDir(stageDir);
  try {
    runTar(['-xzf', inPath, '-C', stageDir]);
    const manifest = loadStageManifest(stageDir);
    materialiseBlobs(stageDir, blobsDir);
    const assetId = KIND_IMPORTERS[manifest.kind](db, manifest, blobsDir, args.asName);
    return buildReadResult(manifest, assetId);
  } finally {
    if (existsSync(stageDir)) rmSync(stageDir, { recursive: true, force: true });
  }
}

/** Clean any prior extract dir, then recreate it. */
function resetStageDir(stageDir: string): void {
  if (existsSync(stageDir)) rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });
}

/**
 * Read and parse the staged manifest.json, raising a BundleMalformedError if the
 * file is missing.
 */
function loadStageManifest(stageDir: string): BundleManifest {
  const manifestPath = join(stageDir, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new BundleMalformedError(
      'bundle is missing manifest.json (writer is required to emit it)'
    );
  }
  return parseManifest(readJsonOrThrow(manifestPath));
}

/**
 * Re-materialise content-addressed blobs regardless of kind — the layout
 * (`blobs/<sha256>`) is identical for both.
 */
function materialiseBlobs(stageDir: string, blobsDir: string): void {
  const blobsStageDir = join(stageDir, 'blobs');
  if (!existsSync(blobsStageDir)) return;
  mkdirSync(blobsDir, { recursive: true });
  for (const fname of readDirEntries(blobsStageDir)) {
    if (!fname.match(SHA256_RE)) continue;
    const destDir = join(blobsDir, fname.slice(0, 2));
    mkdirSync(destDir, { recursive: true });
    const destPath = join(destDir, fname);
    if (existsSync(destPath)) continue;
    writeFileSync(destPath, readFileSync(join(blobsStageDir, fname)));
  }
}

/**
 * Build the read-result envelope, including the minor-version warning if the
 * bundle is not on the default minor.
 */
function buildReadResult(manifest: BundleManifest, assetId: string | number): ReadBundleResult {
  const warnings: string[] =
    manifest.format_version_minor === 0
      ? []
      : [`minor-version=${manifest.format_version_minor}; supported but flagging for awareness`];
  return {
    assetId,
    kind: manifest.kind,
    importedAs: 'candidate',
    warnings,
    evidenceBriefCount: manifest.evidence_briefs.length
  };
}
