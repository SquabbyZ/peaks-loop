// tests/unit/services/feishu/feishu-doc-tasks-branches.test.ts
//
// Branch coverage for the Feishu document and task reads: missing or malformed
// document/task payloads, empty content warnings, truncation boundaries,
// parsed-payload refusals, mixed task rows, has_more typing and failed CLI
// runs. The lark-cli resolver and runner are injected; no process or network
// runs.
//
// Dimensions covered:
//   - behavior: payload normalization and fail-soft branches
//   - a11y:     actionable refusal messages and warnings
// Omitted:
//   - render:      the service returns typed results; the command renders them
//   - integration: resolver and runner are injected; no real filesystem or CLI

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  DOC_READ_MAX_BYTES,
  TASKS_MAX_ROWS,
  listFeishuTasks,
  readFeishuDoc
} from '../../../../src/services/feishu/feishu-doc-tasks.js';
import type { LarkCliResolution } from '../../../../src/services/feishu/lark-cli-resolution.js';
import type {
  RunLarkCliFn,
  RunLarkCliInput,
  RunLarkCliResult
} from '../../../../src/services/feishu/lark-cli-run.js';
import type { FeishuDeps } from '../../../../src/services/feishu/feishu-runtime.js';

declareDimensions(
  'tests/unit/services/feishu/feishu-doc-tasks-branches.test.ts',
  ['behavior', 'a11y'],
  [
    { dim: 'render', reason: 'the service returns typed results; the command renders them' },
    {
      dim: 'integration',
      reason: 'the resolver and runner are injected; no process, filesystem or network runs'
    }
  ]
);

const EXECUTABLE = '/fake/lark-cli';
const DOC_URL = 'https://acme.feishu.cn/docx/abc';
const DOC_KEY = `docs +fetch --doc ${DOC_URL} --doc-format markdown --detail simple`;
const TASKS_KEY = 'task +get-my-tasks';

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

function depsFor(keys: Record<string, RunLarkCliResult>): FeishuDeps {
  const runner: RunLarkCliFn = async (input: RunLarkCliInput) => {
    const key = input.args.join(' ');
    return keys[key] ?? runResult({ ok: false, exitCode: 1, stderr: `unscripted: ${key}` });
  };
  return { resolver: installedResolver, runner };
}

function docDeps(payload: unknown | string): FeishuDeps {
  const stdout = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return depsFor({ [DOC_KEY]: runResult({ stdout }) });
}

function tasksDeps(payload: unknown | string): FeishuDeps {
  const stdout = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return depsFor({ [TASKS_KEY]: runResult({ stdout }) });
}

describe('Scenario: behavior — document payload parsing and budgets', () => {
  it('when the payload has no document or no string content, should fail with an actionable error', async () => {
    // given: payloads with no data, no document, a non-object document and a numeric content field
    // when: readFeishuDoc runs on each
    // then: every payload fails with FEISHU_CLI_ERROR and points at the executable
    const payloads: unknown[] = [
      { ok: true },
      { ok: true, data: {} },
      { ok: true, data: { document: 'nope' } },
      { ok: true, data: { document: { content: 123 } } }
    ];
    for (const payload of payloads) {
      const result = await readFeishuDoc(DOC_URL, docDeps(payload));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe('FEISHU_CLI_ERROR');
        expect(result.message).toContain('no document content');
        expect(result.nextActions.join(' ')).toContain('Confirm the document exists');
        expect(result.data.executablePath).toBe(EXECUTABLE);
      }
    }
  });

  it('when the document content is blank, should warn and keep nullable metadata', async () => {
    // given: a whitespace-only document with a string revision and no document_id
    // when: readFeishuDoc runs
    // then: the markdown is returned with a no-text warning and null document id
    const result = await readFeishuDoc(
      DOC_URL,
      docDeps({
        ok: true,
        data: { document: { content: '   ', revision_id: 'rev-1' } }
      })
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.markdown).toBe('   ');
      expect(result.data.documentId).toBeNull();
      expect(result.data.revisionId).toBe('rev-1');
      expect(result.data.truncated).toBe(false);
      expect(result.data.totalBytes).toBe(3);
      expect(result.data.hint).toBeNull();
      expect(result.warnings).toEqual(['The document returned no text content.']);
    }
  });

  it('when revision_id is neither a string nor a number, should report it as null', async () => {
    // given: a document with a boolean revision_id and a string document_id
    // when: readFeishuDoc runs
    // then: the revision is null and the document id is preserved
    const result = await readFeishuDoc(
      DOC_URL,
      docDeps({
        ok: true,
        data: { document: { document_id: 'doc-1', revision_id: true, content: 'Body' } }
      })
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.documentId).toBe('doc-1');
      expect(result.data.revisionId).toBeNull();
      expect(result.data.totalBytes).toBe(4);
      expect(result.warnings).toEqual([]);
    }
  });

  it('when content is exactly at or one byte over the budget, should truncate only the overage', async () => {
    // given: content exactly at the cap and content one byte over the cap
    // when: readFeishuDoc runs on each
    // then: the cap-sized body is untouched and the overage is truncated with a hint
    const exact = await readFeishuDoc(
      DOC_URL,
      docDeps({ ok: true, data: { document: { content: 'a'.repeat(DOC_READ_MAX_BYTES) } } })
    );
    const over = await readFeishuDoc(
      DOC_URL,
      docDeps({ ok: true, data: { document: { content: 'a'.repeat(DOC_READ_MAX_BYTES + 1) } } })
    );

    expect(exact.ok).toBe(true);
    if (exact.ok) {
      expect(exact.data.truncated).toBe(false);
      expect(exact.data.totalBytes).toBe(DOC_READ_MAX_BYTES);
      expect(exact.data.hint).toBeNull();
    }
    expect(over.ok).toBe(true);
    if (over.ok) {
      expect(over.data.truncated).toBe(true);
      expect(over.data.markdown).toHaveLength(DOC_READ_MAX_BYTES);
      expect(over.data.totalBytes).toBe(DOC_READ_MAX_BYTES + 1);
      expect(over.data.hint).toContain('--scope section');
      expect(over.warnings.join(' ')).toContain('truncated to');
    }
  });

  it('when lark-cli returns an unparseable payload, should refuse with a retry hint', async () => {
    // given: a successful process whose stdout and stderr are not JSON
    // when: readFeishuDoc runs
    // then: FEISHU_CLI_ERROR reports the unparseable payload with a retry action
    const result = await readFeishuDoc(DOC_URL, docDeps('not json at all'));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('FEISHU_CLI_ERROR');
      expect(result.message).toContain('no parseable document payload');
      expect(result.nextActions.join(' ')).toContain('peaks feishu doc read');
    }
  });

  it('when a successful process carries an ok:false envelope, should map the lark failure', async () => {
    // given: a successful exit with an error envelope saying the user is not logged in
    // when: readFeishuDoc runs
    // then: the mapped failure is FEISHU_NOT_AUTHENTICATED with a connect action
    const result = await readFeishuDoc(
      DOC_URL,
      docDeps({
        ok: false,
        error: { type: 'auth', subtype: 'none', message: 'not logged in' }
      })
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('FEISHU_NOT_AUTHENTICATED');
      expect(result.nextActions.join(' ')).toContain('peaks feishu connect');
    }
  });

  it('when the URL is untrusted, the CLI is absent or the process fails, should refuse before reading content', async () => {
    // given: an untrusted URL, a missing resolver and a failed lark-cli run
    // when: readFeishuDoc runs on each
    // then: the trust, install and mapped-process failure codes are returned
    const untrusted = await readFeishuDoc('https://example.com/docx/x', depsFor({}));
    const absent = await readFeishuDoc(DOC_URL, {
      resolver: () => ({ ok: false, reason: 'not-installed' }),
      runner: async () => runResult()
    });
    const failedRun = await readFeishuDoc(
      DOC_URL,
      depsFor({ [DOC_KEY]: runResult({ ok: false, exitCode: 1, stderr: 'boom' }) })
    );

    expect(untrusted.ok).toBe(false);
    if (!untrusted.ok) expect(untrusted.code).toBe('FEISHU_URL_UNTRUSTED_HOST');
    expect(absent.ok).toBe(false);
    if (!absent.ok) expect(absent.code).toBe('FEISHU_CLI_NOT_INSTALLED');
    expect(failedRun.ok).toBe(false);
    if (!failedRun.ok) expect(failedRun.code).toBe('FEISHU_CLI_ERROR');
  });
});

describe('Scenario: behavior — task payload parsing', () => {
  it('when the payload has no task list, should fail with an authentication hint', async () => {
    // given: payloads with no data, no items field and non-array items
    // when: listFeishuTasks runs on each
    // then: every payload fails with FEISHU_CLI_ERROR and points at authentication
    const payloads: unknown[] = [
      { ok: true },
      { ok: true, data: {} },
      { ok: true, data: { items: 'nope' } }
    ];
    for (const payload of payloads) {
      const result = await listFeishuTasks(tasksDeps(payload));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe('FEISHU_CLI_ERROR');
        expect(result.message).toContain('no task list');
        expect(result.nextActions.join(' ')).toContain('authenticated');
        expect(result.data.executablePath).toBe(EXECUTABLE);
      }
    }
  });

  it('when tasks carry mixed valid and malformed fields, should normalize only record rows', async () => {
    // given: a payload mixing non-records, all-wrong-type fields, a completed task and a bare record
    // when: listFeishuTasks runs
    // then: non-records are dropped, wrong types become null/empty defaults and hasMore is null
    const result = await listFeishuTasks(
      tasksDeps({
        ok: true,
        data: {
          items: [
            null,
            7,
            {
              guid: 1,
              summary: 2,
              completed: false,
              due_at: 5,
              completed_at: 6,
              url: 7
            },
            {
              guid: 'g-1',
              summary: 'Ship it',
              completed: true,
              due_at: '2026-12-10T09:00:00+08:00',
              completed_at: '2026-12-09T09:00:00+08:00',
              url: 'https://applink.feishu.cn/client/todo/x'
            },
            { completed: false }
          ],
          has_more: 'yes'
        }
      })
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.tasks).toEqual([
        {
          guid: null,
          title: '',
          status: 'open',
          dueAt: null,
          completedAt: null,
          url: null
        },
        {
          guid: 'g-1',
          title: 'Ship it',
          status: 'completed',
          dueAt: '2026-12-10T09:00:00+08:00',
          completedAt: '2026-12-09T09:00:00+08:00',
          url: 'https://applink.feishu.cn/client/todo/x'
        },
        {
          guid: null,
          title: '',
          status: 'open',
          dueAt: null,
          completedAt: null,
          url: null
        }
      ]);
      expect(result.data.totalRows).toBe(3);
      expect(result.data.count).toBe(3);
      expect(result.data.truncated).toBe(false);
      expect(result.data.hasMore).toBeNull();
      expect(result.warnings).toEqual([]);
    }
  });

  it('when all task items are non-records and has_more is boolean, should warn about no tasks and keep hasMore', async () => {
    // given: a payload whose items are all non-records and has_more is true
    // when: listFeishuTasks runs
    // then: the task list is empty with a warning and hasMore reports true
    const result = await listFeishuTasks(
      tasksDeps({ ok: true, data: { items: [null, 'text', 3], has_more: true } })
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.tasks).toEqual([]);
      expect(result.data.count).toBe(0);
      expect(result.data.totalRows).toBe(0);
      expect(result.data.hasMore).toBe(true);
      expect(result.warnings).toEqual(['lark-cli returned no tasks.']);
    }
  });

  it('when the tasks process fails, returns unparseable output or an ok:false envelope, should map each failure', async () => {
    // given: a failed run, a successful run with non-JSON output and a permission-denied envelope
    // when: listFeishuTasks runs on each
    // then: each failure is mapped to its named code
    const failedRun = await listFeishuTasks(
      depsFor({ [TASKS_KEY]: runResult({ ok: false, exitCode: 1, stderr: 'boom' }) })
    );
    const unparseable = await listFeishuTasks(tasksDeps('not json'));
    const denied = await listFeishuTasks(
      tasksDeps({ ok: false, error: { type: 'permission', message: 'access denied' } })
    );

    expect(failedRun.ok).toBe(false);
    if (!failedRun.ok) expect(failedRun.code).toBe('FEISHU_CLI_ERROR');
    expect(unparseable.ok).toBe(false);
    if (!unparseable.ok) {
      expect(unparseable.code).toBe('FEISHU_CLI_ERROR');
      expect(unparseable.message).toContain('no parseable task payload');
      expect(unparseable.nextActions.join(' ')).toContain('peaks feishu tasks list');
    }
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe('FEISHU_PERMISSION_DENIED');
  });

  it('when the task list exceeds the row budget, should truncate it and warn with the total', async () => {
    // given: one more task than the row budget
    // when: listFeishuTasks runs
    // then: the first budget rows are returned with a truncation warning and full totalRows
    const items = Array.from({ length: TASKS_MAX_ROWS + 1 }, (_, index) => ({
      guid: `g-${index}`,
      summary: `Task ${index}`
    }));
    const result = await listFeishuTasks(tasksDeps({ ok: true, data: { items, has_more: false } }));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.tasks).toHaveLength(TASKS_MAX_ROWS);
      expect(result.data.count).toBe(TASKS_MAX_ROWS);
      expect(result.data.totalRows).toBe(TASKS_MAX_ROWS + 1);
      expect(result.data.truncated).toBe(true);
      expect(result.warnings.join(' ')).toContain('Showing the first');
    }
  });

  it('when the task CLI is absent, should return the install refusal without running anything', async () => {
    // given: a resolver reporting that lark-cli is not installed
    // when: listFeishuTasks runs
    // then: the install failure code is returned
    const result = await listFeishuTasks({
      resolver: () => ({ ok: false, reason: 'not-installed' }),
      runner: async () => runResult()
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('FEISHU_CLI_NOT_INSTALLED');
  });
});
