// tests/unit/cli/commands/design-layout-read-command-branches.test.ts
//
// Branch coverage for `peaks design layout read` and `design layout rebuild`:
// the request fields, selection and capture refusals, the current/unverified
// fragment warnings, the preview-roundtrip/build/marker refusals, the write
// failure, and default vs explicit preview output paths.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  disposeProjects,
  entryOf,
  geometryOf,
  tempProject,
  TOKENS
} from '../../design/_layout-graph-fixtures.js';
import { buildLayoutIndex } from '../../../../src/services/design/layout/layout-align.js';
import { buildLayoutEntry } from '../../../../src/services/design/layout/layout-graph.js';
import {
  graphRoot,
  routeSlug,
  writeEntry
} from '../../../../src/services/design/layout/layout-graph-store.js';

const control = vi.hoisted(() => ({
  verifyOk: false,
  rebuildFail: false,
  markerMissing: false
}));

vi.mock('../../../../src/services/design/layout/layout-preview.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/design/layout/layout-preview.js')
    >();
  return {
    ...actual,
    rebuildHtml: (entry: Parameters<typeof actual.rebuildHtml>[0]) => {
      if (control.rebuildFail) return { ok: false as const, reason: 'mocked rebuild failure' };
      const result = actual.rebuildHtml(entry);
      if (control.markerMissing && result.ok) {
        return { ok: true as const, html: '<html><body>unmarked</body></html>' };
      }
      return result;
    }
  };
});

vi.mock('../../../../src/services/design/layout/layout-roundtrip.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/design/layout/layout-roundtrip.js')
    >();
  return {
    ...actual,
    verifyRoundTrip: (entry: Parameters<typeof actual.verifyRoundTrip>[0]) => {
      if (control.verifyOk) {
        return { ok: true as const, nodes: entry.nodes.length, anchors: entry.anchors.length };
      }
      return actual.verifyRoundTrip(entry);
    }
  };
});

import {
  runDesignLayoutRead,
  runDesignLayoutRebuild
} from '../../../../src/cli/commands/design-layout-read-command.js';

declareDimensions('tests/unit/cli/commands/design-layout-read-command-branches.test.ts', [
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
  nextActions: string[];
};

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.verifyOk = false;
  control.rebuildFail = false;
  control.markerMissing = false;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.verifyOk = false;
  control.rebuildFail = false;
  control.markerMissing = false;
  disposeProjects();
});

function seedProject(): string {
  const root = tempProject();
  const written = writeEntry(root, entryOf('aligned'));
  if (!written.ok) throw new Error(written.reason);
  return root;
}

function writeAlignedCapture(root: string): string {
  const file = join(root, 'aligned-capture.json');
  writeFileSync(file, JSON.stringify(geometryOf('aligned')), 'utf8');
  return file;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

async function readOnce(
  options: Parameters<typeof runDesignLayoutRead>[0]
): Promise<{ io: ReturnType<typeof makeCapturedIo>['io']; captured: CapturedIo }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  runDesignLayoutRead(options, io);
  return { io, captured };
}

function rebuildOnce(options: Parameters<typeof runDesignLayoutRebuild>[0]): CapturedIo {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  runDesignLayoutRebuild(options, io);
  return captured;
}

describe('(render) read request variants and warnings', () => {
  it('when question, object and edge are supplied, should build every slice request shape', async () => {
    // given: a seeded project with a current capture and each request field
    // when: layout read runs with question, object, left, top and an unsupported edge
    // then: every variant returns a current fragment and the unsupported edge falls back
    const root = seedProject();
    const capture = writeAlignedCapture(root);
    const objectId = entryOf('aligned').nodes.find((node) => node.kind === 'object')?.id;
    if (objectId === undefined) throw new Error('fixture has no object node');
    const variants: Array<Parameters<typeof runDesignLayoutRead>[0]> = [
      { project: root, route: '/', question: 'which spacing tokens?', capture, json: true },
      { project: root, route: '/', object: objectId, capture, json: true },
      { project: root, route: '/', edge: 'left', capture, json: true },
      { project: root, route: '/', edge: 'top', capture, json: true },
      { project: root, route: '/', edge: 'bottom', capture, json: true }
    ];
    for (const options of variants) {
      const { captured } = await readOnce(options);
      const envelope = envelopeOf(captured);
      expect(envelope.ok).toBe(true);
      expect(envelope.command).toBe('design.layout.read');
      expect(envelope.data.status).toBe('current');
      expect(envelope.warnings).toEqual([]);
      expect(String(envelope.data.fragment)).toContain('status=current');
    }
  });

  it('when no capture is supplied, should mark the read unverified with a warning', async () => {
    // given: a seeded project without a measured capture document
    // when: layout read runs in JSON mode
    // then: the fragment is unverified and the warning says it is not current evidence
    const root = seedProject();
    const { captured } = await readOnce({ project: root, route: '/', json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.status).toBe('unverified');
    expect(envelope.warnings).toHaveLength(1);
    expect(envelope.warnings[0]).toContain('not current evidence');
    expect(process.exitCode).toBe(0);
  });
});

describe('(a11y) read selection and capture refusals', () => {
  it('when the route has no entry, should refuse DESIGN_LAYOUT_ENTRY_MISSING', async () => {
    // given: an empty project with no layout entries
    // when: layout read runs in JSON mode
    // then: the selection refusal is printed and exits 2
    const root = tempProject();
    const { captured } = await readOnce({ project: root, route: '/', json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_LAYOUT_ENTRY_MISSING');
    expect(process.exitCode).toBe(2);
  });

  it('when the capture file is not JSON, should refuse DESIGN_LAYOUT_CAPTURE_INVALID', async () => {
    // given: a seeded project and a capture path holding invalid JSON
    // when: layout read runs with that capture
    // then: the capture refusal names the read problem and exits 2
    const root = seedProject();
    const bad = join(root, 'bad-capture.json');
    writeFileSync(bad, '{ not json', 'utf8');
    const { captured } = await readOnce({ project: root, route: '/', capture: bad, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_LAYOUT_CAPTURE_INVALID');
    expect(String(envelope.message)).toContain('could not be read');
    expect(process.exitCode).toBe(2);
  });
});

describe('(integration) rebuild refusals and output paths', () => {
  it('when no --out is supplied, should write the preview under the route preview folder', () => {
    // given: a seeded project and no explicit output path
    // when: layout rebuild runs in JSON mode
    // then: the preview lands at the state and viewport path and reports its digest
    const root = seedProject();
    const captured = rebuildOnce({ project: root, route: '/', json: true });
    const envelope = envelopeOf(captured);
    const expected = join(graphRoot(root), routeSlug('/'), 'preview', 'default@390x844.html');
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('design.layout.rebuild');
    expect(envelope.data.path).toBe(expected);
    expect(String(envelope.data.sha256)).toMatch(/^[0-9a-f]{64}$/);
    expect(existsSync(expected)).toBe(true);
  });

  it('when the preview path cannot be written, should report DESIGN_LAYOUT_WRITE_FAILED', () => {
    // given: an --out path whose parent component is an existing file
    // when: layout rebuild runs in JSON mode
    // then: the write refusal names the route and exits 1
    const root = seedProject();
    const blocker = join(root, 'blocker');
    writeFileSync(blocker, 'x', 'utf8');
    const captured = rebuildOnce({
      project: root,
      route: '/',
      out: join(blocker, 'preview.html'),
      json: true
    });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_LAYOUT_WRITE_FAILED');
    expect(envelope.data).toEqual({ route: '/' });
    expect(process.exitCode).toBe(1);
    expect(existsSync(join(blocker, 'preview.html'))).toBe(false);
  });

  it('when the stored entry text loses its line break on rebuild, should refuse the round trip', () => {
    // given: a stored entry whose heading text contains a newline
    // when: layout rebuild verifies the round trip
    // then: the round-trip refusal is printed and no preview is written
    const root = tempProject();
    const geometry = geometryOf('aligned');
    for (const element of geometry.elements) {
      if (element.tag === 'h2') {
        element.ownText = 'Quarterly\nreport';
        element.text = 'Quarterly\nreport';
        break;
      }
    }
    const entry = buildLayoutEntry({
      index: buildLayoutIndex({ geometry, spacingTokens: TOKENS }),
      geometry,
      state: 'default',
      tokens: TOKENS
    });
    const written = writeEntry(root, entry);
    if (!written.ok) throw new Error(written.reason);
    const out = join(root, 'never-preview.html');
    const captured = rebuildOnce({ project: root, route: '/', out, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_LAYOUT_ROUNDTRIP_FAILED');
    expect(envelope.data).toEqual({ route: '/' });
    expect(process.exitCode).toBe(2);
    expect(existsSync(out)).toBe(false);
  });

  it('when the preview rebuild reports a failure, should report DESIGN_LAYOUT_REBUILD_FAILED', () => {
    // given: a verified entry whose HTML rebuild refuses under the controlled boundary
    // when: layout rebuild runs in JSON mode
    // then: the rebuild refusal is printed and exits 1 without writing
    const root = seedProject();
    control.verifyOk = true;
    control.rebuildFail = true;
    const out = join(root, 'never-rebuilt.html');
    const captured = rebuildOnce({ project: root, route: '/', out, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_LAYOUT_REBUILD_FAILED');
    expect(envelope.message).toBe('mocked rebuild failure');
    expect(process.exitCode).toBe(1);
    expect(existsSync(out)).toBe(false);
  });

  it('when the rebuilt HTML loses its preview marker, should report DESIGN_LAYOUT_PREVIEW_UNMARKED', () => {
    // given: a verified entry whose rebuilt HTML lacks the preview marker
    // when: layout rebuild runs in JSON mode
    // then: the marker refusal is printed and exits 1 without writing
    const root = seedProject();
    control.verifyOk = true;
    control.markerMissing = true;
    const out = join(root, 'never-marked.html');
    const captured = rebuildOnce({ project: root, route: '/', out, json: true });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_LAYOUT_PREVIEW_UNMARKED');
    expect(envelope.message).toBe('the preview lost its direction-preview marker');
    expect(process.exitCode).toBe(1);
    expect(existsSync(out)).toBe(false);
  });
});
