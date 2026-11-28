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
import type { LayoutGeometry } from '../../../src/services/design/layout/layout-geometry.js';

declareDimensions('tests/unit/design/fidelity-sampling.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

type Sampling = { paired: number; marked: number; visible: number; note?: string };
type SamplingViewport = FidelityData['viewports'][number] & { marked: number; visible: number };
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

describe('(render) the sampling line in the artifact', () => {
  it('when only the root is marked, should write the counts and the caveat', async () => {
    // given: a prototype and implementation that mark only the root of six elements
    // when: the fidelity command writes the artifact pair
    // then: the markdown names the counts and the caveat, and the JSON carries the same record
    const root = tempProject();
    const data = await run(root, onlyRootMarked, onlyRootMarked);

    expect(data.viewports[0]?.marked).toBe(1);
    expect(data.viewports[0]?.visible).toBe(3);
    expect(data.viewports[0]?.score).toBe(1);
    expect(markdownAt(root)).toContain('sampling: paired=1 marked=1 visible=3');
    expect(markdownAt(root)).toContain(
      'sampling-note: only 1 of 3 visible objects were compared; ' +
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

    expect(data.sampling).toEqual({ paired: 3, marked: 3, visible: 3 });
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
      marked: 2,
      visible: 3,
      note: 'only 2 of 3 visible objects were compared; 2 carried a data-peaks-object marker'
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
      'only 1 of 3 visible objects were compared; 1 carried a data-peaks-object marker'
    );
    expect(process.exitCode).toBe(0);
  });
});
