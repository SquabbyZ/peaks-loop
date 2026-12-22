// tests/unit/cli/commands/quality-issue-publish-handoff.test.ts
// Handler-level coverage for `peaks quality issue publish|handoff`: draft
// validation branches, publish outcomes (published, duplicate, retry-queued,
// draft-only), handoff role resolution and non-JSON failure output.
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import type { ProgramIO } from '../../../../src/cli/cli-helpers.js';
import { runHandoff, runPublish } from '../../../../src/cli/commands/quality-issue-actions.js';
import { draftIssue } from '../../../../src/services/quality/quality-issue-draft.js';
import {
  ISSUE_DRAFT_SCHEMA,
  type IssueDraft,
  type IssueFinding,
  type IssueRole
} from '../../../../src/services/quality/quality-issue-types.js';

declareDimensions('tests/unit/cli/commands/quality-issue-publish-handoff.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const FINDING: IssueFinding = {
  checkId: 'style',
  ruleId: 'hardcoded-color',
  severity: 'error',
  route: '/settings',
  sourceFile: 'src/app/settings.tsx',
  line: 42,
  message: 'hardcoded #fff in the border'
};
const BOARD = 'board-1';
const FUTURE = '2099-12-31T00:00:00.000Z';

async function runJson(
  run: (io: ProgramIO) => void | Promise<void>
): Promise<{ parsed: Envelope; captured: ReturnType<typeof makeCapturedIo>['captured'] }> {
  const { io, captured } = makeCapturedIo();
  await run(io);
  const text = captured.text();
  return {
    parsed: (text.length > 0 ? JSON.parse(text) : null) as Envelope,
    captured
  };
}

function makeDraft(root: string, role: IssueRole = 'developer'): IssueDraft {
  const draft = draftIssue({
    finding: FINDING,
    role,
    releaseId: 'rel-1',
    buildId: 'build-1',
    environment: 'staging',
    evidencePaths: ['evidence/style.json'],
    now: '2026-12-12T00:00:00.000Z'
  });
  writeFileSync(join(root, 'draft.json'), JSON.stringify(draft), 'utf8');
  return draft;
}

function setupPublish(root: string): IssueDraft {
  mkdirSync(join(root, '.peaks', 'quality'), { recursive: true });
  writeFileSync(
    join(root, '.peaks', 'quality', 'feishu.json'),
    JSON.stringify({
      boardId: BOARD,
      tableId: 'tbl-test',
      tokenEnv: 'PEAKS_FEISHU_TOKEN',
      fieldMapping: { title: 'Title' },
      scopes: ['code']
    }),
    'utf8'
  );
  const qualityDir = join(root, '.peaks', '_runtime', 'ci', 'quality');
  mkdirSync(qualityDir, { recursive: true });
  writeFileSync(
    join(qualityDir, 'feishu-authorization.json'),
    JSON.stringify({
      boardId: BOARD,
      scopes: ['code'],
      expiresAt: FUTURE,
      approvedBy: 'person',
      approvedAt: '2026-12-12T00:00:00.000Z'
    }),
    'utf8'
  );
  return makeDraft(root);
}

function writeOutbox(root: string, fingerprint: string): void {
  const dir = join(root, '.peaks', '_runtime', 'ci', 'quality');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'feishu-outbox.json'),
    JSON.stringify({
      [fingerprint]: {
        status: 'published',
        recordId: 'rec-old',
        attempts: 1,
        lastError: null,
        updatedAt: '2026-12-12T00:00:00.000Z'
      }
    }),
    'utf8'
  );
}

describe('quality issue publish and handoff handlers', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-issue-publish-');
  let savedExitCode: string | number | null | undefined;

  afterEach(() => {
    process.exitCode = savedExitCode;
    vi.unstubAllGlobals();
  });

  describe('(behavior) publish input validation', () => {
    it('when publish omits the draft option, should fail with QUALITY_ISSUE_DRAFT_REQUIRED', async () => {
      // given: a publish call with no draft path
      // when: runPublish runs
      // then: exit 2 reports the missing draft code
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      const { parsed } = await runJson((io) =>
        runPublish(io, { project: root, consent: true, json: true })
      );
      expect(parsed.code).toBe('QUALITY_ISSUE_DRAFT_REQUIRED');
      expect(process.exitCode).toBe(2);
    });

    it('when publish reads a malformed draft, should fail with QUALITY_ISSUE_DRAFT_INVALID', async () => {
      // given: draft files covering parse errors and each schema field check
      // when: runPublish runs for each
      // then: each reports the invalid-draft code
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      const variants: Array<{ name: string; text: string }> = [
        { name: 'bad.json', text: '{' },
        { name: 'null.json', text: 'null' },
        { name: 'text.json', text: '"text"' },
        { name: 'schema.json', text: JSON.stringify({ schemaVersion: 'other' }) },
        { name: 'fp.json', text: JSON.stringify({ schemaVersion: ISSUE_DRAFT_SCHEMA }) },
        {
          name: 'title.json',
          text: JSON.stringify({ schemaVersion: ISSUE_DRAFT_SCHEMA, fingerprint: 'f' })
        },
        {
          name: 'class.json',
          text: JSON.stringify({
            schemaVersion: ISSUE_DRAFT_SCHEMA,
            fingerprint: 'f',
            title: 't'
          })
        },
        {
          name: 'analysis.json',
          text: JSON.stringify({
            schemaVersion: ISSUE_DRAFT_SCHEMA,
            fingerprint: 'f',
            title: 't',
            issueClass: 'code'
          })
        },
        {
          name: 'analysis-null.json',
          text: JSON.stringify({
            schemaVersion: ISSUE_DRAFT_SCHEMA,
            fingerprint: 'f',
            title: 't',
            issueClass: 'code',
            defectAnalysis: null
          })
        }
      ];
      for (const variant of variants) {
        writeFileSync(join(root, variant.name), variant.text, 'utf8');
        const { parsed } = await runJson((io) =>
          runPublish(io, { project: root, draft: variant.name, consent: true, json: true })
        );
        expect(parsed.code).toBe('QUALITY_ISSUE_DRAFT_INVALID');
      }
      const escaping = await runJson((io) =>
        runPublish(io, { project: root, draft: '../escape.json', consent: true, json: true })
      );
      expect(escaping.parsed.code).toBe('QUALITY_ISSUE_DRAFT_INVALID');
    });
  });

  describe('(integration) publish outcomes', () => {
    it('when publish is consented and the transport succeeds, should publish and exit 0', async () => {
      // given: valid config, authorization, draft and a successful fetch response
      // when: runPublish runs with consent
      // then: the result is published with a record id and exit 0
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      setupPublish(root);
      withEnv('PEAKS_FEISHU_TOKEN', 'token-1');
      vi.stubGlobal('fetch', async () => ({
        ok: true,
        status: 200,
        json: async () => ({ data: { record: { record_id: 'rec-1' } } })
      }));
      const { parsed } = await runJson((io) =>
        runPublish(io, { project: root, draft: 'draft.json', consent: true, json: true })
      );
      expect(parsed.ok).toBe(true);
      expect(parsed.code).toBe('FEISHU_PUBLISHED');
      expect(parsed.data?.['status']).toBe('published');
      expect(parsed.data?.['recordId']).toBe('rec-1');
      expect(process.exitCode).toBe(0);
    });

    it('when the outbox already holds the fingerprint, should report duplicate and exit 0', async () => {
      // given: a publish setup whose fingerprint is already published in the outbox
      // when: runPublish runs with consent
      // then: the duplicate result is treated as success
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      const draft = setupPublish(root);
      withEnv('PEAKS_FEISHU_TOKEN', 'token-1');
      writeOutbox(root, draft.fingerprint);
      const { parsed } = await runJson((io) =>
        runPublish(io, { project: root, draft: 'draft.json', consent: true, json: true })
      );
      expect(parsed.ok).toBe(true);
      expect(parsed.code).toBe('FEISHU_ALREADY_PUBLISHED');
      expect(parsed.data?.['status']).toBe('duplicate');
      expect(parsed.data?.['recordId']).toBe('rec-old');
      expect(process.exitCode).toBe(0);
    });

    it('when the transport fails, should queue a retry and exit 2', async () => {
      // given: a valid publish setup and a fetch response rejecting with HTTP 500
      // when: runPublish runs with consent
      // then: the failure envelope carries retry-queued and exit 2
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      setupPublish(root);
      withEnv('PEAKS_FEISHU_TOKEN', 'token-1');
      vi.stubGlobal('fetch', async () => ({ ok: false, status: 500, json: async () => ({}) }));
      const { parsed } = await runJson((io) =>
        runPublish(io, { project: root, draft: 'draft.json', consent: true, json: true })
      );
      expect(parsed.ok).toBe(false);
      expect(parsed.code).toBe('FEISHU_RETRY_QUEUED');
      expect(parsed.data?.['status']).toBe('retry-queued');
      expect(process.exitCode).toBe(2);
    });

    it('when consent is absent, should return draft-only without fetching', async () => {
      // given: a valid publish setup and no consent flag
      // when: runPublish runs
      // then: the consent refusal is returned with exit 2
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      setupPublish(root);
      withEnv('PEAKS_FEISHU_TOKEN', 'token-1');
      const { parsed } = await runJson((io) =>
        runPublish(io, { project: root, draft: 'draft.json', json: true })
      );
      expect(parsed.ok).toBe(false);
      expect(parsed.code).toBe('FEISHU_CONSENT_REQUIRED');
      expect(process.exitCode).toBe(2);
    });
  });

  describe('(render) handoff role resolution and non-JSON output', () => {
    it('when handoff reads the role from a draft, should route that role with the draft path', async () => {
      // given: a designer draft file and no --role option
      // when: runHandoff runs with the draft
      // then: the register route is returned and draftPath echoes the file
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      makeDraft(root, 'designer');
      const { parsed } = await runJson((io) =>
        runHandoff(io, { project: root, draft: 'draft.json', json: true })
      );
      expect(parsed.ok).toBe(true);
      expect(parsed.code).toBe('ISSUE_HANDOFF_READY');
      const route = parsed.data?.['route'] as Record<string, unknown>;
      expect(route['role']).toBe('designer');
      expect(route['handoff']).toBe('register');
      expect(parsed.data?.['draftPath']).toBe('draft.json');
      expect(process.exitCode).toBe(0);
    });

    it('when a draft has no role and no role flag is passed, should fail ROLE_REQUIRED', async () => {
      // given: a draft JSON without a role field
      // when: runHandoff runs with the draft and no role option
      // then: exit 2 reports the required-role code
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      const draft = makeDraft(root);
      const withoutRole = { ...draft } as Record<string, unknown>;
      delete withoutRole['role'];
      writeFileSync(join(root, 'no-role.json'), JSON.stringify(withoutRole), 'utf8');
      const { parsed } = await runJson((io) =>
        runHandoff(io, { project: root, draft: 'no-role.json', json: true })
      );
      expect(parsed.ok).toBe(false);
      expect(parsed.code).toBe('QUALITY_ISSUE_ROLE_REQUIRED');
      expect(process.exitCode).toBe(2);
    });

    it('when handoff gets an invalid role flag, should fail ROLE_INVALID', async () => {
      // given: an unknown role supplied to handoff
      // when: runHandoff runs
      // then: exit 2 reports the invalid-role code
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      const { parsed } = await runJson((io) =>
        runHandoff(io, { project: root, role: 'wizard', json: true })
      );
      expect(parsed.code).toBe('QUALITY_ISSUE_ROLE_INVALID');
      expect(process.exitCode).toBe(2);
    });

    it('when handoff reads an escaping draft path, should fail DRAFT_INVALID', async () => {
      // given: a draft path outside the project root
      // when: runHandoff runs
      // then: the invalid-draft code is returned
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      const { parsed } = await runJson((io) =>
        runHandoff(io, { project: root, draft: '../escape.json', json: true })
      );
      expect(parsed.code).toBe('QUALITY_ISSUE_DRAFT_INVALID');
    });

    it('when json is omitted on publish and handoff, should print data or failure lines directly', async () => {
      // given: a valid draft and handoff role, with no publish config
      // when: runPublish and runHandoff run without the json option
      // then: publish writes stderr failure lines and handoff writes its data object
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      makeDraft(root);
      const publishOut = makeCapturedIo();
      await runPublish(publishOut.io, { project: root, draft: 'draft.json' });
      expect(publishOut.captured.stderrText()).toMatch(/^FEISHU_CONFIG_INVALID: /);
      const handoffOut = makeCapturedIo();
      runHandoff(handoffOut.io, { project: root, role: 'tester' });
      const handoffData = JSON.parse(handoffOut.captured.text()) as Record<string, unknown>;
      expect((handoffData['route'] as Record<string, unknown>)['handoff']).toBe('register');
    });

    it('when project is omitted on publish and handoff, should resolve against the working directory', async () => {
      // given: a draft in the workspace cwd and no project option
      // when: runPublish and runHandoff run without project
      // then: publish fails on the missing config and handoff succeeds from cwd
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      makeDraft(root);
      const publishResult = await runJson((io) =>
        runPublish(io, { draft: 'draft.json', consent: true, json: true })
      );
      expect(publishResult.parsed.code).toBe('FEISHU_CONFIG_INVALID');
      const handoffResult = await runJson((io) => runHandoff(io, { role: 'tester', json: true }));
      expect(handoffResult.parsed.ok).toBe(true);
    });
  });

  describe('(a11y) failure messages', () => {
    it('when handoff receives an invalid role, should report the allowed roles in the message', async () => {
      // given: an unknown handoff role and json output
      // when: runHandoff runs
      // then: the message lists the five allowed roles
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      const { parsed } = await runJson((io) =>
        runHandoff(io, { project: root, role: 'wizard', json: true })
      );
      expect(parsed.message).toBe(
        '--role must be one of: developer, tester, product, designer, ops'
      );
      expect(parsed.nextActions).toEqual([]);
    });
  });
});
