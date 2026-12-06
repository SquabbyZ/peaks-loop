// tests/unit/evaluation/evaluate.test.ts
//
// The generic evaluation service: six preset tables, schemaVersion 1 validation,
// the deterministic weighted score, the 90 verdict, the prioritized gaps and the
// Markdown + HTML reports. The CLI surface is covered separately in
// `tests/unit/cli/evaluate-command.test.ts`.
//
// Dimensions covered:
//   - render:      report text and the self-contained HTML shape
//   - behavior:    preset tables, validation codes, scoring and top findings
//   - integration: real temp projects and the filesystem writer
//   - a11y:        blocked paths carry a stable EVALUATE_* code and message
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { DIRECTIONS, makeProject, reviewDocument, writeReview } from './_evaluate-fixture.js';
import {
  EVALUATION_CODES,
  EVALUATION_PRESET_IDS,
  PRESET_DIMENSIONS,
  buildEvaluation,
  parseEvaluationDocument,
  renderEvaluationHtml,
  renderEvaluationReport,
  scoreReview,
  writeEvaluationReport,
  type ParseResult
} from '../../../src/services/evaluation/evaluate.js';

declareDimensions('tests/unit/evaluation/evaluate.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = makeProject();
  roots.push(root);
  return root;
}

function failureOf(result: ParseResult): { code: string; message: string } {
  if (result.ok) throw new Error('expected the review to be blocked');
  return result.failure;
}

function parsed(review: Record<string, unknown>, preset?: string): ParseResult {
  const flag = preset ?? (review.preset as string);
  return parseEvaluationDocument(review, flag);
}

function buildProduct(scores: Record<string, number> = {}): ReturnType<typeof buildEvaluation> {
  const root = makeRoot();
  const review = writeReview(root, reviewDocument('product', scores));
  return buildEvaluation({ projectRoot: root, preset: 'product', input: review });
}

describe('Scenario: render — the Markdown and HTML report shape', () => {
  it('when the evaluation renders, should show the score table, total and three directions', () => {
    // given: a scored product review
    // when: the Markdown report is rendered
    // then: the table, total and all three directions appear
    const built = buildProduct();
    if (!built.ok) throw new Error('fixture should score');
    const markdown = renderEvaluationReport(built, new Date('2026-12-07T12:00:00.000Z'));
    expect(markdown).toContain('# Evaluation — 2026-12-07');
    expect(markdown).toContain('| Dimension | Score | Weight | Weighted | Evidence |');
    expect(markdown).toContain('| job_clarity | 3 | 20 | 60 | job_clarity evidence |');
    expect(markdown).toContain('- Total: **60 / 100** — not yet 90.');
    expect(markdown).toContain('## Top 3 gaps');
    expect(markdown).toContain('## Three directions');
    for (const direction of DIRECTIONS) expect(markdown).toContain(direction.name);
    expect(markdown).toContain('advisory, not a gate');
  });

  it('when the evaluation renders, should write a self-contained HTML view', () => {
    // given: a scored product review
    // when: the HTML report is rendered
    // then: it names the total, preset, subject and directions with no external assets
    const built = buildProduct();
    if (!built.ok) throw new Error('fixture should score');
    const html = renderEvaluationHtml(built, new Date('2026-12-07T12:00:00.000Z'));
    expect(html).toContain('60 / 100');
    expect(html).toContain('product');
    expect(html).toContain('Checkout reliability');
    for (const direction of DIRECTIONS) expect(html).toContain(direction.name);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://');
  });
});

describe('Scenario: behavior — presets, validation, scoring and gaps', () => {
  it('when every preset is read, should carry weights that sum to 100', () => {
    // given: the six preset tables
    // when: each weight list is summed
    // then: every preset totals exactly 100
    for (const preset of EVALUATION_PRESET_IDS) {
      const sum = PRESET_DIMENSIONS[preset].reduce((total, spec) => total + spec.weight, 0);
      expect(sum).toBe(100);
    }
  });

  it('when the preset is unknown, should block with EVALUATE_UNKNOWN_PRESET', () => {
    // given: a document whose preset is not one of the six
    // when: it is parsed
    // then: the failure names the unknown preset
    const review = reviewDocument('product', {}, { preset: 'unknown' });
    const failure = failureOf(parsed(review, 'product'));
    expect(failure.code).toBe(EVALUATION_CODES.unknownPreset);
  });

  it('when the preset flag disagrees with the review, should block with a mismatch', () => {
    // given: a product review addressed with --preset design
    // when: it is parsed
    // then: the disagreement is blocked rather than silently resolved
    const failure = failureOf(parsed(reviewDocument('product'), 'design'));
    expect(failure.code).toBe(EVALUATION_CODES.presetMismatch);
  });

  it('when a dimension is missing, should block with the dimensions code', () => {
    // given: a product review without its wedge dimension
    // when: it is parsed
    // then: the missing dimension is refused
    const review = reviewDocument('product');
    review.dimensions = (review.dimensions as Array<Record<string, unknown>>).filter(
      (dimension) => dimension.id !== 'wedge'
    );
    const failure = failureOf(parsed(review));
    expect(failure.code).toBe(EVALUATION_CODES.dimensionsMismatch);
  });

  it('when a dimension is unknown, should block with the dimensions code', () => {
    // given: a product review carrying an extra dimension
    // when: it is parsed
    // then: the extra dimension is refused
    const review = reviewDocument('product');
    (review.dimensions as Array<Record<string, unknown>>).push({
      id: 'brand_equity',
      score: 4,
      evidence: 'brand evidence',
      findings: []
    });
    const failure = failureOf(parsed(review));
    expect(failure.code).toBe(EVALUATION_CODES.dimensionsMismatch);
  });

  it('when a dimension is duplicated, should block with the dimensions code', () => {
    // given: a product review listing job_clarity twice
    // when: it is parsed
    // then: the duplicate is refused
    const review = reviewDocument('product');
    const dimensions = review.dimensions as Array<Record<string, unknown>>;
    dimensions[1] = { ...dimensions[0] };
    const failure = failureOf(parsed(review));
    expect(failure.code).toBe(EVALUATION_CODES.dimensionsMismatch);
  });

  it('when a score is not an integer in 1..5, should block with the score code', () => {
    // given: a product review with a 6 score
    // when: it is parsed
    // then: the score is refused, not clamped
    const failure = failureOf(parsed(reviewDocument('product', { segment: 6 })));
    expect(failure.code).toBe(EVALUATION_CODES.invalidScore);
  });

  it('when a dimension has empty evidence, should block with the review code', () => {
    // given: a product review whose wedge evidence is blank
    // when: it is parsed
    // then: the empty evidence is refused
    const review = reviewDocument('product');
    (review.dimensions as Array<Record<string, unknown>>)[2] = {
      ...(review.dimensions as Array<Record<string, unknown>>)[2],
      evidence: '   '
    };
    const failure = failureOf(parsed(review));
    expect(failure.code).toBe(EVALUATION_CODES.reviewInvalid);
  });

  it('when the directions are not the three ids, should block with the directions code', () => {
    // given: a review with only two directions
    // when: it is parsed
    // then: the direction count is refused
    const review = reviewDocument('product', {}, { directions: DIRECTIONS.slice(0, 2) });
    const failure = failureOf(parsed(review));
    expect(failure.code).toBe(EVALUATION_CODES.directionsInvalid);
  });

  it('when schemaVersion is not 1, should block with the schema code', () => {
    // given: a schemaVersion 2 review
    // when: it is parsed
    // then: the unsupported schema is refused
    const review = reviewDocument('product', {}, { schemaVersion: 2 });
    const failure = failureOf(parsed(review));
    expect(failure.code).toBe(EVALUATION_CODES.schemaUnsupported);
  });

  it('when every score is 3, should compute the weighted total of 60', () => {
    // given: a product review at 3 on every dimension
    // when: it is scored
    // then: 300 / 5 rounds to 60 and ninety is false
    const review = reviewDocument('product');
    const result = parsed(review);
    if (!result.ok) throw new Error('fixture should parse');
    const score = scoreReview(result.review);
    expect(score.total).toBe(60);
    expect(score.ninety).toBe(false);
  });

  it('when the total is at least 90 with a dimension below 3, should not reach ninety', () => {
    // given: a product review at 91 whose feasibility is 2
    // when: it is scored
    // then: the total clears 90 but the floor rule refuses ninety
    const review = reviewDocument('product', {
      job_clarity: 5,
      segment: 5,
      wedge: 5,
      pmf_evidence: 5,
      positioning: 5,
      feasibility: 2
    });
    const result = parsed(review);
    if (!result.ok) throw new Error('fixture should parse');
    const score = scoreReview(result.review);
    expect(score.total).toBe(91);
    expect(score.ninety).toBe(false);
  });

  it('when every score is 5, should reach ninety', () => {
    // given: a product review at 5 on every dimension
    // when: it is scored
    // then: the total is 100 and ninety is true
    const scores = Object.fromEntries(PRESET_DIMENSIONS.product.map((spec) => [spec.id, 5]));
    const result = parsed(reviewDocument('product', scores));
    if (!result.ok) throw new Error('fixture should parse');
    const score = scoreReview(result.review);
    expect(score.total).toBe(100);
    expect(score.ninety).toBe(true);
  });

  it('when gaps tie, should order the top findings by preset order', () => {
    // given: a product review whose segment and wedge share the same gap
    // when: the gaps are prioritized
    // then: the preset order breaks the tie
    const result = parsed(
      reviewDocument('product', {
        job_clarity: 2,
        segment: 3,
        wedge: 3,
        pmf_evidence: 5,
        positioning: 3,
        feasibility: 5
      })
    );
    if (!result.ok) throw new Error('fixture should parse');
    const score = scoreReview(result.review);
    expect(score.topFindings.map((finding) => finding.dimension)).toEqual([
      'job_clarity',
      'segment',
      'wedge'
    ]);
    expect(score.topFindings[0]?.gap).toBe(60);
    expect(score.topFindings[0]?.finding).toBe('job_clarity finding');
  });
});

describe('Scenario: integration — the writer and the filesystem boundaries', () => {
  it('when --out is omitted, should write design/evaluation-<yyyy-mm-dd>.md and .html', async () => {
    // given: a valid review in a temp project
    // when: the report is written with a fixed clock
    // then: both default paths carry the date stamp
    const root = makeRoot();
    const input = writeReview(root, reviewDocument('product'));
    const built = buildEvaluation({ projectRoot: root, preset: 'product', input });
    if (!built.ok) throw new Error('fixture should score');
    const written = await writeEvaluationReport({
      projectRoot: root,
      review: built.review,
      score: built.score,
      now: () => new Date('2026-12-07T12:00:00.000Z')
    });
    if (!written.ok) throw new Error('report should be written');
    expect(written.reportPath).toBe('design/evaluation-2026-12-07.md');
    expect(written.htmlReportPath).toBe('design/evaluation-2026-12-07.html');
    expect(existsSync(join(root, written.reportPath))).toBe(true);
    expect(existsSync(join(root, written.htmlReportPath))).toBe(true);
  });

  it('when --out names a nested file, should create the parent directories', async () => {
    // given: a valid review and an output path two levels deep
    // when: the report is written
    // then: the parent directory is created and both files exist
    const root = makeRoot();
    const input = writeReview(root, reviewDocument('product'));
    const built = buildEvaluation({ projectRoot: root, preset: 'product', input });
    if (!built.ok) throw new Error('fixture should score');
    const written = await writeEvaluationReport({
      projectRoot: root,
      review: built.review,
      score: built.score,
      out: 'reports/deep/evaluation.md'
    });
    if (!written.ok) throw new Error('report should be written');
    expect(written.reportPath).toBe('reports/deep/evaluation.md');
    expect(written.htmlReportPath).toBe('reports/deep/evaluation.html');
    expect(readFileSync(join(root, 'reports/deep/evaluation.md'), 'utf8')).toContain('60 / 100');
  });

  it('when the input path escapes the project, should block as unreadable', () => {
    // given: a review path outside the project root
    // when: the evaluation is built
    // then: the escape is refused
    const root = makeRoot();
    const built = buildEvaluation({
      projectRoot: root,
      preset: 'product',
      input: '../review.json'
    });
    if (built.ok) throw new Error('expected the escape to be blocked');
    expect(built.failure.code).toBe(EVALUATION_CODES.reviewUnreadable);
  });

  it('when the input is invalid JSON, should block with the review code', () => {
    // given: a file that is not JSON
    // when: the evaluation is built
    // then: the parse failure is refused
    const root = makeRoot();
    writeFileSync(join(root, 'review.json'), '{not json', 'utf8');
    const built = buildEvaluation({ projectRoot: root, preset: 'product', input: 'review.json' });
    if (built.ok) throw new Error('expected invalid JSON to be blocked');
    expect(built.failure.code).toBe(EVALUATION_CODES.reviewInvalid);
  });
});

describe('Scenario: a11y — blocked paths name a stable code and message', () => {
  it('when the review is blocked, should always carry an EVALUATE_ code and message', () => {
    // given: several malformed reviews
    // when: each is parsed
    // then: every failure is an EVALUATE_ code with a non-empty message
    const cases: Array<Record<string, unknown>> = [
      reviewDocument('product', {}, { preset: 'unknown' }),
      reviewDocument('product', {}, { schemaVersion: 7 }),
      reviewDocument('product', { segment: 0 }),
      reviewDocument('product', {}, { directions: [] })
    ];
    for (const review of cases) {
      const failure = failureOf(parsed(review, 'product'));
      expect(failure.code.startsWith('EVALUATE_')).toBe(true);
      expect(failure.message.length).toBeGreaterThan(0);
    }
  });

  it('when --out escapes the project, should block with the path-safety code', async () => {
    // given: a valid review and an output path outside the project
    // when: the report is written
    // then: nothing is written outside the project
    const root = makeRoot();
    const input = writeReview(root, reviewDocument('product'));
    const built = buildEvaluation({ projectRoot: root, preset: 'product', input });
    if (!built.ok) throw new Error('fixture should score');
    const written = await writeEvaluationReport({
      projectRoot: root,
      review: built.review,
      score: built.score,
      out: '../escape.md'
    });
    if (written.ok) throw new Error('expected the escape to be blocked');
    expect(written.failure.code).toBe(EVALUATION_CODES.outPathUnsafe);
  });
});
