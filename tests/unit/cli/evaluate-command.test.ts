// tests/unit/cli/evaluate-command.test.ts
//
// `peaks evaluate` is the generic advisory 90-point surface: it validates a
// schemaVersion 1 review against one of six presets, computes the weighted score
// and writes the Markdown + HTML pair. It leaves `design critique` untouched.
//
// Dimensions covered:
//   - render:      the registered command's help and the success envelope
//   - behavior:    the default report path and the exit code
//   - integration: real temp projects and the filesystem writer
//   - a11y:        blocked paths exit 1 with a stable EVALUATE_* code
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import {
  DIRECTIONS,
  makeProject,
  reviewDocument,
  writeReview
} from '../evaluation/_evaluate-fixture.js';
import {
  registerEvaluationCommand,
  runEvaluate
} from '../../../src/cli/commands/evaluate-command.js';

declareDimensions('tests/unit/cli/evaluate-command.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = makeProject();
  roots.push(root);
  return root;
}

function evaluateCommand(): Command {
  const program = new Command();
  registerEvaluationCommand(program, makeCapturedIo().io);
  const command = program.commands.find((candidate) => candidate.name() === 'evaluate');
  if (command === undefined) throw new Error('evaluate is not registered');
  return command;
}

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  data: {
    advisory: boolean;
    preset: string;
    subject: string;
    total: number;
    ninety: boolean;
    dimensions: Record<string, number>;
    weights: Record<string, number>;
    topFindings: unknown[];
    directions: unknown[];
    reportPath: string;
    htmlReportPath: string;
  };
};

describe('Scenario: render — the registered command and the success envelope', () => {
  it('when the command help renders, should list the project, preset, input and out flags', () => {
    // given: the registered evaluate command
    // when: its help is rendered
    // then: every input the surface accepts appears
    const help = evaluateCommand().helpInformation();
    expect(help).toContain('--project <path>');
    expect(help).toContain('--preset <preset>');
    expect(help).toContain('--input <json>');
    expect(help).toContain('--out <path>');
    expect(help).toContain('--json');
  });

  it('when the evaluation succeeds, should print the envelope and write both reports', async () => {
    // given: a temp project holding a valid product review
    // when: evaluate runs as JSON with an explicit output path
    // then: the envelope is ok and the Markdown + HTML files exist
    const root = makeRoot();
    const input = writeReview(root, reviewDocument('product'));
    const { io, captured } = makeCapturedIo();
    await runEvaluate(
      { project: root, preset: 'product', input, out: 'design/report.md', json: true },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('evaluate');
    expect(envelope.data.total).toBe(60);
    expect(envelope.data.ninety).toBe(false);
    expect(envelope.data.preset).toBe('product');
    expect(envelope.data.subject).toBe('Checkout reliability');
    expect(envelope.data.advisory).toBe(true);
    expect(envelope.data.directions).toHaveLength(3);
    expect(envelope.data.topFindings).toHaveLength(3);
    expect(envelope.data.reportPath).toBe('design/report.md');
    expect(envelope.data.htmlReportPath).toBe('design/report.html');
    expect(existsSync(join(root, 'design', 'report.md'))).toBe(true);
    expect(existsSync(join(root, 'design', 'report.html'))).toBe(true);
    expect(process.exitCode).toBe(0);
  });

  it('when the evaluation succeeds, should write a self-contained HTML sibling', async () => {
    // given: a temp project holding a valid product review
    // when: evaluate runs
    // then: the HTML shows the total and names the three directions with no remote assets
    const root = makeRoot();
    const input = writeReview(root, reviewDocument('product'));
    const { io } = makeCapturedIo();
    await runEvaluate(
      { project: root, preset: 'product', input, out: 'design/report.md', json: true },
      io
    );
    const html = readFileSync(join(root, 'design', 'report.html'), 'utf8');
    expect(html).toContain('60 / 100');
    for (const direction of DIRECTIONS) expect(html).toContain(direction.name);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://');
  });
});

describe('Scenario: behavior — the default path and the exit code', () => {
  it('when --out is omitted, should write design/evaluation-<yyyy-mm-dd>.md', async () => {
    // given: a valid review and no --out
    // when: evaluate runs
    // then: the default report path carries the date stamp
    const root = makeRoot();
    const input = writeReview(root, reviewDocument('product'));
    const { io, captured } = makeCapturedIo();
    await runEvaluate({ project: root, preset: 'product', input, json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.data.reportPath).toMatch(/^design\/evaluation-\d{4}-\d{2}-\d{2}\.md$/);
    expect(existsSync(join(root, envelope.data.reportPath))).toBe(true);
  });
});

describe('Scenario: integration — the writer creates the parent directory', () => {
  it('when --out names a nested file, should create the directory and write both copies', async () => {
    // given: a valid review and an output path two levels deep
    // when: evaluate runs
    // then: the parent directory is created and both files exist
    const root = makeRoot();
    const input = writeReview(root, reviewDocument('engineering'));
    const { io, captured } = makeCapturedIo();
    await runEvaluate(
      {
        project: root,
        preset: 'engineering',
        input,
        out: 'reports/deep/evaluation.md',
        json: true
      },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(true);
    expect(readFileSync(join(root, 'reports/deep/evaluation.md'), 'utf8')).toContain('| tests |');
    expect(existsSync(join(root, 'reports/deep/evaluation.html'))).toBe(true);
  });
});

describe('Scenario: a11y — blocked paths exit 1 with a stable code', () => {
  it('when the preset is unknown, should exit 1 with EVALUATE_UNKNOWN_PRESET', async () => {
    // given: a review whose preset is not one of the six
    // when: evaluate runs
    // then: the envelope is not ok and the exit code is 1
    const root = makeRoot();
    const input = writeReview(root, reviewDocument('product', {}, { preset: 'unknown' }));
    const { io, captured } = makeCapturedIo();
    await runEvaluate({ project: root, preset: 'product', input, json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('EVALUATE_UNKNOWN_PRESET');
    expect(process.exitCode).toBe(1);
  });

  it('when the flag preset disagrees with the review, should exit 1', async () => {
    // given: a product review addressed with --preset design
    // when: evaluate runs
    // then: the mismatch is blocked
    const root = makeRoot();
    const input = writeReview(root, reviewDocument('product'));
    const { io, captured } = makeCapturedIo();
    await runEvaluate({ project: root, preset: 'design', input, json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('EVALUATE_PRESET_MISMATCH');
    expect(process.exitCode).toBe(1);
  });

  it('when a dimension is missing, should exit 1 with the dimensions code', async () => {
    // given: a product review without its wedge dimension
    // when: evaluate runs
    // then: the missing dimension is blocked
    const root = makeRoot();
    const review = reviewDocument('product');
    review.dimensions = (review.dimensions as Array<Record<string, unknown>>).filter(
      (dimension) => dimension.id !== 'wedge'
    );
    const input = writeReview(root, review);
    const { io, captured } = makeCapturedIo();
    await runEvaluate({ project: root, preset: 'product', input, json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.code).toBe('EVALUATE_DIMENSIONS_MISMATCH');
    expect(process.exitCode).toBe(1);
  });

  it('when an extra dimension is supplied, should exit 1 with the dimensions code', async () => {
    // given: a product review carrying one dimension too many
    // when: evaluate runs
    // then: the extra dimension is blocked
    const root = makeRoot();
    const review = reviewDocument('product');
    (review.dimensions as Array<Record<string, unknown>>).push({
      id: 'brand_equity',
      score: 4,
      evidence: 'brand evidence',
      findings: []
    });
    const input = writeReview(root, review);
    const { io, captured } = makeCapturedIo();
    await runEvaluate({ project: root, preset: 'product', input, json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.code).toBe('EVALUATE_DIMENSIONS_MISMATCH');
    expect(process.exitCode).toBe(1);
  });

  it('when a dimension is duplicated, should exit 1 with the dimensions code', async () => {
    // given: a product review listing job_clarity twice
    // when: evaluate runs
    // then: the duplicate is blocked
    const root = makeRoot();
    const review = reviewDocument('product');
    const dimensions = review.dimensions as Array<Record<string, unknown>>;
    dimensions[1] = { ...dimensions[0] };
    const input = writeReview(root, review);
    const { io, captured } = makeCapturedIo();
    await runEvaluate({ project: root, preset: 'product', input, json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.code).toBe('EVALUATE_DIMENSIONS_MISMATCH');
    expect(process.exitCode).toBe(1);
  });

  it('when a score is out of range, should exit 1 with EVALUATE_INVALID_SCORE', async () => {
    // given: a product review with a 0 score
    // when: evaluate runs
    // then: the score is refused rather than clamped
    const root = makeRoot();
    const input = writeReview(root, reviewDocument('product', { wedge: 0 }));
    const { io, captured } = makeCapturedIo();
    await runEvaluate({ project: root, preset: 'product', input, json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.code).toBe('EVALUATE_INVALID_SCORE');
    expect(process.exitCode).toBe(1);
  });

  it('when the direction count is wrong, should exit 1 with the directions code', async () => {
    // given: a review carrying only two directions
    // when: evaluate runs
    // then: the direction count is blocked
    const root = makeRoot();
    const input = writeReview(
      root,
      reviewDocument('product', {}, { directions: DIRECTIONS.slice(0, 2) })
    );
    const { io, captured } = makeCapturedIo();
    await runEvaluate({ project: root, preset: 'product', input, json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.code).toBe('EVALUATE_DIRECTIONS_INVALID');
    expect(process.exitCode).toBe(1);
  });

  it('when the input is invalid JSON, should exit 1 with the review code', async () => {
    // given: a review file that is not JSON
    // when: evaluate runs
    // then: the parse failure is blocked
    const root = makeRoot();
    const { io, captured } = makeCapturedIo();
    writeFileSync(join(root, 'review.json'), '{not json', 'utf8');
    await runEvaluate({ project: root, preset: 'product', input: 'review.json', json: true }, io);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.code).toBe('EVALUATE_REVIEW_INVALID');
    expect(process.exitCode).toBe(1);
  });

  it('when --out escapes the project, should exit 1 with the path-safety code', async () => {
    // given: a valid review and an output path outside the project
    // when: evaluate runs
    // then: nothing is written outside and the code is stable
    const root = makeRoot();
    const input = writeReview(root, reviewDocument('product'));
    const { io, captured } = makeCapturedIo();
    await runEvaluate(
      { project: root, preset: 'product', input, out: '../escape.md', json: true },
      io
    );
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.code).toBe('EVALUATE_OUT_PATH_UNSAFE');
    expect(process.exitCode).toBe(1);
  });
});
