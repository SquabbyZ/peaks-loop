// tests/unit/services/quality/ai-eval-samples.test.ts
//
// MVU 16: the AI-eval sampling and evidence arms. A closed port, a slow
// endpoint, an oversized body and a non-JSON body are each not-run, never a
// pass; two replays of one record produce the same result hash and readable
// Markdown.
//
// Dimensions covered:
//   - integration: a real loopback HTTP server, a timeout and an unreachable port
//   - render:      the measurement summary and the Markdown evidence
//   - behavior:    omitted — ai-eval-check.test.ts asserts scoring, replay and consent
//   - a11y:        omitted — the AI-eval CLI test asserts exit codes and messages

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { runAiEvalCheck } from '~/src/services/quality/quality-ai-eval.js';
import type { AiEvalFetcher } from '~/src/services/quality/quality-ai-eval-types.js';
import type { QualityCheckReport, QualityConfig } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/ai-eval-samples.test.ts',
  ['integration', 'render'],
  [
    { dim: 'behavior', reason: 'ai-eval-check.test.ts asserts scoring, replay and consent' },
    { dim: 'a11y', reason: 'the CLI envelope test asserts exit codes and messages' }
  ]
);

const NOW = new Date('2026-12-13T10:00:00.000Z');
const ENV_NAME = 'PEAKS_TEST_AI_EVAL_SAMPLES';
const ws = withTmpWorkspacePerTest('peaks-ai-eval-samples-');

let server: Server;

beforeAll(async () => {
  server = createServer((request, response) => {
    response.on('error', () => undefined);
    const url = request.url ?? '/';
    if (url === '/slow') {
      setTimeout(() => {
        response.statusCode = 200;
        response.end('{"answer":"yes"}');
      }, 400);
      return;
    }
    if (url === '/text') {
      response.statusCode = 200;
      response.end('hello there');
      return;
    }
    if (url === '/html500') {
      response.statusCode = 500;
      response.setHeader('content-type', 'text/html');
      response.end('<html><body>error</body></html>');
      return;
    }
    if (url === '/redirect') {
      response.statusCode = 301;
      response.setHeader('location', '/good');
      response.end();
      return;
    }
    if (url === '/huge') {
      response.statusCode = 200;
      response.end('x'.repeat(9000));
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

function root(): string {
  return ws().path;
}

function baseUrl(path = ''): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`;
}

async function closedPort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve, reject) =>
    probe.close((error) => (error === undefined ? resolve() : reject(error)))
  );
  return port;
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
    request: { urlEnv: ENV_NAME, method: 'GET' },
    samples: 2,
    timeoutMs: 5000,
    rubric: [
      { id: 'ok', kind: 'jsonPath', path: 'status', expected: '200' },
      { id: 'answer', kind: 'jsonPath', path: 'answer', expected: 'yes' }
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
}): Promise<QualityCheckReport> {
  return runAiEvalCheck({
    projectRoot: root(),
    config: config(input.aiEval),
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW,
    ...(input.allowLive === undefined ? {} : { allowLive: input.allowLive }),
    ...(input.replay === undefined ? {} : { replay: input.replay }),
    ...(input.fetcher === undefined ? {} : { fetcher: input.fetcher })
  });
}

function sequenceFetcher(texts: readonly string[]): AiEvalFetcher {
  let index = 0;
  return async () => {
    const text = texts[index] ?? texts[texts.length - 1] ?? '';
    index += 1;
    return { status: 200, text, tooLarge: false };
  };
}

describe('(integration) an unreachable, slow, huge or non-JSON response is not-run', () => {
  it('when the endpoint is unreachable, should be not-run', async () => {
    // given: a loopback port with no listener
    // when: the live check runs
    // then: it is not-run with the unreachable reason
    withEnv(ENV_NAME, `http://127.0.0.1:${await closedPort()}`);
    const report = await run({ aiEval: { allowLive: true, targets: [target()] }, allowLive: true });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_UNREACHABLE');
  });

  it('when a sample times out, should be not-run', async () => {
    // given: a slow endpoint and a short per-sample timeout
    // when: the live check runs
    // then: it is not-run with the timeout reason
    withEnv(ENV_NAME, baseUrl('/slow'));
    const report = await run({
      aiEval: { allowLive: true, targets: [target({ samples: 1, timeoutMs: 50 })] },
      allowLive: true
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_TIMEOUT');
  });

  it('when a response exceeds the size cap, should be not-run', async () => {
    // given: a response larger than the bounded read
    // when: the live check runs
    // then: it is not-run with the body-too-large reason
    withEnv(ENV_NAME, baseUrl('/huge'));
    const report = await run({
      aiEval: {
        allowLive: true,
        targets: [target({ rubric: [{ id: 'a', kind: 'contains', value: 'x' }] })]
      },
      allowLive: true
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_BODY_TOO_LARGE');
  });

  it('when a jsonPath is configured but the body is not JSON, should be not-run', async () => {
    // given: a plain-text response and a body-rooted jsonPath predicate
    // when: the live check runs
    // then: it is not-run with the unparseable reason
    withEnv(ENV_NAME, baseUrl('/text'));
    const report = await run({
      aiEval: { allowLive: true, targets: [target()] },
      allowLive: true
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_BODY_UNPARSEABLE');
  });

  it('when a status-only rubric sees an HTML error page, should score it rather than not-run', async () => {
    // given: an HTML 500 response and a jsonPath that reads only the status
    // when: the live check runs
    // then: the sample is scored against status and the check fails
    withEnv(ENV_NAME, baseUrl('/html500'));
    const report = await run({
      aiEval: {
        allowLive: true,
        targets: [
          target({
            rubric: [{ id: 'ok', kind: 'jsonPath', path: 'status', expected: '200' }]
          })
        ]
      },
      allowLive: true
    });
    expect(report.status).toBe('fail');
    expect(report.reasonCode).toBeNull();
    expect(report.measurements?.aiEval?.targets[0]?.passRate).toBe(0);
  });

  it('when the endpoint redirects, should score the 301 instead of following it', async () => {
    // given: a 301 response pointing at a working page
    // when: the live check runs with a status-200 rubric
    // then: the sample status is 301 and the check fails, proving no redirect was followed
    withEnv(ENV_NAME, baseUrl('/redirect'));
    const report = await run({
      aiEval: {
        allowLive: true,
        targets: [
          target({
            samples: 1,
            rubric: [{ id: 'ok', kind: 'jsonPath', path: 'status', expected: '200' }]
          })
        ]
      },
      allowLive: true
    });
    expect(report.measurements?.aiEval?.targets[0]?.outcomes[0]?.status).toBe(301);
    expect(report.status).toBe('fail');
  });

  it('when the host does not resolve, should be not-run', async () => {
    // given: an unresolvable host name
    // when: the live check runs
    // then: it is not-run as unreachable (or timed out), never a pass
    withEnv(ENV_NAME, 'http://ai-eval-no-such-host.invalid');
    const report = await run({
      aiEval: {
        allowLive: true,
        targets: [
          target({
            samples: 1,
            timeoutMs: 2000,
            rubric: [{ id: 'ok', kind: 'jsonPath', path: 'status', expected: '200' }]
          })
        ]
      },
      allowLive: true
    });
    expect(report.status).toBe('not-run');
    expect(['QUALITY_AI_EVAL_UNREACHABLE', 'QUALITY_AI_EVAL_TIMEOUT']).toContain(report.reasonCode);
  });

  it('when the TLS handshake fails, should be not-run', async () => {
    // given: https against a plain-HTTP loopback port
    // when: the live check runs
    // then: it is not-run as unreachable
    withEnv(ENV_NAME, `https://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const report = await run({
      aiEval: {
        allowLive: true,
        targets: [
          target({
            samples: 1,
            rubric: [{ id: 'ok', kind: 'jsonPath', path: 'status', expected: '200' }]
          })
        ]
      },
      allowLive: true
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_UNREACHABLE');
  });
});

describe('(render) the AI-eval evidence is repeatable and readable', () => {
  it('when the same stored samples replay twice, should keep the hash and name the rate', async () => {
    // given: one live run whose record is then replayed twice
    // when: both replay reports are built
    // then: the hash matches and the Markdown carries the rate and variance
    withEnv(ENV_NAME, baseUrl('/good'));
    const aiEval = {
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
    };
    const live = await run({
      aiEval,
      allowLive: true,
      fetcher: sequenceFetcher(['yes', 'no'])
    });
    expect(live.measurements?.aiEval?.recordPath).not.toBeNull();
    const first = await run({ aiEval, replay: true });
    const second = await run({ aiEval, replay: true });
    expect(first.resultHash).toBe(second.resultHash);
    const markdownPath = (first.evidencePath ?? '').replace(/\.json$/, '.md');
    const markdown = readFileSync(join(root(), markdownPath), 'utf8');
    expect(markdown).toContain('pass rate 0.5');
    expect(markdown).toContain('variance 625');
    expect(markdown).toContain('sample 0');
  });
});
