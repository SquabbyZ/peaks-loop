/**
 * Parse and validate the staged `manifest.json`, enforcing the major-version
 * hard block before the Zod schema runs.
 *
 * The early major-mismatch guard exists so the CLI can surface
 * `SHARE_BUNDLE_MAJOR_VERSION_MISMATCH` instead of the generic schema-version
 * fatal-error path.
 */

import { ZodError } from 'zod';

import {
  BundleManifestSchema,
  PEAKS_BUNDLE_FORMAT_VERSION_MAJOR,
  type BundleManifest
} from './bundle-types.js';
import {
  BundleMajorVersionMismatchError,
  BundleMalformedError,
  BundleSchemaVersionsMismatchError
} from './bundle-reader-errors.js';

const FORMAT_CONSTANT = 'peaks.bundle/1';

function assertManifestObject(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BundleMalformedError('manifest must be a JSON object');
  }
  return raw as Record<string, unknown>;
}

function assertMajorVersion(candidate: Record<string, unknown>): void {
  if (
    typeof candidate.format_version_major === 'number' &&
    candidate.format_version_major !== PEAKS_BUNDLE_FORMAT_VERSION_MAJOR
  ) {
    throw new BundleMajorVersionMismatchError(candidate.format_version_major);
  }
}

function assertFormatConstant(candidate: Record<string, unknown>): void {
  if (typeof candidate.format_constant !== 'string') {
    throw new BundleMalformedError('manifest is missing format_constant');
  }
  if (candidate.format_constant !== FORMAT_CONSTANT) {
    throw new BundleMalformedError(
      `format_constant must be "${FORMAT_CONSTANT}"; received '${candidate.format_constant}'`
    );
  }
}

function hasSchemaVersionsMapping(candidate: Record<string, unknown>): boolean {
  return (
    'schema_versions' in candidate &&
    typeof candidate.schema_versions === 'object' &&
    candidate.schema_versions !== null &&
    !Array.isArray(candidate.schema_versions)
  );
}

function parseManifestSchema(raw: unknown, candidate: Record<string, unknown>): BundleManifest {
  try {
    return BundleManifestSchema.parse(raw);
  } catch (err: unknown) {
    if (!(err instanceof ZodError)) throw err;
    const schemaIssue = err.issues.find((i) => i.path[0] === 'schema_versions');
    if (schemaIssue) {
      throw new BundleSchemaVersionsMismatchError(
        candidate.schema_versions as Record<string, unknown>
      );
    }
    throw new BundleMalformedError(
      `manifest failed schema validation: ${err.issues
        .map((i) => `${i.path.join('.')}:${i.message}`)
        .join('; ')}`
    );
  }
}

export function parseManifest(raw: unknown): BundleManifest {
  const candidate = assertManifestObject(raw);
  assertMajorVersion(candidate);
  assertFormatConstant(candidate);
  if (!hasSchemaVersionsMapping(candidate)) {
    throw new BundleSchemaVersionsMismatchError(undefined);
  }
  return parseManifestSchema(raw, candidate);
}
