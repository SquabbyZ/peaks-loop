/**
 * The Markdown half of the advisory design critique, and the writer for both
 * views: the Markdown report is the machine/LLM copy, and its self-contained HTML
 * sibling is the human copy.
 *
 * The report is one screen of reading: the score table, the total and the ninety
 * line, the top three findings, exactly three directions, a before/after table and
 * the recorded limitations. It never dumps a rule code.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { repoRelativeKey } from '../../shared/path-utils.js';
import type { VisualComparison } from './critique-visual.js';
import type { AlignmentFacts, ContrastPair, DomMeasurement, SpacingFacts } from './dom-measure.js';
import type { FidelitySection } from './image-diff-model.js';
import { renderFidelityMarkdown } from './image-diff-report.js';
import {
  CRITIQUE_DIMENSIONS,
  SCREENSHOT_CRITIQUE_CODES,
  type CritiqueFailure,
  type DimensionScores
} from './screenshot-critique-schema.js';
import { renderCritiqueHtml, type CritiqueReportContent } from './screenshot-critique-html.js';
import { resolveInsideProject } from './screenshot-inventory.js';
import type { CritiqueTopFinding } from './screenshot-critique.js';
import {
  DATE_STAMP_LENGTH,
  DIRECTION_LETTERS,
  TARGET_SCORE,
  limitationTexts,
  observationFor,
  oneLine
} from './screenshot-critique-view.js';

export type CritiqueReportInput = CritiqueReportContent;

export type WriteCritiqueReportInput = CritiqueReportInput & {
  projectRoot: string;
  out?: string | undefined;
  now?: (() => Date) | undefined;
};

export type WrittenCritiqueReport =
  | {
      ok: true;
      reportPath: string;
      htmlReportPath: string;
      absolutePath: string;
      htmlAbsolutePath: string;
    }
  | { ok: false; failure: CritiqueFailure };

function cell(value: string): string {
  return oneLine(value).replace(/\|/g, '\\|');
}

function scoreLines(input: CritiqueReportInput): string[] {
  const { score, images } = input;
  const lines = [
    '## Score',
    '',
    '| Dimension | Score | Weight | Weighted | Observation |',
    '| --- | ---: | ---: | ---: | --- |'
  ];
  for (const dimension of CRITIQUE_DIMENSIONS) {
    const value = score.dimensions[dimension];
    lines.push(
      `| ${dimension} | ${value} | ${score.weights[dimension]} | ${value * score.weights[dimension]} | ${cell(observationFor(dimension, images))} |`
    );
  }
  const verdict = score.ninety ? '90 reached' : 'not yet 90';
  lines.push(
    '',
    `- Total: **${score.total} / 100** — ${verdict}.`,
    `- Ninety: ${score.ninety ? 'yes' : 'no'}.`,
    `- Preset: ${score.preset}.`
  );
  return lines;
}

function topFindingLines(findings: readonly CritiqueTopFinding[]): string[] {
  const lines = ['## Top 3 findings', ''];
  if (findings.length === 0) {
    lines.push('No findings were recorded.');
    return lines;
  }
  findings.forEach((finding, index) => {
    lines.push(
      `${index + 1}. **${finding.dimension}** — ${oneLine(finding.observation)}`,
      `   - Why: ${oneLine(finding.why)}`,
      `   - Evidence: ${oneLine(finding.evidence)}`
    );
    if (index < findings.length - 1) lines.push('');
  });
  return lines;
}

function directionLines(input: CritiqueReportInput): string[] {
  const lines = ['## Three directions', ''];
  input.critique.directions.forEach((direction, index) => {
    const letter = DIRECTION_LETTERS[index] ?? String(index + 1);
    lines.push(
      `### ${letter}. ${oneLine(direction.name)} (${direction.id}) — expected ${oneLine(direction.expectedScore)}`,
      '',
      oneLine(direction.thesis),
      '',
      ...direction.changes.map((change) => `- Change: ${oneLine(change)}`),
      ...direction.tradeoffs.map((tradeoff) => `- Trade-off: ${oneLine(tradeoff)}`),
      ''
    );
  });
  return lines;
}

function beforeAfterLines(dimensions: DimensionScores): string[] {
  const lines = ['## Before / after', '', '| Dimension | Now | Target |', '| --- | ---: | --- |'];
  for (const dimension of CRITIQUE_DIMENSIONS) {
    const value = dimensions[dimension];
    const target = value < TARGET_SCORE ? `${TARGET_SCORE}` : 'keep';
    lines.push(`| ${dimension} | ${value} | ${target} |`);
  }
  return lines;
}

function spacingSummary(spacing: SpacingFacts): string {
  const offScale = spacing.offScale.length === 0 ? 'none' : spacing.offScale.join(', ');
  return `- Spacing: ${spacing.values.length} distinct value(s); off the ${spacing.ladderName} ladder: ${offScale} (${spacing.offScaleSites} site(s)).`;
}

function alignmentSummary(alignment: AlignmentFacts): string {
  const value = alignment.measured
    ? `${alignment.distinctLeftEdges} distinct left edge(s)`
    : 'not measured';
  return `- Alignment: ${value}.`;
}

function contrastSampleLines(samples: readonly ContrastPair[]): string[] {
  if (samples.length === 0) return [];
  return [
    '',
    'Contrast failures:',
    ...samples.map(
      (sample) =>
        `- ${cell(sample.selector)} — ${sample.ratio}:1 (needs ${sample.required}:1), ${cell(sample.text)}`
    )
  ];
}

function unmeasuredLines(notes: readonly string[]): string[] {
  if (notes.length === 0) return [];
  return ['', 'Unmeasured:', ...notes.map((note) => `- ${note}`)];
}

function measuredLines(measured: DomMeasurement | null | undefined): string[] {
  if (measured === null || measured === undefined) {
    return ['## Measured (DOM)', '', '- Not measured: no `--url` was supplied.'];
  }
  const { contrast, type, spacing, alignment } = measured;
  return [
    '## Measured (DOM)',
    '',
    `- Viewport: ${measured.viewport.width}×${measured.viewport.height}. Visible elements: ${measured.elements}.`,
    `- Contrast: ${contrast.pairs} pair(s), ${contrast.failures} failing (AA normal 4.5, large 3.0).`,
    `- Type: ${type.sizes.length} size(s), ${type.weights.length} weight(s), ${type.lineHeights.length} line-height(s); body ${type.bodySize ?? 'n/a'}px, minimum ${type.minSize ?? 'n/a'}px.`,
    spacingSummary(spacing),
    alignmentSummary(alignment),
    ...contrastSampleLines(contrast.samples),
    ...unmeasuredLines(measured.unmeasured),
    ''
  ];
}

function visualLines(visual: VisualComparison | null | undefined): string[] {
  if (visual === null || visual === undefined) return [];
  const lines = [
    '## Visual comparison',
    '',
    `- Before: ${visual.before.path} (sha256 ${visual.before.sha256}, ${visual.before.bytes} bytes).`,
    `- After: ${visual.after.path} (sha256 ${visual.after.sha256}, ${visual.after.bytes} bytes).`
  ];
  if (visual.note !== null) lines.push(`- Note: ${visual.note}`);
  return lines;
}

function fidelityLines(fidelity: FidelitySection | null | undefined): string[] {
  if (fidelity === null || fidelity === undefined) return [];
  return renderFidelityMarkdown(fidelity);
}

function limitationLines(input: CritiqueReportInput): string[] {
  const recorded = limitationTexts(input.images);
  const items = recorded.length === 0 ? ['- (none recorded)'] : recorded.map((text) => `- ${text}`);
  return ['## Limitations', '', ...items];
}

/** The Markdown report body; `now` supplies the date stamp in the title. */
export function renderCritiqueReport(input: CritiqueReportInput, now: Date): string {
  const stamp = now.toISOString().slice(0, DATE_STAMP_LENGTH);
  const lines = [
    `# Design critique — ${stamp}`,
    '',
    `Status: advisory, not a gate. Preset: ${input.score.preset}. Reviewed by: ${oneLine(input.critique.reviewedBy)}. Measured facts are evidence; the 8-dimension score is judged.`,
    '',
    ...scoreLines(input),
    '',
    ...measuredLines(input.measured),
    '',
    ...fidelityLines(input.fidelity),
    '',
    ...visualLines(input.visual),
    ...topFindingLines(input.score.topFindings),
    '',
    ...directionLines(input),
    ...beforeAfterLines(input.score.dimensions),
    '',
    ...limitationLines(input),
    ''
  ];
  return `${lines.join('\n')}\n`;
}

/** `--out` names the Markdown copy; the HTML copy is its sibling with the other extension. */
function siblingPaths(requested: string): { markdown: string; html: string } {
  if (/\.html$/i.test(requested)) {
    return { markdown: requested.replace(/\.html$/i, '.md'), html: requested };
  }
  return { markdown: requested, html: `${requested.replace(/\.md$/i, '')}.html` };
}

type ReportTargets =
  | {
      ok: true;
      markdownAbsolute: string;
      htmlAbsolute: string;
      reportPath: string;
      htmlReportPath: string;
    }
  | { ok: false; failure: CritiqueFailure };

function reportTargets(projectRoot: string, out: string | undefined, stamp: string): ReportTargets {
  const requested = out ?? `design/critique-${stamp}.md`;
  const paths = siblingPaths(requested);
  const markdownAbsolute = resolveInsideProject(projectRoot, paths.markdown);
  const htmlAbsolute = resolveInsideProject(projectRoot, paths.html);
  if (markdownAbsolute === null || htmlAbsolute === null) {
    return {
      ok: false,
      failure: {
        code: SCREENSHOT_CRITIQUE_CODES.outPathUnsafe,
        message: `The critique report path escapes the project root: ${requested}`
      }
    };
  }
  return {
    ok: true,
    markdownAbsolute,
    htmlAbsolute,
    reportPath: repoRelativeKey(markdownAbsolute, projectRoot),
    htmlReportPath: repoRelativeKey(htmlAbsolute, projectRoot)
  };
}

/** Resolve both paths, create the parent directory and write the Markdown + HTML pair. */
export async function writeCritiqueReport(
  input: WriteCritiqueReportInput
): Promise<WrittenCritiqueReport> {
  const now = (input.now ?? (() => new Date()))();
  const targets = reportTargets(
    input.projectRoot,
    input.out,
    now.toISOString().slice(0, DATE_STAMP_LENGTH)
  );
  if (!targets.ok) return targets;
  try {
    await mkdir(dirname(targets.markdownAbsolute), { recursive: true });
    await Promise.all([
      writeFile(targets.markdownAbsolute, renderCritiqueReport(input, now), 'utf8'),
      writeFile(targets.htmlAbsolute, renderCritiqueHtml(input, now), 'utf8')
    ]);
  } catch (error) {
    return {
      ok: false,
      failure: {
        code: SCREENSHOT_CRITIQUE_CODES.writeFailed,
        message: `The critique report could not be written: ${error instanceof Error ? error.message : 'unknown error'}`
      }
    };
  }
  return {
    ok: true,
    reportPath: targets.reportPath,
    htmlReportPath: targets.htmlReportPath,
    absolutePath: targets.markdownAbsolute,
    htmlAbsolutePath: targets.htmlAbsolute
  };
}
