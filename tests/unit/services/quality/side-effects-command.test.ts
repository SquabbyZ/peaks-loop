// tests/unit/services/quality/side-effects-command.test.ts
//
// MVU 6/11: the command side-effect probe — an allow-listed read-only client
// (psql, mysql, redis-cli, kcat) is judged through the injected process runner:
// exit code, nested JSON path and stdout text pass/fail, exactly one runner call
// per run, repeatability, and the suppression of a credential (observed,
// expected, or nested in an object) under a secret-named field.
//
// Dimensions covered:
//   - behavior: pass/fail arms, repeatability and credential suppression
//   - integration: the injected client runner; no real client is assumed installed

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { runSideEffectsCheck } from '~/src/services/quality/quality-side-effects.js';
import type { QualityCheckReport, QualityConfig } from '~/src/services/quality/quality-types.js';
import type {
  ToolProcessResult,
  ToolProcessRunner
} from '~/src/services/quality/quality-tool-types.js';

declareDimensions(
  'tests/unit/services/quality/side-effects-command.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'a11y', reason: 'side-effects-evidence.test.ts asserts the envelope messages' },
    { dim: 'render', reason: 'side-effects-evidence.test.ts asserts the evidence document' }
  ]
);

const NOW = new Date('2026-12-13T13:30:00.000Z');
const ws = withTmpWorkspacePerTest('peaks-side-effects-command-');
const JSON_OUTPUT = '{"rows":[{"id":1}],"ok":true}';

function root(): string {
  return ws().path;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function config(sideEffects: unknown): QualityConfig {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ sideEffects }, null, 2)}\n`);
  return loadQualityConfig(root());
}

function run(input: {
  sideEffects: unknown;
  runner?: ToolProcessRunner;
  configOverride?: QualityConfig;
}): Promise<QualityCheckReport> {
  return runSideEffectsCheck({
    projectRoot: root(),
    config: input.configOverride ?? config(input.sideEffects),
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW,
    ...(input.runner === undefined ? {} : { runner: input.runner })
  });
}

function outputRunner(result: ToolProcessResult): {
  runner: ToolProcessRunner;
  calls: () => number;
} {
  let calls = 0;
  return {
    runner: async () => {
      calls += 1;
      return result;
    },
    calls: () => calls
  };
}

const PSQL = ['psql', '-c', 'SELECT id, ok FROM orders'];

describe('(integration) an allow-listed read client is judged', () => {
  it('when psql prints matching JSON, should pass', async () => {
    // given: a read-only psql query whose output matches
    // when: the side-effect check runs it
    // then: the exit code, JSON path and stdout text all match
    const { runner } = outputRunner({ exitCode: 0, stdout: JSON_OUTPUT, stderr: '' });
    const report = await run({
      sideEffects: {
        probes: [
          {
            kind: 'command',
            name: 'row',
            command: PSQL,
            expect: {
              exitCode: 0,
              stdoutJsonPath: { path: 'rows[0].id', equals: '1' },
              stdoutContains: 'ok'
            }
          }
        ]
      },
      runner
    });
    expect(report.status).toBe('pass');
    expect(report.findings).toEqual([]);
    const probe = report.measurements?.sideEffects?.probes[0];
    expect(probe?.status).toBe('pass');
    expect(probe?.observed).toBe('exit code 0');
    expect(probe?.expected).toContain('rows[0].id');
  });

  it('when the same probe runs twice, should call the runner once per run and agree', async () => {
    // given: one read-only probe and a counting runner
    // when: the check runs twice on the same config
    // then: each run calls the runner exactly once and the result hashes match
    const { runner, calls } = outputRunner({ exitCode: 0, stdout: JSON_OUTPUT, stderr: '' });
    const sideEffects = {
      probes: [
        {
          kind: 'command',
          name: 'row',
          command: PSQL,
          expect: { stdoutJsonPath: { path: 'rows[0].id', equals: '1' } }
        }
      ]
    };
    const cfg = config(sideEffects);
    const first = await run({ sideEffects, configOverride: cfg, runner });
    const second = await run({ sideEffects, configOverride: cfg, runner });
    expect(calls()).toBe(2);
    expect(first.status).toBe('pass');
    expect(second.status).toBe('pass');
    expect(first.resultHash).toBe(second.resultHash);
  });

  it('when a redis GET and a kcat consume run, should each pass', async () => {
    // given: a read-only Redis GET and a kcat consumer
    // when: the check runs them through the runner
    // then: both are admitted and judged
    const redis = outputRunner({ exitCode: 0, stdout: 'value\n', stderr: '' });
    const redisReport = await run({
      sideEffects: {
        probes: [
          {
            kind: 'command',
            name: 'cache',
            command: ['redis-cli', 'GET', 'k'],
            expect: { stdoutContains: 'value' }
          }
        ]
      },
      runner: redis.runner
    });
    expect(redisReport.status).toBe('pass');
    const kcat = outputRunner({ exitCode: 0, stdout: '{"msg":1}', stderr: '' });
    const kcatReport = await run({
      sideEffects: {
        probes: [
          {
            kind: 'command',
            name: 'topic',
            command: ['kcat', '-C', '-t', 'topic', '-b', 'broker:9092'],
            expect: { stdoutJsonPath: { path: 'msg', equals: '1' } }
          }
        ]
      },
      runner: kcat.runner
    });
    expect(kcatReport.status).toBe('pass');
  });

  it('when a JSON value differs, should fail and not downgrade', async () => {
    // given: the same output with the wrong expected id
    // when: the side-effect check runs
    // then: it fails with the mismatch rule
    const { runner } = outputRunner({ exitCode: 0, stdout: JSON_OUTPUT, stderr: '' });
    const report = await run({
      sideEffects: {
        probes: [
          {
            kind: 'command',
            name: 'row',
            command: PSQL,
            expect: { stdoutJsonPath: { path: 'rows[0].id', equals: '2' } }
          }
        ]
      },
      runner
    });
    expect(report.status).toBe('fail');
    expect(report.findings?.[0]?.ruleId).toBe('QUALITY_SIDE_EFFECT_MISMATCH');
    expect(report.measurements?.sideEffects?.probes[0]?.observed).toContain('1');
  });

  it('when the exit code differs, should fail', async () => {
    // given: a client that exits 3
    // when: the check expects 0
    // then: it fails on the exit code
    const { runner } = outputRunner({ exitCode: 3, stdout: '', stderr: '' });
    const report = await run({
      sideEffects: {
        probes: [
          {
            kind: 'command',
            name: 'exit',
            command: PSQL,
            expect: { exitCode: 0 }
          }
        ]
      },
      runner
    });
    expect(report.status).toBe('fail');
    expect(report.measurements?.sideEffects?.probes[0]?.message).toMatch(/expected exit code 0/i);
  });

  it('when the stdout lacks the expected text, should not echo it back', async () => {
    // given: a client output without the configured text
    // when: the check requires it
    // then: it fails and the expected text is not stored
    const { runner } = outputRunner({ exitCode: 0, stdout: 'hello', stderr: '' });
    const report = await run({
      sideEffects: {
        probes: [
          {
            kind: 'command',
            name: 'text',
            command: PSQL,
            expect: { stdoutContains: 'goodbye-secret-text' }
          }
        ]
      },
      runner
    });
    expect(report.status).toBe('fail');
    expect(JSON.stringify(report)).not.toContain('goodbye-secret-text');
    expect(report.measurements?.sideEffects?.probes[0]?.message).toMatch(/expected text/i);
  });

  it('when the stdout path names a credential, should suppress its value', async () => {
    // given: a token value under a token-named key
    // when: the probe mismatches and the evidence is serialised
    // then: the value is shown as *** and the secret never reaches the evidence
    const { runner } = outputRunner({
      exitCode: 0,
      stdout: '{"token":"hunter2"}',
      stderr: ''
    });
    const report = await run({
      sideEffects: {
        probes: [
          {
            kind: 'command',
            name: 'cred',
            command: PSQL,
            expect: { stdoutJsonPath: { path: 'token', equals: 'other' } }
          }
        ]
      },
      runner
    });
    expect(report.status).toBe('fail');
    expect(report.measurements?.sideEffects?.probes[0]?.observed).toContain('"***"');
    expect(JSON.stringify(report)).not.toContain('hunter2');
  });

  it('when the expected stdout value is itself a secret, should suppress it too', async () => {
    // given: a token-named stdout path whose expected value is the secret
    // when: the probe mismatches and the evidence is serialised
    // then: neither the expected value nor the message carries the secret
    const { runner } = outputRunner({
      exitCode: 0,
      stdout: '{"token":"other"}',
      stderr: ''
    });
    const report = await run({
      sideEffects: {
        probes: [
          {
            kind: 'command',
            name: 'cred',
            command: PSQL,
            expect: { stdoutJsonPath: { path: 'token', equals: 'hunter2' } }
          }
        ]
      },
      runner
    });
    expect(report.status).toBe('fail');
    expect(report.measurements?.sideEffects?.probes[0]?.expected).toContain('"***"');
    expect(JSON.stringify(report)).not.toContain('hunter2');
  });

  it('when a secret is nested in an object value, should redact it recursively', async () => {
    // given: a non-secret path whose object contains a token field
    // when: the probe mismatches and the evidence is serialised
    // then: the nested value is redacted and the secret is absent
    const { runner } = outputRunner({
      exitCode: 0,
      stdout: '{"data":{"token":"abc","note":"x"}}',
      stderr: ''
    });
    const report = await run({
      sideEffects: {
        probes: [
          {
            kind: 'command',
            name: 'nested',
            command: PSQL,
            expect: { stdoutJsonPath: { path: 'data', equals: 'other' } }
          }
        ]
      },
      runner
    });
    expect(report.status).toBe('fail');
    const observed = report.measurements?.sideEffects?.probes[0]?.observed ?? '';
    expect(observed).toContain('"token":"***"');
    expect(observed).not.toContain('abc');
  });
});
