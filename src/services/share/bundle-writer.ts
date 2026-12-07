/**
 * bundle-writer.ts — writeBundle(loopOrBeeId, outPath) (spec §7A.2).
 *
 * M7 / spec §7A.2 / §10 RL-9.
 *
 * Writes a `peaks.bundle/1` tar.gz that captures:
 *
 *   - One anchor asset: a loop_release (kind='loop') OR a single
 *     bee_release (kind='bee'). A loop bundle additionally carries
 *     related_bee_releases (all loop↔bee relations resolved) and
 *     loop_bee_relations rows.
 *   - All evidence_briefs (crystallization_event rows) that
 *     reference the anchor (created_loop_release_id /
 *     updated_loop_release_id / created_bee_release_id /
 *     updated_bee_release_id).
 *
 * Hard rules enforced at THIS layer:
 *
 *   - The source release MUST have `shareable !== false`. A
 *     `shareable=false` source THROWS
 *     `SHARE_BUNDLE_NOT_SHAREABLE` BEFORE the tarball is written.
 *     The CLI layer is the canonical gate (per spec §7A.2 /
 *     §10 RL-9); the writer enforces the same gate at the
 *     service boundary for defense in depth.
 *   - The bundle NEVER captures private run_state, the personal
 *     `.peaks/memory/personal/` directory, or raw `state.db`
 *     rows. The exclusion is declared in the manifest's
 *     `exclusion_manifest` field; physically, the writer only
 *     pulls rows from the structured tables.
 *   - The bundle is a tarball whose root contains `manifest.json`,
 *     `relations.json`, `evidence_briefs/*.json`, and
 *     `blobs/<sha256>` content-addressed blobs (mirroring the
 *     SkillHub release pattern).
 *
 * The row readers live in `bundle-writer-readers.ts`, the errors in
 * `bundle-writer-errors.ts`, and the tarball stage in
 * `bundle-writer-stage.ts`.
 */

import type { SqliteDatabase } from '../sqlite/sqlite-driver.js';
import { type PeaksBundleKind } from './bundle-types.js';
import { BundleAssetNotFoundError, BundleNotShareableError } from './bundle-writer-errors.js';
import {
  readBeeReleaseBundle,
  readEvidenceBriefsForAsset,
  readLoopBeeRelationsForBee,
  readLoopBeeRelationsForLoop,
  readLoopReleaseRow
} from './bundle-writer-readers.js';
import {
  buildBeeManifest,
  buildLoopManifest,
  type BeeBundleRecord
} from './bundle-writer-manifest.js';
import { runStageTarball } from './bundle-writer-stage.js';

export { BundleAssetNotFoundError, BundleNotShareableError } from './bundle-writer-errors.js';

/* ---------------------------------------------------------------------- */
/* Inputs                                                                   */
/* ---------------------------------------------------------------------- */

/**
 * Inputs to `writeBundle`. `kind` decides which asset table the
 * `id` resolves against; the writer throws on unknown assets and
 * on `shareable=false` sources.
 */
export type WriteBundleArgs = {
  db: SqliteDatabase;
  /** Blobs root for content-addressed file lookup. */
  blobsDir: string;
  /** Bundle kind — `loop` or `bee`. */
  kind: PeaksBundleKind;
  /** The asset id — loop id (kebab-case) for `kind:'loop'`, integer bee_release.id for `kind:'bee'`. */
  id: string | number;
  /** Output `.tar.gz` path. */
  outPath: string;
};

/* ---------------------------------------------------------------------- */
/* Main entrypoint                                                           */
/* ---------------------------------------------------------------------- */

/**
 * Write a `peaks.bundle/1` tar.gz to `outPath`. The bundle
 * captures ONE anchor asset (`loop` or `bee`) plus its relations,
 * supporting bees (loop kind only), and evidence briefs.
 *
 * Hard blocks raised at THIS layer:
 *
 *   - `BundleNotShareableError`: the source has `shareable === false`.
 *   - `BundleAssetNotFoundError`: the source id was not present in the table.
 *
 * On success the call returns the resolved asset id and kind; the
 * CLI layer uses this to render a one-line status.
 */
export function writeBundle(args: WriteBundleArgs): {
  outPath: string;
  kind: PeaksBundleKind;
  assetId: string | number;
} {
  const { db, blobsDir, outPath } = args;

  if (args.kind === 'loop') {
    return writeLoopBundle({
      db,
      blobsDir,
      loopId: String(args.id),
      outPath
    });
  }
  return writeBeeBundle({
    db,
    blobsDir,
    beeReleaseId: typeof args.id === 'number' ? args.id : Number(args.id),
    outPath
  });
}

/* ---------------------------------------------------------------------- */
/* Loop bundle writer                                                        */
/* ---------------------------------------------------------------------- */

/** Enforce the spec §7A.2 hard block on the loop row before any rows are read. */
function assertLoopIsShareable(db: SqliteDatabase, loopId: string): void {
  const loopRow = db.prepare('SELECT * FROM loop_release WHERE id = ?').get(loopId) as
    { shareable: 0 | 1 } | undefined;
  if (!loopRow) throw new BundleAssetNotFoundError('loop', loopId);
  // spec §7A.2 hard block: shareable=false blocks the export at the
  // CLI layer. We re-enforce at the writer for defense in depth.
  if (loopRow.shareable === 0) {
    throw new BundleNotShareableError(
      `loop_release '${loopId}' has shareable=false; bundles cannot be exported for non-shareable assets (spec §7A.2)`
    );
  }
}

/** Resolve the related bees and every content-addressed sha256 they reference. */
function collectRelatedBees(
  db: SqliteDatabase,
  relations: Array<Record<string, unknown>>
): { relatedBees: BeeBundleRecord[]; blobHashes: Set<string> } {
  const relatedBees: BeeBundleRecord[] = [];
  const blobHashes = new Set<string>();
  for (const rel of relations) {
    const beeId = Number(rel.bee_release_id);
    const bee = readBeeReleaseBundle(db, beeId);
    if (!bee) continue;
    relatedBees.push(bee as BeeBundleRecord);
    // Pull every content-addressed sha256 across all bee_files rows.
    for (const f of bee.files as Array<{ sha256?: string }>) {
      const sha = String(f.sha256 ?? '');
      if (sha) blobHashes.add(sha);
    }
  }
  return { relatedBees, blobHashes };
}

function writeLoopBundle(args: {
  db: SqliteDatabase;
  blobsDir: string;
  loopId: string;
  outPath: string;
}): { outPath: string; kind: 'loop'; assetId: string } {
  assertLoopIsShareable(args.db, args.loopId);

  const loop = readLoopReleaseRow(args.db, args.loopId);
  if (!loop) throw new BundleAssetNotFoundError('loop', args.loopId);

  const relations = readLoopBeeRelationsForLoop(args.db, args.loopId);
  const { relatedBees, blobHashes } = collectRelatedBees(args.db, relations);
  const evidenceBriefs = readEvidenceBriefsForAsset(args.db, { loopId: args.loopId });
  const manifest = buildLoopManifest({ loop, relatedBees, relations, evidenceBriefs });

  runStageTarball({
    outPath: args.outPath,
    blobsDir: args.blobsDir,
    blobHashes,
    manifest
  });

  return { outPath: args.outPath, kind: 'loop', assetId: args.loopId };
}

/* ---------------------------------------------------------------------- */
/* Bee bundle writer                                                         */
/* ---------------------------------------------------------------------- */

/** Enforce the spec §7A.2 hard block on the bee row before any rows are read. */
function assertBeeIsShareable(db: SqliteDatabase, beeReleaseId: number): void {
  const releaseRow = db.prepare('SELECT * FROM bee_release WHERE id = ?').get(beeReleaseId) as
    { shareable: 0 | 1 } | undefined;
  if (!releaseRow) throw new BundleAssetNotFoundError('bee', beeReleaseId);
  // spec §7A.2 hard block: same as loop kind.
  if (releaseRow.shareable === 0) {
    throw new BundleNotShareableError(
      `bee_release id='${beeReleaseId}' has shareable=false; bundles cannot be exported for non-shareable assets (spec §7A.2)`
    );
  }
}

function collectBeeBlobHashes(bee: Record<string, unknown>): Set<string> {
  const blobHashes = new Set<string>();
  for (const f of (bee as { files: Array<Record<string, unknown>> }).files) {
    const sha = String((f as { sha256?: string }).sha256 ?? '');
    if (sha) blobHashes.add(sha);
  }
  return blobHashes;
}

function writeBeeBundle(args: {
  db: SqliteDatabase;
  blobsDir: string;
  beeReleaseId: number;
  outPath: string;
}): { outPath: string; kind: 'bee'; assetId: number } {
  assertBeeIsShareable(args.db, args.beeReleaseId);

  const bee = readBeeReleaseBundle(args.db, args.beeReleaseId);
  if (!bee) throw new BundleAssetNotFoundError('bee', args.beeReleaseId);

  const relations = readLoopBeeRelationsForBee(args.db, args.beeReleaseId);
  const evidenceBriefs = readEvidenceBriefsForAsset(args.db, {
    beeReleaseId: args.beeReleaseId
  });
  const blobHashes = collectBeeBlobHashes(bee);
  const manifest = buildBeeManifest({ bee, relations, evidenceBriefs });

  runStageTarball({
    outPath: args.outPath,
    blobsDir: args.blobsDir,
    blobHashes,
    manifest
  });

  return { outPath: args.outPath, kind: 'bee', assetId: args.beeReleaseId };
}
