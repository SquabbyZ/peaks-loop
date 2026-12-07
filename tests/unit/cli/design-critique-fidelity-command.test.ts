// tests/unit/cli/design-critique-fidelity-command.test.ts
//
// The additive `--design` slice of `peaks design critique`: a measured pixel
// section beside the judged score, a named blocked section when the render
// fails, and the requires-url refusal.
//
// Dimensions covered:
//   - render:   the Markdown/HTML reports carry the pixel section
//   - behavior: a failed render keeps the critique and emits a blocked section
//   - a11y:     a missing URL is a named refusal with exit 1
//   - integration: omitted — the fidelity artifacts on disk are covered by
//                  tests/unit/design/critique-fidelity.test.ts
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import {
  nonFrontendRoot,
  reviewDocument,
  reviewImage,
  writeReview,
  writeScreenshot
} from '../design/_critique-fixture.js';
import { rgbPng } from '../design/_png-bytes.js';
import { runDesignCritique } from '../../../src/cli/commands/design-critique-command.js';
import {
  DOM_MEASURE_VIEWPORT,
  summarizeDomMeasure
} from '../../../src/services/design/dom-measure.js';

declareDimensions(
  'tests/unit/cli/design-critique-fidelity-command.test.ts',
  ['render', 'behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason:
        'the fidelity artifacts on disk are covered by tests/unit/design/critique-fidelity.test.ts'
    }
  ]
);

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = nonFrontendRoot();
  roots.push(root);
  return root;
}

type Envelope = {
  ok: boolean;
  code?: string;
  data: { fidelity: { status: string } | null };
};

const MEASURED = summarizeDomMeasure(
  {
    text: [
      {
        selector: 'p:nth-of-type(1)',
        text: 'Quarterly report',
        color: 'rgb(128, 128, 128)',
        background: 'rgb(255, 255, 255)',
        fontSize: 16,
        fontWeight: 400,
        lineHeight: 24
      }
    ],
    spacing: [{ value: 14, count: 2 }],
    leftEdges: [0, 8],
    elements: 9
  },
  { url: 'http://localhost:3000/', viewport: DOM_MEASURE_VIEWPORT }
);

describe('Scenario: render — the reports carry the measured pixel section', () => {
  it('when --design is supplied with --url, should add the measured pixel section', async () => {
    // given: a critique, a design PNG and an injected capture that renders the same image
    // when: design critique runs with --design and --url
    // then: the envelope and both reports carry the advisory pixel section
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const design = writeScreenshot(root, 'design.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const { io, captured } = makeCapturedIo();
    await runDesignCritique(
      {
        project: root,
        screenshots: [rel],
        review,
        url: 'http://localhost:3000/',
        design,
        out: 'design/report.md',
        json: true
      },
      io,
      {
        measureUrl: async () => ({ ok: true, measurement: MEASURED }),
        fidelity: {
          capture: async (input) => {
            if (input.screenshotPath !== undefined) {
              const viewport = input.viewport ?? { width: 4, height: 3 };
              writeFileSync(
                input.screenshotPath,
                rgbPng({
                  width: viewport.width,
                  height: viewport.height,
                  pixel: () => [10, 20, 30]
                })
              );
            }
            return { ok: true, measurement: MEASURED };
          }
        }
      }
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.data.fidelity?.status).toBe('measured');
    expect(readFileSync(join(root, 'design', 'report.md'), 'utf8')).toContain(
      '## Measured fidelity (pixels)'
    );
    expect(readFileSync(join(root, 'design', 'report.html'), 'utf8')).toContain(
      'Measured fidelity (pixels)'
    );
  });
});

describe('Scenario: behavior — a render failure is a blocked section, not a pass', () => {
  it('when the fidelity render fails, should keep the critique and emit a blocked section', async () => {
    // given: a design PNG and a capture that cannot launch
    // when: design critique runs with --design and --url
    // then: the critique still succeeds and the report names the blocked code
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const design = writeScreenshot(root, 'design.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const { io, captured } = makeCapturedIo();
    await runDesignCritique(
      {
        project: root,
        screenshots: [rel],
        review,
        url: 'http://localhost:3000/',
        design,
        out: 'design/report.md',
        json: true
      },
      io,
      {
        measureUrl: async () => ({ ok: true, measurement: MEASURED }),
        fidelity: {
          capture: async () => ({
            ok: false,
            failure: {
              code: 'DESIGN_CRITIQUE_URL_LAUNCH',
              message: 'The measurement browser could not launch.',
              nextActions: []
            }
          })
        }
      }
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.data.fidelity?.status).toBe('blocked');
    expect(readFileSync(join(root, 'design', 'report.md'), 'utf8')).toContain(
      'Blocked: DESIGN_CRITIQUE_URL_LAUNCH'
    );
  });
});

describe('Scenario: a11y — a missing URL is a named refusal', () => {
  it('when --design is supplied without --url, should refuse the whole run', async () => {
    // given: a design PNG and no URL to render
    // when: design critique runs
    // then: the envelope names the requires-url code and the exit code is 1
    const root = makeRoot();
    const rel = writeScreenshot(root, 'a.png');
    const review = writeReview(root, reviewDocument([reviewImage({ path: rel })]));
    const { io, captured } = makeCapturedIo();
    await runDesignCritique(
      { project: root, screenshots: [rel], review, design: rel, json: true },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_CRITIQUE_DESIGN_REQUIRES_URL');
    expect(process.exitCode).toBe(1);
  });
});
