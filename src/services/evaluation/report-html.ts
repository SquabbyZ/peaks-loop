/**
 * The self-contained HTML view of an evaluation — the human-facing copy.
 *
 * One file, inline CSS only: no external stylesheet, font, script or image URL,
 * so it opens offline and prints. The palette follows `prefers-color-scheme`, so
 * the report stays readable on light and dark backgrounds. The Markdown report
 * remains the machine/LLM copy.
 */
import { DATE_STAMP_LENGTH, type EvaluationReview } from './review-schema.js';
import type { EvaluationScore } from './score.js';

export type EvaluationReportContent = {
  review: EvaluationReview;
  score: EvaluationScore;
};

const DIRECTION_LETTERS = ['A', 'B', 'C'] as const;

const STYLE = `:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --fg: #1b1b1b;
  --muted: #5b6570;
  --line: #d7dce1;
  --surface: #f6f8fa;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #111417;
    --fg: #e8eaed;
    --muted: #a8b0b8;
    --line: #2c3238;
    --surface: #181c20;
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
ol.findings li { margin-bottom: 12px; }`;

function escapeHtml(value: string): string {
  return value
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function scoreTable(content: EvaluationReportContent): string {
  const rows = content.review.dimensions.map((dimension) => {
    const weight = content.score.weights[dimension.id] ?? 0;
    return (
      `<tr><th scope="row">${escapeHtml(dimension.id)}</th>` +
      `<td class="num">${dimension.score}</td>` +
      `<td class="num">${weight}</td>` +
      `<td class="num">${dimension.score * weight}</td>` +
      `<td>${escapeHtml(dimension.evidence)}</td></tr>`
    );
  });
  return [
    '<table>',
    '<thead><tr><th>Dimension</th><th class="num">Score</th><th class="num">Weight</th>',
    '<th class="num">Weighted</th><th>Evidence</th></tr></thead>',
    '<tbody>',
    ...rows,
    '</tbody>',
    '</table>'
  ].join('\n');
}

function gapsHtml(content: EvaluationReportContent): string {
  const findings = content.score.topFindings;
  if (findings.length === 0) return '<p>No gaps were recorded.</p>';
  const items = findings.map(
    (finding) =>
      `<li><strong>${escapeHtml(finding.dimension)}</strong> — ${escapeHtml(finding.evidence)}` +
      `<p class="meta">Weight ${finding.weight}, score ${finding.score}, gap ${finding.gap}.` +
      (finding.finding === '' ? '' : `<br>Finding: ${escapeHtml(finding.finding)}`) +
      '</p></li>'
  );
  return `<ol class="findings">\n${items.join('\n')}\n</ol>`;
}

function directionsHtml(content: EvaluationReportContent): string {
  const sections = content.review.directions.map((direction, index) => {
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

function limitationsHtml(content: EvaluationReportContent): string {
  const items =
    content.review.limitations.length === 0
      ? '<li>(none recorded)</li>'
      : content.review.limitations.map((text) => `<li>${escapeHtml(text)}</li>`).join('');
  return `<ul>${items}</ul>`;
}

/** The complete HTML document; `now` supplies the date stamp in the title. */
export function renderEvaluationHtml(content: EvaluationReportContent, now: Date): string {
  const stamp = now.toISOString().slice(0, DATE_STAMP_LENGTH);
  const advisory = content.review.advisory ? 'yes' : 'no';
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>Evaluation — ${stamp}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    '<main>',
    '<h1>Evaluation</h1>',
    `<p class="status">Advisory, not a gate. Preset: ${escapeHtml(content.score.preset)}.` +
      ` Subject: ${escapeHtml(content.review.subject)}.` +
      ` Reviewed by: ${escapeHtml(content.review.reviewedBy)}. Advisory flag: ${advisory}.</p>`,
    `<p class="total">${content.score.total} / 100 <span>` +
      `${content.score.ninety ? '90 reached' : 'not yet 90'}</span></p>`,
    '<h2>Score</h2>',
    scoreTable(content),
    '<h2>Top 3 gaps</h2>',
    gapsHtml(content),
    '<h2>Three directions</h2>',
    directionsHtml(content),
    '<h2>Limitations</h2>',
    limitationsHtml(content),
    '</main>',
    '</body>',
    '</html>',
    ''
  ].join('\n');
}
