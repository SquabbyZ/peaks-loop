// tests/unit/services/quality/ai-eval-check.test.ts
//
// MVU 16: the AI capability evaluation check — the scoring, replay, consent and
// redaction arms. Real samples come from a local loopback server; the scoring
// math, threshold failure, replay with zero calls and every consent/not-run arm
// are asserted.
//
// Dimensions covered:
//   - behavior:    pass/fail/not-run, consent, threshold, scoring math, replay
//   - render:      omitted — ai-eval-samples.test.ts asserts the Markdown evidence
//   - integration: a real loopback HTTP server feeds the live runs
//   - a11y:        omitted — the AI-eval CLI test asserts exit codes and messages

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { runAiEvalCheck } from '~/src/services/quality/quality-ai-eval.js';
import type { AiEvalFetcher } from '~/src/services/quality/quality-ai-eval-types.js';
import type { QualityCheckReport, QualityConfig } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/ai-eval-check.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'ai-eval-samples.test.ts asserts the Markdown evidence' },
    { dim: 'a11y', reason: 'the CLI envelope test asserts exit codes and messages' }
  ]
);

const NOW = new Date('2026-12-13T10:00:00.000Z');
const ENV_NAME = 'PEAKS_TEST_AI_EVAL_LIVE';
const KEY_ENV = 'PEAKS_TEST_AI_EVAL_LIVE_KEY';
const SECRET_VALUE = 'Bearer sk-test-SECRET-1234567890';
const SHORT_SECRET = 'Zq9';
const ws = withTmpWorkspacePerTest('peaks-ai-eval-');

let server: Server;
let requestCount = 0;

beforeAll(async () => {
  server = createServer((request, response) => {
    requestCount += 1;
    response.on('error', () => undefined);
    const url = request.url ?? '/';
    if (url === '/bad') {
      response.statusCode = 500;
      response.end('{"answer":"no"}');
      return;
    }
    if (url === '/echo') {
      response.statusCode = 200;
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          answer: 'yes',
          seen: request.headers.authorization ?? '',
          ct: request.headers['content-type'] ?? '',
          token: 'sk-live-ABCDEFGH1234'
        })
      );
      return;
    }
    if (url === '/leak') {
      response.statusCode = 200;
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          token: 'sk-live-LEAKSECRET999',
          echo: request.headers['x-secret'] ?? ''
        })
      );
      return;
    }
    response.statusCode = 200;
    response.setHeader('content-type', 'application/json');
    response.end('{"answer":"yes"}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error === undefined ? resolve() : reject(error)))
  );
});

afterEach(() => {
  requestCount = 0;
});

function root(): string {
  return ws().path;
}

function baseUrl(path = ''): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function config(aiEval: unknown): QualityConfig {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ aiEval }, null, 2)}\n`);
  return loadQualityConfig(root());
}

function target(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'answer',
    request: {
      urlEnv: ENV_NAME,
      method: 'POST',
      body: '{"q":"hi"}',
      headers: [{ name: 'content-type', value: 'application/json' }]
    },
    samples: 2,
    timeoutMs: 5000,
    rubric: [
      { id: 'ok', kind: 'jsonPath', path: 'status', expected: '200' },
      { id: 'answer', kind: 'jsonPath', path: 'answer', expected: 'yes' },
      { id: 'fast', kind: 'maxLatencyMs', value: 5000 }
    ],
    threshold: { minPassRate: 1 },
    ...overrides
  };
}

function run(input: {
  readonly aiEval: unknown;
  readonly allowLive?: boolean;
  readonly replay?: boolean;
  readonly fetcher?: AiEvalFetcher;
  readonly configOverride?: QualityConfig;
}): Promise<QualityCheckReport> {
  return runAiEvalCheck({
    projectRoot: root(),
    config: input.configOverride ?? config(input.aiEval),
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW,
    ...(input.allowLive === undefined ? {} : { allowLive: input.allowLive }),
    ...(input.replay === undefined ? {} : { replay: input.replay }),
    ...(input.fetcher === undefined ? {} : { fetcher: input.fetcher })
  });
}

function countingFetcher(): { fetcher: AiEvalFetcher; calls: () => number } {
  let calls = 0;
  const fetcher: AiEvalFetcher = async () => {
    calls += 1;
    return { status: 200, text: '{"answer":"yes"}', tooLarge: false };
  };
  return { fetcher, calls: () => calls };
}

function sequenceFetcher(texts: readonly string[]): AiEvalFetcher {
  let index = 0;
  return async () => {
    const text = texts[index] ?? texts[texts.length - 1] ?? '';
    index += 1;
    return { status: 200, text, tooLarge: false };
  };
}

describe('(behavior) the ai-eval check scores every sample against the rubric', () => {
  it('when every sample passes the rubric, should pass with a 1.0 rate and no variance', async () => {
    // given: a loopback target that answers JSON
    // when: it is sampled twice with both consents
    // then: the check passes with a full pass rate, mean 100 and zero variance
    withEnv(ENV_NAME, baseUrl('/good'));
    const report = await run({ aiEval: { allowLive: true, targets: [target()] }, allowLive: true });
    const measured = report.measurements?.aiEval?.targets[0];
    expect(report.kind).toBe('ai-eval');
    expect(report.status).toBe('pass');
    expect(report.findings).toEqual([]);
    expect(measured?.samples).toBe(2);
    expect(measured?.passRate).toBe(1);
    expect(measured?.meanScore).toBe(100);
    expect(measured?.variance).toBe(0);
    expect(measured?.thresholdMet).toBe(true);
    expect(report.measurements?.aiEval?.recordPath).toContain('ai-eval');
  });

  it('when a sample misses a predicate, should fail below the threshold with reasons', async () => {
    // given: an endpoint that answers HTTP 500
    // when: the status predicate requires 200
    // then: the check fails and the sample carries the failing reason
    withEnv(ENV_NAME, baseUrl('/bad'));
    const report = await run({
      aiEval: {
        allowLive: true,
        targets: [
          target({
            request: { urlEnv: ENV_NAME, method: 'GET' },
            rubric: [{ id: 'ok', kind: 'jsonPath', path: 'status', expected: '200' }]
          })
        ]
      },
      allowLive: true
    });
    const measured = report.measurements?.aiEval?.targets[0];
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_AI_EVAL_BELOW_THRESHOLD');
    expect(measured?.passRate).toBe(0);
    const score = measured?.outcomes[0]?.scores[0];
    expect(score?.passed).toBe(false);
    expect(score?.reason).toContain('not "200"');
  });

  it('when samples disagree, should report the mean and the variance and warn', async () => {
    // given: one full pass and one sample that misses one of two predicates
    // when: the check scores them
    // then: the mean is 75, the variance 625, and a high-variance warning appears
    withEnv(ENV_NAME, baseUrl('/good'));
    const report = await run({
      aiEval: {
        allowLive: true,
        targets: [
          target({
            rubric: [
              { id: 'has-yes', kind: 'contains', value: 'yes' },
              { id: 'fast', kind: 'maxLatencyMs', value: 5000 }
            ],
            threshold: { minPassRate: 0.5 }
          })
        ]
      },
      allowLive: true,
      fetcher: sequenceFetcher(['yes', 'no'])
    });
    const measured = report.measurements?.aiEval?.targets[0];
    expect(measured?.passRate).toBe(0.5);
    expect(measured?.meanScore).toBe(75);
    expect(measured?.variance).toBe(625);
    expect(measured?.stdDev).toBe(25);
    expect(report.status).toBe('pass');
    expect(report.warnings.some((warning) => warning.includes('vary'))).toBe(true);
  });

  it('when the rounded rate would equal the minimum, should compare the exact rate', async () => {
    // given: two of three samples pass and the minimum is 0.6667
    // when: the check scores them
    // then: the exact rate 0.6666... is below the minimum and the check fails
    withEnv(ENV_NAME, baseUrl('/good'));
    const report = await run({
      aiEval: {
        allowLive: true,
        targets: [
          target({
            samples: 3,
            rubric: [{ id: 'has-yes', kind: 'contains', value: 'yes' }],
            threshold: { minPassRate: 0.6667 }
          })
        ]
      },
      allowLive: true,
      fetcher: sequenceFetcher(['yes', 'yes', 'no'])
    });
    expect(report.measurements?.aiEval?.targets[0]?.passRate).toBe(0.6667);
    expect(report.measurements?.aiEval?.targets[0]?.thresholdMet).toBe(false);
    expect(report.status).toBe('fail');
  });

  it('when a bare jsonPath omits body, should read the parsed body root', async () => {
    // given: a rubric path written without the body prefix
    // when: the response body carries answer yes
    // then: the predicate passes
    withEnv(ENV_NAME, baseUrl('/good'));
    const report = await run({
      aiEval: {
        allowLive: true,
        targets: [
          target({
            request: { urlEnv: ENV_NAME, method: 'GET' },
            rubric: [{ id: 'a', kind: 'jsonPath', path: 'answer', expected: 'yes' }]
          })
        ]
      },
      allowLive: true
    });
    expect(report.status).toBe('pass');
  });
});

describe('(behavior) replay re-scores stored samples with no new request', () => {
  it('when a live record exists, should replay the same scores and call nothing', async () => {
    // given: a completed live run with a stored record
    // when: the check replays it with a fetcher that would count any call
    // then: the scores match, no request is made and the mode is replay
    withEnv(ENV_NAME, baseUrl('/good'));
    const first = await run({ aiEval: { allowLive: true, targets: [target()] }, allowLive: true });
    const afterLive = requestCount;
    const spy = countingFetcher();
    const replay = await run({
      aiEval: { allowLive: true, targets: [target()] },
      replay: true,
      fetcher: spy.fetcher
    });
    expect(spy.calls()).toBe(0);
    expect(requestCount).toBe(afterLive);
    expect(replay.measurements?.aiEval?.replay).toBe(true);
    expect(replay.measurements?.aiEval?.targets[0]?.passRate).toBe(
      first.measurements?.aiEval?.targets[0]?.passRate
    );
    expect(replay.measurements?.aiEval?.recordPath).not.toBeNull();
  });

  it('when no record exists, should be not-run rather than an empty pass', async () => {
    // given: a replay requested before any live run
    // when: the check runs
    // then: it is not-run with the record-missing reason
    const report = await run({ aiEval: { allowLive: true, targets: [target()] }, replay: true });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_RECORD_MISSING');
  });
});

describe('(behavior) live sampling needs both consents', () => {
  it('when the config allows live but the check does not, should be not-run', async () => {
    // given: allowLive in the config only
    // when: the check runs without the flag
    // then: it is not-run and no request is made
    const spy = countingFetcher();
    const report = await run({
      aiEval: { allowLive: true, targets: [target()] },
      allowLive: false,
      fetcher: spy.fetcher
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_LIVE_NOT_ALLOWED');
    expect(spy.calls()).toBe(0);
  });

  it('when the check allows live but the config does not, should be not-run', async () => {
    // given: the flag only
    // when: the check runs
    // then: it is not-run and no request is made
    const spy = countingFetcher();
    const report = await run({
      aiEval: { allowLive: false, targets: [target()] },
      allowLive: true,
      fetcher: spy.fetcher
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_LIVE_NOT_ALLOWED');
    expect(spy.calls()).toBe(0);
  });

  it('when no target is configured, should be not-run', async () => {
    // given: an empty aiEval block
    // when: the check runs
    // then: it is not-run with the no-targets reason
    const report = await run({ aiEval: {}, replay: true });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_NO_TARGETS');
  });
});

describe('(behavior) secrets are redacted before storage while literals are kept', () => {
  it('when the body echoes a literal and a secret, should score raw and redact only the secret', async () => {
    // given: an endpoint that echoes the content-type literal, the authorization header and a token
    // when: a contains predicate looks for the literal and the record is stored
    // then: the live score sees the literal and the record keeps it but redacts the secret
    withEnv(ENV_NAME, baseUrl('/echo'));
    withEnv(KEY_ENV, SECRET_VALUE);
    const report = await run({
      aiEval: {
        allowLive: true,
        targets: [
          target({
            request: {
              urlEnv: ENV_NAME,
              method: 'GET',
              headers: [
                { name: 'content-type', value: 'application/json' },
                { name: 'authorization', env: KEY_ENV }
              ]
            },
            rubric: [{ id: 'ct', kind: 'contains', value: 'application/json' }]
          })
        ]
      },
      allowLive: true
    });
    expect(report.status).toBe('pass');
    const recordPath = report.measurements?.aiEval?.recordPath ?? '';
    const stored = readFileSync(join(root(), recordPath), 'utf8');
    expect(stored).not.toContain('SECRET');
    expect(stored).not.toContain('sk-live-ABCDEFGH1234');
    expect(stored).toContain('application/json');
    expect(stored).toContain('***');
  });

  it('when a predicate reason would echo a secret, should redact the evidence and the envelope', async () => {
    // given: an endpoint that echoes a short header secret and a token in fields a failing predicate reads
    // when: the live run writes its evidence and the envelope is serialised
    // then: neither the evidence files nor the envelope contain the raw secret
    withEnv(ENV_NAME, baseUrl('/leak'));
    withEnv(KEY_ENV, SHORT_SECRET);
    const report = await run({
      aiEval: {
        allowLive: true,
        targets: [
          target({
            request: {
              urlEnv: ENV_NAME,
              method: 'GET',
              headers: [{ name: 'x-secret', env: KEY_ENV }]
            },
            rubric: [
              { id: 't', kind: 'jsonPath', path: 'token', expected: 'different' },
              { id: 'e', kind: 'jsonPath', path: 'echo', expected: 'different' }
            ]
          })
        ]
      },
      allowLive: true
    });
    expect(report.status).toBe('fail');
    const evidencePath = report.evidencePath ?? '';
    const jsonText = readFileSync(join(root(), evidencePath), 'utf8');
    const markdownText = readFileSync(join(root(), evidencePath.replace(/\.json$/, '.md')), 'utf8');
    for (const text of [jsonText, markdownText, JSON.stringify(report)]) {
      expect(text).not.toContain('sk-live-LEAKSECRET999');
      expect(text).not.toContain(SHORT_SECRET);
      expect(text).toContain('***');
    }
  });
});
