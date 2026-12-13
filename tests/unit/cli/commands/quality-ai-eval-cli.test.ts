// tests/unit/cli/commands/quality-ai-eval-cli.test.ts
//
// The internal `quality check --kind ai-eval` primitive: a real loopback run
// with consent exits 0, replay re-scores the stored samples, and every refusal
// (no target, missing consent, missing record, below threshold) surfaces as its
// own exit code and code, never a pass.
//
// Dimensions covered:
//   - behavior:    exit codes and the consent/replay flags
//   - render:      the JSON envelope carries kind, status and reasonCode
//   - a11y:        the message names the missing consent or record in plain words
//   - integration: a real loopback server feeds the live run

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';

declareDimensions('tests/unit/cli/commands/quality-ai-eval-cli.test.ts', [
  'behavior',
  'render',
  'a11y',
  'integration'
]);

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data?: {
    kind?: string;
    status?: string;
    reasonCode?: string | null;
    measurements?: { aiEval?: { replay?: boolean; targets?: unknown[] } };
  };
};

const ENV_NAME = 'PEAKS_TEST_AI_EVAL_CLI';
const ws = withTmpWorkspacePerTest('peaks-ai-eval-cli-');

let server: Server;

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/leak') {
      response.statusCode = 200;
      response.setHeader('content-type', 'application/json');
      response.end('{"token":"sk-live-LEAKSECRET999"}');
      return;
    }
    response.statusCode = request.url === '/bad' ? 500 : 200;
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

function baseUrl(path = ''): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`;
}

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function target(): Record<string, unknown> {
  return {
    name: 'answer',
    request: { urlEnv: ENV_NAME, method: 'GET' },
    samples: 2,
    rubric: [
      { id: 'ok', kind: 'jsonPath', path: 'status', expected: '200' },
      { id: 'answer', kind: 'jsonPath', path: 'answer', expected: 'yes' }
    ],
    threshold: { minPassRate: 1 }
  };
}

function config(aiEval: unknown): void {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ aiEval })}\n`);
}

function root(): string {
  return ws().path;
}

async function runJson(
  args: string[]
): Promise<{ exitCode: number | undefined; parsed: Envelope }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerQualityCommands(program, io);
  await program.parseAsync([...args, '--project', root(), '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

describe('(behavior) the ai-eval kind maps status to an exit code', () => {
  it('when a live run has both consents, should exit 0 and pass', async () => {
    // given: a loopback endpoint and allowLive in the config
    // when: the check runs with --allow-live
    // then: exit 0 with the ai-eval pass code
    withEnv(ENV_NAME, baseUrl());
    config({ allowLive: true, targets: [target()] });
    const { exitCode, parsed } = await runJson([
      'quality',
      'check',
      '--kind',
      'ai-eval',
      '--allow-live'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.ok).toBe(true);
    expect(parsed.code).toBe('QUALITY_AI_EVAL_PASS');
    expect(parsed.data?.status).toBe('pass');
  });

  it('when a reason would echo a secret, should keep it out of the CLI data', async () => {
    // given: an endpoint whose token a failing predicate reads
    // when: the live check fails and prints its JSON envelope
    // then: the token is absent from the CLI data and the reason shows the redaction
    withEnv(ENV_NAME, baseUrl('/leak'));
    config({
      allowLive: true,
      targets: [
        {
          ...target(),
          rubric: [{ id: 't', kind: 'jsonPath', path: 'token', expected: 'different' }]
        }
      ]
    });
    const { exitCode, parsed } = await runJson([
      'quality',
      'check',
      '--kind',
      'ai-eval',
      '--allow-live'
    ]);
    expect(exitCode).toBe(1);
    const text = JSON.stringify(parsed);
    expect(text).not.toContain('sk-live-LEAKSECRET999');
    expect(text).toContain('***');
  });

  it('when the pass rate is below the threshold, should exit 1', async () => {
    // given: an endpoint that answers HTTP 500
    // when: the live check requires status 200
    // then: exit 1 with the ai-eval fail code and the below-threshold finding
    withEnv(ENV_NAME, baseUrl('/bad'));
    config({ allowLive: true, targets: [target()] });
    const { exitCode, parsed } = await runJson([
      'quality',
      'check',
      '--kind',
      'ai-eval',
      '--allow-live'
    ]);
    expect(exitCode).toBe(1);
    expect(parsed.code).toBe('QUALITY_AI_EVAL_FAIL');
    expect(parsed.data?.status).toBe('fail');
  });

  it('when a stored record is replayed, should exit 0 without a new sample', async () => {
    // given: a live pass that wrote a record
    // when: the check replays with --replay
    // then: exit 0 and the measurement says replay
    withEnv(ENV_NAME, baseUrl());
    config({ allowLive: true, targets: [target()] });
    await runJson(['quality', 'check', '--kind', 'ai-eval', '--allow-live']);
    process.exitCode = 0;
    const { exitCode, parsed } = await runJson([
      'quality',
      'check',
      '--kind',
      'ai-eval',
      '--replay'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.code).toBe('QUALITY_AI_EVAL_PASS');
    expect(parsed.data?.measurements?.aiEval?.replay).toBe(true);
  });
});

describe('(behavior) every refusal is a not-run, never a pass', () => {
  it('when no target is configured, should exit 2', async () => {
    // given: an empty aiEval block
    // when: the check runs
    // then: exit 2 with the no-targets reason
    config({});
    const { exitCode, parsed } = await runJson([
      'quality',
      'check',
      '--kind',
      'ai-eval',
      '--replay'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_AI_EVAL_NO_TARGETS');
  });

  it('when a live run lacks the check consent, should exit 2', async () => {
    // given: allowLive in the config but no --allow-live
    // when: the check runs
    // then: exit 2 with the live-not-allowed reason
    config({ allowLive: true, targets: [target()] });
    const { exitCode, parsed } = await runJson(['quality', 'check', '--kind', 'ai-eval']);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_AI_EVAL_LIVE_NOT_ALLOWED');
  });

  it('when replay finds no record, should exit 2', async () => {
    // given: a replay before any live run
    // when: the check runs
    // then: exit 2 with the record-missing reason
    config({ allowLive: true, targets: [target()] });
    const { exitCode, parsed } = await runJson([
      'quality',
      'check',
      '--kind',
      'ai-eval',
      '--replay'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_AI_EVAL_RECORD_MISSING');
  });
});

describe('(render) the envelope carries the ai-eval kind and reason', () => {
  it('when the check is not-run, should name the kind, status and reason', async () => {
    // given: an empty aiEval block
    // when: the check runs
    // then: the data block carries kind ai-eval, not-run and the reason code
    config({});
    const { parsed } = await runJson(['quality', 'check', '--kind', 'ai-eval', '--replay']);
    expect(parsed.data?.kind).toBe('ai-eval');
    expect(parsed.data?.status).toBe('not-run');
    expect(parsed.data?.reasonCode).toBe('QUALITY_AI_EVAL_NO_TARGETS');
  });
});

describe('(a11y) the refusal message is human-readable', () => {
  it('when consent is missing, should explain that both opt-ins are needed', async () => {
    // given: allowLive in the config but no --allow-live
    // when: the check refuses
    // then: the message names the live opt-in and replay in plain words
    config({ allowLive: true, targets: [target()] });
    const { parsed } = await runJson(['quality', 'check', '--kind', 'ai-eval']);
    expect(parsed.message ?? '').toMatch(/live opt-in/i);
    expect(parsed.message ?? '').toMatch(/replay/i);
  });
});
