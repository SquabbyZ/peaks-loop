/**
 * Read-only document and task reads over the official lark-cli.
 *
 * A document URL is validated before the external CLI sees it. Payloads are
 * returned in the envelope only; nothing is written to disk and nothing is
 * invented when the CLI returns an empty or malformed body.
 */
import {
  failure,
  isRecord,
  parseLarkPayload,
  success,
  type FeishuResult
} from './feishu-errors.js';
import { invoke, mapped, resolveExecutable, type FeishuDeps } from './feishu-runtime.js';
import { validateFeishuUrl } from './feishu-url-trust.js';

export type FeishuDocData = {
  readonly url: string;
  readonly documentId: string | null;
  readonly revisionId: string | number | null;
  readonly markdown: string;
  readonly truncated: boolean;
  readonly totalBytes: number;
  readonly hint: string | null;
};

// eslint-disable-next-line no-magic-numbers -- an 8 KiB markdown budget
export const DOC_READ_MAX_BYTES = 8192;

// eslint-disable-next-line no-magic-numbers -- 50 rows is the task-list budget
export const TASKS_MAX_ROWS = 50;

const DOC_TRUNCATION_HINT =
  'The document exceeded the output budget. Read a section with lark-cli `docs +fetch --scope outline`, then `--scope section --start-block-id <id>`.';

function documentOf(payload: Record<string, unknown>): Record<string, unknown> | undefined {
  const envelopeData = isRecord(payload.data) ? payload.data : undefined;
  return envelopeData !== undefined && isRecord(envelopeData.document)
    ? envelopeData.document
    : undefined;
}

function stringField(record: Record<string, unknown> | undefined, key: string): string | null {
  const value = record?.[key];
  return typeof value === 'string' ? value : null;
}

function revisionOf(record: Record<string, unknown> | undefined): string | number | null {
  const value = record?.revision_id;
  return typeof value === 'string' || typeof value === 'number' ? value : null;
}

type BudgetedMarkdown = {
  readonly text: string;
  readonly truncated: boolean;
  readonly totalBytes: number;
};

/** Keep at most the byte budget, never splitting a code point. */
function budgetMarkdown(markdown: string): BudgetedMarkdown {
  const totalBytes = Buffer.byteLength(markdown, 'utf8');
  if (totalBytes <= DOC_READ_MAX_BYTES) {
    return { text: markdown, truncated: false, totalBytes };
  }
  let bytes = 0;
  let text = '';
  for (const char of markdown) {
    const size = Buffer.byteLength(char, 'utf8');
    if (bytes + size > DOC_READ_MAX_BYTES) break;
    bytes += size;
    text += char;
  }
  return { text, truncated: true, totalBytes };
}

function documentResult(
  payload: Record<string, unknown>,
  url: string,
  executablePath: string
): FeishuResult<FeishuDocData> {
  const document = documentOf(payload);
  const content = stringField(document, 'content');
  if (content === null) {
    return failure(
      'FEISHU_CLI_ERROR',
      'lark-cli returned no document content.',
      ['Confirm the document exists and the user can open it, then retry.'],
      { executablePath }
    );
  }
  const budget = budgetMarkdown(content);
  const warnings: string[] = [];
  if (content.trim().length === 0) warnings.push('The document returned no text content.');
  if (budget.truncated) {
    warnings.push(
      `The document was truncated to ${DOC_READ_MAX_BYTES} of ${budget.totalBytes} bytes.`
    );
  }
  return success(
    {
      url,
      documentId: stringField(document, 'document_id'),
      revisionId: revisionOf(document),
      markdown: budget.text,
      truncated: budget.truncated,
      totalBytes: budget.totalBytes,
      hint: budget.truncated ? DOC_TRUNCATION_HINT : null
    },
    warnings
  );
}

/** Fetch one document as markdown, after refusing an untrusted URL. */
export async function readFeishuDoc(
  rawUrl: string,
  deps: FeishuDeps = {}
): Promise<FeishuResult<FeishuDocData>> {
  const trust = validateFeishuUrl(rawUrl);
  if (!trust.ok) {
    return failure(trust.code, trust.reason, [
      'Use a Feishu cloud document URL such as https://<tenant>.feishu.cn/docx/<token> or /wiki/<token>.'
    ]);
  }

  const executable = resolveExecutable(deps);
  if (!executable.ok) return executable;

  const documentUrl = rawUrl.trim();
  const run = await invoke(deps, executable.path, [
    'docs',
    '+fetch',
    '--doc',
    documentUrl,
    '--doc-format',
    'markdown',
    '--detail',
    'simple'
  ]);
  if (!run.ok) return mapped(run, executable.path);

  const parsed = parseLarkPayload(run.stdout, run.stderr);
  if (!parsed.ok) {
    return failure(
      'FEISHU_CLI_ERROR',
      'lark-cli returned no parseable document payload.',
      ['Retry `peaks feishu doc read`; if it repeats, inspect lark-cli directly.'],
      { executablePath: executable.path }
    );
  }
  if (parsed.value.ok !== true) return mapped(run, executable.path);
  return documentResult(parsed.value, documentUrl, executable.path);
}

export type FeishuTask = {
  readonly guid: string | null;
  readonly title: string;
  readonly status: 'open' | 'completed';
  readonly dueAt: string | null;
  readonly completedAt: string | null;
  readonly url: string | null;
};

export type FeishuTasksData = {
  readonly tasks: readonly FeishuTask[];
  readonly count: number;
  readonly hasMore: boolean | null;
  readonly truncated: boolean;
  readonly totalRows: number;
};

function mapTask(value: unknown): FeishuTask | undefined {
  if (!isRecord(value)) return undefined;
  return {
    guid: typeof value.guid === 'string' ? value.guid : null,
    title: typeof value.summary === 'string' ? value.summary : '',
    status: value.completed === true ? 'completed' : 'open',
    dueAt: typeof value.due_at === 'string' ? value.due_at : null,
    completedAt: typeof value.completed_at === 'string' ? value.completed_at : null,
    url: typeof value.url === 'string' ? value.url : null
  };
}

function tasksResult(
  payload: Record<string, unknown>,
  executablePath: string
): FeishuResult<FeishuTasksData> {
  const envelopeData = isRecord(payload.data) ? payload.data : undefined;
  const items =
    envelopeData !== undefined && Array.isArray(envelopeData.items)
      ? envelopeData.items
      : undefined;
  if (items === undefined) {
    return failure(
      'FEISHU_CLI_ERROR',
      'lark-cli returned no task list.',
      ['Confirm the user is authenticated, then retry `peaks feishu tasks list`.'],
      { executablePath }
    );
  }
  const tasks = items
    .map((item) => mapTask(item))
    .filter((task): task is FeishuTask => task !== undefined);
  const totalRows = tasks.length;
  const truncated = totalRows > TASKS_MAX_ROWS;
  const visible = truncated ? tasks.slice(0, TASKS_MAX_ROWS) : tasks;
  const warnings: string[] = [];
  if (truncated) warnings.push(`Showing the first ${TASKS_MAX_ROWS} of ${totalRows} tasks.`);
  else if (totalRows === 0) warnings.push('lark-cli returned no tasks.');
  return success(
    {
      tasks: visible,
      count: visible.length,
      hasMore: typeof envelopeData?.has_more === 'boolean' ? envelopeData.has_more : null,
      truncated,
      totalRows
    },
    warnings
  );
}

/** List the current user's tasks; an empty list stays empty. */
export async function listFeishuTasks(
  deps: FeishuDeps = {}
): Promise<FeishuResult<FeishuTasksData>> {
  const executable = resolveExecutable(deps);
  if (!executable.ok) return executable;

  const run = await invoke(deps, executable.path, ['task', '+get-my-tasks']);
  if (!run.ok) return mapped(run, executable.path);

  const parsed = parseLarkPayload(run.stdout, run.stderr);
  if (!parsed.ok) {
    return failure(
      'FEISHU_CLI_ERROR',
      'lark-cli returned no parseable task payload.',
      ['Retry `peaks feishu tasks list`; if it repeats, inspect lark-cli directly.'],
      { executablePath: executable.path }
    );
  }
  if (parsed.value.ok !== true) return mapped(run, executable.path);
  return tasksResult(parsed.value, executable.path);
}
