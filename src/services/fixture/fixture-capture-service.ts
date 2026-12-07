/**
 *
 * Producer-side counterpart of `fixture-sanitize-service`. The CLI
 * (`scripts/fixture-capture.mjs`) is a thin wrapper around this module.
 *
 * Two capture modes:
 *
 *   1. **historical** — copy a real envelope file from
 *      `.peaks/_runtime/<sid>/<role>/<envelope>` to
 *      `tests/fixtures/replay/<name>.md` (or `.json`), sanitize, checksum.
 *
 *   2. **derived-variant** — take an already-captured fixture and apply
 *      a deterministic edge-case transformation. The transformations
 *      are the 5 v2.13.x historical bug shapes that the replay suite
 *      must hit (PRD A1.2):
 *
 *      - `chinese-colon`            — replace ASCII `:` after
 *                                     `verdict` / `passed` with fullwidth
 *                                     `：` in the frontmatter / body
 *      - `yaml-frontmatter-variation` — inject CRLF / BOM / extra spaces
 *                                     into the YAML frontmatter
 *      - `double-format`            — embed a JSON blob inside a markdown
 *                                     body (or vice versa)
 *      - `empty-body`               — strip everything after `## Summary`
 *      - `multi-findings`           — duplicate the `## Findings` block
 *
 * Every captured fixture is paired with a `fixture.meta.json` that
 * validates against `schemas/replay-fixture.schema.json`.
 *
 * The type surface, the write-pair internals, the envelope/edge-case
 * inference and the deterministic variant transform live in sibling
 * `fixture-capture-*.ts` modules; this file keeps the two capture
 * orchestrators and re-exports the rest unchanged.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { applyEdgeCaseVariant } from './fixture-capture-variant-apply.js';
import { writeCapturedPair } from './fixture-capture-write.js';
import { deriveEdgeCasesFromRaw, inferEnvelopeFromBody } from './fixture-capture-variants.js';
import {
  ENVELOPE_ON_DISK_PATH,
  type CapturedFixture,
  type DerivedVariantInput,
  type FixtureMeta,
  type HistoricalCaptureInput
} from './fixture-capture-types.js';

export type {
  EnvelopeKind,
  EdgeCaseVariant,
  HistoricalCaptureInput,
  DerivedVariantInput,
  CaptureInput,
  CapturedFixture,
  FixtureMeta
} from './fixture-capture-types.js';
export {
  ENVELOPE_KINDS,
  ENVELOPE_ON_DISK_PATH,
  ENVELOPE_FILE_EXTENSION,
  EDGE_CASE_VARIANTS
} from './fixture-capture-types.js';

/**
 * Resolve a historical capture: read the source file from disk, sanitize
 * it, compute the checksum, write the body + `fixture.meta.json` pair.
 *
 * Pure orchestration — no command-line parsing here. The CLI in
 * `scripts/fixture-capture.mjs` validates args and calls this function.
 *
 * @throws if the source file does not exist and `requireSource !== false`.
 */
export function captureHistoricalFixture(input: HistoricalCaptureInput): CapturedFixture {
  const requireSource = input.requireSource !== false;

  const root = input.projectRoot ?? process.cwd();
  const sourcePath = join(
    root,
    '.peaks',
    '_runtime',
    input.sessionId,
    ENVELOPE_ON_DISK_PATH[input.envelopeKind]
  );
  const sourcePathPosix = sourcePath.split(sep).join('/');
  if (!existsSync(sourcePath)) {
    if (requireSource) {
      throw new Error(
        `[peaks fixture capture] source not found: ${sourcePath}. ` +
          `Ensure session ${input.sessionId} contains ${ENVELOPE_ON_DISK_PATH[input.envelopeKind]}.`
      );
    }
    throw new Error('source-not-found');
  }

  const raw = readFileSync(sourcePath, 'utf8');
  return writeCapturedPair({
    fixtureId: input.fixtureId,
    envelopeKind: input.envelopeKind,
    raw,
    sourceOrigin: {
      kind: 'historical-artifact',
      path: sourcePathPosix,
      sessionId: input.sessionId,
      parentFixtureId: null,
      variantCommand: null
    },
    edgeCases: deriveEdgeCasesFromRaw(raw),
    outDir: input.outDir
  });
}

/**
 * Derive a variant fixture from a parent fixture body. The parent must
 * already be a captured fixture (i.e. it has been sanitized). Variants
 * are deterministic — same parent + same variant → identical output.
 */
export function captureDerivedVariant(input: DerivedVariantInput): CapturedFixture {
  const parentPath = input.parentFixturePath;
  if (!existsSync(parentPath)) {
    throw new Error(`[peaks fixture capture] parent fixture not found: ${parentPath}`);
  }
  const parentRaw = readFileSync(parentPath, 'utf8');
  const parentMetaPath = parentPath.replace(/\.(md|json)$/, '.meta.json');
  const parentMeta: FixtureMeta | null = existsSync(parentMetaPath)
    ? (JSON.parse(readFileSync(parentMetaPath, 'utf8')) as FixtureMeta)
    : null;

  const mutated = applyEdgeCaseVariant(parentRaw, input.variant);
  return writeCapturedPair({
    fixtureId: input.fixtureId,
    envelopeKind: parentMeta?.envelopeKind ?? inferEnvelopeFromBody(mutated),
    raw: mutated,
    sourceOrigin: {
      kind: 'derived-variant',
      path: parentPath.split(sep).join('/'),
      sessionId: parentMeta?.sourceOrigin.sessionId ?? null,
      parentFixtureId: parentMeta?.fixtureId ?? null,
      variantCommand: input.variant
    },
    edgeCases: [input.variant],
    outDir: input.outDir
  });
}

// ─── Sanitize rule-name re-export (so the CLI + tests don't need to
//    import from both sanitize-service and capture-service) ───────────

export { SANITIZE_RULE_NAMES, type SanitizeRuleName } from './fixture-sanitize-service.js';
