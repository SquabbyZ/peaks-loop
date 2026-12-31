// tests/unit/cli/feishu-commands.test.ts
//
// The `peaks feishu` command family: registration, JSON envelopes and exit
// codes. The service dependencies are injected, so no real lark-cli runs.
//
// Dimensions: integration is omitted because the external process is injected
// at the service boundary rather than reached through this layer.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { makeCapturedIo } from '../_setup/io.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import {
  registerFeishuCommands,
  runFeishuDocRead,
  runFeishuStatus,
  runFeishuTasksList
} from '../../../src/cli/commands/feishu-commands.js';
import { runFeishuConnect } from '../../../src/cli/commands/feishu-connect-command.js';
import type {
  RunLarkCliFn,
  RunLarkCliInput,
  RunLarkCliResult
} from '../../../src/services/feishu/lark-cli-run.js';
import type { FeishuDeps } from '../../../src/services/feishu/feishu-service.js';

declareDimensions(
  'tests/unit/cli/feishu-commands.test.ts',
  ['render', 'behavior', 'a11y'],
  [{ dim: 'integration', reason: 'the child process is injected at the service boundary' }]
);

let savedExitCode: typeof process.exitCode;
beforeEach(() => {
  savedExitCode = process.exitCode;
});
afterEach(() => {
  process.exitCode = savedExitCode;
});

function okRun(overrides: Partial<RunLarkCliResult> = {}): RunLarkCliResult {
  return {
    ok: true,
    exitCode: 0,
    stdout: '',
    stderr: '',
    timedOut: false,
    spawnErrorCode: null,
    ...overrides
  };
}

function scripted(keys: Record<string, RunLarkCliResult>): RunLarkCliFn {
  return async (input: RunLarkCliInput) =>
    keys[input.args.join(' ')] ?? okRun({ ok: false, exitCode: 1, stderr: 'unscripted' });
}

function installed(deps: { runner: RunLarkCliFn }): FeishuDeps {
  return {
    resolver: () => ({ ok: true, executablePath: '/fake/lark-cli', source: 'path' }),
    runner: deps.runner
  };
}

function feishuCommand(): Command {
  const program = new Command();
  registerFeishuCommands(program, makeCapturedIo().io);
  const feishu = program.commands.find((command) => command.name() === 'feishu');
  if (feishu === undefined) throw new Error('feishu is not registered');
  return feishu;
}

describe('Scenario: (behavior) — the command tree', () => {
  it('when feishu is registered, should expose status, connect, doc read and tasks list', () => {
    // given: the registered command family
    // when: its children are inspected
    // then: every documented leaf exists and offers --json
    const feishu = feishuCommand();
    const names = feishu.commands.map((command) => command.name());
    expect(names).toEqual(expect.arrayContaining(['status', 'connect', 'doc', 'tasks']));
    const doc = feishu.commands.find((command) => command.name() === 'doc');
    const tasks = feishu.commands.find((command) => command.name() === 'tasks');
    expect(doc?.commands.map((command) => command.name())).toContain('read');
    expect(tasks?.commands.map((command) => command.name())).toContain('list');
    const status = feishu.commands.find((command) => command.name() === 'status');
    const docRead = doc?.commands.find((command) => command.name() === 'read');
    const tasksList = tasks?.commands.find((command) => command.name() === 'list');
    for (const leaf of [status, docRead, tasksList]) {
      expect(leaf?.options.some((option) => option.long === '--json')).toBe(true);
    }
    const connect = feishu.commands.find((command) => command.name() === 'connect');
    expect(connect?.options.some((option) => option.long === '--device-code')).toBe(true);
    expect(connect?.options.some((option) => option.long === '--scope')).toBe(true);
  });
});

describe('Scenario: (render) — JSON envelopes', () => {
  it('when status succeeds, should print an ok envelope with install facts', async () => {
    // given: an installed, authenticated CLI
    // when: status runs as JSON
    // then: the envelope names the command and carries the facts
    const { io, captured } = makeCapturedIo();
    const runner = scripted({
      '--version': okRun({ stdout: 'lark-cli version 1.2.3' }),
      'auth status --json': okRun({ stdout: '{"identity":"user","appId":"cli_x"}' })
    });
    await runFeishuStatus({ json: true }, io, installed({ runner }));
    const out = JSON.parse(captured.text()) as {
      ok: boolean;
      command: string;
      data: { version: string; authenticated: boolean };
    };
    expect(out.ok).toBe(true);
    expect(out.command).toBe('feishu status');
    expect(out.data.version).toBe('1.2.3');
    expect(out.data.authenticated).toBe(true);
  });

  it('when connect starts a pending login, should print the URL and device code', async () => {
    // given: no authenticated identity and a successful no-wait login
    // when: the connect runner runs as JSON
    // then: the envelope carries the pending URL through the command surface
    const { io, captured } = makeCapturedIo();
    const runner = scripted({
      'auth status --json': okRun({ stdout: '{"identity":"none"}' }),
      'auth login --recommend --no-wait --json': okRun({
        stdout: JSON.stringify({
          verification_url: 'https://open.feishu.cn/authorize?code=abc',
          device_code: 'dc-1',
          expires_in: 600
        })
      })
    });
    await runFeishuConnect({ json: true }, io, installed({ runner }));
    const out = JSON.parse(captured.text()) as {
      ok: boolean;
      command: string;
      data: { state: string; url: string; deviceCode: string };
    };
    expect(out.ok).toBe(true);
    expect(out.command).toBe('feishu connect');
    expect(out.data.state).toBe('pending');
    expect(out.data.url).toBe('https://open.feishu.cn/authorize?code=abc');
    expect(out.data.deviceCode).toBe('dc-1');
  });

  it('when connect is given --scope, should pass it through and print the scopes', async () => {
    // given: an authenticated status and a no-wait login for a requested scope
    // when: the connect runner runs as JSON with a scope
    // then: the envelope carries the pending link and the requested scopes
    const { io, captured } = makeCapturedIo();
    const runner = scripted({
      'auth status --json': okRun({ stdout: '{"identity":"user"}' }),
      'auth login --scope minutes:minutes.basic:read --no-wait --json': okRun({
        stdout: JSON.stringify({
          verification_url: 'https://open.feishu.cn/authorize?code=abc',
          device_code: 'dc-1'
        })
      })
    });
    await runFeishuConnect(
      { json: true, scope: 'minutes:minutes.basic:read' },
      io,
      installed({ runner })
    );
    const out = JSON.parse(captured.text()) as {
      ok: boolean;
      data: { state: string; url: string; scopes: string[] };
    };
    expect(out.ok).toBe(true);
    expect(out.data.state).toBe('pending');
    expect(out.data.url).toBe('https://open.feishu.cn/authorize?code=abc');
    expect(out.data.scopes).toEqual(['minutes:minutes.basic:read']);
  });

  it('when a document reads successfully, should print its markdown in the envelope', async () => {
    // given: a successful document fetch
    // when: the read command runs as JSON
    // then: the markdown is in data, not written anywhere
    const { io, captured } = makeCapturedIo();
    const url = 'https://acme.feishu.cn/docx/abc';
    const runner = scripted({
      [`docs +fetch --doc ${url} --doc-format markdown --detail simple`]: okRun({
        stdout: JSON.stringify({
          ok: true,
          data: { document: { document_id: 'abc', content: '# Body' } }
        })
      })
    });
    await runFeishuDocRead(url, { json: true }, io, installed({ runner }));
    const out = JSON.parse(captured.text()) as {
      ok: boolean;
      data: { markdown: string };
    };
    expect(out.ok).toBe(true);
    expect(out.data.markdown).toBe('# Body');
  });

  it('when the task list is empty, should print an empty array', async () => {
    // given: a successful task payload with no items
    // when: tasks list runs as JSON
    // then: the data carries an empty array and the count zero
    const { io, captured } = makeCapturedIo();
    const runner = scripted({
      'task +get-my-tasks': okRun({
        stdout: JSON.stringify({ ok: true, data: { items: [], has_more: false } })
      })
    });
    await runFeishuTasksList({ json: true }, io, installed({ runner }));
    const out = JSON.parse(captured.text()) as {
      ok: boolean;
      data: { tasks: unknown[]; count: number };
    };
    expect(out.ok).toBe(true);
    expect(out.data.tasks).toEqual([]);
    expect(out.data.count).toBe(0);
  });
});

describe('Scenario: (a11y) — failures name the next action and set an exit code', () => {
  it('when lark-cli is absent, should print a fail envelope and exit non-zero', async () => {
    // given: no binary on the machine
    // when: status runs
    // then: stderr names the code and the process exit code is 1
    const { io, captured } = makeCapturedIo();
    await runFeishuStatus({}, io, { resolver: () => ({ ok: false, reason: 'not-installed' }) });
    expect(process.exitCode).toBe(1);
    expect(captured.stderrText()).toContain('FEISHU_CLI_NOT_INSTALLED');
    expect(captured.stderrText()).toContain('@larksuite/cli');
  });

  it('when an untrusted document URL is supplied, should refuse without running the CLI', async () => {
    // given: a non-Feishu host
    // when: the read command runs
    // then: the envelope carries the trust code and the exit code is 1
    const { io, captured } = makeCapturedIo();
    let called = false;
    const runner: RunLarkCliFn = async () => {
      called = true;
      return okRun();
    };
    await runFeishuDocRead('https://example.com/docx/x', {}, io, installed({ runner }));
    expect(called).toBe(false);
    expect(process.exitCode).toBe(1);
    expect(captured.stderrText()).toContain('FEISHU_URL_UNTRUSTED_HOST');
  });

  it('when connect fails, should set an exit code and name the failure', async () => {
    // given: no lark-cli on the machine
    // when: the connect runner runs
    // then: the failure reaches stderr and the process exit code is 1
    const { io, captured } = makeCapturedIo();
    await runFeishuConnect({}, io, { resolver: () => ({ ok: false, reason: 'not-installed' }) });
    expect(process.exitCode).toBe(1);
    expect(captured.stderrText()).toContain('FEISHU_CLI_NOT_INSTALLED');
  });
});
