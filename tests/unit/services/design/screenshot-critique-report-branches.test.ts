// tests/unit/services/design/screenshot-critique-report-branches.test.ts
//
// Edge branches of the advisory critique report Markdown renderer: ninety-line
// rendering, empty findings, the fourth direction label, measured DOM
// summaries with and without samples, visual and fidelity sections and
// limitation variants.
//
// Dimensions:
//   - render:      every conditional Markdown section shape
//   - behavior:    observation escaping and score totals
//   - a11y:        the advisory status and limitation wording stays readable
//   - integration: omitted — the renderer is pure; writer integration lives in
//                  screenshot-critique-report-writer.test.ts

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { renderCritiqueReport } from '../../../../src/services/design/screenshot-critique-report.js';
import type {
  CritiqueDirection,
  DimensionScores
} from '../../../../src/services/design/screenshot-critique-schema.js';
import {
  baseDirections,
  cleanupRoots,
  FIXED_NOW,
  matchedImage,
  measuredFidelity,
  measuredWithSamples,
  measuredWithoutSamples,
  reportContent,
  score,
  visual
} from './_critique-report-fixture.js';

declareDimensions(
  'tests/unit/services/design/screenshot-critique-report-branches.test.ts',
  ['render', 'behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'the renderer is pure; writer integration lives in the writer test file'
    }
  ]
);

afterEach(cleanupRoots);

describe('Scenario: render — Markdown sections and edge shapes', () => {
  it('when the report renders a low-scoring critique, should include both findings and observations', () => {
    // given: a report with an observation carrying a newline and a pipe
    // when: the Markdown report renders
    // then: the title, status, escaped observation, both findings and two direction sections appear
    const report = renderCritiqueReport(reportContent(), FIXED_NOW());
    expect(report).toContain('# Design critique — 2026-12-06');
    expect(report).toContain('Status: advisory, not a gate. Preset: b2b-workbench.');
    expect(report).toContain(
      '| hierarchy | 2 | 20 | 40 | Every KPI card has the same size \\| width. |'
    );
    expect(report).toContain('- Total: **43 / 100** — not yet 90.');
    expect(report).toContain('- Ninety: no.');
    expect(report).toContain('1. **hierarchy** — Top one');
    expect(report).toContain('2. **spacing** — Top two');
    expect(report).toContain('### A. Fix hierarchy (conservative)');
    expect(report).toContain('- Change: One hero KPI');
    expect(report).toContain('## Measured (DOM)');
    expect(report).toContain('- Not measured: no `--url` was supplied.');
    expect(report).not.toContain('## Visual comparison');
    expect(report).not.toContain('## Measured fidelity');
  });

  it('when the score reaches ninety, should render 90 reached, yes and keep targets', () => {
    // given: a score marked ninety with every dimension at four and no findings
    // when: the Markdown report renders
    // then: the ninety lines read reached and yes and the before/after targets say keep
    const dimensions: DimensionScores = {
      hierarchy: 4,
      spacing: 4,
      type: 4,
      color: 4,
      alignment: 4,
      density: 4,
      states: 4,
      accessibility: 4
    };
    const report = renderCritiqueReport(
      reportContent({ score: score({ dimensions, ninety: true, topFindings: [] }) }),
      FIXED_NOW()
    );
    expect(report).toContain('- Total: **92 / 100** — 90 reached.');
    expect(report).toContain('- Ninety: yes.');
    expect(report).toContain('No findings were recorded.');
    expect(report).toContain('| hierarchy | 4 | keep |');
  });

  it('when a fourth direction is present, should label it with a numeric fallback', () => {
    // given: a critique whose directions include a fourth entry
    // when: the Markdown report renders
    // then: the fourth heading uses the numeric fallback label
    const fourth: CritiqueDirection = {
      id: 'bold',
      name: 'Fourth direction',
      thesis: 'Try another path.',
      changes: ['Change D'],
      tradeoffs: ['Cost D'],
      expectedScore: '43 -> 90'
    };
    const report = renderCritiqueReport(
      reportContent({
        critique: {
          schemaVersion: 2,
          reviewedBy: 'peaks-design',
          preset: 'b2b-workbench',
          images: [],
          directions: [...baseDirections(), fourth]
        }
      }),
      FIXED_NOW()
    );
    expect(report).toContain('### 4. Fourth direction (bold) — expected 43 -> 90');
    expect(report).toContain('- Trade-off: Cost D');
  });

  it('when measured facts carry samples, should render them with n/a size fallbacks', () => {
    // given: measured facts with a contrast failure and null body/min sizes
    // when: the report renders
    // then: the escaped failure sample and n/a fallbacks appear
    const report = renderCritiqueReport(
      reportContent({ measured: measuredWithSamples() }),
      FIXED_NOW()
    );
    expect(report).toContain('- Viewport: 1280×800. Visible elements: 42.');
    expect(report).toContain('- Contrast: 2 pair(s), 1 failing (AA normal 4.5, large 3.0).');
    expect(report).toContain('body n/apx, minimum n/apx.');
    expect(report).toContain(
      '- Spacing: 2 distinct value(s); off the default-4px ladder: none (0 site(s)).'
    );
    expect(report).toContain('- Alignment: 2 distinct left edge(s).');
    expect(report).toContain('- button .primary\\|wide — 2.1:1 (needs 4.5:1), Low \\| contrast');
    expect(report).not.toContain('Unmeasured:');
  });

  it('when measured facts lack samples but carry off-scale and unmeasured notes, should render them', () => {
    // given: measured facts with off-scale spacing, unmeasured alignment and one note
    // when: the report renders
    // then: the off-scale list, not-measured alignment and unmeasured note appear
    const report = renderCritiqueReport(
      reportContent({ measured: measuredWithoutSamples() }),
      FIXED_NOW()
    );
    expect(report).toContain('body 16px, minimum 12px.');
    expect(report).toContain(
      '- Spacing: 1 distinct value(s); off the default-4px ladder: 6, 14 (2 site(s)).'
    );
    expect(report).toContain('- Alignment: not measured.');
    expect(report).not.toContain('Contrast failures:');
    expect(report).toContain('Unmeasured:');
    expect(report).toContain('- Contrast could not be measured.');
  });

  it('when measured facts are null, should still show the not-measured note', () => {
    // given: a report explicitly carrying null measured facts
    // when: the report renders
    // then: the not-measured note is present
    const report = renderCritiqueReport(reportContent({ measured: null }), FIXED_NOW());
    expect(report).toContain('- Not measured: no `--url` was supplied.');
  });

  it('when visual and fidelity sections vary, should render notes and omissions', () => {
    // given: reports with no note, a note, a null visual, measured fidelity, blocked fidelity and null fidelity
    // when: each renders
    // then: only the present sections and notes appear
    const withoutNote = renderCritiqueReport(reportContent({ visual: visual() }), FIXED_NOW());
    expect(withoutNote).toContain('## Visual comparison');
    expect(withoutNote).toContain('- Before: screens/before.png');
    expect(withoutNote).not.toContain('- Note:');
    const withNote = renderCritiqueReport(
      reportContent({ visual: visual({ note: 'Resized to match.' }) }),
      FIXED_NOW()
    );
    expect(withNote).toContain('- Note: Resized to match.');
    const noVisual = renderCritiqueReport(reportContent({ visual: null }), FIXED_NOW());
    expect(noVisual).not.toContain('## Visual comparison');
    const measuredSection = renderCritiqueReport(
      reportContent({ fidelity: measuredFidelity() }),
      FIXED_NOW()
    );
    expect(measuredSection).toContain('## Measured fidelity (pixels)');
    expect(measuredSection).toContain('- No pixel differs.');
    expect(measuredSection).toContain(
      'Advisory only: this section never changes the judged score or the verdict.'
    );
    const blockedSection = renderCritiqueReport(
      reportContent({
        fidelity: { status: 'blocked', code: 'DESIGN_DIFF_FORMAT', message: 'not a PNG' }
      }),
      FIXED_NOW()
    );
    expect(blockedSection).toContain('- Blocked: DESIGN_DIFF_FORMAT — not a PNG');
    const noFidelity = renderCritiqueReport(reportContent({ fidelity: null }), FIXED_NOW());
    expect(noFidelity).not.toContain('## Measured fidelity');
  });

  it('when limitations are empty or span two images, should render both shapes', () => {
    // given: one image with no limitations and two images with newline limitations
    // when: each report renders
    // then: the none-recorded line appears for the first and prefixed lines plus floor for the second
    const none = renderCritiqueReport(
      reportContent({ images: [matchedImage({ limitations: [] })] }),
      FIXED_NOW()
    );
    expect(none).toContain('- (none recorded)');
    const two = renderCritiqueReport(
      reportContent({
        images: [
          matchedImage({ path: 'screens/a.png', limitations: ['line one\nline two'] }),
          matchedImage({ path: 'screens/b.png', limitations: ['other view'] })
        ]
      }),
      FIXED_NOW()
    );
    expect(two).toContain('- screens/a.png: line one line two');
    expect(two).toContain('- screens/b.png: other view');
    expect(two).toContain('- Score is the floor across 2 screenshots.');
  });
});
