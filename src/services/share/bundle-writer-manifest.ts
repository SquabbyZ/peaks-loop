/**
 * Manifest assembly for `peaks.bundle/1` writers.
 *
 * Both kinds share the same format/schema-version block and the same
 * `exclusion_manifest`; only the anchor and related-bee fields differ.
 */
import {
  PEAKS_BUNDLE_DEFAULT_MINOR_VERSION,
  PEAKS_BUNDLE_FORMAT_CONSTANT,
  PEAKS_BUNDLE_FORMAT_VERSION_MAJOR,
  PEAKS_BUNDLE_SCHEMA_VERSIONS,
  type BundleManifest
} from './bundle-types.js';

/** A bee_release row plus its inline manifest/segment/file/change rows. */
export type BeeBundleRecord = {
  bee_release: Record<string, unknown>;
  manifest: Record<string, unknown> | undefined;
  segments: Array<Record<string, unknown>>;
  files: Array<Record<string, unknown>>;
  changes: Array<Record<string, unknown>>;
};

function formatBlock(): Pick<
  BundleManifest,
  'format_constant' | 'format_version_major' | 'format_version_minor' | 'schema_versions'
> {
  return {
    format_constant: PEAKS_BUNDLE_FORMAT_CONSTANT,
    format_version_major: PEAKS_BUNDLE_FORMAT_VERSION_MAJOR,
    format_version_minor: PEAKS_BUNDLE_DEFAULT_MINOR_VERSION,
    schema_versions: {
      loop: PEAKS_BUNDLE_SCHEMA_VERSIONS.loop,
      bee: PEAKS_BUNDLE_SCHEMA_VERSIONS.bee,
      loop_bee_relation: PEAKS_BUNDLE_SCHEMA_VERSIONS.loop_bee_relation,
      crystallization: PEAKS_BUNDLE_SCHEMA_VERSIONS.crystallization
    }
  };
}

const EXCLUSION_MANIFEST: BundleManifest['exclusion_manifest'] = {
  private_run_state: 'excluded',
  personal_memory: 'excluded',
  state_db_rows: 'excluded'
};

export function buildLoopManifest(args: {
  loop: Record<string, unknown>;
  relatedBees: BeeBundleRecord[];
  relations: Array<Record<string, unknown>>;
  evidenceBriefs: Array<Record<string, unknown>>;
}): BundleManifest {
  return {
    ...formatBlock(),
    kind: 'loop',
    loop_release: args.loop,
    bee_release: undefined,
    related_bee_releases: args.relatedBees,
    loop_bee_relations: args.relations,
    evidence_briefs: args.evidenceBriefs,
    exclusion_manifest: EXCLUSION_MANIFEST
  };
}

export function buildBeeManifest(args: {
  bee: Record<string, unknown>;
  relations: Array<Record<string, unknown>>;
  evidenceBriefs: Array<Record<string, unknown>>;
}): BundleManifest {
  return {
    ...formatBlock(),
    kind: 'bee',
    loop_release: undefined,
    bee_release: args.bee,
    related_bee_releases: [],
    loop_bee_relations: args.relations,
    evidence_briefs: args.evidenceBriefs,
    exclusion_manifest: EXCLUSION_MANIFEST
  };
}
