// tests/unit/services/quality/side-effects-check.test.ts
//
// MVU 6/11: the side-effect check — the read-only refusal before any spawn, the
// not-run arms and the aggregate verdict. A command is admitted only for a
// known read-only client (psql, mysql, redis-cli, kcat) and that client's
// read-only grammar; a shell, interpreter, wrapper, file/pipe indirection or
// write form is refused with the runner call count 0. A not-run can never pass.
//
// Dimensions covered:
//   - behavior: refusal, not-run arms and the aggregate verdict

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { checkEnvelope } from '~/src/cli/commands/quality-check-envelope.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { refusalOf } from '~/src/services/quality/quality-side-effects-probe.js';
import { runSideEffectsCheck } from '~/src/services/quality/quality-side-effects.js';
import type { SideEffectHttpProbe } from '~/src/services/quality/quality-side-effects-types.js';
import type { QualityCheckReport, QualityConfig } from '~/src/services/quality/quality-types.js';
import type {
  ToolProcessResult,
  ToolProcessRunner
} from '~/src/services/quality/quality-tool-types.js';

declareDimensions(
  'tests/unit/services/quality/side-effects-check.test.ts',
  ['behavior'],
  [
    { dim: 'a11y', reason: 'side-effects-evidence.test.ts asserts the envelope messages' },
    { dim: 'render', reason: 'side-effects-evidence.test.ts asserts the evidence document' },
    {
      dim: 'integration',
      reason: 'side-effects-command.test.ts exercises the injected client runner'
    }
  ]
);

const NOW = new Date('2026-12-13T13:30:00.000Z');
const ws = withTmpWorkspacePerTest('peaks-side-effects-check-');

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
}): Promise<QualityCheckReport> {
  return runSideEffectsCheck({
    projectRoot: root(),
    config: config(input.sideEffects),
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW,
    ...(input.runner === undefined ? {} : { runner: input.runner })
  });
}

function fixedRunner(result: ToolProcessResult): {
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

function neverRunner(): { runner: ToolProcessRunner; calls: () => number } {
  return fixedRunner({ exitCode: 0, stdout: '', stderr: '' });
}

function commandProbe(command: readonly string[]): unknown {
  return { kind: 'command', name: 'probe', command, expect: { exitCode: 0 } };
}

function runOne(command: readonly string[]): Promise<QualityCheckReport> {
  const { runner } = neverRunner();
  return run({ sideEffects: { probes: [commandProbe(command)] }, runner });
}

describe('(behavior) a write form or an indirection is refused before any spawn', () => {
  it('when the command mutates or delegates, should fail with no runner call', async () => {
    // given: write forms, file/pipe indirections and shells/interpreters
    // when: the side-effect check runs each
    // then: each is refused and the runner is never called
    const refused = [
      ['psql', '-c', 'DELETE FROM users'],
      ['psql', '--file=seed.sql'],
      ['psql', '-f', 'seed.sql'],
      ['psql', '-c', "COPY users FROM '/tmp/x'"],
      ['psql', '-c', "\\copy users FROM '/tmp/x'"],
      ['psql', '-c', "SELECT nextval('s')"],
      ['psql', '-c', "SELECT lo_import('/tmp/x')"],
      ['psql', '-c', "SELECT lo_export(1, '/tmp/x')"],
      ['psql', '-c', "SELECT pg_write_file('/tmp/x', 'y')"],
      ['psql', '-c', "SELECT dblink('db', 'SELECT 1')"],
      ['psql', '-c', "SELECT dblink_exec('db', 'SELECT 1')"],
      ['psql', '-c', 'SELECT lo_unlink(1)'],
      ['psql', '-c', "SELECT pg_write_binary_file('/tmp/x', 'y')"],
      ['psql', '-c', 'SELECT 1; DELETE FROM users'],
      ['mysql', '-e', "LOAD DATA INFILE '/x' INTO TABLE t"],
      ['mysql', '--init-file=/tmp/write.sql', '-e', 'SELECT 1'],
      ['mysql', '-psecret', '-e', 'SELECT 1'],
      ['mysql', '--password=x', '-e', 'SELECT 1'],
      ['redis-cli', 'SET', 'k', 'v'],
      ['redis-cli', 'INCRBY', 'k', '1'],
      ['redis-cli', '--eval', 'script.lua', 'k'],
      ['redis-cli', '--pipe'],
      ['kcat', '-P', '-t', 'topic', '-b', 'broker:9092'],
      ['kcat', '-t', 'topic', '-b', 'broker:9092'],
      ['node', '-e', 'process.env.X = "1"'],
      ['python', '-c', 'print(1)'],
      ['xargs', 'psql'],
      ['env', 'psql', '-c', 'SELECT 1'],
      ['bash', '-c', 'echo hi'],
      ['C:\\Windows\\System32\\cmd.exe', '/c', 'echo hi'],
      ['sqlite3', 'db.sqlite', 'SELECT 1']
    ];
    for (const command of refused) {
      const { runner, calls } = neverRunner();
      const report = await run({
        sideEffects: { probes: [commandProbe(command)] },
        runner
      });
      expect(report.status, command.join(' ')).toBe('fail');
      expect(report.measurements?.sideEffects?.probes[0]?.reasonCode).toBe(
        'QUALITY_SIDE_EFFECT_WRITE_REFUSED'
      );
      expect(calls()).toBe(0);
    }
  });

  it('when the binary is a shell, should name the indirection', async () => {
    // given: a bash command
    // when: the side-effect check runs
    // then: the refusal names the shell and never starts it
    const report = await runOne(['bash', '-c', 'echo hi']);
    const message = report.measurements?.sideEffects?.probes[0]?.message ?? '';
    expect(message).toMatch(/shell|interpreter|wrapper/i);
  });

  it('when a read-only SELECT uses REPLACE(), should still run it', async () => {
    // given: a SELECT that calls the scalar REPLACE function, not a write statement
    // when: the side-effect check runs
    // then: it is allowed, the runner is called once and the probe passes
    const { runner, calls } = neverRunner();
    const report = await run({
      sideEffects: {
        probes: [
          {
            kind: 'command',
            name: 'read',
            command: ['psql', '-c', "SELECT REPLACE(status, 'a', 'b') FROM orders"],
            expect: { exitCode: 0 }
          }
        ]
      },
      runner
    });
    expect(calls()).toBe(1);
    expect(report.status).toBe('pass');
  });

  it('when the allowed read clients run, should admit each one', async () => {
    // given: one read-only invocation per allow-listed client
    // when: the side-effect check runs
    // then: each is admitted and the runner is called once
    for (const command of [
      ['psql', '-c', 'SELECT 1'],
      ['mysql', '-e', 'SELECT 1'],
      ['redis-cli', 'GET', 'k'],
      ['kcat', '-C', '-t', 'topic', '-b', 'broker:9092']
    ]) {
      const { runner, calls } = neverRunner();
      const report = await run({ sideEffects: { probes: [commandProbe(command)] }, runner });
      expect(report.status, command.join(' ')).toBe('pass');
      expect(calls()).toBe(1);
    }
  });

  it('when a forged POST probe is judged, should refuse it at run time', () => {
    // given: a probe object that bypassed the config validator
    // when: the runtime refusal reads it
    // then: the non-read-only method is refused
    const forged = {
      kind: 'http',
      name: 'forged',
      urlEnv: 'X_URL',
      method: 'POST',
      timeoutMs: 1000,
      expect: { status: 200, jsonPath: null }
    } as unknown as SideEffectHttpProbe;
    expect(refusalOf(forged)).toMatch(/GET and HEAD/);
  });
});

describe('(behavior) a probe that cannot be measured is not-run', () => {
  it('when the client did not start, should be not-run, never a pass', async () => {
    // given: a client that reports no exit code (missing or killed)
    // when: the side-effect check runs
    // then: it is not-run and the check cannot pass
    const { runner } = fixedRunner({ exitCode: null, stdout: '', stderr: 'not found' });
    const report = await run({
      sideEffects: { probes: [commandProbe(['psql', '-c', 'SELECT 1'])] },
      runner
    });
    expect(report.status).toBe('not-run');
    expect(report.measurements?.sideEffects?.probes[0]?.reasonCode).toBe(
      'QUALITY_SIDE_EFFECT_COMMAND_NOT_RUN'
    );
    expect(checkEnvelope(report).code).toBe('QUALITY_SIDE_EFFECT_COMMAND_NOT_RUN');
  });

  it('when the stdout is not JSON where a path is required, should be not-run', async () => {
    // given: a read client that prints plain text
    // when: the check requires a JSON path
    // then: it is not-run, not a silent pass
    const { runner } = fixedRunner({ exitCode: 0, stdout: 'plain text', stderr: '' });
    const report = await run({
      sideEffects: {
        probes: [
          {
            kind: 'command',
            name: 'text',
            command: ['psql', '-c', 'SELECT 1'],
            expect: { stdoutJsonPath: { path: 'ok', equals: 'true' } }
          }
        ]
      },
      runner
    });
    expect(report.status).toBe('not-run');
    expect(report.measurements?.sideEffects?.probes[0]?.reasonCode).toBe(
      'QUALITY_SIDE_EFFECT_OUTPUT_UNPARSEABLE'
    );
  });

  it('when no probe is configured, should be not-run', async () => {
    // given: an empty sideEffects block
    // when: the check runs
    // then: it is not-run with the no-probes code
    const report = await run({ sideEffects: { probes: [] } });
    expect(report.status).toBe('not-run');
    expect(report.reasonCode).toBe('QUALITY_SIDE_EFFECT_NO_PROBES');
  });
});

describe('(behavior) the aggregate verdict and scorecard follow the probes', () => {
  it('when one probe fails and another passes, should fail', async () => {
    // given: a passing read and a refused write
    // when: the check runs
    // then: the fail wins over the pass
    const { runner } = neverRunner();
    const report = await run({
      sideEffects: {
        probes: [
          {
            kind: 'command',
            name: 'ok',
            command: ['psql', '-c', 'SELECT 1'],
            expect: { exitCode: 0 }
          },
          commandProbe(['redis-cli', 'DEL', 'k'])
        ]
      },
      runner
    });
    expect(report.status).toBe('fail');
    expect(report.measurements?.sideEffects?.probes).toHaveLength(2);
    expect(report.scorecard?.dimensions.map((dimension) => dimension.dimension)).toEqual([
      'probes_passed',
      'probes_measured'
    ]);
    expect(report.scorecard?.total).toBeLessThan(100);
  });

  it('when a pass sits beside a not-run, should be not-run overall', async () => {
    // given: a passing read and an unset env var
    // when: the check runs
    // then: the whole check is not-run, so it cannot pass the gate
    const { runner } = neverRunner();
    const report = await run({
      sideEffects: {
        probes: [
          {
            kind: 'command',
            name: 'ok',
            command: ['psql', '-c', 'SELECT 1'],
            expect: { exitCode: 0 }
          },
          {
            kind: 'http',
            name: 'db',
            urlEnv: 'PEAKS_SIDE_EFFECT_UNSET_URL',
            expect: { status: 200 }
          }
        ]
      },
      runner
    });
    expect(report.status).toBe('not-run');
    expect(report.measurements?.sideEffects?.probes[1]?.reasonCode).toBe(
      'QUALITY_SIDE_EFFECT_ENV_MISSING'
    );
  });
});
