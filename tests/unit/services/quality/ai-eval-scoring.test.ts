// tests/unit/services/quality/ai-eval-scoring.test.ts
//
// MVU 16: the scoring arms the check-level tests do not cover — a regex pass and
// fail with a reason, JSON-path presence, the latencyMs envelope path, an
// array-index path, and the scorecard dimensions.
//
// Dimensions covered:
//   - behavior: per-predicate scoring and reasons
//   - render:   the scorecard dimensions and weighted total
//   - integration: omitted — the fetcher is injected; a real server is used in ai-eval-check.test.ts
//   - a11y:     omitted — the AI-eval CLI test asserts exit codes and messages

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { runAiEvalCheck } from '~/src/services/quality/quality-ai-eval.js';
import { dimensionsOf, scorecardOf } from '~/src/services/quality/quality-ai-eval-judge.js';
import type {
  AiEvalFetcher,
  AiEvalTargetMeasurement
} from '~/src/services/quality/quality-ai-eval-types.js';
import type { QualityCheckReport } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/ai-eval-scoring.test.ts',
  ['behavior', 'render'],
  [
    {
      dim: 'integration',
      reason: 'the fetcher is injected; a real server is used in ai-eval-check.test.ts'
    },
    { dim: 'a11y', reason: 'the AI-eval CLI test asserts exit codes and messages' }
  ]
);

const NOW = new Date('2026-12-13T10:00:00.000Z');
const ENV_NAME = 'PEAKS_TEST_AI_EVAL_SCORING';
const ws = withTmpWorkspacePerTest('peaks-ai-eval-scoring-');

function root(): string {
  return ws().path;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function target(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'answer',
    request: { urlEnv: ENV_NAME, method: 'GET' },
    samples: 2,
    timeoutMs: 5000,
    rubric: [],
    threshold: { minPassRate: 0.5 },
    ...overrides
  };
}

function fetcherOf(texts: readonly string[]): AiEvalFetcher {
  let index = 0;
  return async () => {
    const text = texts[index] ?? texts[texts.length - 1] ?? '';
    index += 1;
    return { status: 200, text, tooLarge: false };
  };
}

async function run(rubric: unknown, texts: readonly string[]): Promise<QualityCheckReport> {
  withEnv(ENV_NAME, 'http://127.0.0.1:9');
  const aiEval = { allowLive: true, targets: [target({ rubric })] };
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ aiEval })}\n`);
  return runAiEvalCheck({
    projectRoot: root(),
    config: loadQualityConfig(root()),
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW,
    allowLive: true,
    fetcher: fetcherOf(texts)
  });
}

describe('(behavior) each predicate kind scores and explains its result', () => {
  it('when a regex matches one sample and not the other, should pass then fail with a reason', async () => {
    // given: two samples, only one of which matches the regex
    // when: the check scores them
    // then: the first passes, the second fails with the match reason
    const report = await run([{ id: 'r', kind: 'regex', value: '^yes$' }], ['yes', 'no']);
    const outcomes = report.measurements?.aiEval?.targets[0]?.outcomes ?? [];
    expect(outcomes[0]?.scores[0]?.passed).toBe(true);
    expect(outcomes[0]?.scores[0]?.reason).toContain('matches');
    expect(outcomes[1]?.scores[0]?.passed).toBe(false);
    expect(outcomes[1]?.scores[0]?.reason).toContain('does not match');
    expect(report.status).toBe('pass');
  });

  it('when a jsonPath has no expected value, should score presence', async () => {
    // given: one body with the path and one without
    // when: the check scores presence
    // then: the first is present and the second is missing
    const report = await run(
      [{ id: 'p', kind: 'jsonPath', path: 'answer' }],
      ['{"answer":"yes"}', '{"other":1}']
    );
    const outcomes = report.measurements?.aiEval?.targets[0]?.outcomes ?? [];
    expect(outcomes[0]?.scores[0]?.passed).toBe(true);
    expect(outcomes[0]?.scores[0]?.reason).toContain('present');
    expect(outcomes[1]?.scores[0]?.passed).toBe(false);
    expect(outcomes[1]?.scores[0]?.reason).toContain('missing');
  });

  it('when a jsonPath reads the latency envelope, should score it without a body field', async () => {
    // given: a latency path against a plain body
    // when: the check scores it
    // then: the latency value is present and both samples pass
    const report = await run([{ id: 'l', kind: 'jsonPath', path: 'latencyMs' }], ['yes', 'no']);
    const outcomes = report.measurements?.aiEval?.targets[0]?.outcomes ?? [];
    expect(outcomes[0]?.scores[0]?.passed).toBe(true);
    expect(outcomes[1]?.scores[0]?.passed).toBe(true);
    expect(report.status).toBe('pass');
  });

  it('when a jsonPath indexes an array, should read the nested value', async () => {
    // given: choices[0].message.content present and then different
    // when: the check scores the path
    // then: the first equals the expectation and the second names the difference
    const body = (content: string): string =>
      JSON.stringify({ choices: [{ message: { content } }] });
    const report = await run(
      [{ id: 'c', kind: 'jsonPath', path: 'choices[0].message.content', expected: 'yes' }],
      [body('yes'), body('no')]
    );
    const outcomes = report.measurements?.aiEval?.targets[0]?.outcomes ?? [];
    expect(outcomes[0]?.scores[0]?.passed).toBe(true);
    expect(outcomes[1]?.scores[0]?.passed).toBe(false);
    expect(outcomes[1]?.scores[0]?.reason).toContain('not "yes"');
  });

  it('when a jsonPath starts with $, should resolve the same body path', async () => {
    // given: $, $.answer and $answer against a body with answer yes
    // when: the check scores all three
    // then: every predicate passes
    const report = await run(
      [
        { id: 'root', kind: 'jsonPath', path: '$' },
        { id: 'dotted', kind: 'jsonPath', path: '$.answer', expected: 'yes' },
        { id: 'compact', kind: 'jsonPath', path: '$answer', expected: 'yes' }
      ],
      ['{"answer":"yes"}', '{"answer":"yes"}']
    );
    const outcomes = report.measurements?.aiEval?.targets[0]?.outcomes ?? [];
    expect(outcomes[0]?.scores.every((score) => score.passed)).toBe(true);
    expect(outcomes[1]?.scores.every((score) => score.passed)).toBe(true);
    expect(report.status).toBe('pass');
  });
});

describe('(render) the scorecard carries the three weighted dimensions', () => {
  it('when one of two samples passes, should compute pass rate, rubric score and stability', () => {
    // given: a measurement with a 0.5 pass rate, mean 75 and std dev 25
    // when: the scorecard is built
    // then: the three weighted dimensions and the rounded total are exact
    const measurement: AiEvalTargetMeasurement = {
      name: 'answer',
      urlEnv: ENV_NAME,
      method: 'GET',
      samples: 2,
      passedSamples: 1,
      passRate: 0.5,
      meanScore: 75,
      variance: 625,
      stdDev: 25,
      minPassRate: 0.5,
      thresholdMet: true,
      outcomes: []
    };
    const dimensions = dimensionsOf([measurement]);
    expect(dimensions.map((entry) => [entry.dimension, entry.score, entry.weight])).toEqual([
      ['pass_rate', 50, 0.5],
      ['rubric_score', 75, 0.3],
      ['stability', 75, 0.2]
    ]);
    expect(scorecardOf(dimensions).total).toBe(63);
  });
});
