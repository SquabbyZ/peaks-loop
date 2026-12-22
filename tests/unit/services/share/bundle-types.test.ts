// tests/unit/services/share/bundle-types.test.ts
//
// peaks.bundle/1 manifest contract: strict parsing, defaults, the kind/anchor
// consistency rules, and the structured error-code mapping of the safe-parse
// twin. `render` is omitted — results are structured manifest/result objects
// with no formatted output surface. `a11y` covers the human-readable issue
// messages and error codes.

import { describe, expect, it } from 'vitest';
import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  BundleManifestSchema,
  PEAKS_BUNDLE_FORMAT_CONSTANT,
  SHARE_BUNDLE_ERROR_CODES,
  parseBundleManifest,
  safeParseBundleManifest
} from '../../../../src/services/share/bundle-types.js';

declareDimensions(
  'tests/unit/services/share/bundle-types.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'results are structured manifest/parse envelopes with no formatted output surface'
    }
  ]
);

const SCHEMA_VERSIONS = {
  loop: 'peaks.loop/1',
  bee: 'peaks.bee/1',
  loop_bee_relation: 'peaks.loop-bee-relation/1',
  crystallization: 'peaks.crystallization/1'
};

const EXCLUSION_MANIFEST = {
  private_run_state: 'excluded',
  personal_memory: 'excluded',
  state_db_rows: 'excluded'
};

function validLoop(): Record<string, unknown> {
  return {
    format_constant: PEAKS_BUNDLE_FORMAT_CONSTANT,
    format_version_major: 1,
    schema_versions: { ...SCHEMA_VERSIONS },
    kind: 'loop',
    loop_release: { loop_name: 'demo-loop' },
    exclusion_manifest: { ...EXCLUSION_MANIFEST }
  };
}

function validBee(): Record<string, unknown> {
  return {
    format_constant: PEAKS_BUNDLE_FORMAT_CONSTANT,
    format_version_major: 1,
    schema_versions: { ...SCHEMA_VERSIONS },
    kind: 'bee',
    bee_release: { bee_name: 'demo-bee' },
    exclusion_manifest: { ...EXCLUSION_MANIFEST }
  };
}

describe('behavior — parseBundleManifest accepts valid manifests and applies defaults', () => {
  it('when a minimal loop manifest is parsed, should default minor and list fields', () => {
    // given: a minimal valid loop manifest omitting the optional list fields
    // when: parseBundleManifest runs
    // then: the manifest is returned with zero defaults for minor and all lists
    const parsed = parseBundleManifest(validLoop());

    expect(parsed.format_constant).toBe('peaks.bundle/1');
    expect(parsed.format_version_major).toBe(1);
    expect(parsed.format_version_minor).toBe(0);
    expect(parsed.kind).toBe('loop');
    expect(parsed.loop_release).toEqual({ loop_name: 'demo-loop' });
    expect(parsed.related_bee_releases).toEqual([]);
    expect(parsed.loop_bee_relations).toEqual([]);
    expect(parsed.evidence_briefs).toEqual([]);
  });

  it('when a full bee manifest is parsed, should keep explicit values and optional list rows', () => {
    // given: a bee manifest with an explicit minor, relations and evidence rows
    // when: parseBundleManifest runs
    // then: the explicit values survive and the bee anchor is kept
    const parsed = parseBundleManifest({
      ...validBee(),
      format_version_minor: 3,
      related_bee_releases: [{ bee_name: 'related' }],
      loop_bee_relations: [{ loop: 'a', bee: 'b' }],
      evidence_briefs: [{ id: 'ev-1' }]
    });

    expect(parsed.format_version_minor).toBe(3);
    expect(parsed.kind).toBe('bee');
    expect(parsed.related_bee_releases).toHaveLength(1);
    expect(parsed.loop_bee_relations).toHaveLength(1);
    expect(parsed.evidence_briefs).toHaveLength(1);
  });

  it('when a loop manifest has an optional inline bee_release, should accept it', () => {
    // given: a loop manifest that also carries an inline bee release
    // when: parseBundleManifest runs
    // then: both anchors are present in the parsed result
    const parsed = parseBundleManifest({ ...validLoop(), bee_release: { bee_name: 'main' } });

    expect(parsed.loop_release).toEqual({ loop_name: 'demo-loop' });
    expect(parsed.bee_release).toEqual({ bee_name: 'main' });
  });

  it('when malformed input is strictly parsed, should throw a ZodError', () => {
    // given: a manifest whose format constant is not pinned
    // when: parseBundleManifest is called
    // then: it throws rather than returning a partial manifest
    expect(() =>
      parseBundleManifest({ ...validLoop(), format_constant: 'peaks.bundle/2' })
    ).toThrow();
  });
});

describe('behavior — safeParseBundleManifest success and failure envelopes', () => {
  it('when the input is valid, should return ok true with the parsed manifest', () => {
    // given: a valid bee manifest
    // when: safeParseBundleManifest runs
    // then: the envelope is ok and carries the parsed data
    const result = safeParseBundleManifest(validBee());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest.kind).toBe('bee');
    expect(result.manifest.format_version_minor).toBe(0);
  });

  it('when the format constant differs, should map to the constant-mismatch code', () => {
    // given: a manifest with the wrong format constant
    // when: safeParseBundleManifest runs
    // then: the code names the constant and the finding names its path
    const result = safeParseBundleManifest({
      ...validLoop(),
      format_constant: 'peaks.bundle/2'
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('BUNDLE_FORMAT_CONSTANT_MISMATCH');
    expect(result.findings.some((finding) => finding.path === 'format_constant')).toBe(true);
  });

  it('when the major version differs, should map to the major-version code', () => {
    // given: a manifest declaring major version 2
    // when: safeParseBundleManifest runs
    // then: the code names the major version mismatch
    const result = safeParseBundleManifest({ ...validLoop(), format_version_major: 2 });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('BUNDLE_MAJOR_VERSION_MISMATCH');
  });

  it('when a schema version is not canonical, should map to the schema-versions code', () => {
    // given: a manifest with a non-canonical loop schema literal
    // when: safeParseBundleManifest runs
    // then: the code names the schema-versions mismatch
    const result = safeParseBundleManifest({
      ...validLoop(),
      schema_versions: { ...SCHEMA_VERSIONS, loop: 'peaks.loop/2' }
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('BUNDLE_SCHEMA_VERSIONS_MISMATCH');
  });

  it('when schema_versions carries an unknown key, should reject under strict mode', () => {
    // given: schema_versions with an extra unknown key
    // when: safeParseBundleManifest runs
    // then: strict mode rejects it and maps to the schema-versions code
    const result = safeParseBundleManifest({
      ...validLoop(),
      schema_versions: { ...SCHEMA_VERSIONS, extra: 'peaks.extra/1' }
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('BUNDLE_SCHEMA_VERSIONS_MISMATCH');
  });

  it('when the exclusion manifest is missing, should map to the exclusion-missing code', () => {
    // given: a loop manifest with no exclusion_manifest key
    // when: safeParseBundleManifest runs
    // then: the code names the missing exclusion manifest
    const input = validLoop();
    delete input.exclusion_manifest;
    const result = safeParseBundleManifest(input);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('BUNDLE_EXCLUSION_MANIFEST_MISSING');
  });

  it('when an exclusion declaration is wrong, should reject and map to the exclusion code', () => {
    // given: an exclusion manifest declaring a leaky value
    // when: safeParseBundleManifest runs
    // then: the literal check rejects it under the exclusion code
    const result = safeParseBundleManifest({
      ...validLoop(),
      exclusion_manifest: { ...EXCLUSION_MANIFEST, personal_memory: 'included' }
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('BUNDLE_EXCLUSION_MANIFEST_MISSING');
  });

  it('when a loop manifest omits loop_release, should fail the anchor consistency rule', () => {
    // given: kind loop without the required loop_release anchor
    // when: safeParseBundleManifest runs
    // then: the super-refine rule rejects it as a kind/anchor mismatch
    const input = validLoop();
    delete input.loop_release;
    const result = safeParseBundleManifest(input);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('BUNDLE_KIND_ANCHOR_MISMATCH');
    expect(result.findings[0]?.message).toContain("kind='loop' requires loop_release");
  });

  it('when a bee manifest omits bee_release, should fail the anchor consistency rule', () => {
    // given: kind bee without the required bee_release anchor
    // when: safeParseBundleManifest runs
    // then: the super-refine rule rejects it as a kind/anchor mismatch
    const input = validBee();
    delete input.bee_release;
    const result = safeParseBundleManifest(input);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('BUNDLE_KIND_ANCHOR_MISMATCH');
    expect(result.findings[0]?.message).toContain("kind='bee' requires bee_release");
  });

  it('when the kind is unknown, should fall through to the anchor-mismatch code', () => {
    // given: a manifest whose kind is outside the allowed enumeration
    // when: safeParseBundleManifest runs
    // then: no earlier detector matches and the fallback code is returned
    const result = safeParseBundleManifest({ ...validLoop(), kind: 'other' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('BUNDLE_KIND_ANCHOR_MISMATCH');
    expect(result.findings.some((finding) => finding.path === 'kind')).toBe(true);
  });

  it('when an unknown top-level key is present, should reject under strict mode', () => {
    // given: a valid manifest with an unexpected top-level field
    // when: safeParseBundleManifest runs
    // then: strict mode rejects it and the fallback code is returned
    const result = safeParseBundleManifest({ ...validLoop(), unexpected: true });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('BUNDLE_KIND_ANCHOR_MISMATCH');
  });
});

describe('a11y — error-code constants and schema surface are exposed', () => {
  it('when the error-code table is read, should expose the stable share-bundle codes', () => {
    // given: the exported error-code table
    // when: the hard-block code fields are read
    // then: each rendered code is the documented stable string
    expect(SHARE_BUNDLE_ERROR_CODES.MAJOR_VERSION_MISMATCH).toBe(
      'SHARE_BUNDLE_MAJOR_VERSION_MISMATCH'
    );
    expect(SHARE_BUNDLE_ERROR_CODES.SCHEMA_VERSIONS_MISMATCH).toBe(
      'SHARE_BUNDLE_SCHEMA_VERSIONS_MISMATCH'
    );
    expect(SHARE_BUNDLE_ERROR_CODES.FORMAT_CONSTANT_MISMATCH).toBe(
      'SHARE_BUNDLE_FORMAT_CONSTANT_MISMATCH'
    );
    expect(SHARE_BUNDLE_ERROR_CODES.NOT_SHAREABLE).toBe('SHARE_BUNDLE_NOT_SHAREABLE');
    expect(SHARE_BUNDLE_ERROR_CODES.IMPORT_TO_STABLE_FORBIDDEN).toBe(
      'SHARE_BUNDLE_IMPORT_TO_STABLE_FORBIDDEN'
    );
    expect(SHARE_BUNDLE_ERROR_CODES.BUNDLE_MALFORMED).toBe('SHARE_BUNDLE_MALFORMED');
  });

  it('when the schema is asked to reject non-object input, should report a finding', () => {
    // given: a non-object manifest payload
    // when: the safe-parse twin runs
    // then: it returns a structured failure rather than throwing
    const result = safeParseBundleManifest('not-a-manifest');

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.findings.length).toBeGreaterThan(0);
    expect(BundleManifestSchema.safeParse(null).success).toBe(false);
  });
});
