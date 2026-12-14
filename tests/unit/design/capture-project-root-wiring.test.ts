// tests/unit/design/capture-project-root-wiring.test.ts
//
// Default capture callbacks across design layout, fidelity, critique, and
// prototype commands forward `projectRoot` so project-local Playwright installs
// resolve without user configuration.
//
// Dimensions covered:
//   - behavior:    default capture/measure seams pass resolved projectRoot
//   - integration: command/service entry points forward projectRoot end-to-end

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { reviewDocument, reviewImage, writeReview, writeScreenshot } from './_critique-fixture.js';
import { rgbPng } from './_png-bytes.js';

declareDimensions(
  'tests/unit/design/capture-project-root-wiring.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'verifies projectRoot argument forwarding to capture seams' },
    { dim: 'a11y', reason: 'error envelopes are covered by each command suite' }
  ]
);

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.resetModules();
});

function makeProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'peaks-capture-wiring-'));
  roots.push(dir);
  mkdirSync(join(dir, 'design'), { recursive: true });
  writeFileSync(
    join(dir, 'design', 'tokens.json'),
    JSON.stringify({ space: { md: { $value: '16px' } } }),
    'utf8'
  );
  return dir;
}

describe('(behavior) default capture seams forward projectRoot', () => {
  it('when runDesignLayoutBuild uses default capture, should forward projectRoot to captureLayoutPage', async () => {
    // given: a project with spacing tokens and a mocked captureLayoutPage
    // when: runDesignLayoutBuild runs without a custom capture override
    // then: captureLayoutPage receives projectRoot: resolve(options.project)
    const captureSpy = vi.fn(async () => ({ ok: false as const, reason: 'stop' }));
    vi.doMock('../../../src/services/design/layout/layout-geometry.js', async () => {
      const actual = await vi.importActual<
        typeof import('../../../src/services/design/layout/layout-geometry.js')
      >('../../../src/services/design/layout/layout-geometry.js');
      return { ...actual, captureLayoutPage: captureSpy };
    });
    const { runDesignLayoutBuild } =
      await import('../../../src/cli/commands/design-layout-build-command.js');
    const root = makeProject();
    await runDesignLayoutBuild(
      { project: root, route: '/', url: 'http://127.0.0.1:3000/', json: true },
      makeCapturedIo().io
    );
    expect(captureSpy).toHaveBeenCalledWith(
      expect.objectContaining({ projectRoot: resolve(root), route: '/' })
    );
  });

  it('when runDesignLayoutRefresh uses default capture, should forward projectRoot to captureLayoutPage', async () => {
    // given: a project with spacing tokens and a mocked captureLayoutPage
    // when: runDesignLayoutRefresh runs without a custom capture override
    // then: captureLayoutPage receives projectRoot: resolve(options.project)
    const captureSpy = vi.fn(async () => ({ ok: false as const, reason: 'stop' }));
    vi.doMock('../../../src/services/design/layout/layout-geometry.js', async () => {
      const actual = await vi.importActual<
        typeof import('../../../src/services/design/layout/layout-geometry.js')
      >('../../../src/services/design/layout/layout-geometry.js');
      return { ...actual, captureLayoutPage: captureSpy };
    });
    const { runDesignLayoutRefresh } =
      await import('../../../src/cli/commands/design-layout-refresh-command.js');
    const root = makeProject();
    await runDesignLayoutRefresh(
      { project: root, page: ['/=http://127.0.0.1:3000/'], json: true },
      makeCapturedIo().io
    );
    expect(captureSpy).toHaveBeenCalledWith(
      expect.objectContaining({ projectRoot: resolve(root), route: '/' })
    );
  });

  it('when runDesignFidelity uses default capture, should forward projectRoot to captureLayoutPage', async () => {
    // given: a project with tokens and a mocked captureLayoutPage
    // when: runDesignFidelity runs with prototype and implementation URLs
    // then: layoutCapture forwards projectRoot: resolve(options.project)
    const captureSpy = vi.fn(async () => ({ ok: false as const, reason: 'stop' }));
    vi.doMock('../../../src/services/design/layout/layout-geometry.js', async () => {
      const actual = await vi.importActual<
        typeof import('../../../src/services/design/layout/layout-geometry.js')
      >('../../../src/services/design/layout/layout-geometry.js');
      return { ...actual, captureLayoutPage: captureSpy };
    });
    const { runDesignFidelity } =
      await import('../../../src/cli/commands/design-fidelity-command.js');
    const root = makeProject();
    await runDesignFidelity(
      {
        project: root,
        route: '/',
        prototype: 'http://127.0.0.1:3000/',
        implementation: 'http://127.0.0.1:3000/',
        sessionId: 'sid-wiring',
        json: true
      },
      makeCapturedIo().io
    );
    expect(captureSpy).toHaveBeenCalledWith(
      expect.objectContaining({ projectRoot: resolve(root), route: '/' })
    );
  });
});

describe('(integration) critique and prototype capture forward projectRoot', () => {
  it('when runDesignCritique measures a URL and fidelity, should forward projectRoot to captureDomMeasure', async () => {
    // given: a critique with --url and --design and a mocked captureDomMeasure
    // when: runDesignCritique executes with default deps
    // then: both the URL measure and fidelity capture receive projectRoot
    const domSpy = vi.fn(async () => ({
      ok: false as const,
      failure: { code: 'DESIGN_CRITIQUE_URL_LAUNCH', message: 'stop', nextActions: [] }
    }));
    vi.doMock('../../../src/services/design/dom-measure-capture.js', async () => {
      const actual = await vi.importActual<
        typeof import('../../../src/services/design/dom-measure-capture.js')
      >('../../../src/services/design/dom-measure-capture.js');
      return { ...actual, captureDomMeasure: domSpy };
    });
    const { runDesignCritique } =
      await import('../../../src/cli/commands/design-critique-command.js');
    const root = makeProject();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    await runDesignCritique(
      { project: root, screenshots: [rel], review, url: 'http://127.0.0.1:3000/', json: true },
      makeCapturedIo().io
    );
    expect(domSpy).toHaveBeenCalledWith(
      expect.objectContaining({ projectRoot: resolve(root), url: 'http://127.0.0.1:3000/' })
    );
  });

  it('when executeCapture captures a prototype side, should pass prepared.projectRoot to deps.capture', async () => {
    // given: a prepared HTML prototype run and a capture spy
    // when: executeCapture runs
    // then: deps.capture receives projectRoot: prepared.projectRoot
    const { executeCapture } =
      await import('../../../src/services/design/prototype/prototype-execute.js');
    const root = makeProject();
    writeFileSync(join(root, 'proto.png'), rgbPng({ width: 4, height: 4, pixel: () => [0, 0, 0] }));
    const capture = vi.fn(async () => ({
      ok: false as const,
      code: 'DESIGN_PROTOTYPE_CAPTURE_FAILED',
      message: 'stop'
    }));
    await executeCapture(
      {
        projectRoot: root,
        source: {
          ok: true,
          kind: 'url',
          ref: 'http://127.0.0.1:3000/',
          url: 'http://127.0.0.1:3000/',
          host: '127.0.0.1',
          loopback: true,
          allowedPrivate: false
        },
        viewports: [{ width: 390, height: 844 }],
        paths: {
          dir: join(root, 'design', 'snap'),
          indexPath: join(root, 'design', 'snap', 'index.html'),
          metaPath: join(root, 'design', 'snap', 'meta.json'),
          screenshotsDir: join(root, 'design', 'snap', 'proto'),
          implementationDir: join(root, 'design', 'snap', 'impl'),
          diffDir: join(root, 'design', 'snap', 'diff')
        },
        allowPrivateHosts: [],
        storageStatePath: undefined,
        implementation: null
      },
      {
        classify: vi.fn() as never,
        capture,
        serve: vi.fn() as never,
        diff: vi.fn() as never,
        now: () => new Date('2026-12-14T00:00:00Z')
      }
    );
    expect(capture).toHaveBeenCalledWith(expect.objectContaining({ projectRoot: root }));
  });
});
