// tests/unit/cli/commands/quality-issue-actions.test.ts
// Handler-level coverage for `peaks quality issue draft|authorize`: path
// safety, finding validation branches and authorization recording.
// Dimensions covered: behavior, render, integration, a11y.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import type { ProgramIO } from '../../../../src/cli/cli-helpers.js';
import { runAuthorize, runDraft } from '../../../../src/cli/commands/quality-issue-actions.js';
import type { IssueFinding } from '../../../../src/services/quality/quality-issue-types.js';

declareDimensions('tests/unit/cli/commands/quality-issue-actions.test.ts', [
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

function writeFinding(root: string, value: unknown = FINDING, name = 'finding.json'): void {
  writeFileSync(join(root, name), JSON.stringify(value), 'utf8');
}

describe('quality issue draft and authorize handlers', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-issue-actions-');
  let savedExitCode: string | number | null | undefined;

  afterEach(() => {
    process.exitCode = savedExitCode;
  });

  describe('(behavior) draft validation and evidence writing', () => {
    it('when draft receives every option, should write the draft with the supplied metadata', async () => {
      // given: a valid finding and full draft option set
      // when: runDraft runs
      // then: the draft carries the role, environment, evidence and screenshots
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      writeFinding(root);
      const { parsed } = await runJson((io) =>
        runDraft(io, {
          project: root,
          finding: 'finding.json',
          role: 'designer',
          release: 'rel-9',
          build: 'b-2',
          environment: 'prod',
          evidence: ['ev/a.json'],
          screenshot: ['shots/a.png'],
          json: true
        })
      );
      expect(parsed.ok).toBe(true);
      expect(parsed.code).toBe('ISSUE_DRAFTED');
      expect(process.exitCode).toBe(0);
      expect(parsed.data?.['evidencePath']).toMatch(/issue-[a-f0-9]+\.json$/);
      const draft = parsed.data?.['draft'] as Record<string, unknown>;
      expect(draft['role']).toBe('designer');
      expect(draft['issueClass']).toBe('design');
      expect(draft['environment']).toEqual({ buildId: 'b-2', environment: 'prod' });
      expect(draft['evidencePaths']).toEqual(['ev/a.json']);
      expect(draft['screenshots']).toEqual(['shots/a.png']);
    });

    it('when a finding has warning severity, should accept it and map it to medium', async () => {
      // given: a finding JSON with warning severity
      // when: runDraft runs with the tester role
      // then: the draft is created with medium severity
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      writeFinding(root, { ...FINDING, severity: 'warning' });
      const { parsed } = await runJson((io) =>
        runDraft(io, { project: root, finding: 'finding.json', role: 'tester', json: true })
      );
      expect(parsed.ok).toBe(true);
      expect((parsed.data?.['draft'] as Record<string, unknown>)['severity']).toBe('medium');
    });

    it('when the finding file is missing, should fail with QUALITY_ISSUE_FINDING_UNREADABLE', async () => {
      // given: a project root with no finding file
      // when: runDraft runs
      // then: exit 2 names the unreadable finding code
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      const { parsed } = await runJson((io) =>
        runDraft(io, { project: root, finding: 'missing.json', role: 'developer', json: true })
      );
      expect(process.exitCode).toBe(2);
      expect(parsed.ok).toBe(false);
      expect(parsed.code).toBe('QUALITY_ISSUE_FINDING_UNREADABLE');
    });

    it('when the finding JSON misses required fields, should fail with QUALITY_ISSUE_FINDING_INVALID', async () => {
      // given: malformed finding JSON covering every shape check
      // when: runDraft runs for each variant
      // then: each fails with the invalid-finding code
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      const variants = [
        'null',
        '"text"',
        '{}',
        JSON.stringify({ checkId: 'c' }),
        JSON.stringify({ checkId: 'c', ruleId: 'r', severity: 'fatal' }),
        JSON.stringify({ checkId: 'c', ruleId: 'r', severity: 'error' })
      ];
      for (let i = 0; i < variants.length; i += 1) {
        const file = `bad-${i}.json`;
        writeFileSync(join(root, file), variants[i] as string, 'utf8');
        const { parsed } = await runJson((io) =>
          runDraft(io, { project: root, finding: file, role: 'developer', json: true })
        );
        expect(parsed.code).toBe('QUALITY_ISSUE_FINDING_INVALID');
      }
    });

    it('when the role is omitted, should fail with QUALITY_ISSUE_ROLE_INVALID', async () => {
      // given: a valid finding and no role option
      // when: runDraft runs
      // then: exit 2 reports the invalid role code
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      writeFinding(root);
      const { parsed } = await runJson((io) =>
        runDraft(io, { project: root, finding: 'finding.json', json: true })
      );
      expect(parsed.code).toBe('QUALITY_ISSUE_ROLE_INVALID');
      expect(process.exitCode).toBe(2);
    });

    it('when a finding or evidence path escapes the project, should fail with QUALITY_ISSUE_PATH_UNSAFE', async () => {
      // given: an escaping finding path and an escaping evidence path
      // when: runDraft runs for each
      // then: both fail with the path-unsafe code
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      writeFinding(root);
      const viaFinding = await runJson((io) =>
        runDraft(io, { project: root, finding: '../escape.json', role: 'developer', json: true })
      );
      expect(viaFinding.parsed.code).toBe('QUALITY_ISSUE_PATH_UNSAFE');
      const viaEvidence = await runJson((io) =>
        runDraft(io, {
          project: root,
          finding: 'finding.json',
          role: 'developer',
          evidence: ['../outside.png'],
          json: true
        })
      );
      expect(viaEvidence.parsed.code).toBe('QUALITY_ISSUE_PATH_UNSAFE');
    });

    it('when evidence is a DATA URI in uppercase, should refuse it', async () => {
      // given: a valid finding and an uppercase DATA: evidence value
      // when: runDraft runs
      // then: the data-URI refusal code is returned
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      writeFinding(root);
      const { parsed } = await runJson((io) =>
        runDraft(io, {
          project: root,
          finding: 'finding.json',
          role: 'developer',
          evidence: ['DATA:image/png;base64,AAAA'],
          json: true
        })
      );
      expect(parsed.code).toBe('QUALITY_ISSUE_DATA_URI_REFUSED');
    });

    it('when evidence writing fails for a non-input error, should fail with QUALITY_ISSUE_ERROR', async () => {
      // given: a valid finding and a `.peaks` path that cannot hold a directory
      // when: runDraft tries to write the evidence files
      // then: the generic quality error is reported with exit 2
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      writeFinding(root);
      writeFileSync(join(root, '.peaks'), 'not a directory', 'utf8');
      const { parsed } = await runJson((io) =>
        runDraft(io, { project: root, finding: 'finding.json', role: 'developer', json: true })
      );
      expect(parsed.ok).toBe(false);
      expect(parsed.code).toBe('QUALITY_ISSUE_ERROR');
      expect(process.exitCode).toBe(2);
    });
  });

  describe('(integration) authorize outcomes', () => {
    it('when authorize receives padded comma-separated scopes, should trim and keep non-empty scopes', async () => {
      // given: a scope string with whitespace and an empty segment
      // when: runAuthorize runs
      // then: only code and design are stored in the authorization
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      const { parsed } = await runJson((io) =>
        runAuthorize(io, {
          project: root,
          board: BOARD,
          scope: ' code , , design ',
          expires: FUTURE,
          approvedBy: 'person',
          json: true
        })
      );
      expect(parsed.ok).toBe(true);
      expect(parsed.code).toBe('ISSUE_AUTHORIZED');
      expect((parsed.data?.['authorization'] as Record<string, unknown>)['scopes']).toEqual([
        'code',
        'design'
      ]);
      expect(process.exitCode).toBe(0);
    });

    it('when authorize omits required values, should fail with QUALITY_ISSUE_AUTHORIZATION_INVALID', async () => {
      // given: only a project root and no board, scope, expiry or approver
      // when: runAuthorize runs
      // then: exit 2 reports the invalid authorization code
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      const { parsed } = await runJson((io) => runAuthorize(io, { project: root, json: true }));
      expect(parsed.code).toBe('QUALITY_ISSUE_AUTHORIZATION_INVALID');
      expect(parsed.message).toContain('scopes must name');
      expect(process.exitCode).toBe(2);
    });

    it('when authorize omits board and approver but keeps a valid scope, should report the board error', async () => {
      // given: a valid scope with no board or approver
      // when: runAuthorize runs
      // then: the message asks for boardId and exit is 2
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      const { parsed } = await runJson((io) =>
        runAuthorize(io, { project: root, scope: 'code', json: true })
      );
      expect(parsed.code).toBe('QUALITY_ISSUE_AUTHORIZATION_INVALID');
      expect(parsed.message).toContain('boardId is required');
      expect(process.exitCode).toBe(2);
    });
  });

  describe('(render) non-JSON output envelopes', () => {
    it('when json is omitted on draft and authorize, should print the data objects directly', async () => {
      // given: valid inputs for draft and authorize
      // when: both handlers run without the json option
      // then: each success prints its data object as JSON
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      writeFinding(root);
      const draftOut = makeCapturedIo();
      runDraft(draftOut.io, { project: root, finding: 'finding.json', role: 'developer' });
      expect(
        (JSON.parse(draftOut.captured.text()) as Record<string, unknown>)['evidencePath']
      ).toBeTruthy();
      const authOut = makeCapturedIo();
      runAuthorize(authOut.io, {
        project: root,
        board: BOARD,
        scope: 'code',
        expires: FUTURE,
        approvedBy: 'person'
      });
      expect(
        (JSON.parse(authOut.captured.text()) as Record<string, unknown>)['authorization']
      ).toBeTruthy();
    });
  });

  describe('(a11y) failure codes and messages', () => {
    it('when a finding role is invalid on draft, should list the allowed roles in the message', async () => {
      // given: a valid finding and an unknown role
      // when: runDraft runs
      // then: the failure message lists the five allowed roles
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      writeFinding(root);
      const { parsed } = await runJson((io) =>
        runDraft(io, { project: root, finding: 'finding.json', role: 'wizard', json: true })
      );
      expect(parsed.code).toBe('QUALITY_ISSUE_ROLE_INVALID');
      expect(parsed.message).toBe(
        '--role must be one of: developer, tester, product, designer, ops'
      );
      expect(parsed.nextActions).toEqual([]);
    });

    it('when authorize fails without json, should write the code to stderr', async () => {
      // given: missing authorization fields and no json flag
      // when: runAuthorize runs
      // then: stderr starts with the failure code and exit is 2
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const root = ws().path;
      const { captured } = await runJson((io) => runAuthorize(io, { project: root }));
      expect(captured.stdout).toEqual([]);
      expect(captured.stderr[0]).toMatch(/^QUALITY_ISSUE_AUTHORIZATION_INVALID: /);
      expect(process.exitCode).toBe(2);
    });
  });

  describe('(integration) omitted project and finding options', () => {
    it('when project and finding are omitted, should default to the working directory and empty finding path', async () => {
      // given: a workspace cwd and handlers invoked without project/finding options
      // when: runDraft and runAuthorize run
      // then: draft fails reading the empty finding path and authorize writes under cwd
      savedExitCode = process.exitCode;
      process.exitCode = undefined;
      const draftResult = await runJson((io) => runDraft(io, { role: 'developer', json: true }));
      expect(draftResult.parsed.code).toBe('QUALITY_ISSUE_FINDING_UNREADABLE');
      const authResult = await runJson((io) =>
        runAuthorize(io, {
          board: BOARD,
          scope: 'code',
          expires: FUTURE,
          approvedBy: 'person',
          json: true
        })
      );
      expect(authResult.parsed.ok).toBe(true);
      expect(
        (authResult.parsed.data?.['authorization'] as Record<string, unknown>)['boardId']
      ).toBe(BOARD);
    });
  });
});
