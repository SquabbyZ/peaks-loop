// tests/unit/services/evaluation/report.test.ts
//
// The Markdown half of an evaluation and the writer for the Markdown + HTML
// pair. Covers every rendering branch (score table, verdict, gaps, direction
// letters, limitations), the sibling-path rules for `--out`, the unsafe-path
// refusal and the write-failure envelope.
//
// Dimensions covered:
//   - behavior:    section rendering, sanitising, sibling-path selection
//   - render:      the Markdown and HTML documents written for one content
//   - integration: real files in a temporary project root
//   - a11y:        the human-readable status line and refusal messages

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  renderEvaluationReport,
  writeEvaluationReport,
  type EvaluationReportInput
} from '../../../../src/services/evaluation/report.js';
import {
  EVALUATION_CODES,
  type EvaluationDirection,
  type EvaluationReview
} from '../../../../src/services/evaluation/review-schema.js';
import type { EvaluationScore } from '../../../../src/services/evaluation/score.js';

declareDimensions('tests/unit/services/evaluation/report.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-eval-report-'));
  roots.push(root);
  return root;
}

function direction(
  name: string,
  id: EvaluationDirection['id'] = 'conservative',
  changes: string[] = [`${name} change`],
  tradeoffs: string[] = [`${name} trade-off`]
): EvaluationDirection {
  return {
    id,
    name,
    thesis: `${name} thesis`,
    changes,
    tradeoffs,
    expectedScore: '60 -> 70'
  };
}

function contentWith(
  reviewPatch: Partial<EvaluationReview> = {},
  scorePatch: Partial<EvaluationScore> = {}
): EvaluationReportInput {
  return {
    review: {
      schemaVersion: 1,
      reviewedBy: 'peaks-qa',
      advisory: false,
      preset: 'product',
      subject: 'Checkout reliability',
      dimensions: [
        { id: 'job_clarity', score: 4, evidence: 'evidence one', findings: ['finding one'] },
        { id: 'segment', score: 5, evidence: 'evidence two', findings: [] }
      ],
      directions: [
        direction('Conservative', 'conservative'),
        direction('Balanced', 'balanced'),
        direction('Bold', 'bold')
      ],
      limitations: ['Single reviewer.'],
      ...reviewPatch
    },
    score: {
      preset: 'product',
      dimensions: { job_clarity: 4, segment: 5 },
      weights: { job_clarity: 20 },
      total: 88,
      ninety: false,
      topFindings: [],
      ...scorePatch
    }
  };
}

describe('behavior — section rendering branches', () => {
  it('when a dimension has no weight entry, should render weight zero and a zero weighted score', () => {
    // given: a review whose segment dimension has no entry in the weight map
    // when: the report is rendered
    // then: the missing weight falls back to 0 instead of throwing
    const content = contentWith();
    const markdown = renderEvaluationReport(content, new Date('2026-01-02T00:00:00.000Z'));
    expect(markdown).toContain('| job_clarity | 4 | 20 | 80 | evidence one |');
    expect(markdown).toContain('| segment | 5 | 0 | 0 | evidence two |');
  });

  it('when the review is below ninety, should say not yet 90 and ninety no', () => {
    // given: a score total below 90 with ninety false
    // when: the report is rendered
    // then: both the verdict line and the ninety line report the miss
    const content = contentWith({}, { total: 88, ninety: false });
    const markdown = renderEvaluationReport(content, new Date('2026-01-02T00:00:00.000Z'));
    expect(markdown).toContain('Total: **88 / 100** — not yet 90.');
    expect(markdown).toContain('Ninety: no.');
  });

  it('when the review reaches ninety, should say 90 reached and ninety yes', () => {
    // given: a score total at 90 with ninety true
    // when: the report is rendered
    // then: the reached wording is used
    const content = contentWith({}, { total: 90, ninety: true });
    const markdown = renderEvaluationReport(content, new Date('2026-01-02T00:00:00.000Z'));
    expect(markdown).toContain('Total: **90 / 100** — 90 reached.');
    expect(markdown).toContain('Ninety: yes.');
  });

  it('when evidence or text contains newlines and pipes, should collapse lines and escape table pipes', () => {
    // given: a review whose evidence, subject and reviewedBy contain newlines and pipes
    // when: the report is rendered
    // then: newlines collapse and pipes are backslash-escaped in the cell
    const content = contentWith({
      subject: 'Checkout\nreliability | v2',
      reviewedBy: 'peaks\nqa',
      dimensions: [
        { id: 'job_clarity', score: 4, evidence: 'line one\nline two | piped', findings: [] }
      ]
    });
    const markdown = renderEvaluationReport(content, new Date('2026-01-02T00:00:00.000Z'));
    expect(markdown).toContain('| line one line two \\| piped |');
    expect(markdown).toContain('Subject: Checkout reliability | v2.');
    expect(markdown).toContain('Reviewed by: peaks qa.');
  });

  it('when there are no top findings, should say no gaps were recorded', () => {
    // given: a review with an empty top-findings list
    // when: the report is rendered
    // then: the gaps section carries the explicit empty sentence
    const content = contentWith({}, { topFindings: [] });
    const markdown = renderEvaluationReport(content, new Date('2026-01-02T00:00:00.000Z'));
    expect(markdown).toContain('## Top 3 gaps\n\nNo gaps were recorded.');
  });

  it('when findings carry optional finding text, should include Finding only for non-empty text', () => {
    // given: three gaps where the first has no finding text and the others do
    // when: the report is rendered
    // then: the empty finding is omitted and the other two are rendered once each
    const content = contentWith(
      {},
      {
        topFindings: [
          {
            dimension: 'job_clarity',
            weight: 20,
            score: 3,
            gap: 40,
            evidence: 'first evidence',
            finding: ''
          },
          {
            dimension: 'segment',
            weight: 15,
            score: 4,
            gap: 15,
            evidence: 'second evidence',
            finding: 'concrete fix'
          },
          {
            dimension: 'wedge',
            weight: 15,
            score: 4,
            gap: 15,
            evidence: 'third\nevidence',
            finding: 'another fix'
          }
        ]
      }
    );
    const markdown = renderEvaluationReport(content, new Date('2026-01-02T00:00:00.000Z'));
    expect(markdown).not.toContain('Finding: \n');
    expect(markdown).toContain('Finding: concrete fix');
    expect(markdown).toContain('Finding: another fix');
    expect(markdown).toContain('1. **job_clarity** — first evidence');
    expect(markdown).toContain('3. **wedge** — third evidence');
    expect(markdown.split('Finding:').length - 1).toBe(2);
  });

  it('when there are more than three directions, should number the extra one past the letters', () => {
    // given: four directions so the fourth has no fixed letter
    // when: the report is rendered
    // then: the first three are lettered and the fourth falls back to its number
    const content = contentWith({
      directions: [
        direction('Conservative', 'conservative'),
        direction('Balanced', 'balanced'),
        direction('Bold', 'bold'),
        direction('Fourth', 'conservative', ['one', 'two'], ['cost'])
      ]
    });
    const markdown = renderEvaluationReport(content, new Date('2026-01-02T00:00:00.000Z'));
    expect(markdown).toContain('### A. Conservative (conservative)');
    expect(markdown).toContain('### C. Bold (bold)');
    expect(markdown).toContain('### 4. Fourth (conservative)');
    expect(markdown).toContain('- Change: one');
    expect(markdown).toContain('- Change: two');
    expect(markdown).toContain('- Trade-off: cost');
  });

  it('when limitations are empty, should record the explicit none marker', () => {
    // given: a review with no recorded limitations
    // when: the report is rendered
    // then: the limitations section says none were recorded and the advisory flag is yes
    const content = contentWith({
      limitations: [],
      advisory: true
    });
    const markdown = renderEvaluationReport(content, new Date('2026-01-02T00:00:00.000Z'));
    expect(markdown).toContain('## Limitations\n\n- (none recorded)');
    expect(markdown).toContain('Advisory flag: yes.');
  });
});

describe('render — the markdown document and its HTML sibling', () => {
  it('when written, should stamp the date in both documents and keep advisory wording', async () => {
    // given: a temp project and fixed clock
    // when: the report is written with the default out path
    // then: both files exist with the stamped date and self-describing wording
    const root = makeRoot();
    const now = new Date('2026-05-06T12:00:00.000Z');
    const result = await writeEvaluationReport({
      projectRoot: root,
      now: () => now,
      ...contentWith({ advisory: true })
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const markdown = readFileSync(result.absolutePath, 'utf8');
    const html = readFileSync(result.htmlAbsolutePath, 'utf8');
    expect(markdown).toContain('# Evaluation — 2026-05-06');
    expect(markdown).toContain('Status: advisory, not a gate.');
    expect(html).toContain('<title>Evaluation — 2026-05-06</title>');
    expect(html).toContain('Advisory flag: yes.');
  });

  it('when out ends in uppercase HTML, should write the HTML there and the markdown beside it', async () => {
    // given: a request whose out path ends with .HTML
    // when: the report is written
    // then: the markdown sibling replaces the extension with lowercase .md
    const root = makeRoot();
    const result = await writeEvaluationReport({
      projectRoot: root,
      out: 'reports/Custom.HTML',
      now: () => new Date('2026-05-06T12:00:00.000Z'),
      ...contentWith()
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.reportPath).toBe('reports/Custom.md');
    expect(result.htmlReportPath).toBe('reports/Custom.HTML');
    expect(existsSync(result.absolutePath)).toBe(true);
    expect(existsSync(result.htmlAbsolutePath)).toBe(true);
  });
});

describe('integration — writing the report pair on disk', () => {
  it('when out is omitted, should write the default design/evaluation pair for the stamp', async () => {
    // given: a fresh temp project with no design directory yet
    // when: the report is written with no out and an injected clock
    // then: both sibling paths are reported and exist under design/
    const root = makeRoot();
    const now = new Date('2026-05-06T12:00:00.000Z');
    const result = await writeEvaluationReport({
      projectRoot: root,
      now: () => now,
      ...contentWith()
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.reportPath).toBe('design/evaluation-2026-05-06.md');
    expect(result.htmlReportPath).toBe('design/evaluation-2026-05-06.html');
    expect(result.absolutePath).toBe(join(root, 'design', 'evaluation-2026-05-06.md'));
    expect(existsSync(result.htmlAbsolutePath)).toBe(true);
  });

  it('when out ends in .md or has no extension, should derive the html sibling correctly', async () => {
    // given: a temp project and two out spellings
    // when: each out spelling is written
    // then: .md keeps its name and swaps only the html extension; bare appends .html
    const root = makeRoot();
    const now = () => new Date('2026-05-06T12:00:00.000Z');
    const markdownOut = await writeEvaluationReport({
      projectRoot: root,
      out: 'docs/plain.md',
      now,
      ...contentWith()
    });
    const bareOut = await writeEvaluationReport({
      projectRoot: root,
      out: 'docs/noext',
      now,
      ...contentWith()
    });
    expect(markdownOut).toMatchObject({
      ok: true,
      reportPath: 'docs/plain.md',
      htmlReportPath: 'docs/plain.html'
    });
    expect(bareOut).toMatchObject({
      ok: true,
      reportPath: 'docs/noext',
      htmlReportPath: 'docs/noext.html'
    });
  });

  it('when now is omitted, should still write using the current clock', async () => {
    // given: a temp project and no injected clock
    // when: the report is written
    // then: the write succeeds and the markdown title carries an ISO date stamp
    const root = makeRoot();
    const result = await writeEvaluationReport({
      projectRoot: root,
      out: 'now-report.md',
      ...contentWith()
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const markdown = readFileSync(result.absolutePath, 'utf8');
    expect(markdown).toMatch(/^# Evaluation — \d{4}-\d{2}-\d{2}/);
  });

  it('when out escapes the project root, should refuse with the unsafe-path code and message', async () => {
    // given: a temp project and an out path with a parent traversal
    // when: the report is written
    // then: nothing is written and the failure names the requested path
    const root = makeRoot();
    const result = await writeEvaluationReport({
      projectRoot: root,
      out: '../escape.md',
      now: () => new Date('2026-05-06T12:00:00.000Z'),
      ...contentWith()
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.code).toBe(EVALUATION_CODES.outPathUnsafe);
    expect(result.failure.message).toContain('../escape.md');
  });

  it('when the parent path is a file, should return the write-failed failure instead of throwing', async () => {
    // given: a temp project where a file blocks the report directory
    // when: the report targets a path under that file
    // then: the error is captured in the structured write-failed envelope
    const root = makeRoot();
    writeFileSync(join(root, 'blocker'), 'not a directory', 'utf8');
    const result = await writeEvaluationReport({
      projectRoot: root,
      out: 'blocker/report.md',
      now: () => new Date('2026-05-06T12:00:00.000Z'),
      ...contentWith()
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.code).toBe(EVALUATION_CODES.writeFailed);
    expect(result.failure.message).toContain('The evaluation report could not be written:');
  });

  it('when a subdirectory out path is written, should create the missing parent directory', async () => {
    // given: a temp project with no nested output directory yet
    // when: the report targets a nested directory
    // then: the parent directories are created and the report exists
    const root = makeRoot();
    const result = await writeEvaluationReport({
      projectRoot: root,
      out: 'nested/deeper/report.md',
      now: () => new Date('2026-05-06T12:00:00.000Z'),
      ...contentWith()
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(existsSync(join(root, 'nested', 'deeper', 'report.md'))).toBe(true);
    expect(existsSync(join(root, 'nested', 'deeper', 'report.html'))).toBe(true);
  });
});

describe('a11y — readable status and refusal wording', () => {
  it('when the report is rendered, should open with a plain advisory status sentence', () => {
    // given: a review with a long subject and reviewer name
    // when: the report is rendered
    // then: a reader sees the advisory status, preset, subject and reviewer on one line
    const content = contentWith({ subject: 'Billing flow', reviewedBy: 'reviewer-1' });
    const markdown = renderEvaluationReport(content, new Date('2026-01-02T00:00:00.000Z'));
    expect(markdown).toContain(
      'Status: advisory, not a gate. Preset: product. Subject: Billing flow. Reviewed by: reviewer-1. Advisory flag: no.'
    );
  });

  it('when an out path is refused, should explain that it escapes the project root', async () => {
    // given: an out path pointing outside the project
    // when: the write is refused
    // then: the message names the path and says it escapes the project root
    const root = makeRoot();
    const result = await writeEvaluationReport({
      projectRoot: root,
      out: '/outside/report.md',
      ...contentWith()
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.message).toBe(
      'The evaluation report path escapes the project root: /outside/report.md'
    );
  });
});
