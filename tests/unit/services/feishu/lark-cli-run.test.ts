// tests/unit/services/feishu/lark-cli-run.test.ts
//
// The execution wrapper over a real child process. It never invokes lark-cli:
// the child is the current Node binary, so the test proves the wrapper's
// argument-array and timeout behaviour without any external software.
//
// Dimensions: render is omitted because the wrapper's subject is process
// behaviour and error facts.

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { runLarkCli } from '../../../../src/services/feishu/lark-cli-run.js';

declareDimensions(
  'tests/unit/services/feishu/lark-cli-run.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'the wrapper reports process facts, not a rendered output surface' }]
);

const NODE = process.execPath;

describe('Scenario: (integration) — a real process boundary', () => {
  it('when the child writes to both streams, should capture them and report success', async () => {
    // given: a Node child that prints to stdout and stderr
    // when: the wrapper runs it
    // then: both streams and exit code 0 are reported
    const result = await runLarkCli({
      executable: NODE,
      args: ['-e', 'process.stdout.write("out");process.stderr.write("err")']
    });
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('out');
    expect(result.stderr).toBe('err');
    expect(result.timedOut).toBe(false);
  });

  it('when the child exits non-zero, should report the exit code and failure', async () => {
    // given: a Node child that exits 7
    // when: the wrapper runs it
    // then: the failure carries the numeric code
    const result = await runLarkCli({ executable: NODE, args: ['-e', 'process.exit(7)'] });
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(7);
  });
});

describe('Scenario: (a11y) — failure facts are legible', () => {
  it('when the executable is missing, should report the spawn error code', async () => {
    // given: a path that does not exist
    // when: the wrapper tries to run it
    // then: ENOENT is reported instead of a fabricated result
    const missing = join(tmpdir(), `peaks-feishu-missing-${Date.now()}`);
    const result = await runLarkCli({ executable: missing, args: [] });
    expect(result.ok).toBe(false);
    expect(result.spawnErrorCode).toBe('ENOENT');
  });

  it('when the child outlives the timeout, should report a timeout', async () => {
    // given: a child that sleeps past the wrapper's budget
    // when: the wrapper runs it with a short timeout
    // then: the timeout fact is reported and the child is stopped
    const result = await runLarkCli({
      executable: NODE,
      args: ['-e', 'setTimeout(() => {}, 10000)'],
      timeoutMs: 200
    });
    expect(result.ok).toBe(false);
    expect(result.timedOut).toBe(true);
  });

  it('when arguments contain spaces and shell syntax, should pass them literally', async () => {
    // given: arguments that a shell would split or expand
    // when: the wrapper runs the child
    // then: the child receives the exact strings
    const result = await runLarkCli({
      executable: NODE,
      args: ['-e', 'process.stdout.write(process.argv.slice(1).join("|"))', 'a b', '$(whoami)']
    });
    expect(result.stdout).toBe('a b|$(whoami)');
  });
});
