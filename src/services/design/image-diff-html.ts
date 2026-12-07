/**
 * The self-contained HTML view of a fidelity diff — the human-facing copy.
 *
 * One file, inline CSS only: no external stylesheet, font, script or image URL,
 * so it opens offline and prints. Images are embedded as base64 data URIs only
 * when the three raw files fit the shared critique embed cap; above it the
 * captions keep their repo-relative paths and a named note says why. The same
 * renderer supplies the critique's additive pixel section.
 */
import { VISUAL_EMBED_CAP_BYTES } from './critique-visual.js';
import {
  CLOSE_MISMATCH_PCT,
  MISMATCH_DECIMALS,
  type FidelityImage,
  type FidelitySection,
  type ImageDiffRegion,
  type ImageDiffResult
} from './image-diff-model.js';

/* eslint-disable no-magic-numbers -- a 10-char ISO date prefix is a display width. */
const ISO_DATE_LENGTH = 10;
/* eslint-enable no-magic-numbers */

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
  :root { --bg: #111417; --fg: #e8eaed; --muted: #a8b0b8; --line: #2c3238; --surface: #181c20; --accent: #7fb2f0; }
}
* { box-sizing: border-box; }
body { margin: 0; padding: 32px 16px; background: var(--bg); color: var(--fg); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; line-height: 1.5; }
main { max-width: 920px; margin: 0 auto; }
h1 { font-size: 1.6rem; margin: 0 0 4px; }
h2 { font-size: 1.1rem; margin-top: 32px; border-bottom: 1px solid var(--line); padding-bottom: 6px; }
.status { color: var(--muted); margin-top: 0; }
.banner { padding: 10px 12px; border-left: 3px solid var(--accent); background: var(--surface); margin: 16px 0; }
.visuals { display: flex; flex-wrap: wrap; gap: 16px; }
.visuals figure { flex: 1 1 260px; margin: 0; }
.visuals figcaption { color: var(--muted); font-size: 0.85rem; margin-bottom: 6px; }
.visuals img { max-width: 100%; height: auto; border: 1px solid var(--line); border-radius: 6px; }
table { width: 100%; border-collapse: collapse; margin-top: 8px; }
th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); }
th.num, td.num { text-align: right; font-variant-numeric: tabular-nums; }
thead th { background: var(--surface); }
.meta { color: var(--muted); }`;

/** The three raw images that may be embedded, before any cap is applied. */
export type FidelitySource = {
  label: FidelityImage['label'];
  path: string;
  width: number;
  height: number;
  bytes: Buffer;
};

function base64(entry: FidelitySource): string {
  return `data:image/png;base64,${entry.bytes.toString('base64')}`;
}

/**
 * Embed the three images when their raw bytes fit the shared cap. The note is
 * named, not a silent omission, and a pair over the cap keeps its paths.
 */
export function buildFidelityEmbedding(
  sources: readonly FidelitySource[],
  capBytes: number = VISUAL_EMBED_CAP_BYTES
): { images: FidelityImage[]; embedded: boolean; note: string | null } {
  const total = sources.reduce((sum, source) => sum + source.bytes.length, 0);
  const embedded = total <= capBytes;
  const images = sources.map((source) => ({
    label: source.label,
    path: source.path,
    width: source.width,
    height: source.height,
    dataUri: embedded ? base64(source) : null
  }));
  return {
    images,
    embedded,
    note: embedded
      ? null
      : `Images kept as local paths: the three images total ${String(total)} bytes, over the ${String(capBytes)}-byte embed cap.`
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pct(value: number): string {
  return `${value.toFixed(MISMATCH_DECIMALS)}%`;
}

function figure(image: FidelityImage): string {
  const caption = `${image.label}: ${image.path} (${image.width}x${image.height})`;
  const body =
    image.dataUri === null
      ? `<p class="meta">Not embedded: the image exceeded the embed cap.</p>`
      : `<img alt="${escapeHtml(image.label)}" src="${image.dataUri}">`;
  return `<figure><figcaption>${escapeHtml(caption)}</figcaption>${body}</figure>`;
}

function figuresHtml(images: readonly FidelityImage[]): string {
  return `<div class="visuals">${images.map(figure).join('')}</div>`;
}

function regionRows(regions: readonly ImageDiffRegion[]): string {
  if (regions.length === 0) return '<p>No pixel differs.</p>';
  const rows = regions.map(
    (region) =>
      `<tr><td class="num">${region.x}</td><td class="num">${region.y}</td>` +
      `<td class="num">${region.w}</td><td class="num">${region.h}</td>` +
      `<td class="num">${region.diffPixels}</td><td class="num">${pct(region.share)}</td></tr>`
  );
  return [
    '<table>',
    '<thead><tr><th class="num">x</th><th class="num">y</th><th class="num">w</th>',
    '<th class="num">h</th><th class="num">Diff pixels</th><th class="num">Share</th></tr></thead>',
    '<tbody>',
    ...rows,
    '</tbody>',
    '</table>'
  ].join('\n');
}

function summaryHtml(result: ImageDiffResult): string {
  return (
    `<ul><li>Mismatch: ${pct(result.mismatchPct)} (${result.diffPixels} / ${result.totalPixels} pixels).</li>` +
    `<li>Verdict: ${escapeHtml(result.verdict)}; threshold ${String(result.threshold)}; fit ${escapeHtml(result.fit)}.</li>` +
    `<li>Size: ${result.width}x${result.height}.</li></ul>`
  );
}

export type ImageDiffHtmlInput = {
  result: ImageDiffResult;
  expected: string;
  actual: string;
  diffImage: string;
  images: readonly FidelityImage[];
  embedded: boolean;
  note: string | null;
  now?: Date | undefined;
};

/** The complete standalone document for one completed comparison. */
export function renderImageDiffHtml(input: ImageDiffHtmlInput): string {
  const stamp = (input.now ?? new Date()).toISOString().slice(0, ISO_DATE_LENGTH);
  const note = input.note === null ? '' : `<p class="meta">${escapeHtml(input.note)}</p>`;
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>Design fidelity diff — ${stamp}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    '<main>',
    '<h1>Design fidelity diff</h1>',
    `<p class="status">Advisory, not a gate. identical = 0, close &lt; ${String(CLOSE_MISMATCH_PCT)}%, divergent &gt;= ${String(CLOSE_MISMATCH_PCT)}%.</p>`,
    `<div class="banner">Expected ${escapeHtml(input.expected)}; actual ${escapeHtml(input.actual)}; diff ${escapeHtml(input.diffImage)}.</div>`,
    summaryHtml(input.result),
    figuresHtml(input.images),
    note,
    '<h2>Top regions</h2>',
    regionRows(input.result.topRegions),
    '</main>',
    '</body>',
    '</html>',
    ''
  ].join('\n');
}

/** The critique's additive section: measured side-by-side or a named block. */
export function renderFidelityHtmlSection(section: FidelitySection): string {
  if (section.status === 'blocked') {
    return (
      '<h2>Measured fidelity (pixels)</h2>' +
      `<p class="banner">Blocked: ${escapeHtml(section.code)} — ${escapeHtml(section.message)}</p>`
    );
  }
  const note = section.note === null ? '' : `<p class="meta">${escapeHtml(section.note)}</p>`;
  return (
    '<h2>Measured fidelity (pixels)</h2>' +
    `<div class="banner">Advisory only: this section never changes the judged score or the verdict. Mismatch ${pct(section.result.mismatchPct)}; verdict ${escapeHtml(section.result.verdict)}.</div>` +
    figuresHtml(section.images) +
    note +
    regionRows(section.result.topRegions)
  );
}
