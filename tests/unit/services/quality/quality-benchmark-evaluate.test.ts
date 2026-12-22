// tests/unit/services/quality/quality-benchmark-evaluate.test.ts
//
// Branch coverage for `evaluateBenchmarkDocument`: non-object rejection,
// header / environment / commands / exports / outliers validation, measured
// stats shape and bounds, improvement / regression / inconclusive / missing
// verdicts, direction and delta checks, noise and range warnings, not-measured
// outcomes, and every nullish fallback. Exports are created in a temp project.
//
// Dimensions covered: behavior, integration.
// Omitted: render (the result is a structured outcome with no renderer) and
// a11y (errors and warnings are data fields, not a user-facing surface).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { evaluateBenchmarkDocument } from '../../../../src/services/quality/quality-benchmark-evaluate.js';

declareDimensions(
  'tests/unit/services/quality/quality-benchmark-evaluate.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the result is a structured outcome with no renderer' },
    { dim: 'a11y', reason: 'errors and warnings are data fields, not a user-facing surface' }
  ]
);

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-bench-eval-'));
  roots.push(root);
  return root;
}

const BEFORE = { runs: 10, mean: 100, stddev: 1, median: 100, min: 99, max: 101, exitCode: 0 };
const AFTER = { runs: 10, mean: 90, stddev: 1, median: 90, min: 89, max: 91, exitCode: 0 };
const stats = (patch: Record<string, unknown>): Record<string, unknown> => ({
  ...BEFORE,
  ...patch
});

function baseRecord(root: string): Record<string, unknown> {
  mkdirSync(join(root, 'out'), { recursive: true });
  writeFileSync(join(root, 'out', 'bench.json'), '{}', 'utf8');
  writeFileSync(join(root, 'out', 'bench.md'), '# bench', 'utf8');
  return {
    schemaVersion: 1,
    name: 'bench',
    question: 'is it faster',
    verdict: 'improvement',
    thresholdPct: 5,
    limitations: ['single machine'],
    environment: {
      platform: 'linux',
      arch: 'x64',
      cpu: 'cpu',
      memory: '16GB',
      node: '22',
      hyperfine: '1',
      commit: 'abc',
      date: '2026-12-01T00:00:00Z'
    },
    commands: { before: 'node a.js', after: 'node b.js' },
    exports: { json: 'out/bench.json', markdown: 'out/bench.md' },
    runs: { warmup: 2, count: 10 },
    before: BEFORE,
    after: AFTER,
    outliers: { before: 0, after: 0 }
  };
}

function record(root: string, patch: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...baseRecord(root), ...patch };
}

describe('(behavior) measured verdicts and computed data', () => {
  it('when a valid improvement record is evaluated, should pass with delta and noise', () => {
    // given: a valid measured improvement record inside a temp project
    // when: the document is evaluated
    // then: it is ok with computed relative change, noise ratio and run counts
    const root = tempRoot();
    const outcome = evaluateBenchmarkDocument(record(root), root);
    expect(outcome.ok).toBe(true);
    expect(outcome.errors).toEqual([]);
    expect(outcome.warnings).toEqual([]);
    expect(outcome.data).toEqual({
      advisory: true,
      name: 'bench',
      verdict: 'improvement',
      thresholdPct: 5,
      relativeChangePct: -10,
      noiseRatio: 0.0111,
      beforeRuns: 10,
      afterRuns: 10
    });
  });
  it('when a valid regression record is evaluated, should pass with a positive change', () => {
    // given: after is slower with ranges that do not overlap before
    // when: the document is evaluated
    // then: it is ok and relativeChangePct is positive
    const root = tempRoot();
    const outcome = evaluateBenchmarkDocument(
      record(root, {
        verdict: 'regression',
        after: stats({ mean: 110, median: 110, min: 109, max: 111 })
      }),
      root
    );
    expect(outcome.ok).toBe(true);
    expect(outcome.data.relativeChangePct).toBe(10);
  });
  it('when the verdict is inconclusive, should skip direction and delta checks', () => {
    // given: an inconclusive verdict with identical ranges
    // when: the document is evaluated
    // then: no verdict error is added and only the overlap warning appears
    const root = tempRoot();
    const outcome = evaluateBenchmarkDocument(
      record(root, { verdict: 'inconclusive', after: BEFORE }),
      root
    );
    expect(outcome.ok).toBe(true);
    expect(outcome.errors).toEqual([]);
    expect(outcome.warnings).toContain('before/after ranges overlap');
  });
  it('when the verdict is not a string, should expose a null verdict and skip checks', () => {
    // given: a numeric verdict value
    // when: the document is evaluated
    // then: the verdict header error is raised and the outcome data verdict is null
    const root = tempRoot();
    const outcome = evaluateBenchmarkDocument(record(root, { verdict: 123 }), root);
    expect(outcome.ok).toBe(false);
    expect(outcome.data.verdict).toBeNull();
    expect(outcome.errors).toContain(
      'verdict must be one of: improvement, regression, inconclusive, not-measured'
    );
  });
  it('when thresholdPct is missing, should skip the delta check and null it', () => {
    // given: an improvement record with no finite threshold percentage
    // when: the document is evaluated
    // then: the header error is reported but no below-threshold delta error is added
    const root = tempRoot();
    const outcome = evaluateBenchmarkDocument(record(root, { thresholdPct: undefined }), root);
    expect(outcome.ok).toBe(false);
    expect(outcome.errors).toContain('thresholdPct must be a finite number >= 0');
    expect(outcome.errors.some((error) => error.includes('below thresholdPct'))).toBe(false);
    expect(outcome.data.thresholdPct).toBeNull();
  });
  it('when the direction contradicts the means, should report direction errors', () => {
    // given: an improvement with a higher after mean and a regression with a lower one
    // when: both documents are evaluated
    // then: each reports a direction mismatch
    const root = tempRoot();
    const wrongImprovement = evaluateBenchmarkDocument(
      record(root, {
        verdict: 'improvement',
        after: stats({ mean: 110, median: 110, min: 109, max: 111 })
      }),
      root
    );
    expect(wrongImprovement.ok).toBe(false);
    expect(wrongImprovement.errors).toContain('improvement direction does not match the means');
    const wrongRegression = evaluateBenchmarkDocument(
      record(root, { verdict: 'regression', after: AFTER }),
      root
    );
    expect(wrongRegression.ok).toBe(false);
    expect(wrongRegression.errors).toContain('regression direction does not match the means');
  });
  it('when the change magnitude is below thresholdPct, should report a delta error', () => {
    // given: an improvement of only 1.5 percent against a 5 percent threshold
    // when: the document is evaluated
    // then: the below-threshold delta error is present
    const root = tempRoot();
    const outcome = evaluateBenchmarkDocument(
      record(root, { after: stats({ mean: 98.5, median: 98.5, min: 98, max: 99 }) }),
      root
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.errors.some((error) => error.includes('is below thresholdPct 5%'))).toBe(true);
  });
});
describe('(behavior) noise, range overlap and stats shapes', () => {
  it('when before or after noise exceeds the limit, should report it and warn', () => {
    // given: one record noisy before and one noisy after
    // when: both are evaluated
    // then: each has the noise error and the inconclusive warning
    const root = tempRoot();
    const noisyBefore = evaluateBenchmarkDocument(
      record(root, { before: stats({ stddev: 6, min: 99.5, max: 100.5 }) }),
      root
    );
    expect(noisyBefore.ok).toBe(false);
    expect(noisyBefore.errors).toContain('stddev/mean exceeds 5%; verdict must be inconclusive');
    expect(noisyBefore.warnings).toContain('stddev/mean exceeds 5%; treat result as inconclusive');
    const noisyAfter = evaluateBenchmarkDocument(
      record(root, { after: stats({ mean: 90, median: 90, stddev: 5, min: 89, max: 91 }) }),
      root
    );
    expect(noisyAfter.errors).toContain('stddev/mean exceeds 5%; verdict must be inconclusive');
    expect(noisyAfter.warnings).toContain('stddev/mean exceeds 5%; treat result as inconclusive');
  });
  it('when before and after ranges overlap, should report the overlap and warn', () => {
    // given: an improvement whose after range still overlaps the before range
    // when: the document is evaluated
    // then: the overlap error and the overlap warning are both present
    const root = tempRoot();
    const outcome = evaluateBenchmarkDocument(
      record(root, { after: stats({ mean: 90, median: 90, min: 80, max: 100 }) }),
      root
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.errors).toContain('before/after ranges overlap; verdict must be inconclusive');
    expect(outcome.warnings).toContain('before/after ranges overlap');
  });
  it('when before or after is not an object, should report the object error and fail', () => {
    // given: a record with a string before and a record with a null after
    // when: both are evaluated
    // then: each names the offending variant and leaves measured data empty
    const root = tempRoot();
    const badBefore = evaluateBenchmarkDocument(record(root, { before: 'bad' }), root);
    expect(badBefore.ok).toBe(false);
    expect(badBefore.errors).toContain('before must be an object');
    expect(badBefore.data.relativeChangePct).toBeNull();
    const badAfter = evaluateBenchmarkDocument(record(root, { after: null }), root);
    expect(badAfter.ok).toBe(false);
    expect(badAfter.errors).toContain('after must be an object');
    expect(badAfter.data.noiseRatio).toBeNull();
  });
  it('when stats fail shape checks, should report each invalid field', () => {
    // given: before stats with a bad runs count, non-finite fields and exitCode
    // when: the document is evaluated
    // then: each field error is reported
    const root = tempRoot();
    const outcome = evaluateBenchmarkDocument(
      record(root, {
        before: {
          runs: '10',
          mean: 'x',
          stddev: Number.NaN,
          median: 1,
          min: 1,
          max: 1,
          exitCode: 1
        },
        after: stats({ exitCode: 2 })
      }),
      root
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.errors).toContain('before.runs must be an integer >= 10');
    expect(outcome.errors).toContain('before.mean must be a finite number');
    expect(outcome.errors).toContain('before.stddev must be a finite number');
    expect(outcome.errors).toContain('before.exitCode must be 0');
    expect(outcome.errors).toContain('after.exitCode must be 0');
  });
  it('when stats violate bounds, should report mean, stddev and ordering errors', () => {
    // given: a zero/non-positive mean, negative stddev and both median orderings
    // when: the documents are evaluated
    // then: every bound violation is named
    const root = tempRoot();
    const first = evaluateBenchmarkDocument(
      record(root, { before: stats({ mean: 0, stddev: -1, median: 60, min: 10, max: 50 }) }),
      root
    );
    expect(first.ok).toBe(false);
    expect(first.errors).toContain('before.mean must be > 0');
    expect(first.errors).toContain('before.stddev must be >= 0');
    expect(first.errors).toContain('before must satisfy min <= median <= max');
    const second = evaluateBenchmarkDocument(
      record(root, { before: stats({ min: 70, median: 60, max: 80 }) }),
      root
    );
    expect(second.errors).toContain('before must satisfy min <= median <= max');
  });
  it('when runs metadata is invalid, should report runs errors and use defaults', () => {
    // given: runs as a string, non-integer or zero warmup and count below minimum
    // when: each record is evaluated
    // then: the matching runs error is reported
    const root = tempRoot();
    const notObject = evaluateBenchmarkDocument(record(root, { runs: 'bad' }), root);
    expect(notObject.errors).toContain('runs must be an object');
    const badWarmup = evaluateBenchmarkDocument(
      record(root, { runs: { warmup: 'x', count: 10 } }),
      root
    );
    expect(badWarmup.errors).toContain('runs.warmup must be an integer >= 1');
    const zeroWarmup = evaluateBenchmarkDocument(
      record(root, { runs: { warmup: 0, count: 10 } }),
      root
    );
    expect(zeroWarmup.errors).toContain('runs.warmup must be an integer >= 1');
    const lowCount = evaluateBenchmarkDocument(
      record(root, { runs: { warmup: 1, count: 5 }, before: stats({ runs: 4 }) }),
      root
    );
    expect(lowCount.errors).toContain('runs.count must be an integer >= 10');
    expect(lowCount.errors).toContain('before.runs must be an integer >= 5');
  });
});
describe('(behavior) header, environment, commands, exports and outliers', () => {
  it('when header fields are invalid, should collect header errors and null missing data', () => {
    // given: a record with every header field invalid
    // when: the document is evaluated
    // then: every header error is present and non-text name is null
    const root = tempRoot();
    const outcome = evaluateBenchmarkDocument(
      record(root, {
        schemaVersion: 2,
        name: '',
        question: '   ',
        verdict: 'bogus',
        thresholdPct: -1,
        limitations: ['ok', 2]
      }),
      root
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.errors).toContain('schemaVersion must be 1');
    expect(outcome.errors).toContain('name must be a non-empty string');
    expect(outcome.errors).toContain('question must be a non-empty string');
    expect(outcome.errors).toContain(
      'verdict must be one of: improvement, regression, inconclusive, not-measured'
    );
    expect(outcome.errors).toContain('thresholdPct must be a finite number >= 0');
    expect(outcome.errors).toContain('limitations must be an array of strings');
    expect(outcome.data.name).toBeNull();
  });
  it('when environment is invalid, should report missing fields and invalid dates', () => {
    // given: a non-object environment and an environment with a bad date
    // when: both documents are evaluated
    // then: the object error and the field/date errors are reported
    const root = tempRoot();
    const notObject = evaluateBenchmarkDocument(record(root, { environment: 'bad' }), root);
    expect(notObject.errors).toContain('environment must be an object');
    const env = baseRecord(root).environment as Record<string, unknown>;
    const badDate = evaluateBenchmarkDocument(
      record(root, { environment: { ...env, date: 'not-a-date' } }),
      root
    );
    expect(badDate.errors).toContain('environment.date must be a valid date');
    const missing = evaluateBenchmarkDocument(record(root, { environment: {} }), root);
    expect(missing.errors).toContain('environment.platform must be non-empty');
    expect(missing.errors).toContain('environment.date must be non-empty');
  });
  it('when commands are invalid, should report command object and field errors', () => {
    // given: a non-object commands value and commands with bad before and after
    // when: both documents are evaluated
    // then: the object error and the before/after field errors are reported
    const root = tempRoot();
    const notObject = evaluateBenchmarkDocument(record(root, { commands: 'bad' }), root);
    expect(notObject.errors).toContain('commands must be an object');
    const badFields = evaluateBenchmarkDocument(
      record(root, { commands: { before: '', after: 5 } }),
      root
    );
    expect(badFields.errors).toContain('commands.before must be non-empty');
    expect(badFields.errors).toContain('commands.after must be non-empty');
  });
  it('when exports are invalid, should report object and path errors', () => {
    // given: a non-object exports value and paths that escape or miss
    // when: the documents are evaluated
    // then: the object error and each path error are reported
    const root = tempRoot();
    const notObject = evaluateBenchmarkDocument(record(root, { exports: 'bad' }), root);
    expect(notObject.errors).toContain('exports must be an object with json and markdown paths');
    const missing = evaluateBenchmarkDocument(
      record(root, { exports: { json: 123, markdown: 'missing.md' } }),
      root
    );
    expect(missing.errors).toContain('exports.json must exist inside the project root');
    expect(missing.errors).toContain('exports.markdown must exist inside the project root');
    const outside = evaluateBenchmarkDocument(
      record(root, { exports: { json: '../outside.json', markdown: 'out/bench.md' } }),
      root
    );
    expect(outside.errors).toContain('exports.json must exist inside the project root');
  });
  it('when outliers are invalid, should report outlier object and count errors', () => {
    // given: a non-object outliers value and negative/non-integer counts
    // when: both documents are evaluated
    // then: the object error and count errors are reported
    const root = tempRoot();
    const notObject = evaluateBenchmarkDocument(record(root, { outliers: 'bad' }), root);
    expect(notObject.errors).toContain('outliers must be an object with before and after counts');
    const badCounts = evaluateBenchmarkDocument(
      record(root, { outliers: { before: -1, after: 1.5 } }),
      root
    );
    expect(badCounts.errors).toContain('outliers.before must be a non-negative integer');
    expect(badCounts.errors).toContain('outliers.after must be a non-negative integer');
  });
});
describe('(behavior) non-object and not-measured outcomes', () => {
  it('when the input is not an object, should fail with the object requirement', () => {
    // given: null, an array and a string as the record
    // when: each is evaluated
    // then: each fails with the object error and null data fields
    const root = tempRoot();
    for (const value of [null, [], 'text']) {
      const outcome = evaluateBenchmarkDocument(value, root);
      expect(outcome.ok).toBe(false);
      expect(outcome.errors).toEqual(['benchmark evidence must be a JSON object']);
      expect(outcome.warnings).toEqual([]);
      expect(outcome.data).toEqual({
        advisory: true,
        name: null,
        verdict: null,
        thresholdPct: null,
        relativeChangePct: null,
        noiseRatio: null,
        beforeRuns: null,
        afterRuns: null
      });
    }
  });
  it('when a not-measured record has a reason, should pass with an advisory warning', () => {
    // given: a not-measured record with a non-empty reason
    // when: the document is evaluated
    // then: it is ok and warns the evidence cannot support a performance claim
    const root = tempRoot();
    const outcome = evaluateBenchmarkDocument(
      record(root, { verdict: 'not-measured', notMeasuredReason: 'no comparable host' }),
      root
    );
    expect(outcome.ok).toBe(true);
    expect(outcome.errors).toEqual([]);
    expect(outcome.warnings).toContain(
      'verdict is not-measured; this evidence cannot support a performance claim'
    );
    expect(outcome.data.verdict).toBe('not-measured');
    expect(outcome.data.relativeChangePct).toBeNull();
  });
  it('when a not-measured record lacks a reason, should fail with the reason error', () => {
    // given: a not-measured record whose reason is whitespace
    // when: the document is evaluated
    // then: the missing-reason error is reported and ok is false
    const root = tempRoot();
    const outcome = evaluateBenchmarkDocument(
      record(root, { verdict: 'not-measured', notMeasuredReason: '   ' }),
      root
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.errors).toContain('not-measured verdict requires a non-empty notMeasuredReason');
  });
  it('when a not-measured record also has a header error, should fail with both findings', () => {
    // given: a not-measured record with a wrong schema version
    // when: the document is evaluated
    // then: both the header error and the advisory warning are returned
    const root = tempRoot();
    const outcome = evaluateBenchmarkDocument(
      record(root, { schemaVersion: 0, verdict: 'not-measured', notMeasuredReason: 'skipped' }),
      root
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.errors).toContain('schemaVersion must be 1');
    expect(outcome.warnings).toContain(
      'verdict is not-measured; this evidence cannot support a performance claim'
    );
  });
});
