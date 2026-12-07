/**
 * bundle-writer stage tarball — write the staging directory, then tar.gz it.
 *
 * The layout and the tar invocation are the same ones `release-export.ts`
 * uses, so `bundle-reader.ts` can extract with `runTar(['-xzf', inPath, '-C',
 * stageDir])` and no extra plumbing.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runTar } from '../skillhub/tar-runtime.js';
import type { BundleManifest } from './bundle-types.js';

/** Radix used to render the random evidence-brief id fallback. */
const BRIEF_ID_RADIX = 16;

function writeManifestFile(stageDir: string, manifest: BundleManifest): void {
  writeFileSync(join(stageDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

function writeEvidenceBriefFiles(stageDir: string, manifest: BundleManifest): void {
  mkdirSync(join(stageDir, 'evidence_briefs'), { recursive: true });
  for (const brief of manifest.evidence_briefs) {
    const id = String(
      (brief as { id?: string | number }).id ?? Math.random().toString(BRIEF_ID_RADIX).slice(2)
    );
    writeFileSync(join(stageDir, 'evidence_briefs', `${id}.json`), JSON.stringify(brief, null, 2));
  }
}

function writeRelationsFile(stageDir: string, manifest: BundleManifest): void {
  writeFileSync(
    join(stageDir, 'relations.json'),
    JSON.stringify(
      {
        loop_bee_relations: manifest.loop_bee_relations,
        related_bee_releases: manifest.related_bee_releases
      },
      null,
      2
    )
  );
}

function copyBlobs(stageDir: string, blobsDir: string, blobHashes: Set<string>): void {
  // Copy content-addressed blobs (only ones the bundle actually references).
  // The reader's blob re-materialisation uses the same `blobs/<sha256>` layout
  // as the existing SkillHub hashing.
  if (blobHashes.size === 0) return;
  mkdirSync(join(stageDir, 'blobs'), { recursive: true });
  for (const sha of blobHashes) {
    const src = join(blobsDir, sha.slice(0, 2), sha);
    if (!existsSync(src)) continue;
    writeFileSync(join(stageDir, 'blobs', sha), readFileSync(src));
  }
}

/**
 * Write EVALUATION_REQUIRED.md — a marker that signals the receiver to run an
 * independent evaluation before any durable change. Spec §7A.2 hard rules
 * (5th bullet).
 */
function writeEvaluationMarker(stageDir: string): void {
  writeFileSync(
    join(stageDir, 'EVALUATION_REQUIRED.md'),
    [
      '# EVALUATION_REQUIRED',
      '',
      'The receiver MUST run an independent evaluation before',
      'any durable change to this loop / bee. Bundles always',
      'import as `candidate`; promotion to `stable` requires',
      'an `evolution_evaluation` row with an',
      '`independent_scorer_verdict` (spec §7A.2 / §10 RL-9).',
      ''
    ].join('\n')
  );
}

export function runStageTarball(args: {
  outPath: string;
  blobsDir: string;
  blobHashes: Set<string>;
  manifest: BundleManifest;
}): void {
  const { outPath, blobsDir, blobHashes, manifest } = args;
  const stageDir = outPath + '.stage';
  if (existsSync(stageDir)) rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });
  let tarOk = false;
  try {
    writeManifestFile(stageDir, manifest);
    writeEvidenceBriefFiles(stageDir, manifest);
    writeRelationsFile(stageDir, manifest);
    copyBlobs(stageDir, blobsDir, blobHashes);
    writeEvaluationMarker(stageDir);
    runTar(['-czf', outPath, '-C', stageDir, '.']);
    tarOk = true;
  } finally {
    if (existsSync(stageDir) && !tarOk) {
      rmSync(stageDir, { recursive: true, force: true });
    }
    // Always remove the stage dir after tar succeeds too — the
    // bundle lives entirely on disk at outPath.
    if (tarOk && existsSync(stageDir)) {
      rmSync(stageDir, { recursive: true, force: true });
    }
  }
}
