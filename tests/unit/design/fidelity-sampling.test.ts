// The fidelity oracle's sampling caveat. A perfect score over one paired node
// reads like a whole-page verdict, so the artifact also reports how much of the
// visible surface was compared. Dimensions:
//   - render:      the markdown and JSON sampling line;
//   - behavior:    the counts and the condition that adds the caveat;
//   - integration: the artifact write across two captures of one document;
//   - a11y:        the human-readable caveat and the unchanged exit code.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  IMPLEMENTATION_URL,
  PROTOTYPE_URL,
  SESSION,
  VIEWPORT,
  baseGeometry,
  captureBoth,
  captureIo,
  disposeProjects,
  element,
  envelopeOf,
  jsonAt,
  markdownAt,
  tempProject,
  withoutObject,
  type FidelityData
} from './_fidelity-fixtures.js';
import { runDesignFidelity } from '../../../src/cli/commands/design-fidelity-command.js';
import type { FidelityCaptureFn } from '../../../src/services/design/fidelity-oracle.js';
import type { LayoutGeometry } from '../../../src/services/design/layout/layout-geometry.js';

declareDimensions('tests/unit/design/fidelity-sampling.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

type Sampling = {
  paired: number;
  pairedVisible: number;
  marked: number;
  visible: number;
  note?: string;
};
type SamplingViewport = FidelityData['viewports'][number] & {
  pairedVisible: number;
  marked: number;
  visible: number;
};
type SamplingData = Omit<FidelityData, 'viewports'> & {
  sampling: Sampling;
  viewports: SamplingViewport[];
};

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  disposeProjects();
});

/** One marker on the root only; three child blocks are visible but unmarked. */
function onlyRootMarked(): LayoutGeometry {
  return {
    route: '/',
    viewport: VIEWPORT,
    captureVersion: '2',
    elements: [
      element({ parent: -1, tag: 'html', box: [0, 0, 390, 300] }),
      element({ parent: 0, tag: 'body', box: [0, 0, 390, 300] }),
      element({
        parent: 1,
        tag: 'section',
        box: [0, 0, 390, 300],
        text: 'Reports and body',
        object: 'root'
      }),
      element({ parent: 2, tag: 'h2', box: [16, 16, 374, 40], text: 'Reports' }),
      element({ parent: 2, tag: 'p', box: [16, 50, 374, 80], text: 'Body' }),
      element({ parent: 2, tag: 'button', box: [16, 100, 120, 140], text: 'Load more' })
    ]
  };
}

/**
 * The measured shape: five markers on four visible objects, plus one inline
 * span that carries a marker but is not a visual object.
 */
function fiveMarkersFourObjects(): LayoutGeometry {
  return {
    route: '/',
    viewport: VIEWPORT,
    captureVersion: '2',
    elements: [
      element({ parent: -1, tag: 'html', box: [0, 0, 390, 300] }),
      element({ parent: 0, tag: 'body', box: [0, 0, 390, 300] }),
      element({ parent: 1, tag: 'section', box: [0, 0, 390, 300] }),
      element({ parent: 2, tag: 'h2', box: [16, 16, 374, 40], text: 'Reports', object: 'title' }),
      element({ parent: 2, tag: 'p', box: [16, 50, 374, 80], text: 'Body', object: 'body' }),
      element({
        parent: 2,
        tag: 'button',
        box: [16, 100, 120, 140],
        text: 'Load more',
        object: 'action'
      }),
      element({ parent: 2, tag: 'img', box: [16, 150, 120, 200], object: 'logo' }),
      {
        ...element({
          parent: 2,
          tag: 'span',
          box: [130, 150, 180, 166],
          text: 'chip',
          object: 'chip'
        }),
        display: 'inline'
      }
    ]
  };
}

/**
 * Five markers, only three on visible objects: two inline spans carry markers
 * while the fourth visible object (an image) carries none.
 */
function markersMostlyOffObjects(): LayoutGeometry {
  return {
    route: '/',
    viewport: VIEWPORT,
    captureVersion: '2',
    elements: [
      element({ parent: -1, tag: 'html', box: [0, 0, 390, 300] }),
      element({ parent: 0, tag: 'body', box: [0, 0, 390, 300] }),
      element({ parent: 1, tag: 'section', box: [0, 0, 390, 300] }),
      element({ parent: 2, tag: 'h2', box: [16, 16, 374, 40], text: 'Reports', object: 'title' }),
      element({ parent: 2, tag: 'p', box: [16, 50, 374, 80], text: 'Body', object: 'body' }),
      element({
        parent: 2,
        tag: 'button',
        box: [16, 100, 120, 140],
        text: 'Load more',
        object: 'action'
      }),
      element({ parent: 2, tag: 'img', box: [16, 150, 120, 200] }),
      {
        ...element({
          parent: 2,
          tag: 'span',
          box: [130, 150, 180, 166],
          text: 'chip',
          object: 'chip'
        }),
        display: 'inline'
      },
      {
        ...element({
          parent: 2,
          tag: 'span',
          box: [130, 170, 180, 186],
          text: 'tag',
          object: 'tag'
        }),
        display: 'inline'
      }
    ]
  };
}

/**
 * Four visible objects, one marker on an object and four inline markers that
 * are not objects: five pairs but only one covered visible object.
 */
function oneObjectFourInlineMarkers(): LayoutGeometry {
  return {
    route: '/',
    viewport: VIEWPORT,
    captureVersion: '2',
    elements: [
      element({ parent: -1, tag: 'html', box: [0, 0, 390, 300] }),
      element({ parent: 0, tag: 'body', box: [0, 0, 390, 300] }),
      element({ parent: 1, tag: 'section', box: [0, 0, 390, 300] }),
      element({ parent: 2, tag: 'h2', box: [16, 16, 374, 40], text: 'Reports', object: 'title' }),
      element({ parent: 2, tag: 'p', box: [16, 50, 374, 80], text: 'Body' }),
      element({ parent: 2, tag: 'button', box: [16, 100, 120, 140], text: 'Load more' }),
      element({ parent: 2, tag: 'img', box: [16, 150, 120, 200] }),
      {
        ...element({ parent: 2, tag: 'span', box: [16, 210, 80, 226], text: 'a', object: 'a' }),
        display: 'inline'
      },
      {
        ...element({ parent: 2, tag: 'span', box: [86, 210, 150, 226], text: 'b', object: 'b' }),
        display: 'inline'
      },
      {
        ...element({ parent: 2, tag: 'span', box: [16, 230, 80, 246], text: 'c', object: 'c' }),
        display: 'inline'
      },
      {
        ...element({ parent: 2, tag: 'span', box: [86, 230, 150, 246], text: 'd', object: 'd' }),
        display: 'inline'
      }
    ]
  };
}

/** A seam that answers each capture with the geometry registered for its width. */
function captureByWidth(byWidth: ReadonlyMap<number, () => LayoutGeometry>): FidelityCaptureFn {
  return async (input) => {
    const geometry = (byWidth.get(input.viewport.width) ?? baseGeometry)();
    return {
      ok: true,
      page: {
        geometry: { ...geometry, route: input.route, viewport: input.viewport },
        html: ''
      }
    };
  };
}

function options(root: string): Parameters<typeof runDesignFidelity>[0] {
  return {
    project: root,
    route: '/',
    prototype: PROTOTYPE_URL,
    implementation: IMPLEMENTATION_URL,
    viewport: '390x844',
    json: true,
    sessionId: SESSION
  };
}

async function run(
  root: string,
  prototype: () => LayoutGeometry,
  implementation: () => LayoutGeometry
): Promise<SamplingData> {
  const io = captureIo();
  await runDesignFidelity(
    options(root),
    io.io,
    captureBoth(IMPLEMENTATION_URL, prototype, implementation).capture
  );
  return envelopeOf(io.out()).data as SamplingData;
}

async function runAcross(
  root: string,
  viewports: string,
  capture: FidelityCaptureFn
): Promise<SamplingData> {
  const io = captureIo();
  await runDesignFidelity({ ...options(root), viewport: viewports }, io.io, capture);
  return envelopeOf(io.out()).data as SamplingData;
}

describe('(render) the sampling line in the artifact', () => {
  it('when only the root is marked, should write the counts and the caveat', async () => {
    // given: a prototype and implementation that mark only the root of six elements
    // when: the fidelity command writes the artifact pair
    // then: the markdown names the counts and the caveat, and the JSON carries the same record
    const root = tempProject();
    const data = await run(root, onlyRootMarked, onlyRootMarked);

    expect(data.viewports[0]?.marked).toBe(1);
    expect(data.viewports[0]?.visible).toBe(3);
    expect(data.viewports[0]?.pairedVisible).toBe(0);
    expect(data.viewports[0]?.score).toBe(1);
    expect(markdownAt(root)).toContain('sampling: paired=1 pairedVisible=0 marked=1 visible=3');
    expect(markdownAt(root)).toContain(
      'sampling-note: only 0 of 3 visible objects were compared; ' +
        '1 carried a data-peaks-object marker'
    );
    expect(jsonAt(root).sampling).toEqual(data.sampling);
  });
});

describe('(behavior) the counts and the caveat condition', () => {
  it('when every visible object is marked, should omit the caveat', async () => {
    // given: a page whose three visible objects all carry a marker
    // when: the fidelity command compares it with itself
    // then: paired equals visible and no caveat is written
    const root = tempProject();
    const data = await run(root, baseGeometry, baseGeometry);

    expect(data.sampling).toEqual({ paired: 3, pairedVisible: 3, marked: 3, visible: 3 });
    expect('note' in data.sampling).toBe(false);
    expect(markdownAt(root)).not.toContain('sampling-note');
  });

  it('when one marked object is missing, should keep the fail and still report partial sampling', async () => {
    // given: a prototype with three markers and an implementation missing one
    // when: the fidelity command runs
    // then: the original fail survives and the caveat names the remaining coverage
    const root = tempProject();
    const data = await run(root, baseGeometry, () => withoutObject(baseGeometry(), 'body'));

    expect(data.verdict).toBe('fail');
    expect(data.viewports[0]?.missing).toBe(1);
    expect(data.sampling).toEqual({
      paired: 2,
      pairedVisible: 2,
      marked: 2,
      visible: 3,
      note: 'only 2 of 3 visible objects were compared; 2 carried a data-peaks-object marker'
    });
  });

  it('when five markers sit on four visible objects, should keep pairedVisible within visible', async () => {
    // given: five marked elements of which one inline span is not a visual object
    // when: the fidelity command compares the page with itself
    // then: paired exceeds visible while pairedVisible equals the four objects and the verdict stays pass
    const root = tempProject();
    const data = await run(root, fiveMarkersFourObjects, fiveMarkersFourObjects);
    const viewport = data.viewports[0];

    expect(viewport?.paired).toBe(5);
    expect(viewport?.marked).toBe(5);
    expect(viewport?.visible).toBe(4);
    expect(viewport?.pairedVisible).toBe(4);
    expect(viewport?.pairedVisible ?? Infinity).toBeLessThanOrEqual(viewport?.visible ?? 0);
    expect(data.sampling).toEqual({ paired: 5, pairedVisible: 4, marked: 5, visible: 4 });
    expect(data.verdict).toBe('pass');
    expect(markdownAt(root)).toContain('sampling: paired=5 pairedVisible=4 marked=5 visible=4');
    expect(markdownAt(root)).toContain('role=1 paired=5 pairedVisible=4 marked=5 visible=4');
  });

  it('when most markers sit on non-objects, should caveat the visible objects compared', async () => {
    // given: five marked elements of which only three are visible objects
    // when: the fidelity command compares the page with itself
    // then: the caveat appears and counts three of four visible objects, not the five markers
    const root = tempProject();
    const data = await run(root, markersMostlyOffObjects, markersMostlyOffObjects);

    expect(data.viewports[0]?.paired).toBe(5);
    expect(data.viewports[0]?.pairedVisible).toBe(3);
    expect(data.viewports[0]?.visible).toBe(4);
    expect(data.sampling.note).toBe(
      'only 3 of 4 visible objects were compared; 5 carried a data-peaks-object marker'
    );
    expect(data.verdict).toBe('pass');
  });

  it('when raw pairing and pairedVisible rank two viewports oppositely, should sample the pairedVisible worst', async () => {
    // given: at 390x844 one of four objects is covered while at 834x1112 all three are
    // when: the fidelity command scores both viewports
    // then: sampling comes from 390x844, the viewport the raw pairing ratio would have skipped
    const root = tempProject();
    const capture = captureByWidth(
      new Map([
        [390, oneObjectFourInlineMarkers],
        [834, baseGeometry]
      ])
    );
    const data = await runAcross(root, '390x844,834x1112', capture);

    expect(data.viewports).toHaveLength(2);
    expect(data.sampling).toEqual({
      paired: 5,
      pairedVisible: 1,
      marked: 5,
      visible: 4,
      note: 'only 1 of 4 visible objects were compared; 5 carried a data-peaks-object marker'
    });
  });
});

describe('(integration) two captures of one document', () => {
  it('when the same document is captured twice, should keep sampling and the prototype sha256 unchanged', async () => {
    // given: one prototype and one implementation run twice in the same session
    // when: the second run reads the first run's recorded binding
    // then: the sampling record and the prototype sha256 are identical
    const root = tempProject();
    const first = await run(root, onlyRootMarked, onlyRootMarked);
    const second = await run(root, onlyRootMarked, onlyRootMarked);

    expect(second.sampling).toEqual(first.sampling);
    expect(second.prototype?.sha256).toBe(first.prototype?.sha256);
  });
});

describe('(a11y) the human-readable caveat and the exit code', () => {
  it('when coverage is partial, should keep the pass and exit zero', async () => {
    // given: a page whose only paired object is its marked root
    // when: the fidelity command completes
    // then: the envelope states the caveat in plain words and the run still exits zero
    const root = tempProject();
    const data = await run(root, onlyRootMarked, onlyRootMarked);

    expect(data.verdict).toBe('pass');
    expect(data.sampling.note).toBe(
      'only 0 of 3 visible objects were compared; 1 carried a data-peaks-object marker'
    );
    expect(process.exitCode).toBe(0);
  });
});
