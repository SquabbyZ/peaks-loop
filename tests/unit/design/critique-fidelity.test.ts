// tests/unit/design/critique-fidelity.test.ts
//
// The critique's additive pixel section: render the URL at the design PNG's
// exact size through the injected capture, diff the saved screenshot, and turn
// a refused design or render into a named blocked section.
//
// Dimensions covered:
//   - behavior:    measured vs blocked, exact design viewport, no score change
//   - integration: the actual screenshot and diff PNG land on disk
//   - a11y:        every block carries a stable code and a sentence
//   - render:      omitted — the section is rendered by the HTML/Markdown views
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { rgbPng } from './_png-bytes.js';
import { measureCritiqueFidelity } from '../../../src/services/design/critique-fidelity.js';
import type {
  DomMeasureInput,
  DomMeasureResult
} from '../../../src/services/design/dom-measure-capture.js';
import { summarizeDomMeasure } from '../../../src/services/design/dom-measure.js';

declareDimensions(
  'tests/unit/design/critique-fidelity.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the section is rendered by the HTML and Markdown views' }]
);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

const FIXED_NOW = (): Date => new Date('2026-12-07T00:00:00Z');

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-critique-fidelity-'));
  roots.push(root);
  return root;
}

function design(root: string, width = 10, height = 5): string {
  writeFileSync(join(root, 'design.png'), rgbPng({ width, height, pixel: () => [255, 255, 255] }));
  return 'design.png';
}

function measurement(input: DomMeasureInput): DomMeasureResult {
  return {
    ok: true,
    measurement: summarizeDomMeasure(
      { text: [], spacing: [], leftEdges: [], elements: 1 },
      { url: input.url, viewport: input.viewport ?? { width: 1, height: 1 } }
    )
  };
}

function captureWriting(fill: number): (input: DomMeasureInput) => Promise<DomMeasureResult> {
  return async (input) => {
    if (input.screenshotPath !== undefined) {
      const viewport = input.viewport ?? { width: 10, height: 5 };
      writeFileSync(
        input.screenshotPath,
        rgbPng({
          width: viewport.width,
          height: viewport.height,
          pixel: () => [fill, fill, fill]
        })
      );
    }
    return measurement(input);
  };
}

describe('Scenario: behavior — the design size drives the render', () => {
  it('when the render matches the design, should measure an identical section', async () => {
    // given: a 10x5 white design and a capture that writes the same white page
    // when: the critique fidelity section is measured
    // then: the section is measured, identical, and uses the design viewport
    const root = makeRoot();
    const designPath = design(root);
    const seen: { input: DomMeasureInput | null } = { input: null };
    const result = await measureCritiqueFidelity({
      projectRoot: root,
      url: 'http://localhost:3000/',
      designPath,
      deps: {
        now: FIXED_NOW,
        capture: async (input) => {
          seen.input = input;
          return captureWriting(255)(input);
        }
      }
    });
    expect(result.status).toBe('measured');
    if (result.status !== 'measured') return;
    expect(result.result.diffPixels).toBe(0);
    expect(result.result.verdict).toBe('identical');
    expect(result.result.width).toBe(10);
    expect(result.result.height).toBe(5);
    expect(seen.input?.viewport).toEqual({ width: 10, height: 5 });
  });

  it('when the render drifts, should report the measured mismatch without a score', async () => {
    // given: a white design and a black rendered page
    // when: the critique fidelity section is measured
    // then: every pixel differs, and the section carries no score field
    const root = makeRoot();
    const designPath = design(root);
    const result = await measureCritiqueFidelity({
      projectRoot: root,
      url: 'http://localhost:3000/',
      designPath,
      deps: { now: FIXED_NOW, capture: captureWriting(0) }
    });
    expect(result.status).toBe('measured');
    if (result.status !== 'measured') return;
    expect(result.result.diffPixels).toBe(50);
    expect(result.result.verdict).toBe('divergent');
    expect(result).not.toHaveProperty('total');
  });
});

describe('Scenario: integration — the screenshot and diff land on disk', () => {
  it('when measurement completes, should write actual.png and diff.png under the dated folder', async () => {
    // given: a 10x5 design and a matching capture
    // when: the critique fidelity section is measured
    // then: both files exist and the section names their repo-relative paths
    const root = makeRoot();
    const designPath = design(root);
    const result = await measureCritiqueFidelity({
      projectRoot: root,
      url: 'http://localhost:3000/',
      designPath,
      deps: { now: FIXED_NOW, capture: captureWriting(255) }
    });
    expect(result.status).toBe('measured');
    if (result.status !== 'measured') return;
    expect(result.actual).toBe('design/fidelity-2026-12-07/actual.png');
    expect(result.diffImage).toBe('design/fidelity-2026-12-07/diff.png');
    expect(existsSync(join(root, result.actual))).toBe(true);
    expect(existsSync(join(root, result.diffImage))).toBe(true);
    expect(readFileSync(join(root, result.diffImage)).length).toBeGreaterThan(0);
  });
});

describe('Scenario: a11y — a failure is a named block, never a pass', () => {
  it('when the render fails, should return the capture code and message', async () => {
    // given: a capture that refuses to navigate
    // when: the critique fidelity section is measured
    // then: the section is blocked with the capture's code
    const root = makeRoot();
    const designPath = design(root);
    const result = await measureCritiqueFidelity({
      projectRoot: root,
      url: 'http://localhost:3000/',
      designPath,
      deps: {
        now: FIXED_NOW,
        capture: async () => ({
          ok: false,
          failure: {
            code: 'DESIGN_CRITIQUE_URL_NAVIGATE',
            message: 'The page could not be reached.',
            nextActions: []
          }
        })
      }
    });
    expect(result.status).toBe('blocked');
    if (result.status !== 'blocked') return;
    expect(result.code).toBe('DESIGN_CRITIQUE_URL_NAVIGATE');
    expect(result.message).toContain('could not be reached');
  });

  it('when the design file is not a PNG, should block with the format code', async () => {
    // given: a GIF masquerading as the design draft
    // when: the critique fidelity section is measured
    // then: the block names the format code and the render never runs
    const root = makeRoot();
    writeFileSync(join(root, 'design.png'), Buffer.from('GIF89a-garbage', 'ascii'));
    const result = await measureCritiqueFidelity({
      projectRoot: root,
      url: 'http://localhost:3000/',
      designPath: 'design.png',
      deps: { now: FIXED_NOW }
    });
    expect(result.status).toBe('blocked');
    if (result.status !== 'blocked') return;
    expect(result.code).toBe('DESIGN_DIFF_FORMAT');
  });
});
