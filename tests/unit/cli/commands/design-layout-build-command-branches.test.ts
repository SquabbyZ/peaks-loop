// tests/unit/cli/commands/design-layout-build-command-branches.test.ts
//
// Branch coverage for `peaks design layout build`: every buildOne refusal
// (serialize, size, round trip, density), the write-batch refusal, the
// all-states coverage and design-root warnings, the invalid viewport guard,
// the options.app trust branch and the default capture factory.
//
// Dimensions covered: behavior, render, integration, a11y.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  disposeProjects,
  FIXTURES,
  geometryOf,
  tempProject
} from '../../design/_layout-graph-fixtures.js';
import type {
  LayoutGeometry,
  LayoutPageResult,
  Viewport
} from '../../../../src/services/design/layout/layout-geometry.js';
import { graphRoot, routeSlug } from '../../../../src/services/design/layout/layout-graph-store.js';

const captureControl = vi.hoisted(() => ({
  result: null as LayoutPageResult | null,
  calls: 0
}));

vi.mock('../../../../src/services/design/layout/layout-geometry.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/design/layout/layout-geometry.js')
    >();
  return {
    ...actual,
    captureLayoutPage: async (): Promise<LayoutPageResult> => {
      captureControl.calls += 1;
      if (captureControl.result !== null) return captureControl.result;
      return { ok: false, reason: 'no browser in the unit test' };
    }
  };
});

import { runDesignLayoutBuild } from '../../../../src/cli/commands/design-layout-build-command.js';

declareDimensions('tests/unit/cli/commands/design-layout-build-command-branches.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
};

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  captureControl.result = null;
  captureControl.calls = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  captureControl.result = null;
  captureControl.calls = 0;
  disposeProjects();
});

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

function alignedHtml(): string {
  return readFileSync(join(FIXTURES, 'aligned.html'), 'utf8');
}

type CaptureInput = { route: string; url: string; viewport: Viewport };

function captureOf(geometry: LayoutGeometry, html: string) {
  return async (input: CaptureInput): Promise<LayoutPageResult> => ({
    ok: true,
    page: {
      geometry: { ...geometry, route: input.route, viewport: input.viewport },
      html
    }
  });
}

const LOOPBACK = 'http://127.0.0.1:3000/';

describe('(behavior) buildOne refusals reach the command envelope', () => {
  it('when the viewport option is malformed, should refuse DESIGN_LAYOUT_VIEWPORT_INVALID', async () => {
    // given: a malformed --viewport value
    // when: the build runs through runDesignLayoutBuild
    // then: it refuses with exit 2 before any capture or write
    const root = tempProject();
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutBuild(
      { project: root, route: '/', url: LOOPBACK, viewport: 'bad', json: true },
      io
    );
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_LAYOUT_VIEWPORT_INVALID');
    expect(envelope.message).toBe('viewport must be WxH');
    expect(process.exitCode).toBe(2);
  });

  it('when the route holds whitespace, should refuse DESIGN_LAYOUT_SERIALIZE_FAILED', async () => {
    // given: a capture whose route contains a space
    // when: the build tries to serialize the entry
    // then: the serialize refusal is reported and nothing is indexed
    const root = tempProject();
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutBuild(
      { project: root, route: '/a b', url: LOOPBACK, json: true },
      io,
      captureOf(geometryOf('aligned'), alignedHtml())
    );
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_LAYOUT_SERIALIZE_FAILED');
    expect(envelope.message).toContain('route is empty or holds whitespace');
    expect(existsSync(join(graphRoot(root), 'index.txt'))).toBe(false);
  });

  it('when the entry text exceeds the byte bound, should refuse DESIGN_LAYOUT_ENTRY_TOO_LARGE', async () => {
    // given: a measured page whose heading text fills more than eight kilobytes
    // when: the build serializes and measures the entry
    // then: the size refusal names the bound and no entry is written
    const root = tempProject();
    const geometry = geometryOf('aligned');
    const large = 'x'.repeat(9000);
    for (const element of geometry.elements) {
      if (element.tag === 'h2') {
        element.ownText = large;
        element.text = large;
      }
    }
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutBuild(
      { project: root, route: '/', url: LOOPBACK, json: true },
      io,
      captureOf(geometry, alignedHtml())
    );
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_LAYOUT_ENTRY_TOO_LARGE');
    expect(String(envelope.message)).toContain('over the 8192-byte bound');
    expect(existsSync(join(graphRoot(root), 'index.txt'))).toBe(false);
  });

  it('when the page text carries a line break, should refuse DESIGN_LAYOUT_ROUNDTRIP_FAILED', async () => {
    // given: a heading whose measured text contains a newline the preview collapses
    // when: the build verifies the round trip
    // then: the mismatch is refused instead of stored as an entry
    const root = tempProject();
    const geometry = geometryOf('aligned');
    for (const element of geometry.elements) {
      if (element.tag === 'h2') {
        element.ownText = 'Quarterly\nreport';
        element.text = 'Quarterly\nreport';
        break;
      }
    }
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutBuild(
      { project: root, route: '/', url: LOOPBACK, json: true },
      io,
      captureOf(geometry, alignedHtml())
    );
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_LAYOUT_ROUNDTRIP_FAILED');
    expect(String(envelope.message)).toContain('node');
    expect(process.exitCode).toBe(1);
  });

  it('when the rendered HTML is shorter than the graph, should refuse DESIGN_LAYOUT_NOT_DENSER', async () => {
    // given: a capture whose HTML is empty
    // when: the build compares token density
    // then: the density refusal prevents storing a non-compressing entry
    const root = tempProject();
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutBuild(
      { project: root, route: '/', url: LOOPBACK, json: true },
      io,
      captureOf(geometryOf('aligned'), '')
    );
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_LAYOUT_NOT_DENSER');
    expect(String(envelope.message)).toContain('estimated tokens against');
    expect(existsSync(join(graphRoot(root), 'index.txt'))).toBe(false);
  });

  it('when the capture throws, should report DESIGN_LAYOUT_CAPTURE_FAILED with its message', async () => {
    // given: an injected capture that throws a plain Error
    // when: the build runs on a loopback URL
    // then: the catch turns it into the capture failure envelope and writes nothing
    const root = tempProject();
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutBuild(
      { project: root, route: '/', url: LOOPBACK, json: true },
      io,
      async () => {
        throw new Error('capture crashed');
      }
    );
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_LAYOUT_CAPTURE_FAILED');
    expect(envelope.message).toBe('capture crashed');
    expect(existsSync(join(graphRoot(root), 'index.txt'))).toBe(false);
  });
});

describe('(integration) write and all-states branches', () => {
  it('when the index path blocks the batch write, should report DESIGN_LAYOUT_WRITE_FAILED', async () => {
    // given: a directory occupying the graph index file path
    // when: a valid single build writes its batch
    // then: the write refusal names the route and exits 1
    const root = tempProject();
    mkdirSync(join(graphRoot(root), 'index.txt', 'nested'), { recursive: true });
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutBuild(
      { project: root, route: '/', url: LOOPBACK, json: true },
      io,
      captureOf(geometryOf('aligned'), alignedHtml())
    );
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_LAYOUT_WRITE_FAILED');
    expect(envelope.data).toEqual({ route: '/' });
    expect(process.exitCode).toBe(1);
  });

  it('when all states run with an app root and blocked side files, should warn for both', async () => {
    // given: an app-root token contract, one declared state and blocked coverage and root files
    // when: the all-states build runs
    // then: both non-fatal warnings are reported while the entries still land
    const root = tempProject();
    const appDesign = join(root, 'web', 'design');
    mkdirSync(appDesign, { recursive: true });
    copyFileSync(join(root, 'design', 'tokens.json'), join(appDesign, 'tokens.json'));
    writeFileSync(
      join(appDesign, 'layout-states.json'),
      JSON.stringify({ routes: { '/': { default: { url: '/' } } } }),
      'utf8'
    );
    mkdirSync(join(graphRoot(root), routeSlug('/'), 'coverage.json', 'nested'), {
      recursive: true
    });
    mkdirSync(join(graphRoot(root), 'design-root.txt', 'nested'), { recursive: true });
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutBuild(
      {
        project: root,
        app: 'web',
        route: '/',
        url: LOOPBACK,
        allStates: true,
        json: true
      },
      io,
      captureOf(geometryOf('aligned'), alignedHtml())
    );
    const envelope = envelopeOf(captured);
    const data = envelope.data as {
      entries: unknown[];
      coverage: { complete: boolean; completeKeys: number; expectedKeys: number };
    };
    expect(envelope.ok).toBe(true);
    expect(data.entries).toHaveLength(3);
    expect(data.coverage).toMatchObject({ complete: false, completeKeys: 3, expectedKeys: 12 });
    expect(envelope.warnings).toEqual([
      expect.stringContaining('coverage record could not be written'),
      expect.stringContaining('design root could not be recorded')
    ]);
    expect(process.exitCode).toBe(0);
  });
});

describe('(render) the default capture factory', () => {
  it('when no capture is injected, should call captureLayoutPage and store the entry', async () => {
    // given: a mocked captureLayoutPage returning the aligned fixture page
    // when: the build runs without an explicit capture
    // then: the default factory is invoked once and the envelope reports one entry
    const root = tempProject();
    captureControl.result = {
      ok: true,
      page: {
        geometry: { ...geometryOf('aligned'), route: '/', viewport: { width: 390, height: 844 } },
        html: alignedHtml()
      }
    };
    const { io, captured } = makeCapturedIo();
    await runDesignLayoutBuild({ project: root, route: '/', url: LOOPBACK, json: true }, io);
    const envelope = envelopeOf(captured);
    const data = envelope.data as { entries: unknown[] };
    expect(captureControl.calls).toBe(1);
    expect(envelope.ok).toBe(true);
    expect(data.entries).toHaveLength(1);
    expect(process.exitCode).toBe(0);
  });
});
