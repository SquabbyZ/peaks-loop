/**
 * Typed errors raised by the bundle reader. Each carries a stable `code` so the
 * CLI can map a failure to one envelope without matching on messages.
 */

import {
  PEAKS_BUNDLE_FORMAT_VERSION_MAJOR,
  PEAKS_BUNDLE_SCHEMA_VERSIONS,
  SHARE_BUNDLE_ERROR_CODES
} from './bundle-types.js';

/**
 * Thrown when `format_version_major !== 1`. This is the explicit HARD block: a
 * major-version bump is reserved for a breaking schema change, so the reader
 * refuses before any SQL side-effect.
 */
export class BundleMajorVersionMismatchError extends Error {
  readonly code: typeof SHARE_BUNDLE_ERROR_CODES.MAJOR_VERSION_MISMATCH;
  readonly receivedMajor: number;
  constructor(receivedMajor: number) {
    super(
      `bundle declares format_version_major=${receivedMajor}; the only supported major is ${PEAKS_BUNDLE_FORMAT_VERSION_MAJOR} (spec §7A.2)`
    );
    this.name = 'BundleMajorVersionMismatchError';
    this.code = SHARE_BUNDLE_ERROR_CODES.MAJOR_VERSION_MISMATCH;
    this.receivedMajor = receivedMajor;
  }
}

/**
 * Thrown when the schema-versions mapping is missing or carries non-canonical
 * literals.
 */
export class BundleSchemaVersionsMismatchError extends Error {
  readonly code: typeof SHARE_BUNDLE_ERROR_CODES.SCHEMA_VERSIONS_MISMATCH;
  readonly received: Record<string, unknown> | undefined;
  constructor(received: Record<string, unknown> | undefined) {
    super(
      `bundle schema_versions mapping is missing or carries non-canonical literals (spec §7A.2). expected=${JSON.stringify(
        PEAKS_BUNDLE_SCHEMA_VERSIONS
      )} received=${JSON.stringify(received)}`
    );
    this.name = 'BundleSchemaVersionsMismatchError';
    this.code = SHARE_BUNDLE_ERROR_CODES.SCHEMA_VERSIONS_MISMATCH;
    this.received = received;
  }
}

/**
 * Thrown when the caller asks to land as anything other than `candidate` (the
 * only allowed target status).
 */
export class BundleImportToStableForbiddenError extends Error {
  readonly code: typeof SHARE_BUNDLE_ERROR_CODES.IMPORT_TO_STABLE_FORBIDDEN;
  constructor(receivedStatus: string) {
    super(
      `bundles cannot land as '${receivedStatus}'; the only allowed target is 'candidate' (spec §7A.2). promotion to stable requires an evolution_evaluation row with an independent_scorer_verdict`
    );
    this.name = 'BundleImportToStableForbiddenError';
    this.code = SHARE_BUNDLE_ERROR_CODES.IMPORT_TO_STABLE_FORBIDDEN;
  }
}

/**
 * Thrown when the bundle tarball is malformed (no manifest.json, bad JSON, etc.).
 * Distinct from a ZodError so the CLI can map to a single BUNDLE_MALFORMED code.
 */
export class BundleMalformedError extends Error {
  readonly code: typeof SHARE_BUNDLE_ERROR_CODES.BUNDLE_MALFORMED;
  constructor(message: string) {
    super(`bundle is malformed: ${message}`);
    this.name = 'BundleMalformedError';
    this.code = SHARE_BUNDLE_ERROR_CODES.BUNDLE_MALFORMED;
  }
}
