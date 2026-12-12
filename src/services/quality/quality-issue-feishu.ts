/**
 * The Feishu publish path for the issue export.
 *
 * Config and first-write authorization live in the config sibling. This module
 * checks them, requires explicit consent, refuses secrets/image bytes, and
 * writes through an injected transport with an idempotent outbox. An
 * unauthorized, out-of-scope or expired write is a draft only.
 */

import { sanitizeIssueText } from './quality-issue-draft.js';
import { buildIssueFields } from './quality-issue-feishu-fields.js';
import {
  authorizationProblem,
  loadFeishuConfig,
  readAuthorization
} from './quality-issue-feishu-config.js';
import {
  readOutbox,
  writeOutbox,
  type Outbox,
  type OutboxEntry
} from './quality-issue-feishu-store.js';
import type {
  FeishuConfig,
  FeishuTransport,
  FeishuWriteRequest,
  IssueDraft,
  PublishResult
} from './quality-issue-types.js';

export {
  FEISHU_AUTHORIZATION_FILE,
  FEISHU_CONFIG_REL,
  loadFeishuConfig,
  readAuthorization,
  recordAuthorization
} from './quality-issue-feishu-config.js';
export type { AuthorizationResult, ConfigResult } from './quality-issue-feishu-config.js';

const ERROR_SNIPPET_MAX = 300;
const MESSAGE_SNIPPET_MAX = 200;
const SENSITIVE_PATTERN = new RegExp(
  [
    'bearer\\s+(?!\\[redacted\\])\\S+',
    '(?:set-)?cookie\\s*:(?!\\s*\\[redacted\\](?:\\s*\\[image omitted\\])?\\s*(?:"|,|}|]|$))\\s*[^\\r\\n]+',
    '(?:authorization|password|token|secret)\\s*[:=](?!\\s*\\[redacted\\](?:\\s*\\[image omitted\\])?\\s*(?:"|,|}|]|$))\\s*\\S+',
    '-----BEGIN ',
    'data:[^;]+;base64,'
  ].join('|'),
  'i'
);

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function containsSensitive(draft: IssueDraft): boolean {
  return SENSITIVE_PATTERN.test(JSON.stringify(draft));
}

async function defaultTransport(request: FeishuWriteRequest): Promise<{ recordId: string }> {
  const response = await fetch(request.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${request.token}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': request.idempotencyKey
    },
    body: JSON.stringify({ fields: request.fields })
  });
  if (!response.ok) throw new Error(`Feishu write failed with HTTP ${String(response.status)}`);
  const payload: unknown = await response.json();
  const recordId =
    typeof payload === 'object' && payload !== null
      ? (payload as { data?: { record?: { record_id?: unknown } } }).data?.record?.record_id
      : undefined;
  if (typeof recordId !== 'string' || recordId.length === 0) {
    throw new Error('Feishu response carries no record id');
  }
  return { recordId };
}

function draftOnly(reasonCode: string, message: string): PublishResult {
  return { status: 'draft-only', reasonCode, message, recordId: null, outboxPath: null };
}

type Preflight =
  | {
      readonly ok: true;
      readonly config: FeishuConfig;
      readonly token: string;
      readonly outbox: Record<string, OutboxEntry>;
    }
  | { readonly ok: false; readonly reasonCode: string; readonly message: string };

type Failure = { readonly reasonCode: string; readonly message: string };

function policyProblem(
  input: {
    readonly projectRoot: string;
    readonly draft: IssueDraft;
    readonly consent: boolean;
    readonly now: string;
  },
  config: FeishuConfig
): Failure | null {
  const authorization = readAuthorization(input.projectRoot);
  if (!authorization.ok)
    return { reasonCode: 'FEISHU_UNAUTHORIZED', message: authorization.reason };
  const problem = authorizationProblem({
    config,
    authorization: authorization.authorization,
    issueClass: input.draft.issueClass,
    now: input.now
  });
  if (problem !== null) {
    return {
      reasonCode: problem,
      message: `the recorded authorization does not allow this write: ${problem}`
    };
  }
  if (!input.consent) {
    return {
      reasonCode: 'FEISHU_CONSENT_REQUIRED',
      message: 'an external write needs explicit consent for this run'
    };
  }
  return null;
}

type EnvironmentReady =
  | { readonly ok: true; readonly token: string; readonly outbox: Record<string, OutboxEntry> }
  | { readonly ok: false; readonly reasonCode: string; readonly message: string };

function environmentFor(
  input: { readonly projectRoot: string; readonly draft: IssueDraft },
  config: FeishuConfig
): EnvironmentReady {
  const token = process.env[config.tokenEnv];
  if (token === undefined || token.length === 0) {
    return {
      ok: false,
      reasonCode: 'FEISHU_TOKEN_MISSING',
      message: `environment variable ${config.tokenEnv} is not set`
    };
  }
  if (containsSensitive(input.draft)) {
    return {
      ok: false,
      reasonCode: 'FEISHU_SENSITIVE_CONTENT',
      message: 'the draft carries a secret, Cookie or image bytes; redact it before publishing'
    };
  }
  const outbox = readOutbox(input.projectRoot);
  if (!outbox.ok) {
    return { ok: false, reasonCode: 'FEISHU_OUTBOX_UNREADABLE', message: outbox.reason };
  }
  return { ok: true, token, outbox: { ...outbox.outbox } };
}

function preflight(input: {
  readonly projectRoot: string;
  readonly draft: IssueDraft;
  readonly consent: boolean;
  readonly now: string;
}): Preflight {
  const loaded = loadFeishuConfig(input.projectRoot);
  if (!loaded.ok) return { ok: false, reasonCode: 'FEISHU_CONFIG_INVALID', message: loaded.reason };
  const policy = policyProblem(input, loaded.config);
  if (policy !== null) return { ok: false, ...policy };
  const environment = environmentFor(input, loaded.config);
  if (!environment.ok) {
    return { ok: false, reasonCode: environment.reasonCode, message: environment.message };
  }
  return {
    ok: true,
    config: loaded.config,
    token: environment.token,
    outbox: environment.outbox
  };
}

type ReadyConfig = {
  readonly config: FeishuConfig;
  readonly token: string;
  readonly outbox: Record<string, OutboxEntry>;
};

type WriteInput = {
  readonly projectRoot: string;
  readonly draft: IssueDraft;
  readonly now: string;
  readonly transport?: FeishuTransport;
};

function publishedResult(
  input: WriteInput,
  ready: ReadyConfig,
  existing: OutboxEntry | undefined,
  recordId: string
): PublishResult {
  const next: Outbox = {
    ...ready.outbox,
    [input.draft.fingerprint]: {
      status: 'published',
      recordId,
      attempts: (existing?.attempts ?? 0) + 1,
      lastError: null,
      updatedAt: input.now
    }
  };
  return {
    status: 'published',
    reasonCode: 'FEISHU_PUBLISHED',
    message: `published to the designated board as ${recordId}`,
    recordId,
    outboxPath: writeOutbox(input.projectRoot, next)
  };
}

function retryResult(
  input: WriteInput,
  ready: ReadyConfig,
  existing: OutboxEntry | undefined,
  error: unknown
): PublishResult {
  const failed = sanitizeIssueText(reasonOf(error));
  const next: Outbox = {
    ...ready.outbox,
    [input.draft.fingerprint]: {
      status: 'pending',
      recordId: null,
      attempts: (existing?.attempts ?? 0) + 1,
      lastError: failed.slice(0, ERROR_SNIPPET_MAX),
      updatedAt: input.now
    }
  };
  return {
    status: 'retry-queued',
    reasonCode: 'FEISHU_RETRY_QUEUED',
    message: `write failed and is queued for retry: ${failed.slice(0, MESSAGE_SNIPPET_MAX)}`,
    recordId: null,
    outboxPath: writeOutbox(input.projectRoot, next)
  };
}

async function writeOnce(
  input: WriteInput,
  ready: ReadyConfig,
  existing: OutboxEntry | undefined,
  fields: Readonly<Record<string, unknown>>
): Promise<PublishResult> {
  const url =
    `https://open.feishu.cn/open-apis/bitable/v1/apps/${encodeURIComponent(ready.config.boardId)}` +
    `/tables/${encodeURIComponent(ready.config.tableId)}/records`;
  try {
    const transport = input.transport ?? defaultTransport;
    const { recordId } = await transport({
      url,
      token: ready.token,
      fields,
      idempotencyKey: input.draft.fingerprint
    });
    return publishedResult(input, ready, existing, recordId);
  } catch (error) {
    return retryResult(input, ready, existing, error);
  }
}

export async function publishIssue(input: {
  readonly projectRoot: string;
  readonly draft: IssueDraft;
  readonly consent: boolean;
  readonly now: string;
  readonly transport?: FeishuTransport;
}): Promise<PublishResult> {
  const ready = preflight(input);
  if (!ready.ok) return draftOnly(ready.reasonCode, ready.message);
  const existing = ready.outbox[input.draft.fingerprint];
  if (existing?.status === 'published') {
    return {
      status: 'duplicate',
      reasonCode: 'FEISHU_ALREADY_PUBLISHED',
      message: `record ${existing.recordId ?? '(unknown)'} already exists for this finding`,
      recordId: existing.recordId,
      outboxPath: writeOutbox(input.projectRoot, ready.outbox)
    };
  }
  const fields = buildIssueFields(ready.config.fieldMapping, input.draft);
  if (Object.keys(fields).length === 0) {
    return draftOnly('FEISHU_FIELD_MAPPING_EMPTY', 'fieldMapping names none of the draft fields');
  }
  return writeOnce(input, ready, existing, fields);
}
