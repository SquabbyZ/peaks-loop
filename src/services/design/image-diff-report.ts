/**
 * The Markdown and JSON views of a measured fidelity diff.
 *
 * The report is one screen: the mismatch, the advisory verdict, the size and
 * fit, the diff image path, and the hottest grid cells. The same section
 * renderer is reused by the design critique so one wording is shared by both
 * surfaces. Nothing here promotes the advisory verdict to a gate.
 */
import {
  CLOSE_MISMATCH_PCT,
  MISMATCH_DECIMALS,
  type FidelitySection,
  type ImageDiffRegion,
  type ImageDiffResult
} from './image-diff-model.js';

/* eslint-disable no-magic-numbers -- a 10-char ISO date prefix is a display width. */
const ISO_DATE_LENGTH = 10;
/* eslint-enable no-magic-numbers */

const ADVISORY_BANDS = `The verdict is advisory: identical = 0, close < ${String(CLOSE_MISMATCH_PCT)}%, divergent >= ${String(CLOSE_MISMATCH_PCT)}%.`;
const ADVISORY_SCOPE = 'Advisory only: this section never changes the judged score or the verdict.';

export type ImageDiffReportInput = {
  result: ImageDiffResult;
  expected: string;
  actual: string;
  diffImage: string;
  now?: Date | undefined;
};

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function cell(value: string): string {
  return oneLine(value).replace(/\|/g, '\\|');
}

function pct(value: number): string {
  return `${value.toFixed(MISMATCH_DECIMALS)}%`;
}

function stamp(now: Date): string {
  return now.toISOString().slice(0, ISO_DATE_LENGTH);
}

function summaryLines(input: ImageDiffReportInput): string[] {
  const { result } = input;
  return [
    `- Expected: ${cell(input.expected)} (${result.width}x${result.height}).`,
    `- Actual: ${cell(input.actual)} (${result.width}x${result.height}).`,
    `- Diff image: ${cell(input.diffImage)}.`,
    `- Mismatch: ${pct(result.mismatchPct)} (${result.diffPixels} / ${result.totalPixels} pixels).`,
    `- Verdict: ${result.verdict}.`,
    `- Threshold: ${String(result.threshold)}; fit: ${result.fit}.`
  ];
}

function regionRow(region: ImageDiffRegion): string {
  return `| ${region.x} | ${region.y} | ${region.w} | ${region.h} | ${region.diffPixels} | ${pct(region.share)} |`;
}

function topRegionLines(regions: readonly ImageDiffRegion[]): string[] {
  if (regions.length === 0) return ['No pixel differs.'];
  return [
    '| x | y | w | h | Diff pixels | Share |',
    '| ---: | ---: | ---: | ---: | ---: | ---: |',
    ...regions.map(regionRow)
  ];
}

/** The standalone Markdown report for one completed comparison. */
export function renderImageDiffMarkdown(input: ImageDiffReportInput): string {
  const now = input.now ?? new Date();
  const lines = [
    `# Design fidelity diff — ${stamp(now)}`,
    '',
    `Status: advisory, not a gate. ${ADVISORY_BANDS}`,
    '',
    ...summaryLines(input),
    '',
    '## Top regions',
    '',
    ...topRegionLines(input.result.topRegions),
    ''
  ];
  return `${lines.join('\n')}\n`;
}

/** The `result.json` body: compact and serialisable (no base64 payloads). */
export function imageDiffJson(input: ImageDiffReportInput): Record<string, unknown> {
  return {
    schemaVersion: 1,
    advisory: true,
    expected: input.expected,
    actual: input.actual,
    diffImage: input.diffImage,
    result: input.result
  };
}

/** The critique's additive section, in the same wording the standalone report uses. */
export function renderFidelityMarkdown(section: FidelitySection): string[] {
  const lines = ['## Measured fidelity (pixels)', ''];
  if (section.status === 'blocked') {
    return [...lines, `- Blocked: ${cell(section.code)} — ${cell(section.message)}`, ''];
  }
  const { result } = section;
  lines.push(
    `- Expected: ${cell(section.expected)}; actual: ${cell(section.actual)}; diff: ${cell(section.diffImage)}.`,
    `- Mismatch: ${pct(result.mismatchPct)} (${result.diffPixels} / ${result.totalPixels} pixels); verdict: ${result.verdict}.`,
    `- Threshold: ${String(result.threshold)}; fit: ${result.fit}; size: ${result.width}x${result.height}.`,
    `- ${ADVISORY_SCOPE}`
  );
  if (result.topRegions.length === 0) {
    lines.push('- No pixel differs.');
  } else {
    lines.push(
      '',
      'Top regions:',
      ...result.topRegions.map(
        (region) =>
          `- ${region.x},${region.y} ${region.w}x${region.h}: ${region.diffPixels} diff pixel(s) (${pct(region.share)}).`
      )
    );
  }
  lines.push('');
  return lines;
}
