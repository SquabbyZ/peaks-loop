// tests/unit/cli/commands/quality-load-cli.test.ts
//
// The internal `quality check --kind load` primitive: a real loopback run exits
// 0, and an empty load config is a visible not-run (exit 2), never a pass.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { Command } from 'commander';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';

type Envelope = {
  ok: boolean;
  code?: string;
  data?: {
    kind?: string;
    status?: string;
    reasonCode?: string | null;
    measurements?: { toolVersion?: string; load?: { endpoints?: unknown[] } };
  };
};

const ENV_NAME = 'PEAKS_TEST_LOAD_CLI_BASE';
const ws = withTmpWorkspacePerTest('peaks-load-cli-');

let server: Server;

beforeAll(async () => {
  server = createServer((_request, response) => {
    response.statusCode = 200;
    response.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error === undefined ? resolve() : reject(error)))
  );
});

function write(root: string, rel: string, content: string): void {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

const ENDPOINT = {
  id: 'health',
  method: 'GET',
  path: '/ok',
  baseUrlEnv: ENV_NAME,
  p95BudgetMs: 1000,
  p99BudgetMs: 1000,
  minRps: 1,
  maxErrorRate: 0.01,
  minSamples: 3,
  timeoutMs: 5000,
  warmup: 1,
  stages: [{ connections: 1, requests: 5 }]
};

async function runJson(
  root: string,
  args: string[]
): Promise<{ exitCode: number | undefined; parsed: Envelope }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerQualityCommands(program, io);
  await program.parseAsync([...args, '--project', root, '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

describe('peaks quality check --kind load CLI', () => {
  it('when a loopback endpoint is within budget, should exit 0', async () => {
    // given: a project load config and a local server
    // when: the load check runs
    // then: the envelope is ok, the kind is load and the exit is 0
    const root = ws().path;
    withEnv(ENV_NAME, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    write(
      root,
      '.peaks/quality/config.json',
      `${JSON.stringify({ load: { endpoints: [ENDPOINT] } })}\n`
    );
    const { exitCode, parsed } = await runJson(root, ['quality', 'check', '--kind', 'load']);
    expect(exitCode).toBe(0);
    expect(parsed.ok).toBe(true);
    expect(parsed.data?.kind).toBe('load');
    expect(parsed.data?.measurements?.toolVersion).toContain('artillery@2.0.34');
    expect(parsed.data?.measurements?.load?.endpoints).toHaveLength(1);
  });

  it('when the load config is empty, should exit 2 as not-run', async () => {
    // given: no endpoint and no scenario
    // when: the load check runs
    // then: it is not-run with a named reason, never a pass
    const root = ws().path;
    write(root, '.peaks/quality/config.json', `${JSON.stringify({ load: {} })}\n`);
    const { exitCode, parsed } = await runJson(root, ['quality', 'check', '--kind', 'load']);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_LOAD_NO_TARGETS');
  });
});
