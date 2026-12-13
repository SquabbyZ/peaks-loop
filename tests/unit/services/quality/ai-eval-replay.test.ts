// tests/unit/services/quality/ai-eval-replay.test.ts
//
// MVU 16: replay integrity. A stored record is re-scored only when its config
// identity still matches; a changed URL, method, threshold or rubric is not-run,
// and an empty or impossible record is refused before any score.
//
// Dimensions covered:
//   - behavior:    the stale-identity and corrupt/empty record refusals
//   - integration: a real loopback server writes the record being replayed
//   - render:      omitted — ai-eval-samples.test.ts asserts the evidence document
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
import { recordDirFor } from '~/src/services/quality/quality-ai-eval-collect.js';
import type { QualityCheckReport, QualityConfig } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/ai-eval-replay.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'ai-eval-samples.test.ts asserts the evidence document' },
    { dim: 'a11y', reason: 'the AI-eval CLI test asserts exit codes and messages' }
  ]
);

const NOW = new Date('2026-12-13T10:00:00.000Z');
const ENV_NAME = 'PEAKS_TEST_AI_EVAL_REPLAY';
const OTHER_ENV = 'PEAKS_TEST_AI_EVAL_REPLAY_OTHER';
const ws = withTmpWorkspacePerTest('peaks-ai-eval-replay-');

let server: Server;

beforeAll(async () => {
  server = createServer((_request, response) => {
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

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function config(aiEval: unknown): QualityConfig {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ aiEval }, null, 2)}\n`);
  return loadQualityConfig(root());
}

const REQUEST = {
  urlEnv: ENV_NAME,
  method: 'POST',
  body: '{"q":"hi"}',
  headers: [{ name: 'content-type', value: 'application/json' }]
};

function target(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'answer',
    request: REQUEST,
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
}): Promise<QualityCheckReport> {
  return runAiEvalCheck({
    projectRoot: root(),
    config: config(input.aiEval),
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW,
    ...(input.allowLive === undefined ? {} : { allowLive: input.allowLive }),
    ...(input.replay === undefined ? {} : { replay: input.replay })
  });
}

function recordFile(): string {
  const dir = recordDirFor({
    projectRoot: root(),
    config: loadQualityConfig(root()),
    releaseId: 'rel-1',
    stage: 'pre-release'
  });
  return join(dir, 'record.json');
}

async function liveThenEdit(
  edit: (record: Record<string, unknown>) => void
): Promise<QualityConfig> {
  withEnv(ENV_NAME, baseUrl('/good'));
  const loaded = config({ allowLive: true, targets: [target()] });
  await runAiEvalCheck({
    projectRoot: root(),
    config: loaded,
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW,
    allowLive: true
  });
  const file = recordFile();
  const record = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  edit(record);
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  return loaded;
}

describe('(behavior) a stored record is refused when it cannot be re-scored', () => {
  it('when the stored record has zero samples, should be not-run', async () => {
    // given: a valid live record whose sample list is emptied
    // when: the check replays it
    // then: it is not-run, never a pass on zero samples
    await liveThenEdit((record) => {
      (record['targets'] as Array<Record<string, unknown>>)[0]!['samples'] = [];
    });
    const report = await run({ aiEval: { allowLive: true, targets: [target()] }, replay: true });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_NO_SAMPLES');
  });

  it('when the stored record has an impossible latency, should be not-run', async () => {
    // given: a valid live record whose first sample has a negative latency
    // when: the check replays it
    // then: the record is refused as corrupt, never scored into a pass
    await liveThenEdit((record) => {
      const samples = (record['targets'] as Array<Record<string, unknown>>)[0]!['samples'] as Array<
        Record<string, unknown>
      >;
      samples[0]!['latencyMs'] = -5;
    });
    const report = await run({ aiEval: { allowLive: true, targets: [target()] }, replay: true });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_RECORD_CORRUPT');
  });
});

describe('(behavior) a changed config identity is not-run, never re-scored', () => {
  async function live(patch: Record<string, unknown>): Promise<QualityCheckReport> {
    withEnv(ENV_NAME, baseUrl('/good'));
    await run({ aiEval: { allowLive: true, targets: [target()] }, allowLive: true });
    return run({ aiEval: { allowLive: true, targets: [target(patch)] }, replay: true });
  }

  it('when the url environment name changed, should be not-run as stale', async () => {
    // given: a record made with one url env name
    // when: the replay config names another
    // then: the record is refused as stale
    const report = await live({ request: { ...REQUEST, urlEnv: OTHER_ENV } });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_RECORD_STALE');
    expect(report.warnings.some((warning) => warning.includes('urlEnv'))).toBe(true);
  });

  it('when the request method changed, should be not-run as stale', async () => {
    // given: a record made with POST
    // when: the replay config asks for GET
    // then: the record is refused as stale
    const report = await live({ request: { urlEnv: ENV_NAME, method: 'GET' } });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_RECORD_STALE');
    expect(report.warnings.some((warning) => warning.includes('method'))).toBe(true);
  });

  it('when the threshold changed, should be not-run as stale', async () => {
    // given: a record made with a minimum pass rate of 1
    // when: the replay config sets 0.5
    // then: the record is refused as stale
    const report = await live({ threshold: { minPassRate: 0.5 } });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_RECORD_STALE');
    expect(report.warnings.some((warning) => warning.includes('minPassRate'))).toBe(true);
  });

  it('when the rubric changed, should be not-run as stale', async () => {
    // given: a record made with one rubric
    // when: the replay config changes a predicate
    // then: the record is refused as stale before any score
    const report = await live({
      rubric: [{ id: 'ok', kind: 'jsonPath', path: 'status', expected: '201' }]
    });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_RECORD_STALE');
    expect(report.warnings.some((warning) => warning.includes('rubric'))).toBe(true);
  });

  it('when the resolved endpoint changed, should be not-run as stale', async () => {
    // given: a record made against /good
    // when: the env resolves to /other on replay
    // then: the record is refused as stale
    withEnv(ENV_NAME, baseUrl('/good'));
    await run({ aiEval: { allowLive: true, targets: [target()] }, allowLive: true });
    withEnv(ENV_NAME, baseUrl('/other'));
    const report = await run({ aiEval: { allowLive: true, targets: [target()] }, replay: true });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_AI_EVAL_RECORD_STALE');
    expect(report.warnings.some((warning) => warning.includes('url'))).toBe(true);
  });
});
