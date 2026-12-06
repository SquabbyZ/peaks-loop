/**
 * The Markdown half of an evaluation, and the writer for both views: the Markdown
 * report is the machine/LLM copy, and its self-contained HTML sibling is the human
 * copy. The report is one screen of reading: the score table, the total and the
 * ninety line, the top three gaps, exactly three directions and the recorded
 * limitations. It never dumps a rule code.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { repoRelativeKey } from '../../shared/path-utils.js';
import { resolveInsideProject } from '../design/screenshot-inventory.js';
import { DATE_STAMP_LENGTH, EVALUATION_CODES, type EvaluationFailure } from './review-schema.js';
import { renderEvaluationHtml, type EvaluationReportContent } from './report-html.js';

const DIRECTION_LETTERS = ['A', 'B', 'C'] as const;

export type EvaluationReportInput = EvaluationReportContent;

export type WriteEvaluationReportInput = EvaluationReportInput & {
  projectRoot: string;
  out?: string | undefined;
  now?: (() => Date) | undefined;
};

export type WrittenEvaluationReport =
  | {
      ok: true;
      reportPath: string;
      htmlReportPath: string;
      absolutePath: string;
      htmlAbsolutePath: string;
    }
  | { ok: false; failure: EvaluationFailure };

function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function cell(value: string): string {
  return oneLine(value).replace(/\|/g, '\\|');
}

function scoreLines(content: EvaluationReportContent): string[] {
  const lines = [
    '## Score',
    '',
    '| Dimension | Score | Weight | Weighted | Evidence |',
    '| --- | ---: | ---: | ---: | --- |'
  ];
  for (const dimension of content.review.dimensions) {
    const weight = content.score.weights[dimension.id] ?? 0;
    lines.push(
      `| ${dimension.id} | ${dimension.score} | ${weight} | ${dimension.score * weight} | ${cell(dimension.evidence)} |`
    );
  }
  const verdict = content.score.ninety ? '90 reached' : 'not yet 90';
  lines.push(
    '',
    `- Total: **${content.score.total} / 100** — ${verdict}.`,
    `- Ninety: ${content.score.ninety ? 'yes' : 'no'}.`,
    `- Preset: ${content.score.preset}.`,
    `- Subject: ${oneLine(content.review.subject)}.`
  );
  return lines;
}

function gapLines(content: EvaluationReportContent): string[] {
  const lines = ['## Top 3 gaps', ''];
  const findings = content.score.topFindings;
  if (findings.length === 0) {
    lines.push('No gaps were recorded.');
    return lines;
  }
  findings.forEach((finding, index) => {
    lines.push(
      `${index + 1}. **${finding.dimension}** — ${oneLine(finding.evidence)}`,
      `   - Weight ${finding.weight}, score ${finding.score}, gap ${finding.gap}.`
    );
    if (finding.finding !== '') lines.push(`   - Finding: ${oneLine(finding.finding)}`);
    if (index < findings.length - 1) lines.push('');
  });
  return lines;
}

function directionLines(content: EvaluationReportContent): string[] {
  const lines = ['## Three directions', ''];
  content.review.directions.forEach((direction, index) => {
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

function limitationLines(content: EvaluationReportContent): string[] {
  const items =
    content.review.limitations.length === 0
      ? ['- (none recorded)']
      : content.review.limitations.map((text) => `- ${oneLine(text)}`);
  return ['## Limitations', '', ...items];
}

/** The Markdown report body; `now` supplies the date stamp in the title. */
export function renderEvaluationReport(content: EvaluationReportContent, now: Date): string {
  const stamp = now.toISOString().slice(0, DATE_STAMP_LENGTH);
  const lines = [
    `# Evaluation — ${stamp}`,
    '',
    `Status: advisory, not a gate. Preset: ${content.score.preset}. Subject: ${oneLine(content.review.subject)}. Reviewed by: ${oneLine(content.review.reviewedBy)}. Advisory flag: ${content.review.advisory ? 'yes' : 'no'}.`,
    '',
    ...scoreLines(content),
    '',
    ...gapLines(content),
    '',
    ...directionLines(content),
    ...limitationLines(content),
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
  | { ok: false; failure: EvaluationFailure };

function reportTargets(projectRoot: string, out: string | undefined, stamp: string): ReportTargets {
  const requested = out ?? `design/evaluation-${stamp}.md`;
  const paths = siblingPaths(requested);
  const markdownAbsolute = resolveInsideProject(projectRoot, paths.markdown);
  const htmlAbsolute = resolveInsideProject(projectRoot, paths.html);
  if (markdownAbsolute === null || htmlAbsolute === null) {
    return {
      ok: false,
      failure: {
        code: EVALUATION_CODES.outPathUnsafe,
        message: `The evaluation report path escapes the project root: ${requested}`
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
export async function writeEvaluationReport(
  input: WriteEvaluationReportInput
): Promise<WrittenEvaluationReport> {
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
      writeFile(targets.markdownAbsolute, renderEvaluationReport(input, now), 'utf8'),
      writeFile(targets.htmlAbsolute, renderEvaluationHtml(input, now), 'utf8')
    ]);
  } catch (error) {
    return {
      ok: false,
      failure: {
        code: EVALUATION_CODES.writeFailed,
        message: `The evaluation report could not be written: ${error instanceof Error ? error.message : 'unknown error'}`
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
