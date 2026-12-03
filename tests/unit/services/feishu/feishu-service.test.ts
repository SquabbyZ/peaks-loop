// tests/unit/services/feishu/feishu-service.test.ts
//
// The read-only Feishu service with an injected resolver and runner. No real
// lark-cli is installed or executed, and no network is touched. The cases pin
// the fail-soft paths, the URL refusals, the connect envelope and the empty
// task list.
//
// Dimensions: render is omitted because the service returns discriminated
// values; the command layer owns the rendered envelope.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  DOC_READ_MAX_BYTES,
  TASKS_MAX_ROWS
} from '../../../../src/services/feishu/feishu-doc-tasks.js';
import type { LarkCliResolution } from '../../../../src/services/feishu/lark-cli-resolution.js';
import type {
  RunLarkCliFn,
  RunLarkCliInput,
  RunLarkCliResult
} from '../../../../src/services/feishu/lark-cli-run.js';
import {
  connectFeishu,
  getFeishuStatus,
  listFeishuTasks,
  readFeishuDoc,
  type FeishuDeps
} from '../../../../src/services/feishu/feishu-service.js';

declareDimensions(
  'tests/unit/services/feishu/feishu-service.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'the service returns typed results; the command renders them' },
    {
      dim: 'integration',
      reason: 'the resolver and runner are injected; no process or network runs'
    }
  ]
);

const EXECUTABLE = '/fake/lark-cli';

function installedResolver(): LarkCliResolution {
  return { ok: true, executablePath: EXECUTABLE, source: 'path' };
}

function runResult(overrides: Partial<RunLarkCliResult> = {}): RunLarkCliResult {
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

type Keys = Record<string, RunLarkCliResult>;

function scriptedRunner(keys: Keys): { runner: RunLarkCliFn; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    runner: async (input: RunLarkCliInput) => {
      const key = input.args.join(' ');
      calls.push(key);
      return keys[key] ?? runResult({ ok: false, exitCode: 1, stderr: `unscripted: ${key}` });
    }
  };
}

function depsFor(resolver: () => LarkCliResolution, keys: Keys): FeishuDeps {
  return { resolver, runner: scriptedRunner(keys).runner };
}

describe('Scenario: (a11y) — an absent or unrunnable CLI fails soft', () => {
  it('when lark-cli is not installed, should return an install hint for every read command', async () => {
    // given: a resolver that finds no binary
    // when: status, a document read and a task list all run
    // then: each failure names the missing CLI and offers the install action
    const runner = scriptedRunner({});
    const deps: FeishuDeps = {
      resolver: () => ({ ok: false, reason: 'not-installed' }),
      runner: runner.runner
    };
    const status = await getFeishuStatus(deps);
    const doc = await readFeishuDoc('https://acme.feishu.cn/docx/x', deps);
    const tasks = await listFeishuTasks(deps);
    for (const result of [status, doc, tasks]) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe('FEISHU_CLI_NOT_INSTALLED');
        expect(result.nextActions.join(' ')).toContain('@larksuite/cli');
      }
    }
    expect(runner.calls).toEqual([]);
  });

  it('when only a .cmd shim exists, should return a not-executable refusal', async () => {
    // given: a resolver that reports a shim
    // when: status runs
    // then: the failure names the shim and never routes through cmd /c
    const result = await getFeishuStatus({
      resolver: () => ({ ok: false, reason: 'not-executable', shimPath: '/fake/lark-cli.cmd' }),
      runner: scriptedRunner({}).runner
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('FEISHU_CLI_NOT_EXECUTABLE');
      expect(result.data.shimPath).toBe('/fake/lark-cli.cmd');
    }
  });
});

describe('Scenario: (behavior) — status maps authentication state', () => {
  it('when auth status reports no identity, should report unauthenticated with a warning', async () => {
    // given: lark-cli installed and configured but not logged in
    // when: status runs
    // then: install facts are reported and the warning points at connect
    const keys = {
      '--version': runResult({ stdout: 'lark-cli version 1.2.3\n' }),
      'auth status --json': runResult({ stdout: '{"identity":"none","note":"no identity"}' })
    };
    const result = await getFeishuStatus(depsFor(installedResolver, keys));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.version).toBe('1.2.3');
      expect(result.data.authenticated).toBe(false);
      expect(result.data.identity).toBe('none');
      expect(result.warnings.join(' ')).toContain('peaks feishu connect');
    }
  });

  it('when auth status reports the user identity, should report authenticated', async () => {
    // given: a logged-in user
    // when: status runs
    // then: no warning is emitted
    const keys = {
      '--version': runResult({ stdout: 'lark-cli version 1.2.3\n' }),
      'auth status --json': runResult({ stdout: '{"identity":"user","appId":"cli_x"}' })
    };
    const result = await getFeishuStatus(depsFor(installedResolver, keys));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.authenticated).toBe(true);
      expect(result.data.appId).toBe('cli_x');
      expect(result.warnings).toEqual([]);
    }
  });

  it('when auth status times out, should report a timeout rather than success', async () => {
    // given: a status call that never returns
    // when: status runs
    // then: the named timeout is the result
    const keys = {
      '--version': runResult({ stdout: '1.2.3' }),
      'auth status --json': runResult({ ok: false, timedOut: true, exitCode: null })
    };
    const result = await getFeishuStatus(depsFor(installedResolver, keys));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('FEISHU_CLI_TIMEOUT');
  });

  it('when the OS denies execution, should map EACCES through the service', async () => {
    // given: the binary resolves but the OS denies starting it
    // when: status runs
    // then: the service reports not-executable, not not-installed
    const result = await getFeishuStatus({
      resolver: installedResolver,
      runner: async () => ({
        ok: false,
        exitCode: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        spawnErrorCode: 'EACCES'
      })
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('FEISHU_CLI_NOT_EXECUTABLE');
      expect(result.nextActions.join(' ')).not.toContain('@larksuite/cli');
    }
  });
});

describe('Scenario: (a11y) — document reads refuse untrusted URLs before the CLI', () => {
  it('when the URL is on a non-Feishu host, should refuse without running lark-cli', async () => {
    // given: a URL outside the allowlist
    // when: a document read is requested
    // then: the trust code is returned and the runner is untouched
    const scripted = scriptedRunner({});
    const result = await readFeishuDoc('https://example.com/docx/x', {
      resolver: installedResolver,
      runner: scripted.runner
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('FEISHU_URL_UNTRUSTED_HOST');
    expect(scripted.calls).toEqual([]);
  });

  it('when the URL is a /page/ Spark link, should refuse without running lark-cli', async () => {
    // given: a Spark application URL on a trusted tenant
    // when: a document read is requested
    // then: the named page refusal is returned and the runner is untouched
    const scripted = scriptedRunner({});
    const result = await readFeishuDoc('https://acme.feishu.cn/page/abc', {
      resolver: installedResolver,
      runner: scripted.runner
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('FEISHU_URL_PAGE_NOT_DOCUMENT');
    expect(scripted.calls).toEqual([]);
  });
});

describe('Scenario: (behavior) — document and task payloads', () => {
  it('when the document fetch succeeds, should return the markdown body', async () => {
    // given: a shortcut envelope with document content
    // when: the document is read
    // then: the markdown, document id and revision are returned
    const key = `docs +fetch --doc https://acme.feishu.cn/docx/abc --doc-format markdown --detail simple`;
    const keys = {
      [key]: runResult({
        stdout: JSON.stringify({
          ok: true,
          data: { document: { document_id: 'abc', revision_id: 4, content: '# Title' } }
        })
      })
    };
    const result = await readFeishuDoc(
      'https://acme.feishu.cn/docx/abc',
      depsFor(installedResolver, keys)
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.markdown).toBe('# Title');
      expect(result.data.documentId).toBe('abc');
      expect(result.data.revisionId).toBe(4);
      expect(result.data.truncated).toBe(false);
      expect(result.data.totalBytes).toBe(Buffer.byteLength('# Title', 'utf8'));
      expect(result.data.hint).toBeNull();
    }
  });

  it('when the document exceeds the byte budget, should truncate on a code-point boundary', async () => {
    // given: content just past the 8 KiB budget with a multi-byte character at the edge
    // when: the document is read
    // then: the body is a valid UTF-8 prefix and the flags report the truncation
    const content = `${'a'.repeat(DOC_READ_MAX_BYTES - 1)}😀`;
    const key = `docs +fetch --doc https://acme.feishu.cn/docx/abc --doc-format markdown --detail simple`;
    const keys = {
      [key]: runResult({
        stdout: JSON.stringify({
          ok: true,
          data: { document: { document_id: 'abc', content } }
        })
      })
    };
    const result = await readFeishuDoc(
      'https://acme.feishu.cn/docx/abc',
      depsFor(installedResolver, keys)
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.truncated).toBe(true);
      expect(result.data.totalBytes).toBe(Buffer.byteLength(content, 'utf8'));
      expect(Buffer.byteLength(result.data.markdown, 'utf8')).toBeLessThanOrEqual(
        DOC_READ_MAX_BYTES
      );
      expect(Buffer.from(result.data.markdown, 'utf8').toString('utf8')).toBe(result.data.markdown);
      expect(result.data.hint).toContain('--scope section');
      expect(result.warnings.join(' ')).toContain('truncated');
    }
  });

  it('when lark-cli reports an authentication error, should map it to connect', async () => {
    // given: an error envelope on stderr
    // when: the document is read
    // then: the mapped code points the caller at connect
    const key = `docs +fetch --doc https://acme.feishu.cn/docx/abc --doc-format markdown --detail simple`;
    const keys = {
      [key]: runResult({
        ok: false,
        exitCode: 1,
        stderr: JSON.stringify({
          ok: false,
          error: { type: 'authorization', subtype: 'missing_scope', message: 'missing scope' }
        })
      })
    };
    const result = await readFeishuDoc(
      'https://acme.feishu.cn/docx/abc',
      depsFor(installedResolver, keys)
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('FEISHU_NOT_AUTHENTICATED');
      expect(result.nextActions.join(' ')).toContain('peaks feishu connect');
    }
  });

  it('when the task list is empty, should return an empty array and a warning', async () => {
    // given: a successful task payload with no items
    // when: tasks are listed
    // then: no task is invented
    const keys = {
      'task +get-my-tasks': runResult({
        stdout: JSON.stringify({ ok: true, data: { items: [], has_more: false } })
      })
    };
    const result = await listFeishuTasks(depsFor(installedResolver, keys));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.tasks).toEqual([]);
      expect(result.data.count).toBe(0);
      expect(result.data.truncated).toBe(false);
      expect(result.data.totalRows).toBe(0);
      expect(result.warnings.join(' ')).toContain('no tasks');
    }
  });

  it('when tasks are returned, should map guid, title, status and due date', async () => {
    // given: one completed task with a due date
    // when: tasks are listed
    // then: the structured row carries the requested fields
    const keys = {
      'task +get-my-tasks': runResult({
        stdout: JSON.stringify({
          ok: true,
          data: {
            items: [
              {
                guid: 'g-1',
                summary: 'Ship it',
                completed: true,
                due_at: '2026-12-10T09:00:00+08:00',
                url: 'https://applink.feishu.cn/client/todo/x'
              }
            ],
            has_more: false
          }
        })
      })
    };
    const result = await listFeishuTasks(depsFor(installedResolver, keys));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.tasks).toEqual([
        {
          guid: 'g-1',
          title: 'Ship it',
          status: 'completed',
          dueAt: '2026-12-10T09:00:00+08:00',
          completedAt: null,
          url: 'https://applink.feishu.cn/client/todo/x'
        }
      ]);
      expect(result.data.hasMore).toBe(false);
      expect(result.data.truncated).toBe(false);
      expect(result.data.totalRows).toBe(1);
    }
  });

  it('when more than the row budget is returned, should truncate and report totalRows', async () => {
    // given: one task more than the 50-row budget
    // when: tasks are listed
    // then: exactly the budget is returned and the full count is reported
    const items = Array.from({ length: TASKS_MAX_ROWS + 1 }, (_, index) => ({
      guid: `g-${index}`,
      summary: `Task ${index}`
    }));
    const keys = {
      'task +get-my-tasks': runResult({
        stdout: JSON.stringify({ ok: true, data: { items, has_more: false } })
      })
    };
    const result = await listFeishuTasks(depsFor(installedResolver, keys));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.tasks).toHaveLength(TASKS_MAX_ROWS);
      expect(result.data.count).toBe(TASKS_MAX_ROWS);
      expect(result.data.totalRows).toBe(TASKS_MAX_ROWS + 1);
      expect(result.data.truncated).toBe(true);
      expect(result.warnings.join(' ')).toContain('Showing the first');
    }
  });
});

describe('Scenario: (a11y) — credential material and configuration failures', () => {
  it('when an unknown error echoes a token, code or cookie, should redact the values', async () => {
    // given: generic stderr carrying credential-shaped material
    // when: the document read fails
    // then: no secret value survives in the failure message
    const key = `docs +fetch --doc https://acme.feishu.cn/docx/abc --doc-format markdown --detail simple`;
    const keys = {
      [key]: runResult({
        ok: false,
        exitCode: 1,
        stderr: 'boom access_token=supersecret123 code=abcdef cookie: sid=xyz'
      })
    };
    const result = await readFeishuDoc(
      'https://acme.feishu.cn/docx/abc',
      depsFor(installedResolver, keys)
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('FEISHU_CLI_ERROR');
      expect(result.message).not.toContain('supersecret123');
      expect(result.message).not.toContain('abcdef');
      expect(result.message).not.toContain('sid=xyz');
      expect(result.message).toContain('[redacted]');
    }
  });

  it('when lark-cli reports no app configured, should return FEISHU_NOT_CONFIGURED', async () => {
    // given: status and login both fail because the app is not configured
    // when: connect runs
    // then: the named setup failure is returned instead of a blocking config init
    const configError = runResult({
      ok: false,
      exitCode: 1,
      stderr: JSON.stringify({
        ok: false,
        error: { type: 'config', message: 'lark-cli is not configured; run config init' }
      })
    });
    const result = await connectFeishu(
      {},
      depsFor(installedResolver, {
        'auth status --json': configError,
        'auth login --recommend --no-wait --json': configError
      })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('FEISHU_NOT_CONFIGURED');
      expect(result.nextActions.join(' ')).toContain('setup');
    }
  });
});
