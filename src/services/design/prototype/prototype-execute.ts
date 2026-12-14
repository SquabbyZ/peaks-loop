/**
 * The capture half of `design prototype capture`: open the loopback service or
 * the URL, capture each side, diff each same-size pair and assemble the meta.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { repoRelativeKey } from '../../../shared/path-utils.js';
import { sha256Hex } from '../fidelity-evidence.js';
import { PROTOTYPE_CAPTURE_CODES, type PrototypeCaptureResult } from './prototype-capture.js';
import {
  runFailure,
  viewportLabel,
  type CaptureOutcome,
  type DiffEntry,
  type Prepared,
  type PrototypeRunDeps,
  type RunFailure,
  type ServiceOpened,
  type Side
} from './prototype-run-model.js';
import type { PrototypeSourceOk } from './prototype-source.js';
import type { SnapshotMeta } from './prototype-snapshot.js';

type ImageSource = Extract<PrototypeSourceOk, { kind: 'image' }>;

async function openService(prepared: Prepared, deps: PrototypeRunDeps): Promise<ServiceOpened> {
  if (prepared.source.kind === 'image') {
    return { ok: true, url: '', close: () => Promise.resolve() };
  }
  if (prepared.source.kind === 'url') {
    return { ok: true, url: prepared.source.url, close: () => Promise.resolve() };
  }
  const served = await deps.serve(prepared.source.bytes);
  if (!served.ok) return runFailure(PROTOTYPE_CAPTURE_CODES.failed, served.reason);
  writeFileSync(prepared.paths.indexPath, prepared.source.bytes);
  return { ok: true, url: served.service.url, close: served.service.close };
}

async function captureSide(
  prepared: Prepared,
  url: string,
  role: 'prototype' | 'implementation',
  deps: PrototypeRunDeps
): Promise<Side | RunFailure> {
  const directory =
    role === 'prototype' ? prepared.paths.screenshotsDir : prepared.paths.implementationDir;
  const screenshots: string[] = [];
  let title: string | null = null;
  let finalUrl: string | null = null;
  let sha256 = '';
  for (const viewport of prepared.viewports) {
    const shot = join(directory, `${viewportLabel(viewport)}.png`);
    const captured: PrototypeCaptureResult = await deps.capture({
      url,
      viewport,
      projectRoot: prepared.projectRoot,
      allowPrivateHosts: prepared.allowPrivateHosts,
      ...(prepared.storageStatePath === undefined
        ? {}
        : { storageStatePath: prepared.storageStatePath }),
      screenshotPath: shot
    });
    if (!captured.ok) return runFailure(captured.code, captured.message);
    screenshots.push(repoRelativeKey(shot, prepared.projectRoot));
    title = captured.title;
    finalUrl = captured.finalUrl;
    if (sha256 === '') sha256 = sha256Hex(captured.html);
  }
  return { ok: true, title, finalUrl, sha256, screenshots };
}

function imageSide(prepared: Prepared, source: ImageSource): Side {
  const extension = source.format === 'png' ? '.png' : source.format === 'jpeg' ? '.jpg' : '.webp';
  const imagePath = join(prepared.paths.dir, `prototype${extension}`);
  writeFileSync(imagePath, source.bytes);
  return {
    ok: true,
    title: null,
    finalUrl: null,
    sha256: source.sha256,
    screenshots: [repoRelativeKey(imagePath, prepared.projectRoot)]
  };
}

async function diffAll(
  prepared: Prepared,
  prototypeSide: Side,
  implementationSide: Side,
  deps: PrototypeRunDeps
): Promise<{ ok: true; entries: DiffEntry[] } | RunFailure> {
  if (prepared.implementation === null) return { ok: true, entries: [] };
  const entries: DiffEntry[] = [];
  for (const [index, viewport] of prepared.viewports.entries()) {
    const expected = prototypeSide.screenshots[index];
    const actual = implementationSide.screenshots[index];
    if (expected === undefined || actual === undefined) {
      return runFailure(
        PROTOTYPE_CAPTURE_CODES.failed,
        `a capture produced no screenshot for ${viewportLabel(viewport)}`
      );
    }
    const diff = await deps.diff({
      projectRoot: prepared.projectRoot,
      expected,
      actual,
      outDir: join('diff', viewportLabel(viewport)),
      viewport
    });
    if (!diff.ok) return runFailure(diff.code, diff.message);
    entries.push({ viewport, diff });
  }
  return { ok: true, entries };
}

function buildMeta(
  prepared: Prepared,
  prototypeSide: Side,
  implementationSide: Side,
  now: Date
): SnapshotMeta {
  return {
    schemaVersion: 1,
    source: {
      kind: prepared.source.kind,
      ref: prepared.source.ref,
      sha256: prototypeSide.sha256
    },
    finalUrl: prototypeSide.finalUrl,
    title: prototypeSide.title,
    capturedAt: now.toISOString(),
    viewports: prepared.viewports.map((viewport, index) => ({
      width: viewport.width,
      height: viewport.height,
      file: prototypeSide.screenshots[index] ?? '',
      implementationFile: implementationSide.screenshots[index] ?? null
    })),
    implementation:
      prepared.implementation === null
        ? null
        : {
            url: prepared.implementation,
            auth: prepared.storageStatePath === undefined ? 'none' : 'storage-state'
          },
    allowPrivateHosts: prepared.allowPrivateHosts
  };
}

function buildData(
  prepared: Prepared,
  prototypeSide: Side,
  implementationSide: Side,
  entries: readonly DiffEntry[]
): Record<string, unknown> {
  return {
    advisory: true,
    snapshotDir: repoRelativeKey(prepared.paths.dir, prepared.projectRoot),
    metaPath: repoRelativeKey(prepared.paths.metaPath, prepared.projectRoot),
    source: {
      kind: prepared.source.kind,
      ref: prepared.source.ref,
      sha256: prototypeSide.sha256
    },
    prototype: {
      title: prototypeSide.title,
      finalUrl: prototypeSide.finalUrl,
      screenshots: prototypeSide.screenshots
    },
    implementation:
      prepared.implementation === null
        ? null
        : { url: prepared.implementation, screenshots: implementationSide.screenshots },
    viewports: entries.map((entry) => ({
      viewport: viewportLabel(entry.viewport),
      mismatchPct: entry.diff.mismatchPct,
      verdict: entry.diff.verdict,
      diffImage: entry.diff.diffImage,
      reportPath: entry.diff.reportPath,
      resultPath: entry.diff.resultPath
    }))
  };
}

/** Capture both sides, diff each viewport and assemble the meta document. */
export async function executeCapture(
  prepared: Prepared,
  deps: PrototypeRunDeps
): Promise<CaptureOutcome> {
  const service = await openService(prepared, deps);
  if (!service.ok) return service;
  try {
    const prototypeSide =
      prepared.source.kind === 'image'
        ? imageSide(prepared, prepared.source)
        : await captureSide(prepared, service.url, 'prototype', deps);
    if (!prototypeSide.ok) return prototypeSide;
    const implementationSide =
      prepared.implementation === null
        ? { ok: true as const, title: null, finalUrl: null, sha256: '', screenshots: [] }
        : await captureSide(prepared, prepared.implementation, 'implementation', deps);
    if (!implementationSide.ok) return implementationSide;
    const diffs = await diffAll(prepared, prototypeSide, implementationSide, deps);
    if (!diffs.ok) return diffs;
    return {
      ok: true,
      meta: buildMeta(prepared, prototypeSide, implementationSide, deps.now()),
      data: buildData(prepared, prototypeSide, implementationSide, diffs.entries)
    };
  } finally {
    await service.close();
  }
}
