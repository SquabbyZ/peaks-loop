// tests/unit/services/design/prototype-execute-branches.test.ts
//
// Branch coverage for executeCapture: serve refusal, image formats, storage
// state forwarding, missing implementation screenshots, diff/capture refusals
// and the meta/data assembly fallbacks.
//
// Dimensions covered: render, behavior, integration, a11y.

import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { sha256Hex } from '../../../../src/services/design/fidelity-evidence.js';
import type { PrototypeCaptureInput } from '../../../../src/services/design/prototype/prototype-capture.js';
import { PROTOTYPE_CAPTURE_CODES } from '../../../../src/services/design/prototype/prototype-capture.js';
import type { PrototypeDiffResult } from '../../../../src/services/design/prototype/prototype-diff.js';
import { executeCapture } from '../../../../src/services/design/prototype/prototype-execute.js';
import type {
  Prepared,
  PrototypeRunDeps
} from '../../../../src/services/design/prototype/prototype-run-model.js';
import type { PrototypeSourceOk } from '../../../../src/services/design/prototype/prototype-source.js';
import type { SnapshotPaths } from '../../../../src/services/design/prototype/prototype-snapshot.js';
import type { ServeResult } from '../../../../src/services/design/layout/fidelity-static-server.js';
import type { Viewport } from '../../../../src/services/design/layout/layout-geometry.js';

declareDimensions('tests/unit/services/design/prototype-execute-branches.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const NOW = new Date('2026-12-20T08:00:00.000Z');
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function newRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-prototype-execute-'));
  roots.push(root);
  return root;
}

function pathsFor(root: string, name = 'snap'): SnapshotPaths {
  const dir = join(root, 'design', name);
  const paths: SnapshotPaths = {
    dir,
    indexPath: join(dir, 'index.html'),
    metaPath: join(dir, 'meta.json'),
    screenshotsDir: join(dir, 'screenshots'),
    implementationDir: join(dir, 'implementation'),
    diffDir: join(dir, 'diff')
  };
  for (const path of [dir, paths.screenshotsDir, paths.implementationDir, paths.diffDir]) {
    mkdirSync(path, { recursive: true });
  }
  return paths;
}

function htmlSource(root: string): PrototypeSourceOk {
  const bytes = Buffer.from('<html><body>prototype</body></html>', 'utf8');
  const absolutePath = join(root, 'prototype.html');
  return { ok: true, kind: 'html', ref: 'prototype.html', absolutePath, bytes, sha256: 'html-sha' };
}

function imageSource(
  root: string,
  format: 'png' | 'jpeg' | 'webp'
): Extract<PrototypeSourceOk, { kind: 'image' }> {
  return {
    ok: true,
    kind: 'image',
    ref: `prototype.${format}`,
    absolutePath: join(root, `prototype.${format}`),
    bytes: Buffer.from([1, 2, 3]),
    sha256: 'image-sha',
    width: 4,
    height: 4,
    format
  };
}

function preparedFor(
  root: string,
  source: PrototypeSourceOk,
  options: {
    viewports?: Viewport[];
    implementation?: string | null;
    storageStatePath?: string;
    pathsName?: string;
  } = {}
): Prepared {
  return {
    projectRoot: root,
    source,
    viewports: options.viewports ?? [{ width: 4, height: 4 }],
    paths: pathsFor(root, options.pathsName ?? 'snap'),
    allowPrivateHosts: [],
    storageStatePath: options.storageStatePath,
    implementation: options.implementation ?? null
  };
}

function okCapture(input: PrototypeCaptureInput) {
  return {
    ok: true as const,
    title: 'Captured Title',
    finalUrl: input.url,
    html: '<html><body>captured</body></html>',
    screenshotPath: input.screenshotPath
  };
}

function okDiff(): PrototypeDiffResult {
  return {
    ok: true,
    mismatchPct: 0,
    verdict: 'identical',
    diffPixels: 0,
    diffImage: 'diff/4x4/diff.png',
    reportPath: 'diff/4x4/report.md',
    htmlReportPath: 'diff/4x4/report.html',
    resultPath: 'diff/4x4/result.json'
  };
}

function makeDeps(overrides: Partial<PrototypeRunDeps> = {}): PrototypeRunDeps {
  return {
    classify: vi.fn() as unknown as PrototypeRunDeps['classify'],
    capture: vi.fn(async (input: PrototypeCaptureInput) => okCapture(input)),
    serve: vi.fn(async () => ({
      ok: true as const,
      service: {
        url: 'http://127.0.0.1:4100/',
        loopback: true as const,
        close: async () => undefined
      }
    })) as unknown as PrototypeRunDeps['serve'],
    diff: vi.fn(async () => okDiff()) as unknown as PrototypeRunDeps['diff'],
    now: () => NOW,
    ...overrides
  };
}

describe('Scenario: behavior — executeCapture refusals', () => {
  it('when the prototype static server refuses to bind, should return its reason', async () => {
    // given: an HTML prototype whose serve dependency refuses
    // when: executeCapture opens the service
    // then: the refusal is returned before any capture runs
    const root = newRoot();
    const serve = vi.fn(async (): Promise<ServeResult> => ({
      ok: false,
      reason: 'the port could not bind'
    }));
    const deps = makeDeps({ serve: serve as unknown as PrototypeRunDeps['serve'] });
    const outcome = await executeCapture(preparedFor(root, htmlSource(root)), deps);
    expect(outcome).toEqual({
      ok: false,
      code: PROTOTYPE_CAPTURE_CODES.failed,
      message: 'the port could not bind',
      actions: []
    });
    expect(serve).toHaveBeenCalledTimes(1);
    expect(deps.capture).not.toHaveBeenCalled();
  });

  it('when the implementation capture fails, should return that capture refusal', async () => {
    // given: a prototype capture that succeeds and an implementation capture that refuses
    // when: executeCapture captures both sides
    // then: the implementation refusal is returned and the service is closed
    const root = newRoot();
    const close = vi.fn(async () => undefined);
    const capture = vi
      .fn()
      .mockResolvedValueOnce(okCapture({ url: 'http://127.0.0.1:4100/' } as PrototypeCaptureInput))
      .mockResolvedValueOnce({
        ok: false as const,
        code: 'DESIGN_PROTOTYPE_CAPTURE_FAILED',
        message: 'implementation refused'
      });
    const serve = vi.fn(async () => ({
      ok: true as const,
      service: { url: 'http://127.0.0.1:4100/', loopback: true as const, close }
    }));
    const deps = makeDeps({
      capture: capture as unknown as PrototypeRunDeps['capture'],
      serve: serve as unknown as PrototypeRunDeps['serve']
    });
    const outcome = await executeCapture(
      preparedFor(root, htmlSource(root), { implementation: 'http://127.0.0.1:4200/' }),
      deps
    );
    expect(outcome).toEqual({
      ok: false,
      code: 'DESIGN_PROTOTYPE_CAPTURE_FAILED',
      message: 'implementation refused',
      actions: []
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('when a viewport diff refuses, should return the diff refusal and close the service', async () => {
    // given: both sides capture but the diff dependency refuses the pair
    // when: executeCapture compares the screenshots
    // then: the diff code and message are returned and the service closed
    const root = newRoot();
    const close = vi.fn(async () => undefined);
    const diff = vi.fn(async () => ({
      ok: false as const,
      code: 'DESIGN_DIFF_DIMENSIONS',
      message: 'sizes differ'
    }));
    const serve = vi.fn(async () => ({
      ok: true as const,
      service: { url: 'http://127.0.0.1:4100/', loopback: true as const, close }
    }));
    const deps = makeDeps({
      diff: diff as unknown as PrototypeRunDeps['diff'],
      serve: serve as unknown as PrototypeRunDeps['serve']
    });
    const outcome = await executeCapture(
      preparedFor(root, htmlSource(root), { implementation: 'http://127.0.0.1:4200/' }),
      deps
    );
    expect(outcome).toEqual({
      ok: false,
      code: 'DESIGN_DIFF_DIMENSIONS',
      message: 'sizes differ',
      actions: []
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('when a viewport has no prototype screenshot, should name the missing viewport', async () => {
    // given: an image prototype (one screenshot) with two viewports and an implementation
    // when: executeCapture diffs both viewports
    // then: the second viewport is refused as having no screenshot
    const root = newRoot();
    const deps = makeDeps();
    const outcome = await executeCapture(
      preparedFor(root, imageSource(root, 'png'), {
        viewports: [
          { width: 4, height: 4 },
          { width: 8, height: 8 }
        ],
        implementation: 'http://127.0.0.1:4200/'
      }),
      deps
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('expected refusal');
    expect(outcome.code).toBe(PROTOTYPE_CAPTURE_CODES.failed);
    expect(outcome.message).toContain('8x8');
  });
});

describe('Scenario: render — image prototype side formats and meta fallbacks', () => {
  it('when the prototype is an image, should write it with the format extension', async () => {
    // given: image prototypes in png, jpeg and webp formats
    // when: executeCapture writes the prototype side with no implementation
    // then: each image is stored under the matching extension and the meta names it
    const root = newRoot();
    const cases = [
      { format: 'png' as const, extension: '.png' },
      { format: 'jpeg' as const, extension: '.jpg' },
      { format: 'webp' as const, extension: '.webp' }
    ];
    for (const entry of cases) {
      const prepared = preparedFor(root, imageSource(root, entry.format), {
        pathsName: `snap-${entry.format}`
      });
      const outcome = await executeCapture(prepared, makeDeps());
      if (!outcome.ok) throw new Error(outcome.message);
      const written = join(prepared.paths.dir, `prototype${entry.extension}`);
      expect(existsSync(written)).toBe(true);
      expect(outcome.meta.source.kind).toBe('image');
      expect(outcome.meta.source.sha256).toBe('image-sha');
      expect(outcome.meta.viewports[0]?.file).toContain(`prototype${entry.extension}`);
      expect(outcome.data['implementation']).toBeNull();
    }
  });

  it('when an image prototype has more viewports than screenshots, should fill the missing file with an empty string', async () => {
    // given: a one-shot image prototype and two prepared viewports
    // when: buildMeta maps every prepared viewport
    // then: the second viewport falls back to an empty file and null implementation file
    const root = newRoot();
    const prepared = preparedFor(root, imageSource(root, 'png'), {
      viewports: [
        { width: 4, height: 4 },
        { width: 8, height: 8 }
      ]
    });
    const outcome = await executeCapture(prepared, makeDeps());
    if (!outcome.ok) throw new Error(outcome.message);
    expect(outcome.meta.viewports[1]).toEqual({
      width: 8,
      height: 8,
      file: '',
      implementationFile: null
    });
  });
});

describe('Scenario: integration — storage state and two-side capture', () => {
  it('when a storage state is supplied, should forward it and mark the meta as storage-state', async () => {
    // given: an HTML prototype with an implementation URL and a storage-state path
    // when: executeCapture captures both sides at two viewports
    // then: both captures receive the storage state, the meta records storage-state auth and the service closes
    const root = newRoot();
    const statePath = join(root, 'state.json');
    const close = vi.fn(async () => undefined);
    const serve = vi.fn(async () => ({
      ok: true as const,
      service: { url: 'http://127.0.0.1:4100/', loopback: true as const, close }
    }));
    const capture = vi.fn(async (input: PrototypeCaptureInput) => okCapture(input));
    const deps = makeDeps({
      capture: capture as unknown as PrototypeRunDeps['capture'],
      serve: serve as unknown as PrototypeRunDeps['serve']
    });
    const viewports = [
      { width: 390, height: 844 },
      { width: 1280, height: 800 }
    ];
    const outcome = await executeCapture(
      preparedFor(root, htmlSource(root), {
        viewports,
        implementation: 'http://127.0.0.1:4200/',
        storageStatePath: statePath
      }),
      deps
    );
    if (!outcome.ok) throw new Error(outcome.message);
    expect(capture.mock.calls.map((call) => call[0]?.storageStatePath)).toEqual([
      statePath,
      statePath,
      statePath,
      statePath
    ]);
    expect(outcome.meta.implementation).toEqual({
      url: 'http://127.0.0.1:4200/',
      auth: 'storage-state'
    });
    expect(outcome.meta.title).toBe('Captured Title');
    expect(outcome.meta.source.sha256).toBe(sha256Hex('<html><body>captured</body></html>'));
    expect(outcome.meta.capturedAt).toBe(NOW.toISOString());
    expect(outcome.data['viewports']).toHaveLength(2);
    expect(close).toHaveBeenCalledTimes(1);
    expect(existsSync(join(root, 'design', 'snap', 'index.html'))).toBe(true);
  });
});
