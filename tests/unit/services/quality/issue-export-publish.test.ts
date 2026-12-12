// tests/unit/services/quality/issue-export-publish.test.ts
//
// The publish half of the issue export: authorization, scope, expiry, consent,
// token, sensitive content, idempotency, retry and the role route.
//
// Dimensions covered:
//   - behavior:    every publish gate, the outbox outcomes and both role routes
//   - integration: the real config, authorization and outbox files on disk
//   - render:      omitted — the evidence documents are JSON on disk
//   - a11y:        omitted — the CLI envelope is asserted in the CLI test

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { draftIssue } from '~/src/services/quality/quality-issue-draft.js';
import {
  FEISHU_AUTHORIZATION_FILE,
  FEISHU_CONFIG_REL,
  loadFeishuConfig,
  publishIssue,
  recordAuthorization
} from '~/src/services/quality/quality-issue-feishu.js';
import { routeIssue } from '~/src/services/quality/quality-issue-router.js';
import type {
  FeishuTransport,
  IssueDraft,
  IssueFinding
} from '~/src/services/quality/quality-issue-types.js';

declareDimensions(
  'tests/unit/services/quality/issue-export-publish.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the evidence documents are JSON on disk' },
    { dim: 'a11y', reason: 'the CLI envelope is asserted in the issue-export CLI test' }
  ]
);

const NOW = '2026-12-12T00:00:00.000Z';
const FUTURE = '2026-12-19T00:00:00.000Z';
const BOARD = 'bascn-test-board';
const TOKEN_ENV = 'PEAKS_FEISHU_TOKEN';
const ws = withTmpWorkspacePerTest('peaks-issue-publish-');

const FINDING: IssueFinding = {
  checkId: 'style',
  ruleId: 'hardcoded-color',
  severity: 'error',
  route: '/settings',
  sourceFile: 'src/app/settings.tsx',
  line: 42,
  message: 'hardcoded #fff in the border'
};

const CONFIG = {
  boardId: BOARD,
  tableId: 'tbl-test',
  tokenEnv: TOKEN_ENV,
  fieldMapping: { title: '标题', severity: '严重程度' },
  scopes: ['code', 'design', 'product', 'tester', 'ops']
};

function root(): string {
  return ws().path;
}

function writeConfig(value: unknown = CONFIG): void {
  mkdirSync(join(root(), '.peaks', 'quality'), { recursive: true });
  writeFileSync(join(root(), FEISHU_CONFIG_REL), JSON.stringify(value), 'utf8');
}

function writeAuth(value: unknown): void {
  const dir = join(root(), '.peaks', '_runtime', 'ci', 'quality');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, FEISHU_AUTHORIZATION_FILE), JSON.stringify(value), 'utf8');
}

function draftFor(): IssueDraft {
  return draftIssue({
    finding: FINDING,
    role: 'developer',
    releaseId: 'rel-1',
    buildId: 'build-1',
    environment: 'staging',
    evidencePaths: ['evidence/style.json'],
    now: NOW
  });
}

function fakeTransport(): { transport: FeishuTransport; calls: unknown[] } {
  const calls: unknown[] = [];
  const transport: FeishuTransport = async (request) => {
    calls.push(request);
    return { recordId: 'rec-1' };
  };
  return { transport, calls };
}

function validAuth(): unknown {
  return {
    boardId: BOARD,
    scopes: CONFIG.scopes,
    expiresAt: FUTURE,
    approvedBy: 'person',
    approvedAt: NOW
  };
}

beforeEach(() => {
  process.env[TOKEN_ENV] = 'test-token-value';
});

afterEach(() => {
  delete process.env[TOKEN_ENV];
});

describe('(integration) the publish gates and the outbox', () => {
  it('when no authorization is recorded, should stay a draft and never call the transport', async () => {
    // given: a config and a token but no authorization
    // when: publish runs with consent
    // then: the result is draft-only and no write happened
    writeConfig();
    const { transport, calls } = fakeTransport();
    const result = await publishIssue({
      projectRoot: root(),
      draft: draftFor(),
      consent: true,
      now: NOW,
      transport
    });
    expect(result.status).toBe('draft-only');
    expect(result.reasonCode).toBe('FEISHU_UNAUTHORIZED');
    expect(calls).toEqual([]);
  });

  it('when the issue class is outside the authorized scope, should stay a draft', async () => {
    // given: authorization for design only and a code-role draft
    // when: publish runs
    // then: the write is refused as out of scope
    writeConfig();
    writeAuth({ ...(validAuth() as object), scopes: ['design'] });
    const { transport, calls } = fakeTransport();
    const result = await publishIssue({
      projectRoot: root(),
      draft: draftFor(),
      consent: true,
      now: NOW,
      transport
    });
    expect(result.reasonCode).toBe('FEISHU_OUT_OF_SCOPE');
    expect(calls).toEqual([]);
  });

  it('when the authorization expired, should stay a draft', async () => {
    // given: an authorization whose expiry is in the past
    // when: publish runs
    // then: the write is refused as expired
    writeConfig();
    writeAuth({ ...(validAuth() as object), expiresAt: '2026-12-11T00:00:00.000Z' });
    const { transport, calls } = fakeTransport();
    const result = await publishIssue({
      projectRoot: root(),
      draft: draftFor(),
      consent: true,
      now: NOW,
      transport
    });
    expect(result.reasonCode).toBe('FEISHU_AUTHORIZATION_EXPIRED');
    expect(calls).toEqual([]);
  });

  it('when the board differs from the designated board, should stay a draft', async () => {
    // given: authorization for another board
    // when: publish runs
    // then: the write is refused as a board mismatch
    writeConfig();
    writeAuth({ ...(validAuth() as object), boardId: 'another-board' });
    const { transport, calls } = fakeTransport();
    const result = await publishIssue({
      projectRoot: root(),
      draft: draftFor(),
      consent: true,
      now: NOW,
      transport
    });
    expect(result.reasonCode).toBe('FEISHU_BOARD_MISMATCH');
    expect(calls).toEqual([]);
  });

  it('when consent is missing, should stay a draft even with a valid authorization', async () => {
    // given: a valid config and authorization, but no consent
    // when: publish runs
    // then: the external write is refused and the transport is not called
    writeConfig();
    writeAuth(validAuth());
    const { transport, calls } = fakeTransport();
    const result = await publishIssue({
      projectRoot: root(),
      draft: draftFor(),
      consent: false,
      now: NOW,
      transport
    });
    expect(result.reasonCode).toBe('FEISHU_CONSENT_REQUIRED');
    expect(calls).toEqual([]);
  });

  it('when the token env var is unset, should stay a draft and never write', async () => {
    // given: a valid config and authorization but no token in the environment
    // when: publish runs with consent
    // then: the write is refused with the env-var name, never its value
    delete process.env[TOKEN_ENV];
    writeConfig();
    writeAuth(validAuth());
    const { transport, calls } = fakeTransport();
    const result = await publishIssue({
      projectRoot: root(),
      draft: draftFor(),
      consent: true,
      now: NOW,
      transport
    });
    expect(result.reasonCode).toBe('FEISHU_TOKEN_MISSING');
    expect(result.message).toContain(TOKEN_ENV);
    expect(calls).toEqual([]);
  });

  it('when a draft carries a secret, should refuse before calling the transport', async () => {
    // given: a draft mutated to carry a raw password
    // when: publish runs with every gate open
    // then: the sensitive-content gate refuses it
    writeConfig();
    writeAuth(validAuth());
    const draft = { ...draftFor(), actual: 'password=hunter2' };
    const { transport, calls } = fakeTransport();
    const result = await publishIssue({
      projectRoot: root(),
      draft,
      consent: true,
      now: NOW,
      transport
    });
    expect(result.reasonCode).toBe('FEISHU_SENSITIVE_CONTENT');
    expect(calls).toEqual([]);
  });

  it('when a draft still carries a cookie pair or credential, should refuse it', async () => {
    // given: tampered drafts that keep a second cookie pair and a semicolon value
    // when: publish runs with every gate open
    // then: the sensitive-content gate refuses both and the transport never runs
    writeConfig();
    writeAuth(validAuth());
    const { transport, calls } = fakeTransport();
    for (const actual of ['Cookie: [redacted]; sid=beta456', 'password=abc;def']) {
      const result = await publishIssue({
        projectRoot: root(),
        draft: { ...draftFor(), actual },
        consent: true,
        now: NOW,
        transport
      });
      expect(result.reasonCode).toBe('FEISHU_SENSITIVE_CONTENT');
    }
    expect(calls).toEqual([]);
  });

  it('when a transport error carries a credential, should redact it before storing or echoing', async () => {
    // given: a transport that fails with a token in its error text
    // when: publish runs
    // then: neither the outbox nor the message carries the value
    writeConfig();
    writeAuth(validAuth());
    const transport: FeishuTransport = async () => {
      throw new Error('board rejected the write: token=supersecret999');
    };
    const result = await publishIssue({
      projectRoot: root(),
      draft: draftFor(),
      consent: true,
      now: NOW,
      transport
    });
    expect(result.status).toBe('retry-queued');
    expect(result.message).not.toContain('supersecret999');
    expect(result.message).toContain('[redacted]');
    const outbox = readFileSync(
      join(root(), '.peaks', '_runtime', 'ci', 'quality', 'feishu-outbox.json'),
      'utf8'
    );
    expect(outbox).not.toContain('supersecret999');
    expect(outbox).toContain('[redacted]');
  });

  it('when every gate agrees, should publish once and be idempotent on repeat', async () => {
    // given: a valid config, authorization, token and consent
    // when: the same draft is published twice
    // then: the first publishes, the second is a duplicate, and the transport ran once
    writeConfig();
    writeAuth(validAuth());
    const { transport, calls } = fakeTransport();
    const first = await publishIssue({
      projectRoot: root(),
      draft: draftFor(),
      consent: true,
      now: NOW,
      transport
    });
    const second = await publishIssue({
      projectRoot: root(),
      draft: draftFor(),
      consent: true,
      now: NOW,
      transport
    });
    expect(first.status).toBe('published');
    expect(first.recordId).toBe('rec-1');
    expect(second.status).toBe('duplicate');
    expect(calls).toHaveLength(1);
  });

  it('when a write fails, should queue it and publish on retry', async () => {
    // given: a transport that fails once and then succeeds
    // when: publish runs twice
    // then: the first is retry-queued and the retry publishes
    writeConfig();
    writeAuth(validAuth());
    let attempt = 0;
    const transport: FeishuTransport = async () => {
      attempt += 1;
      if (attempt === 1) throw new Error('HTTP 500');
      return { recordId: 'rec-2' };
    };
    const first = await publishIssue({
      projectRoot: root(),
      draft: draftFor(),
      consent: true,
      now: NOW,
      transport
    });
    const second = await publishIssue({
      projectRoot: root(),
      draft: draftFor(),
      consent: true,
      now: NOW,
      transport
    });
    expect(first.status).toBe('retry-queued');
    expect(second.status).toBe('published');
    expect(second.recordId).toBe('rec-2');
    expect(attempt).toBe(2);
  });

  it('when the config names a token value instead of an env var, should refuse it', () => {
    // given: a tokenEnv that looks like a bearer token
    // when: the config is loaded
    // then: it is refused and the value is never stored
    writeConfig({ ...CONFIG, tokenEnv: 'Bearer abc.def' });
    const loaded = loadFeishuConfig(root());
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) expect(loaded.reason).toContain('ENV VAR NAME');
  });

  it('when the authorization is recorded, should write it under the quality directory', () => {
    // given: a future expiry and an approver
    // when: the authorization is recorded
    // then: it is written with the board and scope
    const recorded = recordAuthorization({
      projectRoot: root(),
      boardId: BOARD,
      scopes: ['code'],
      expiresAt: FUTURE,
      approvedBy: 'person',
      now: NOW
    });
    expect(recorded.ok).toBe(true);
    const text = readFileSync(
      join(root(), '.peaks', '_runtime', 'ci', 'quality', FEISHU_AUTHORIZATION_FILE),
      'utf8'
    );
    expect(text).toContain(BOARD);
    expect(text).toContain('code');
  });
});

describe('(behavior) role routing never starts a fix', () => {
  it('when a developer reports a finding, should offer one lane pick and no auto-fix', () => {
    // given: a developer role
    // when: the route is resolved
    // then: both code lanes are choices and autoFix is false
    const route = routeIssue('developer');
    expect(route.kind).toBe('developer');
    expect(route.handoff).toBe('pick-lane');
    expect(route.choices).toEqual(['peaks-code', 'peaks-race-code']);
    expect(route.autoFix).toBe(false);
  });

  it('when a non-developer reports a finding, should register it without a code change', () => {
    // given: a tester role
    // when: the route is resolved
    // then: the handoff is register-only, with no lane and no auto-fix
    const route = routeIssue('tester');
    expect(route.kind).toBe('non-developer');
    expect(route.handoff).toBe('register');
    expect(route.choices).toEqual([]);
    expect(route.autoFix).toBe(false);
  });
});
