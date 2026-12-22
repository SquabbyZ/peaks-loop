// tests/unit/services/design/screenshot-critique-html.test.ts
//
// Branch coverage for the self-contained advisory critique HTML renderer:
// score table escaping, empty and populated findings, the fourth direction
// label fallback, before/after targets, measured DOM summaries, visual figures
// with and without data URIs, fidelity sections and limitation variants.
//
// Dimensions:
//   - render:      every conditional HTML section shape
//   - behavior:    escaping, totals, ninety state and observation collapsing
//   - a11y:        the advisory status line and limitation wording stay readable
//   - integration: omitted — the renderer is pure and reads no filesystem

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { renderCritiqueHtml } from '../../../../src/services/design/screenshot-critique-html.js';
import type {
  CritiqueDirection,
  DimensionScores
} from '../../../../src/services/design/screenshot-critique-schema.js';
import {
  baseDirections,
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
  'tests/unit/services/design/screenshot-critique-html.test.ts',
  ['render', 'behavior', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'the HTML renderer is pure; file writing lives in the report writer test'
    }
  ]
);

const ALL_FOURS: DimensionScores = {
  hierarchy: 4,
  spacing: 4,
  type: 4,
  color: 4,
  alignment: 4,
  density: 4,
  states: 4,
  accessibility: 4
};

describe('Scenario: render — the HTML critique document', () => {
  it('when a low-scoring critique renders, should include escaped status, tables, findings and directions', () => {
    // given: a critique with special characters in observations and findings
    // when: the HTML document renders
    // then: the header, score table, findings, directions and before/after rows appear escaped
    const content = reportContent({
      images: [
        matchedImage({
          findings: [
            {
              dimension: 'hierarchy',
              observation: 'A & <b> "x"\nnext',
              why: 'why & <i>',
              evidence: 'ev "q"'
            }
          ]
        })
      ],
      score: score({
        topFindings: [
          {
            dimension: 'spacing',
            observation: 'O <1>',
            why: 'W & "2"',
            evidence: 'E > 3',
            priority: 30
          }
        ]
      })
    });
    const html = renderCritiqueHtml(content, FIXED_NOW());
    expect(html).toContain('<title>Design critique — 2026-12-06</title>');
    expect(html).toContain(
      'Advisory, not a gate. Preset: b2b-workbench. Reviewed by: peaks-design.'
    );
    expect(html).toContain('<p class="total">43 / 100 <span>not yet 90</span></p>');
    expect(html).toContain(
      '<tr><th scope="row">hierarchy</th><td class="num">2</td><td class="num">20</td>' +
        '<td class="num">40</td><td>A &amp; &lt;b&gt; &quot;x&quot; next</td></tr>'
    );
    expect(html).toContain(
      '<li><strong>spacing</strong> — O &lt;1&gt;<p class="meta">Why: W &amp; &quot;2&quot;' +
        '<br>Evidence: E &gt; 3</p></li>'
    );
    expect(html).toContain('<h3>A. Fix hierarchy (conservative) — expected 43 -&gt; 62</h3>');
    expect(html).toContain('<li>Change: One hero KPI</li>');
    expect(html).toContain('<li>Trade-off: Low risk</li>');
    expect(html).toContain(
      '<tr><th scope="row">hierarchy</th><td class="num">2</td><td>4</td></tr>'
    );
    expect(html).toContain('<p>Not measured: no <code>--url</code> was supplied.</p>');
    expect(html).toContain('<li>Single desktop screenshot; no phone view.</li>');
    expect(html).not.toContain('Measured fidelity');
  });

  it('when the score reaches ninety, should render reached, keep targets and a fourth numeric direction label', () => {
    // given: a top score with no findings, all fours, and a fourth direction
    // when: the HTML document renders
    // then: the ninety span, keep targets, no-findings line and numeric label appear
    const fourth: CritiqueDirection = {
      id: 'bold',
      name: 'Fourth direction',
      thesis: 'Try another path.',
      changes: ['Change D'],
      tradeoffs: ['Cost D'],
      expectedScore: '92 -> 100'
    };
    const html = renderCritiqueHtml(
      reportContent({
        critique: {
          schemaVersion: 2,
          reviewedBy: 'peaks-design',
          preset: 'b2b-workbench',
          images: [],
          directions: [...baseDirections(), fourth]
        },
        images: [matchedImage({ limitations: [] })],
        score: score({ dimensions: ALL_FOURS, ninety: true, topFindings: [] })
      }),
      FIXED_NOW()
    );
    expect(html).toContain('<span>90 reached</span>');
    expect(html).toContain('<p>No findings were recorded.</p>');
    expect(html).toContain(
      '<tr><th scope="row">hierarchy</th><td class="num">4</td><td>keep</td></tr>'
    );
    expect(html).toContain('B. Rework architecture (balanced) — expected 43 -&gt; 78');
    expect(html).toContain('C. Change direction (bold) — expected 43 -&gt; 86');
    expect(html).toContain('4. Fourth direction (bold) — expected 92 -&gt; 100');
    expect(html).toContain('<li>(none recorded)</li>');
  });

  it('when several screenshots carry limitations, should list each with its path and the floor rule', () => {
    // given: two images each with a limitation
    // when: the HTML document renders
    // then: both path-prefixed limitations and the floor sentence appear
    const html = renderCritiqueHtml(
      reportContent({
        images: [
          matchedImage({ path: 'screens/a.png', limitations: ['line one\nline two'] }),
          matchedImage({ path: 'screens/b.png', limitations: ['other view'] })
        ]
      }),
      FIXED_NOW()
    );
    expect(html).toContain('<li>screens/a.png: line one line two</li>');
    expect(html).toContain('<li>screens/b.png: other view</li>');
    expect(html).toContain('<li>Score is the floor across 2 screenshots.</li>');
  });
});

describe('Scenario: render — measured DOM and fidelity sections', () => {
  it('when measured facts carry samples, should render null fallbacks and none off-scale', () => {
    // given: measured facts with null body/min sizes, no off-scale values and measured alignment
    // when: the HTML document renders
    // then: the n/a sizes, none off-scale and distinct edge counts appear
    const html = renderCritiqueHtml(
      reportContent({ measured: measuredWithSamples() }),
      FIXED_NOW()
    );
    expect(html).toContain('Viewport 1280×800; 42 visible element(s).');
    expect(html).toContain('body n/apx, minimum n/apx.');
    expect(html).toContain('off the default-4px ladder: none (0 site(s)).');
    expect(html).toContain('Alignment: 2 distinct left edge(s).');
    expect(html).not.toContain('Unmeasured:');
  });

  it('when measured facts lack samples but carry off-scale and unmeasured notes, should render them', () => {
    // given: measured facts with numeric sizes, off-scale values, unmeasured alignment and one note
    // when: the HTML document renders
    // then: the numbers, off-scale list, not-measured alignment and unmeasured list appear
    const html = renderCritiqueHtml(
      reportContent({ measured: measuredWithoutSamples() }),
      FIXED_NOW()
    );
    expect(html).toContain('body 16px, minimum 12px.');
    expect(html).toContain('off the default-4px ladder: 6, 14 (2 site(s)).');
    expect(html).toContain('Alignment: not measured.');
    expect(html).toContain(
      '<p class="meta">Unmeasured:</p><ul><li>Contrast could not be measured.</li></ul>'
    );
  });

  it('when measured facts are explicitly null, should render the not-measured note', () => {
    // given: a report carrying null measured facts
    // when: the HTML document renders
    // then: the not-measured note appears and no measured list is emitted
    const html = renderCritiqueHtml(reportContent({ measured: null }), FIXED_NOW());
    expect(html).toContain('<p>Not measured: no <code>--url</code> was supplied.</p>');
    expect(html).not.toContain('Viewport ');
  });

  it('when fidelity is measured, blocked, null or absent, should render only the present section', () => {
    // given: reports with measured fidelity, blocked fidelity, null fidelity and no fidelity
    // when: each HTML document renders
    // then: measured and blocked sections appear and null/absent omit the heading
    const measured = renderCritiqueHtml(
      reportContent({ fidelity: measuredFidelity() }),
      FIXED_NOW()
    );
    expect(measured).toContain('<h2>Measured fidelity (pixels)</h2>');
    expect(measured).toContain('No pixel differs.');
    expect(measured).toContain('Advisory only');
    const blocked = renderCritiqueHtml(
      reportContent({
        fidelity: { status: 'blocked', code: 'DESIGN_DIFF_FORMAT', message: 'not a PNG' }
      }),
      FIXED_NOW()
    );
    expect(blocked).toContain('Blocked: DESIGN_DIFF_FORMAT — not a PNG');
    const none = renderCritiqueHtml(reportContent({ fidelity: null }), FIXED_NOW());
    expect(none).not.toContain('Measured fidelity');
    const omitted = renderCritiqueHtml(reportContent(), FIXED_NOW());
    expect(omitted).not.toContain('Measured fidelity');
  });
});

describe('Scenario: render — visual comparison figures', () => {
  it('when no visual is supplied, should omit the visual section', () => {
    // given: reports with an undefined visual and a null visual
    // when: each HTML document renders
    // then: neither carries the before/after visual heading
    const omitted = renderCritiqueHtml(reportContent(), FIXED_NOW());
    expect(omitted).not.toContain('Before / after visual');
    const explicitNull = renderCritiqueHtml(reportContent({ visual: null }), FIXED_NOW());
    expect(explicitNull).not.toContain('Before / after visual');
  });

  it('when a visual has no embedded data and no note, should render captions only', () => {
    // given: a visual pair with null data URIs and a null note
    // when: the HTML document renders
    // then: both captions appear with the short digest and bytes and there is no image or note
    const html = renderCritiqueHtml(reportContent({ visual: visual() }), FIXED_NOW());
    expect(html).toContain('Before / after visual');
    expect(html).toContain(
      '<figure><figcaption>Before: screens/before.png (sha256 bbbbbbbbbbbb…, 128 bytes)</figcaption></figure>'
    );
    expect(html).toContain(
      '<figure><figcaption>After: screens/after.png (sha256 bbbbbbbbbbbb…, 128 bytes)</figcaption></figure>'
    );
    expect(html).not.toContain('<img');
    expect(html).not.toContain('Resized');
  });

  it('when only one visual image is embedded and a note exists, should render the image and escaped note', () => {
    // given: a visual pair embedding the before image and a note with HTML characters
    // when: the HTML document renders
    // then: only the before image tag appears and the note is escaped
    const base = visual();
    const html = renderCritiqueHtml(
      reportContent({
        visual: visual({
          before: { ...base.before, dataUri: 'data:image/png;base64,AAAA' },
          after: { ...base.after, dataUri: null },
          note: 'Resized <keep> & "safe".'
        })
      }),
      FIXED_NOW()
    );
    expect(html).toContain('<img alt="Before" src="data:image/png;base64,AAAA">');
    expect(html).not.toContain('alt="After"');
    expect(html).toContain('<p class="meta">Resized &lt;keep&gt; &amp; &quot;safe&quot;.</p>');
  });
});

describe('Scenario: a11y — the advisory wording stays readable and escaped', () => {
  it('when the reviewer name carries HTML characters, should escape it in the status line', () => {
    // given: a critique whose reviewedBy value contains HTML metacharacters
    // when: the HTML document renders
    // then: the status line carries the escaped reviewer name
    const html = renderCritiqueHtml(
      reportContent({
        critique: {
          schemaVersion: 2,
          reviewedBy: 'peaks <design> & "qa"',
          preset: 'b2b-workbench',
          images: [],
          directions: baseDirections()
        },
        score: { ...score(), preset: 'marketing' }
      }),
      FIXED_NOW()
    );
    expect(html).toContain('Preset: marketing.');
    expect(html).toContain('Reviewed by: peaks &lt;design&gt; &amp; &quot;qa&quot;.');
    expect(html).toContain('Advisory, not a gate.');
  });
});
