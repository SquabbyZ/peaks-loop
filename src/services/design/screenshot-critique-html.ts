/**
 * The self-contained HTML view of the advisory critique — the human-facing copy.
 *
 * One file, inline CSS only: no external stylesheet, font, script or image URL,
 * so it opens offline and prints. The palette follows `prefers-color-scheme`, so
 * the report stays readable on light and dark backgrounds. The Markdown report
 * remains the machine/LLM copy.
 */
import type { CritiqueMatchedImage, CritiqueScore } from './screenshot-critique.js';
import type { VisualComparison } from './critique-visual.js';
import type { DomMeasurement } from './dom-measure.js';
import type { FidelitySection } from './image-diff-model.js';
import { renderFidelityHtmlSection } from './image-diff-html.js';
import {
  CRITIQUE_DIMENSIONS,
  type DesignCritique,
  type DimensionScores
} from './screenshot-critique-schema.js';
import {
  DATE_STAMP_LENGTH,
  DIRECTION_LETTERS,
  TARGET_SCORE,
  limitationTexts,
  observationFor,
  oneLine
} from './screenshot-critique-view.js';

export type CritiqueReportContent = {
  critique: DesignCritique;
  images: readonly CritiqueMatchedImage[];
  score: CritiqueScore;
  measured?: DomMeasurement | null | undefined;
  visual?: VisualComparison | null | undefined;
  fidelity?: FidelitySection | null | undefined;
};

const STYLE = `:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --fg: #1b1b1b;
  --muted: #5b6570;
  --line: #d7dce1;
  --surface: #f6f8fa;
  --accent: #1f5fa8;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #111417;
    --fg: #e8eaed;
    --muted: #a8b0b8;
    --line: #2c3238;
    --surface: #181c20;
    --accent: #7fb2f0;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 32px 16px;
  background: var(--bg);
  color: var(--fg);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  line-height: 1.5;
}
main { max-width: 920px; margin: 0 auto; }
h1 { font-size: 1.6rem; margin: 0 0 4px; }
.status { color: var(--muted); margin-top: 0; }
.total { font-size: 2.4rem; font-weight: 700; margin: 16px 0; }
.total span { font-size: 0.9rem; font-weight: 500; color: var(--muted); }
h2 { font-size: 1.1rem; margin-top: 32px; border-bottom: 1px solid var(--line); padding-bottom: 6px; }
table { width: 100%; border-collapse: collapse; margin-top: 8px; }
th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
th.num, td.num { text-align: right; font-variant-numeric: tabular-nums; }
thead th { background: var(--surface); }
.direction {
  margin: 16px 0;
  padding: 14px 16px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
}
.direction h3 { margin: 0 0 6px; font-size: 1rem; }
.direction ul { margin: 6px 0; padding-left: 20px; }
.meta { color: var(--muted); margin: 4px 0 0; }
ol.findings { padding-left: 20px; }
ol.findings li { margin-bottom: 12px; }
.visuals { display: flex; flex-wrap: wrap; gap: 16px; }
.visuals figure { flex: 1 1 320px; margin: 0; }
.visuals figcaption { color: var(--muted); font-size: 0.85rem; margin-bottom: 6px; }
.visuals img { max-width: 100%; height: auto; border: 1px solid var(--line); border-radius: 6px; }`;

function escapeHtml(value: string): string {
  return oneLine(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function scoreTable(input: CritiqueReportContent): string {
  const rows = CRITIQUE_DIMENSIONS.map((dimension) => {
    const value = input.score.dimensions[dimension];
    return (
      `<tr><th scope="row">${escapeHtml(dimension)}</th>` +
      `<td class="num">${value}</td>` +
      `<td class="num">${input.score.weights[dimension]}</td>` +
      `<td class="num">${value * input.score.weights[dimension]}</td>` +
      `<td>${escapeHtml(observationFor(dimension, input.images))}</td></tr>`
    );
  });
  return [
    '<table>',
    '<thead><tr><th>Dimension</th><th class="num">Score</th><th class="num">Weight</th>',
    '<th class="num">Weighted</th><th>Observation</th></tr></thead>',
    '<tbody>',
    ...rows,
    '</tbody>',
    '</table>'
  ].join('\n');
}

function findingsHtml(input: CritiqueReportContent): string {
  const findings = input.score.topFindings;
  if (findings.length === 0) return '<p>No findings were recorded.</p>';
  const items = findings.map(
    (finding) =>
      `<li><strong>${escapeHtml(finding.dimension)}</strong> — ${escapeHtml(finding.observation)}` +
      `<p class="meta">Why: ${escapeHtml(finding.why)}<br>Evidence: ${escapeHtml(finding.evidence)}</p></li>`
  );
  return `<ol class="findings">\n${items.join('\n')}\n</ol>`;
}

function directionsHtml(input: CritiqueReportContent): string {
  const sections = input.critique.directions.map((direction, index) => {
    const letter = DIRECTION_LETTERS[index] ?? String(index + 1);
    const changes = direction.changes
      .map((change) => `<li>Change: ${escapeHtml(change)}</li>`)
      .join('');
    const tradeoffs = direction.tradeoffs
      .map((tradeoff) => `<li>Trade-off: ${escapeHtml(tradeoff)}</li>`)
      .join('');
    return (
      `<section class="direction"><h3>${escapeHtml(letter)}. ${escapeHtml(direction.name)}` +
      ` (${escapeHtml(direction.id)}) — expected ${escapeHtml(direction.expectedScore)}</h3>` +
      `<p>${escapeHtml(direction.thesis)}</p><ul>${changes}</ul><ul>${tradeoffs}</ul></section>`
    );
  });
  return sections.join('\n');
}

function beforeAfterHtml(dimensions: DimensionScores): string {
  const rows = CRITIQUE_DIMENSIONS.map((dimension) => {
    const value = dimensions[dimension];
    const target = value < TARGET_SCORE ? `${TARGET_SCORE}` : 'keep';
    return `<tr><th scope="row">${escapeHtml(dimension)}</th><td class="num">${value}</td><td>${target}</td></tr>`;
  });
  return [
    '<table>',
    '<thead><tr><th>Dimension</th><th class="num">Now</th><th>Target</th></tr></thead>',
    '<tbody>',
    ...rows,
    '</tbody>',
    '</table>'
  ].join('\n');
}

function limitationsHtml(images: readonly CritiqueMatchedImage[]): string {
  const recorded = limitationTexts(images);
  const items =
    recorded.length === 0
      ? '<li>(none recorded)</li>'
      : recorded.map((text) => `<li>${escapeHtml(text)}</li>`).join('');
  return `<ul>${items}</ul>`;
}

function measuredHtml(measured: DomMeasurement | null | undefined): string {
  if (measured === null || measured === undefined) {
    return '<p>Not measured: no <code>--url</code> was supplied.</p>';
  }
  const { contrast, type, spacing, alignment } = measured;
  const items = [
    `Viewport ${measured.viewport.width}×${measured.viewport.height}; ${measured.elements} visible element(s).`,
    `Contrast: ${contrast.pairs} pair(s), ${contrast.failures} failing (AA normal 4.5, large 3.0).`,
    `Type: ${type.sizes.length} size(s), ${type.weights.length} weight(s), ${type.lineHeights.length} line-height(s); body ${type.bodySize ?? 'n/a'}px, minimum ${type.minSize ?? 'n/a'}px.`,
    `Spacing: ${spacing.values.length} distinct value(s); off the ${spacing.ladderName} ladder: ${
      spacing.offScale.length === 0 ? 'none' : spacing.offScale.join(', ')
    } (${spacing.offScaleSites} site(s)).`,
    `Alignment: ${
      alignment.measured ? `${alignment.distinctLeftEdges} distinct left edge(s)` : 'not measured'
    }.`
  ];
  const list = items.map((text) => `<li>${escapeHtml(text)}</li>`).join('');
  const notes =
    measured.unmeasured.length === 0
      ? ''
      : `<p class="meta">Unmeasured:</p><ul>${measured.unmeasured
          .map((note) => `<li>${escapeHtml(note)}</li>`)
          .join('')}</ul>`;
  return `<ul>${list}</ul>${notes}`;
}

function visualFigure(label: string, image: VisualComparison['before']): string {
  // eslint-disable-next-line no-magic-numbers -- a 12-hex-char prefix is a display width.
  const shortDigest = image.sha256.slice(0, 12);
  const caption = `${label}: ${image.path} (sha256 ${shortDigest}…, ${String(image.bytes)} bytes)`;
  const body =
    image.dataUri === null ? '' : `<img alt="${escapeHtml(label)}" src="${image.dataUri}">`;
  return `<figure><figcaption>${escapeHtml(caption)}</figcaption>${body}</figure>`;
}

function visualHtml(visual: VisualComparison | null | undefined): string {
  if (visual === null || visual === undefined) return '';
  const note = visual.note === null ? '' : `<p class="meta">${escapeHtml(visual.note)}</p>`;
  return (
    '<h2>Before / after visual</h2><div class="visuals">' +
    visualFigure('Before', visual.before) +
    visualFigure('After', visual.after) +
    `</div>${note}`
  );
}

/** The complete HTML document; `now` supplies the date stamp in the title. */
export function renderCritiqueHtml(input: CritiqueReportContent, now: Date): string {
  const stamp = now.toISOString().slice(0, DATE_STAMP_LENGTH);
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>Design critique — ${stamp}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    '<main>',
    '<h1>Design critique</h1>',
    `<p class="status">Advisory, not a gate. Preset: ${escapeHtml(input.score.preset)}. Reviewed by: ${escapeHtml(input.critique.reviewedBy)}. Measured facts are evidence; the 8-dimension score is judged.</p>`,
    `<p class="total">${input.score.total} / 100 <span>${input.score.ninety ? '90 reached' : 'not yet 90'}</span></p>`,
    visualHtml(input.visual),
    '<h2>Score</h2>',
    scoreTable(input),
    '<h2>Measured (DOM)</h2>',
    measuredHtml(input.measured),
    ...(input.fidelity === null || input.fidelity === undefined
      ? []
      : [renderFidelityHtmlSection(input.fidelity)]),
    '<h2>Top 3 findings</h2>',
    findingsHtml(input),
    '<h2>Three directions</h2>',
    directionsHtml(input),
    '<h2>Before / after</h2>',
    beforeAfterHtml(input.score.dimensions),
    '<h2>Limitations</h2>',
    limitationsHtml(input.images),
    '</main>',
    '</body>',
    '</html>',
    ''
  ].join('\n');
}
