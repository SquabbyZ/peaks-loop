// tests/unit/cli/commands/prd-blocks-commands.test.ts
//
// Coverage for `peaks prd check-blocks`: the prd registration fallback, valid
// and incomplete artifact outcomes, --json vs text rendering, exit codes and
// the project-root fallback when --project is not supplied.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerPrdBlocksCommands } from '../../../../src/cli/commands/prd-blocks-commands.js';

declareDimensions('tests/unit/cli/commands/prd-blocks-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const RID = '2026-12-23-prd-blocks-rid';
const SID = '2026-12-23-session-prd-blocks';

const COMPLETE_BODY = [
  '## 业务场景',
  '',
  '业务禁区: the red line and human-nl-choice rule stay unchanged; target users are LLM coding workflows with CLI verification.',
  '',
  '## 边界 case',
  '',
  'Missing artifacts must fail closed with a stable code, and short sections must be reported with concrete guidance for every case.',
  '',
  '## UI 装配意图',
  '',
  'Machine-only CLI output; no page, route or component surface is involved at any point in this flow.',
  ''
].join('\n');

const INCOMPLETE_BODY = [
  '## 业务场景',
  '',
  'short',
  '',
  '## 边界 case',
  '',
  'short',
  '',
  '## UI 装配意图',
  '',
  'short',
  ''
].join('\n');

const ws = withTmpWorkspacePerTest('peaks-prd-blocks-');

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  data: {
    ok: boolean;
    code: string;
    projectRoot: string;
    findings: Array<{ issues: string[] }>;
  };
  nextActions: string[];
};

function seedArtifact(root: string, body: string, fileName = `${RID}.md`): void {
  const dir = join(root, '.peaks', '_runtime', SID, 'prd', 'requests');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, fileName), body, 'utf8');
}

async function runCli(
  args: readonly string[],
  options: { existingPrd?: boolean } = {}
): Promise<{ envelope: Envelope | null; stdout: string[]; stderr: string[] }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  if (options.existingPrd === true) program.command('prd');
  registerPrdBlocksCommands(program, io);
  await program.parseAsync(['prd', 'check-blocks', ...args], { from: 'user' });
  const text = captured.text();
  return {
    envelope: text.length > 0 ? (JSON.parse(text) as Envelope) : null,
    stdout: captured.stdout,
    stderr: captured.stderr
  };
}

function checkBlocksCommand(program: Command): Command {
  const prd = program.commands.find((c) => c.name() === 'prd');
  const cmd = prd?.commands.find((c) => c.name() === 'check-blocks');
  if (cmd === undefined) throw new Error('check-blocks command was not registered');
  return cmd;
}

function invokeHandler(cmd: Command, args: readonly string[]): void {
  const handler = (cmd as unknown as { _actionHandler: (argv: string[]) => unknown })
    ._actionHandler;
  handler.call(cmd, [...args]);
}

describe('(behavior) artifact outcomes', () => {
  it('when a complete artifact exists, should report PRD_BLOCKS_OK without setting exit 1', async () => {
    // given: a complete prd artifact with all required blocks
    // when:  check-blocks runs with --json
    // then:  the report is ok and the stable code is PRD_BLOCKS_OK
    seedArtifact(ws().path, COMPLETE_BODY, `005-${RID}.md`);
    const { envelope } = await runCli([RID, '--project', ws().path, '--json'], {
      existingPrd: true
    });
    expect(envelope?.ok).toBe(true);
    expect(envelope?.code).toBe('PRD_BLOCKS_OK');
    expect(envelope?.data.ok).toBe(true);
    expect(envelope?.data.findings).toHaveLength(4);
    expect(envelope?.nextActions).toEqual([]);
    expect(process.exitCode).toBe(0);
  });

  it('when a required block is missing or short, should exit 1 with fix guidance', async () => {
    // given: an incomplete prd artifact whose blocks are too short
    // when:  check-blocks runs with --json
    // then:  it reports PRD_BLOCKS_INCOMPLETE and sets exit code 1
    seedArtifact(ws().path, INCOMPLETE_BODY);
    const { envelope } = await runCli([RID, '--project', ws().path, '--json'], {
      existingPrd: true
    });
    expect(envelope?.data.ok).toBe(false);
    expect(envelope?.code).toBe('PRD_BLOCKS_INCOMPLETE');
    expect(envelope?.nextActions).toHaveLength(2);
    expect(process.exitCode).toBe(1);
  });

  it('when no artifact exists, should report PRD_ARTIFACT_NOT_FOUND', async () => {
    // given: no prd artifact for the request id
    // when:  check-blocks runs with --json
    // then:  the stable code is not-found and exit code is 1
    const { envelope } = await runCli([RID, '--project', ws().path, '--json'], {
      existingPrd: true
    });
    expect(envelope?.code).toBe('PRD_ARTIFACT_NOT_FOUND');
    expect(envelope?.data.ok).toBe(false);
    expect(process.exitCode).toBe(1);
  });
});

describe('(render) text and json output', () => {
  it('when --json is omitted, should print the report payload directly', async () => {
    // given: a complete artifact and no --json flag
    // when:  check-blocks runs in text mode
    // then:  stdout holds the bare report without an envelope command field
    seedArtifact(ws().path, COMPLETE_BODY);
    const { stdout } = await runCli([RID, '--project', ws().path]);
    const printed = JSON.parse(stdout[0] ?? '{}') as Record<string, unknown>;
    expect(printed['ok']).toBe(true);
    expect(printed['code']).toBe('PRD_BLOCKS_OK');
    expect(printed['command']).toBeUndefined();
  });

  it('when no prd command exists yet, should create it and register check-blocks', () => {
    // given: a fresh root program without a prd command
    // when:  registerPrdBlocksCommands runs
    // then:  the fallback creates prd and attaches check-blocks to it
    const program = new Command();
    const { io } = makeCapturedIo();
    registerPrdBlocksCommands(program, io);
    const prd = program.commands.find((c) => c.name() === 'prd');
    expect(prd).toBeDefined();
    expect(prd?.commands.some((c) => c.name() === 'check-blocks')).toBe(true);
  });
});

describe('(integration) project root fallback', () => {
  it('when --project is omitted and cwd has a git marker, should use the discovered root', () => {
    // given: a temp workspace with a .git directory and a direct action call
    // when:  the registered action runs without a project option
    // then:  findProjectRoot supplies the workspace path
    mkdirSync(join(ws().path, '.git'), { recursive: true });
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    registerPrdBlocksCommands(program, io);
    const cmd = checkBlocksCommand(program);
    cmd.setOptionValue('json', true);
    invokeHandler(cmd, [RID]);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.data.projectRoot.replace(/\\/g, '/')).toBe(ws().path.replace(/\\/g, '/'));
  });

  it('when --project is omitted and no marker exists, should fall back to process.cwd()', () => {
    // given: an empty temp workspace with no project markers
    // when:  the registered action runs without a project option
    // then:  the cwd is used as the project root
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    registerPrdBlocksCommands(program, io);
    const cmd = checkBlocksCommand(program);
    cmd.setOptionValue('json', true);
    invokeHandler(cmd, [RID]);
    const envelope = JSON.parse(captured.text()) as Envelope;
    expect(envelope.data.projectRoot.replace(/\\/g, '/')).toBe(ws().path.replace(/\\/g, '/'));
  });
});

describe('(a11y) human guidance for failures', () => {
  it('when a block is missing, should tell the user how to repair the prd artifact', async () => {
    // given: an incomplete artifact
    // when:  check-blocks runs
    // then:  the next actions direct the user to fix the missing blocks
    seedArtifact(ws().path, INCOMPLETE_BODY);
    const { envelope } = await runCli([RID, '--project', ws().path, '--json']);
    expect(envelope?.nextActions.join(' ')).toContain(
      'Fix the missing / too-short required blocks'
    );
  });
});
