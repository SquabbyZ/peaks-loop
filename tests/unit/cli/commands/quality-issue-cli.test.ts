// tests/unit/cli/commands/quality-issue-cli.test.ts
//
// The internal issue-export surface is registered under `peaks quality issue`
// and maps a draft-only publish or an invalid role to exit 2, never to green.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';

import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerQualityCommands } from '../../../../src/cli/commands/quality-commands.js';
import { draftIssue } from '../../../../src/services/quality/quality-issue-draft.js';
import { FEISHU_CONFIG_REL } from '../../../../src/services/quality/quality-issue-feishu.js';
import type { IssueFinding } from '../../../../src/services/quality/quality-issue-types.js';

type Envelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data?: {
    draft?: { schemaVersion: string; defectAnalysis?: { hypotheses: unknown[] } };
    evidencePath?: string;
    authorization?: { boardId: string };
    route?: { choices: string[]; autoFix: boolean; handoff: string };
  };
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
const BOARD = 'bascn-test-board';
const FUTURE = '2099-12-31T00:00:00.000Z';

async function runJson(
  root: string,
  args: string[]
): Promise<{ exitCode: number | undefined; parsed: Envelope }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  registerQualityCommands(program, io);
  await program.parseAsync([...args, '--project', root, '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

function writeFinding(root: string): void {
  writeFileSync(join(root, 'finding.json'), JSON.stringify(FINDING), 'utf8');
}

function writePublishSetup(root: string): void {
  mkdirSync(join(root, '.peaks', 'quality'), { recursive: true });
  writeFileSync(
    join(root, FEISHU_CONFIG_REL),
    JSON.stringify({
      boardId: BOARD,
      tableId: 'tbl-test',
      tokenEnv: 'PEAKS_FEISHU_TOKEN',
      fieldMapping: { title: '标题' },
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
  const draft = draftIssue({
    finding: FINDING,
    role: 'developer',
    releaseId: 'rel-1',
    buildId: 'build-1',
    environment: 'staging',
    evidencePaths: ['evidence/style.json'],
    now: '2026-12-12T00:00:00.000Z'
  });
  writeFileSync(join(root, 'draft.json'), JSON.stringify(draft), 'utf8');
}

describe('peaks quality issue CLI', () => {
  const ws = withTmpWorkspacePerTest('peaks-quality-issue-cli-');

  afterEach(() => {
    process.exitCode = undefined;
    delete process.env['PEAKS_FEISHU_TOKEN'];
  });

  it('when a finding is drafted, should write the six-question draft and its evidence', async () => {
    // given: a finding JSON inside the project
    // when: the draft command runs
    // then: exit 0 with the draft and a written evidence path
    const root = ws().path;
    writeFinding(root);
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'issue',
      'draft',
      '--finding',
      'finding.json',
      '--role',
      'developer',
      '--evidence',
      'evidence/style.json'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.data?.draft?.schemaVersion).toBe('quality-issue-draft/1');
    expect(parsed.data?.draft?.defectAnalysis?.hypotheses.length).toBeGreaterThan(0);
    expect(parsed.data?.evidencePath).toBeTruthy();
  });

  it('when the role is not one of the five, should exit 2 without a draft', async () => {
    // given: a finding and an unknown role
    // when: the draft command runs
    // then: exit 2 with a role error, never a green draft
    const root = ws().path;
    writeFinding(root);
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'issue',
      'draft',
      '--finding',
      'finding.json',
      '--role',
      'wizard'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('QUALITY_ISSUE_ROLE_INVALID');
  });

  it('when a screenshot is a data URI, should exit 2 and write no draft', async () => {
    // given: a finding and a data URI supplied as a screenshot path
    // when: the draft command runs
    // then: exit 2 with the data-URI code and no evidence path
    const root = ws().path;
    writeFinding(root);
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'issue',
      'draft',
      '--finding',
      'finding.json',
      '--role',
      'developer',
      '--screenshot',
      'data:image/png;base64,AAAA'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('QUALITY_ISSUE_DATA_URI_REFUSED');
    expect(parsed.data?.evidencePath).toBeUndefined();
  });

  it('when an authorization is recorded, should exit 0 with the board and scope', async () => {
    // given: a board, a code scope and a future expiry
    // when: the authorize command runs
    // then: the authorization is written and reported
    const root = ws().path;
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'issue',
      'authorize',
      '--board',
      BOARD,
      '--scope',
      'code',
      '--expires',
      FUTURE,
      '--approved-by',
      'person'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.data?.authorization?.boardId).toBe(BOARD);
  });

  it('when publish runs without consent, should exit 2 and never write externally', async () => {
    // given: a valid config, authorization and draft, but no --consent
    // when: publish runs
    // then: exit 2 with the consent code
    const root = ws().path;
    writePublishSetup(root);
    const { exitCode, parsed } = await runJson(root, [
      'quality',
      'issue',
      'publish',
      '--draft',
      'draft.json'
    ]);
    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('FEISHU_CONSENT_REQUIRED');
  });

  it('when a developer asks for a handoff, should return one lane pick and no auto-fix', async () => {
    // given: the developer role
    // when: the handoff command runs
    // then: both code lanes are choices and autoFix is false
    const { exitCode, parsed } = await runJson(ws().path, [
      'quality',
      'issue',
      'handoff',
      '--role',
      'developer'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.data?.route?.handoff).toBe('pick-lane');
    expect(parsed.data?.route?.choices).toEqual(['peaks-code', 'peaks-race-code']);
    expect(parsed.data?.route?.autoFix).toBe(false);
  });

  it('when a tester asks for a handoff, should register without a code change', async () => {
    // given: the tester role
    // when: the handoff command runs
    // then: the route is register-only with no lane choice
    const { exitCode, parsed } = await runJson(ws().path, [
      'quality',
      'issue',
      'handoff',
      '--role',
      'tester'
    ]);
    expect(exitCode).toBe(0);
    expect(parsed.data?.route?.handoff).toBe('register');
    expect(parsed.data?.route?.choices).toEqual([]);
  });
});
