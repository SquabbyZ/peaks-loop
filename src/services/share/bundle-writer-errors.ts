/**
 * bundle-writer hard-block errors.
 *
 * Both are raised at the writer layer BEFORE any tarball work: a source with
 * `shareable === false`, or an asset id that is not in the table.
 */
import { SHARE_BUNDLE_ERROR_CODES, type PeaksBundleKind } from './bundle-types.js';

/**
 * Thrown when the source release has `shareable === false`. The
 * writer throws BEFORE any tarball work; the CLI layer surfaces
 * `code = SHARE_BUNDLE_NOT_SHAREABLE`.
 */
export class BundleNotShareableError extends Error {
  readonly code: typeof SHARE_BUNDLE_ERROR_CODES.NOT_SHAREABLE;
  constructor(message: string) {
    super(message);
    this.name = 'BundleNotShareableError';
    this.code = SHARE_BUNDLE_ERROR_CODES.NOT_SHAREABLE;
  }
}

/**
 * Thrown when the writer cannot locate the source asset (loop id
 * not present in `loop_release`, or bee_release.id not present).
 * Includes both `LOOP_NOT_FOUND` and `BEE_NOT_FOUND` flavors —
 * both fall under `BUNDLE_ASSET_NOT_FOUND` for the CLI envelope.
 */
export class BundleAssetNotFoundError extends Error {
  readonly code: 'BUNDLE_ASSET_NOT_FOUND';
  readonly assetKind: PeaksBundleKind;
  readonly assetId: string | number;
  constructor(assetKind: PeaksBundleKind, assetId: string | number) {
    super(`${assetKind} asset not found for id='${String(assetId)}'`);
    this.name = 'BundleAssetNotFoundError';
    this.code = 'BUNDLE_ASSET_NOT_FOUND';
    this.assetKind = assetKind;
    this.assetId = assetId;
  }
}
