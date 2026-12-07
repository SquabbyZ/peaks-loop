/**
 * `src/services/fixture/fixture-capture-write.ts`
 *
 * Sanitizes a fixture body, computes its sha256 and writes the body +
 * `fixture.meta.json` pair. Split out of `fixture-capture-service.ts` in the
 * size-debt batch: the filename derivation, metadata fields and checksum are
 * unchanged.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sanitizeFixtureStrict } from './fixture-sanitize-service.js';
import {
  ENVELOPE_FILE_EXTENSION,
  type CapturedFixture,
  type EdgeCaseVariant,
  type EnvelopeKind,
  type FixtureMeta
} from './fixture-capture-types.js';

interface WritePairInput {
  readonly fixtureId: string;
  readonly envelopeKind: EnvelopeKind;
  readonly raw: string;
  readonly sourceOrigin: FixtureMeta['sourceOrigin'];
  readonly edgeCases: ReadonlyArray<EdgeCaseVariant>;
  readonly outDir: string;
}

function inferExtension(kind: EnvelopeKind): 'md' | 'json' {
  return ENVELOPE_FILE_EXTENSION[kind];
}

export function writeCapturedPair(input: WritePairInput): CapturedFixture {
  mkdirSync(input.outDir, { recursive: true });

  const { redacted, report } = sanitizeFixtureStrict(input.raw);
  const ext = inferExtension(input.envelopeKind);
  const bodyFilename = `${input.fixtureId}.${ext}`;
  const metaFilename = `${input.fixtureId}.meta.json`;
  const bodyPath = join(input.outDir, bodyFilename);
  const metaPath = join(input.outDir, metaFilename);

  const checksum = createHash('sha256').update(redacted, 'utf8').digest('hex');
  const meta: FixtureMeta = {
    schemaVersion: 1,
    fixtureId: input.fixtureId,
    envelopeKind: input.envelopeKind,
    producer: 'peaks-fixture-capture-cli',
    producerVersion: '2.14.0',
    sourceOrigin: input.sourceOrigin,
    capturedAt: new Date().toISOString(),
    sanitization: report,
    checksum: { algorithm: 'sha256', value: checksum },
    edgeCases: input.edgeCases
  };

  writeFileSync(bodyPath, redacted, 'utf8');
  writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');

  return {
    fixtureId: input.fixtureId,
    envelopeKind: input.envelopeKind,
    bodyPath,
    metaPath,
    meta
  };
}
