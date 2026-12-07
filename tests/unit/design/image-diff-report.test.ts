// tests/unit/design/image-diff-report.test.ts
//
// The Markdown, JSON and self-contained HTML views of a measured fidelity
// diff, including the shared embed cap and the critique's blocked section.
//
// Dimensions covered:
//   - render:   the Markdown/HTML wording, data URIs and the hotspot table
//   - behavior: the serialisable JSON body and the cap decision
//   - a11y:     a blocked section is named, never rendered as a pass
//   - integration: omitted — every input here is in memory, not a file
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { rgbPng } from './_png-bytes.js';
import {
  buildFidelityEmbedding,
  renderFidelityHtmlSection,
  renderImageDiffHtml
} from '../../../src/services/design/image-diff-html.js';
import { compareImages } from '../../../src/services/design/image-diff.js';
import type { FidelitySection } from '../../../src/services/design/image-diff-model.js';
import {
  imageDiffJson,
  renderFidelityMarkdown,
  renderImageDiffMarkdown
} from '../../../src/services/design/image-diff-report.js';

declareDimensions(
  'tests/unit/design/image-diff-report.test.ts',
  ['render', 'behavior', 'a11y'],
  [{ dim: 'integration', reason: 'every input is in memory; no filesystem boundary is read' }]
);

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

const FIXED_NOW = (): Date => new Date('2026-12-07T00:00:00Z');

function page(blockX: number): Buffer {
  return rgbPng({
    width: 400,
    height: 200,
    pixel: (x, y) => {
      const inside = x >= blockX && x < blockX + 40 && y < 40;
      return inside ? [0, 0, 0] : [255, 255, 255];
    }
  });
}

function measured(): Extract<ReturnType<typeof compareImages>, { ok: true }> {
  const root = mkdtempSync(join(tmpdir(), 'peaks-diff-report-'));
  roots.push(root);
  writeFileSync(join(root, 'expected.png'), page(0));
  writeFileSync(join(root, 'actual.png'), page(50));
  const compared = compareImages({
    projectRoot: root,
    expected: 'expected.png',
    actual: 'actual.png'
  });
  if (!compared.ok) throw new Error(`expected a diff, got ${compared.code}`);
  return compared;
}

const PATHS = {
  expected: 'design/expected.png',
  actual: 'design/actual.png',
  diffImage: 'design/diff-2026-12-07/diff.png'
};

describe('Scenario: render — the Markdown and HTML reports state the measurement', () => {
  it('when the comparison differs, should write the mismatch, verdict and hotspot rows', () => {
    // given: a 4% moved-block comparison
    // when: the Markdown report renders
    // then: the mismatch, verdict, dimensions, diff path and top rows are present
    const compared = measured();
    const report = renderImageDiffMarkdown({ ...PATHS, result: compared.result, now: FIXED_NOW() });
    expect(report).toContain('# Design fidelity diff — 2026-12-07');
    expect(report).toContain('advisory, not a gate');
    expect(report).toContain('Mismatch: 4.00% (3200 / 80000 pixels)');
    expect(report).toContain('Verdict: divergent');
    expect(report).toContain('400x200');
    expect(report).toContain('design/diff-2026-12-07/diff.png');
    expect(report).toContain('| 0 | 0 | 50 | 50 | 1600 |');
  });

  it('when the comparison differs, should embed the three images in one offline HTML file', () => {
    // given: a measured comparison and its three PNG byte strings
    // when: the self-contained HTML renders
    // then: data URIs appear, the hotspot table is present and no URL is external
    const compared = measured();
    const embedding = buildFidelityEmbedding([
      { ...compared.expected, label: 'Expected' },
      { ...compared.actual, label: 'Actual' },
      { ...compared.diff, label: 'Diff', path: PATHS.diffImage }
    ]);
    const html = renderImageDiffHtml({ ...PATHS, result: compared.result, ...embedding });
    expect(html).toContain('data:image/png;base64,');
    expect(html).toContain('Top regions');
    expect(html).toContain('Mismatch: 4.00%');
    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://');
    expect(html).not.toContain('<script');
  });
});

describe('Scenario: behavior — the JSON body and the embed cap', () => {
  it('when the comparison completes, should serialise a compact advisory JSON body', () => {
    // given: a measured comparison
    // when: the JSON body is built
    // then: it is advisory, versioned, and carries the measured result without base64
    const compared = measured();
    const body = imageDiffJson({ ...PATHS, result: compared.result });
    expect(body.schemaVersion).toBe(1);
    expect(body.advisory).toBe(true);
    expect(body.diffImage).toBe(PATHS.diffImage);
    expect(JSON.stringify(body)).not.toContain('base64');
  });

  it('when the three images fit the cap, should embed all of them', () => {
    // given: three small PNGs and the default cap
    // when: the embedding is built
    // then: every image carries a data URI and there is no note
    const compared = measured();
    const embedding = buildFidelityEmbedding([
      { ...compared.expected, label: 'Expected' },
      { ...compared.actual, label: 'Actual' },
      { ...compared.diff, label: 'Diff', path: PATHS.diffImage }
    ]);
    expect(embedding.embedded).toBe(true);
    expect(embedding.note).toBeNull();
    expect(embedding.images.map((image) => image.dataUri !== null)).toEqual([true, true, true]);
  });

  it('when the three images exceed the cap, should keep paths and name the cap', () => {
    // given: the same images and a cap far below their total
    // when: the embedding is built
    // then: nothing is embedded and the note names the cap and the total
    const compared = measured();
    const embedding = buildFidelityEmbedding(
      [
        { ...compared.expected, label: 'Expected' },
        { ...compared.actual, label: 'Actual' },
        { ...compared.diff, label: 'Diff', path: PATHS.diffImage }
      ],
      10
    );
    expect(embedding.embedded).toBe(false);
    expect(embedding.images.every((image) => image.dataUri === null)).toBe(true);
    expect(embedding.note).toContain('10-byte embed cap');
  });
});

describe('Scenario: a11y — blocked and measured sections are named', () => {
  it('when fidelity is blocked, should render the code and never a pass', () => {
    // given: a blocked section
    // when: both the Markdown and HTML sections render
    // then: the code and message appear and no mismatch percentage is shown
    const section: FidelitySection = {
      status: 'blocked',
      code: 'DESIGN_CRITIQUE_URL_NAVIGATE',
      message: 'The page could not be reached.'
    };
    const markdown = renderFidelityMarkdown(section).join('\n');
    const html = renderFidelityHtmlSection(section);
    expect(markdown).toContain('Blocked: DESIGN_CRITIQUE_URL_NAVIGATE');
    expect(html).toContain('DESIGN_CRITIQUE_URL_NAVIGATE');
    expect(html).not.toContain('Mismatch:');
  });

  it('when fidelity is measured, should state that it is advisory only', () => {
    // given: a measured section
    // when: the Markdown section renders
    // then: it names the measurement and the advisory scope
    const compared = measured();
    const section: FidelitySection = {
      status: 'measured',
      ...PATHS,
      result: compared.result,
      images: [],
      embedded: false,
      note: null
    };
    const markdown = renderFidelityMarkdown(section).join('\n');
    expect(markdown).toContain('## Measured fidelity (pixels)');
    expect(markdown).toContain('Mismatch: 4.00%');
    expect(markdown).toContain('never changes the judged score');
  });
});
