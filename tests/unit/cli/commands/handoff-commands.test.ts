// tests/unit/cli/commands/handoff-commands.test.ts
//
// `peaks handoff init|write|show|verify|prompt` through the registered
// Commander tree, against a real temp project and the built peaks-loop-mut
// package.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { registerHandoffCommands } from '../../../../src/cli/commands/handoff-commands.js';

declareDimensions('tests/unit/cli/commands/handoff-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let project = '';
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'handoff-cli-'));
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  rmSync(project, { recursive: true, force: true });
});

async function runHandoff(
  args: readonly string[]
): Promise<{ stdout: string[]; stderr: string[]; exitCode: number }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerHandoffCommands(program, io);
  process.exitCode = 0;
  await program.parseAsync(['handoff', ...args], { from: 'user' });
  return {
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function envelopeOf(stdout: string[]): Record<string, unknown> {
  const last = stdout[stdout.length - 1] ?? '{}';
  return JSON.parse(last) as Record<string, unknown>;
}

function baseArgs(...extra: string[]): string[] {
  return [...extra, '--project', project, '--session-id', 'sid-1', '--json'];
}

async function initHandoff(): Promise<void> {
  await runHandoff(baseArgs('init', '--rid', 'r1'));
}

describe('(behavior) init, write and show', () => {
  it('when init runs, should create the handoff file and emit an ok envelope', async () => {
    // given: an empty temp project
    // when: handoff init runs with --json
    // then: the file exists and the envelope names rid, session and path
    const { stdout, exitCode } = await runHandoff(baseArgs('init', '--rid', 'r1'));
    const env = envelopeOf(stdout);
    const data = env['data'] as Record<string, unknown>;

    expect(exitCode).toBe(0);
    expect(env).toMatchObject({ ok: true, command: 'handoff.init' });
    expect(data['rid']).toBe('r1');
    expect(data['sessionId']).toBe('sid-1');
    expect(existsSync(String(data['path']))).toBe(true);
  });

  it('when a section is written with --body @file and shown, should round-trip its content', async () => {
    // given: an initialized handoff and a body file on disk
    // when: write reads @file and show asks for the goal section
    // then: the shown section carries the exact file body and verified status
    await initHandoff();
    const bodyFile = join(project, 'goal.md');
    writeFileSync(bodyFile, 'Ship v0.1 handoff.\n', 'utf8');
    const written = await runHandoff(
      baseArgs(
        'write',
        '--rid',
        'r1',
        '--section',
        'goal',
        '--owner',
        'rd',
        '--status',
        'verified',
        '--body',
        `@${bodyFile}`
      )
    );
    expect(written.exitCode).toBe(0);
    const shown = await runHandoff(baseArgs('show', '--rid', 'r1', '--section', 'goal'));
    const section = (envelopeOf(shown.stdout)['data'] as Record<string, unknown>)[
      'section'
    ] as Record<string, unknown>;

    expect(section['id']).toBe('goal');
    expect(section['owner']).toBe('rd');
    expect(section['status']).toBe('verified');
    expect(section['body']).toBe('Ship v0.1 handoff.\n');
  });
});

describe('(render) summary output', () => {
  it('when show runs with --summary, should print rid and the section row', async () => {
    // given: a handoff with one verified goal section
    // when: handoff show --summary runs
    // then: the summary line lists owner and status for goal
    await initHandoff();
    await runHandoff(
      baseArgs(
        'write',
        '--rid',
        'r1',
        '--section',
        'goal',
        '--owner',
        'rd',
        '--status',
        'verified',
        '--body',
        'GOAL'
      )
    );
    const { stdout } = await runHandoff(baseArgs('show', '--rid', 'r1', '--summary'));
    const data = envelopeOf(stdout)['data'] as Record<string, unknown>;

    expect(String(data['summary'])).toContain('handoff r1');
    expect(String(data['summary'])).toContain('- goal: owner=rd status=verified');
  });
});

describe('(integration) verify against the file', () => {
  it('when a section is only draft, should fail verify, then pass once verified', async () => {
    // given: a non-empty goal section written with status draft
    // when: verify --require goal runs before and after a verified write
    // then: the first run exits 1 with structured errors, the second exits 0
    await initHandoff();
    await runHandoff(
      baseArgs(
        'write',
        '--rid',
        'r1',
        '--section',
        'goal',
        '--owner',
        'rd',
        '--status',
        'draft',
        '--body',
        'GOAL'
      )
    );
    const failing = await runHandoff(baseArgs('verify', '--rid', 'r1', '--require', 'goal'));
    const failingEnv = envelopeOf(failing.stdout);
    const errors = (failingEnv['data'] as Record<string, unknown>)['errors'] as Array<
      Record<string, unknown>
    >;

    expect(failing.exitCode).toBe(1);
    expect(failingEnv['ok']).toBe(false);
    expect(errors[0]).toMatchObject({ code: 'HANDOFF_STATUS_NOT_VERIFIED', section: 'goal' });

    await runHandoff(
      baseArgs(
        'write',
        '--rid',
        'r1',
        '--section',
        'goal',
        '--owner',
        'rd',
        '--status',
        'verified',
        '--body',
        'GOAL'
      )
    );
    const passing = await runHandoff(baseArgs('verify', '--rid', 'r1', '--require', 'goal'));

    expect(passing.exitCode).toBe(0);
    expect(envelopeOf(passing.stdout)).toMatchObject({ ok: true, command: 'handoff.verify' });
  });

  it('when the handoff file is edited after writing, should fail verify with a sha mismatch', async () => {
    // given: a verified handoff whose file body is edited on disk
    // when: verify runs
    // then: it exits 1 with HANDOFF_SHA_MISMATCH
    await initHandoff();
    await runHandoff(
      baseArgs(
        'write',
        '--rid',
        'r1',
        '--section',
        'goal',
        '--owner',
        'rd',
        '--status',
        'verified',
        '--body',
        'GOAL'
      )
    );
    const file = join(project, '.peaks', '_runtime', 'sid-1', 'handoff', 'r1.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace('GOAL', 'EDITED'), 'utf8');
    const { stdout, exitCode } = await runHandoff(baseArgs('verify', '--rid', 'r1'));

    expect(exitCode).toBe(1);
    expect(JSON.stringify(envelopeOf(stdout))).toContain('HANDOFF_SHA_MISMATCH');
  });
});

describe('(a11y) errors and prompt output', () => {
  it('when show targets a missing handoff, should exit 1 and name HANDOFF_NOT_FOUND', async () => {
    // given: no handoff exists for r-missing
    // when: handoff show runs without --json
    // then: stderr carries the stable code and the process exits 1
    const { stderr, exitCode } = await runHandoff([
      'show',
      '--rid',
      'r-missing',
      '--project',
      project,
      '--session-id',
      'sid-1'
    ]);

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('HANDOFF_NOT_FOUND');
  });

  it('when prompt runs for rd with an error file, should embed feedback under 6000 bytes', async () => {
    // given: a verified goal section and a file with one verify error line
    // when: handoff prompt --role rd --error-file runs
    // then: the prompt contains goal, the error and stays under 6000 bytes
    await initHandoff();
    await runHandoff(
      baseArgs(
        'write',
        '--rid',
        'r1',
        '--section',
        'goal',
        '--owner',
        'rd',
        '--status',
        'verified',
        '--body',
        'GOAL'
      )
    );
    const errorFile = join(project, 'errors.txt');
    writeFileSync(errorFile, 'HANDOFF_STATUS_NOT_VERIFIED [changes]\n', 'utf8');
    const { stdout, exitCode } = await runHandoff(
      baseArgs('prompt', '--rid', 'r1', '--role', 'rd', '--error-file', errorFile)
    );
    const env = envelopeOf(stdout);
    const data = env['data'] as Record<string, unknown>;

    expect(exitCode).toBe(0);
    expect(env['command']).toBe('handoff.prompt');
    expect(data['sections']).toEqual(['goal']);
    expect(String(data['prompt'])).toContain('GOAL');
    expect(String(data['prompt'])).toContain('HANDOFF_STATUS_NOT_VERIFIED [changes]');
    expect(Number(data['bytes'])).toBeLessThan(6000);
  });
});
